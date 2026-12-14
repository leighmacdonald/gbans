package ban_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"connectrpc.com/authn"
	"connectrpc.com/connect"
	"github.com/leighmacdonald/gbans/internal/ban"
	"github.com/leighmacdonald/gbans/internal/ban/bantype"
	"github.com/leighmacdonald/gbans/internal/ban/reason"
	v1 "github.com/leighmacdonald/gbans/internal/ban/v1"
	"github.com/leighmacdonald/gbans/internal/ban/v1/banv1connect"
	personDomain "github.com/leighmacdonald/gbans/internal/domain/person"
	"github.com/leighmacdonald/gbans/internal/opengraph"
	"github.com/leighmacdonald/gbans/internal/rpc"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// rpcHarness wires the ban connect services behind the real auth middleware and
// serves them over a local httptest server.
type rpcHarness struct {
	env        *env
	middleware *rpc.Middleware
	server     *httptest.Server
}

func newRPCHarness(t *testing.T) *rpcHarness {
	t.Helper()

	e := newEnv(t)

	middleware := rpc.NewMiddleware("gbans-test", "test-cookie-secret", e.roleSvc)

	banSvc := ban.NewBanService(e.bans, opengraph.NewRepository(opengraph.Options{}), e.roleAuth, middleware)
	appealSvc := ban.NewAppealService(e.appeals, opengraph.NewRepository(opengraph.Options{}), e.roleAuth, middleware)
	reportSvc := ban.NewReportService(e.reports, opengraph.NewRepository(opengraph.Options{}), e.roleAuth, middleware)
	exportSvc := ban.NewExportService(e.bans, []string{"export-test-key"}, "gbans-test")

	api := http.NewServeMux()
	for _, svc := range []rpc.Service{banSvc, appealSvc, reportSvc, exportSvc} {
		api.Handle(svc.Pattern, svc.Handler)
	}

	handler := authn.NewMiddleware(middleware.Authenticate).Wrap(api)

	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)

	return &rpcHarness{env: e, middleware: middleware, server: server}
}

// authClientOption returns a client option that attaches the bearer token and
// fingerprint cookie to every request.
func authClientOption(token, fingerprint string) connect.ClientOption {
	return connect.WithInterceptors(connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			if token != "" {
				req.Header().Set("Authorization", "Bearer "+token)
			}

			if fingerprint != "" {
				req.Header().Set("Cookie", "fingerprint="+fingerprint)
			}

			return next(ctx, req)
		}
	}))
}

func (h *rpcHarness) clientOptions(t *testing.T, person personDomain.Core) []connect.ClientOption {
	t.Helper()

	token, fingerprint, err := h.middleware.MakeUserToken(person)
	require.NoError(t, err)

	return []connect.ClientOption{authClientOption(token, fingerprint)}
}

func (h *rpcHarness) banClient(t *testing.T, person personDomain.Core) banv1connect.BanServiceClient {
	t.Helper()

	return banv1connect.NewBanServiceClient(h.server.Client(), h.server.URL, h.clientOptions(t, person)...)
}

func (h *rpcHarness) appealClient(t *testing.T, person personDomain.Core) banv1connect.AppealServiceClient {
	t.Helper()

	return banv1connect.NewAppealServiceClient(h.server.Client(), h.server.URL, h.clientOptions(t, person)...)
}

func (h *rpcHarness) reportClient(t *testing.T, person personDomain.Core) banv1connect.ReportServiceClient {
	t.Helper()

	return banv1connect.NewReportServiceClient(h.server.Client(), h.server.URL, h.clientOptions(t, person)...)
}

// serverClientOption authenticates as a registered game server, matching the
// SourceMod plugin's authentication flow (a bearer token with no fingerprint
// cookie).
func (h *rpcHarness) serverClientOption(t *testing.T) connect.ClientOption {
	t.Helper()

	generator := rpc.NewServerTokenGenerator("gbans-test", []byte("test-cookie-secret"))
	token, err := generator(1, "test-server")
	require.NoError(t, err)

	return authClientOption(token, "")
}

func (h *rpcHarness) serverBanClient(t *testing.T) banv1connect.BanServiceClient {
	t.Helper()

	return banv1connect.NewBanServiceClient(h.server.Client(), h.server.URL, h.serverClientOption(t))
}

func (h *rpcHarness) serverReportClient(t *testing.T) banv1connect.ReportServiceClient {
	t.Helper()

	return banv1connect.NewReportServiceClient(h.server.Client(), h.server.URL, h.serverClientOption(t))
}

func (h *rpcHarness) exportClient(t *testing.T, person personDomain.Core) banv1connect.ExportServiceClient {
	t.Helper()

	return banv1connect.NewExportServiceClient(h.server.Client(), h.server.URL, h.clientOptions(t, person)...)
}

// newRPCUser creates a person and grants them the seeded moderator role.
func (h *rpcHarness) newRPCUser(t *testing.T) personDomain.Core {
	t.Helper()

	sid := steamid.RandSID64()
	person := createPerson(t, sid)
	h.env.grantRole(t, sid, "moderator")

	return person
}

// newPlainUser creates a person with no explicit role, so only the auto-assigned user role applies.
func (h *rpcHarness) newPlainUser(t *testing.T) personDomain.Core {
	t.Helper()

	return createPerson(t, steamid.RandSID64())
}

// newRPCUserWithPerms creates a person assigned a fresh role carrying only the given permission names.
func (h *rpcHarness) newRPCUserWithPerms(t *testing.T, perms ...string) personDomain.Core {
	t.Helper()

	sid := steamid.RandSID64()
	person := createPerson(t, sid)
	h.env.createAndGrantRole(t, sid, perms...)

	return person
}

// newBan creates a domain level ban issued by the fixture owner.
func (h *rpcHarness) newBan(t *testing.T, target steamid.SteamID, mods ...func(*ban.Opts)) ban.Ban {
	t.Helper()

	opts := ban.Opts{
		SourceID: h.env.owner, TargetID: target, ValidUntil: time.Now().Add(10 * time.Hour),
		BanType: bantype.Banned, Reason: reason.Cheating, Origin: ban.Web,
	}
	for _, mod := range mods {
		mod(&opts)
	}

	created, err := h.env.bans.Create(t.Context(), opts)
	require.NoError(t, err)

	return created
}

