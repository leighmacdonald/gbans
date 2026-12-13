package stats

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/leighmacdonald/gbans/internal/database"
)

// AwardDefinition is one row of the award catalog: what the award is called and
// which stats summary view column ranks its candidates.
type AwardDefinition struct {
	Key      string
	Category string
	Title    string
	Verb     string
	Metric   string
	Tiebreak string
	Variant  string
}

// columnNamePattern validates metric and tiebreak column names before they are
// interpolated into a query, since the summary views cannot be parameterised.
var columnNamePattern = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)

// awardCandidate is one placing of an award ranking query.
type awardCandidate struct {
	SteamID int64
	Value   int64
}

// awardPodiumSize is the number of placings stored and displayed per award.
const awardPodiumSize = 3

// SyncAwardDefinitions upserts every definition and removes definitions that
// are no longer in the catalog.
func (r Repository) SyncAwardDefinitions(ctx context.Context, definitions []AwardDefinition) error {
	if len(definitions) == 0 {
		return nil
	}

	if err := r.WrapTx(ctx, func(dbtx pgx.Tx) error {
		keys := make([]string, 0, len(definitions))

		for _, definition := range definitions {
			keys = append(keys, definition.Key)

			if _, err := dbtx.Exec(ctx, `
				insert into award_definition (award_key, category, title, verb, metric, tiebreak, variant, updated_on)
				values ($1, $2, $3, $4, $5, $6, $7, now())
				on conflict (award_key) do update set
					category = excluded.category,
					title = excluded.title,
					verb = excluded.verb,
					metric = excluded.metric,
					tiebreak = excluded.tiebreak,
					variant = excluded.variant,
					updated_on = now()`,
				definition.Key, definition.Category, definition.Title, definition.Verb,
				definition.Metric, definition.Tiebreak, definition.Variant); err != nil {
				return database.Err(err)
			}
		}

		if _, err := dbtx.Exec(ctx, `delete from award_definition where award_key <> all($1)`, keys); err != nil {
			return database.Err(err)
		}

		return nil
	}); err != nil {
		return database.Err(err)
	}

	return nil
}

// AwardGrantCount returns the total number of stored award grants.
func (r Repository) AwardGrantCount(ctx context.Context) (int64, error) {
	var count int64
	if err := r.QueryRow(ctx, `select count(*) from award_grant`).Scan(&count); err != nil {
		return 0, database.Err(err)
	}

	return count, nil
}

// AwardDefinitions loads the stored catalog ordered by category then key.
func (r Repository) AwardDefinitions(ctx context.Context) ([]AwardDefinition, error) {
	const query = `select award_key, category, title, verb, metric, tiebreak, variant
		from award_definition order by category, award_key`

	rows, errRows := r.Database.Query(ctx, query)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	var definitions []AwardDefinition
	for rows.Next() {
		var definition AwardDefinition
		if err := rows.Scan(&definition.Key, &definition.Category, &definition.Title, &definition.Verb,
			&definition.Metric, &definition.Tiebreak, &definition.Variant); err != nil {
			return nil, database.Err(err)
		}

		definitions = append(definitions, definition)
	}

	if rows.Err() != nil {
		return nil, database.Err(rows.Err())
	}

	return definitions, nil
}

// AwardEligibility returns, per stats bucket, the players who played at least
// minMatches completed matches between start and end. Winners are picked from
// this set so a single round cannot win a daily award.
func (r Repository) AwardEligibility(ctx context.Context, start, end time.Time, minMatches int64) (map[int32]map[int64]struct{}, error) {
	const query = `
		select m.stats_bucket_id, p.steam_id
		from match m
		join match_round r using (match_id)
		join match_round_player p using (round_id)
		where m.start_time >= $1 and m.start_time < $2
		group by m.stats_bucket_id, p.steam_id
		having count(distinct m.match_id) >= $3`

	rows, errRows := r.Database.Query(ctx, query, start, end, minMatches)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	eligible := make(map[int32]map[int64]struct{})
	for rows.Next() {
		var (
			bucketID int32
			steamID  int64
		)
		if err := rows.Scan(&bucketID, &steamID); err != nil {
			return nil, database.Err(err)
		}

		if eligible[bucketID] == nil {
			eligible[bucketID] = make(map[int64]struct{})
		}

		eligible[bucketID][steamID] = struct{}{}
	}

	if rows.Err() != nil {
		return nil, database.Err(rows.Err())
	}

	return eligible, nil
}

