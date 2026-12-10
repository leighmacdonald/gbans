package speedruns

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/gofrs/uuid/v5"
	"github.com/jackc/pgx/v5"
	"github.com/leighmacdonald/gbans/internal/database"
	"github.com/leighmacdonald/gbans/internal/domain/person"
	"github.com/leighmacdonald/gbans/internal/maps"
	"github.com/leighmacdonald/steamid/v4/steamid"
)

type SpeedrunInterval int

const (
	Daily   SpeedrunInterval = 86400
	Weekly                   = Daily * 7
	Monthly                  = Weekly * 7
	Yearly                   = Monthly * 12
	AllTime                  = -1
)

type SpeedrunCategory string

const (
	Mode24v40 SpeedrunCategory = "24_40"
)

// SpeedrunSide is the team the run was played on. A match produces at most one
// run per side.
type SpeedrunSide string

const (
	SideRed SpeedrunSide = "red"
	SideBlu SpeedrunSide = "blu"
)

type SpeedrunQuery struct {
	Map      string
	Interval SpeedrunInterval
	Count    int
}

type SpeedrunPointCaptures struct {
	SpeedrunID      int32
	MatchRoundID    int32
	MatchRoundIndex int
	RoundID         int32
	Players         []SpeedrunParticipant
	Duration        time.Duration
	PointName       string
}

type Speedrun struct {
	SpeedrunID    int32
	MatchID       uuid.UUID
	ServerID      int32
	Side          SpeedrunSide
	Rank          int32
	InitialRank   int32
	MapDetail     maps.Map
	PointCaptures []SpeedrunPointCaptures
	Players       []SpeedrunParticipant
	Duration      time.Duration
	PlayerCount   int32
	BotCount      int32
	CreatedOn     time.Time
	Category      SpeedrunCategory
	TotalPlayers  int32
}

type SpeedrunParticipant struct {
	RoundID     int32
	SteamID     steamid.SteamID
	Duration    time.Duration
	AvatarHash  string
	PersonaName string
	// Points is the player's scoreboard points across the match the run was
	// recorded from. Zero when the demo had no stats for that player.
	Points int32
}

// MaxMapSpeedruns bounds how many runs a single map leaderboard returns.
const MaxMapSpeedruns = 100

// SpeedrunGroup are the top runs for a single map + mode combination.
type SpeedrunGroup struct {
	MapDetail maps.Map
	Category  SpeedrunCategory
	Speedruns []Speedrun
	// TotalRuns is the number of runs recorded for the map + mode, including
	// those outside of the returned top runs.
	TotalRuns int32
}

// SpeedrunPlacement is a top three finish for a player on a single map and
// category, using their own fastest run rather than every qualifying run.
type SpeedrunPlacement struct {
	SpeedrunID  int32
	Rank        int32
	MapDetail   maps.Map
	Duration    time.Duration
	PlayerCount int32
	CreatedOn   time.Time
	Category    SpeedrunCategory
}

type SpeedrunMapOverview struct {
	SpeedrunID   int32
	MatchID      uuid.UUID
	ServerID     int32
	Side         SpeedrunSide
	Rank         int32
	InitialRank  int32
	MapDetail    maps.Map
	Duration     time.Duration
	PlayerCount  int32
	BotCount     int32
	CreatedOn    time.Time
	Category     SpeedrunCategory
	TotalPlayers int32
}

func NewSpeedrunRepository(database database.Database, person person.Provider) SpeedrunRepository {
	return SpeedrunRepository{Database: database, person: person}
}

type SpeedrunRepository struct {
	database.Database

	person person.Provider
}

var errInvalidMapID = errors.New("map_id is required")

// SpeedrunSettings is the per-server recording configuration.
type SpeedrunSettings struct {
	Enabled  bool
	Category string
}

// Settings loads a server's speedrun recording configuration.
func (r *SpeedrunRepository) Settings(ctx context.Context, serverID int32) (SpeedrunSettings, error) {
	var settings SpeedrunSettings
	errScan := r.QueryRow(ctx, `
		SELECT speedruns_enabled, speedrun_category
		FROM server
		WHERE server_id = $1 AND deleted = false`, serverID).Scan(&settings.Enabled, &settings.Category)
	if errScan != nil {
		return SpeedrunSettings{}, database.Err(errScan)
	}

	settings.Category = strings.TrimSpace(settings.Category)

	return settings, nil
}

