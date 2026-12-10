package stats

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"time"
)

// AwardScope is the time window an award is resolved over. Each scope is
// resolved independently and stores its own immutable grants, so the same
// award can be held simultaneously at every scope.
type AwardScope string

const (
	AwardScopeDaily   AwardScope = "daily"
	AwardScopeWeekly  AwardScope = "weekly"
	AwardScopeMonthly AwardScope = "monthly"
	AwardScopeYearly  AwardScope = "yearly"
	AwardScopeAllTime AwardScope = "alltime" //nolint:misspell // matches the stats summary view naming.
)

// Scopes lists every scope in the order awards are resolved.
func AwardScopes() []AwardScope {
	return []AwardScope{AwardScopeDaily, AwardScopeWeekly, AwardScopeMonthly, AwardScopeYearly, AwardScopeAllTime}
}

// Unit returns the postgres date_trunc unit for the scope. The all-time scope
// has no date bucket and returns an empty unit.
func (s AwardScope) Unit() string {
	switch s {
	case AwardScopeDaily:
		return "day"
	case AwardScopeWeekly:
		return "week"
	case AwardScopeMonthly:
		return "month"
	case AwardScopeYearly:
		return "year"
	case AwardScopeAllTime:
		return ""
	default:
		return ""
	}
}

// minMatches returns the number of completed matches a player needs inside the
// period before they can win any award at this scope. It keeps a single lucky
// round off the daily and weekly boards.
func (s AwardScope) minMatches() int64 {
	switch s {
	case AwardScopeDaily:
		return 2
	case AwardScopeWeekly:
		return 5
	case AwardScopeMonthly:
		return 10
	case AwardScopeYearly:
		return 15
	case AwardScopeAllTime:
		return 25
	default:
		return 0
	}
}

// summaryView returns the materialized view backing the scope. Variant awards
// use the matching variants view.
func (s AwardScope) summaryView(variant bool) string {
	suffix := "overall"
	if variant {
		suffix = "variants"
	}

	switch s {
	case AwardScopeDaily:
		return "stats_summary_daily_" + suffix + "_view"
	case AwardScopeWeekly:
		return "stats_summary_weekly_" + suffix + "_view"
	case AwardScopeMonthly:
		return "stats_summary_monthly_" + suffix + "_view"
	case AwardScopeYearly:
		return "stats_summary_yearly_" + suffix + "_view"
	case AwardScopeAllTime:
		// The all-time views predate the naming cleanup and use a double-l
		// spelling that must match the database object name.
		return "stats_summary_alltime_" + suffix + "_view" //nolint:misspell // database view name.
	default:
		return ""
	}
}

// isValid reports whether the scope is one of the known scopes.
func (s AwardScope) isValid() bool {
	return slices.Contains(AwardScopes(), s)
}

// AwardGrant is a single resolved win: one player took one award over one
// period in one stats bucket.
type AwardGrant struct {
	AwardKey    string
	Scope       AwardScope
	PeriodStart time.Time
	BucketID    int32
	// Rank is the placing within the award: 1 is the winner, 3 the last podium
	// place.
	Rank       int32
	SteamID    int64
	Count      int64
	ResolvedAt time.Time
}

// ErrInvalidAwardDefinition is returned when a catalog definition cannot be
// turned into a query, which means the catalog itself is wrong.
var (
	ErrInvalidAwardDefinition = errors.New("invalid award definition")
	ErrInvalidSteamID         = errors.New("invalid steam id")
)

// awardCategory groups awards for display.
const (
	awardCategoryCombat    = "combat"
	awardCategorySupport   = "support"
	awardCategoryBuilding  = "building"
	awardCategoryObjective = "objective"
	awardCategoryWeapon    = "weapon"
)

// awardDefinition is one row of the award catalog. The catalog is code, not
// data: adding an award means adding an entry here, never a migration.
type awardDefinition struct {
	Key      string
	Category string
	Title    string
	Verb     string
	// Metric is the column of the stats summary view that ranks players.
	Metric string
	// Tiebreak optionally breaks ties on a second column before falling back
	// to steam_id. The variant views have no points column.
	Tiebreak string
	// PerWeapon expands the definition into one award per known weapon
	// variant at seed time.
	PerWeapon bool
}

