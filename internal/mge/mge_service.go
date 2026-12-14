package mge

import (
	"context"
	"errors"
	"strconv"

	"connectrpc.com/connect"
	"github.com/leighmacdonald/gbans/internal/database"
	v1 "github.com/leighmacdonald/gbans/internal/mge/v1"
	"github.com/leighmacdonald/gbans/internal/mge/v1/mgev1connect"
	"github.com/leighmacdonald/gbans/internal/opengraph"
	"github.com/leighmacdonald/gbans/internal/rpc"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type Service struct {
	// mgev1connect.UnimplementedMGEServiceHandler

	mge MGE
}

func NewService(mge MGE, openGraph *opengraph.Repository, _ *rpc.RoleAuth, authMiddleware *rpc.Middleware, options ...connect.HandlerOption) rpc.Service {
	pattern, handler := mgev1connect.NewMGEServiceHandler(Service{mge: mge}, options...)

	openGraph.Register("/mge", opengraph.Static("MGE Standings", "MGE duel rankings and standings."))
	openGraph.Register("/mge/1v1", opengraph.Static("MGE 1v1", "MGE 1v1 match history and rankings."))
	openGraph.Register("/mge/2v2", opengraph.Static("MGE 2v2", "MGE 2v2 match history and rankings."))

	authMiddleware.PublicRoute(mgev1connect.MGEServiceGetRatingsOverallProcedure)
	authMiddleware.PublicRoute(mgev1connect.MGEServiceGetHistoryProcedure)

	return rpc.Service{Pattern: pattern, Handler: handler}
}

// steamIDFilter renders the optional steam id filter. An unset id must stay
// empty: formatting the zero value yields "0", which the repository would
// treat as a real filter and match no rows.
func steamIDFilter(sid int64) string {
	if sid <= 0 {
		return ""
	}

	return strconv.FormatInt(sid, 10)
}

func (s Service) GetRatingsOverall(ctx context.Context, req *v1.GetRatingsOverallRequest) (*v1.GetRatingsOverallResponse, error) {
	history, count, errChat := s.mge.Query(ctx, QueryOpts{
		Filter:  rpc.FromRPC(req.GetFilter()),
		SteamID: steamIDFilter(req.GetSteamId()),
	})
	if errChat != nil && !errors.Is(errChat, database.ErrNoResult) {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := v1.GetRatingsOverallResponse{Stats: make([]*v1.PlayerStats, len(history)), Count: &count}
	for idx, hist := range history {
		resp.Stats[idx] = &v1.PlayerStats{
			StatsId:     &hist.StatsID,
			Rating:      &hist.Rating,
			SteamId:     new(hist.SteamID.Int64()),
			PersonaName: &hist.Personaname,
			AvatarHash:  &hist.Avatarhash,
			Name:        &hist.Name,
			Wins:        &hist.Wins,
			Losses:      &hist.Losses,
			LastPlayed:  timestamppb.New(hist.LastPlayed),
		}
	}

	return &resp, nil
}

func (s Service) GetHistory(ctx context.Context, req *v1.GetHistoryRequest) (*v1.GetHistoryResponse, error) {
	history, count, errChat := s.mge.History(ctx, HistoryOpts{
		Filter:  rpc.FromRPC(req.GetFilter()),
		Mode:    DuelMode(req.GetMode()),
		Winner:  steamid.New(req.GetWinner()),
		Loser:   steamid.New(req.GetLoser()),
		Winner2: steamid.New(req.GetWinner2()),
		Loser2:  steamid.New(req.GetLoser2()),
	})
	if errChat != nil && !errors.Is(errChat, database.ErrNoResult) {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := v1.GetHistoryResponse{History: make([]*v1.Duel, len(history)), Count: &count}
	for idx, hist := range history {
		resp.History[idx] = &v1.Duel{
			DuelId:             &hist.DuelID,
			Winner:             new(hist.Winner.Int64()),
			WinnerAvatarHash:   &hist.WinnerAvatarhash,
			WinnerPersonaName:  &hist.WinnerPersonaname,
			Winner2:            new(hist.Winner2.Int64()),
			Winner2AvatarHash:  &hist.Winner2Avatarhash,
			Winner2PersonaName: &hist.Winner2Personaname,
			Loser:              new(hist.Loser.Int64()),
			LoserAvatarHash:    &hist.LoserAvatarhash,
			LoserPersonaName:   &hist.LoserPersonaname,
			Loser2:             new(hist.Loser2.Int64()),
			Loser2AvatarHash:   &hist.Loser2Avatarhash,
			Loser2PersonaName:  &hist.Loser2Personaname,
			WinnerScore:        &hist.WinnerScore,
			LoserScore:         &hist.LoserScore,
			WinLimit:           &hist.Winlimit,
			GameTime:           timestamppb.New(hist.GameTime),
			MapName:            &hist.MapName,
			ArenaName:          &hist.ArenaName,
		}
	}

	return &resp, nil
}