// ResolveAward returns the podium of one award for one period and bucket,
// ordered best first. The slice is empty when nobody eligible has a non-zero
// count. Ties are broken on the definition's tiebreak column and then on steam
// id, so the result is stable across runs.
func (r Repository) ResolveAward(ctx context.Context, definition AwardDefinition, period awardPeriod, bucketID int32, eligible map[int64]struct{}) ([]AwardGrant, error) {
	if len(eligible) == 0 {
		return nil, nil
	}

	players := make([]int64, 0, len(eligible))
	for steamID := range eligible {
		players = append(players, steamID)
	}

	query, args, errQuery := awardRankQuery(definition, period, bucketID, players)
	if errQuery != nil {
		return nil, errQuery
	}

	rows, errRows := r.Database.Query(ctx, query, args...)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	var podium []AwardGrant
	for rows.Next() {
		var candidate awardCandidate
		if err := rows.Scan(&candidate.SteamID, &candidate.Value); err != nil {
			return nil, database.Err(err)
		}

		podium = append(podium, AwardGrant{
			AwardKey:    definition.Key,
			Scope:       period.Scope,
			PeriodStart: period.PeriodStart,
			BucketID:    bucketID,
			Rank:        int32(len(podium) + 1), //nolint:gosec // bounded by the query limit.
			SteamID:     candidate.SteamID,
			Count:       candidate.Value,
		})
	}

	if rows.Err() != nil {
		return nil, database.Err(rows.Err())
	}

	return podium, nil
}

// awardRankQuery builds the ranking query for one definition. Metric and
// tiebreak are catalog constants, but they are validated anyway because they
// are interpolated rather than bound.
func awardRankQuery(definition AwardDefinition, period awardPeriod, bucketID int32, players []int64) (string, []any, error) {
	if !columnNamePattern.MatchString(definition.Metric) {
		return "", nil, fmt.Errorf("%w: metric %q", ErrInvalidAwardDefinition, definition.Metric)
	}

	if definition.Tiebreak != "" && !columnNamePattern.MatchString(definition.Tiebreak) {
		return "", nil, fmt.Errorf("%w: tiebreak %q", ErrInvalidAwardDefinition, definition.Tiebreak)
	}

	if !period.Scope.isValid() {
		return "", nil, fmt.Errorf("%w: scope %q", ErrInvalidAwardDefinition, string(period.Scope))
	}

	view := period.Scope.summaryView(definition.Variant != "")

	args := []any{bucketID}
	where := "stats_bucket_id = $1"

	if unit := period.Scope.Unit(); unit != "" {
		args = append(args, period.PeriodStart)
		// The bucket is compared in UTC terms so the result does not depend on
		// the database session time zone. Passing a bare timestamp would let
		// date_trunc resolve in the session zone and silently match nothing.
		where += fmt.Sprintf(" and date_bucket = date_trunc('%s', $%d::timestamptz at time zone 'utc') at time zone 'utc'", unit, len(args))
	}

	if definition.Variant != "" {
		args = append(args, definition.Variant)
		where += fmt.Sprintf(" and variant = $%d", len(args))
	}

	args = append(args, players)

	order := definition.Metric + " desc"
	if definition.Tiebreak != "" {
		order += ", " + definition.Tiebreak + " desc"
	}

	order += ", steam_id asc"

	//nolint:gosec // identifiers are validated above and come from the catalog, not user input.
	query := fmt.Sprintf(`
		select steam_id, %[1]s
		from %[2]s
		where %[3]s and %[1]s > 0 and steam_id = any($%[4]d)
		order by %[5]s
		limit %[6]d`,
		definition.Metric, view, where, len(args), order, awardPodiumSize)

	return query, args, nil
}