func (r *SpeedrunRepository) Save(ctx context.Context, details *Speedrun) error {
	return r.WrapTx(ctx, func(transaction pgx.Tx) error {
		if details.MapDetail.MapID == 0 {
			return errInvalidMapID
		}

		if errPlayers := r.insertPlayers(ctx, details.Players); errPlayers != nil {
			return database.Err(errPlayers)
		}

		for _, point := range details.PointCaptures {
			if errPlayers := r.insertPlayers(ctx, point.Players); errPlayers != nil {
				return database.Err(errPlayers)
			}
		}

		query, args, errQuery := r.Builder().
			Insert("speedrun").
			SetMap(map[string]any{
				"match_id":     details.MatchID,
				"server_id":    details.ServerID,
				"map_id":       details.MapDetail.MapID,
				"category":     details.Category,
				"side":         details.Side,
				"duration":     details.Duration,
				"initial_rank": details.InitialRank,
				"player_count": details.PlayerCount,
				"bot_count":    details.BotCount,
				"created_on":   details.CreatedOn,
			}).
			Suffix(" RETURNING speedrun_id").
			ToSql()
		if errQuery != nil {
			return database.Err(errQuery)
		}

		if errScan := transaction.QueryRow(ctx, query, args...).Scan(&details.SpeedrunID); errScan != nil {
			return database.Err(errScan)
		}

		matchRoundIDs, errRounds := r.matchRoundIDs(ctx, transaction, details.MatchID)
		if errRounds != nil {
			return errRounds
		}

		if errCaptures := r.insertCaptures(ctx, transaction, details.SpeedrunID, matchRoundIDs, details.PointCaptures); errCaptures != nil {
			return errCaptures
		}

		if errPlayers := r.insertRunners(ctx, transaction, details.SpeedrunID, details.Players); errPlayers != nil {
			return errPlayers
		}

		rank, errRank := r.updateSpeedrunRank(ctx, transaction, details.SpeedrunID)
		if errRank != nil {
			return errRank
		}

		details.Rank = rank

		return nil
	})
}

func (r *SpeedrunRepository) matchRoundIDs(ctx context.Context, transaction pgx.Tx, matchID uuid.UUID) ([]int32, error) {
	rows, errRows := transaction.Query(ctx, `SELECT round_id FROM match_round WHERE match_id = $1 ORDER BY round_id`, matchID)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	var ids []int32
	for rows.Next() {
		var id int32
		if errScan := rows.Scan(&id); errScan != nil {
			return nil, database.Err(errScan)
		}
		ids = append(ids, id)
	}

	if rows.Err() != nil {
		return nil, database.Err(rows.Err())
	}

	return ids, nil
}

func (r *SpeedrunRepository) updateSpeedrunRank(ctx context.Context, transaction pgx.Tx, speedrunID int32) (int32, error) {
	const query = `
		SELECT rank
		FROM (
			 SELECT speedrun_id, rank() OVER (PARTITION BY s.map_id, s.category ORDER BY duration ) as rank
			 FROM speedrun s
			 LEFT JOIN map m on s.map_id = m.map_id
		 ) s
		WHERE speedrun_id = $1;`

	var rank int32
	if err := transaction.QueryRow(ctx, query, speedrunID).Scan(&rank); err != nil {
		return 0, database.Err(err)
	}

	const queryUpdate = `UPDATE speedrun SET initial_rank = $1 WHERE speedrun_id = $2`
	if _, err := transaction.Exec(ctx, queryUpdate, rank, speedrunID); err != nil {
		return 0, database.Err(err)
	}

	return rank, nil
}

func (r *SpeedrunRepository) insertPlayers(ctx context.Context, players []SpeedrunParticipant) error {
	for _, player := range players {
		if errPlayer := r.person.EnsurePerson(ctx, player.SteamID); errPlayer != nil {
			return errPlayer
		}
	}

	return nil
}

