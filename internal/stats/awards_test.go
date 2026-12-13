package stats_test

import (
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/leighmacdonald/gbans/internal/json"
	"github.com/leighmacdonald/gbans/internal/maps"
	"github.com/leighmacdonald/gbans/internal/stats"
	"github.com/leighmacdonald/gbans/internal/tests"
	"github.com/leighmacdonald/gbans/pkg/demoparse"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"github.com/stretchr/testify/require"
)

// TestResolveAwards imports the same demo twice on one day so every player has
// two matches, then checks that the nightly pass hands out a daily award to the
// top killer and never rewrites it on a second run.
func TestResolveAwards(t *testing.T) {
	t.Parallel()
	testFixture := tests.NewFixture()
	defer testFixture.Close()

	ctx := t.Context()

	server := testFixture.CreateTestServer(ctx)

	demoJSON, err := os.Open("testdata/demo-1427611.json")
	require.NoError(t, err)

	demo, errDemo := json.Decode[demoparse.Demo](demoJSON)
	require.NoError(t, errDemo)

	seedDemoPersons(t, testFixture, &demo)

	repo := stats.NewRepository(testFixture.Database)
	statSvc := stats.New(repo, maps.New(maps.NewRepository(testFixture.Database)), stats.WithAwardsEnabled(func() bool { return true }))

	// Tuesday, imported twice so each player clears the daily minimum of two
	// matches.
	day := time.Date(2026, 9, 8, 12, 0, 0, 0, time.UTC)
	importDemoAt(t, testFixture, statSvc, server.ServerID, &demo, day)
	importDemoAt(t, testFixture, statSvc, server.ServerID, &demo, day)

	require.NoError(t, statSvc.RefreshViews(ctx))

	summary, errAwards := statSvc.ResolveAwards(ctx, day.AddDate(0, 0, 1))
	require.NoError(t, errAwards)
	require.NotZero(t, summary.Granted)
	require.Equal(t, []stats.AwardScope{stats.AwardScopeDaily, stats.AwardScopeAllTime}, summary.Scopes)

	// The top killer over the day must hold Most Kills at the daily scope.
	expected := sumDemoPlayers(&demo)

	topPlayer := steamid.SteamID{}

	var topKills uint64

	for sid, sums := range expected {
		if sums.kills > topKills {
			topKills = sums.kills
			topPlayer = sid
		}
	}

	require.True(t, topPlayer.Valid())
	require.NotZero(t, topKills)

	grants, errGrants := repo.Awards(ctx, stats.AwardsOpts{Scope: stats.AwardScopeDaily, Limit: 500})
	require.NoError(t, errGrants)
	require.NotEmpty(t, grants)

	var podium []stats.AwardGrant

	for _, grant := range grants {
		if grant.AwardKey == "most_kills" {
			podium = append(podium, grant)
		}
	}

	require.Len(t, podium, 3, "expected a top three for most_kills")

	winner := podium[0]
	require.EqualValues(t, 1, winner.Rank)
	require.Equal(t, topPlayer.Int64(), winner.SteamID)
	require.EqualValues(t, topKills*2, winner.Count) //nolint:gosec // test arithmetic.
	require.Equal(t, day.Format(time.DateOnly), winner.PeriodStart.UTC().Format(time.DateOnly))

	// The podium is ordered by rank and by count.
	require.EqualValues(t, 2, podium[1].Rank)
	require.GreaterOrEqual(t, podium[1].Count, podium[2].Count)

	// A second run for the same period must not grant anything new.
	second, errSecond := statSvc.ResolveAwards(ctx, day.AddDate(0, 0, 1))
	require.NoError(t, errSecond)
	require.Zero(t, second.Granted)

	afterSecond, errAfter := repo.Awards(ctx, stats.AwardsOpts{Scope: stats.AwardScopeDaily, Limit: 500})
	require.NoError(t, errAfter)
	require.Len(t, afterSecond, len(grants))

	// A scope that has never been resolved must read back empty rather than
	// erroring: max(period_start) is NULL for it, which used to fail the scan
	// and surface as an internal error on the awards page.
	empty, emptyPeriod, errEmpty := repo.AwardLeaderboard(ctx, awareBucketID(server.StatsBucketID), stats.AwardScopeWeekly)
	require.NoError(t, errEmpty)
	require.Empty(t, empty)
	require.True(t, emptyPeriod.IsZero())

	// The leaderboard read returns one entry per award with a podium whose first
	// place matches the winner found above.
	boards, periodStart, errBoard := repo.AwardLeaderboard(ctx, awareBucketID(server.StatsBucketID), stats.AwardScopeDaily)
	require.NoError(t, errBoard)
	require.NotEmpty(t, boards)
	require.Equal(t, day.Format(time.DateOnly), periodStart.UTC().Format(time.DateOnly))

	var board *stats.AwardResult

	for idx := range boards {
		if boards[idx].Key == "most_kills" {
			board = &boards[idx]
		}
	}

	require.NotNil(t, board, "most_kills missing from the leaderboard")
	require.Len(t, board.Winners, 3)
	require.EqualValues(t, 1, board.Winners[0].Rank)
	require.Equal(t, topPlayer.Int64(), board.Winners[0].SteamID)
	require.NotEmpty(t, board.Winners[0].Name)
	require.EqualValues(t, topKills*2, board.Winners[0].Count) //nolint:gosec // test arithmetic.

	// A second day of the same demo lets the profile grouping collapse the
	// repeated daily wins into one entry with a count.
	nextDay := day.AddDate(0, 0, 1)
	importDemoAt(t, testFixture, statSvc, server.ServerID, &demo, nextDay)
	importDemoAt(t, testFixture, statSvc, server.ServerID, &demo, nextDay)
	require.NoError(t, statSvc.RefreshViews(ctx))

	third, errThird := statSvc.ResolveAwards(ctx, nextDay.AddDate(0, 0, 1))
	require.NoError(t, errThird)
	require.NotZero(t, third.Granted)

	// The top killer's profile lists the awards they won, best placing first.
	playerAwards, errPlayerAwards := repo.PlayerAwards(ctx, topPlayer.Int64(), 0)
	require.NoError(t, errPlayerAwards)
	require.NotEmpty(t, playerAwards)

	first := playerAwards[0]
	require.EqualValues(t, 1, first.Rank, "best placings must come first")
	require.NotEmpty(t, first.Title)
	require.NotEmpty(t, first.Verb)
	require.NotEmpty(t, first.Category)
	require.Positive(t, first.Count)
	require.GreaterOrEqual(t, first.Wins, int32(2), "daily wins on both days must group into one entry")

	// Grouping must not produce duplicate entries for the same award and scope.
	seenAwards := map[string]struct{}{}

	for _, award := range playerAwards {
		key := fmt.Sprintf("%s|%s|%d|%d", award.Key, award.Scope, award.Rank, award.StatsBucketID)
		_, duplicate := seenAwards[key]
		require.False(t, duplicate, "grouped award %s repeated", key)

		seenAwards[key] = struct{}{}
	}

	scopes := make([]stats.AwardScope, 0, len(playerAwards))

	for _, award := range playerAwards {
		scopes = append(scopes, award.Scope)
	}

	require.Contains(t, scopes, stats.AwardScopeDaily)

	// A player that never played has no awards.
	silentID := steamid.New("[U:1:999999999]")
	silent, errSilent := repo.PlayerAwards(ctx, silentID.Int64(), 0)
	require.NoError(t, errSilent)
	require.Empty(t, silent)

	// Definitions are stable across runs, including the per-weapon expansion.
	definitions, errDefinitions := repo.AwardDefinitions(ctx)
	require.NoError(t, errDefinitions)
	require.NotEmpty(t, definitions)

	var weaponDefinitions int

	for _, definition := range definitions {
		if definition.Variant != "" {
			weaponDefinitions++
		}
	}

	require.NotZero(t, weaponDefinitions, "expected per-weapon award definitions")
}

