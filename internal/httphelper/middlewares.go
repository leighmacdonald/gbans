package httphelper

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"runtime/debug"
	"slices"
	"strings"
	"time"

	"github.com/getsentry/sentry-go"
	sentryhttp "github.com/getsentry/sentry-go/http"
	"github.com/leighmacdonald/gbans/internal/log"
	"github.com/unrolled/secure"
	"github.com/unrolled/secure/cspbuilder"
)

func recoveryHandler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				slog.Error("Recovery error:", slog.String("err", fmt.Sprintf("%v", rec)), slog.String("stack", string(debug.Stack())))
				RespondProblemJSON(res, http.StatusInternalServerError, APIError{
					Title: "Something went wrong",
				})
			}
		}()

		next.ServeHTTP(res, req)
	})
}

func useSecure(devMode bool, cspOrigin string) func(http.Handler) http.Handler {
	defaultSrc := []string{"'self'"}
	if cspOrigin != "" {
		defaultSrc = append(defaultSrc, cspOrigin)
	}

	cspBuilder := cspbuilder.Builder{
		Directives: map[string][]string{
			cspbuilder.DefaultSrc: defaultSrc,
			cspbuilder.StyleSrc:   {"'self'", "'unsafe-inline'", "https://fonts.cdnfonts.com", "https://fonts.googleapis.com"},
			cspbuilder.ScriptSrc:  {"'self'", "https://www.google-analytics.com", "https://browser.sentry-cdn.com/*", "https://static.cloudflareinsights.com/*"},
			cspbuilder.FontSrc:    {"'self'", "data:", "https://fonts.gstatic.com", "https://fonts.cdnfonts.com"},
			cspbuilder.ImgSrc: append([]string{
				"'self'", "data:",
				"https://server.arcgisonline.com",
				"https://*.tile.openstreetmap.org", "https://*.steamstatic.com",
				"https://*.patreonusercontent.com", "http://localhost:9000",
			}, cspOrigin),
			cspbuilder.BaseURI:   {"'self'"},
			cspbuilder.ObjectSrc: {"'none'"},
		},
	}

	// HSTS should be configured via the reverse proxy.
	secureMiddleware := secure.New(secure.Options{
		FrameDeny:             false,
		ContentTypeNosniff:    true,
		ContentSecurityPolicy: cspBuilder.MustBuild(),
		IsDevelopment:         devMode,
		SSLRedirect:           false,
	})

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
			if err := secureMiddleware.Process(res, req); err != nil {
				return
			}

			next.ServeHTTP(res, req)
		})
	}
}

func useSentry(version string) func(http.Handler) http.Handler {
	sentryHandler := sentryhttp.New(sentryhttp.Options{Repanic: true})

	return func(next http.Handler) http.Handler {
		return sentryHandler.Handle(http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
			if hub := sentry.GetHubFromContext(req.Context()); hub != nil {
				hub.Scope().SetTag("version", version)
			}

			next.ServeHTTP(res, req)
		}))
	}
}

func useCors(origins []string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
			origin := req.Header.Get("Origin")
			if slices.Contains(origins, origin) {
				res.Header().Set("Access-Control-Allow-Origin", origin)
			}

			res.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			res.Header().Set("Access-Control-Expose-Headers", "GBANS-AppVersion")
			res.Header().Set("Access-Control-Allow-Credentials", "true")

			if req.Method == http.MethodOptions {
				res.WriteHeader(http.StatusNoContent)

				return
			}

			next.ServeHTTP(res, req)
		})
	}
}

// HTTPMetrics records the outcome of a handled HTTP request.
type HTTPMetrics interface {
	ObserveRequest(method string, route string, status int, duration time.Duration)
}

// statusWriter captures the response status without hiding optional writer
// capabilities such as Flush, which streaming RPCs rely on.
type statusWriter struct {
	http.ResponseWriter

	status int
}

func (w *statusWriter) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

func (w *statusWriter) Flush() {
	if flusher, ok := w.ResponseWriter.(http.Flusher); ok {
		flusher.Flush()
	}
}

func (w *statusWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

// requestRoute derives a bounded label from a request. Inner ServeMux patterns
// are preferred, but the outermost mux only reports coarse subtree patterns
// ("/" or "/connect/"), so those fall back to the URL path with dynamic ID
// segments collapsed to keep Prometheus cardinality bounded.
func requestRoute(req *http.Request) string {
	if pattern := req.Pattern; pattern != "" && pattern != "/" && pattern != "/connect/" {
		return pattern
	}

	path := req.URL.Path
	if strings.HasPrefix(path, "/connect/") {
		// ConnectRPC procedures are a fixed set, so the full path is bounded.
		return path
	}

	segments := strings.Split(strings.Trim(path, "/"), "/")
	if len(segments) > 1 {
		return "/" + segments[0] + "/{id}"
	}

	return path
}

// PrometheusMiddleware records request count and duration for every request
// reaching the wrapped handler.
func PrometheusMiddleware(metrics HTTPMetrics) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
			if metrics == nil {
				next.ServeHTTP(res, req)

				return
			}

			start := time.Now()
			wrapped := &statusWriter{ResponseWriter: res, status: http.StatusOK}
			next.ServeHTTP(wrapped, req)

			metrics.ObserveRequest(req.Method, requestRoute(req), wrapped.status, time.Since(start))
		})
	}
}

func useLogging(level log.Level, _ bool) func(http.Handler) http.Handler {
	logLevel := slog.LevelError
	switch level {
	case "error":
		logLevel = slog.LevelError
	case "debug":
		logLevel = slog.LevelDebug
	case "warn":
		logLevel = slog.LevelWarn
	case "info":
		logLevel = slog.LevelInfo
	}

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
			start := time.Now()
			next.ServeHTTP(res, req)
			slog.Log(req.Context(), logLevel, "http request",
				slog.String("method", req.Method),
				slog.String("path", req.URL.Path),
				slog.Duration("duration", time.Since(start)),
			)
		})
	}
}

func encodeJSON(res http.ResponseWriter, status int, v any) {
	res.Header().Set("Content-Type", "application/json")
	res.WriteHeader(status)
	if err := json.NewEncoder(res).Encode(v); err != nil {
		slog.Error("Failed to encode JSON response", slog.String("error", err.Error()))
	}
}