func (r *SpeedrunRepository) insertRunners(ctx context.Context, transaction pgx.Tx, speedrunID int32, players []SpeedrunParticipant) error {
	// TODO use pgx.Batch
	for _, runner := range players {
		query, args, errQuery := r.Builder().
			Insert("speedrun_runners").
			SetMap(map[string]any{
				"speedrun_id": speedrunID,
				"steam_id":    runner.SteamID.Int64(),
				"duration":    runner.Duration,
			}).
			ToSql()
		if errQuery != nil {
			return database.Err(errQuery)
		}

		if _, errExec := transaction.Exec(ctx, query, args...); errExec != nil {
			return database.Err(errExec)
		}
	}

	return nil
}

func (r *SpeedrunRepository) insertCaptures(ctx context.Context, transaction pgx.Tx, speedrunID int32,
	matchRoundIDs []int32, captures []SpeedrunPointCaptures,
) error {
	for roundNum := range captures {
		capture := &captures[roundNum]
		capture.SpeedrunID = speedrunID
		capture.RoundID = int32(roundNum) + 1

		values := map[string]any{
			"speedrun_id": speedrunID,
			"round_id":    capture.RoundID,
			"duration":    capture.Duration,
			"point_name":  capture.PointName,
		}
		if capture.MatchRoundIndex >= 0 && capture.MatchRoundIndex < len(matchRoundIDs) {
			capture.MatchRoundID = matchRoundIDs[capture.MatchRoundIndex]
			values["match_round_id"] = capture.MatchRoundID
		}

		query, args, errQuery := r.Builder().Insert("speedrun_capture").SetMap(values).ToSql()
		if errQuery != nil {
			return database.Err(errQuery)
		}

		if _, errExec := transaction.Exec(ctx, query, args...); errExec != nil {
			return database.Err(errExec)
		}

		if errPlayers := r.insertCapturePlayers(ctx, transaction, speedrunID, capture.RoundID, capture.Players); errPlayers != nil {
			return errPlayers
		}
	}

	return nil
}

func (r *SpeedrunRepository) insertCapturePlayers(ctx context.Context, transaction pgx.Tx, speedrunID int32,
	roundID int32, players []SpeedrunParticipant,
) error {
	for _, runner := range players {
		query, args, errQuery := r.Builder().
			Insert("speedrun_capture_runners").
			SetMap(map[string]any{
				"speedrun_id": speedrunID,
				"round_id":    roundID,
				"steam_id":    runner.SteamID.Int64(),
				"duration":    runner.Duration,
			}).
			ToSql()
		if errQuery != nil {
			return database.Err(errQuery)
		}

		if _, errExec := transaction.Exec(ctx, query, args...); errExec != nil {
			return database.Err(errExec)
		}
	}

	return nil
}

func (r *SpeedrunRepository) Query(_ context.Context, _ SpeedrunQuery) ([]Speedrun, error) {
	return []Speedrun{}, nil
}

func (r *SpeedrunRepository) TopNOverall(ctx context.Context, count int32) ([]SpeedrunGroup, error) {
	//nolint:unqueryvet
	const query = `
		SELECT
			s.speedrun_id, s.match_id, s.server_id, s.side, s.category, s.duration, s.player_count, s.bot_count,
			s.created_on, s.initial_rank, s.rank, s.total_runs,
			m.map_id, m.map_name, m.updated_on, m.created_on
		FROM (
			SELECT s.speedrun_id, s.match_id, s.server_id, s.map_id, s.side, s.category, s.duration, s.player_count,
				s.bot_count, s.created_on, s.initial_rank,
				rank() OVER (PARTITION BY s.map_id, s.category ORDER BY s.duration) AS rank,
				count(*) OVER (PARTITION BY s.map_id, s.category) AS total_runs
			FROM speedrun s
		) s
		LEFT JOIN map m ON m.map_id = s.map_id
		WHERE s.rank <= $1
		ORDER BY m.map_name, s.category, s.rank`
	rows, errRows := r.Database.Query(ctx, query, count)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	// de-duplicated consecutive grouping by (map, category)
	groups := []SpeedrunGroup{}
	for rows.Next() {
		var run Speedrun
		var totalRuns int32
		if err := rows.Scan(
			&run.SpeedrunID, &run.MatchID, &run.ServerID, &run.Side, &run.Category, &run.Duration, &run.PlayerCount,
			&run.BotCount, &run.CreatedOn, &run.InitialRank, &run.Rank, &totalRuns,
			&run.MapDetail.MapID, &run.MapDetail.MapName, &run.MapDetail.UpdatedOn, &run.MapDetail.CreatedOn,
		); err != nil {
			return nil, database.Err(err)
		}

		groupIdx := len(groups) - 1
		if groupIdx < 0 || groups[groupIdx].MapDetail.MapID != run.MapDetail.MapID || groups[groupIdx].Category != run.Category {
			groups = append(groups, SpeedrunGroup{
				MapDetail: run.MapDetail,
				Category:  run.Category,
				TotalRuns: totalRuns,
			})
			groupIdx = len(groups) - 1
		}

		groups[groupIdx].Speedruns = append(groups[groupIdx].Speedruns, run)
	}

	if rows.Err() != nil {
		return nil, database.Err(rows.Err())
	}

	for groupIdx := range groups {
		for runIdx := range groups[groupIdx].Speedruns {
			run := &groups[groupIdx].Speedruns[runIdx]

			runners, errRunners := r.getRunners(ctx, run.SpeedrunID)
			if errRunners != nil {
				return nil, errRunners
			}
			run.Players = runners

			captures, errCaptures := r.getCaptures(ctx, run.SpeedrunID)
			if errCaptures != nil {
				return nil, errCaptures
			}
			run.PointCaptures = captures
		}
	}

	return groups, nil
}

