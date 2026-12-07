package servers

import (
	"context"
	"errors"
	"time"

	sq "github.com/Masterminds/squirrel"
	"github.com/jackc/pgx/v5"
	"github.com/leighmacdonald/gbans/internal/database"
	"github.com/leighmacdonald/gbans/internal/database/query"
	"github.com/leighmacdonald/gbans/pkg/logparse"
)

type Repository struct {
	database.Database
}

func NewRepository(database database.Database) Repository {
	return Repository{Database: database}
}

func (r *Repository) InsertLogs(ctx context.Context, events []logparse.ServerEvent) error {
	const batchQuery = "INSERT INTO server_logs (server_id, body, created_on) VALUES ($1, $2, $3)"

	batch := &pgx.Batch{}
	for _, log := range events {
		batch.Queue(batchQuery, log.ServerID, log.Raw, log.CreatedOn)
	}

	batchResults := r.SendBatch(ctx, batch)
	if errCloseBatch := batchResults.Close(); errCloseBatch != nil {
		return errors.Join(errCloseBatch, database.ErrCloseBatch)
	}

	return nil
}

// PurgeLogs deletes server log lines older than the latest 10000 per server.
func (r *Repository) PurgeLogs(ctx context.Context) error {
	servers, errServers := r.Query(ctx, Query{IncludeDisabled: true, IncludeDeleted: true})
	if errServers != nil {
		return errServers
	}

	// Keep the latest 10000 log lines per server, delete everything older.
	const purgeQuery = `DELETE FROM server_logs
	WHERE server_id = $1
		AND server_log_id NOT IN (
			SELECT server_log_id FROM server_logs
			WHERE server_id = $1
			ORDER BY created_on DESC
			LIMIT 10000
		)`

	for _, server := range servers {
		if err := r.Exec(ctx, purgeQuery, server.ServerID); err != nil {
			return err
		}
	}

	return nil
}

type ServerLog struct {
	ServerID   int
	ServerName string
	Body       string
	CreatedOn  time.Time
}

type QueryLogOpts struct {
	query.Filter

	ServerIDs []int
}

func (r *Repository) QueryLogs(ctx context.Context, opts QueryLogOpts) ([]ServerLog, int64, error) {
	builder := r.Builder().
		Select("sl.server_id",
			"s.name",
			"sl.body",
			"sl.created_on").
		From("server_logs sl").
		LeftJoin("server s USING(server_id)")

	builder = opts.ApplyLimitOffset(builder, 1000)

	var constraints sq.And
	if len(opts.ServerIDs) > 0 {
		constraints = append(constraints, sq.Eq{"sl.server_id": opts.ServerIDs})
	}
	if len(constraints) > 0 {
		builder = builder.Where(constraints)
	}
	rows, err := r.QueryBuilder(ctx, builder)
	if err != nil {
		return nil, 0, database.Err(err)
	}
	defer rows.Close()

	var logs []ServerLog
	for rows.Next() {
		var log ServerLog
		if err := rows.Scan(&log.ServerID, &log.ServerName, &log.Body, &log.CreatedOn); err != nil {
			return nil, 0, database.Err(err)
		}
		logs = append(logs, log)
	}

	return logs, int64(len(logs)), nil
}

func (r *Repository) ServerByLogSecret(ctx context.Context, secret int64) (Server, error) {
	builder := r.Builder().
		Select("s.server_id", "s.short_name", "s.name", "s.address", "s.port", "s.rcon", "s.password",
			"s.token_created_on", "s.created_on", "s.updated_on", "s.reserved_slots", "s.is_enabled", "s.region", "s.cc",
			"s.latitude", "s.longitude", "s.deleted", "s.log_secret", "s.enable_stats", "s.address_internal", "s.sdr_enabled",
			"s.discord_seed_role_ids", "s.discord_seed_channel_id", "s.stats_bucket_id", "s.stv_password",
			"s.speedruns_enabled", "s.speedrun_category").
		From("server s").Where(sq.Eq{"s.log_secret": secret})
	var server Server
	var tokenDate time.Time
	row, errRow := r.QueryRowBuilder(ctx, builder)
	if errRow != nil {
		return server, database.Err(errRow)
	}
	if err := row.Scan(&server.ServerID, &server.ShortName, &server.Name, &server.Address, &server.Port, &server.RCON,
		&server.Password, &tokenDate, &server.CreatedOn, &server.UpdatedOn, &server.ReservedSlots,
		&server.IsEnabled, &server.Region, &server.CC, &server.Latitude, &server.Longitude,
		&server.Deleted, &server.LogSecret, &server.EnableStats, &server.AddressInternal, &server.SDREnabled,
		&server.DiscordSeedRoleIDs, &server.DiscordSeedChannelID, &server.StatsBucketID,
		&server.STVPassword, &server.EnableSpeedruns, &server.SpeedrunCategory); err != nil {
		return server, database.Err(err)
	}

	server.TokenCreatedOn = tokenDate

	return server, nil
}

