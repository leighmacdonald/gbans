package stats

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestClosedScopes(t *testing.T) {
	t.Parallel()

	testCases := []struct {
		name     string
		at       time.Time
		expected []AwardScope
	}{
		{
			name:     "plain weekday closes only daily and all-time",
			at:       time.Date(2026, 9, 9, 0, 5, 0, 0, time.UTC), // Wednesday
			expected: []AwardScope{AwardScopeDaily, AwardScopeAllTime},
		},
		{
			name:     "monday closes the previous week",
			at:       time.Date(2026, 9, 7, 0, 5, 0, 0, time.UTC), // Monday
			expected: []AwardScope{AwardScopeDaily, AwardScopeWeekly, AwardScopeAllTime},
		},
		{
			name:     "first of month closes the previous month",
			at:       time.Date(2026, 10, 1, 0, 5, 0, 0, time.UTC),
			expected: []AwardScope{AwardScopeDaily, AwardScopeMonthly, AwardScopeAllTime},
		},
		{
			// 2023-12-31 was a Sunday, the last day of the month and the year.
			name: "new years day closes every longer scope",
			at:   time.Date(2024, 1, 1, 0, 5, 0, 0, time.UTC),
			expected: []AwardScope{
				AwardScopeDaily, AwardScopeWeekly, AwardScopeMonthly,
				AwardScopeYearly, AwardScopeAllTime,
			},
		},
	}

	for _, testCase := range testCases {
		t.Run(testCase.name, func(t *testing.T) {
			t.Parallel()

			require.Equal(t, testCase.expected, closedScopes(testCase.at))
		})
	}
}

func TestAwardPeriodFor(t *testing.T) {
	t.Parallel()

	asOf := time.Date(2026, 9, 9, 0, 5, 0, 0, time.UTC)

	daily := awardPeriodFor(AwardScopeDaily, asOf)
	require.Equal(t, time.Date(2026, 9, 8, 0, 0, 0, 0, time.UTC), daily.PeriodStart)
	require.Equal(t, time.Date(2026, 9, 9, 0, 0, 0, 0, time.UTC), daily.PeriodEnd)

	weekly := awardPeriodFor(AwardScopeWeekly, asOf)
	require.Equal(t, time.Date(2026, 8, 31, 0, 0, 0, 0, time.UTC), weekly.PeriodStart)
	require.Equal(t, time.Date(2026, 9, 7, 0, 0, 0, 0, time.UTC), weekly.PeriodEnd)

	monthly := awardPeriodFor(AwardScopeMonthly, asOf)
	require.Equal(t, time.Date(2026, 8, 1, 0, 0, 0, 0, time.UTC), monthly.PeriodStart)
	require.Equal(t, time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC), monthly.PeriodEnd)

	yearly := awardPeriodFor(AwardScopeYearly, asOf)
	require.Equal(t, time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC), yearly.PeriodStart)
	require.Equal(t, time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), yearly.PeriodEnd)
}

func TestExpandAwardCatalog(t *testing.T) {
	t.Parallel()

	overall := expandAwardCatalog(nil)
	require.NotEmpty(t, overall)

	keys := map[string]struct{}{}

	for _, definition := range overall {
		require.NotEmpty(t, definition.Key)
		require.NotEmpty(t, definition.Metric, "definition %s has no metric", definition.Key)
		require.NotEmpty(t, definition.Title)

		_, duplicate := keys[definition.Key]
		require.False(t, duplicate, "duplicate award key %s", definition.Key)

		keys[definition.Key] = struct{}{}
	}

	withWeapons := expandAwardCatalog([]string{"rocketlauncher", "scattergun", "world", "taunt_pyro", "scout"})
	require.Len(t, withWeapons, len(overall)+2, "pseudo weapons and classes must not get a weapon award")

	var weaponKeys []string

	for _, definition := range withWeapons {
		if definition.Category == awardCategoryWeapon {
			weaponKeys = append(weaponKeys, definition.Key)
		}
	}

	require.ElementsMatch(t, []string{"weapon_rocketlauncher", "weapon_scattergun"}, weaponKeys)
}

func TestAwardRankQueryRejectsInvalidIdentifier(t *testing.T) {
	t.Parallel()

	definition := AwardDefinition{Key: "bad", Metric: "kills; drop table person", Tiebreak: "points"}
	period := awardPeriodFor(AwardScopeDaily, time.Date(2026, 9, 9, 0, 5, 0, 0, time.UTC))

	_, _, err := awardRankQuery(definition, period, 1, []int64{1})
	require.ErrorIs(t, err, ErrInvalidAwardDefinition)
}

func TestAwardRankQueryShape(t *testing.T) {
	t.Parallel()

	definition := AwardDefinition{Key: "most_kills", Metric: "kills", Tiebreak: "points"}
	period := awardPeriodFor(AwardScopeDaily, time.Date(2026, 9, 9, 0, 5, 0, 0, time.UTC))

	query, args, err := awardRankQuery(definition, period, 3, []int64{10, 20})
	require.NoError(t, err)
	require.Contains(t, query, "from stats_summary_daily_overall_view")
	require.Contains(t, query, "date_bucket = date_trunc('day', $2::timestamptz at time zone 'utc') at time zone 'utc'")
	require.Contains(t, query, "order by kills desc, points desc, steam_id asc")
	require.Equal(t, []any{int32(3), period.PeriodStart, []int64{10, 20}}, args)

	// All-time has no date bucket, and variant awards switch to the variants
	// view with a variant predicate.
	allTime := awardPeriodFor(AwardScopeAllTime, time.Now())
	query, _, err = awardRankQuery(definition, allTime, 3, []int64{10})
	require.NoError(t, err)
	require.Contains(t, query, "from stats_summary_alltime_overall_view") //nolint:misspell // database view name.
	require.NotContains(t, query, "date_bucket")

	variant := AwardDefinition{Key: "weapon_rocketlauncher", Metric: "kills", Variant: "rocketlauncher"}
	query, _, err = awardRankQuery(variant, period, 3, []int64{10})
	require.NoError(t, err)
	require.Contains(t, query, "from stats_summary_daily_variants_view")
	require.Contains(t, query, "variant = $3")
}