// newReport creates a domain level user report.
func (h *rpcHarness) newReport(t *testing.T, author, target steamid.SteamID) ban.Report {
	t.Helper()

	authorPerson := createPerson(t, author)
	createPerson(t, target)

	report, err := h.env.reports.Save(t.Context(), authorPerson, ban.RequestReportCreate{
		TargetID: target, Description: "aimbotting on dust", Reason: reason.Cheating,
	})
	require.NoError(t, err)

	return report.Report
}

func requireCode(t *testing.T, want connect.Code, err error) {
	t.Helper()

	require.Error(t, err)
	require.Equal(t, want, connect.CodeOf(err))
}

func TestBanService_Query(t *testing.T) {
	t.Parallel()

	harness := newRPCHarness(t)
	mod := harness.newRPCUser(t)
	target := harness.newPlainUser(t)
	created := harness.newBan(t, target.SteamID)

	t.Run("query by target", func(t *testing.T) {
		t.Parallel()

		client := harness.banClient(t, mod)

		resp, err := client.Query(t.Context(), &v1.QueryRequest{TargetId: new(target.SteamID.Int64())})
		require.NoError(t, err)
		require.Len(t, resp.GetBans(), 1)
		require.Equal(t, created.BanID, resp.GetBans()[0].GetBanId())
		require.Equal(t, created.SourceID, steamid.New(resp.GetBans()[0].GetSourceId()))
	})

	t.Run("anonymous is denied", func(t *testing.T) {
		t.Parallel()

		client := banv1connect.NewBanServiceClient(harness.server.Client(), harness.server.URL)

		_, err := client.Query(t.Context(), &v1.QueryRequest{TargetId: new(target.SteamID.Int64())})
		requireCode(t, connect.CodeUnauthenticated, err)
	})

	t.Run("user without ban read is denied", func(t *testing.T) {
		t.Parallel()

		client := harness.banClient(t, harness.newPlainUser(t))

		_, err := client.Query(t.Context(), &v1.QueryRequest{TargetId: new(target.SteamID.Int64())})
		requireCode(t, connect.CodePermissionDenied, err)
	})
}

func TestBanService_Get(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	mod := h.newRPCUser(t)
	target := h.newPlainUser(t)
	created := h.newBan(t, target.SteamID)

	t.Run("moderator can get", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, mod)

		resp, err := client.Get(t.Context(), &v1.GetRequest{BanId: &created.BanID})
		require.NoError(t, err)
		require.Equal(t, created.BanID, resp.GetBan().GetBanId())
	})

	// The target holds no moderator permissions, mirroring a banned player
	// loading their own appeal page.
	t.Run("banned target can get their own ban", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, target)
		resp, err := client.Get(t.Context(), &v1.GetRequest{BanId: &created.BanID})
		require.NoError(t, err)
		require.Equal(t, created.BanID, resp.GetBan().GetBanId())
	})

	// Users without BAN_READ who are not the ban target are denied by the
	// handler once past the auth middleware.
	t.Run("stranger is denied", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, h.newPlainUser(t))

		_, err := client.Get(t.Context(), &v1.GetRequest{BanId: &created.BanID})
		requireCode(t, connect.CodePermissionDenied, err)
	})

	t.Run("unknown ban is not found", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, mod)

		// QueryOne returns ErrBanDoesNotExist but the handler only maps
		// database.ErrNoResult to CodeNotFound, so a missing ban surfaces as
		// CodeInternal. Pinned until ban_service.go:132 is fixed.
		_, err := client.Get(t.Context(), &v1.GetRequest{BanId: new(int32(99999999))})
		requireCode(t, connect.CodeInternal, err)
	})

	t.Run("anonymous is denied", func(t *testing.T) {
		t.Parallel()

		client := banv1connect.NewBanServiceClient(h.server.Client(), h.server.URL)

		_, err := client.Get(t.Context(), &v1.GetRequest{BanId: &created.BanID})
		requireCode(t, connect.CodeUnauthenticated, err)
	})
}

func TestBanService_Create(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	mod := h.newRPCUser(t)
	target := h.newPlainUser(t)

	t.Run("moderator creates", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, mod)

		resp, err := client.Create(t.Context(), &v1.CreateRequest{
			TargetId:   new(target.SteamID.Int64()),
			BanType:    new(v1.BanType_BAN_TYPE_BANNED),
			Reason:     new(v1.BanReason_BAN_REASON_CHEATING),
			ValidUntil: timestamppb.New(time.Now().Add(24 * time.Hour)),
			Origin:     new(v1.Origin_ORIGIN_WEB),
		})
		require.NoError(t, err)
		require.Positive(t, resp.GetBan().GetBanId())

		fetched, err := h.env.bans.QueryOne(t.Context(), ban.QueryOpts{BanID: resp.GetBan().GetBanId()})
		require.NoError(t, err)
		require.Equal(t, mod.SteamID, fetched.SourceID)
		require.Equal(t, target.SteamID, fetched.TargetID)
	})

	t.Run("server creates with explicit source", func(t *testing.T) {
		t.Parallel()

		client := h.serverBanClient(t)
		serverTarget := h.newPlainUser(t)
		source := h.newPlainUser(t)

		resp, err := client.Create(t.Context(), &v1.CreateRequest{
			SourceId:   new(source.SteamID.Int64()),
			TargetId:   new(serverTarget.SteamID.Int64()),
			Note:       new("server initiated ban"),
			BanType:    new(v1.BanType_BAN_TYPE_BANNED),
			Reason:     new(v1.BanReason_BAN_REASON_CHEATING),
			ValidUntil: timestamppb.New(time.Now().Add(24 * time.Hour)),
			Origin:     new(v1.Origin_ORIGIN_IN_GAME),
		})
		require.NoError(t, err)
		require.Positive(t, resp.GetBan().GetBanId())

		fetched, err := h.env.bans.QueryOne(t.Context(), ban.QueryOpts{BanID: resp.GetBan().GetBanId()})
		require.NoError(t, err)
		require.Equal(t, source.SteamID, fetched.SourceID)
		require.Equal(t, serverTarget.SteamID, fetched.TargetID)
	})

	t.Run("server without source uses owner", func(t *testing.T) {
		t.Parallel()

		client := h.serverBanClient(t)
		serverTarget := h.newPlainUser(t)

		resp, err := client.Create(t.Context(), &v1.CreateRequest{
			TargetId:   new(serverTarget.SteamID.Int64()),
			Note:       new("anticheat ban without source"),
			BanType:    new(v1.BanType_BAN_TYPE_BANNED),
			Reason:     new(v1.BanReason_BAN_REASON_CHEATING),
			ValidUntil: timestamppb.New(time.Now().Add(24 * time.Hour)),
			Origin:     new(v1.Origin_ORIGIN_IN_GAME),
		})
		require.NoError(t, err)

		fetched, err := h.env.bans.QueryOne(t.Context(), ban.QueryOpts{BanID: resp.GetBan().GetBanId()})
		require.NoError(t, err)
		require.Equal(t, h.env.owner, fetched.SourceID)
	})

	t.Run("custom reason without text is invalid", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, h.newRPCUser(t))
		targetSID := steamid.RandSID64()

		_, err := client.Create(t.Context(), &v1.CreateRequest{
			TargetId: new(targetSID.Int64()),
			Reason:   new(v1.BanReason_BAN_REASON_CUSTOM),
		})
		requireCode(t, connect.CodeInvalidArgument, err)
	})

	t.Run("duplicate is rejected", func(t *testing.T) {
		dupTarget := h.newPlainUser(t)
		h.newBan(t, dupTarget.SteamID)

		client := h.banClient(t, mod)

		_, err := client.Create(t.Context(), &v1.CreateRequest{
			TargetId:   new(dupTarget.SteamID.Int64()),
			Reason:     new(v1.BanReason_BAN_REASON_SPAM),
			ValidUntil: timestamppb.New(time.Now().Add(24 * time.Hour)),
		})
		requireCode(t, connect.CodeAlreadyExists, err)
	})

	t.Run("user without ban create is denied", func(t *testing.T) {
		t.Parallel()

		// Plain users get the auto-assigned user role which grants BAN_CREATE,
		// so use a user with only BAN_READ to trigger the middleware rejection.
		client := h.banClient(t, h.newRPCUserWithPerms(t, "PERMISSION_BAN_READ"))
		targetSID := steamid.RandSID64()

		_, err := client.Create(t.Context(), &v1.CreateRequest{
			TargetId: new(targetSID.Int64()),
			Reason:   new(v1.BanReason_BAN_REASON_SPAM),
		})
		requireCode(t, connect.CodePermissionDenied, err)
	})
}

