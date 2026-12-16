//nolint:gochecknoglobals,misspell // Static lookup tables and database view names are fixed by the schema.
package stats

import (
	"context"
	"slices"
	"strings"

	sq "github.com/Masterminds/squirrel"
	"github.com/leighmacdonald/gbans/internal/database"
)

const (
	overallLeaderLimit = 10
	classLeaderLimit   = 5
	weaponLeaderLimit  = 3
)

// VariantLeaderboard groups a weapon or class variant with its top players.
type VariantLeaderboard struct {
	Variant string
	Players []VariantStats
}

// classVariantKeys are the variants in stats_summary_*_variants_view that
// represent TF2 classes rather than weapons.
var classVariantKeys = []string{
	"scout", "soldier", "pyro", "demoman", "heavy", "engineer", medicClassVariant, "sniper", "spy",
}

const medicClassVariant = "medic"

// pseudoWeaponKeys are non-weapon kill/variant keys recorded by the parser.
// They are real rows in the summary views but meaningless as weapon boards.
var pseudoWeaponKeys = []string{
	"world", "unknown", "unknwon", "other", "player", "player_penetration",
	"builder", "recorder", "bleed_kill", "telefrag", "unarmed_combat",
	"buff_item", "lunchbox", "lunchbox_drink", "spellbook", "gas_blast",
	"giger_counter", "ball",
}

var pseudoWeaponPrefixes = []string{"deflect_", "taunt_", "obj_", "pda_"}

// Secondary damage events (explosions, reflects and named kill bonuses) are
// not weapons a player can select, so their variants are omitted too.
var pseudoWeaponSuffixes = []string{"_kill", "_explosion", "_impact", "_reflect"}

func isPseudoWeapon(variant string) bool {
	if slices.Contains(pseudoWeaponKeys, variant) {
		return true
	}
	for _, prefix := range pseudoWeaponPrefixes {
		if strings.HasPrefix(variant, prefix) {
			return true
		}
	}
	for _, suffix := range pseudoWeaponSuffixes {
		if strings.HasSuffix(variant, suffix) {
			return true
		}
	}

	return false
}

var leaderVariantColumns = []string{
	"rank", "steam_id", "personaname", "avatarhash", "kills", "assists", "deaths", "postround_kills",
	"postround_assists", "postround_deaths", "damage", "damage_taken", "dominations", "dominated", "revenges", "revenged",
	"airshots", "headshot_kills", "backstab_kills", "headshots", "backstabs", "was_headshot", "was_backstabbed",
	"captures", "captures_blocked", "preround_healing", "healing", "postround_healing", "drops", "near_full_charge_death",
	"charges_uber", "charges_kritz", "charges_vacc", "charges_quickfix", "shots", "hits", "objects_built", "objects_destroyed",
	"heals", "healed", "crossbow_heals", "crossbow_healing", "heal_on_hit", "extinguishes", "building_healing",
	"dropped_ubers", "reflects", "defenses", "direct_hits", "teleports", "push_distance",
	"environmental_deaths", "environmental_kills", "object_placed", "object_upgraded", "object_carried", "object_dropped",
	"object_removed", "object_detonated", "ammo_packs", "health_packs", "health_pack_healing",
}

var leaderOverallColumns = []string{
	"rank", "steam_id", "personaname", "avatarhash", "points", "connection_count", "bonus_points", "kills", "assists", "deaths",
	"postround_kills", "postround_assists", "postround_deaths", "preround_healing", "healing", "postround_healing", "drops",
	"near_full_charge_death", "charges_uber", "charges_kritz", "charges_vacc", "charges_quickfix", "damage", "damage_taken",
	"dominations", "dominated", "revenges", "revenged", "airshots", "headshots", "headshot_kills", "backstabs", "backstab_kills",
	"was_headshot", "was_backstabbed", "shots", "hits", "objects_built", "objects_destroyed", "scoreboard_kills",
	"scoreboard_assists", "scoreboard_deaths", "scoreboard_healing", "suicides", "captures", "captures_blocked",
	"scoreboard_damage", "extinguishes", "ignites", "heals", "healed", "crossbow_heals", "crossbow_healing", "heal_on_hit",
	"building_healing", "dropped_ubers", "reflects", "defenses", "direct_hits", "teleports", "push_distance",
	"environmental_deaths", "environmental_kills", "object_placed", "object_upgraded", "object_carried", "object_dropped",
	"object_removed", "object_detonated", "ammo_packs", "health_packs", "health_pack_healing",
}

func prefixedColumns(columns []string, prefix string) []string {
	out := make([]string, len(columns))
	for idx, column := range columns {
		out[idx] = prefix + column
	}

	return out
}

