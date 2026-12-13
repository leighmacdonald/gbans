package speedruns

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/gofrs/uuid/v5"
	"github.com/leighmacdonald/gbans/internal/asset"
	"github.com/leighmacdonald/gbans/internal/database"
	"github.com/leighmacdonald/gbans/internal/maps"
	"github.com/leighmacdonald/gbans/pkg/demoparse"
	"github.com/leighmacdonald/steamid/v4/steamid"
)

const (
	// DefaultPlacements is the number of podium finishes loaded for a profile.
	DefaultPlacements = 12
	// MaxPlacements bounds the placement count a caller may request.
	MaxPlacements = 50
)

var (
	ErrInsufficientDetails = errors.New("insufficient details")
	ErrValueOutOfRange     = errors.New("value out of range")
	ErrInvalidCategory     = errors.New("speedrun category is required")
)

func NewSpeedruns(repo SpeedrunRepository, maps maps.Maps) Speedruns {
	return Speedruns{repo: repo, maps: maps}
}

type Speedruns struct {
	repo SpeedrunRepository
	maps maps.Maps
}

func (u *Speedruns) Recent(ctx context.Context, limit int32) ([]SpeedrunMapOverview, error) {
	if limit <= 0 || limit > 100 {
		return nil, ErrValueOutOfRange
	}

	return u.repo.Recent(ctx, limit)
}

func (u *Speedruns) TopNOverall(ctx context.Context, count int32) ([]SpeedrunGroup, error) {
	if count <= 0 || count > 1000 {
		return nil, ErrValueOutOfRange
	}

	return u.repo.TopNOverall(ctx, count)
}

func (u *Speedruns) ByID(ctx context.Context, speedrunID int32) (Speedrun, error) {
	if speedrunID <= 0 {
		return Speedrun{}, ErrValueOutOfRange
	}

	return u.repo.ByID(ctx, speedrunID)
}

func (u *Speedruns) ByMap(ctx context.Context, mapName string) ([]Speedrun, error) {
	if mapName == "" {
		return []Speedrun{}, ErrValueOutOfRange
	}

	return u.repo.ByMap(ctx, mapName)
}

// PlayerPlacements returns the player's podium finishes, ordered best first.
func (u *Speedruns) PlayerPlacements(ctx context.Context, steamID steamid.SteamID, limit int) ([]SpeedrunPlacement, error) {
	if limit <= 0 || limit > MaxPlacements {
		limit = DefaultPlacements
	}

	return u.repo.PlayerPlacements(ctx, steamID, limit)
}

func (u *Speedruns) Save(ctx context.Context, details Speedrun) (Speedrun, error) {
	if len(details.PointCaptures) == 0 {
		return details, ErrInsufficientDetails
	}
	if strings.TrimSpace(string(details.Category)) == "" {
		return details, ErrInvalidCategory
	}
	if details.MatchID == uuid.Nil {
		return details, ErrInsufficientDetails
	}

	var validPlayers []SpeedrunParticipant //nolint:prealloc
	for _, player := range details.Players {
		if int64(details.Duration)/4 > int64(player.Duration) {
			continue
		}

		validPlayers = append(validPlayers, player)
	}

	details.Players = validPlayers

	mapDetail, mapErr := u.maps.Get(ctx, details.MapDetail.MapName)
	if mapErr != nil {
		return details, mapErr
	}

	details.MapDetail = mapDetail

	if err := u.repo.Save(ctx, &details); err != nil {
		return Speedrun{}, err
	}

	return details, nil
}

// RecordFromDemo derives and persists speedruns for an imported demo when the
// server opted in and configured a category. Failures here never invalidate the
// match import itself.
// demoHasRoundStart reports whether the demo contains a round boundary event,
// which is what speedrun extraction uses as its start marker. Demos recorded
// from the middle of a round lack one and can never produce a run.
func demoHasRoundStart(demo *demoparse.Demo) bool {
	for _, event := range demo.Events {
		if event.Type == demoparse.MatchEventRoundStarted || event.Type == demoparse.MatchEventSetupFinished {
			return true
		}
	}

	return false
}

func (u *Speedruns) RecordFromDemo(ctx context.Context, serverID int32, matchID uuid.UUID, demo *demoparse.Demo, startTime time.Time) error { //nolint:cyclop
	settings, errSettings := u.repo.Settings(ctx, serverID)
	if errSettings != nil {
		if errors.Is(errSettings, database.ErrNoResult) {
			return nil
		}

		return errSettings
	}

	if !settings.Enabled {
		return nil
	}
	if settings.Category == "" {
		slog.Warn("Skipping speedrun recording: no category configured for server",
			slog.Int("server_id", int(serverID)), slog.String("match_id", matchID.String()))

		return nil
	}

	runs := speedrunsFromDemo(demo, serverID, settings.Category, startTime)
	if len(runs) == 0 {
		slog.Warn("Demo produced no speedruns",
			slog.Int("server_id", int(serverID)), slog.String("match_id", matchID.String()),
			slog.String("map", demo.Map), slog.Int("rounds", len(demo.Rounds)),
			slog.Bool("has_round_start", demoHasRoundStart(demo)))

		return nil
	}

	for idx := range runs {
		runs[idx].MatchID = matchID
		if _, errSave := u.Save(ctx, runs[idx]); errSave != nil {
			if errors.Is(errSave, ErrInsufficientDetails) {
				continue
			}

			return errSave
		}
	}

	slog.Info("Recorded speedruns from demo",
		slog.String("match_id", matchID.String()), slog.Int("count", len(runs)))

	return nil
}

func (u *Speedruns) Query(_ context.Context, _ SpeedrunQuery) ([]Speedrun, error) {
	return nil, nil
}

func (u *Speedruns) RoundStart() (uuid.UUID, error) {
	id, errID := uuid.NewV4()
	if errID != nil {
		return id, errors.Join(errID, asset.ErrUUIDCreate)
	}

	return id, nil
}