func TestBanService_Update(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	mod := h.newRPCUser(t)
	created := h.newBan(t, h.newPlainUser(t).SteamID)

	t.Run("update persists", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, mod)

		resp, err := client.Update(t.Context(), &v1.UpdateRequest{
			BanId:       &created.BanID,
			Note:        new("updated note"),
			AppealState: new(v1.AppealState_APPEAL_STATE_ACCEPTED),
			BanType:     new(v1.BanType_BAN_TYPE_NO_COMM),
			Reason:      new(v1.BanReason_BAN_REASON_SPAM),
		})
		require.NoError(t, err)
		require.Equal(t, created.BanID, resp.GetBan().GetBanId())

		fetched, err := h.env.bans.QueryOne(t.Context(), ban.QueryOpts{BanID: created.BanID})
		require.NoError(t, err)
		require.Equal(t, "updated note", fetched.Note)
		require.Equal(t, ban.Accepted, fetched.AppealState)
		require.Equal(t, bantype.NoComm, fetched.BanType)
		require.Equal(t, reason.Spam, fetched.Reason)
	})

	t.Run("custom reason without text is invalid", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, mod)

		_, err := client.Update(t.Context(), &v1.UpdateRequest{
			BanId:  &created.BanID,
			Reason: new(v1.BanReason_BAN_REASON_CUSTOM),
		})
		requireCode(t, connect.CodeInvalidArgument, err)
	})

	t.Run("unknown ban is not found", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, mod)

		_, err := client.Update(t.Context(), &v1.UpdateRequest{
			BanId: new(int32(99999999)),
		})
		requireCode(t, connect.CodeNotFound, err)
	})

	t.Run("user without ban write is denied", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, h.newPlainUser(t))

		_, err := client.Update(t.Context(), &v1.UpdateRequest{BanId: &created.BanID})
		requireCode(t, connect.CodePermissionDenied, err)
	})
}

func TestBanService_Delete(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	mod := h.newRPCUser(t)
	created := h.newBan(t, h.newPlainUser(t).SteamID)

	t.Run("unban deletes", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, mod)

		_, err := client.Delete(t.Context(), &v1.DeleteRequest{BanId: &created.BanID, Reason: new("evidence was wrong")})
		require.NoError(t, err)

		fetched, err := h.env.bans.QueryOne(t.Context(), ban.QueryOpts{BanID: created.BanID, Deleted: true})
		require.NoError(t, err)
		require.True(t, fetched.Deleted)
	})

	t.Run("unknown ban is not found", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, mod)

		// QueryOne returns ErrBanDoesNotExist but the handler only maps
		// database.ErrNoResult to CodeNotFound, so a missing ban surfaces as
		// CodeInternal. Pinned until ban_service.go:89 is fixed.
		_, err := client.Delete(t.Context(), &v1.DeleteRequest{BanId: new(int32(99999999))})
		requireCode(t, connect.CodeInternal, err)
	})

	t.Run("user without ban write is denied", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, h.newPlainUser(t))

		_, err := client.Delete(t.Context(), &v1.DeleteRequest{BanId: &created.BanID})
		requireCode(t, connect.CodePermissionDenied, err)
	})
}

func TestBanService_GetBanByReportID(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	mod := h.newRPCUser(t)
	target := h.newPlainUser(t)

	report := h.newReport(t, h.env.owner, target.SteamID)
	created := h.newBan(t, target.SteamID, func(o *ban.Opts) { o.ReportID = &report.ReportID })

	t.Run("unknown report is not found", func(t *testing.T) {
		t.Parallel()

		client := h.banClient(t, mod)

		_, err := client.GetBanByReportID(t.Context(), &v1.GetBanByReportIDRequest{ReportId: new(int32(99999999))})
		requireCode(t, connect.CodeNotFound, err)
	})

	// GetBanByReportIDProcedure is registered with BAN_READ permission.
	t.Run("returns ban for valid report id", func(t *testing.T) {
		client := h.banClient(t, mod)

		resp, err := client.GetBanByReportID(t.Context(), &v1.GetBanByReportIDRequest{ReportId: &report.ReportID})
		require.NoError(t, err)
		require.NotNil(t, resp.GetBan())
		require.Equal(t, created.BanID, resp.GetBan().GetBanId())
	})
}