// awardCatalog is every award gbans hands out. The set is drawn from
// HLStatsX:CE's shipped TF2 awards and the custom awards communities add on
// top of them, restricted to counters gbans actually records.
//
//nolint:gochecknoglobals // immutable catalog.
var awardCatalog = []awardDefinition{
	// Combat.
	{Key: "most_kills", Category: awardCategoryCombat, Title: "Most Kills", Verb: "kills", Metric: "kills", Tiebreak: "points"},
	{Key: "most_deaths", Category: awardCategoryCombat, Title: "Punching Bag", Verb: "deaths", Metric: "deaths", Tiebreak: "points"},
	{Key: "most_points", Category: awardCategoryCombat, Title: "Most Points", Verb: "points", Metric: "points"},
	{Key: "most_damage", Category: awardCategoryCombat, Title: "Damage Dealer", Verb: "damage dealt", Metric: "damage", Tiebreak: "points"},
	{Key: "most_damage_taken", Category: awardCategoryCombat, Title: "Lightning Rod", Verb: "damage taken", Metric: "damage_taken", Tiebreak: "points"},
	{Key: "most_headshot_kills", Category: awardCategoryCombat, Title: "Headhunter", Verb: "headshot kills", Metric: "headshot_kills", Tiebreak: "points"},
	{Key: "most_backstab_kills", Category: awardCategoryCombat, Title: "Backstabber", Verb: "backstabs", Metric: "backstab_kills", Tiebreak: "points"},
	{Key: "most_airshots", Category: awardCategoryCombat, Title: "Sky's the Limit", Verb: "airshots", Metric: "airshots", Tiebreak: "points"},
	{Key: "most_dominations", Category: awardCategoryCombat, Title: "Dominator", Verb: "dominations", Metric: "dominations", Tiebreak: "points"},
	{Key: "most_dominated", Category: awardCategoryCombat, Title: "Most Dominated", Verb: "times dominated", Metric: "dominated", Tiebreak: "points"},
	{Key: "most_revenges", Category: awardCategoryCombat, Title: "King of Vengeance", Verb: "revenges", Metric: "revenges", Tiebreak: "points"},
	{Key: "most_suicides", Category: awardCategoryCombat, Title: "Suicides", Verb: "suicides", Metric: "suicides", Tiebreak: "points"},
	{Key: "best_kill_death", Category: awardCategoryCombat, Title: "Most Bonus Points", Verb: "bonus points", Metric: "bonus_points", Tiebreak: "points"},

	// Support.
	{Key: "most_healing", Category: awardCategorySupport, Title: "Healing Hands", Verb: "health healed", Metric: "healing", Tiebreak: "points"},
	{Key: "most_heals", Category: awardCategorySupport, Title: "Field Medic", Verb: "heals", Metric: "heals", Tiebreak: "points"},
	{Key: "most_assists", Category: awardCategorySupport, Title: "Helping Hand", Verb: "assists", Metric: "assists", Tiebreak: "points"},
	{Key: "most_uber_charges", Category: awardCategorySupport, Title: "Ubermensch", Verb: "ubercharges deployed", Metric: "charges_uber", Tiebreak: "points"},
	{Key: "most_kritz_charges", Category: awardCategorySupport, Title: "Kritzkrieg", Verb: "kritz charges deployed", Metric: "charges_kritz", Tiebreak: "points"},
	{Key: "most_dropped_ubers", Category: awardCategorySupport, Title: "Dropper", Verb: "ubers dropped", Metric: "dropped_ubers", Tiebreak: "points"},
	{Key: "most_extinguishes", Category: awardCategorySupport, Title: "Give It a Little Blow", Verb: "extinguishes", Metric: "extinguishes", Tiebreak: "points"},
	{Key: "most_teleports", Category: awardCategorySupport, Title: "One to Beam Up", Verb: "players teleported", Metric: "teleports", Tiebreak: "points"},
	{Key: "most_health_packs", Category: awardCategorySupport, Title: "Candy Man", Verb: "health packs dropped", Metric: "health_packs", Tiebreak: "points"},

	// Building.
	{Key: "most_objects_built", Category: awardCategoryBuilding, Title: "Bob the Builder", Verb: "buildings built", Metric: "objects_built", Tiebreak: "points"},
	{Key: "most_objects_destroyed", Category: awardCategoryBuilding, Title: "Demolition Man", Verb: "buildings destroyed", Metric: "objects_destroyed", Tiebreak: "points"},
	{Key: "most_reflects", Category: awardCategoryBuilding, Title: "On the Rebound", Verb: "projectiles reflected", Metric: "reflects", Tiebreak: "points"},
	{Key: "most_defenses", Category: awardCategoryBuilding, Title: "Defender of the Flag", Verb: "defenses", Metric: "defenses", Tiebreak: "points"},

	// Objective.
	{Key: "most_captures", Category: awardCategoryObjective, Title: "The Mad Capper", Verb: "captures", Metric: "captures", Tiebreak: "points"},
	{Key: "most_captures_blocked", Category: awardCategoryObjective, Title: "Blocker", Verb: "captures blocked", Metric: "captures_blocked", Tiebreak: "points"},

	// Weapons. One award per weapon variant known to stats_weapons_view.
	{Key: "weapon_kills", Category: awardCategoryWeapon, Title: "Top Weapon", Verb: "kills", Metric: "kills", PerWeapon: true},
}