func (r *SpeedrunRepository) ByID(ctx context.Context, speedrunID int32) (Speedrun, error) {
	//nolint:unqueryvet
	const query = `
		SELECT
			s.speedrun_id, s.match_id, s.server_id, s.side, s.category, s.duration, s.player_count, s.bot_count,
			s.created_on, s.initial_rank, s.rank,
			m.map_id, m.map_name, m.updated_on, m.created_on
		FROM (
			SELECT s.speedrun_id, s.match_id, s.server_id, s.map_id, s.side, s.category, s.duration, s.player_count,
				s.bot_count, s.created_on, s.initial_rank,
				rank() OVER (PARTITION BY s.map_id, s.category ORDER BY s.duration) AS rank
			FROM speedrun s
		) s
		LEFT JOIN map m ON m.map_id = s.map_id
		WHERE s.speedrun_id = $1`

	var run Speedrun
	if err := r.
		QueryRow(ctx, query, speedrunID).
		Scan(&run.SpeedrunID, &run.MatchID, &run.ServerID, &run.Side, &run.Category, &run.Duration, &run.PlayerCount,
			&run.BotCount, &run.CreatedOn, &run.InitialRank, &run.Rank,
			&run.MapDetail.MapID, &run.MapDetail.MapName, &run.MapDetail.UpdatedOn, &run.MapDetail.CreatedOn); err != nil {
		return Speedrun{}, database.Err(err)
	}

	runners, errRunners := r.getRunners(ctx, speedrunID)
	if errRunners != nil {
		return run, errRunners
	}

	captures, errCaptures := r.getCaptures(ctx, speedrunID)
	if errCaptures != nil {
		return run, errCaptures
	}

	run.Players = runners
	run.PointCaptures = captures

	return run, nil
}

func (r *SpeedrunRepository) Recent(ctx context.Context, limit int32) ([]SpeedrunMapOverview, error) {
	//nolint:unqueryvet
	const query = `
		SELECT
			s.speedrun_id, s.match_id, s.server_id, s.side, s.category, s.duration, s.player_count, s.bot_count,
			s.created_on, s.initial_rank, s.rank, r.count, m.map_name
		FROM (
			SELECT s.speedrun_id, s.match_id, s.server_id, s.map_id, s.side, s.category, s.duration, s.player_count,
				s.bot_count, s.created_on, s.initial_rank,
				rank() OVER (PARTITION BY s.map_id, s.category ORDER BY s.duration) AS rank
			FROM speedrun s
		) s
		LEFT JOIN (
			SELECT speedrun_id, COUNT(r.steam_id) AS count
			FROM speedrun_runners r
			GROUP BY speedrun_id
		) r ON s.speedrun_id = r.speedrun_id
		LEFT JOIN map m ON m.map_id = s.map_id
		ORDER BY s.created_on DESC
		LIMIT $1`
	rows, errRows := r.Database.Query(ctx, query, limit)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	var smo []SpeedrunMapOverview
	for rows.Next() {
		var run SpeedrunMapOverview
		if err := rows.Scan(&run.SpeedrunID, &run.MatchID, &run.ServerID, &run.Side, &run.Category,
			&run.Duration, &run.PlayerCount, &run.BotCount, &run.CreatedOn, &run.InitialRank,
			&run.Rank, &run.TotalPlayers, &run.MapDetail.MapName); err != nil {
			return []SpeedrunMapOverview{}, database.Err(err)
		}
		smo = append(smo, run)
	}

	return smo, nil
}