func (r *Repository) Query(ctx context.Context, filter Query) ([]Server, error) {
	builder := r.Builder().
		Select("s.server_id", "s.short_name", "s.name", "s.address", "s.port", "s.rcon", "s.password",
			"s.token_created_on", "s.created_on", "s.updated_on", "s.reserved_slots", "s.is_enabled", "s.region", "s.cc",
			"s.latitude", "s.longitude", "s.deleted", "s.log_secret", "s.enable_stats", "s.address_internal", "s.sdr_enabled",
			"s.discord_seed_role_ids", "s.discord_seed_channel_id", "s.stats_bucket_id", "s.stv_password",
			"s.speedruns_enabled", "s.speedrun_category").
		From("server s")

	var constraints sq.And

	if filter.ServerID > 0 {
		constraints = append(constraints, sq.Eq{"s.server_id": filter.ServerID})
	}

	if !filter.IncludeDisabled {
		constraints = append(constraints, sq.Eq{"s.is_enabled": true})
	}

	if filter.SDROnly {
		constraints = append(constraints, sq.Eq{"s.sdr_enabled": true})
	}

	if !filter.IncludeDeleted {
		constraints = append(constraints, sq.Eq{"s.deleted": false})
	}

	if filter.ShortName != "" {
		constraints = append(constraints, sq.Eq{"s.short_name": filter.ShortName})
	}

	if filter.Password != "" {
		constraints = append(constraints, sq.Eq{"s.password": filter.Password})
	}

	rows, errQueryExec := r.QueryBuilder(ctx, builder.Where(constraints))
	if errQueryExec != nil {
		return []Server{}, database.Err(errQueryExec)
	}

	defer rows.Close()

	//goland:noinspection GoPreferNilSlice
	servers := []Server{}

	for rows.Next() {
		var (
			server    = NewServer("", "", 0)
			tokenDate *time.Time
		)

		if errScan := rows.
			Scan(&server.ServerID, &server.ShortName, &server.Name, &server.Address, &server.Port, &server.RCON,
				&server.Password, &tokenDate, &server.CreatedOn, &server.UpdatedOn, &server.ReservedSlots,
				&server.IsEnabled, &server.Region, &server.CC, &server.Latitude, &server.Longitude,
				&server.Deleted, &server.LogSecret, &server.EnableStats, &server.AddressInternal, &server.SDREnabled,
				&server.DiscordSeedRoleIDs, &server.DiscordSeedChannelID, &server.StatsBucketID,
				&server.STVPassword, &server.EnableSpeedruns, &server.SpeedrunCategory); errScan != nil {
			return nil, errors.Join(errScan, database.ErrScanResult)
		}

		if tokenDate != nil {
			server.TokenCreatedOn = *tokenDate
		}

		servers = append(servers, server)
	}

	if rows.Err() != nil {
		return nil, database.Err(rows.Err())
	}

	return servers, nil
}

// Save updates or creates the server data in the database.
func (r *Repository) Save(ctx context.Context, server *Server) error {
	if server.StatsBucketID == nil {
		// A server without an explicit bucket is filed under the default
		// bucket; a missing default leaves the server unbucketed.
		var defaultID int32
		if err := r.QueryRow(ctx, `SELECT stats_bucket_id FROM stats_bucket WHERE is_default LIMIT 1`).Scan(&defaultID); err == nil {
			server.StatsBucketID = &defaultID
		}
	}

	if server.ServerID > 0 {
		const update = `
			UPDATE server SET
            	short_name = $1, name = $2, address = $3, port = $4, rcon = $5, token_created_on = $6, reserved_slots = $7,
				updated_on = $8, password = $9, is_enabled = $10, region = $11, cc = $12, latitude = $13, longitude = $14,
      			deleted = $15, log_secret = $16, enable_stats = $17, address_internal = $18, sdr_enabled = $19,
         		discord_seed_role_ids = $20, discord_seed_channel_id = $21, stats_bucket_id = $22, stv_password = $23, speedruns_enabled = $25, speedrun_category = $26
			WHERE server_id = $24`

		return database.Err(r.Exec(ctx, update, server.ShortName, server.Name, server.Address, server.Port,
			server.RCON, server.TokenCreatedOn, server.ReservedSlots, server.UpdatedOn,
			server.Password, server.IsEnabled, server.Region, server.CC,
			server.Latitude, server.Longitude, server.Deleted, server.LogSecret, server.EnableStats,
			server.AddressInternal, server.SDREnabled, server.DiscordSeedRoleIDs, server.DiscordSeedChannelID,
			server.StatsBucketID, server.STVPassword, server.ServerID,
			server.EnableSpeedruns, server.SpeedrunCategory))
	}

	const serverQuery = `
		INSERT INTO server (
		    short_name, name, address, port, rcon, token_created_on,
		    reserved_slots, created_on, updated_on, password, is_enabled, region, cc, latitude, longitude,
			deleted, log_secret, enable_stats, address_internal, sdr_enabled, discord_seed_role_ids, discord_seed_channel_id, stats_bucket_id, stv_password,
			speedruns_enabled, speedrun_category)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26)
		ON CONFLICT (short_name) DO UPDATE SET
			name = $2, address = $3, port = $4, rcon = $5, token_created_on = $6, reserved_slots = $7,
			updated_on = $8, password = $10, is_enabled = $11, region = $12, cc = $13, latitude = $14, longitude = $15,
      		deleted = $16, log_secret = $17, enable_stats = $18, address_internal = $19, sdr_enabled = $20,
        discord_seed_role_ids = $21, discord_seed_channel_id = $22, stats_bucket_id = $23, stv_password = $24,
		 speedruns_enabled = $25, speedrun_category = $26
		RETURNING server_id;`

	err := r.QueryRow(ctx, serverQuery, server.ShortName, server.Name, server.Address, server.Port,
		server.RCON, server.TokenCreatedOn, server.ReservedSlots, server.CreatedOn, server.UpdatedOn,
		server.Password, server.IsEnabled, server.Region, server.CC,
		server.Latitude, server.Longitude, server.Deleted, &server.LogSecret, &server.EnableStats, &server.AddressInternal,
		&server.SDREnabled, &server.DiscordSeedRoleIDs, &server.DiscordSeedChannelID, &server.StatsBucketID,
		&server.STVPassword, server.EnableSpeedruns, server.SpeedrunCategory).
		Scan(&server.ServerID)
	if err != nil {
		return database.Err(err)
	}

	return nil
}