// awardPeriod is one resolved window for one scope.
type awardPeriod struct {
	Scope       AwardScope
	PeriodStart time.Time
	PeriodEnd   time.Time
}

// endOfPeriod returns the exclusive end of a period starting at start.
func endOfPeriod(scope AwardScope, start time.Time) time.Time {
	switch scope {
	case AwardScopeDaily:
		return start.AddDate(0, 0, 1)
	case AwardScopeWeekly:
		return start.AddDate(0, 0, 7)
	case AwardScopeMonthly:
		return start.AddDate(0, 1, 0)
	case AwardScopeYearly:
		return start.AddDate(1, 0, 0)
	case AwardScopeAllTime:
		return start.AddDate(1000, 0, 0)
	default:
		return start
	}
}

// awardPeriodContaining returns the window of the scope that contains the
// given instant.
func awardPeriodContaining(scope AwardScope, moment time.Time) awardPeriod {
	moment = moment.UTC()

	var start time.Time

	switch scope {
	case AwardScopeDaily:
		start = beginningOfDay(moment)
	case AwardScopeWeekly:
		start = beginningOfWeek(moment)
	case AwardScopeMonthly:
		start = time.Date(moment.Year(), moment.Month(), 1, 0, 0, 0, 0, time.UTC)
	case AwardScopeYearly:
		start = time.Date(moment.Year(), time.January, 1, 0, 0, 0, 0, time.UTC)
	case AwardScopeAllTime:
		start = time.Unix(0, 0).UTC()
	default:
		start = moment
	}

	return awardPeriod{Scope: scope, PeriodStart: start, PeriodEnd: endOfPeriod(scope, start)}
}

// awardPeriodFor returns the most recently closed period of the scope as of
// asOf, which is the window a nightly run awards. Shifting back one whole unit
// first means a partially elapsed week or month is never awarded.
func awardPeriodFor(scope AwardScope, asOf time.Time) awardPeriod {
	switch scope {
	case AwardScopeDaily:
		return awardPeriodContaining(scope, asOf.AddDate(0, 0, -1))
	case AwardScopeWeekly:
		return awardPeriodContaining(scope, asOf.AddDate(0, 0, -7))
	case AwardScopeMonthly:
		return awardPeriodContaining(scope, asOf.AddDate(0, -1, 0))
	case AwardScopeYearly:
		return awardPeriodContaining(scope, asOf.AddDate(-1, 0, 0))
	case AwardScopeAllTime:
		return awardPeriodContaining(scope, asOf)
	default:
		return awardPeriodContaining(scope, asOf)
	}
}

func beginningOfDay(at time.Time) time.Time {
	at = at.UTC()

	return time.Date(at.Year(), at.Month(), at.Day(), 0, 0, 0, 0, time.UTC)
}

// beginningOfWeek returns Monday 00:00 of the week containing at, matching
// postgres date_trunc('week', ...).
func beginningOfWeek(at time.Time) time.Time {
	day := beginningOfDay(at)
	offset := (int(day.Weekday()) + 6) % 7 // Monday = 0.

	return day.AddDate(0, 0, -offset)
}