// InsertAwardGrant stores a grant. It reports whether the grant was inserted;
// a grant that already exists for the period is left untouched.
func (r Repository) InsertAwardGrant(ctx context.Context, grant AwardGrant) (bool, error) {
	const query = `
		insert into award_grant (award_key, scope, period_start, stats_bucket_id, rank, steam_id, count)
		values ($1, $2, $3, $4, $5, $6, $7)
		on conflict (award_key, scope, period_start, stats_bucket_id, rank) do nothing
		returning award_grant_id`

	var grantID int64
	if err := r.QueryRow(ctx, query, grant.AwardKey, string(grant.Scope), grant.PeriodStart,
		grant.BucketID, grant.Rank, grant.SteamID, grant.Count).Scan(&grantID); err != nil {
		if errors.Is(database.Err(err), database.ErrNoResult) {
			return false, nil
		}

		return false, database.Err(err)
	}

	return true, nil
}

// AwardsOpts filters an award grant query.
type AwardsOpts struct {
	SteamID     int64
	Scope       AwardScope
	StatsBucket int32
	Since       time.Time
	Limit       uint64
}

// Awards returns stored grants newest first, joined with their definition.
func (r Repository) Awards(ctx context.Context, opts AwardsOpts) ([]AwardGrant, error) {
	builder := r.Builder().
		Select("g.award_key", "g.scope", "g.period_start", "g.stats_bucket_id", "g.rank", "g.steam_id", "g.count", "g.resolved_at").
		From("award_grant g")

	if opts.SteamID > 0 {
		builder = builder.Where("g.steam_id = ?", opts.SteamID)
	}

	if opts.Scope.isValid() {
		builder = builder.Where("g.scope = ?", string(opts.Scope))
	}

	if opts.StatsBucket > 0 {
		builder = builder.Where("g.stats_bucket_id = ?", opts.StatsBucket)
	}

	if !opts.Since.IsZero() {
		builder = builder.Where("g.period_start >= ?", opts.Since)
	}

	limit := opts.Limit
	if limit == 0 || limit > 500 {
		limit = 100
	}

	builder = builder.OrderBy("g.period_start desc", "g.award_key asc", "g.rank asc").Limit(limit)

	rows, errRows := r.QueryBuilder(ctx, builder)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	var grants []AwardGrant
	for rows.Next() {
		var (
			grant AwardGrant
			scope string
		)
		if err := rows.Scan(&grant.AwardKey, &scope, &grant.PeriodStart, &grant.BucketID, &grant.Rank,
			&grant.SteamID, &grant.Count, &grant.ResolvedAt); err != nil {
			return nil, database.Err(err)
		}

		grant.Scope = AwardScope(scope)
		grants = append(grants, grant)
	}

	if rows.Err() != nil {
		return nil, database.Err(rows.Err())
	}

	return grants, nil
}

// AwardWinner is one placing of an award leaderboard, joined with the player's
// display details.
type AwardWinner struct {
	Rank       int32
	SteamID    int64
	Name       string
	AvatarHash string
	Count      int64
}

// AwardResult is one award with its podium for the requested period.
type AwardResult struct {
	Key      string
	Category string
	Title    string
	Verb     string
	// Variant is the weapon code for per-weapon awards, empty otherwise.
	Variant string
	Winners []AwardWinner
}