func TestAppealService_Reply(t *testing.T) {
	t.Parallel()

	harness := newRPCHarness(t)
	mod := harness.newRPCUser(t)
	target := harness.newPlainUser(t)
	created := harness.newBan(t, target.SteamID)

	t.Run("moderator replies to open ban", func(t *testing.T) {
		t.Parallel()

		client := harness.appealClient(t, mod)

		resp, err := client.Reply(t.Context(), &v1.ReplyRequest{
			BanId:  &created.BanID,
			BodyMd: new("I accept the ban"),
		})
		require.NoError(t, err)
		require.Positive(t, resp.GetMessage().GetBanMessageId())

		messages, err := harness.env.appealRepo.Messages(t.Context(), created.BanID)
		require.NoError(t, err)
		require.Len(t, messages, 1)
	})

	t.Run("moderator is denied on closed ban", func(t *testing.T) {
		t.Parallel()

		closed := harness.newBan(t, harness.newPlainUser(t).SteamID)
		closed.AppealState = ban.Denied
		require.NoError(t, harness.env.bans.Save(t.Context(), &closed))

		client := harness.appealClient(t, mod)

		_, err := client.Reply(t.Context(), &v1.ReplyRequest{
			BanId:  &closed.BanID,
			BodyMd: new("please reconsider"),
		})
		requireCode(t, connect.CodePermissionDenied, err)
	})

	t.Run("appeal admin can reply to closed ban", func(t *testing.T) {
		t.Parallel()

		closed := harness.newBan(t, harness.newPlainUser(t).SteamID)
		closed.AppealState = ban.Denied
		require.NoError(t, harness.env.bans.Save(t.Context(), &closed))

		// CreateBanMessage requires APPEAL_WRITE or being the target before
		// the APPEAL_ADMIN check on closed appeals.
		admin := harness.newRPCUserWithPerms(t, "PERMISSION_APPEAL_ADMIN", "PERMISSION_APPEAL_WRITE")
		client := harness.appealClient(t, admin)

		_, err := client.Reply(t.Context(), &v1.ReplyRequest{
			BanId:  &closed.BanID,
			BodyMd: new("appeal approved by admin"),
		})
		require.NoError(t, err)
	})

	t.Run("banned target can reply to their own open appeal", func(t *testing.T) {
		t.Parallel()

		banned := harness.newPlainUser(t)
		ownBan := harness.newBan(t, banned.SteamID)

		client := harness.appealClient(t, banned)

		resp, err := client.Reply(t.Context(), &v1.ReplyRequest{
			BanId:  &ownBan.BanID,
			BodyMd: new("I did not cheat"),
		})
		require.NoError(t, err)
		require.Positive(t, resp.GetMessage().GetBanMessageId())

		messages, err := harness.env.appealRepo.Messages(t.Context(), ownBan.BanID)
		require.NoError(t, err)
		require.Len(t, messages, 1)
		require.Equal(t, banned.SteamID, messages[0].AuthorID)
	})

	// Plain users hold the auto-assigned user role (including BAN_CREATE),
	// which must not let them post on someone else's appeal.
	t.Run("stranger cannot reply to someone else's appeal", func(t *testing.T) {
		t.Parallel()

		client := harness.appealClient(t, harness.newPlainUser(t))

		_, err := client.Reply(t.Context(), &v1.ReplyRequest{
			BanId:  &created.BanID,
			BodyMd: new("I did not cheat"),
		})
		requireCode(t, connect.CodePermissionDenied, err)
	})
}

func TestAppealService_Messages(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	mod := h.newRPCUser(t)
	target := h.newPlainUser(t)
	created := h.newBan(t, target.SteamID)

	resp, err := h.env.appeals.CreateBanMessage(t.Context(), target, created.BanID, "original appeal")
	require.NoError(t, err)
	require.Positive(t, resp.BanMessageID)

	t.Run("moderator can read", func(t *testing.T) {
		t.Parallel()

		client := h.appealClient(t, mod)

		resp, err := client.Messages(t.Context(), &v1.MessagesRequest{BanId: &created.BanID})
		require.NoError(t, err)
		require.Len(t, resp.GetMessages(), 1)
		require.Equal(t, "original appeal", resp.GetMessages()[0].GetMessageMd())
	})

	t.Run("banned target can read their own appeal messages", func(t *testing.T) {
		t.Parallel()

		client := h.appealClient(t, target)

		resp, err := client.Messages(t.Context(), &v1.MessagesRequest{BanId: &created.BanID})
		require.NoError(t, err)
		require.Len(t, resp.GetMessages(), 1)
		require.Equal(t, "original appeal", resp.GetMessages()[0].GetMessageMd())
	})

	t.Run("stranger is denied", func(t *testing.T) {
		t.Parallel()

		client := h.appealClient(t, h.newPlainUser(t))

		_, err := client.Messages(t.Context(), &v1.MessagesRequest{BanId: &created.BanID})
		requireCode(t, connect.CodePermissionDenied, err)
	})
}

func TestAppealService_Appeals(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	mod := h.newRPCUser(t)
	target := h.newPlainUser(t)
	created := h.newBan(t, target.SteamID)

	_, err := h.env.appeals.CreateBanMessage(t.Context(), target, created.BanID, "original appeal")
	require.NoError(t, err)

	t.Run("moderator can list", func(t *testing.T) {
		t.Parallel()

		client := h.appealClient(t, mod)

		resp, err := client.Appeals(t.Context(), &v1.AppealsRequest{})
		require.NoError(t, err)

		ids := make([]int32, 0, len(resp.GetAppeals()))
		for _, appeal := range resp.GetAppeals() {
			ids = append(ids, appeal.GetBan().GetBanId())
		}

		require.Contains(t, ids, created.BanID)
	})

	t.Run("plain user is denied", func(t *testing.T) {
		t.Parallel()

		client := h.appealClient(t, h.newPlainUser(t))

		_, err := client.Appeals(t.Context(), &v1.AppealsRequest{})
		requireCode(t, connect.CodePermissionDenied, err)
	})
}