func (r *SpeedrunRepository) ByMap(ctx context.Context, mapName string) ([]Speedrun, error) {
	//nolint:unqueryvet
	const query = `
		SELECT
			s.speedrun_id, s.match_id, s.server_id, s.side, s.category, s.duration, s.player_count, s.bot_count,
			s.created_on, s.initial_rank, s.rank, m.map_name
		FROM (
			SELECT s.speedrun_id, s.match_id, s.server_id, s.map_id, s.side, s.category, s.duration, s.player_count,
				s.bot_count, s.created_on, s.initial_rank,
				rank() OVER (PARTITION BY s.map_id, s.category ORDER BY s.duration) AS rank
			FROM speedrun s
		) s
		LEFT JOIN map m ON m.map_id = s.map_id
		WHERE m.map_name = lower($1) AND s.rank <= $2
		ORDER BY s.category, s.rank`
	rows, errRows := r.Database.Query(ctx, query, mapName, MaxMapSpeedruns)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	var runs []Speedrun
	for rows.Next() {
		var run Speedrun
		if err := rows.Scan(&run.SpeedrunID, &run.MatchID, &run.ServerID, &run.Side, &run.Category,
			&run.Duration, &run.PlayerCount, &run.BotCount, &run.CreatedOn, &run.InitialRank,
			&run.Rank, &run.MapDetail.MapName); err != nil {
			return nil, database.Err(err)
		}
		runs = append(runs, run)
	}

	if rows.Err() != nil {
		return nil, database.Err(rows.Err())
	}

	for idx := range runs {
		runners, errRunners := r.getRunners(ctx, runs[idx].SpeedrunID)
		if errRunners != nil {
			return nil, errRunners
		}
		runs[idx].Players = runners

		captures, errCaptures := r.getCaptures(ctx, runs[idx].SpeedrunID)
		if errCaptures != nil {
			return nil, errCaptures
		}
		runs[idx].PointCaptures = captures
	}

	return runs, nil
}

func (r *SpeedrunRepository) getCapturedPoints(ctx context.Context, speedrunID int32) ([]SpeedrunPointCaptures, error) {
	const q = `
		SELECT c.speedrun_id, c.round_id, c.duration, c.point_name
		FROM speedrun_capture c
		WHERE c.speedrun_id = $1
		ORDER BY c.round_id`
	rows, errRows := r.Database.Query(ctx, q, speedrunID)
	if errRows != nil {
		return nil, database.Err(errRows)
	}

	defer rows.Close()

	var captures []SpeedrunPointCaptures
	for rows.Next() {
		var c SpeedrunPointCaptures
		if err := rows.Scan(&c.SpeedrunID, &c.RoundID, &c.Duration, &c.PointName); err != nil {
			return nil, database.Err(err)
		}

		captures = append(captures, c)
	}

	return captures, nil
}

func (r *SpeedrunRepository) getCaptures(ctx context.Context, speedrunID int32) ([]SpeedrunPointCaptures, error) {
	points, errPoints := r.getCapturedPoints(ctx, speedrunID)
	if errPoints != nil {
		return nil, errPoints
	}

	const query = `
		SELECT r.round_id, r.steam_id, r.duration, p.avatarhash, p.personaname,
			COALESCE((SELECT SUM(mrp.points + mrp.bonus_points)
				FROM match_round_player mrp
				INNER JOIN match_round mr ON mr.round_id = mrp.round_id
				WHERE mr.match_id = s.match_id AND mrp.steam_id = r.steam_id), 0)
		FROM speedrun_capture_runners r
		INNER JOIN speedrun s ON s.speedrun_id = r.speedrun_id
		LEFT JOIN person p USING (steam_id)
		WHERE r.speedrun_id = $1
		ORDER BY r.round_id`
	rows, errRows := r.Database.Query(ctx, query, speedrunID)
	if errRows != nil {
		return nil, database.Err(errRows)
	}

	defer rows.Close()

	var participants []SpeedrunParticipant

	for rows.Next() {
		var (
			participant SpeedrunParticipant
			sid         int64
		)
		if err := rows.Scan(&participant.RoundID, &sid, &participant.Duration, &participant.AvatarHash,
			&participant.PersonaName, &participant.Points); err != nil {
			return nil, database.Err(err)
		}

		participant.SteamID = steamid.New(sid)

		participants = append(participants, participant)
	}

	for _, participant := range participants {
		for i := range points {
			if points[i].RoundID == participant.RoundID {
				points[i].Players = append(points[i].Players, participant)
			}
		}
	}

	return points, nil
}