// AwardLeaderboard returns every award with its podium for the most recent
// period of the given scope in a stats bucket. It also returns the period that
// was read so the caller can show which window the awards belong to. The period
// is zero when the scope has never been resolved for the bucket.
func (r Repository) AwardLeaderboard(ctx context.Context, statsBucketID int32, scope AwardScope) ([]AwardResult, time.Time, error) {
	// max() always returns exactly one row, with NULL when the scope has never
	// been resolved, so the result has to be scanned as a nullable timestamp.
	var periodStart pgtype.Timestamptz

	errPeriod := r.QueryRow(ctx, `
		select max(period_start)
		from award_grant
		where stats_bucket_id = $1 and scope = $2`, statsBucketID, string(scope)).Scan(&periodStart)
	if errPeriod != nil {
		return nil, time.Time{}, database.Err(errPeriod)
	}

	if !periodStart.Valid {
		return nil, time.Time{}, nil
	}

	const query = `
		select d.award_key, d.category, d.title, d.verb, d.variant, g.rank, g.steam_id, g.count,
		       coalesce(p.personaname, ''), coalesce(p.avatarhash, '')
		from award_grant g
		join award_definition d using (award_key)
		left join person p on p.steam_id = g.steam_id
		where g.stats_bucket_id = $1 and g.scope = $2 and g.period_start = $3
		order by d.category asc, d.title asc, g.rank asc`

	rows, errRows := r.Database.Query(ctx, query, statsBucketID, string(scope), periodStart.Time)
	if errRows != nil {
		return nil, time.Time{}, database.Err(errRows)
	}
	defer rows.Close()

	var (
		results []AwardResult
		byKey   = map[string]int{}
	)

	for rows.Next() {
		var (
			key, category, title, verb, variant, name, avatarHash string
			rank                                                  int32
			steamID, count                                        int64
		)
		if err := rows.Scan(&key, &category, &title, &verb, &variant, &rank, &steamID, &count, &name, &avatarHash); err != nil {
			return nil, time.Time{}, database.Err(err)
		}

		idx, exists := byKey[key]
		if !exists {
			idx = len(results)
			byKey[key] = idx
			results = append(results, AwardResult{Key: key, Category: category, Title: title, Verb: verb, Variant: variant})
		}

		results[idx].Winners = append(results[idx].Winners, AwardWinner{
			Rank:       rank,
			SteamID:    steamID,
			Name:       name,
			AvatarHash: avatarHash,
			Count:      count,
		})
	}

	if rows.Err() != nil {
		return nil, time.Time{}, database.Err(rows.Err())
	}

	return results, periodStart.Time, nil
}

// PlayerAward is one award a player won, with the definition details the
// profile page displays.
type PlayerAward struct {
	Key      string
	Category string
	Title    string
	Verb     string
	// Variant is the weapon code for per-weapon awards, empty otherwise.
	Variant string
	Scope   AwardScope
	// PeriodStart is the most recent period the award was won in.
	PeriodStart time.Time
	Rank        int32
	// Count is the best count from the grouped periods.
	Count int64
	// Wins is how many periods of the scope the player won the award in, so
	// repeated daily wins collapse into one entry instead of one per day.
	Wins int32
	// StatsBucketID is the stats group the award was resolved for. The same award
	// won in two groups is one entry per group.
	StatsBucketID int32
	// BucketName is the display name of that stats group.
	BucketName string
}

// PlayerAwards returns the awards a player has won, grouped per stats group,
// award, scope and placing so a run of daily wins is one entry with a win count.
// Grouping by stats group keeps a casual win and a 1ku win of the same award
// apart instead of merging their win counts. Best placings come first, all-time
// wins outrank narrower windows of the same placing, and ties fall back to the
// most recent period, so a profile shows the headline awards first.
func (r Repository) PlayerAwards(ctx context.Context, steamID int64, limit uint64) ([]PlayerAward, error) {
	if limit == 0 || limit > 100 {
		limit = 25
	}

	const query = `
		select d.award_key, d.category, d.title, d.verb, d.variant, g.scope, g.rank,
		       max(g.period_start) as period_start, max(g.count) as count, count(*) as wins,
		       g.stats_bucket_id, coalesce(b.bucket_name, '') as bucket_name
		from award_grant g
		join award_definition d using (award_key)
		left join stats_bucket b on b.stats_bucket_id = g.stats_bucket_id
		where g.steam_id = $1
		group by d.award_key, d.category, d.title, d.verb, d.variant, g.scope, g.rank,
		         g.stats_bucket_id, b.bucket_name
		order by g.stats_bucket_id asc, g.rank asc, (g.scope = 'alltime') desc,
		         max(g.period_start) desc, d.title asc
		limit $2`

	rows, errRows := r.Database.Query(ctx, query, steamID, limit)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	var awards []PlayerAward

	for rows.Next() {
		var (
			award PlayerAward
			scope string
		)
		if err := rows.Scan(&award.Key, &award.Category, &award.Title, &award.Verb, &award.Variant, &scope,
			&award.Rank, &award.PeriodStart, &award.Count, &award.Wins, &award.StatsBucketID,
			&award.BucketName); err != nil {
			return nil, database.Err(err)
		}

		award.Scope = AwardScope(scope)
		awards = append(awards, award)
	}

	if rows.Err() != nil {
		return nil, database.Err(rows.Err())
	}

	return awards, nil
}