func TestBackfillPeriods(t *testing.T) {
	t.Parallel()

	// Thursday 2026-09-10 00:05. The current week, month and year are still
	// running and must not be backfilled.
	asOf := time.Date(2026, 9, 10, 0, 5, 0, 0, time.UTC)
	periods := backfillPeriods(asOf)

	require.NotEmpty(t, periods)

	seen := map[awardPeriod]struct{}{}
	scopes := map[AwardScope]int{}

	for _, period := range periods {
		_, duplicate := seen[period]
		require.False(t, duplicate, "duplicate period %+v", period)
		seen[period] = struct{}{}

		if period.Scope != AwardScopeAllTime {
			require.False(t, period.PeriodEnd.After(asOf),
				"backfilled an unfinished %s window ending %s", period.Scope, period.PeriodEnd)
		}

		scopes[period.Scope]++
	}

	// 14 closed days, the daily windows only.
	require.Equal(t, 14, scopes[AwardScopeDaily])
	// The three weeks and months that overlap the backfilled days, minus any
	// that are still open.
	require.GreaterOrEqual(t, scopes[AwardScopeWeekly], 2)
	require.GreaterOrEqual(t, scopes[AwardScopeMonthly], 1)
	require.Equal(t, 1, scopes[AwardScopeAllTime])

	// The most recent closed day must be yesterday.
	yesterday := beginningOfDay(asOf.AddDate(0, 0, -1))

	_, ok := seen[awardPeriodContaining(AwardScopeDaily, yesterday)]
	require.True(t, ok, "yesterday's daily window was not backfilled")
}

// The daily award window must always be the previous day, never the day the
// pass runs on.
func TestDailyAwardPeriodIsPreviousDay(t *testing.T) {
	t.Parallel()

	for _, asOf := range []time.Time{
		time.Date(2026, 9, 9, 0, 5, 0, 0, time.UTC),   // just after midnight
		time.Date(2026, 9, 9, 23, 59, 0, 0, time.UTC), // just before midnight
		time.Date(2026, 9, 9, 12, 0, 0, 0, time.UTC),
	} {
		period := awardPeriodFor(AwardScopeDaily, asOf)

		require.Equal(t, asOf.AddDate(0, 0, -1).Format(time.DateOnly), period.PeriodStart.Format(time.DateOnly),
			"daily window must be the previous day for asOf %s", asOf)
		require.Equal(t, asOf.Format(time.DateOnly), period.PeriodEnd.Format(time.DateOnly))
		require.Equal(t, beginningOfDay(period.PeriodStart), period.PeriodStart, "window must start at midnight UTC")
	}

	// The backfill must not include today either.
	asOf := time.Date(2026, 9, 10, 0, 5, 0, 0, time.UTC)
	today := awardPeriodContaining(AwardScopeDaily, asOf)

	for _, period := range backfillPeriods(asOf) {
		require.NotEqual(t, today, period, "backfill included the current day")
	}
}

func TestAwardPeriodContaining(t *testing.T) {
	t.Parallel()

	// Wednesday 2026-09-09 belongs to the week starting Monday 2026-09-07.
	moment := time.Date(2026, 9, 9, 13, 30, 0, 0, time.UTC)

	week := awardPeriodContaining(AwardScopeWeekly, moment)
	require.Equal(t, time.Date(2026, 9, 7, 0, 0, 0, 0, time.UTC), week.PeriodStart)
	require.Equal(t, time.Date(2026, 9, 14, 0, 0, 0, 0, time.UTC), week.PeriodEnd)

	month := awardPeriodContaining(AwardScopeMonthly, moment)
	require.Equal(t, time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC), month.PeriodStart)

	year := awardPeriodContaining(AwardScopeYearly, moment)
	require.Equal(t, time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), year.PeriodStart)
}

// TestAwardsDisabled verifies the global toggle short circuits the award pass
// and both read paths, leaving the stored awards untouched.
func TestAwardsDisabled(t *testing.T) {
	t.Parallel()

	// No option supplied means awards are off, so nothing reads or writes.
	disabled := Stats{}

	summary, errSummary := disabled.ResolveAwards(t.Context(), time.Now())
	require.NoError(t, errSummary)
	require.Zero(t, summary.Granted)
	require.Empty(t, summary.Scopes)

	boards, period, errBoards := disabled.AwardLeaderboard(t.Context(), 1, AwardScopeDaily)
	require.NoError(t, errBoards)
	require.Empty(t, boards)
	require.True(t, period.IsZero())

	awards, errAwards := disabled.PlayerAwards(t.Context(), 76561198021802443, 10)
	require.NoError(t, errAwards)
	require.Empty(t, awards)

	// An explicit provider that flips to false behaves the same way.
	enabled := Stats{awardsEnabled: func() bool { return false }}
	require.False(t, enabled.awardsEnabledValue())
}
