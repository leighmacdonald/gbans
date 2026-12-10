package config

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-viper/mapstructure/v2"
	"github.com/leighmacdonald/gbans/internal/anticheat"
	"github.com/leighmacdonald/gbans/internal/asset"
	"github.com/leighmacdonald/gbans/internal/ban"
	"github.com/leighmacdonald/gbans/internal/chat"
	"github.com/leighmacdonald/gbans/internal/config/link"
	"github.com/leighmacdonald/gbans/internal/datetime"
	"github.com/leighmacdonald/gbans/internal/demo"
	"github.com/leighmacdonald/gbans/internal/discord"
	"github.com/leighmacdonald/gbans/internal/json"
	"github.com/leighmacdonald/gbans/internal/log"
	"github.com/leighmacdonald/gbans/internal/network"
	"github.com/leighmacdonald/gbans/internal/network/ip2location"
	"github.com/leighmacdonald/gbans/internal/network/scp"
	"github.com/leighmacdonald/gbans/internal/patreon"
	"github.com/leighmacdonald/gbans/pkg/stringutil"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"github.com/mitchellh/go-homedir"
	"github.com/robfig/cron/v3"
	"github.com/spf13/viper"
)

var (
	ErrInvalidConfig  = errors.New("invalid config value")
	ErrSteamAPIKey    = errors.New("failed to set steam api key")
	ErrReadConfig     = errors.New("failed to read config file")
	ErrFormatConfig   = errors.New("config file format invalid")
	ErrDecodeDuration = errors.New("failed to decode duration")

	// steamKeyMu serializes steamid.SetKey, which updates a package-global in
	// the steamid library; config reloads can happen concurrently.
	steamKeyMu sync.Mutex //nolint:gochecknoglobals
)

// Static defines non-dynamic config values that cannot be changed during runtime. These
// are loaded via the config file.
type Static struct {
	Owner               string   `mapstructure:"owner" json:"-"`
	SteamKey            string   `mapstructure:"steam_key" json:"-"`
	ExternalURL         string   `mapstructure:"external_url" json:"-"`
	HTTPHost            string   `mapstructure:"http_host" json:"-"`
	HTTPPort            uint16   `mapstructure:"http_port" json:"-"`
	HTTPStaticPath      string   `mapstructure:"http_static_path" json:"-"`
	HTTPCookieKey       string   `mapstructure:"http_cookie_key" json:"-"`
	HTTPClientTimeout   int      `mapstructure:"http_client_timeout" json:"-"`
	HTTPCORSEnabled     bool     `mapstructure:"http_cors_enabled"  json:"-"`
	HTTPCorsOrigins     []string `mapstructure:"http_cors_origins" json:"-"`
	DatabaseDSN         string   `mapstructure:"database_dsn" json:"-"`
	DatabaseAutoMigrate bool     `mapstructure:"database_auto_migrate" json:"-"`
	DatabaseLogQueries  bool     `mapstructure:"database_log_queries" json:"-"`
	PrometheusEnabled   bool     `mapstructure:"prometheus_enabled" json:"-"`
	InternalHost        string   `mapstructure:"http_internal_host" json:"-"`
	InternalPort        uint16   `mapstructure:"http_internal_port" json:"-"`
	PProfEnabled        bool     `mapstructure:"pprof_enabled" json:"-"`
	ClientprefsEnabled  bool     `mapstructure:"clientprefs_enabled" json:"-"`
}

// Addr returns the address in host:port format.
func (s Static) Addr() string {
	return net.JoinHostPort(s.HTTPHost, strconv.Itoa(int(s.HTTPPort)))
}

// InternalAddr returns the metrics/pprof listener address in host:port format.
// It is kept separate from Addr so it can be bound to an internal interface.
func (s Static) InternalAddr() string {
	return net.JoinHostPort(s.InternalHost, strconv.Itoa(int(s.InternalPort)))
}

// Config is the root config container.
type Config struct {
	// Loaded from the config file.
	Static

	// General config opts.
	General *General
	Debug   *Debug

	// Package configs.
	Demo        *demo.Config
	Filters     *chat.Config
	Discord     *discord.Config
	Log         *log.Config
	GeoLocation *ip2location.Config
	Patreon     *patreon.Config
	SSH         *scp.Config
	Network     *network.Config
	LocalStore  *asset.Config
	Exports     *ban.Config
	Anticheat   *anticheat.Config
	Stats       *Stats
}

