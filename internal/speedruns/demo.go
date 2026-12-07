package speedruns

import (
	"math"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/leighmacdonald/gbans/internal/maps"
	"github.com/leighmacdonald/gbans/pkg/demoparse"
	"github.com/leighmacdonald/steamid/v4/steamid"
)

// TF2's team numbers for objective events. The parser exposes these as plain
// integers rather than the red/blu strings used by round summaries.
const (
	objectiveTeamRed = 2
	objectiveTeamBlu = 3
)

// speedrunsFromDemo derives qualifying speedruns from a parsed demo. A round
// qualifies when exactly one side contains real players and that side wins it.
// All qualifying rounds of the same side are merged into a single run per match,
// so its duration is the total time that side played. All timing uses demo
// ticks, anchored at setup_finished (or the round start when older demos lack
// that event).
func speedrunsFromDemo(demo *demoparse.Demo, serverID int32, category string, startTime time.Time) []Speedrun { //nolint:cyclop
	eventRounds := groupEventsByRound(demo)

	accumulators := map[string]*sideRun{}
	for idx, events := range eventRounds {
		if idx >= len(demo.Rounds) || len(events) == 0 {
			continue
		}

		round := demo.Rounds[idx]
		startTick, winTick, winner, boundsOK := runBounds(demo, events, round)
		if !boundsOK || winTick <= startTick {
			continue
		}

		realSides, sidesOK := realPlayerSides(round, winner)
		if !sidesOK || len(realSides) == 0 {
			continue
		}

		var singleSide string
		for _, side := range realSides {
			if singleSide == "" {
				singleSide = side
			}
			if side != singleSide || side != winner {
				sidesOK = false

				break
			}
		}
		if !sidesOK {
			continue
		}

		runDuration := tickDuration(demo, winTick-startTick)
		runners := makeRunners(round, startTick, winTick, runDuration)
		if len(runners) == 0 {
			continue
		}

		captures := makeCaptures(demo, round, idx, events, startTick, winTick, winner, runDuration)

		accumulator, ok := accumulators[winner]
		if !ok {
			accumulator = &sideRun{side: winner, players: map[steamid.SteamID]struct{}{}}
			accumulators[winner] = accumulator
		}

		accumulator.add(runDuration, runners, captures, countBots(round), startTime.Add(tickDuration(demo, winTick)))
	}

	runs := make([]Speedrun, 0, len(accumulators))
	for _, accumulator := range accumulators {
		runs = append(runs, Speedrun{
			ServerID:      serverID,
			MapDetail:     maps.Map{MapName: demo.Map},
			Category:      SpeedrunCategory(category),
			Side:          SpeedrunSide(accumulator.side),
			Duration:      accumulator.duration,
			PlayerCount:   accumulator.maxPlayers, //nolint:gosec // Round rosters are bounded by the demo.
			BotCount:      accumulator.maxBots,
			CreatedOn:     accumulator.createdOn,
			PointCaptures: accumulator.captures,
			Players:       accumulator.runners(),
		})
	}

	sort.Slice(runs, func(i, j int) bool { return runs[i].Side < runs[j].Side })

	return runs
}

// sideRun accumulates the qualifying rounds of one side within a match.
type sideRun struct {
	side        string
	duration    time.Duration
	maxPlayers  int32
	maxBots     int32
	createdOn   time.Time
	captures    []SpeedrunPointCaptures
	players     map[steamid.SteamID]struct{}
	playerOrder []steamid.SteamID
}

func (s *sideRun) add(duration time.Duration, runners []SpeedrunParticipant, captures []SpeedrunPointCaptures, bots int32, createdOn time.Time) {
	s.duration += duration
	s.maxBots = max(s.maxBots, bots)
	if playerCount := int32(len(runners)); playerCount > s.maxPlayers { //nolint:gosec // Round rosters are bounded by the demo.
		s.maxPlayers = playerCount
	}
	if createdOn.After(s.createdOn) {
		s.createdOn = createdOn
	}

	for _, runner := range runners {
		if _, ok := s.players[runner.SteamID]; ok {
			continue
		}
		s.players[runner.SteamID] = struct{}{}
		s.playerOrder = append(s.playerOrder, runner.SteamID)
	}

	s.captures = append(s.captures, captures...)
}

func (s *sideRun) runners() []SpeedrunParticipant {
	runners := make([]SpeedrunParticipant, 0, len(s.playerOrder))
	for _, steamID := range s.playerOrder {
		runners = append(runners, SpeedrunParticipant{SteamID: steamID, Duration: s.duration})
	}

	return runners
}