func variantScanTargets(stat *VariantStats) []any {
	return []any{
		&stat.Rank, &stat.SteamID, &stat.Personaname, &stat.AvatarHash, &stat.Kills, &stat.Assists, &stat.Deaths,
		&stat.PostroundKills, &stat.PostroundAssists, &stat.PostroundDeaths, &stat.Damage, &stat.DamageTaken,
		&stat.Dominations, &stat.Dominated, &stat.Revenges, &stat.Revenged, &stat.Airshots, &stat.HeadshotKills,
		&stat.BackstabKills, &stat.Headshots, &stat.Backstabs, &stat.WasHeadshot, &stat.WasBackstabbed,
		&stat.Captures, &stat.CapturesBlocked, &stat.PreroundHealing, &stat.Healing, &stat.PostroundHealing,
		&stat.Drops, &stat.NearFullChargeDeath, &stat.ChargesUber, &stat.ChargesKritz, &stat.ChargesVacc,
		&stat.ChargesQuickfix, &stat.Shots, &stat.Hits, &stat.ObjectsBuilt, &stat.ObjectsDestroyed, &stat.Heals,
		&stat.Healed, &stat.CrossbowHeals, &stat.CrossbowHealing, &stat.HealOnHit, &stat.Extinguishes,
		&stat.BuildingHealing, &stat.DroppedUbers, &stat.Reflects, &stat.Defenses, &stat.DirectHits, &stat.Teleports,
		&stat.PushDistance, &stat.EnvironmentalDeaths, &stat.EnvironmentalKills, &stat.ObjectPlaced,
		&stat.ObjectUpgraded, &stat.ObjectCarried, &stat.ObjectDropped, &stat.ObjectRemoved, &stat.ObjectDetonated,
		&stat.AmmoPacks, &stat.HealthPacks, &stat.HealthPackHealing,
	}
}

func overallScanTargets(stat *OverallStats) []any {
	return []any{
		&stat.Rank, &stat.SteamID, &stat.Personaname, &stat.AvatarHash, &stat.Points, &stat.ConnectionCount,
		&stat.BonusPoints, &stat.Kills, &stat.Assists, &stat.Deaths, &stat.PostroundKills, &stat.PostroundAssists,
		&stat.PostroundDeaths, &stat.PreroundHealing, &stat.Healing, &stat.PostroundHealing, &stat.Drops,
		&stat.NearFullChargeDeath, &stat.ChargesUber, &stat.ChargesKritz, &stat.ChargesVacc, &stat.ChargesQuickfix,
		&stat.Damage, &stat.DamageTaken, &stat.Dominations, &stat.Dominated, &stat.Revenges, &stat.Revenged,
		&stat.Airshots, &stat.Headshots, &stat.HeadshotKills, &stat.Backstabs, &stat.BackstabKills, &stat.WasHeadshot,
		&stat.WasBackstabbed, &stat.Shots, &stat.Hits, &stat.ObjectsBuilt, &stat.ObjectsDestroyed,
		&stat.ScoreboardKills, &stat.ScoreboardAssists, &stat.ScoreboardDeaths, &stat.ScoreboardHealing,
		&stat.Suicides, &stat.Captures, &stat.CapturesBlocked, &stat.ScoreboardDamage, &stat.Extinguishes,
		&stat.Ignites, &stat.Heals, &stat.Healed, &stat.CrossbowHeals, &stat.CrossbowHealing, &stat.HealOnHit,
		&stat.BuildingHealing, &stat.DroppedUbers, &stat.Reflects, &stat.Defenses, &stat.DirectHits, &stat.Teleports,
		&stat.PushDistance, &stat.EnvironmentalDeaths, &stat.EnvironmentalKills, &stat.ObjectPlaced,
		&stat.ObjectUpgraded, &stat.ObjectCarried, &stat.ObjectDropped, &stat.ObjectRemoved, &stat.ObjectDetonated,
		&stat.AmmoPacks, &stat.HealthPacks, &stat.HealthPackHealing,
	}
}

// leaderMetric controls how a variant board is ranked and who qualifies for it.
type leaderMetric struct {
	orderExpr   string
	eligibility sq.Sqlizer
}

// killsLeaderMetric ranks by kills, the default for weapon boards.
func killsLeaderMetric() leaderMetric {
	return leaderMetric{
		orderExpr:   "v.kills",
		eligibility: sq.GtOrEq{"v.kills": MinKills},
	}
}

// classLeaderMetric ranks medic by healing and every other class by kills, since
// healing is a medic's primary contribution. Medics qualify on healing rather
// than kills for the same reason. The eligibility is built from squirrel
// expressions rather than a raw OR string so it stays parenthesised inside
// the caller's AND clause and cannot bypass the stats bucket filter.
func classLeaderMetric() leaderMetric {
	return leaderMetric{
		orderExpr: "CASE WHEN v.variant = 'medic' THEN v.healing ELSE v.kills END",
		eligibility: sq.Or{
			sq.And{
				sq.Eq{"v.variant": medicClassVariant},
				sq.GtOrEq{"v.healing": MinHealing},
			},
			sq.And{
				sq.NotEq{"v.variant": medicClassVariant},
				sq.GtOrEq{"v.kills": MinKills},
			},
		},
	}
}

