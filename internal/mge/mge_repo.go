package mge

import (
	"context"
	"time"

	sq "github.com/Masterminds/squirrel"
	"github.com/leighmacdonald/gbans/internal/database"
	"github.com/leighmacdonald/gbans/internal/database/query"
	"github.com/leighmacdonald/steamid/v4/steamid"
)

type PlayerStats struct {
	StatsID     int32
	Rating      int32
	SteamID     steamid.SteamID
	Personaname string
	Avatarhash  string
	Name        string
	Wins        int32
	Losses      int32
	LastPlayed  time.Time
	HitBlip     int32
}

// normalizeOrderBy maps the column names the API receives (snake_cased from the
// web column ids) onto the mgemod_* column names, which omit the inner
// underscores.
func normalizeOrderBy(orderBy string) string {
	switch orderBy {
	case "game_time":
		return "gametime"
	case "winner_score":
		return "winnerscore"
	case "loser_score":
		return "loserscore"
	case "win_limit":
		return "winlimit"
	case "map_name":
		return "mapname"
	case "arena_name":
		return "arenaname"
	case "last_played":
		return "lastplayed"
	default:
		return orderBy
	}
}

type QueryOpts struct {
	query.Filter

	SteamID string `schema:"steam_id"`
}

type Repository struct {
	database.Database
}

func NewRepository(db database.Database) Repository {
	return Repository{Database: db}
}

func (r Repository) Query(ctx context.Context, opts QueryOpts) ([]PlayerStats, uint64, error) {
	builder := r.Builder().
		Select("s.stats_id", "s.rating", "s.steamid", "s.name", "s.wins", "s.losses", "to_timestamp(s.lastplayed)", "s.hitblip",
			"coalesce(p.personaname, s.name)", "coalesce(p.avatarhash, '')").
		From("mgemod_stats s").
		LeftJoin("person p ON s.steamid = p.steam_id")
	opts.OrderBy = normalizeOrderBy(opts.OrderBy)
	builder = opts.ApplySafeOrder(opts.ApplyLimitOffsetDefault(builder), map[string][]string{
		"s.": {"rating", "name", "wins", "losses", "lastplayed", "hitblip"},
	}, "s.rating")

	var constraints sq.And
	// A zero or malformed id must not become a filter: it would match nothing.
	if sid := steamid.New(opts.SteamID); sid.Valid() {
		constraints = append(constraints, sq.Eq{"s.steamid": sid.Int64()})
	}

	rows, err := r.QueryBuilder(ctx, builder.Where(constraints))
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	var stats []PlayerStats
	for rows.Next() {
		var stat PlayerStats
		if err := rows.Scan(&stat.StatsID, &stat.Rating, &stat.SteamID, &stat.Name, &stat.Wins,
			&stat.Losses, &stat.LastPlayed, &stat.HitBlip, &stat.Personaname, &stat.Avatarhash); err != nil {
			return nil, 0, database.Err(err)
		}
		stats = append(stats, stat)
	}

	if len(stats) == 0 {
		return stats, 0, nil
	}

	count, errCount := r.GetCount(ctx, r.Builder().
		Select("count(s.stats_id) as count").
		From("mgemod_stats s").
		LeftJoin("person p ON s.steamid = p.steam_id").
		Where(constraints))
	if errCount != nil {
		return nil, 0, database.Err(errCount)
	}

	return stats, count, nil
}

type DuelMode = int

const (
	OneVsOne DuelMode = iota
	TwoVsTwo
)

type Duels struct {
	DuelID             int32
	Winner             steamid.SteamID
	WinnerAvatarhash   string
	WinnerPersonaname  string
	Winner2            steamid.SteamID
	Winner2Avatarhash  string
	Winner2Personaname string
	Loser              steamid.SteamID
	LoserAvatarhash    string
	LoserPersonaname   string
	Loser2             steamid.SteamID
	Loser2Avatarhash   string
	Loser2Personaname  string
	WinnerScore        int32
	LoserScore         int32
	Winlimit           int32
	GameTime           time.Time
	MapName            string
	ArenaName          string
}

type HistoryOpts struct {
	query.Filter

	Mode    DuelMode        `schema:"mode"`
	Winner  steamid.SteamID `schema:"winner"`
	Loser   steamid.SteamID `schema:"loser"`
	Winner2 steamid.SteamID `schema:"winner2"`
	Loser2  steamid.SteamID `schema:"loser2"`
}