const (
	defaultStatsRefreshSchedule = "5 0 * * *"
	// DefaultRatingAlgorithm is the skill calculation used when no algorithm
	// has been configured.
	DefaultRatingAlgorithm = "trueskill"
	// DefaultBalanceAlgorithm is the team balancer used when no algorithm has
	// been configured.
	DefaultBalanceAlgorithm = "alternating"
)

// Stats holds statistics subsystem settings that are editable at runtime.
type Stats struct {
	// RefreshSchedule is a 5-field cron expression controlling when the stats
	// materialized views are refreshed.
	RefreshSchedule string
	// RatingAlgorithm selects the skill calculation implementation. Changing
	// it requires a restart and rebases every player's rating on the next
	// stats refresh.
	RatingAlgorithm string
	// BalanceAlgorithm selects the team balancing implementation. Changing it
	// requires a restart.
	BalanceAlgorithm string
}

// StatsRefreshSchedule returns the configured materialized-view refresh cron
// expression, or an empty string when no stats configuration is present.
func (c Config) StatsRefreshSchedule() string {
	if c.Stats == nil {
		return ""
	}

	return c.Stats.RefreshSchedule
}

// RatingAlgorithm returns the configured rating algorithm, falling back to the
// default for configs written before the setting existed.
func (c Config) RatingAlgorithm() string {
	if c.Stats == nil || strings.TrimSpace(c.Stats.RatingAlgorithm) == "" {
		return DefaultRatingAlgorithm
	}

	return c.Stats.RatingAlgorithm
}

// BalanceAlgorithm returns the configured team balancer, falling back to the
// default for configs written before the setting existed.
func (c Config) BalanceAlgorithm() string {
	if c.Stats == nil || strings.TrimSpace(c.Stats.BalanceAlgorithm) == "" {
		return DefaultBalanceAlgorithm
	}

	return c.Stats.BalanceAlgorithm
}

func (c Config) ExtURLRaw(path string, args ...any) string {
	return strings.TrimRight(c.ExternalURL, "/") + fmt.Sprintf(strings.TrimLeft(path, "."), args...)
}

type RunMode string

const (
	// ReleaseMode is production mode, minimal logging.
	ReleaseMode RunMode = "release"
	// DebugMode has much more logging and uses non-embedded assets.
	DebugMode RunMode = "debug"
	// TestMode is for unit tests.
	TestMode RunMode = "test"
)

// String returns the string value of the RunMode.
func (rm RunMode) String() string {
	return string(rm)
}

type FileServeMode string

const (
	LocalMode FileServeMode = "local"
)

type General struct {
	sync.RWMutex

	SiteName           string
	SiteDescription    string
	Mode               RunMode
	FileServeMode      FileServeMode
	SrcdsLogAddr       string
	AssetURL           string
	Favicon            string
	BannerImage        string
	DefaultRoute       string
	NewsEnabled        bool
	ForumsEnabled      bool
	ContestsEnabled    bool
	WikiEnabled        bool
	StatsEnabled       bool
	ServersEnabled     bool
	ReportsEnabled     bool
	ChatlogsEnabled    bool
	DemosEnabled       bool
	PlayerqueueEnabled bool
	SpeedrunsEnabled   bool
	AwardsEnabled      bool
	AnonmodEnabled     bool
	SentryDSN          string
	SentryDSNWeb       string
	MGEEnabled         bool
}

func (c *General) FaviconURL() string {
	if c.Favicon == "" {
		return ""
	}

	return c.AssetURL + c.Favicon
}

func (c *General) BannerImageURL() string {
	if c.BannerImage == "" {
		return ""
	}

	if strings.HasPrefix(c.BannerImage, "http") {
		return c.BannerImage
	}

	return c.AssetURL + c.BannerImage
}

type Debug struct {
	sync.RWMutex

	SkipOpenIDValidation bool
	// Will send the `logaddress_add <ip>:<port>` rcon command to all enabled servers so that
	// you can forward them to yourself for testing. This does not remove any existing entries.
	AddRCONLogAddress string
}

type Configuration struct {
	sync.RWMutex

	repository    Repo
	static        Static
	currentConfig Config
}