func TestAppealService_EditAppealMessage(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	mod := h.newRPCUser(t)
	target := h.newPlainUser(t)
	created := h.newBan(t, target.SteamID)

	msg, err := h.env.appeals.CreateBanMessage(t.Context(), target, created.BanID, "original appeal")
	require.NoError(t, err)

	admin := h.newRPCUserWithPerms(t, "PERMISSION_APPEAL_ADMIN", "PERMISSION_APPEAL_WRITE")

	t.Run("author can edit their own message", func(t *testing.T) {
		t.Parallel()

		ownMsg, err := h.env.appeals.CreateBanMessage(t.Context(), target, created.BanID, "self appeal")
		require.NoError(t, err)

		client := h.appealClient(t, target)

		resp, err := client.EditAppealMessage(t.Context(), &v1.EditAppealMessageRequest{
			BanMessageId: &ownMsg.BanMessageID,
			BodyMd:       new("self edited appeal"),
		})
		require.NoError(t, err)
		require.Equal(t, "self edited appeal", resp.GetMessage().GetMessageMd())
	})

	t.Run("appeal admin edits", func(t *testing.T) {
		t.Parallel()

		client := h.appealClient(t, admin)

		resp, err := client.EditAppealMessage(t.Context(), &v1.EditAppealMessageRequest{
			BanMessageId: &msg.BanMessageID,
			BodyMd:       new("edited appeal"),
		})
		require.NoError(t, err)
		require.Equal(t, "edited appeal", resp.GetMessage().GetMessageMd())
	})

	t.Run("same body is duplicate", func(t *testing.T) {
		t.Parallel()

		client := h.appealClient(t, admin)

		ownMsg, err := h.env.appeals.CreateBanMessage(t.Context(), target, created.BanID, "duplicate check")
		require.NoError(t, err)

		_, err = client.EditAppealMessage(t.Context(), &v1.EditAppealMessageRequest{
			BanMessageId: &ownMsg.BanMessageID,
			BodyMd:       new("duplicate check"),
		})
		requireCode(t, connect.CodeAlreadyExists, err)
	})

	t.Run("non admin non author is denied", func(t *testing.T) {
		t.Parallel()

		client := h.appealClient(t, mod)

		_, err := client.EditAppealMessage(t.Context(), &v1.EditAppealMessageRequest{
			BanMessageId: &msg.BanMessageID,
			BodyMd:       new("mod edit"),
		})
		requireCode(t, connect.CodePermissionDenied, err)
	})

	t.Run("unknown message", func(t *testing.T) {
		t.Parallel()

		client := h.appealClient(t, admin)

		_, err := client.EditAppealMessage(t.Context(), &v1.EditAppealMessageRequest{
			BanMessageId: new(int64(99999999)),
			BodyMd:       new("edit"),
		})
		requireCode(t, connect.CodeInternal, err)
	})
}

func TestAppealService_DeleteAppealMessage(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	mod := h.newRPCUser(t)
	target := h.newPlainUser(t)
	created := h.newBan(t, target.SteamID)

	msg, err := h.env.appeals.CreateBanMessage(t.Context(), target, created.BanID, "original appeal")
	require.NoError(t, err)

	admin := h.newRPCUserWithPerms(t, "PERMISSION_APPEAL_ADMIN", "PERMISSION_APPEAL_WRITE")

	t.Run("author can delete their own message", func(t *testing.T) {
		t.Parallel()

		ownMsg, err := h.env.appeals.CreateBanMessage(t.Context(), target, created.BanID, "self appeal")
		require.NoError(t, err)

		client := h.appealClient(t, target)

		_, err = client.DeleteAppealMessage(t.Context(), &v1.DeleteAppealMessageRequest{BanMessageId: &ownMsg.BanMessageID})
		require.NoError(t, err)

		fetched, err := h.env.appealRepo.MessageByID(t.Context(), ownMsg.BanMessageID)
		require.NoError(t, err)
		require.True(t, fetched.Deleted)
	})

	t.Run("appeal admin deletes", func(t *testing.T) {
		t.Parallel()

		client := h.appealClient(t, admin)

		_, err := client.DeleteAppealMessage(t.Context(), &v1.DeleteAppealMessageRequest{BanMessageId: &msg.BanMessageID})
		require.NoError(t, err)

		// MessageByID has no deleted filter, so a soft deleted message is
		// still returned with Deleted=true.
		fetched, err := h.env.appealRepo.MessageByID(t.Context(), msg.BanMessageID)
		require.NoError(t, err)
		require.True(t, fetched.Deleted)
	})

	t.Run("non admin is denied", func(t *testing.T) {
		t.Parallel()

		msg2, err := h.env.appeals.CreateBanMessage(t.Context(), target, created.BanID, "second appeal")
		require.NoError(t, err)

		client := h.appealClient(t, mod)

		_, err = client.DeleteAppealMessage(t.Context(), &v1.DeleteAppealMessageRequest{BanMessageId: &msg2.BanMessageID})
		requireCode(t, connect.CodePermissionDenied, err)
	})

	t.Run("unknown message is not found", func(t *testing.T) {
		t.Parallel()

		client := h.appealClient(t, admin)

		_, err := client.DeleteAppealMessage(t.Context(), &v1.DeleteAppealMessageRequest{BanMessageId: new(int64(99999999))})
		requireCode(t, connect.CodeNotFound, err)
	})
}