func (r Repository) History(ctx context.Context, opts HistoryOpts) ([]Duels, uint64, error) {
	columns := []string{
		"m.winner", "coalesce(w.avatarhash, '')", "coalesce(w.personaname, m.winner::text)",
		"m.loser", "coalesce(l.avatarhash, '')", "coalesce(l.personaname, m.loser::text)",
		"m.winnerscore", "m.loserscore", "m.winlimit",
		"to_timestamp(m.gametime)", "m.mapname", "m.arenaname",
	}
	fromTable := "mgemod_duels m"
	if opts.Mode == TwoVsTwo {
		columns = append(columns,
			"m.winner2", "coalesce(w2.avatarhash, '')", "coalesce(w2.personaname, m.winner2::text)",
			"m.loser2", "coalesce(l2.avatarhash, '')", "coalesce(l2.personaname, m.loser2::text)", "m.duel2_id")
		fromTable = "mgemod_duels_2v2 m"
	} else {
		columns = append(columns, "m.duel_id")
	}

	var constraints sq.Or

	builder := r.Builder().
		Select(columns...).
		From(fromTable).
		LeftJoin("person w ON m.winner = w.steam_id").
		LeftJoin("person l ON m.loser = l.steam_id")

	var ids steamid.Collection
	if opts.Winner.Valid() {
		ids = append(ids, opts.Winner)
	}
	if opts.Loser.Valid() {
		ids = append(ids, opts.Loser)
	}
	if opts.Mode == TwoVsTwo {
		if opts.Winner2.Valid() {
			ids = append(ids, opts.Winner2)
		}
		if opts.Loser2.Valid() {
			ids = append(ids, opts.Loser2)
		}
	}

	if len(ids) > 0 {
		constraints = append(constraints, sq.Eq{"m.winner": ids.ToInt64Slice()}, sq.Eq{"m.loser": ids.ToInt64Slice()})
	}

	if opts.Mode == TwoVsTwo {
		builder = builder.
			LeftJoin("person w2 ON m.winner2 = w2.steam_id").
			LeftJoin("person l2 ON m.loser2 = l2.steam_id")
		if len(ids) > 0 {
			constraints = append(constraints, sq.Eq{"m.winner2": ids.ToInt64Slice()}, sq.Eq{"m.loser2": ids.ToInt64Slice()})
		}
	}

	opts.OrderBy = normalizeOrderBy(opts.OrderBy)
	builder = opts.ApplySafeOrder(builder, map[string][]string{
		"m.": {"gametime", "winnerscore", "loserscore", "winlimit", "mapname", "arenaname", "duel_id"},
	}, "m.gametime")
	builder = opts.ApplyLimitOffset(builder, query.MaxResultsDefault)

	// An empty sq.Or renders as "1=0", which would filter out every duel.
	if len(constraints) > 0 {
		builder = builder.Where(constraints)
	}

	rows, errRows := r.QueryBuilder(ctx, builder)
	if errRows != nil {
		return nil, 0, database.Err(errRows)
	}
	defer rows.Close()

	var duels []Duels
	for rows.Next() {
		var duel Duels
		rcvr := []any{
			&duel.Winner, &duel.WinnerAvatarhash, &duel.WinnerPersonaname,
			&duel.Loser, &duel.LoserAvatarhash, &duel.LoserPersonaname,
			&duel.WinnerScore, &duel.LoserScore,
			&duel.Winlimit, &duel.GameTime, &duel.MapName, &duel.ArenaName,
		}
		if opts.Mode == TwoVsTwo {
			rcvr = append(rcvr,
				&duel.Winner2, &duel.Winner2Avatarhash, &duel.Winner2Personaname,
				&duel.Loser2, &duel.Loser2Avatarhash, &duel.Loser2Personaname)
		}
		rcvr = append(rcvr, &duel.DuelID)

		if err := rows.Scan(rcvr...); err != nil {
			return nil, 0, database.Err(err)
		}
		duels = append(duels, duel)
	}

	countBuilder := r.Builder().
		Select("count(*)").
		From(fromTable).LeftJoin("person w ON m.winner = w.steam_id").
		LeftJoin("person l ON m.loser = l.steam_id")

	if opts.Mode == TwoVsTwo {
		countBuilder = countBuilder.
			LeftJoin("person w2 ON m.winner2 = w2.steam_id").
			LeftJoin("person l2 ON m.loser2 = l2.steam_id")
	}

	if len(constraints) > 0 {
		countBuilder = countBuilder.Where(constraints)
	}

	count, errCount := r.GetCount(ctx, countBuilder)
	if errCount != nil {
		return nil, 0, database.Err(errCount)
	}

	return duels, count, nil
}