// topVariantLeaders returns the top limit players for every variant selected
// by constraint. row_number (rather than the view's rank) keeps exactly limit
// rows per variant even when the top positions are tied.
func (r Repository) topVariantLeaders(
	ctx context.Context,
	statsBucketID uint32,
	constraint sq.Sqlizer,
	metric leaderMetric,
	limit uint64,
) ([]VariantLeaderboard, error) {
	constraints := sq.And{
		sq.Eq{"v.stats_bucket_id": statsBucketID},
		metric.eligibility,
	}
	if constraint != nil {
		constraints = append(constraints, constraint)
	}

	innerColumns := append([]string{
		"v.stats_bucket_id",
		"v.variant",
		"row_number() OVER (PARTITION BY v.stats_bucket_id, v.variant ORDER BY " + metric.orderExpr + " DESC, v.steam_id ASC) AS pos",
	}, prefixedColumns(leaderVariantColumns, "v.")...)
	inner := r.Builder().Select(innerColumns...).
		From("stats_summary_alltime_variants_view v").
		Where(constraints)

	outerColumns := append([]string{"t.variant"}, prefixedColumns(leaderVariantColumns, "t.")...)
	builder := r.Builder().Select(outerColumns...).
		FromSelect(inner, "t").
		// Filter the bucket again at the outer level as well as inside the
		// inner query so leaderboards can never mix rows across buckets.
		Where(sq.Eq{"t.stats_bucket_id": statsBucketID}).
		Where(sq.Expr("t.pos <= ?", limit)).
		OrderBy("t.variant ASC", "t.pos ASC")

	rows, errRows := r.QueryBuilder(ctx, builder)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	var boards []VariantLeaderboard
	boardIndex := map[string]int{}
	for rows.Next() {
		var stat VariantStats
		targets := append([]any{&stat.Variant}, variantScanTargets(&stat)...)
		if err := rows.Scan(targets...); err != nil {
			return nil, database.Err(err)
		}
		idx, ok := boardIndex[stat.Variant]
		if !ok {
			idx = len(boards)
			boardIndex[stat.Variant] = idx
			boards = append(boards, VariantLeaderboard{Variant: stat.Variant})
		}
		boards[idx].Players = append(boards[idx].Players, stat)
	}
	if rows.Err() != nil {
		return nil, database.Err(rows.Err())
	}

	return boards, nil
}

func (r Repository) ClassLeaders(ctx context.Context, statsBucketID uint32) ([]VariantLeaderboard, error) {
	boards, err := r.topVariantLeaders(ctx, statsBucketID, sq.Eq{"v.variant": classVariantKeys}, classLeaderMetric(), classLeaderLimit)
	if err != nil {
		return nil, err
	}

	// The view is ordered by variant; keep the familiar class order instead.
	order := map[string]int{}
	for idx, class := range classVariantKeys {
		order[class] = idx
	}
	slices.SortFunc(boards, func(a, b VariantLeaderboard) int {
		return order[a.Variant] - order[b.Variant]
	})

	return boards, nil
}

func (r Repository) WeaponLeaders(ctx context.Context, statsBucketID uint32) ([]VariantLeaderboard, error) {
	boards, err := r.topVariantLeaders(ctx, statsBucketID, nil, killsLeaderMetric(), weaponLeaderLimit)
	if err != nil {
		return nil, err
	}

	return slices.DeleteFunc(boards, func(board VariantLeaderboard) bool {
		return isPseudoWeapon(board.Variant) || slices.Contains(classVariantKeys, board.Variant)
	}), nil
}

// OverallLeaders returns the top players by points, matching the rank used by
// the global stats leaderboard.
func (r Repository) OverallLeaders(ctx context.Context, statsBucketID uint32) ([]OverallStats, error) {
	builder := r.Builder().Select(leaderOverallColumns...).
		From("stats_summary_alltime_overall_view").
		Where(sq.And{
			sq.Eq{"stats_bucket_id": statsBucketID},
			sq.GtOrEq{"kills": MinKills},
		}).
		OrderBy("rank ASC", "steam_id ASC").
		Limit(overallLeaderLimit)

	rows, errRows := r.QueryBuilder(ctx, builder)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	var leaders []OverallStats
	for rows.Next() {
		var stat OverallStats
		if err := rows.Scan(overallScanTargets(&stat)...); err != nil {
			return nil, database.Err(err)
		}
		leaders = append(leaders, stat)
	}
	if rows.Err() != nil {
		return nil, database.Err(rows.Err())
	}

	return leaders, nil
}