func NewConfiguration(ctx context.Context, static Static, repository Repo) (*Configuration, error) {
	conf := &Configuration{
		static:     static,
		repository: repository,
		currentConfig: Config{
			Static:      static,
			General:     &General{},
			Debug:       &Debug{},
			Filters:     &chat.Config{},
			Discord:     &discord.Config{},
			Demo:        &demo.Config{},
			Log:         &log.Config{},
			GeoLocation: &ip2location.Config{},
			Patreon:     &patreon.Config{},
			SSH:         &scp.Config{},
			Network:     &network.Config{},
			LocalStore:  &asset.Config{},
			Exports:     &ban.Config{},
			Anticheat:   &anticheat.Config{},
			Stats: &Stats{
				RefreshSchedule:  defaultStatsRefreshSchedule,
				RatingAlgorithm:  DefaultRatingAlgorithm,
				BalanceAlgorithm: DefaultBalanceAlgorithm,
			},
		},
	}

	if err := repository.Init(ctx); err != nil {
		return nil, err
	}

	if errReload := conf.reload(ctx); errReload != nil {
		slog.Error("Failed to reload config", slog.String("error", errReload.Error()))

		return nil, errReload
	}

	return conf, nil
}

func (c *Configuration) Write(ctx context.Context, config Config) error {
	if err := validateStatsRefreshSchedule(config.StatsRefreshSchedule()); err != nil {
		return err
	}

	if !strings.HasSuffix(config.General.AssetURL, "/") {
		config.General.AssetURL += "/"
	}

	if err := c.repository.Write(ctx, config); err != nil {
		slog.Error("Failed to write new config", slog.String("error", err.Error()))

		return err
	}

	// Reload the in-memory config so that Get/Info and all consumers observe
	// the saved values immediately instead of after an app restart.
	if err := c.reload(ctx); err != nil {
		slog.Error("Failed to reload config after write", slog.String("error", err.Error()))

		return err
	}

	return nil
}

func (c *Configuration) Config() Config {
	c.RLock()
	defer c.RUnlock()

	return c.currentConfig
}

// StatsRefreshSchedule returns the cron expression used to refresh the stats
// materialized views. It is safe to call from the stats scheduler while the
// configuration is reloaded.
func (c *Configuration) StatsRefreshSchedule() string {
	return c.Config().StatsRefreshSchedule()
}

// RatingAlgorithm returns the configured skill calculation algorithm.
func (c *Configuration) RatingAlgorithm() string {
	return c.Config().RatingAlgorithm()
}

// BalanceAlgorithm returns the configured team balancing algorithm.
func (c *Configuration) BalanceAlgorithm() string {
	return c.Config().BalanceAlgorithm()
}

// AnonmodEnabled reports whether the anonymized moderator feature is
// currently enabled.
func (c *Configuration) AnonmodEnabled() bool {
	conf := c.Config()

	conf.General.RLock()
	defer conf.General.RUnlock()

	return conf.General.AnonmodEnabled
}

// AwardsEnabled reports whether player awards are currently enabled.
func (c *Configuration) AwardsEnabled() bool {
	conf := c.Config()

	conf.General.RLock()
	defer conf.General.RUnlock()

	return conf.General.AwardsEnabled
}

func (c *Configuration) reload(ctx context.Context) error {
	config, errConfig := c.repository.Read(ctx)
	if errConfig != nil {
		return errConfig
	}

	config.Static = c.static

	// Update the global base url.
	link.SetBaseURL(config.ExternalURL)

	c.Lock()
	c.currentConfig = config
	c.Unlock()

	steamKeyMu.Lock()
	errSteam := steamid.SetKey(config.SteamKey)
	steamKeyMu.Unlock()

	if errSteam != nil {
		return errors.Join(errSteam, ErrSteamAPIKey)
	}

	return nil
}

func ReadStaticConfig() (Static, error) {
	setDefaultConfigValues()

	var config Static
	if errReadConfig := viper.ReadInConfig(); errReadConfig != nil {
		return config, errors.Join(errReadConfig, ErrReadConfig)
	}

	if errUnmarshal := viper.Unmarshal(&config, viper.DecodeHook(mapstructure.DecodeHookFunc(decodeDuration()))); errUnmarshal != nil {
		return config, errors.Join(errUnmarshal, ErrFormatConfig)
	}

	if strings.HasPrefix(config.DatabaseDSN, "pgx://") {
		config.DatabaseDSN = strings.Replace(config.DatabaseDSN, "pgx://", "postgres://", 1)
	}

	if _, errParse := url.Parse(config.DatabaseDSN); errParse != nil {
		return config, fmt.Errorf("%w: %s", ErrInvalidConfig, "database_dsn")
	}

	if len(config.SteamKey) != 32 {
		return config, fmt.Errorf("%w: %s", ErrInvalidConfig, "steam_key")
	}

	ownerSID := steamid.New(config.Owner)
	if !ownerSID.Valid() {
		return config, fmt.Errorf("%w: %s", ErrInvalidConfig, "owner")
	}

	if config.ExternalURL == "" {
		return config, fmt.Errorf("%w: %s", ErrInvalidConfig, "external_url")
	}

	if parsed, errParse := url.Parse(config.ExternalURL); errParse != nil || parsed.Host == "" {
		return config, fmt.Errorf("%w: %s", ErrInvalidConfig, "external_url")
	}

	if !slices.Contains(config.HTTPCorsOrigins, config.ExternalURL) {
		config.HTTPCorsOrigins = append(config.HTTPCorsOrigins, config.ExternalURL)
	}

	if len(config.HTTPCookieKey) < 10 {
		return config, fmt.Errorf("%w: %s", ErrInvalidConfig, "http_cookie_key")
	}

	return config, nil
}

