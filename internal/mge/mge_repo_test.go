package mge_test

import (
	"testing"
	"time"

	"github.com/leighmacdonald/gbans/internal/database/query"
	"github.com/leighmacdonald/gbans/internal/mge"
	"github.com/leighmacdonald/gbans/internal/tests"
	"github.com/stretchr/testify/require"
)

// seedMGEData inserts one rating row per player plus a 1v1 and a 2v2 duel
// between them, which is the shape the plugin writes.
func seedMGEData(t *testing.T) *tests.Fixture {
	t.Helper()

	testFixture := tests.NewFixture()
	t.Cleanup(testFixture.Close)

	ctx := t.Context()
	winner := testFixture.CreateTestPerson(ctx, tests.GuestSID)
	loser := testFixture.CreateTestPerson(ctx, tests.UserSID)
	playedAt := time.Date(2026, 3, 24, 9, 0, 0, 0, time.UTC).Unix()

	for _, player := range []struct {
		sid    int64
		rating int32
	}{{winner.SteamID.Int64(), 1800}, {loser.SteamID.Int64(), 1500}} {
		require.NoError(t, testFixture.Database.Exec(ctx, `
			INSERT INTO mgemod_stats (rating, steamid, name, wins, losses, lastplayed, hitblip)
			VALUES ($1, $2, $3, 1, 1, $4, 1)`, player.rating, player.sid, "player", playedAt))
	}

	require.NoError(t, testFixture.Database.Exec(ctx, `
		INSERT INTO mgemod_duels (winner, loser, winnerscore, loserscore, winlimit, gametime, mapname, arenaname)
		VALUES ($1, $2, 7, 3, 10, $3, 'mge_training_v8_beta4b', 'Viaduct Middle')`,
		winner.SteamID.Int64(), loser.SteamID.Int64(), playedAt))

	require.NoError(t, testFixture.Database.Exec(ctx, `
		INSERT INTO mgemod_duels_2v2 (winner, winner2, loser, loser2, winnerscore, loserscore, winlimit, gametime, mapname, arenaname)
		VALUES ($1, $2, $3, $4, 10, 5, 10, $5, 'mge_training_v8_beta4b', 'BBall 2v2')`,
		winner.SteamID.Int64(), loser.SteamID.Int64(), winner.SteamID.Int64(), loser.SteamID.Int64(), playedAt))

	return testFixture
}

// TestQueryRankingsUnfiltered guards the standings page: an empty steam id must
// not turn into a "steamid = 0" filter that hides every rating.
func TestQueryRankingsUnfiltered(t *testing.T) {
	testFixture := seedMGEData(t)
	repo := mge.NewRepository(testFixture.Database)

	stats, count, err := repo.Query(t.Context(), mge.QueryOpts{})
	require.NoError(t, err)
	require.EqualValues(t, 2, count)
	require.Len(t, stats, 2)
	// Default order is by rating ascending.
	require.EqualValues(t, 1500, stats[0].Rating)

	filtered, filteredCount, err := repo.Query(t.Context(), mge.QueryOpts{SteamID: tests.GuestSID.String()})
	require.NoError(t, err)
	require.EqualValues(t, 1, filteredCount)
	require.Len(t, filtered, 1)
	require.Equal(t, tests.GuestSID, filtered[0].SteamID)
}

// TestHistoryUnfiltered covers the 1v1 and 2v2 history pages, which previously
// rendered an empty player constraint as "WHERE (1=0)" and returned nothing.
func TestHistoryUnfiltered(t *testing.T) {
	testFixture := seedMGEData(t)
	repo := mge.NewRepository(testFixture.Database)
	ctx := t.Context()

	duels, count, err := repo.History(ctx, mge.HistoryOpts{Mode: mge.OneVsOne})
	require.NoError(t, err)
	require.EqualValues(t, 1, count)
	require.Len(t, duels, 1)
	require.Equal(t, tests.GuestSID, duels[0].Winner)
	require.Equal(t, "Viaduct Middle", duels[0].ArenaName)

	duels2v2, count2v2, err := repo.History(ctx, mge.HistoryOpts{Mode: mge.TwoVsTwo})
	require.NoError(t, err)
	require.EqualValues(t, 1, count2v2)
	require.Len(t, duels2v2, 1)
	require.Equal(t, "BBall 2v2", duels2v2[0].ArenaName)

	byWinner, _, err := repo.History(ctx, mge.HistoryOpts{Mode: mge.OneVsOne, Winner: tests.GuestSID})
	require.NoError(t, err)
	require.Len(t, byWinner, 1)

	other, otherCount, err := repo.History(ctx, mge.HistoryOpts{Mode: mge.OneVsOne, Winner: tests.ModSID})
	require.NoError(t, err)
	require.Zero(t, otherCount)
	require.Empty(t, other)
}

// TestHistoryPagingAndOrder covers the server side paging the history pages use
// now that they no longer fetch every duel at once.
func TestHistoryPagingAndOrder(t *testing.T) {
	testFixture := seedMGEData(t)
	repo := mge.NewRepository(testFixture.Database)
	ctx := t.Context()

	// A second, older duel so ordering is observable.
	require.NoError(t, testFixture.Database.Exec(ctx, `
		INSERT INTO mgemod_duels (winner, loser, winnerscore, loserscore, winlimit, gametime, mapname, arenaname)
		VALUES ($1, $2, 10, 2, 10, $3, 'mge_training_v8_beta4b', 'Older Arena')`,
		tests.UserSID.Int64(), tests.GuestSID.Int64(), time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC).Unix()))

	newestFilter := query.Filter{Limit: 1, OrderBy: "game_time", Desc: true}
	newest, count, err := repo.History(ctx, mge.HistoryOpts{Filter: newestFilter, Mode: mge.OneVsOne})
	require.NoError(t, err)
	require.EqualValues(t, 2, count)
	require.Len(t, newest, 1)
	require.Equal(t, "Viaduct Middle", newest[0].ArenaName)

	oldestFilter := query.Filter{Limit: 1, OrderBy: "game_time"}
	oldest, _, err := repo.History(ctx, mge.HistoryOpts{Filter: oldestFilter, Mode: mge.OneVsOne})
	require.NoError(t, err)
	require.Len(t, oldest, 1)
	require.Equal(t, "Older Arena", oldest[0].ArenaName)

	secondPageFilter := query.Filter{Limit: 1, Offset: 1, OrderBy: "game_time", Desc: true}
	secondPage, _, err := repo.History(ctx, mge.HistoryOpts{Filter: secondPageFilter, Mode: mge.OneVsOne})
	require.NoError(t, err)
	require.Len(t, secondPage, 1)
	require.Equal(t, "Older Arena", secondPage[0].ArenaName)
}
