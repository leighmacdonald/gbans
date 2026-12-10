package config

import (
	"context"
	"errors"
	"strings"
	"sync"

	"github.com/leighmacdonald/gbans/internal/anticheat"
	"github.com/leighmacdonald/gbans/internal/asset"
	"github.com/leighmacdonald/gbans/internal/ban"
	"github.com/leighmacdonald/gbans/internal/chat"
	"github.com/leighmacdonald/gbans/internal/database"
	"github.com/leighmacdonald/gbans/internal/demo"
	"github.com/leighmacdonald/gbans/internal/discord"
	"github.com/leighmacdonald/gbans/internal/log"
	"github.com/leighmacdonald/gbans/internal/network"
	"github.com/leighmacdonald/gbans/internal/network/ip2location"
	"github.com/leighmacdonald/gbans/internal/network/scp"
	"github.com/leighmacdonald/gbans/internal/patreon"
)

type Repo interface {
	Init(ctx context.Context) error
	Config() Config
	Read(ctx context.Context) (Config, error)
	Write(ctx context.Context, conf Config) error
}

type Repository struct {
	database.Database

	conf Config
	mu   sync.RWMutex
}

func NewRepository(db database.Database) *Repository {
	return &Repository{Database: db, conf: Config{}}
}

func (c *Repository) Config() Config {
	c.mu.RLock()
	defer c.mu.RUnlock()

	return c.conf
}