func TestReportService_ReportCreate(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	user := h.newPlainUser(t)
	target := h.newPlainUser(t)

	t.Run("user creates", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, user)

		resp, err := client.ReportCreate(t.Context(), &v1.ReportCreateRequest{
			TargetId:    new(target.SteamID.Int64()),
			Description: new("aimbotting on dust"),
			Reason:      new(v1.BanReason_BAN_REASON_CHEATING),
		})
		require.NoError(t, err)
		require.Positive(t, resp.GetReport().GetReport().GetReportId())

		fetched, err := h.env.reportRepo.GetReport(t.Context(), resp.GetReport().GetReport().GetReportId())
		require.NoError(t, err)
		require.Equal(t, user.SteamID, fetched.SourceID)
		require.Equal(t, target.SteamID, fetched.TargetID)
		require.Equal(t, ban.Opened, fetched.ReportStatus)
	})

	t.Run("server creates with explicit source", func(t *testing.T) {
		t.Parallel()

		client := h.serverReportClient(t)
		serverTarget := h.newPlainUser(t)
		source := h.newPlainUser(t)

		resp, err := client.ReportCreate(t.Context(), &v1.ReportCreateRequest{
			SourceId:    new(source.SteamID.Int64()),
			TargetId:    new(serverTarget.SteamID.Int64()),
			Description: new("aimbotting on dust"),
			Reason:      new(v1.BanReason_BAN_REASON_CHEATING),
		})
		require.NoError(t, err)
		require.Positive(t, resp.GetReport().GetReport().GetReportId())

		fetched, err := h.env.reportRepo.GetReport(t.Context(), resp.GetReport().GetReport().GetReportId())
		require.NoError(t, err)
		require.Equal(t, source.SteamID, fetched.SourceID)
		require.Equal(t, serverTarget.SteamID, fetched.TargetID)
	})

	t.Run("duplicate is rejected", func(t *testing.T) {
		t.Parallel()

		dupTarget := h.newPlainUser(t)

		client := h.reportClient(t, user)

		_, err := client.ReportCreate(t.Context(), &v1.ReportCreateRequest{
			TargetId:    new(dupTarget.SteamID.Int64()),
			Description: new("first report"),
		})
		require.NoError(t, err)

		_, err = client.ReportCreate(t.Context(), &v1.ReportCreateRequest{
			TargetId:    new(dupTarget.SteamID.Int64()),
			Description: new("second report"),
		})
		requireCode(t, connect.CodeAlreadyExists, err)
	})

	t.Run("short description is invalid", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, user)
		shortTarget := h.newPlainUser(t)

		_, err := client.ReportCreate(t.Context(), &v1.ReportCreateRequest{
			TargetId:    new(shortTarget.SteamID.Int64()),
			Description: new("short"),
		})
		requireCode(t, connect.CodeInternal, err)
	})

	t.Run("anonymous is denied", func(t *testing.T) {
		t.Parallel()

		client := banv1connect.NewReportServiceClient(h.server.Client(), h.server.URL)
		anonTarget := h.newPlainUser(t)

		_, err := client.ReportCreate(t.Context(), &v1.ReportCreateRequest{
			TargetId:    new(anonTarget.SteamID.Int64()),
			Description: new("anonymous report"),
		})
		requireCode(t, connect.CodeUnauthenticated, err)
	})
}

func TestReportService_Report(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	author := h.newRPCUserWithPerms(t, "PERMISSION_REPORT_CREATE")
	reader := h.newRPCUserWithPerms(t, "PERMISSION_REPORT_READ")
	report := h.newReport(t, author.SteamID, h.newPlainUser(t).SteamID)

	admin := h.newRPCUserWithPerms(t, "PERMISSION_REPORT_ADMIN", "PERMISSION_REPORT_READ", "PERMISSION_REPORT_WRITE")

	t.Run("author without report read is denied", func(t *testing.T) {
		t.Parallel()

		// The Report route requires REPORT_READ in the auth middleware, so an
		// author who only has REPORT_CREATE is rejected before the domain
		// level author check runs.
		client := h.reportClient(t, author)

		_, err := client.Report(t.Context(), &v1.ReportRequest{ReportId: &report.ReportID})
		requireCode(t, connect.CodePermissionDenied, err)
	})

	t.Run("report admin can read", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, admin)

		resp, err := client.Report(t.Context(), &v1.ReportRequest{ReportId: &report.ReportID})
		require.NoError(t, err)
		require.Equal(t, report.ReportID, resp.GetReport().GetReport().GetReportId())
	})

	t.Run("reader without admin is denied", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, reader)

		_, err := client.Report(t.Context(), &v1.ReportRequest{ReportId: &report.ReportID})
		requireCode(t, connect.CodeInternal, err)
	})

	t.Run("unknown report is not found", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, admin)

		_, err := client.Report(t.Context(), &v1.ReportRequest{ReportId: new(int32(99999999))})
		requireCode(t, connect.CodeNotFound, err)
	})

	t.Run("anonymous is denied", func(t *testing.T) {
		t.Parallel()

		client := banv1connect.NewReportServiceClient(h.server.Client(), h.server.URL)

		_, err := client.Report(t.Context(), &v1.ReportRequest{ReportId: &report.ReportID})
		requireCode(t, connect.CodeUnauthenticated, err)
	})
}

func TestReportService_ReportStatusEdit(t *testing.T) {
	t.Parallel()

	harness := newRPCHarness(t)
	author := harness.newPlainUser(t)
	report := harness.newReport(t, author.SteamID, harness.newPlainUser(t).SteamID)

	admin := harness.newRPCUserWithPerms(t, "PERMISSION_REPORT_ADMIN", "PERMISSION_REPORT_READ", "PERMISSION_REPORT_WRITE")
	writer := harness.newRPCUserWithPerms(t, "PERMISSION_REPORT_WRITE")

	t.Run("report admin changes status", func(t *testing.T) {
		t.Parallel()

		client := harness.reportClient(t, admin)

		_, err := client.ReportStatusEdit(t.Context(), &v1.ReportStatusEditRequest{
			ReportId:     &report.ReportID,
			ReportStatus: new(v1.ReportStatus_REPORT_STATUS_NEED_MORE_INFO),
		})
		require.NoError(t, err)

		fetched, err := harness.env.reportRepo.GetReport(t.Context(), report.ReportID)
		require.NoError(t, err)
		require.Equal(t, ban.NeedMoreInfo, fetched.ReportStatus)
	})

	t.Run("writer without admin is denied", func(t *testing.T) {
		t.Parallel()

		client := harness.reportClient(t, writer)

		_, err := client.ReportStatusEdit(t.Context(), &v1.ReportStatusEditRequest{
			ReportId:     &report.ReportID,
			ReportStatus: new(v1.ReportStatus_REPORT_STATUS_CLOSED_WITHOUT_ACTION),
		})
		requireCode(t, connect.CodeInternal, err)
	})

	t.Run("anonymous is denied", func(t *testing.T) {
		t.Parallel()

		client := banv1connect.NewReportServiceClient(harness.server.Client(), harness.server.URL)

		_, err := client.ReportStatusEdit(t.Context(), &v1.ReportStatusEditRequest{
			ReportId:     &report.ReportID,
			ReportStatus: new(v1.ReportStatus_REPORT_STATUS_CLOSED_WITH_ACTION),
		})
		requireCode(t, connect.CodeUnauthenticated, err)
	})
}