// closedScopes returns the scopes whose period ended before asOf, ordered
// shortest window first. A nightly run always resolves the daily and all-time
// windows and resolves the longer windows only when the previous day closed
// them.
func closedScopes(asOf time.Time) []AwardScope {
	yesterday := beginningOfDay(asOf.AddDate(0, 0, -1))

	closed := map[AwardScope]bool{
		AwardScopeDaily:   true,
		AwardScopeAllTime: true,
		AwardScopeWeekly:  yesterday.Weekday() == time.Sunday,
		// Last day of the month.
		AwardScopeMonthly: yesterday.AddDate(0, 0, 1).Month() != yesterday.Month(),
		AwardScopeYearly:  yesterday.Month() == time.December && yesterday.Day() == 31,
	}

	scopes := make([]AwardScope, 0, len(closed))

	for _, scope := range AwardScopes() {
		if closed[scope] {
			scopes = append(scopes, scope)
		}
	}

	return scopes
}

// AwardSummary reports what one run resolved, for logging and tests.
type AwardSummary struct {
	Scopes      []AwardScope
	Granted     int
	Definitions int
}

// ResolveAwards hands out every award whose period closed before asOf. It is
// idempotent: grants already stored for a period are never replaced, so a
// retried or manually triggered run cannot rewrite award history.
func (s Stats) ResolveAwards(ctx context.Context, asOf time.Time) (AwardSummary, error) {
	if !s.awardsEnabledValue() {
		return AwardSummary{}, nil
	}

	periods := make([]awardPeriod, 0, len(AwardScopes()))

	for _, scope := range closedScopes(asOf) {
		periods = append(periods, awardPeriodFor(scope, asOf))
	}

	return s.resolvePeriods(ctx, periods)
}

// resolvePeriods syncs the catalog and resolves every period it is given.
func (s Stats) resolvePeriods(ctx context.Context, periods []awardPeriod) (AwardSummary, error) {
	var summary AwardSummary

	definitions, errSync := s.syncAwardDefinitions(ctx)
	if errSync != nil {
		return summary, fmt.Errorf("sync award definitions: %w", errSync)
	}

	summary.Definitions = len(definitions)

	buckets, errBuckets := s.repo.Buckets(ctx)
	if errBuckets != nil {
		return summary, fmt.Errorf("load stats buckets: %w", errBuckets)
	}

	for _, period := range periods {
		if !slices.Contains(summary.Scopes, period.Scope) {
			summary.Scopes = append(summary.Scopes, period.Scope)
		}

		eligible, errEligible := s.repo.AwardEligibility(ctx, period.PeriodStart, period.PeriodEnd, period.Scope.minMatches())
		if errEligible != nil {
			return summary, fmt.Errorf("load award eligibility for %s: %w", period.Scope, errEligible)
		}

		for _, bucket := range buckets {
			players := eligible[bucket.BucketID]
			if len(players) == 0 {
				continue
			}

			for _, definition := range definitions {
				podium, errPodium := s.repo.ResolveAward(ctx, definition, period, bucket.BucketID, players)
				if errPodium != nil {
					return summary, fmt.Errorf("resolve award %s (%s): %w", definition.Key, period.Scope, errPodium)
				}

				for _, grant := range podium {
					inserted, errInsert := s.repo.InsertAwardGrant(ctx, grant)
					if errInsert != nil {
						return summary, fmt.Errorf("store award %s (%s): %w", definition.Key, period.Scope, errInsert)
					}

					if inserted {
						summary.Granted++
					}
				}
			}
		}
	}

	slog.Info("Resolved player awards",
		slog.Int("definitions", summary.Definitions),
		slog.Int("periods", len(periods)),
		slog.Int("granted", summary.Granted),
		slog.Any("scopes", summary.Scopes))

	return summary, nil
}

// backfillDays is how many past daily periods the first run resolves so the
// awards page is not empty for every scope except all-time on a fresh deploy.
const backfillDays = 14

