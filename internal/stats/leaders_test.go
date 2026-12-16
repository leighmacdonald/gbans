package stats_test

import (
	"os"
	"slices"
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

//nolint:tparallel // Subtests share the parent fixture and imported demo.
func TestLeaders(t *testing.T) {
	t.Parallel()
	testFixture := tests.NewFixture()
	defer testFixture.Close()

	ctx := t.Context()
	server := testFixture.CreateTestServer(ctx)

	demoJSON, errDemoFile := os.Open("testdata/demo-1427611.json")
	require.NoError(t, errDemoFile)
	demo, errDemo := json.Decode[demoparse.Demo](demoJSON)
	require.NoError(t, errDemo)

	seedTestPersons(t, testFixture, func() []testPerson {
		seen := map[steamid.SteamID]struct{}{}
		var persons []testPerson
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
				persons = append(persons, testPerson{id: sid, name: player.Name})
			}
		}

		return persons
	}()...)

	statSvc := stats.New(stats.NewRepository(testFixture.Database), maps.New(maps.NewRepository(testFixture.Database)))
	importDemoAt(t, testFixture, statSvc, server.ServerID, &demo, time.Now())
	require.NoError(t, statSvc.RefreshViews(ctx))

	require.NotNil(t, server.StatsBucketID)
	bucketID := uint32(*server.StatsBucketID) //nolint:gosec // Bucket IDs are positive.

	t.Run("overall", func(t *testing.T) {
		leaders, err := statSvc.OverallLeaders(ctx, bucketID)
		require.NoError(t, err)
		require.Len(t, leaders, 10)
		for idx := 1; idx < len(leaders); idx++ {
			require.GreaterOrEqual(t, leaders[idx].Rank, leaders[idx-1].Rank)
			require.LessOrEqual(t, leaders[idx].Points, leaders[idx-1].Points)
		}
		require.GreaterOrEqual(t, leaders[0].Kills, uint64(stats.MinKills))
	})

	t.Run("classes", func(t *testing.T) {
		boards, err := statSvc.ClassLeaders(ctx, bucketID)
		require.NoError(t, err)
		require.NotEmpty(t, boards)
		for _, board := range boards {
			require.Contains(t, []string{
				"scout", "soldier", "pyro", "demoman", "heavy", "engineer", "medic", "sniper", "spy",
			}, board.Variant)
			require.NotEmpty(t, board.Players)
			require.LessOrEqual(t, len(board.Players), 5)
			for idx, player := range board.Players {
				require.Equal(t, board.Variant, player.Variant)
				if board.Variant == "medic" {
					require.GreaterOrEqual(t, player.Healing, uint64(stats.MinHealing))
					if idx > 0 {
						require.LessOrEqual(t, player.Healing, board.Players[idx-1].Healing)
					}

					continue
				}
				require.GreaterOrEqual(t, player.Kills, uint64(stats.MinKills))
				if idx > 0 {
					require.LessOrEqual(t, player.Kills, board.Players[idx-1].Kills)
				}
			}
		}
		require.True(t, slices.ContainsFunc(boards, func(board stats.VariantLeaderboard) bool {
			return board.Variant == "sniper"
		}), "sniper must be included in class leaders")
	})

	t.Run("bucket isolation", func(t *testing.T) {
		// A bucket with no matches must return empty boards for every leader
		// type instead of leaking rows from the populated bucket.
		emptyBucketID := bucketID + 1000

		classes, errClasses := statSvc.ClassLeaders(ctx, emptyBucketID)
		require.NoError(t, errClasses)
		require.Empty(t, classes)

		weapons, errWeapons := statSvc.WeaponLeaders(ctx, emptyBucketID)
		require.NoError(t, errWeapons)
		require.Empty(t, weapons)

		overall, errOverall := statSvc.OverallLeaders(ctx, emptyBucketID)
		require.NoError(t, errOverall)
		require.Empty(t, overall)
	})

	t.Run("weapons", func(t *testing.T) {
		boards, err := statSvc.WeaponLeaders(ctx, bucketID)
		require.NoError(t, err)
		require.NotEmpty(t, boards)
		for _, board := range boards {
			require.LessOrEqual(t, len(board.Players), 3)
			require.NotContains(t, []string{"world", "unknown", "bleed_kill"}, board.Variant)
			for _, player := range board.Players {
				require.Equal(t, board.Variant, player.Variant)
			}
		}
		require.True(t, slices.ContainsFunc(boards, func(board stats.VariantLeaderboard) bool {
			return board.Variant == "scattergun"
		}))
		for _, board := range boards {
			require.NotContains(t, []string{
				"scout", "soldier", "pyro", "demoman", "heavy", "engineer", "medic", "sniper", "spy",
			}, board.Variant, "class boards must not be listed as weapons")
		}
	})
}