// runBounds locates the setup_finished tick and the win tick for a round.
func runBounds(demo *demoparse.Demo, events []demoparse.MatchEvent, round demoparse.RoundSummary) (int, int, string, bool) { //nolint:cyclop
	setupTick := -1
	roundStartTick := -1
	firstCaptureTick := -1
	firstEventTick := -1
	winTick := -1
	winner := normalizeTeam(round.Winner)

	for _, event := range events {
		if firstEventTick < 0 || event.Tick < firstEventTick {
			firstEventTick = event.Tick
		}

		switch event.Type {
		case demoparse.MatchEventSetupFinished:
			if setupTick < 0 {
				setupTick = event.Tick
			}
		case demoparse.MatchEventRoundStarted:
			if roundStartTick < 0 {
				roundStartTick = event.Tick
			}
		case demoparse.MatchEventCapture:
			if firstCaptureTick < 0 {
				firstCaptureTick = event.Tick
			}
		case demoparse.MatchEventRoundWon:
			if winTick >= 0 || event.RoundWon == nil || event.RoundWon.IsStalemate {
				continue
			}
			if side := normalizeTeam(event.RoundWon.Winner); side == "red" || side == "blu" {
				winTick = event.Tick
				winner = side
			}
		case demoparse.MatchEventGameOver:
			if winTick < 0 && event.GameOver != nil && strings.EqualFold(event.GameOver.Reason, "win") {
				winTick = event.Tick
			}
		}
	}

	startTick := setupTick
	if startTick < 0 {
		startTick = roundStartTick
	}
	if startTick < 0 {
		startTick = firstCaptureTick
	}
	if startTick < 0 {
		startTick = firstEventTick
	}
	if startTick < 0 || winTick < 0 || winner != "red" && winner != "blu" {
		return 0, 0, "", false
	}

	// A stale setup_finished marker from the previous round must not produce a
	// negative or absurdly long run.
	if maxTick := tickDuration(demo, winTick-startTick); maxTick > 2*time.Hour {
		return 0, 0, "", false
	}

	return startTick, winTick, winner, true
}

// realPlayerSides assigns each real player in the round to a side using the
// parser's round-end winner/loser lists. Returns false when team information is
// missing entirely, since an unverified side cannot satisfy the one-sided rule.
func realPlayerSides(round demoparse.RoundSummary, winner string) (map[steamid.SteamID]string, bool) {
	if len(round.Winners) == 0 && len(round.Losers) == 0 {
		return nil, false
	}

	sides := map[steamid.SteamID]string{}
	for _, player := range round.Players {
		if !isRealPlayer(player) {
			continue
		}

		sid := steamid.New(player.SteamID)
		if !sid.Valid() {
			continue
		}

		steam3 := string(sid.Steam3())
		inWinners := containsString(round.Winners, steam3)
		inLosers := containsString(round.Losers, steam3)
		switch {
		case inWinners && inLosers:
			// Contradictory team data; the one-sided check cannot be trusted.
			return nil, false
		case inWinners:
			sides[sid] = winner
		case inLosers:
			sides[sid] = oppositeTeam(winner)
		default:
			// Players who left before the round ended appear in neither list.
			// They cannot vouch for either side, so skip them instead of
			// rejecting the whole round.
			continue
		}
	}

	return sides, true
}

func makeRunners(round demoparse.RoundSummary, startTick int, winTick int, duration time.Duration) []SpeedrunParticipant {
	players := make([]SpeedrunParticipant, 0, len(round.Players))
	for _, player := range round.Players {
		if !isRealPlayer(player) || !presentAtTick(player, startTick, winTick) {
			continue
		}

		sid := steamid.New(player.SteamID)
		if !sid.Valid() {
			continue
		}

		players = append(players, SpeedrunParticipant{SteamID: sid, Duration: duration})
	}

	return players
}

func makeCaptures(demo *demoparse.Demo, round demoparse.RoundSummary, roundIdx int, events []demoparse.MatchEvent,
	startTick int, winTick int, winner string, runDuration time.Duration,
) []SpeedrunPointCaptures {
	captures := make([]SpeedrunPointCaptures, 0)

	for _, event := range events {
		if event.Type != demoparse.MatchEventCapture || event.Capture == nil {
			continue
		}
		if event.Tick < startTick || event.Tick > winTick {
			continue
		}
		if !captureByWinner(event.Capture, winner, round) {
			continue
		}

		pointName := event.Capture.CpName
		if pointName == "" {
			pointName = "cp_" + strconv.Itoa(event.Capture.Cp)
		}

		players := make([]SpeedrunParticipant, 0, len(round.Players))
		for _, player := range round.Players {
			if !isRealPlayer(player) || !presentAtTick(player, event.Tick, event.Tick) {
				continue
			}

			sid := steamid.New(player.SteamID)
			if !sid.Valid() {
				continue
			}

			players = append(players, SpeedrunParticipant{SteamID: sid, Duration: runDuration})
		}

		captures = append(captures, SpeedrunPointCaptures{
			Duration:        tickDuration(demo, event.Tick-startTick),
			PointName:       pointName,
			Players:         players,
			MatchRoundIndex: roundIdx,
		})
	}

	return captures
}

