package speedruns

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"github.com/leighmacdonald/gbans/internal/database"
	"github.com/leighmacdonald/gbans/internal/maps"
	mapsv1 "github.com/leighmacdonald/gbans/internal/maps/v1"
	rolesv1 "github.com/leighmacdonald/gbans/internal/roles/v1"
	"github.com/leighmacdonald/gbans/internal/rpc"
	v1 "github.com/leighmacdonald/gbans/internal/speedruns/v1"
	"github.com/leighmacdonald/gbans/internal/speedruns/v1/speedrunsv1connect"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"google.golang.org/protobuf/types/known/durationpb"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type Service struct {
	// speedrunsv1connect.UnimplementedSpeedrunsServiceHandler

	speedruns Speedruns
}

func NewService(speedruns Speedruns, roleAuth *rpc.RoleAuth, authMiddleware *rpc.Middleware, option ...connect.HandlerOption) rpc.Service {
	pattern, handler := speedrunsv1connect.NewSpeedrunsServiceHandler(&Service{speedruns: speedruns}, option...)

	authMiddleware.UserRoute(speedrunsv1connect.SpeedrunsServiceMapSpeedrunsProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_SPEEDRUN_READ))
	authMiddleware.UserRoute(speedrunsv1connect.SpeedrunsServiceOverallTopNProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_SPEEDRUN_READ))
	authMiddleware.UserRoute(speedrunsv1connect.SpeedrunsServiceOverallRecentProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_SPEEDRUN_READ))
	authMiddleware.UserRoute(speedrunsv1connect.SpeedrunsServiceSpeedrunCreateProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_SPEEDRUN_WRITE))
	authMiddleware.UserRoute(speedrunsv1connect.SpeedrunsServiceQueryProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_SPEEDRUN_READ))
	authMiddleware.UserRoute(speedrunsv1connect.SpeedrunsServicePlayerPlacementsProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_SPEEDRUN_READ))

	return rpc.Service{Pattern: pattern, Handler: handler}
}

func (s Service) MapSpeedruns(ctx context.Context, req *v1.MapSpeedrunsRequest) (*v1.MapSpeedrunsResponse, error) {
	runs, errRuns := s.speedruns.ByMap(ctx, req.GetMapName())
	if errRuns != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := v1.MapSpeedrunsResponse{Speedruns: make([]*v1.Speedrun, len(runs))}
	for idx, run := range runs {
		resp.Speedruns[idx] = toSpeedrun(run)
	}

	return &resp, nil
}

