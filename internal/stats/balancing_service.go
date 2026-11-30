package stats

import (
	"context"
	"errors"
	"math"

	"github.com/leighmacdonald/steamid/v4/steamid"
)

const (
	// MaxBalancePlayers caps the size of a scramble request so a malformed
	// caller cannot make the exact solver enumerate an unbounded pool.
	MaxBalancePlayers = 64
	// DefaultMaxExact is the exact-solver cap used when a caller sends zero.
	DefaultMaxExact = 32
)

// ErrTooManyBalancePlayers is returned when a scramble request exceeds the
// supported pool size.
var ErrTooManyBalancePlayers = errors.New("too many players to balance")

// BalanceResult is the team assignment produced for a scramble request.
type BalanceResult struct {
	Red       []steamid.SteamID
	Blu       []steamid.SteamID
	Waiting   []steamid.SteamID
	RedMu     []float64
	BluMu     []float64
	WaitingMu []float64
	Imbalance float64
	Algorithm string
	Balancer  string
}

// BalanceTeams assigns every submitted player to a team using the configured
// balancer and the internal skill rating (mu) from the default stats bucket.
// Players without a rating use the configured calculator's starting skill.
// Any player the balancer leaves waiting is reassigned to the smaller team so
// nobody in the submitted list is left out.
func (s Stats) BalanceTeams(ctx context.Context, ids []steamid.SteamID, maxExact int) (BalanceResult, error) {
	result := BalanceResult{
		Algorithm: s.calculator.Name(),
		Balancer:  s.balancer.Name(),
		Red:       make([]steamid.SteamID, 0, len(ids)/2),
		Blu:       make([]steamid.SteamID, 0, len(ids)/2),
		RedMu:     make([]float64, 0, len(ids)/2),
		BluMu:     make([]float64, 0, len(ids)/2),
		WaitingMu: make([]float64, 0),
	}

	players := uniqueValidSteamIDs(ids)
	if len(players) == 0 {
		return result, nil
	}

	if len(players) > MaxBalancePlayers {
		return result, ErrTooManyBalancePlayers
	}

	skillsByID, errSkills := s.playerSkills(ctx, players)
	if errSkills != nil {
		return result, errSkills
	}

	skills := make([]Skill, len(players))
	for idx, id := range players {
		skills[idx] = skillsByID[id]
	}

	if maxExact <= 0 {
		maxExact = DefaultMaxExact
	}

	split, errSplit := s.balancer.BestSplit(skills, maxExact)
	if errSplit != nil {
		return result, errSplit
	}

	for _, idx := range split.Red {
		if idx >= 0 && idx < len(players) {
			result.Red = append(result.Red, players[idx])
			result.RedMu = append(result.RedMu, skills[idx].Mu)
		}
	}

	for _, idx := range split.Blu {
		if idx >= 0 && idx < len(players) {
			result.Blu = append(result.Blu, players[idx])
			result.BluMu = append(result.BluMu, skills[idx].Mu)
		}
	}

	for _, idx := range split.Waiting {
		if idx < 0 || idx >= len(players) {
			continue
		}

		if len(result.Red) <= len(result.Blu) {
			result.Red = append(result.Red, players[idx])
			result.RedMu = append(result.RedMu, skills[idx].Mu)
		} else {
			result.Blu = append(result.Blu, players[idx])
			result.BluMu = append(result.BluMu, skills[idx].Mu)
		}
	}

	result.Imbalance = split.Imbalance

	return result, nil
}

// TeamRatingGap is the absolute difference between the average mu of the two
// submitted teams. Using averages rather than sums keeps the value comparable
// across different team sizes. Players without a rating use the calculator's
// starting skill, and a missing team yields a gap of zero.
func (s Stats) TeamRatingGap(ctx context.Context, red, blu []steamid.SteamID) (float64, error) {
	redIDs := uniqueValidSteamIDs(red)
	bluIDs := uniqueValidSteamIDs(blu)
	if len(redIDs) == 0 || len(bluIDs) == 0 {
		return 0, nil
	}

	all := make([]steamid.SteamID, 0, len(redIDs)+len(bluIDs))
	all = append(all, redIDs...)
	all = append(all, bluIDs...)

	skills, errSkills := s.playerSkills(ctx, all)
	if errSkills != nil {
		return 0, errSkills
	}

	average := func(ids []steamid.SteamID) float64 {
		var total float64
		for _, id := range ids {
			total += skills[id].Mu
		}

		return total / float64(len(ids))
	}

	return math.Abs(average(redIDs) - average(bluIDs)), nil
}

// playerSkills loads the current default-bucket skills for the supplied
// players, falling back to the calculator's starting skill for unrated ones.
func (s Stats) playerSkills(ctx context.Context, ids []steamid.SteamID) (map[steamid.SteamID]Skill, error) {
	bucketID, errBucket := s.repo.DefaultBucketID(ctx)
	if errBucket != nil {
		return nil, errBucket
	}

	ratings, errRatings := s.repo.RatingsForSteamIDs(ctx, bucketID, ids)
	if errRatings != nil {
		return nil, errRatings
	}

	initial := s.calculator.NewPlayerSkill()
	result := make(map[steamid.SteamID]Skill, len(ids))
	for _, id := range ids {
		if rating, exists := ratings[id]; exists {
			result[id] = Skill{Mu: rating.Mu, Sigma: rating.Sigma}
		} else {
			result[id] = initial
		}
	}

	return result, nil
}

func uniqueValidSteamIDs(ids []steamid.SteamID) []steamid.SteamID {
	seen := make(map[steamid.SteamID]bool, len(ids))
	result := make([]steamid.SteamID, 0, len(ids))
	for _, steamID := range ids {
		if !steamID.Valid() || seen[steamID] {
			continue
		}

		seen[steamID] = true
		result = append(result, steamID)
	}

	return result
}