func captureByWinner(capture *demoparse.CaptureEvent, winner string, round demoparse.RoundSummary) bool {
	team := ""
	switch capture.CapTeam {
	case objectiveTeamRed:
		team = "red"
	case objectiveTeamBlu:
		team = "blu"
	}

	if team == winner {
		return true
	}

	// Some parser versions only populate the numeric team on the surrounding
	// capture_started event. Fall back to named real-player cappers; the
	// one-sided check above guarantees they belong to the winning side.
	for _, capper := range capture.Cappers {
		sid := steamid.New(capper)
		if sid.Valid() && isRoundRealPlayer(round, sid) {
			return true
		}
	}

	return false
}

func isRoundRealPlayer(round demoparse.RoundSummary, sid steamid.SteamID) bool {
	steam3 := string(sid.Steam3())
	for _, player := range round.Players {
		playerID := steamid.New(player.SteamID)
		if isRealPlayer(player) && string(playerID.Steam3()) == steam3 {
			return true
		}
	}

	return false
}

func isRealPlayer(player demoparse.PlayerSummary) bool {
	return !player.IsFakePlayer && !player.IsHlTv && !player.IsReplay
}

func presentAtTick(player demoparse.PlayerSummary, startTick int, endTick int) bool {
	if player.TickStart > endTick {
		return false
	}
	// Zero means the parser had no boundary for the player.
	if player.TickEnd > 0 && player.TickEnd < startTick {
		return false
	}

	return true
}

func countBots(round demoparse.RoundSummary) int32 {
	var count int32
	for _, player := range round.Players {
		if player.IsFakePlayer && !player.IsHlTv && !player.IsReplay {
			count++
		}
	}

	return count
}

func normalizeTeam(team string) string {
	switch strings.ToLower(strings.TrimSpace(team)) {
	case "red":
		return "red"
	case "blue", "blu":
		return "blu"
	default:
		return ""
	}
}

func oppositeTeam(team string) string {
	if team == "red" {
		return "blu"
	}

	return "red"
}

func containsString(values []string, needle string) bool {
	return slices.Contains(values, needle)
}

// groupEventsByRound builds a per-round event list. Newer demos delimit rounds
// with round_started events; older ones are assigned using player tick ranges.
func groupEventsByRound(demo *demoparse.Demo) [][]demoparse.MatchEvent {
	groups := make([][]demoparse.MatchEvent, len(demo.Rounds))
	events := append([]demoparse.MatchEvent(nil), demo.Events...)
	sort.SliceStable(events, func(i, j int) bool { return events[i].Tick < events[j].Tick })

	hasRoundStart := false
	for _, event := range events {
		if event.Type == demoparse.MatchEventRoundStarted {
			hasRoundStart = true

			break
		}
	}

	if hasRoundStart {
		idx := -1
		for _, event := range events {
			if event.Type == demoparse.MatchEventRoundStarted {
				idx++
			}
			if idx >= 0 && idx < len(groups) {
				groups[idx] = append(groups[idx], event)
			}
		}

		return groups
	}

	if len(groups) == 1 {
		groups[0] = append(groups[0], events...)

		return groups
	}

	ranges := playerTickRanges(demo)
	for _, event := range events {
		if idx := tickRangeIndex(ranges, event.Tick); idx >= 0 {
			groups[idx] = append(groups[idx], event)
		}
	}

	return groups
}

type roundTicks struct {
	start int
	end   int
}

func playerTickRanges(demo *demoparse.Demo) []roundTicks {
	ranges := make([]roundTicks, 0, len(demo.Rounds))
	for _, round := range demo.Rounds {
		rng := roundTicks{end: demo.Ticks}
		hasEnd := false
		for _, player := range round.Players {
			if player.TickStart > 0 && (rng.start == 0 || player.TickStart < rng.start) {
				rng.start = player.TickStart
			}
			if player.TickEnd > 0 && (!hasEnd || player.TickEnd > rng.end) {
				rng.end = player.TickEnd
				hasEnd = true
			}
		}
		if !hasEnd {
			rng.end = demo.Ticks
		}
		ranges = append(ranges, rng)
	}

	return ranges
}

// tickRangeIndex returns the narrowest round interval containing tick, or -1.
func tickRangeIndex(ranges []roundTicks, tick int) int {
	idx := -1
	best := math.MaxInt
	for candidateIdx, rng := range ranges {
		if tick < rng.start || tick > rng.end {
			continue
		}
		if width := rng.end - rng.start; width < best {
			best = width
			idx = candidateIdx
		}
	}

	return idx
}

func tickDuration(demo *demoparse.Demo, ticks int) time.Duration {
	if ticks <= 0 {
		return 0
	}

	secondsPerTick := 0.0166
	if demo.Ticks > 0 && demo.Duration > 0 {
		secondsPerTick = demo.Duration / float64(demo.Ticks)
	}

	return time.Duration(math.Round(float64(ticks) * secondsPerTick * float64(time.Second)))
}