func (c *Repository) Read(ctx context.Context) (Config, error) {
	const query = `
		SELECT general_site_name, COALESCE(general_site_description, ''), general_mode, general_file_serve_mode, general_srcds_log_addr, general_asset_url,
		       general_default_route, general_news_enabled, general_forums_enabled, general_contests_enabled, general_wiki_enabled,
		       general_stats_enabled, general_servers_enabled, general_reports_enabled,general_chatlogs_enabled, general_demos_enabled,
			   general_speedruns_enabled, general_playerqueue_enabled, COALESCE(general_favicon, ''), COALESCE(general_sentry_dsn, ''), COALESCE(general_sentry_dsn_web, ''),
			   COALESCE(general_mge_enabled, false), COALESCE(general_banner_image, ''), COALESCE(general_anonmod_enabled, false),
			   COALESCE(general_awards_enabled, false),

		       filters_enabled, filters_dry, filters_ping_discord, filters_max_weight, filters_warning_timeout, filters_warning_limit, filters_check_timeout, filters_match_timeout,

		       demo_cleanup_enabled, demo_cleanup_strategy, demo_cleanup_min_pct, demo_cleanup_mount, demo_count_limit, COALESCE(demo_parser_url, 'http://localhost:8811/'),

		       patreon_enabled, patreon_client_id, patreon_client_secret, patreon_creator_access_token, patreon_creator_refresh_token, patreon_integrations_enabled,

		       discord_enabled, discord_app_id, discord_app_secret, discord_link_id, discord_token, discord_guild_id, discord_log_channel_id,
		       discord_public_log_channel_enabled, discord_public_log_channel_id, discord_public_match_log_channel_id, discord_mod_ping_role_id,
		       discord_bot_enabled, discord_integrations_enabled, discord_vote_log_channel_id ,discord_appeal_log_channel_id,
		       discord_ban_log_channel_id, discord_forum_log_channel_id, discord_word_filter_log_channel_id, discord_kick_log_channel_id,
			   discord_seed_channel_id, discord_chat_log_channel_id, discord_chat_log_enabled,
			   discord_chat_filter_warn_log_channel_id,

		       logging_level, logging_file, logging_http_enabled, logging_http_otel_enabled, logging_http_level,

		       ip2location_enabled, ip2location_cache_path, ip2location_token, ip2location_update_interval_days,

		       debug_skip_open_id_validation, debug_add_rcon_log_address,

		       local_store_path_root,

		       ssh_enabled, ssh_username, ssh_password, ssh_port, ssh_private_key_path, ssh_update_interval, ssh_timeout,
		       ssh_demo_path_fmt, ssh_stac_path_fmt, ssh_host_key_strategy,

		       exports_bd_enabled, exports_valve_enabled, exports_authorized_keys,

		       anticheat_enabled, anticheat_action, anticheat_duration, anticheat_max_aim_snap, anticheat_max_psilent, anticheat_max_bhop,
		       anticheat_max_fake_ang, anticheat_max_cmd_num, anticheat_max_too_many_connections, anticheat_max_cheat_cvar,
		       anticheat_max_oob_var, anticheat_max_invalid_user_cmd, discord_anticheat_channel_id,

		       network_sdr_enabled, stats_refresh_schedule, stats_rating_algorithm, stats_balance_algorithm
		 FROM config`

	var (
		cfg = Config{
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
			Stats:       &Stats{},
		}
		authorizedKeys []string
	)

	err := c.QueryRow(ctx, query).
		Scan(&cfg.General.SiteName, &cfg.General.SiteDescription, &cfg.General.Mode, &cfg.General.FileServeMode, &cfg.General.SrcdsLogAddr, &cfg.General.AssetURL,
			&cfg.General.DefaultRoute, &cfg.General.NewsEnabled, &cfg.General.ForumsEnabled, &cfg.General.ContestsEnabled, &cfg.General.WikiEnabled,
			&cfg.General.StatsEnabled, &cfg.General.ServersEnabled, &cfg.General.ReportsEnabled, &cfg.General.ChatlogsEnabled, &cfg.General.DemosEnabled, &cfg.General.SpeedrunsEnabled,
			&cfg.General.PlayerqueueEnabled, &cfg.General.Favicon, &cfg.General.SentryDSN, &cfg.General.SentryDSNWeb,
			&cfg.General.MGEEnabled, &cfg.General.BannerImage, &cfg.General.AnonmodEnabled,
			&cfg.General.AwardsEnabled,
			&cfg.Filters.Enabled, &cfg.Filters.Dry, &cfg.Filters.PingDiscord, &cfg.Filters.MaxWeight, &cfg.Filters.WarningTimeout, &cfg.Filters.WarningLimit, &cfg.Filters.CheckTimeout, &cfg.Filters.MatchTimeout,
			&cfg.Demo.DemoCleanupEnabled, &cfg.Demo.DemoCleanupStrategy, &cfg.Demo.DemoCleanupMinPct, &cfg.Demo.DemoCleanupMount, &cfg.Demo.DemoCountLimit, &cfg.Demo.DemoParserURL,
			&cfg.Patreon.Enabled, &cfg.Patreon.ClientID, &cfg.Patreon.ClientSecret, &cfg.Patreon.CreatorAccessToken, &cfg.Patreon.CreatorRefreshToken, &cfg.Patreon.IntegrationsEnabled,
			&cfg.Discord.Enabled, &cfg.Discord.AppID, &cfg.Discord.AppSecret, &cfg.Discord.LinkID, &cfg.Discord.Token, &cfg.Discord.GuildID, &cfg.Discord.LogChannelID,
			&cfg.Discord.PublicLogChannelEnable, &cfg.Discord.PublicLogChannelID, &cfg.Discord.PublicMatchLogChannelID, &cfg.Discord.ModPingRoleID,
			&cfg.Discord.BotEnabled, &cfg.Discord.IntegrationsEnabled, &cfg.Discord.VoteLogChannelID, &cfg.Discord.AppealLogChannelID,
			&cfg.Discord.BanLogChannelID, &cfg.Discord.ForumLogChannelID, &cfg.Discord.WordFilterLogChannelID, &cfg.Discord.KickLogChannelID,
			&cfg.Discord.SeedChannelID, &cfg.Discord.ChatLogChannelID, &cfg.Discord.ChatLogEnabled,
			&cfg.Discord.ChatFilterWarnChannelID,
			&cfg.Log.Level, &cfg.Log.File, &cfg.Log.HTTPEnabled, &cfg.Log.HTTPOtelEnabled, &cfg.Log.HTTPLevel,
			&cfg.GeoLocation.Enabled, &cfg.GeoLocation.CachePath, &cfg.GeoLocation.Token, &cfg.GeoLocation.UpdateIntervalDays,
			&cfg.Debug.SkipOpenIDValidation, &cfg.Debug.AddRCONLogAddress,
			&cfg.LocalStore.PathRoot,
			&cfg.SSH.Enabled, &cfg.SSH.Username, &cfg.SSH.Password, &cfg.SSH.Port, &cfg.SSH.PrivateKeyPath, &cfg.SSH.UpdateInterval,
			&cfg.SSH.Timeout, &cfg.SSH.DemoPathFmt, &cfg.SSH.StacPathFmt, &cfg.SSH.HostKeyStrategy,
			&cfg.Exports.BDEnabled, &cfg.Exports.ValveEnabled, &authorizedKeys,
			&cfg.Anticheat.Enabled, &cfg.Anticheat.Action, &cfg.Anticheat.Duration, &cfg.Anticheat.MaxAimSnap, &cfg.Anticheat.MaxPsilent,
			&cfg.Anticheat.MaxBhop, &cfg.Anticheat.MaxFakeAng, &cfg.Anticheat.MaxCmdNum, &cfg.Anticheat.MaxTooManyConnections,
			&cfg.Anticheat.MaxCheatCvar, &cfg.Anticheat.MaxOOBVar, &cfg.Anticheat.MaxInvalidUserCmd, &cfg.Discord.AnticheatChannelID,
			&cfg.Network.SDREnabled,
			&cfg.Stats.RefreshSchedule,
			&cfg.Stats.RatingAlgorithm,
			&cfg.Stats.BalanceAlgorithm,
		)
	if err != nil {
		return cfg, database.Err(err)
	}

	cfg.Exports.AuthorizedKeys = strings.Join(authorizedKeys, ",")

	return cfg, nil
}