// seedDemoPersons inserts the person rows a demo import requires.
func seedDemoPersons(t *testing.T, testFixture *tests.Fixture, demo *demoparse.Demo) {
	t.Helper()

	seen := map[steamid.SteamID]struct{}{}

	for _, round := range demo.Rounds {
		for _, player := range round.Players {
			sid := steamid.New(player.SteamID)
			if !sid.Valid() {
				continue
			}

			if _, ok := seen[sid]; ok {
				continue
			}

			seen[sid] = struct{}{}

			seedTestPersons(t, testFixture, testPerson{id: sid, name: player.Name})
		}
	}
}

// awareBucketID dereferences the server's stats bucket for tests.
func awareBucketID(bucketID *int32) int32 {
	if bucketID == nil {
		return 0
	}

	return *bucketID
}

// TestPlayerAwardsSplitByStatsBucket ensures the profile grouping keeps the same
// award won in different stats groups apart instead of merging their win counts.
func TestPlayerAwardsSplitByStatsBucket(t *testing.T) {
	t.Parallel()

	testFixture := tests.NewFixture()
	defer testFixture.Close()

	ctx := t.Context()
	player := testFixture.CreateTestPerson(ctx, tests.GuestSID)
	repo := stats.NewRepository(testFixture.Database)

	require.NoError(t, testFixture.Database.Exec(ctx, `
		INSERT INTO award_definition (award_key, category, title, verb, metric)
		VALUES ('most_kills', 'combat', 'Most Kills', 'kills', 'kills')`))

	period := time.Date(2026, 9, 8, 0, 0, 0, 0, time.UTC)

	for _, bucketID := range []int32{1, 2} {
		require.NoError(t, testFixture.Database.Exec(ctx, `
			INSERT INTO award_grant (award_key, scope, period_start, stats_bucket_id, rank, steam_id, count)
			VALUES ('most_kills', 'daily', $1, $2, 1, $3, 10)`,
			period, bucketID, player.SteamID.Int64()))
	}

	awards, errAwards := repo.PlayerAwards(ctx, player.SteamID.Int64(), 0)
	require.NoError(t, errAwards)
	require.Len(t, awards, 2, "the same award in two stats groups must be two entries")

	bucketNames := map[int32]string{}

	for _, award := range awards {
		require.EqualValues(t, 1, award.Wins, "each group keeps its own win count")
		bucketNames[award.StatsBucketID] = award.BucketName
	}

	require.Equal(t, "casual", bucketNames[1])
	require.Equal(t, "1ku", bucketNames[2])
}
