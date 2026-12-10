package speedruns_test

import (
	"testing"
	"time"

	"github.com/gofrs/uuid/v5"
	"github.com/leighmacdonald/gbans/internal/maps"
	"github.com/leighmacdonald/gbans/internal/servers"
	"github.com/leighmacdonald/gbans/internal/speedruns"
	"github.com/leighmacdonald/gbans/internal/tests"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"github.com/stretchr/testify/require"
)

type placementFixture struct {
	fixture *tests.Fixture
	repo    speedruns.SpeedrunRepository
	service speedruns.Speedruns
	server  servers.Server
	mapID   int32
	name    string
}

func newPlacementFixture(t *testing.T, mapName string) placementFixture {
	t.Helper()

	fixture := tests.NewFixture()
	ctx := t.Context()
	server := fixture.CreateTestServer(ctx)
	require.NoError(t, fixture.Database.Exec(ctx, `
		UPDATE server SET speedruns_enabled = true, speedrun_category = '24_40' WHERE server_id = $1`,
		server.ServerID))

	repo := speedruns.NewSpeedrunRepository(fixture.Database, fixture.Persons)

	var mapID int32
	require.NoError(t, fixture.Database.QueryRow(ctx, `
		INSERT INTO map (map_name) VALUES ($1)
		ON CONFLICT (map_name) DO UPDATE SET map_name = $1
		RETURNING map_id`, mapName).Scan(&mapID))

	return placementFixture{
		fixture: fixture,
		repo:    repo,
		service: speedruns.NewSpeedruns(repo, maps.New(maps.NewRepository(fixture.Database))),
		server:  server,
		mapID:   mapID,
		name:    mapName,
	}
}

// saveRun records a single runner speedrun for the fixture's map.
func (f placementFixture) saveRun(t *testing.T, runner steamid.SteamID, duration time.Duration) {
	t.Helper()

	ctx := t.Context()

	var bucketID int32
	require.NoError(t, f.fixture.Database.QueryRow(ctx,
		`SELECT stats_bucket_id FROM stats_bucket WHERE is_default LIMIT 1`).Scan(&bucketID))

	var demoID int32
	require.NoError(t, f.fixture.Database.QueryRow(ctx,
		`INSERT INTO demo (server_id, title, map_name, created_on) VALUES ($1, 'cp_test', 'cp_test', $2)
		 RETURNING demo_id`, f.server.ServerID, time.Now()).Scan(&demoID))

	matchID, errUUID := uuid.NewV4()
	require.NoError(t, errUUID)
	require.NoError(t, f.fixture.Database.Exec(ctx, `
		INSERT INTO match (match_id, server_id, map_id, demo_id, stats_bucket_id, hostname,
			score_red, score_blu, start_time, duration_ms, created_on, is_complete)
		VALUES ($1, $2, $3, $4, $5, 'cp_test', 0, 1, $6, 60000, $6, true)`,
		matchID, f.server.ServerID, f.mapID, demoID, bucketID, time.Now()))

	var roundID int32
	require.NoError(t, f.fixture.Database.QueryRow(ctx, `
		INSERT INTO match_round (match_id, winner, is_stalemate, is_sudden_death, duration_ms)
		VALUES ($1, 'blu', false, 'f', 40000) RETURNING round_id`, matchID).Scan(&roundID))

	_, errSave := f.service.Save(ctx, speedruns.Speedrun{
		MatchID:     matchID,
		ServerID:    f.server.ServerID,
		MapDetail:   maps.Map{MapID: f.mapID, MapName: f.name},
		Category:    speedruns.SpeedrunCategory("24_40"),
		Duration:    duration,
		PlayerCount: 1,
		BotCount:    1,
		CreatedOn:   time.Now(),
		Players:     []speedruns.SpeedrunParticipant{{SteamID: runner, Duration: duration}},
		PointCaptures: []speedruns.SpeedrunPointCaptures{{
			PointName: "A",
			Duration:  10 * time.Second,
			Players:   []speedruns.SpeedrunParticipant{{SteamID: runner, Duration: duration}},
		}},
	})
	require.NoError(t, errSave)
}

//nolint:tparallel // The fixture owns a single database container.
func TestPlayerPlacements(t *testing.T) {
	t.Parallel()

	placementsFixture := newPlacementFixture(t, "cp_placements")
	defer placementsFixture.fixture.Close()

	ctx := t.Context()

	leader := steamid.New("[U:1:2001]")
	second := steamid.New("[U:1:2002]")
	third := steamid.New("[U:1:2003]")
	unplaced := steamid.New("[U:1:2004]")

	for _, runner := range []steamid.SteamID{leader, second, third, unplaced} {
		placementsFixture.fixture.CreateTestPerson(ctx, runner)
	}

	// Fastest to slowest, so the ranks follow the save order.
	placementsFixture.saveRun(t, leader, 30*time.Second)
	placementsFixture.saveRun(t, second, 35*time.Second)
	placementsFixture.saveRun(t, third, 40*time.Second)
	placementsFixture.saveRun(t, unplaced, 45*time.Second)

	for idx, runner := range []steamid.SteamID{leader, second, third} {
		placements, errPlacements := placementsFixture.service.PlayerPlacements(ctx, runner, 0)
		require.NoError(t, errPlacements)
		require.Len(t, placements, 1)
		require.Equal(t, int32(idx+1), placements[0].Rank)
		require.Equal(t, "cp_placements", placements[0].MapDetail.MapName)
		require.Equal(t, speedruns.SpeedrunCategory("24_40"), placements[0].Category)
	}

	// Fourth place is not a placement and is not returned.
	placements, errPlacements := placementsFixture.service.PlayerPlacements(ctx, unplaced, 0)
	require.NoError(t, errPlacements)
	require.Empty(t, placements)

	// Only the player's own best run counts: a player holding several of the
	// top times shows one placement for the map and category.
	placementsFixture.saveRun(t, leader, 5*time.Second)

	placements, errPlacements = placementsFixture.service.PlayerPlacements(ctx, leader, 0)
	require.NoError(t, errPlacements)
	require.Len(t, placements, 1)
	require.Equal(t, int32(1), placements[0].Rank)
	require.Equal(t, 5*time.Second, placements[0].Duration)

	// A slower run by the same player does not add a placement either.
	placementsFixture.saveRun(t, second, 90*time.Second)

	placements, errPlacements = placementsFixture.service.PlayerPlacements(ctx, second, 0)
	require.NoError(t, errPlacements)
	require.Len(t, placements, 1)
	require.Equal(t, 35*time.Second, placements[0].Duration)
}