// backfillPeriods returns the periods a first run resolves: every daily,
// weekly, monthly and yearly window that closed within the last backfillDays,
// plus the all-time window. Windows still in progress are skipped so a partial
// week is never locked in as a final result.
func backfillPeriods(asOf time.Time) []awardPeriod {
	seen := make(map[awardPeriod]struct{}, backfillDays*4)
	periods := make([]awardPeriod, 0, backfillDays*4)

	add := func(period awardPeriod) {
		// Awards are immutable once stored, so only complete windows are
		// eligible for a backfill. The all-time window never closes.
		if period.Scope != AwardScopeAllTime && period.PeriodEnd.After(asOf) {
			return
		}

		if _, ok := seen[period]; ok {
			return
		}

		seen[period] = struct{}{}

		periods = append(periods, period)
	}

	for day := 1; day <= backfillDays; day++ {
		at := asOf.AddDate(0, 0, -day)

		for _, scope := range []AwardScope{AwardScopeDaily, AwardScopeWeekly, AwardScopeMonthly, AwardScopeYearly} {
			add(awardPeriodContaining(scope, at))
		}
	}

	add(awardPeriodContaining(AwardScopeAllTime, asOf))

	return periods
}

// resolvePeriods syncs the catalog and resolves every period it is given.
func (s Stats) AwardLeaderboard(ctx context.Context, statsBucketID int32, scope AwardScope) ([]AwardResult, time.Time, error) {
	// Awards can be switched off after grants exist, so the read side honours
	// the toggle instead of leaking a disabled feature through the API.
	if !s.awardsEnabledValue() {
		return []AwardResult{}, time.Time{}, nil
	}

	if statsBucketID <= 0 {
		return nil, time.Time{}, ErrInvalidBucket
	}

	if !scope.isValid() {
		return nil, time.Time{}, fmt.Errorf("%w: scope %q", ErrInvalidAwardDefinition, string(scope))
	}

	return s.repo.AwardLeaderboard(ctx, statsBucketID, scope)
}

// PlayerAwards returns the awards a player has won, best placings first.
func (s Stats) PlayerAwards(ctx context.Context, steamID int64, limit uint64) ([]PlayerAward, error) {
	if !s.awardsEnabledValue() {
		return []PlayerAward{}, nil
	}

	if steamID <= 0 {
		return nil, ErrInvalidSteamID
	}

	return s.repo.PlayerAwards(ctx, steamID, limit)
}

// syncAwardDefinitions expands the catalog (including one definition per known
// weapon variant) and writes it to the database, returning the expanded list.
func (s Stats) syncAwardDefinitions(ctx context.Context) ([]AwardDefinition, error) {
	weapons, errWeapons := s.repo.WeaponList(ctx)
	if errWeapons != nil {
		return nil, fmt.Errorf("load weapon list: %w", errWeapons)
	}

	expanded := expandAwardCatalog(weapons)

	if err := s.repo.SyncAwardDefinitions(ctx, expanded); err != nil {
		return nil, err
	}

	return expanded, nil
}

// expandAwardCatalog turns the static catalog into the concrete definition
// list, expanding per-weapon entries into one definition per weapon variant.
func expandAwardCatalog(weapons []string) []AwardDefinition {
	expanded := make([]AwardDefinition, 0, len(awardCatalog)+len(weapons))
	for _, definition := range awardCatalog {
		if !definition.PerWeapon {
			expanded = append(expanded, toAwardDefinition(definition, ""))

			continue
		}

		for _, weapon := range weapons {
			// Non-weapon variants (world, reflected projectiles, taunt kills,
			// rocketpack bonuses) are not weapons a player selects, so they do
			// not get a weapon award.
			if isPseudoWeapon(weapon) || slices.Contains(classVariantKeys, weapon) {
				continue
			}

			key := "weapon_" + weapon
			title := "Top " + weapon

			expanded = append(expanded, AwardDefinition{
				Key:      key,
				Category: definition.Category,
				Title:    title,
				Verb:     definition.Verb,
				Metric:   definition.Metric,
				Tiebreak: definition.Tiebreak,
				Variant:  weapon,
			})
		}
	}

	return expanded
}

func toAwardDefinition(definition awardDefinition, variant string) AwardDefinition {
	return AwardDefinition{
		Key:      definition.Key,
		Category: definition.Category,
		Title:    definition.Title,
		Verb:     definition.Verb,
		Metric:   definition.Metric,
		Tiebreak: definition.Tiebreak,
		Variant:  variant,
	}
}