//nolint:tagliatelle
type GithubRelease struct {
	URL             string    `json:"url"`
	HTMLUrl         string    `json:"html_url"`
	AssetsURL       string    `json:"assets_url"`
	UploadURL       string    `json:"upload_url"`
	TarballURL      string    `json:"tarball_url"`
	ZipballURL      string    `json:"zipball_url"`
	ID              int       `json:"id"`
	NodeID          string    `json:"node_id"`
	TagName         string    `json:"tag_name"`
	TargetCommitish string    `json:"target_commitish"`
	Name            string    `json:"name"`
	Body            string    `json:"body"`
	Draft           bool      `json:"draft"`
	Prerelease      bool      `json:"prerelease"`
	CreatedAt       time.Time `json:"created_at"`
	PublishedAt     time.Time `json:"published_at"`
	Author          struct {
		Login             string `json:"login"`
		ID                int    `json:"id"`
		NodeID            string `json:"node_id"`
		AvatarURL         string `json:"avatar_url"`
		GravatarID        string `json:"gravatar_id"`
		URL               string `json:"url"`
		HTMLUrl           string `json:"html_url"`
		FollowersURL      string `json:"followers_url"`
		FollowingURL      string `json:"following_url"`
		GistsURL          string `json:"gists_url"`
		StarredURL        string `json:"starred_url"`
		SubscriptionsURL  string `json:"subscriptions_url"`
		OrganizationsURL  string `json:"organizations_url"`
		ReposURL          string `json:"repos_url"`
		EventsURL         string `json:"events_url"`
		ReceivedEventsURL string `json:"received_events_url"`
		Type              string `json:"type"`
		SiteAdmin         bool   `json:"site_admin"`
	} `json:"author"`
	Assets []struct {
		URL                string    `json:"url"`
		BrowserDownloadURL string    `json:"browser_download_url"`
		ID                 int       `json:"id"`
		NodeID             string    `json:"node_id"`
		Name               string    `json:"name"`
		Label              string    `json:"label"`
		State              string    `json:"state"`
		ContentType        string    `json:"content_type"`
		Size               int       `json:"size"`
		DownloadCount      int       `json:"download_count"`
		CreatedAt          time.Time `json:"created_at"`
		UpdatedAt          time.Time `json:"updated_at"`
		Uploader           struct {
			Login             string `json:"login"`
			ID                int    `json:"id"`
			NodeID            string `json:"node_id"`
			AvatarURL         string `json:"avatar_url"`
			GravatarID        string `json:"gravatar_id"`
			URL               string `json:"url"`
			HTMLUrl           string `json:"html_url"`
			FollowersURL      string `json:"followers_url"`
			FollowingURL      string `json:"following_url"`
			GistsURL          string `json:"gists_url"`
			StarredURL        string `json:"starred_url"`
			SubscriptionsURL  string `json:"subscriptions_url"`
			OrganizationsURL  string `json:"organizations_url"`
			ReposURL          string `json:"repos_url"`
			EventsURL         string `json:"events_url"`
			ReceivedEventsURL string `json:"received_events_url"`
			Type              string `json:"type"`
			SiteAdmin         bool   `json:"site_admin"`
		} `json:"uploader"`
	} `json:"assets"`
}

var ErrGithubRelease = errors.New("failed to load github release")

