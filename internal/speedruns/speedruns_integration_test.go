package speedruns_test

import (
	"testing"
	"time"

	"github.com/gofrs/uuid/v5"
	"github.com/leighmacdonald/gbans/internal/maps"
	"github.com/leighmacdonald/gbans/internal/speedruns"
	"github.com/leighmacdonald/gbans/internal/tests"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"github.com/stretchr/testify/require"
)

//nolint:tparallel // The fixture owns a single database container.
func TestRecordedSpeedrun(t *testing.T) {
	t.Parallel()

	fixture := tests.NewFixture()
	defer fixture.Close()

	ctx := t.Context()
	server := fixture.CreateTestServer(ctx)
	errSettings := fixture.Database.Exec(ctx, `
		UPDATE server SET speedruns_enabled = true, speedrun_category = '24_40' WHERE server_id = $1`, server.ServerID)
	require.NoError(t, errSettings)

	repo := speedruns.NewSpeedrunRepository(fixture.Database, fixture.Persons)

	settings, errSettingsRead := repo.Settings(ctx, server.ServerID)
	require.NoError(t, errSettingsRead)
	require.True(t, settings.Enabled)
	require.Equal(t, "24_40", settings.Category)

	var bucketID int32
	require.NoError(t, fixture.Database.QueryRow(ctx,
		`SELECT stats_bucket_id FROM stats_bucket WHERE is_default LIMIT 1`).Scan(&bucketID))

	var mapID int32
	require.NoError(t, fixture.Database.QueryRow(ctx,
		`INSERT INTO map (map_name) VALUES ('cp_test') ON CONFLICT (map_name) DO UPDATE SET map_name = 'cp_test' RETURNING map_id`).Scan(&mapID))

	var demoID int32
	require.NoError(t, fixture.Database.QueryRow(ctx,
		`INSERT INTO demo (server_id, title, map_name, created_on) VALUES ($1, 'cp_test', 'cp_test', $2) RETURNING demo_id`,
		server.ServerID, time.Now()).Scan(&demoID))

	matchID, errUUID := uuid.NewV4()
	require.NoError(t, errUUID)
	errMatch := fixture.Database.Exec(ctx, `
		INSERT INTO match (match_id, server_id, map_id, demo_id, stats_bucket_id, hostname,
			score_red, score_blu, start_time, duration_ms, created_on, is_complete)
		VALUES ($1, $2, $3, $4, $5, 'cp_test', 0, 1, $6, 60000, $6, true)`,
		matchID, server.ServerID, mapID, demoID, bucketID, time.Now())
	require.NoError(t, errMatch)

	var roundID int32
	require.NoError(t, fixture.Database.QueryRow(ctx, `
		INSERT INTO match_round (match_id, winner, is_stalemate, is_sudden_death, duration_ms)
		VALUES ($1, 'blu', false, 'f', 40000) RETURNING round_id`, matchID).Scan(&roundID))

	runner := steamid.New("[U:1:100]")
	fixture.CreateTestPerson(ctx, runner)

	service := speedruns.NewSpeedruns(repo, maps.New(maps.NewRepository(fixture.Database)))
	details := speedruns.Speedrun{
		MatchID:     matchID,
		ServerID:    server.ServerID,
		MapDetail:   maps.Map{MapID: mapID, MapName: "cp_test"},
		Category:    speedruns.SpeedrunCategory(settings.Category),
		Duration:    40 * time.Second,
		PlayerCount: 1,
		BotCount:    1,
		CreatedOn:   time.Now(),
		Players:     []speedruns.SpeedrunParticipant{{SteamID: runner, Duration: 40 * time.Second}},
		PointCaptures: []speedruns.SpeedrunPointCaptures{{
			PointName: "A",
			Duration:  10 * time.Second,
			Players:   []speedruns.SpeedrunParticipant{{SteamID: runner, Duration: 40 * time.Second}},
		}},
	}

	saved, errSave := service.Save(ctx, details)
	require.NoError(t, errSave)
	require.Positive(t, saved.SpeedrunID)
	require.Equal(t, speedruns.SpeedrunCategory("24_40"), saved.Category)
	require.Len(t, saved.PointCaptures, 1)
	require.EqualValues(t, 1, saved.PointCaptures[0].RoundID)
	require.Equal(t, roundID, saved.PointCaptures[0].MatchRoundID)

	var storedCategory string
	var storedMatchID uuid.UUID
	require.NoError(t, fixture.Database.QueryRow(ctx,
		`SELECT category, match_id FROM speedrun WHERE speedrun_id = $1`, saved.SpeedrunID).
		Scan(&storedCategory, &storedMatchID))
	require.Equal(t, "24_40", storedCategory)
	require.Equal(t, matchID, storedMatchID)

	var capturePlayers int
	require.NoError(t, fixture.Database.QueryRow(ctx,
		`SELECT count(*) FROM speedrun_capture_runners WHERE speedrun_id = $1`, saved.SpeedrunID).Scan(&capturePlayers))
	require.Equal(t, 1, capturePlayers)

	// A single match can produce several runs (one per qualifying round), so
	// saving the same match again creates a second run rather than conflicting.
	second := details
	second.Duration = 45 * time.Second
	_, errSecond := service.Save(ctx, second)
	require.NoError(t, errSecond)
	var runCount int
	require.NoError(t, fixture.Database.QueryRow(ctx,
		`SELECT count(*) FROM speedrun WHERE match_id = $1`, matchID).Scan(&runCount))
	require.Equal(t, 2, runCount)

	third := details
	third.Duration = 50 * time.Second
	_, errThird := service.Save(ctx, third)
	require.NoError(t, errThird)

	// The group total counts every run for the map+category, not only the
	// returned top runs.
	groups, errGroups := service.TopNOverall(ctx, 1)
	require.NoError(t, errGroups)
	require.Len(t, groups, 1)
	require.Equal(t, int32(3), groups[0].TotalRuns)
	require.Len(t, groups[0].Speedruns, 1)

	// Deleting the match mirrors a forced re-import and cascades every run.
	errDelete := fixture.Database.Exec(ctx, `DELETE FROM match WHERE match_id = $1`, matchID)
	require.NoError(t, errDelete)
	require.NoError(t, fixture.Database.QueryRow(ctx,
		`SELECT count(*) FROM speedrun WHERE match_id = $1`, matchID).Scan(&runCount))
	require.Zero(t, runCount)
}