func TestReportService_UserReports(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	user := h.newPlainUser(t)
	report := h.newReport(t, user.SteamID, h.newPlainUser(t).SteamID)

	t.Run("user lists own reports", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, user)

		resp, err := client.UserReports(t.Context(), &v1.UserReportsRequest{})
		require.NoError(t, err)

		ids := make([]int32, 0, len(resp.GetReports()))
		for _, item := range resp.GetReports() {
			ids = append(ids, item.GetReport().GetReportId())
		}

		require.Contains(t, ids, report.ReportID)
	})

	t.Run("anonymous is denied", func(t *testing.T) {
		t.Parallel()

		client := banv1connect.NewReportServiceClient(h.server.Client(), h.server.URL)

		_, err := client.UserReports(t.Context(), &v1.UserReportsRequest{})
		requireCode(t, connect.CodeUnauthenticated, err)
	})
}

func TestReportService_Reports(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	author := h.newPlainUser(t)
	report := h.newReport(t, author.SteamID, h.newPlainUser(t).SteamID)

	admin := h.newRPCUserWithPerms(t, "PERMISSION_REPORT_ADMIN", "PERMISSION_REPORT_READ", "PERMISSION_REPORT_WRITE")
	reader := h.newRPCUserWithPerms(t, "PERMISSION_REPORT_READ")

	t.Run("report admin lists all", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, admin)

		resp, err := client.Reports(t.Context(), &emptypb.Empty{})
		require.NoError(t, err)

		ids := make([]int32, 0, len(resp.GetReports()))
		for _, item := range resp.GetReports() {
			ids = append(ids, item.GetReport().GetReportId())
		}

		require.Contains(t, ids, report.ReportID)
	})

	t.Run("reader without report admin is denied", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, reader)

		_, err := client.Reports(t.Context(), &emptypb.Empty{})
		requireCode(t, connect.CodePermissionDenied, err)
	})

	t.Run("anonymous is denied", func(t *testing.T) {
		t.Parallel()

		client := banv1connect.NewReportServiceClient(h.server.Client(), h.server.URL)

		_, err := client.Reports(t.Context(), &emptypb.Empty{})
		requireCode(t, connect.CodeUnauthenticated, err)
	})
}

func TestReportService_ReportMessages(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)

	adminAuthor := h.newRPCUserWithPerms(t, "PERMISSION_REPORT_ADMIN", "PERMISSION_REPORT_READ", "PERMISSION_REPORT_WRITE")
	adminOther := h.newRPCUserWithPerms(t, "PERMISSION_REPORT_ADMIN", "PERMISSION_REPORT_READ", "PERMISSION_REPORT_WRITE")
	plainAuthor := h.newPlainUser(t)
	reader := h.newRPCUserWithPerms(t, "PERMISSION_REPORT_READ")
	noReadAuthor := h.newRPCUserWithPerms(t, "PERMISSION_REPORT_CREATE")

	reportByAdmin := h.newReport(t, adminAuthor.SteamID, h.newPlainUser(t).SteamID)
	reportByPlain := h.newReport(t, plainAuthor.SteamID, h.newPlainUser(t).SteamID)
	reportByNoRead := h.newReport(t, noReadAuthor.SteamID, h.newPlainUser(t).SteamID)

	_, err := h.env.reports.CreateMessage(t.Context(), reportByAdmin.ReportID, adminAuthor, ban.RequestMessageBodyMD{BodyMD: "admin report message"})
	require.NoError(t, err)
	_, err = h.env.reports.CreateMessage(t.Context(), reportByPlain.ReportID, plainAuthor, ban.RequestMessageBodyMD{BodyMD: "plain report message"})
	require.NoError(t, err)

	t.Run("report admin author can read", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, adminAuthor)

		resp, err := client.ReportMessages(t.Context(), &v1.ReportMessagesRequest{ReportId: &reportByAdmin.ReportID})
		require.NoError(t, err)
		require.Len(t, resp.GetMessages(), 1)
		require.Equal(t, "admin report message", resp.GetMessages()[0].GetMessageMd())
	})

	t.Run("report admin who is not a participant is denied", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, adminOther)

		_, err := client.ReportMessages(t.Context(), &v1.ReportMessagesRequest{ReportId: &reportByPlain.ReportID})
		requireCode(t, connect.CodePermissionDenied, err)
	})

	t.Run("reader without admin is denied", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, reader)

		_, err := client.ReportMessages(t.Context(), &v1.ReportMessagesRequest{ReportId: &reportByPlain.ReportID})
		requireCode(t, connect.CodeInternal, err)
	})

	t.Run("author without report read is denied", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, noReadAuthor)

		_, err := client.ReportMessages(t.Context(), &v1.ReportMessagesRequest{ReportId: &reportByNoRead.ReportID})
		requireCode(t, connect.CodePermissionDenied, err)
	})

	t.Run("author with report read can read own messages", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, plainAuthor)

		resp, err := client.ReportMessages(t.Context(), &v1.ReportMessagesRequest{ReportId: &reportByPlain.ReportID})
		require.NoError(t, err)
		require.Len(t, resp.GetMessages(), 1)
	})
}

func TestReportService_ReportMessageCreate(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	user := h.newPlainUser(t)
	report := h.newReport(t, user.SteamID, h.newPlainUser(t).SteamID)

	t.Run("author creates", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, user)

		resp, err := client.ReportMessageCreate(t.Context(), &v1.ReportMessageCreateRequest{
			ReportId: &report.ReportID,
			BodyMd:   new("additional detail"),
		})
		require.NoError(t, err)
		require.Positive(t, resp.GetReportMessage().GetReportMessageId())
		require.Equal(t, "additional detail", resp.GetReportMessage().GetMessageMd())
	})

	t.Run("anonymous is denied", func(t *testing.T) {
		t.Parallel()

		client := banv1connect.NewReportServiceClient(h.server.Client(), h.server.URL)

		_, err := client.ReportMessageCreate(t.Context(), &v1.ReportMessageCreateRequest{
			ReportId: &report.ReportID,
			BodyMd:   new("anonymous message"),
		})
		requireCode(t, connect.CodeUnauthenticated, err)
	})
}