func (c *Repository) Init(ctx context.Context) error {
	if _, errRead := c.Read(ctx); errRead != nil {
		if errors.Is(errRead, database.ErrNoResult) {
			// Insert a value so that the database will populate a row of defaults.
			if err := c.ExecInsertBuilder(ctx, c.Builder().
				Insert("config").
				SetMap(map[string]any{
					"general_site_name": "New gbans site",
				})); err != nil {
				return err
			}

			return nil
		}

		return errRead
	}

	return nil
}

func (c *Repository) Write(ctx context.Context, config Config) error {
	return database.Err(c.ExecUpdateBuilder(ctx, c.Builder().
		Update("config").
		SetMap(map[string]any{
			"general_site_name":                       config.General.SiteName,
			"general_site_description":                config.General.SiteDescription,
			"general_mode":                            config.General.Mode,
			"general_file_serve_mode":                 config.General.FileServeMode,
			"general_srcds_log_addr":                  config.General.SrcdsLogAddr,
			"general_asset_url":                       config.General.AssetURL,
			"general_default_route":                   config.General.DefaultRoute,
			"general_news_enabled":                    config.General.NewsEnabled,
			"general_forums_enabled":                  config.General.ForumsEnabled,
			"general_contests_enabled":                config.General.ContestsEnabled,
			"general_wiki_enabled":                    config.General.WikiEnabled,
			"general_stats_enabled":                   config.General.StatsEnabled,
			"general_servers_enabled":                 config.General.ServersEnabled,
			"general_reports_enabled":                 config.General.ReportsEnabled,
			"general_chatlogs_enabled":                config.General.ChatlogsEnabled,
			"general_demos_enabled":                   config.General.DemosEnabled,
			"general_speedruns_enabled":               config.General.SpeedrunsEnabled,
			"general_playerqueue_enabled":             config.General.PlayerqueueEnabled,
			"general_favicon":                         config.General.Favicon,
			"general_sentry_dsn":                      config.General.SentryDSN,
			"general_sentry_dsn_web":                  config.General.SentryDSNWeb,
			"general_mge_enabled":                     config.General.MGEEnabled,
			"general_awards_enabled":                  config.General.AwardsEnabled,
			"general_banner_image":                    config.General.BannerImage,
			"general_anonmod_enabled":                 config.General.AnonmodEnabled,
			"filters_enabled":                         config.Filters.Enabled,
			"filters_dry":                             config.Filters.Dry,
			"filters_ping_discord":                    config.Filters.PingDiscord,
			"filters_max_weight":                      config.Filters.MaxWeight,
			"filters_warning_timeout":                 config.Filters.WarningTimeout,
			"filters_warning_limit":                   config.Filters.WarningLimit,
			"filters_check_timeout":                   config.Filters.CheckTimeout,
			"filters_match_timeout":                   config.Filters.MatchTimeout,
			"demo_cleanup_enabled":                    config.Demo.DemoCleanupEnabled,
			"demo_cleanup_strategy":                   config.Demo.DemoCleanupStrategy,
			"demo_cleanup_min_pct":                    config.Demo.DemoCleanupMinPct,
			"demo_cleanup_mount":                      config.Demo.DemoCleanupMount,
			"demo_count_limit":                        config.Demo.DemoCountLimit,
			"demo_parser_url":                         config.Demo.DemoParserURL,
			"patreon_enabled":                         config.Patreon.Enabled,
			"patreon_integrations_enabled":            config.Patreon.IntegrationsEnabled,
			"patreon_client_id":                       config.Patreon.ClientID,
			"patreon_client_secret":                   config.Patreon.ClientSecret,
			"patreon_creator_access_token":            config.Patreon.CreatorAccessToken,
			"patreon_creator_refresh_token":           config.Patreon.CreatorRefreshToken,
			"discord_enabled":                         config.Discord.Enabled,
			"discord_bot_enabled":                     config.Discord.BotEnabled,
			"discord_integrations_enabled":            config.Discord.IntegrationsEnabled,
			"discord_app_id":                          config.Discord.AppID,
			"discord_app_secret":                      config.Discord.AppSecret,
			"discord_link_id":                         config.Discord.LinkID,
			"discord_token":                           config.Discord.Token,
			"discord_guild_id":                        config.Discord.GuildID,
			"discord_log_channel_id":                  config.Discord.LogChannelID,
			"discord_anticheat_channel_id":            config.Discord.AnticheatChannelID,
			"discord_public_log_channel_enabled":      config.Discord.PublicLogChannelEnable,
			"discord_public_log_channel_id":           config.Discord.PublicLogChannelID,
			"discord_public_match_log_channel_id":     config.Discord.PublicMatchLogChannelID,
			"discord_mod_ping_role_id":                config.Discord.ModPingRoleID,
			"discord_vote_log_channel_id":             config.Discord.VoteLogChannelID,
			"discord_appeal_log_channel_id":           config.Discord.AppealLogChannelID,
			"discord_ban_log_channel_id":              config.Discord.BanLogChannelID,
			"discord_forum_log_channel_id":            config.Discord.ForumLogChannelID,
			"discord_word_filter_log_channel_id":      config.Discord.WordFilterLogChannelID,
			"discord_kick_log_channel_id":             config.Discord.KickLogChannelID,
			"discord_seed_channel_id":                 config.Discord.SeedChannelID,
			"discord_chat_log_channel_id":             config.Discord.ChatLogChannelID,
			"discord_chat_log_enabled":                config.Discord.ChatLogEnabled,
			"discord_chat_filter_warn_log_channel_id": config.Discord.ChatFilterWarnChannelID,
			"logging_level":                           config.Log.Level,
			"logging_file":                            config.Log.File,
			"logging_http_enabled":                    config.Log.HTTPEnabled,
			"logging_http_otel_enabled":               config.Log.HTTPOtelEnabled,
			"logging_http_level":                      config.Log.HTTPLevel,
			"ip2location_enabled":                     config.GeoLocation.Enabled,
			"ip2location_cache_path":                  config.GeoLocation.CachePath,
			"ip2location_token":                       config.GeoLocation.Token,
			"ip2location_update_interval_days":        config.GeoLocation.UpdateIntervalDays,
			"debug_skip_open_id_validation":           config.Debug.SkipOpenIDValidation,
			"debug_add_rcon_log_address":              config.Debug.AddRCONLogAddress,
			"local_store_path_root":                   config.LocalStore.PathRoot,
			"ssh_enabled":                             config.SSH.Enabled,
			"ssh_username":                            config.SSH.Username,
			"ssh_password":                            config.SSH.Password,
			"ssh_port":                                config.SSH.Port,
			"ssh_private_key_path":                    config.SSH.PrivateKeyPath,
			"ssh_update_interval":                     config.SSH.UpdateInterval,
			"ssh_timeout":                             config.SSH.Timeout,
			"ssh_demo_path_fmt":                       config.SSH.DemoPathFmt,
			"ssh_stac_path_fmt":                       config.SSH.StacPathFmt,
			"ssh_host_key_strategy":                   config.SSH.HostKeyStrategy,
			"exports_bd_enabled":                      config.Exports.BDEnabled,
			"exports_valve_enabled":                   config.Exports.ValveEnabled,
			"exports_authorized_keys":                 strings.Split(config.Exports.AuthorizedKeys, ","),
			"anticheat_enabled":                       config.Anticheat.Enabled,
			"anticheat_action":                        config.Anticheat.Action,
			"anticheat_duration":                      config.Anticheat.Duration,
			"anticheat_max_aim_snap":                  config.Anticheat.MaxAimSnap,
			"anticheat_max_psilent":                   config.Anticheat.MaxPsilent,
			"anticheat_max_bhop":                      config.Anticheat.MaxBhop,
			"anticheat_max_fake_ang":                  config.Anticheat.MaxFakeAng,
			"anticheat_max_cmd_num":                   config.Anticheat.MaxCmdNum,
			"anticheat_max_too_many_connections":      config.Anticheat.MaxTooManyConnections,
			"anticheat_max_cheat_cvar":                config.Anticheat.MaxCheatCvar,
			"anticheat_max_oob_var":                   config.Anticheat.MaxOOBVar,
			"anticheat_max_invalid_user_cmd":          config.Anticheat.MaxInvalidUserCmd,
			"network_sdr_enabled":                     config.Network.SDREnabled,
			"stats_refresh_schedule":                  config.StatsRefreshSchedule(),
			"stats_rating_algorithm":                  config.RatingAlgorithm(),
			"stats_balance_algorithm":                 config.BalanceAlgorithm(),
		})))
}