func (s Service) OverallTopN(ctx context.Context, req *v1.OverallTopNRequest) (*v1.OverallTopNResponse, error) {
	top, errTop := s.speedruns.TopNOverall(ctx, req.GetCount())
	if errTop != nil {
		if errors.Is(errTop, ErrValueOutOfRange) {
			return nil, connect.NewError(connect.CodeInvalidArgument, rpc.ErrBadRequest)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := v1.OverallTopNResponse{Groups: make([]*v1.SpeedrunGroup, len(top))}
	for idx, group := range top {
		resp.Groups[idx] = &v1.SpeedrunGroup{
			Map:       toMap(group.MapDetail),
			Category:  new(string(group.Category)),
			TotalRuns: new(group.TotalRuns),
			Speedruns: make([]*v1.Speedrun, len(group.Speedruns)),
		}
		for runIdx, run := range group.Speedruns {
			resp.Groups[idx].Speedruns[runIdx] = toSpeedrun(run)
		}
	}

	return &resp, nil
}

func (s Service) OverallRecent(ctx context.Context, req *v1.OverallRecentRequest) (*v1.OverallRecentResponse, error) {
	top, errTop := s.speedruns.Recent(ctx, req.GetCount())
	if errTop != nil {
		if errors.Is(errTop, ErrValueOutOfRange) {
			return nil, connect.NewError(connect.CodeInvalidArgument, rpc.ErrBadRequest)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := v1.OverallRecentResponse{Speedruns: make([]*v1.SpeedrunMapOverview, len(top))}
	for idx, run := range top {
		resp.Speedruns[idx] = &v1.SpeedrunMapOverview{Speedruns: []*v1.SpeedrunOverview{toSpeedrunOverview(run)}}
	}

	return &resp, nil
}

func (s Service) SpeedrunCreate(_ context.Context, _ *v1.SpeedrunCreateRequest) (*v1.SpeedrunCreateResponse, error) {
	// newSpeedrun := req.GetSpeedrun()
	// speedrun, errSpeedrun := s.speedruns.Save(ctx, toSpeedrun())
	// if errSpeedrun != nil {
	// 	return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	// }

	return &v1.SpeedrunCreateResponse{Speedrun: nil}, nil
}

func (s Service) PlayerPlacements(ctx context.Context, req *v1.PlayerPlacementsRequest) (*v1.PlayerPlacementsResponse, error) {
	placements, errPlacements := s.speedruns.PlayerPlacements(ctx, steamid.New(req.GetSteamId()),
		int(req.GetLimit()))
	if errPlacements != nil {
		if errors.Is(errPlacements, ErrValueOutOfRange) {
			return nil, connect.NewError(connect.CodeInvalidArgument, rpc.ErrBadRequest)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := v1.PlayerPlacementsResponse{Placements: make([]*v1.SpeedrunPlacement, len(placements))}
	for idx, placement := range placements {
		resp.Placements[idx] = &v1.SpeedrunPlacement{
			SpeedrunId:  &placement.SpeedrunID,
			Rank:        &placement.Rank,
			Map:         toMap(placement.MapDetail),
			Category:    new(string(placement.Category)),
			Duration:    durationpb.New(placement.Duration),
			CreatedOn:   timestamppb.New(placement.CreatedOn),
			PlayerCount: &placement.PlayerCount,
		}
	}

	return &resp, nil
}

func (s Service) Query(ctx context.Context, req *v1.QueryRequest) (*v1.QueryResponse, error) {
	speedrun, errSpeedrun := s.speedruns.ByID(ctx, req.GetSpeedrunId())
	if errSpeedrun != nil {
		if errors.Is(errSpeedrun, database.ErrNoResult) {
			return nil, connect.NewError(connect.CodeNotFound, rpc.ErrNotFound)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.QueryResponse{Speedrun: toSpeedrun(speedrun)}, nil
}

func toSpeedrunOverview(speedrun SpeedrunMapOverview) *v1.SpeedrunOverview {
	return &v1.SpeedrunOverview{
		SpeedrunId:   &speedrun.SpeedrunID,
		ServerId:     &speedrun.ServerID,
		Rank:         &speedrun.Rank,
		InitialRank:  &speedrun.InitialRank,
		Map:          toMap(speedrun.MapDetail),
		Duration:     durationpb.New(speedrun.Duration),
		PlayerCount:  &speedrun.PlayerCount,
		BotCount:     &speedrun.BotCount,
		CreatedOn:    timestamppb.New(speedrun.CreatedOn),
		Category:     new(string(speedrun.Category)),
		TotalPlayers: &speedrun.TotalPlayers,
		MatchId:      new(speedrun.MatchID.String()),
		Side:         new(string(speedrun.Side)),
	}
}

func toMap(mapDetail maps.Map) *mapsv1.Map {
	return &mapsv1.Map{
		MapId:     &mapDetail.MapID,
		Name:      &mapDetail.MapName,
		CreatedOn: timestamppb.New(mapDetail.CreatedOn),
		UpdatedOn: timestamppb.New(mapDetail.UpdatedOn),
	}
}

func toSpeedrun(speedrun Speedrun) *v1.Speedrun {
	resp := v1.Speedrun{
		Captures:     make([]*v1.Capture, len(speedrun.PointCaptures)),
		Participants: make([]*v1.Participant, len(speedrun.Players)),
		SpeedrunId:   &speedrun.SpeedrunID,
		ServerId:     &speedrun.ServerID,
		Rank:         &speedrun.Rank,
		InitialRank:  &speedrun.InitialRank,
		Map:          toMap(speedrun.MapDetail),
		Duration:     durationpb.New(speedrun.Duration),
		PlayerCount:  &speedrun.PlayerCount,
		BotCount:     &speedrun.BotCount,
		CreatedOn:    timestamppb.New(speedrun.CreatedOn),
		Category:     new(string(speedrun.Category)),
		TotalPlayers: &speedrun.TotalPlayers,
		MatchId:      new(speedrun.MatchID.String()),
		Side:         new(string(speedrun.Side)),
	}

	for idx, participant := range speedrun.Players {
		resp.Participants[idx] = toParticipant(participant)
	}

	for idx, capture := range speedrun.PointCaptures {
		captureResp := &v1.Capture{
			SpeedrunId: &capture.SpeedrunID,
			RoundId:    &capture.RoundID,
			Duration:   durationpb.New(capture.Duration),
			PointName:  &capture.PointName,
			Players:    make([]*v1.Participant, len(capture.Players)),
		}
		for playerIdx, participant := range capture.Players {
			captureResp.Players[playerIdx] = toParticipant(participant)
		}

		resp.Captures[idx] = captureResp
	}

	return &resp
}

func toParticipant(participant SpeedrunParticipant) *v1.Participant {
	return &v1.Participant{
		RoundId:     &participant.RoundID,
		SteamId:     new(participant.SteamID.Int64()),
		Duration:    durationpb.New(participant.Duration),
		AvatarHash:  &participant.AvatarHash,
		PersonaName: &participant.PersonaName,
		Points:      &participant.Points,
	}
}