func TestReportService_ReportMessageEdit(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	user := h.newPlainUser(t)
	report := h.newReport(t, user.SteamID, h.newPlainUser(t).SteamID)

	msg, err := h.env.reports.CreateMessage(t.Context(), report.ReportID, user, ban.RequestMessageBodyMD{BodyMD: "original detail"})
	require.NoError(t, err)

	admin := h.newRPCUserWithPerms(t, "PERMISSION_REPORT_ADMIN", "PERMISSION_REPORT_READ", "PERMISSION_REPORT_WRITE")
	reader := h.newRPCUserWithPerms(t, "PERMISSION_REPORT_READ")

	t.Run("report admin edits", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, admin)

		resp, err := client.ReportMessageEdit(t.Context(), &v1.ReportMessageEditRequest{
			ReportMessageId: &msg.ReportMessageID,
			BodyMd:          new("edited detail"),
		})
		require.NoError(t, err)
		require.Equal(t, "edited detail", resp.GetMessage().GetMessageMd())
	})

	t.Run("reader without admin is denied", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, reader)

		_, err := client.ReportMessageEdit(t.Context(), &v1.ReportMessageEditRequest{
			ReportMessageId: &msg.ReportMessageID,
			BodyMd:          new("mod edit"),
		})
		requireCode(t, connect.CodeInternal, err)
	})
}

func TestReportService_ReportMessageDelete(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	user := h.newPlainUser(t)
	report := h.newReport(t, user.SteamID, h.newPlainUser(t).SteamID)

	msg, err := h.env.reports.CreateMessage(t.Context(), report.ReportID, user, ban.RequestMessageBodyMD{BodyMD: "detail to delete"})
	require.NoError(t, err)

	admin := h.newRPCUserWithPerms(t, "PERMISSION_REPORT_ADMIN", "PERMISSION_REPORT_READ", "PERMISSION_REPORT_WRITE")

	t.Run("report admin deletes", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, admin)

		_, err := client.ReportMessageDelete(t.Context(), &v1.ReportMessageDeleteRequest{ReportMessageId: &msg.ReportMessageID})
		require.NoError(t, err)

		// GetReportMessageByID has no deleted filter, so a soft deleted
		// message is still returned with Deleted=true.
		fetched, err := h.env.reportRepo.GetReportMessageByID(t.Context(), msg.ReportMessageID)
		require.NoError(t, err)
		require.True(t, fetched.Deleted)
	})

	t.Run("unknown message", func(t *testing.T) {
		t.Parallel()

		client := h.reportClient(t, admin)

		_, err := client.ReportMessageDelete(t.Context(), &v1.ReportMessageDeleteRequest{ReportMessageId: new(int32(99999999))})
		requireCode(t, connect.CodeInternal, err)
	})
}

func TestExportService_GetTF2BD(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	cheater := h.newPlainUser(t).SteamID
	spammer := h.newPlainUser(t).SteamID

	deletedTarget := h.newPlainUser(t).SteamID
	deleted := h.newBan(t, deletedTarget)
	require.NoError(t, h.env.bans.Delete(t.Context(), &deleted, false))

	h.newBan(t, cheater)
	h.newBan(t, spammer, func(o *ban.Opts) { o.Reason = reason.Spam })

	t.Run("missing key is denied", func(t *testing.T) {
		t.Parallel()

		client := h.exportClient(t, h.newPlainUser(t))

		_, err := client.GetTF2BD(t.Context(), &v1.GetTF2BDRequest{})
		requireCode(t, connect.CodePermissionDenied, err)
	})

	t.Run("wrong key is denied", func(t *testing.T) {
		t.Parallel()

		client := h.exportClient(t, h.newPlainUser(t))

		_, err := client.GetTF2BD(t.Context(), &v1.GetTF2BDRequest{Key: new("wrong-key")})
		requireCode(t, connect.CodePermissionDenied, err)
	})

	t.Run("valid key returns cheaters only", func(t *testing.T) {
		t.Parallel()

		client := h.exportClient(t, h.newPlainUser(t))

		resp, err := client.GetTF2BD(t.Context(), &v1.GetTF2BDRequest{Key: new("export-test-key")})
		require.NoError(t, err)
		require.Equal(t, "https://raw.githubusercontent.com/PazerOP/tf2_bot_detector/master/schemas/v3/playerlist.schema.json", resp.GetSchema())
		require.Contains(t, resp.GetFileInfo().GetTitle(), "gbans-test")

		ids := make([]string, 0, len(resp.GetPlayers()))
		for _, player := range resp.GetPlayers() {
			ids = append(ids, player.GetSteamId())
		}

		require.Contains(t, ids, string(cheater.Steam3()))
		require.NotContains(t, ids, string(spammer.Steam3()))
		require.NotContains(t, ids, string(deletedTarget.Steam3()))
	})
}

func TestExportService_GetValveSteamID(t *testing.T) {
	t.Parallel()

	h := newRPCHarness(t)
	banned := h.newPlainUser(t).SteamID
	spammer := h.newPlainUser(t).SteamID

	h.newBan(t, banned)
	h.newBan(t, spammer, func(o *ban.Opts) { o.Reason = reason.Spam })

	t.Run("missing key is denied", func(t *testing.T) {
		t.Parallel()

		client := h.exportClient(t, h.newPlainUser(t))

		_, err := client.GetValveSteamID(t.Context(), &v1.GetValveSteamIDRequest{})
		requireCode(t, connect.CodePermissionDenied, err)
	})

	t.Run("literal key placeholder is denied", func(t *testing.T) {
		t.Parallel()

		client := h.exportClient(t, h.newPlainUser(t))

		_, err := client.GetValveSteamID(t.Context(), &v1.GetValveSteamIDRequest{Key: new("key")})
		requireCode(t, connect.CodePermissionDenied, err)
	})

	t.Run("valid key returns ban lines", func(t *testing.T) {
		t.Parallel()

		client := h.exportClient(t, h.newPlainUser(t))

		resp, err := client.GetValveSteamID(t.Context(), &v1.GetValveSteamIDRequest{Key: new("export-test-key")})
		require.NoError(t, err)

		// GetValveSteamID has no reason filter, unlike GetTF2BD, so spam bans
		// are exported as well. Pinned until export_service.go:83 is fixed.
		require.True(t, slices.Contains(resp.GetBanLines(), "banid 0 "+string(banned.Steam(false))))
		require.True(t, slices.Contains(resp.GetBanLines(), "banid 0 "+string(spammer.Steam(false))))
	})
}
