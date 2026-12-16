package stats

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"connectrpc.com/connect"
	"github.com/gofrs/uuid/v5"
	"github.com/leighmacdonald/gbans/internal/database"
	mapsv1 "github.com/leighmacdonald/gbans/internal/maps/v1"
	"github.com/leighmacdonald/gbans/internal/opengraph"
	personv1 "github.com/leighmacdonald/gbans/internal/person/v1"
	rolesv1 "github.com/leighmacdonald/gbans/internal/roles/v1"
	"github.com/leighmacdonald/gbans/internal/rpc"
	"github.com/leighmacdonald/gbans/internal/servers"
	v1 "github.com/leighmacdonald/gbans/internal/stats/v1"
	"github.com/leighmacdonald/gbans/internal/stats/v1/statsv1connect"
	"github.com/leighmacdonald/gbans/pkg/demoparse"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"google.golang.org/protobuf/types/known/emptypb"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type Service struct {
	// statsv1connect.UnimplementedStatsServiceHandler

	stats   Stats
	servers *servers.Servers
}

func NewService(stats Stats, servers *servers.Servers, openGraph *opengraph.Repository, roleAuth *rpc.RoleAuth, authMiddleware *rpc.Middleware, option ...connect.HandlerOption) rpc.Service {
	svc := Service{stats: stats, servers: servers}

	pattern, handler := statsv1connect.NewStatsServiceHandler(svc, option...)

	openGraph.Register("/match/{match_id}", svc.openGraphMatch)
	openGraph.Register("/matches", opengraph.Static("Match History", "Recent match history."))
	openGraph.Register("/matches/{steam_id}",
		opengraph.Static("Player Match History", "Match history for the player."))
	openGraph.Register("/stats", opengraph.Static("Game Stats", "Global game statistics."))
	openGraph.Register("/maps", opengraph.Static("Map Stats", "Per-map statistics."))
	openGraph.Register("/leaders/overall", opengraph.Static("Top Leaders", "Top 3 overall players."))
	openGraph.Register("/leaders/classes", opengraph.Static("Class Leaders", "Top 3 players for each class."))
	openGraph.Register("/leaders/weapons", opengraph.Static("Weapon Leaders", "Top 3 players for each weapon."))

	authMiddleware.UserRoute(statsv1connect.StatsServiceMatchProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServiceBucketsProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServiceCreateBucketProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_CONFIG_WRITE))
	authMiddleware.UserRoute(statsv1connect.StatsServiceDeleteBucketProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_CONFIG_WRITE))
	authMiddleware.UserRoute(statsv1connect.StatsServiceSetBucketEnabledProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_CONFIG_WRITE))
	authMiddleware.UserRoute(statsv1connect.StatsServiceQueryStatsProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServiceQueryMapStatsProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServiceQueryMapStatsHistoryProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServiceWeaponListProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServiceRefreshStatsProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_DEMO_ADMIN))
	authMiddleware.UserRoute(statsv1connect.StatsServicePlayerRatingProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServicePlayerRatingHistoryProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServiceRatingLeaderboardProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServiceOverallLeadersProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServiceClassLeadersProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServiceWeaponLeadersProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServiceAwardLeaderboardProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))
	authMiddleware.UserRoute(statsv1connect.StatsServicePlayerAwardsProcedure, roleAuth.WithOneOf(rolesv1.Permission_PERMISSION_STATS_READ))

	return rpc.Service{Pattern: pattern, Handler: handler}
}