func (r *SpeedrunRepository) getRunners(ctx context.Context, speedrunID int32) ([]SpeedrunParticipant, error) {
	const query = `
		SELECT r.steam_id, r.duration, p.avatarhash, p.personaname,
			COALESCE((SELECT SUM(mrp.points + mrp.bonus_points)
				FROM match_round_player mrp
				INNER JOIN match_round mr ON mr.round_id = mrp.round_id
				WHERE mr.match_id = s.match_id AND mrp.steam_id = r.steam_id), 0)
		FROM speedrun_runners r
		INNER JOIN speedrun s ON s.speedrun_id = r.speedrun_id
		LEFT OUTER JOIN person p USING(steam_id)
		WHERE r.speedrun_id = $1`
	rows, errRows := r.Database.Query(ctx, query, speedrunID)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	var participants []SpeedrunParticipant

	for rows.Next() {
		var (
			participant SpeedrunParticipant
			sid         int64
		)

		if err := rows.Scan(&sid, &participant.Duration, &participant.AvatarHash, &participant.PersonaName, &participant.Points); err != nil {
			return nil, database.Err(err)
		}
		participant.SteamID = steamid.New(sid)

		participants = append(participants, participant)
	}

	return participants, nil
}

// PlayerPlacements loads the player's top three finishes. Ranks are computed
// from every run on the map and category, but only the player's own best run is
// considered so a player holding the top three times is one placement.
func (r *SpeedrunRepository) PlayerPlacements(ctx context.Context, steamID steamid.SteamID, limit int) ([]SpeedrunPlacement, error) {
	//nolint:unqueryvet
	const query = `
		WITH ranked AS (
			SELECT s.speedrun_id, s.map_id, s.category, s.duration, s.player_count, s.created_on,
				rank() OVER (PARTITION BY s.map_id, s.category ORDER BY s.duration) AS rank
			FROM speedrun s
		), best AS (
			SELECT ranked.*,
				row_number() OVER (PARTITION BY ranked.map_id, ranked.category ORDER BY ranked.duration) AS personal
			FROM ranked
			INNER JOIN speedrun_runners rr ON rr.speedrun_id = ranked.speedrun_id AND rr.steam_id = $1
		)
		SELECT best.speedrun_id, best.rank, best.category, best.duration, best.player_count, best.created_on,
			m.map_id, m.map_name, m.created_on, m.updated_on
		FROM best
		LEFT JOIN map m ON m.map_id = best.map_id
		WHERE best.personal = 1 AND best.rank <= 3
		ORDER BY best.rank, best.created_on DESC
		LIMIT $2`

	rows, errRows := r.Database.Query(ctx, query, steamID.Int64(), limit)
	if errRows != nil {
		return nil, database.Err(errRows)
	}
	defer rows.Close()

	placements := make([]SpeedrunPlacement, 0)

	for rows.Next() {
		var placement SpeedrunPlacement
		if errScan := rows.Scan(&placement.SpeedrunID, &placement.Rank, &placement.Category, &placement.Duration,
			&placement.PlayerCount, &placement.CreatedOn, &placement.MapDetail.MapID, &placement.MapDetail.MapName,
			&placement.MapDetail.CreatedOn, &placement.MapDetail.UpdatedOn); errScan != nil {
			return nil, database.Err(errScan)
		}

		placements = append(placements, placement)
	}

	if errRows := rows.Err(); errRows != nil {
		return nil, database.Err(errRows)
	}

	return placements, nil
}