func getGithubReleases(ctx context.Context) ([]GithubRelease, error) {
	req, errReq := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.github.com/repos/leighmacdonald/gbans/releases", nil)
	if errReq != nil {
		return nil, fmt.Errorf("%w: %w", ErrGithubRelease, errReq)
	}

	req.Header.Add("Accept", "application/vnd.github+json")
	req.Header.Add("X-Github-Api-Version", "2022-11-28")

	client := &http.Client{}

	resp, errResp := client.Do(req)
	if errResp != nil {
		return nil, fmt.Errorf("%w: %w", ErrGithubRelease, errResp)
	}

	defer func() {
		if err := resp.Body.Close(); err != nil {
			slog.Error("Failed to close github releases body", slog.String("error", err.Error()))
		}
	}()

	releases, err := json.Decode[[]GithubRelease](resp.Body)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrGithubRelease, err)
	}

	return releases, nil
}

// validateStatsRefreshSchedule ensures the admin-saved cron expression parses
// as a standard 5-field expression. gocron schedules the refresh job with
// cron.ParseStandard, so validating with the same parser guarantees the value
// will be accepted when the job is (re)registered.
func validateStatsRefreshSchedule(schedule string) error {
	if schedule = strings.TrimSpace(schedule); schedule == "" {
		return fmt.Errorf("%w: stats refresh schedule cannot be empty", ErrInvalidConfig)
	}

	if _, err := cron.ParseStandard(schedule); err != nil {
		return fmt.Errorf("%w: stats refresh schedule: %w", ErrInvalidConfig, err)
	}

	return nil
}

// decodeDuration automatically parses the string duration type (1s,1m,1h,etc.) into a real time.Duration type.
func decodeDuration() mapstructure.DecodeHookFuncType {
	return func(f reflect.Type, target reflect.Type, data any) (any, error) {
		if f.Kind() != reflect.String {
			return data, nil
		}

		// t.TypeOf doesn't seem to work with time.Duration, so just grug it.
		if !strings.HasSuffix(target.String(), "Duration") && !strings.HasSuffix(target.String(), "Freq") {
			return data, nil
		}

		durString, ok := data.(string)
		if !ok {
			return nil, ErrDecodeDuration
		}

		duration, errDuration := datetime.ParseUserStringDuration(durString)
		if errDuration != nil {
			return nil, errors.Join(errDuration, fmt.Errorf("%w: %s", ErrDecodeDuration, target.String()))
		}

		return duration, nil
	}
}

func setDefaultConfigValues() {
	if home, errHomeDir := homedir.Dir(); errHomeDir != nil {
		viper.AddConfigPath(home)
	}

	viper.AddConfigPath(".")
	viper.SetConfigName("gbans")
	viper.SetConfigType("yml")
	viper.SetEnvPrefix("gbans")
	viper.SetEnvKeyReplacer(strings.NewReplacer(".", "_"))
	viper.AutomaticEnv()

	//nolint:gosec
	defaultConfig := map[string]any{
		"owner":                 "",
		"external_url":          "",
		"steam_key":             "",
		"http_host":             "127.0.0.1",
		"http_port":             6006,
		"http_static_path":      "frontend/dist",
		"http_cookie_key":       stringutil.SecureRandomString(32),
		"http_client_timeout":   "10",
		"http_cors_enabled":     true,
		"http_cors_origins":     []string{"http://gbans.localhost"},
		"database_dsn":          "postgresql://gbans:gbans@localhost/gbans", //nolint:gosec
		"database_auto_migrate": true,
		"database_log_queries":  false,
		"prometheus_enabled":    false,
		"http_internal_host":    "127.0.0.1",
		"http_internal_port":    6605,
		"pprof_enabled":         false,
		"clientprefs_enabled":   true,
	}

	for configKey, value := range defaultConfig {
		viper.SetDefault(configKey, value)
	}

	if errWriteConfig := viper.SafeWriteConfig(); errWriteConfig != nil {
		return
	}
}

func NewMemConfigRepository(conf Config) *MemConfigRepository {
	return &MemConfigRepository{config: conf, mutex: &sync.RWMutex{}}
}

type MemConfigRepository struct {
	config Config
	mutex  *sync.RWMutex
}

func (m *MemConfigRepository) Init(_ context.Context) error { return nil }

func (m *MemConfigRepository) Config() Config {
	m.mutex.RLock()
	defer m.mutex.RUnlock()

	return m.config
}

func (m *MemConfigRepository) Read(_ context.Context) (Config, error) {
	m.mutex.RLock()
	defer m.mutex.RUnlock()

	return m.config, nil
}

func (m *MemConfigRepository) Write(_ context.Context, config Config) error {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	m.config = config

	return nil
}