func (s Service) RefreshStats(ctx context.Context, _ *emptypb.Empty) (*v1.RefreshStatsResponse, error) {
	if err := s.stats.RefreshViews(ctx); err != nil {
		slog.Error("Failed to refresh stats views", slog.String("error", err.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.RefreshStatsResponse{RefreshedViews: StatViews()}, nil
}

func (s Service) MapList(ctx context.Context, _ *emptypb.Empty) (*v1.MapListResponse, error) {
	maps, errMaps := s.stats.maps.All(ctx)
	if errMaps != nil {
		slog.Error("Failed to fetch maps", slog.String("error", errMaps.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := &v1.MapListResponse{Maps: make([]*mapsv1.Map, len(maps))}
	for idx := range maps {
		resp.Maps[idx] = &mapsv1.Map{
			MapId:     &maps[idx].MapID,
			Name:      &maps[idx].MapName,
			CreatedOn: timestamppb.New(maps[idx].CreatedOn),
			UpdatedOn: timestamppb.New(maps[idx].UpdatedOn),
		}
	}

	return resp, nil
}

func (s Service) QueryMatches(ctx context.Context, request *v1.QueryMatchesRequest) (*v1.QueryMatchesResponse, error) {
	opts := MatchesOpts{
		Filter:        rpc.FromRPC(request.GetFilter()),
		serverIDs:     request.GetServerId(),
		statsBucketID: request.GetStatsBucketId(),
		mapID:         request.GetMapId(),
	}
	if startTimeStart := request.GetStartTimeStart(); startTimeStart != nil {
		opts.startTimeStart = startTimeStart.AsTime()
	}
	if startTimeEnd := request.GetStartTimeEnd(); startTimeEnd != nil {
		opts.startTimeEnd = startTimeEnd.AsTime()
	}

	matches, count, errMatches := s.stats.Matches(ctx, opts)
	if errMatches != nil {
		slog.Error("Failed query", slog.String("error", errMatches.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := &v1.QueryMatchesResponse{Count: &count, Matches: make([]*v1.MatchOverview, len(matches))}
	for idx := range matches {
		resp.Matches[idx] = &v1.MatchOverview{
			MatchId:         new(matches[idx].MatchID.String()),
			AssetId:         new(matches[idx].AssetID.String()),
			ServerId:        &matches[idx].ServerID,
			ServerName:      &matches[idx].ServerName,
			ServerNameShort: &matches[idx].ServerNameShort,
			DemoId:          &matches[idx].DemoID,
			Map: &mapsv1.Map{
				MapId: &matches[idx].MapID,
				Name:  &matches[idx].MapName,
			},
			StatsBucketId:   &matches[idx].StatsBucketID,
			StatsBucketName: &matches[idx].StatsBucketName,
			Hostname:        &matches[idx].Hostname,
			ScoreRed:        &matches[idx].ScoreRed,
			ScoreBlu:        &matches[idx].ScoreBlu,
			Duration:        &matches[idx].DurationMs,
			StartTime:       timestamppb.New(matches[idx].StartTime),
			CreatedOn:       timestamppb.New(matches[idx].CreatedOn),
		}
	}

	return resp, nil
}

func (s Service) MatchesWithPlayer(ctx context.Context, request *v1.MatchesWithPlayerRequest) (*v1.MatchesWithPlayerResponse, error) {
	matches, errMatches := s.stats.MatchesWithPlayer(ctx, steamid.New(request.GetSteamId()))
	if errMatches != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := &v1.MatchesWithPlayerResponse{Matches: make([]*v1.PlayerMatchHistory, len(matches))}
	for idx, match := range matches {
		resp.Matches[idx] = &v1.PlayerMatchHistory{
			MatchId:         new(match.MatchID.String()),
			ServerId:        &match.ServerID,
			ServerName:      &match.ServerName,
			ServerNameShort: &match.ServerNameShort,
			DemoId:          &match.DemoID,
			MapId:           &match.MapID,
			MapName:         &match.MapName,
			BucketId:        &match.BucketID,
			BucketName:      &match.BucketName,
			Hostname:        &match.Hostname,
			ScoreRed:        &match.ScoreRed,
			ScoreBlu:        &match.ScoreBlu,
			Duration:        &match.DurationMs,
			CreatedOn:       timestamppb.New(match.CreatedOn),
			StartTime:       timestamppb.New(match.StartTime),
		}
	}

	return resp, nil
}

func (s Service) WeaponList(ctx context.Context, _ *emptypb.Empty) (*v1.WeaponListResponse, error) {
	weapons, errWeapons := s.stats.WeaponList(ctx)
	if errWeapons != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.WeaponListResponse{Weapons: weapons}, nil
}

func (s Service) OverallLeaders(ctx context.Context, request *v1.OverallLeadersRequest) (*v1.OverallLeadersResponse, error) {
	leaders, errLeaders := s.stats.OverallLeaders(ctx, request.GetStatsBucketId())
	if errLeaders != nil {
		slog.Error("Failed to load overall leaders", slog.String("error", errLeaders.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := &v1.OverallLeadersResponse{Players: make([]*v1.OverallStats, len(leaders))}
	for idx, leader := range leaders {
		resp.Players[idx] = toOverallStats(leader)
	}

	return resp, nil
}

func (s Service) ClassLeaders(ctx context.Context, request *v1.ClassLeadersRequest) (*v1.ClassLeadersResponse, error) {
	boards, errBoards := s.stats.ClassLeaders(ctx, request.GetStatsBucketId())
	if errBoards != nil {
		slog.Error("Failed to load class leaders", slog.String("error", errBoards.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.ClassLeadersResponse{Classes: toLeaderboardEntries(boards)}, nil
}

func (s Service) WeaponLeaders(ctx context.Context, request *v1.WeaponLeadersRequest) (*v1.WeaponLeadersResponse, error) {
	boards, errBoards := s.stats.WeaponLeaders(ctx, request.GetStatsBucketId())
	if errBoards != nil {
		slog.Error("Failed to load weapon leaders", slog.String("error", errBoards.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.WeaponLeadersResponse{Weapons: toLeaderboardEntries(boards)}, nil
}

func toLeaderboardEntries(boards []VariantLeaderboard) []*v1.LeaderboardEntry {
	entries := make([]*v1.LeaderboardEntry, len(boards))
	for idx, board := range boards {
		entry := &v1.LeaderboardEntry{
			Variant: &board.Variant,
			Players: make([]*v1.VariantStats, len(board.Players)),
		}
		for playerIdx, player := range board.Players {
			entry.Players[playerIdx] = toVariantStats(player)
		}
		entries[idx] = entry
	}

	return entries
}

func (s Service) AwardLeaderboard(ctx context.Context, request *v1.AwardLeaderboardRequest) (*v1.AwardLeaderboardResponse, error) {
	scope := awardScopeFromProto(request.GetScope())

	awards, periodStart, errAwards := s.stats.AwardLeaderboard(ctx, int32(request.GetStatsBucketId()), scope) //nolint:gosec // validated to be > 0.
	if errAwards != nil {
		slog.Error("Failed to load award leaderboard", slog.String("error", errAwards.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := &v1.AwardLeaderboardResponse{
		Awards: make([]*v1.AwardLeaderboardEntry, len(awards)),
		Scope:  new(request.GetScope()),
	}

	if !periodStart.IsZero() {
		resp.PeriodStart = timestamppb.New(periodStart)
	}

	for idx, award := range awards {
		entry := &v1.AwardLeaderboardEntry{
			AwardKey: new(award.Key),
			Category: new(award.Category),
			Title:    new(award.Title),
			Verb:     new(award.Verb),
			Variant:  new(award.Variant),
			Winners:  make([]*v1.AwardWinner, len(award.Winners)),
		}

		for winnerIdx, winner := range award.Winners {
			entry.Winners[winnerIdx] = &v1.AwardWinner{
				Rank:   new(uint32(winner.Rank)), //nolint:gosec // rank is 1..3.
				Player: displayPlayer(steamid.New(winner.SteamID), winner.Name, winner.AvatarHash),
				Count:  new(uint64(winner.Count)), //nolint:gosec // counts are non-negative.
			}
		}

		resp.Awards[idx] = entry
	}

	return resp, nil
}

func (s Service) PlayerAwards(ctx context.Context, request *v1.PlayerAwardsRequest) (*v1.PlayerAwardsResponse, error) {
	awards, errAwards := s.stats.PlayerAwards(ctx, request.GetSteamId(), uint64(request.GetLimit()))
	if errAwards != nil {
		slog.Error("Failed to load player awards", slog.String("error", errAwards.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := &v1.PlayerAwardsResponse{Awards: make([]*v1.PlayerAward, len(awards))}

	for idx, award := range awards {
		resp.Awards[idx] = &v1.PlayerAward{
			AwardKey:      new(award.Key),
			Category:      new(award.Category),
			Title:         new(award.Title),
			Verb:          new(award.Verb),
			Variant:       new(award.Variant),
			Scope:         new(awardScopeToProto(award.Scope)),
			PeriodStart:   timestamppb.New(award.PeriodStart),
			Rank:          new(uint32(award.Rank)),  //nolint:gosec // rank is 1..3.
			Count:         new(uint64(award.Count)), //nolint:gosec // counts are non-negative.
			Wins:          new(uint32(award.Wins)),  //nolint:gosec // wins is a small row count.
			StatsBucketId: new(award.StatsBucketID),
			BucketName:    new(award.BucketName),
		}
	}

	return resp, nil
}

// awardScopeToProto maps the internal scope onto the RPC enum.
func awardScopeToProto(scope AwardScope) v1.AwardScope {
	switch scope {
	case AwardScopeDaily:
		return v1.AwardScope_AWARD_SCOPE_DAILY
	case AwardScopeWeekly:
		return v1.AwardScope_AWARD_SCOPE_WEEKLY
	case AwardScopeMonthly:
		return v1.AwardScope_AWARD_SCOPE_MONTHLY
	case AwardScopeYearly:
		return v1.AwardScope_AWARD_SCOPE_YEARLY
	case AwardScopeAllTime:
		return v1.AwardScope_AWARD_SCOPE_ALLTIME //nolint:misspell // generated enum name.
	default:
		return v1.AwardScope_AWARD_SCOPE_UNSPECIFIED
	}
}

// awardScopeFromProto maps the RPC scope onto the internal scope, defaulting to
// all-time so a client that omits the field still gets a populated board.
func awardScopeFromProto(scope v1.AwardScope) AwardScope {
	switch scope {
	case v1.AwardScope_AWARD_SCOPE_DAILY:
		return AwardScopeDaily
	case v1.AwardScope_AWARD_SCOPE_WEEKLY:
		return AwardScopeWeekly
	case v1.AwardScope_AWARD_SCOPE_MONTHLY:
		return AwardScopeMonthly
	case v1.AwardScope_AWARD_SCOPE_YEARLY:
		return AwardScopeYearly
	case v1.AwardScope_AWARD_SCOPE_ALLTIME: //nolint:misspell // generated enum name.
		fallthrough
	default:
		return AwardScopeAllTime
	}
}

func (s Service) Buckets(ctx context.Context, _ *emptypb.Empty) (*v1.BucketsResponse, error) {
	buckets, errBuckets := s.stats.Buckets(ctx)
	if errBuckets != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}
	resp := &v1.BucketsResponse{Buckets: make([]*v1.Bucket, len(buckets))}
	for idx := range buckets {
		resp.Buckets[idx] = toProtoBucket(buckets[idx])
	}

	return resp, nil
}

var (
	errBucketExists       = errors.New("a stats bucket with that name already exists")
	errBucketNotFound     = errors.New("stats bucket does not exist")
	errDefaultBucketDel   = errors.New("the default stats bucket cannot be deleted")
	errDefaultBucketDisab = errors.New("the default stats bucket cannot be disabled")
)

func (s Service) CreateBucket(ctx context.Context, request *v1.CreateBucketRequest) (*v1.CreateBucketResponse, error) {
	bucket, errBucket := s.stats.CreateBucket(ctx, request.GetBucketName())
	if errBucket != nil {
		switch {
		case errors.Is(errBucket, database.ErrDuplicate):
			return nil, connect.NewError(connect.CodeAlreadyExists, errBucketExists)
		case errors.Is(errBucket, ErrInvalidBucket):
			return nil, connect.NewError(connect.CodeInvalidArgument, errBucket)
		default:
			slog.Error("Failed to create stats bucket",
				slog.String("name", request.GetBucketName()),
				slog.String("error", errBucket.Error()))

			return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
		}
	}

	return &v1.CreateBucketResponse{Bucket: toProtoBucket(*bucket)}, nil
}

func (s Service) DeleteBucket(ctx context.Context, request *v1.DeleteBucketRequest) (*emptypb.Empty, error) {
	errDelete := s.stats.DeleteBucket(ctx, request.GetStatsBucketId())
	if errDelete != nil {
		switch {
		case errors.Is(errDelete, database.ErrNoResult):
			return nil, connect.NewError(connect.CodeNotFound, errBucketNotFound)
		case errors.Is(errDelete, ErrDefaultBucket):
			return nil, connect.NewError(connect.CodeFailedPrecondition, errDefaultBucketDel)
		case errors.Is(errDelete, ErrBucketInUse):
			return nil, connect.NewError(connect.CodeFailedPrecondition, ErrBucketInUse)
		case errors.Is(errDelete, ErrInvalidBucket):
			return nil, connect.NewError(connect.CodeInvalidArgument, errDelete)
		default:
			slog.Error("Failed to delete stats bucket",
				slog.Int("bucketID", int(request.GetStatsBucketId())),
				slog.String("error", errDelete.Error()))

			return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
		}
	}

	return &emptypb.Empty{}, nil
}

func (s Service) SetBucketEnabled(ctx context.Context, request *v1.SetBucketEnabledRequest) (*emptypb.Empty, error) {
	errUpdate := s.stats.SetBucketEnabled(ctx, request.GetStatsBucketId(), request.GetIsEnabled())
	if errUpdate != nil {
		switch {
		case errors.Is(errUpdate, database.ErrNoResult):
			return nil, connect.NewError(connect.CodeNotFound, errBucketNotFound)
		case errors.Is(errUpdate, ErrDefaultBucket):
			return nil, connect.NewError(connect.CodeFailedPrecondition, errDefaultBucketDisab)
		case errors.Is(errUpdate, ErrInvalidBucket):
			return nil, connect.NewError(connect.CodeInvalidArgument, errUpdate)
		default:
			slog.Error("Failed to update stats bucket",
				slog.Int("bucketID", int(request.GetStatsBucketId())),
				slog.String("error", errUpdate.Error()))

			return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
		}
	}

	return &emptypb.Empty{}, nil
}

func toProtoBucket(bucket Bucket) *v1.Bucket {
	return &v1.Bucket{
		StatsBucketId: &bucket.BucketID,
		BucketName:    &bucket.BucketName,
		IsEnabled:     &bucket.IsEnabled,
		IsDefault:     &bucket.IsDefault,
	}
}

func (s Service) QueryStats(ctx context.Context, request *v1.QueryStatsRequest) (*v1.QueryStatsResponse, error) {
	opts := Opts{
		Variant:       Variant(request.GetVariant()),
		VariantKey:    request.GetVariantKey(),
		Filter:        rpc.FromRPC(request.GetFilter()),
		TimeBucket:    TimeBucket(request.GetTimeBucket()),
		TimeStamp:     request.GetTime().AsTime(),
		StatsBucketID: request.GetStatsBucketId(),
	}
	statsBucketID := request.GetStatsBucketId()
	stats, count, errStats := s.stats.Query(ctx, opts)
	resp := createResp(opts, request, count, len(stats))
	// The user's rank is looked up independently of the page of rows
	// returned, so it is still set when they are outside the current page.
	if user := rpc.UserInfoFromCtx(ctx); user != nil {
		userSteamID := user.GetSteamID()
		myRank, errMyRank := s.stats.MyRank(ctx, opts, userSteamID)
		if errMyRank != nil {
			slog.Error("Failed to load user rank",
				slog.String("steamID", userSteamID.String()),
				slog.String("error", errMyRank.Error()))
		} else if myRank > 0 {
			resp.MyRank = &myRank
			// The exact row index lets clients page straight to the table
			// page containing the user's row, which rank alone cannot do
			// while players are tied.
			myIndex, errMyIndex := s.stats.MyIndex(ctx, opts, userSteamID, myRank)
			if errMyIndex != nil {
				slog.Error("Failed to load user index",
					slog.String("steamID", userSteamID.String()),
					slog.String("error", errMyIndex.Error()))
			} else {
				resp.MyIndex = &myIndex
			}
		}
	}
	// The same independent lookup for an arbitrary player requested via
	// steam_id (the stats page's "find player" form). It is unrelated to the
	// requesting user and only set when a steam_id was actually requested.
	if playerSteamID := steamid.New(request.GetSteamId()); request.GetSteamId() > 0 && playerSteamID.Valid() {
		playerRank, errPlayerRank := s.stats.MyRank(ctx, opts, playerSteamID)
		if errPlayerRank != nil {
			slog.Error("Failed to load player rank",
				slog.String("steamID", playerSteamID.String()),
				slog.String("error", errPlayerRank.Error()))
		} else if playerRank > 0 {
			resp.PlayerRank = &playerRank
			playerIndex, errPlayerIndex := s.stats.MyIndex(ctx, opts, playerSteamID, playerRank)
			if errPlayerIndex != nil {
				slog.Error("Failed to load player index",
					slog.String("steamID", playerSteamID.String()),
					slog.String("error", errPlayerIndex.Error()))
			} else {
				resp.PlayerIndex = &playerIndex
			}
		}
	}
	if errStats != nil {
		if errors.Is(errStats, database.ErrNoResult) {
			return resp, nil
		}
		if errors.Is(errStats, rpc.ErrBadRequest) {
			return nil, connect.NewError(connect.CodeInvalidArgument, errStats)
		}
		slog.Error("Failed to load stats",
			slog.String("variant", opts.Variant.String()),
			slog.Time("timeStamp", opts.TimeStamp),
			slog.String("timeBucket", opts.TimeBucket.String()),
			slog.Uint64("statsBucketID", uint64(statsBucketID)),
			slog.String("variantFilter", opts.VariantKey),
			slog.String("error", errStats.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	for idx, statRow := range stats {
		switch opts.Variant {
		case VariantClasses:
			fallthrough
		case VariantWeapons:
			variantStats, ok := statRow.(VariantStats)
			if !ok {
				return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
			}
			container, ok := resp.GetStatContainer().(*v1.QueryStatsResponse_StatsVariant)
			if !ok {
				return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
			}
			container.StatsVariant.Stats[idx] = toVariantStats(variantStats)
		default:
			overallStats, ok := statRow.(OverallStats)
			if !ok {
				return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
			}
			container, ok := resp.GetStatContainer().(*v1.QueryStatsResponse_StatsOverall)
			if !ok {
				return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
			}
			container.StatsOverall.Stats[idx] = toOverallStats(overallStats)
		}
	}

	return resp, nil
}

func (s Service) Match(ctx context.Context, request *v1.MatchRequest) (*v1.MatchResponse, error) {
	matchID, errMatchID := uuid.FromString(request.GetMatchId())
	if errMatchID != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	match, errMatch := s.loadMatch(ctx, matchID)
	if errMatch != nil {
		return nil, errMatch
	}

	return &v1.MatchResponse{Match: match}, nil
}

func (s Service) loadMatch(ctx context.Context, matchID uuid.UUID) (*v1.Match, error) {
	match, errMatch := s.stats.Match(ctx, matchID)
	if errMatch != nil {
		if errors.Is(errMatch, database.ErrNoResult) {
			return nil, connect.NewError(connect.CodeNotFound, rpc.ErrNotFound)
		}

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	mapInfo, errMap := s.stats.maps.GetByID(ctx, match.MapID)
	if errMap != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	bucket, errBucket := s.stats.Bucket(ctx, match.StatsBucketID)
	if errBucket != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}
	server, errServer := s.servers.Server(ctx, match.ServerID)
	if errServer != nil {
		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	out := &v1.Match{
		Overview: &v1.MatchOverview{
			MatchId:         new(matchID.String()),
			ServerId:        &match.ServerID,
			ServerName:      &server.Name,
			ServerNameShort: &server.ShortName,
			DemoId:          &match.DemoID,
			Map: &mapsv1.Map{
				MapId:     &mapInfo.MapID,
				Name:      &mapInfo.MapName,
				CreatedOn: timestamppb.New(mapInfo.CreatedOn),
				UpdatedOn: timestamppb.New(mapInfo.UpdatedOn),
			},
			StatsBucketId:   &bucket.BucketID,
			StatsBucketName: &bucket.BucketName,
			Hostname:        &match.Hostname,
			ScoreRed:        &match.ScoreRed,
			ScoreBlu:        &match.ScoreBlu,
			Duration:        &match.DurationMs,
			StartTime:       timestamppb.New(match.StartTime),
			CreatedOn:       timestamppb.New(match.CreatedOn),
			IsComplete:      &match.IsComplete,
		},
		Players:  map[string]*personv1.PersonDisplay{},
		Rounds:   []*v1.Round{},
		ChatLogs: make([]*v1.MatchChatLog, len(match.ChatLogs)),
		Kills:    make([]*v1.MatchKill, len(match.Kills)),
		Events:   make([]*v1.MatchEvent, len(match.Events)),
	}

	if !match.AssetID.IsNil() {
		out.Overview.AssetId = new(match.AssetID.String())
	}

	assembleRounds(out, match)
	assemblePlayers(out, match)
	assembleVariants(out, match)
	assembleChat(out, match)
	assembleKills(out, match)
	assembleEvents(out, match)

	return out, nil
}

func assembleChat(out *v1.Match, match *Match) {
	for idx, chat := range match.ChatLogs {
		out.ChatLogs[idx] = &v1.MatchChatLog{
			PersonMessageId: &chat.PersonMessageID,
			SteamId:         new(chat.SteamID.Int64()),
			Body:            &chat.Body,
			DemoTick:        &chat.DemoTick,
			Name:            &chat.Name,
		}
	}
}

func assembleKills(out *v1.Match, match *Match) {
	for idx, kill := range match.Kills {
		tick := int32(kill.Tick) //nolint:gosec
		out.Kills[idx] = &v1.MatchKill{
			MatchKillId:       &kill.MatchKillID,
			Tick:              &tick,
			VictimSteamId:     new(kill.VictimSteamID.Int64()),
			Weapon:            &kill.Weapon,
			KillerPosX:        killCoord(kill.KillerPos, 'x'),
			KillerPosY:        killCoord(kill.KillerPos, 'y'),
			KillerPosZ:        killCoord(kill.KillerPos, 'z'),
			VictimPosX:        killCoord(kill.VictimPos, 'x'),
			VictimPosY:        killCoord(kill.VictimPos, 'y'),
			VictimPosZ:        killCoord(kill.VictimPos, 'z'),
			KillerAnglesPitch: killAngles(kill.KillerAngles, true),
			KillerAnglesYaw:   killAngles(kill.KillerAngles, false),
			VictimAnglesPitch: killAngles(kill.VictimAngles, true),
			VictimAnglesYaw:   killAngles(kill.VictimAngles, false),
		}

		if kill.HasKiller {
			out.Kills[idx].KillerSteamId = new(kill.KillerSteamID.Int64())
		}
	}
}

func assembleEvents(out *v1.Match, match *Match) {
	for idx, event := range match.Events {
		tick := int32(event.Tick) //nolint:gosec
		out.Events[idx] = &v1.MatchEvent{
			MatchEventId:  &event.MatchEventID,
			Tick:          &tick,
			EventType:     &event.Type,
			ActorSteamId:  event.ActorSteamID,
			TargetSteamId: event.TargetSteamID,
			Weapon:        event.Weapon,
			Building:      event.Building,
			Details:       &event.Details,
		}
	}
}

func killCoord(pos *demoparse.Position, axis rune) *float64 {
	if pos == nil {
		return nil
	}

	switch axis {
	case 'x':
		return &pos.X
	case 'y':
		return &pos.Y
	default:
		return &pos.Z
	}
}

func killAngles(angles *demoparse.EyeAngles, pitch bool) *float64 {
	if angles == nil {
		return nil
	}

	if pitch {
		return &angles.Pitch
	}

	return &angles.Yaw
}

func createResp(opts Opts, request *v1.QueryStatsRequest, count uint64, size int) *v1.QueryStatsResponse {
	resp := &v1.QueryStatsResponse{
		Variant: request.Variant,
		Count:   &count,
	}
	switch opts.Variant {
	case VariantWeapons:
		fallthrough
	case VariantClasses:
		resp.StatContainer = &v1.QueryStatsResponse_StatsVariant{
			StatsVariant: &v1.VariantStatsContainer{
				Stats: make([]*v1.VariantStats, size),
			},
		}
	default:
		resp.StatContainer = &v1.QueryStatsResponse_StatsOverall{
			StatsOverall: &v1.OverallStatsContainer{
				Stats: make([]*v1.OverallStats, size),
			},
		}
	}

	return resp
}

// displayPlayer builds the player display info, falling back to the raw
// steam id when the person row is missing and carries no name.
func displayPlayer(steamID steamid.SteamID, personaname string, avatarHash string) *personv1.PersonDisplay {
	name := personaname
	if name == "" {
		name = steamID.String()
	}

	return &personv1.PersonDisplay{
		SteamId:    new(steamID.Int64()),
		Name:       new(name),
		AvatarHash: new(avatarHash),
	}
}

func toVariantStats(stats VariantStats) *v1.VariantStats {
	return &v1.VariantStats{
		Variant:             &stats.Variant,
		Rank:                &stats.Rank,
		Player:              displayPlayer(stats.SteamID, stats.Personaname, stats.AvatarHash),
		Kills:               &stats.Kills,
		Assists:             &stats.Assists,
		Deaths:              &stats.Deaths,
		PostroundKills:      &stats.PostroundKills,
		PostroundAssists:    &stats.PostroundAssists,
		PostroundDeaths:     &stats.PostroundDeaths,
		Damage:              &stats.Damage,
		DamageTaken:         &stats.DamageTaken,
		Dominations:         &stats.Dominations,
		Dominated:           &stats.Dominated,
		Revenges:            &stats.Revenges,
		Revenged:            &stats.Revenged,
		Airshots:            &stats.Airshots,
		HeadshotKills:       &stats.HeadshotKills,
		BackstabKills:       &stats.BackstabKills,
		Headshots:           &stats.Headshots,
		Backstabs:           &stats.Backstabs,
		WasHeadshot:         &stats.WasHeadshot,
		WasBackstabbed:      &stats.WasBackstabbed,
		PreroundHealing:     &stats.PreroundHealing,
		Healing:             &stats.Healing,
		PostroundHealing:    &stats.PostroundHealing,
		Drops:               &stats.Drops,
		NearFullChargeDeath: &stats.NearFullChargeDeath,
		ChargesUber:         &stats.ChargesUber,
		ChargesKritz:        &stats.ChargesKritz,
		ChargesVacc:         &stats.ChargesVacc,
		ChargesQuickfix:     &stats.ChargesQuickfix,
		Heals:               &stats.Heals,
		Healed:              &stats.Healed,
		CrossbowHeals:       &stats.CrossbowHeals,
		CrossbowHealing:     &stats.CrossbowHealing,
		HealOnHit:           &stats.HealOnHit,
		Extinguishes:        &stats.Extinguishes,
		BuildingHealing:     &stats.BuildingHealing,
		DroppedUbers:        &stats.DroppedUbers,
		Reflects:            &stats.Reflects,
		Defenses:            &stats.Defenses,
		DirectHits:          &stats.DirectHits,
		Teleports:           &stats.Teleports,
		PushDistance:        &stats.PushDistance,
		EnvironmentalDeaths: &stats.EnvironmentalDeaths,
		EnvironmentalKills:  &stats.EnvironmentalKills,
		ObjectPlaced:        &stats.ObjectPlaced,
		ObjectUpgraded:      &stats.ObjectUpgraded,
		ObjectCarried:       &stats.ObjectCarried,
		ObjectDropped:       &stats.ObjectDropped,
		ObjectRemoved:       &stats.ObjectRemoved,
		ObjectDetonated:     &stats.ObjectDetonated,
		AmmoPacks:           &stats.AmmoPacks,
		HealthPacks:         &stats.HealthPacks,
		HealthPackHealing:   &stats.HealthPackHealing,
		Shots:               &stats.Shots,
		Hits:                &stats.Hits,
		ObjectsBuilt:        &stats.ObjectsBuilt,
		ObjectsDestroyed:    &stats.ObjectsDestroyed,
		Captures:            &stats.Captures,
		CapturesBlocked:     &stats.CapturesBlocked,
	}
}

func toOverallStats(stats OverallStats) *v1.OverallStats {
	return &v1.OverallStats{
		Rank:                &stats.Rank,
		Player:              displayPlayer(stats.SteamID, stats.Personaname, stats.AvatarHash),
		Points:              &stats.Points,
		ConnectionCount:     &stats.ConnectionCount,
		BonusPoints:         &stats.BonusPoints,
		Kills:               &stats.Kills,
		Assists:             &stats.Assists,
		Deaths:              &stats.Deaths,
		PostroundKills:      &stats.PostroundKills,
		PostroundAssists:    &stats.PostroundAssists,
		PostroundDeaths:     &stats.PostroundDeaths,
		PreroundHealing:     &stats.PreroundHealing,
		Healing:             &stats.Healing,
		PostroundHealing:    &stats.PostroundHealing,
		Drops:               &stats.Drops,
		NearFullChargeDeath: &stats.NearFullChargeDeath,
		ChargesUber:         &stats.ChargesUber,
		ChargesKritz:        &stats.ChargesKritz,
		ChargesVacc:         &stats.ChargesVacc,
		ChargesQuickfix:     &stats.ChargesQuickfix,
		Damage:              &stats.Damage,
		DamageTaken:         &stats.DamageTaken,
		Dominations:         &stats.Dominations,
		Dominated:           &stats.Dominated,
		Revenges:            &stats.Revenges,
		Revenged:            &stats.Revenged,
		Airshots:            &stats.Airshots,
		Headshots:           &stats.Headshots,
		HeadshotKills:       &stats.HeadshotKills,
		Backstabs:           &stats.Backstabs,
		BackstabKills:       &stats.BackstabKills,
		WasHeadshot:         &stats.WasHeadshot,
		WasBackstabbed:      &stats.WasBackstabbed,
		Shots:               &stats.Shots,
		Hits:                &stats.Hits,
		ScoreboardKills:     &stats.ScoreboardKills,
		ScoreboardAssists:   &stats.ScoreboardAssists,
		ScoreboardDeaths:    &stats.ScoreboardDeaths,
		ScoreboardHealing:   &stats.ScoreboardHealing,
		Suicides:            &stats.Suicides,
		Captures:            &stats.Captures,
		CapturesBlocked:     &stats.CapturesBlocked,
		ScoreboardDamage:    &stats.ScoreboardDamage,
		Extinguishes:        &stats.Extinguishes,
		Ignites:             &stats.Ignites,
		ObjectsBuilt:        &stats.ObjectsBuilt,
		ObjectsDestroyed:    &stats.ObjectsDestroyed,
		Heals:               &stats.Heals,
		Healed:              &stats.Healed,
		CrossbowHeals:       &stats.CrossbowHeals,
		CrossbowHealing:     &stats.CrossbowHealing,
		HealOnHit:           &stats.HealOnHit,
		BuildingHealing:     &stats.BuildingHealing,
		DroppedUbers:        &stats.DroppedUbers,
		Reflects:            &stats.Reflects,
		Defenses:            &stats.Defenses,
		DirectHits:          &stats.DirectHits,
		Teleports:           &stats.Teleports,
		PushDistance:        &stats.PushDistance,
		EnvironmentalDeaths: &stats.EnvironmentalDeaths,
		EnvironmentalKills:  &stats.EnvironmentalKills,
		ObjectPlaced:        &stats.ObjectPlaced,
		ObjectUpgraded:      &stats.ObjectUpgraded,
		ObjectCarried:       &stats.ObjectCarried,
		ObjectDropped:       &stats.ObjectDropped,
		ObjectRemoved:       &stats.ObjectRemoved,
		ObjectDetonated:     &stats.ObjectDetonated,
		AmmoPacks:           &stats.AmmoPacks,
		HealthPacks:         &stats.HealthPacks,
		HealthPackHealing:   &stats.HealthPackHealing,
	}
}

func assemblePlayers(out *v1.Match, match *Match) {
	for _, player := range match.Players {
		person := &personv1.PersonDisplay{SteamId: new(player.SteamID.Int64()), Name: &player.Personaname, AvatarHash: &player.AvatarHash}
		// Every match participant must resolve by steamid for the kill and
		// event feeds, not just players holding variant rows.
		out.Players[player.SteamID.String()] = person
		for _, round := range out.GetRounds() {
			if round.GetRoundId() == player.RoundID {
				round.Players = append(round.Players, &v1.RoundPlayer{
					RoundId:             &player.RoundID,
					Person:              person,
					Team:                toTeam(player.Team),
					Mvp:                 &player.MVP,
					TickStart:           &player.TickStart,
					TickEnd:             &player.TickEnd,
					Points:              &player.Points,
					ConnectionCount:     &player.ConnectionCount,
					BonusPoints:         &player.BonusPoints,
					Kills:               &player.Kills,
					Assists:             &player.Assists,
					Deaths:              &player.Deaths,
					PostroundKills:      &player.PostroundKills,
					PostroundAssists:    &player.PostroundAssists,
					PreroundHealing:     &player.PreroundHealing,
					Healing:             &player.Healing,
					Drops:               &player.Drops,
					NearFullChargeDeath: &player.NearFullChargeDeath,
					ChargesUber:         &player.ChargesUber,
					ChargesKritz:        &player.ChargesKritz,
					ChargesVacc:         &player.ChargesVacc,
					ChargesQuickfix:     &player.ChargesQuickfix,
					Damage:              &player.Damage,
					DamageTaken:         &player.DamageTaken,
					Dominations:         &player.Dominations,
					Dominated:           &player.Dominated,
					Revenges:            &player.Revenges,
					Revenged:            &player.Revenged,
					Airshots:            &player.Airshots,
					Headshots:           &player.Headshots,
					HeadshotKills:       &player.HeadshotKills,
					Backstabs:           &player.Backstabs,
					BackstabKills:       &player.BackstabKills,
					WasHeadshot:         &player.WasHeadshot,
					WasBackstabbed:      &player.WasBackstabbed,
					Shots:               &player.Shots,
					Hits:                &player.Hits,
					ObjectsBuilt:        &player.ObjectsBuilt,
					ObjectsDestroyed:    &player.ObjectsDestroyed,
					ScoreboardKills:     &player.ScoreboardKills,
					ScoreboardAssists:   &player.ScoreboardAssists,
					ScoreboardDeaths:    &player.ScoreboardDeaths,
					PostroundDeaths:     &player.PostroundDeaths,
					Captures:            &player.Captures,
					CapturesBlocked:     &player.CapturesBlocked,
					ScoreboardDamage:    &player.ScoreboardDamage,
					Extinguishes:        &player.Extinguishes,
					Ignites:             &player.Ignites,
					BuildingsBuilt:      &player.BuildingsBuilt,
					BuildingsDestroyed:  &player.BUildingsDestroyed,
					Heals:               &player.Heals,
					Healed:              &player.Healed,
					CrossbowHeals:       &player.CrossbowHeals,
					CrossbowHealing:     &player.CrossbowHealing,
					HealOnHit:           &player.HealOnHit,
					BuildingHealing:     &player.BuildingHealing,
					DroppedUbers:        &player.DroppedUbers,
					Reflects:            &player.Reflects,
					Defenses:            &player.Defenses,
					DirectHits:          &player.DirectHits,
					Teleports:           &player.Teleports,
					PushDistance:        &player.PushDistance,
					EnvironmentalDeaths: &player.EnvironmentalDeaths,
					EnvironmentalKills:  &player.EnvironmentalKills,
					ObjectPlaced:        &player.ObjectPlaced,
					ObjectUpgraded:      &player.ObjectUpgraded,
					ObjectCarried:       &player.ObjectCarried,
					ObjectDropped:       &player.ObjectDropped,
					ObjectRemoved:       &player.ObjectRemoved,
					ObjectDetonated:     &player.ObjectDetonated,
					AmmoPacks:           &player.AmmoPacks,
					HealthPacks:         &player.HealthPacks,
					HealthPackHealing:   &player.HealthPackHealing,
					Variants:            []*v1.RoundPlayerVariant{},
				})

				break
			}
		}
	}
}

func assembleVariants(out *v1.Match, match *Match) {
	for _, cls := range match.Variants {
		for _, round := range out.GetRounds() {
			if cls.RoundID != round.GetRoundId() {
				continue
			}

			for _, player := range round.GetPlayers() {
				personDisplay := player.GetPerson()
				if cls.SteamID.Int64() != personDisplay.GetSteamId() {
					continue
				}

				out.Players[cls.SteamID.String()] = player.GetPerson()

				player.Variants = append(player.Variants, &v1.RoundPlayerVariant{
					Variant:             &cls.Variant,
					RoundId:             &cls.RoundID,
					SteamId:             new(cls.SteamID.Int64()),
					Kills:               &cls.Kills,
					Assists:             &cls.Assists,
					Deaths:              &cls.Deaths,
					PostroundKills:      &cls.PostroundKills,
					PostroundAssists:    &cls.PostroundAssists,
					PostroundDeaths:     &cls.PostroundDeaths,
					Damage:              &cls.Damage,
					DamageTaken:         &cls.DamageTaken,
					Dominations:         &cls.Dominations,
					Dominated:           &cls.Dominated,
					Revenges:            &cls.Revenges,
					Revenged:            &cls.Revenged,
					Airshots:            &cls.Airshots,
					HeadshotKills:       &cls.HeadshotKills,
					BackstabKills:       &cls.BackstabKills,
					Headshots:           &cls.Headshots,
					Backstabs:           &cls.Backstabs,
					WasHeadshot:         &cls.WasHeadshot,
					WasBackstabbed:      &cls.WasBackstabbed,
					PreroundHealing:     &cls.PreroundHealing,
					Healing:             &cls.Healing,
					PostroundHealing:    &cls.PostroundHealing,
					Drops:               &cls.Drops,
					NearFullChargeDeath: &cls.NearFullChargeDeath,
					ChargesUber:         &cls.ChargesUber,
					ChargesKritz:        &cls.ChargesKritz,
					ChargesVacc:         &cls.ChargesVacc,
					ChargesQuickfix:     &cls.ChargesQuickfix,
					Heals:               &cls.Heals,
					Healed:              &cls.Healed,
					CrossbowHeals:       &cls.CrossbowHeals,
					CrossbowHealing:     &cls.CrossbowHealing,
					HealOnHit:           &cls.HealOnHit,
					Extinguishes:        &cls.Extinguishes,
					BuildingHealing:     &cls.BuildingHealing,
					DroppedUbers:        &cls.DroppedUbers,
					Reflects:            &cls.Reflects,
					Defenses:            &cls.Defenses,
					DirectHits:          &cls.DirectHits,
					Teleports:           &cls.Teleports,
					PushDistance:        &cls.PushDistance,
					EnvironmentalDeaths: &cls.EnvironmentalDeaths,
					EnvironmentalKills:  &cls.EnvironmentalKills,
					ObjectPlaced:        &cls.ObjectPlaced,
					ObjectUpgraded:      &cls.ObjectUpgraded,
					ObjectCarried:       &cls.ObjectCarried,
					ObjectDropped:       &cls.ObjectDropped,
					ObjectRemoved:       &cls.ObjectRemoved,
					ObjectDetonated:     &cls.ObjectDetonated,
					AmmoPacks:           &cls.AmmoPacks,
					HealthPacks:         &cls.HealthPacks,
					HealthPackHealing:   &cls.HealthPackHealing,
				})

				break
			}
		}
	}
}

func assembleRounds(out *v1.Match, match *Match) {
	for _, round := range match.Rounds {
		rnd := &v1.Round{
			RoundId:       &round.RoundID,
			Winner:        toTeam(round.Winner),
			IsStalemate:   &round.IsStalemate,
			IsSuddenDeath: &round.IsStalemate,
			DurationMs:    &round.DurationMs,
			Players:       []*v1.RoundPlayer{},
		}

		out.Rounds = append(out.Rounds, rnd)
	}
}

func toTeam(team string) *v1.Team {
	switch team {
	case "blu":
		return new(v1.Team_TEAM_BLU)
	case "red":
		return new(v1.Team_TEAM_RED)
	case "spec":
		return new(v1.Team_TEAM_SPEC)
	case "unassigned":
		fallthrough
	case "":
		fallthrough
	default:
		return new(v1.Team_TEAM_UNASSIGNED_UNSPECIFIED)
	}
}

func (s Service) openGraphMatch(ctx context.Context, _ *http.Request, params map[string]string) (opengraph.Tags, error) {
	matchID, errParse := uuid.FromString(params["match_id"])
	if errParse != nil {
		return opengraph.Tags{}, fmt.Errorf("failed to parse match_id: %w", errParse)
	}

	match, errGetMatch := s.stats.Match(ctx, matchID)
	if errGetMatch != nil {
		return opengraph.Tags{}, errGetMatch
	}

	return opengraph.Tags{
		Title:       "Match on " + match.MapName,
		Description: fmt.Sprintf("Match details for %s played on %s.", match.MapName, match.ServerName),
		Type:        "article",
	}, nil
}

// resolvedBucketID maps a request bucket to a concrete bucket, using the
// default bucket when the request leaves it unset.
func (s Service) resolvedBucketID(ctx context.Context, requested int32) (int32, error) {
	if requested > 0 {
		return requested, nil
	}

	return s.stats.repo.DefaultBucketID(ctx)
}

// toPlayerRating converts a stored rating into its public representation.
func toPlayerRating(rating Rating) *v1.PlayerRating {
	resp := &v1.PlayerRating{
		Player:        displayPlayer(rating.SteamID, rating.Personaname, rating.AvatarHash),
		StatsBucketId: new(rating.StatsBucketID),
		// Display ratings are small by construction and always fit in int32.
		Rating:             new(int32(rating.Rating)),             //nolint:gosec
		RatingSigma:        new(int32(rating.RatingSigma)),        //nolint:gosec
		RatingConservative: new(int32(rating.RatingConservative)), //nolint:gosec
		Rank:               new(int32(rating.Rank)),               //nolint:gosec // rank is bounded by the player count.
		Provisional:        new(rating.Provisional),
		MatchesPlayed:      new(uint32(rating.MatchesPlayed)), //nolint:gosec // non-negative count.
		Wins:               new(uint32(rating.Wins)),          //nolint:gosec // non-negative count.
		Losses:             new(uint32(rating.Losses)),        //nolint:gosec // non-negative count.
		Draws:              new(uint32(rating.Draws)),         //nolint:gosec // non-negative count.
		Mu:                 new(rating.Mu),
		Sigma:              new(rating.Sigma),
	}
	if !rating.LastMatchAt.IsZero() {
		resp.LastMatchAt = timestamppb.New(rating.LastMatchAt)
	}

	return resp
}

func (s Service) PlayerRating(ctx context.Context, request *v1.PlayerRatingRequest) (*v1.PlayerRatingResponse, error) {
	bucketID, errBucket := s.resolvedBucketID(ctx, request.GetStatsBucketId())
	if errBucket != nil {
		slog.Error("Failed to resolve stats bucket", slog.String("error", errBucket.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	rating, errRating := s.stats.repo.PlayerRating(ctx, steamid.New(request.GetSteamId()), bucketID)
	if errRating != nil {
		if errors.Is(errRating, database.ErrNoResult) {
			return nil, connect.NewError(connect.CodeNotFound, rpc.ErrNotFound)
		}

		slog.Error("Failed to load player rating", slog.String("error", errRating.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	return &v1.PlayerRatingResponse{Rating: toPlayerRating(rating)}, nil
}

// historyLimit bounds the rating history query, defaulting when unset.
func historyLimit(requested uint32) int {
	if requested == 0 {
		return 100
	}

	return int(min(requested, 1000))
}

func toRatingOutcome(outcome RatingOutcome) v1.RatingOutcome {
	switch outcome {
	case RatingWin:
		return v1.RatingOutcome_RATING_OUTCOME_WIN
	case RatingLoss:
		return v1.RatingOutcome_RATING_OUTCOME_LOSS
	default:
		return v1.RatingOutcome_RATING_OUTCOME_DRAW_UNSPECIFIED
	}
}

func (s Service) PlayerRatingHistory(ctx context.Context, request *v1.PlayerRatingHistoryRequest) (*v1.PlayerRatingHistoryResponse, error) {
	bucketID, errBucket := s.resolvedBucketID(ctx, request.GetStatsBucketId())
	if errBucket != nil {
		slog.Error("Failed to resolve stats bucket", slog.String("error", errBucket.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	entries, errHistory := s.stats.repo.PlayerRatingHistory(ctx, steamid.New(request.GetSteamId()), bucketID, historyLimit(request.GetLimit()))
	if errHistory != nil {
		slog.Error("Failed to load rating history", slog.String("error", errHistory.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := &v1.PlayerRatingHistoryResponse{Entries: make([]*v1.RatingHistoryEntry, len(entries))}
	for idx, entry := range entries {
		outcome := toRatingOutcome(entry.Outcome)
		display := s.stats.calculator.Display(RatingContext{
			Skill:       Skill{Mu: entry.Mu, Sigma: entry.Sigma},
			Matches:     entry.MatchesPlayed,
			Rounds:      entry.Rounds,
			LastMatchAt: entry.MatchStartTime,
		})
		resp.Entries[idx] = &v1.RatingHistoryEntry{
			MatchId:        new(entry.MatchID.String()),
			MatchStartTime: timestamppb.New(entry.MatchStartTime),
			Rating:         new(int32(display.Rating)), //nolint:gosec
			RatingSigma:    new(int32(display.Sigma)),  //nolint:gosec
			Outcome:        &outcome,
			MatchesPlayed:  new(uint32(entry.MatchesPlayed)), //nolint:gosec // non-negative count.
		}
	}

	return resp, nil
}

func (s Service) RatingLeaderboard(ctx context.Context, request *v1.RatingLeaderboardRequest) (*v1.RatingLeaderboardResponse, error) {
	bucketID, errBucket := s.resolvedBucketID(ctx, request.GetStatsBucketId())
	if errBucket != nil {
		slog.Error("Failed to resolve stats bucket", slog.String("error", errBucket.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	limit := int(request.GetLimit())
	if limit == 0 {
		limit = 50
	}

	ratings, count, errRatings := s.stats.repo.RatingLeaderboard(ctx, RatingLeaderboardOpts{
		StatsBucketID: bucketID,
		Limit:         limit,
		Offset:        int(request.GetOffset()),
	})
	if errRatings != nil {
		slog.Error("Failed to load rating leaderboard", slog.String("error", errRatings.Error()))

		return nil, connect.NewError(connect.CodeInternal, rpc.ErrInternal)
	}

	resp := &v1.RatingLeaderboardResponse{
		Ratings: make([]*v1.PlayerRating, len(ratings)),
		Count:   &count,
	}
	for idx, rating := range ratings {
		resp.Ratings[idx] = toPlayerRating(rating)
	}

	if len(ratings) > 0 && !ratings[0].CalculatedOn.IsZero() {
		resp.CalculatedOn = timestamppb.New(ratings[0].CalculatedOn)
	}

	return resp, nil
}
