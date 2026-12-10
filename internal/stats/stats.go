package stats

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/go-co-op/gocron/v2"
	"github.com/gofrs/uuid/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/leighmacdonald/gbans/internal/database/query"
	"github.com/leighmacdonald/gbans/internal/maps"
	"github.com/leighmacdonald/gbans/internal/notification"
	"github.com/leighmacdonald/gbans/internal/rpc"
	"github.com/leighmacdonald/gbans/pkg/demoparse"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"golang.org/x/sync/semaphore"
)

const (
	MinPlayers = 6
	// MinSpeedrunPlayers is the player floor for servers with speedruns
	// enabled. Those servers run modes such as ultiduo that never reach
	// MinPlayers, and a demo with a single real player is still a valid run.
	MinSpeedrunPlayers = 1
	MinDuraion         = 300
	// MinKills is the minimum number of kills a player must have to appear on
	// any leaderboard other than healing. This keeps low-sample-size players
	// off the boards.
	MinKills = 5
	// MinHealing is the minimum amount of healing a player must have to appear
	// on the healing leaderboard.
	MinHealing = 1000
	// MaxMatchDuration caps the demo header duration (seconds) accepted for
	// match creation. Longer demos are idle/recordings, not real matches.
	MaxMatchDuration = 2 * time.Hour
	// DefaultRefreshSchedule refreshes the stats materialized views daily at
	// 00:05 server time.
	DefaultRefreshSchedule = "5 0 * * *"
)

var (
	ErrInvalidState     = errors.New("invalid demo state")
	ErrInvalidBucket    = errors.New("invalid stat bucket")
	ErrDefaultBucket    = errors.New("the default stats bucket cannot be modified")
	ErrBucketInUse      = errors.New("stats bucket is still in use")
	ErrJob              = errors.New("stat update job error")
	ErrMatchFiltered    = errors.New("match filtered")
	ErrNotEnoughPlayers = errors.New("not enough players")
	ErrMatchTooLong     = errors.New("match duration too long")
)

type Stats struct {
	repo       Repository
	maps       maps.Maps
	calculator RatingCalculator
	balancer   TeamBalancer

	notifier          notification.Notifier
	matchLogChannelID string
	matchNotifier     MatchNotifier
	refreshSchedule   func() string
	awardsEnabled     func() bool
	healthRecorder    *func(error)
}

// SetHealthRecorder wires stats refresh outcomes into the health overview.
func (s Stats) SetHealthRecorder(recorder func(error)) {
	if s.healthRecorder != nil {
		*s.healthRecorder = recorder
	}
}

// MatchNotifier delivers in-game notifications to match participants after a
// match is successfully imported.
type MatchNotifier interface {
	NotifyMatch(ctx context.Context, match *Match)
}

// Option configures optional Stats dependencies.
type Option func(*Stats)

// WithMatchLogNotifications enables posting a summary to Discord after every
// successfully imported match.
func WithMatchLogNotifications(notifier notification.Notifier, channelID string) Option {
	return func(s *Stats) {
		s.notifier = notifier
		s.matchLogChannelID = channelID
	}
}

// WithMatchPlayerNotifications enables sending in-game notifications to match
// participants who opted in and are still connected to one of the servers.
func WithMatchPlayerNotifications(notifier MatchNotifier) Option {
	return func(s *Stats) {
		s.matchNotifier = notifier
	}
}

// WithRefreshSchedule makes the materialized-view refresh cron expression
// dynamic. The provider is read periodically so admin changes take effect
// without restarting the process.
func WithRefreshSchedule(schedule func() string) Option {
	return func(s *Stats) {
		s.refreshSchedule = schedule
	}
}

// WithAwardsEnabled makes the awards toggle dynamic. When the provider is
// absent or returns false awards are neither resolved nor served.
func WithAwardsEnabled(enabled func() bool) Option {
	return func(s *Stats) {
		s.awardsEnabled = enabled
	}
}

// WithRatingCalculator replaces the default TrueSkill calculator with an
// alternative implementation. Because ratings are rebuilt from scratch on
// every refresh, switching calculators re-bases every player's rating.
func WithRatingCalculator(calculator RatingCalculator) Option {
	return func(s *Stats) {
		if calculator != nil {
			s.calculator = calculator
		}
	}
}

// WithTeamBalancer replaces the default alternating balancer with an
// alternative implementation.
func WithTeamBalancer(balancer TeamBalancer) Option {
	return func(s *Stats) {
		if balancer != nil {
			s.balancer = balancer
		}
	}
}

func (s Stats) Delete(ctx context.Context, demoID int32) error {
	return s.repo.Delete(ctx, demoID)
}

func (s Stats) MatchIDByDemoID(ctx context.Context, demoID int32) (uuid.UUID, error) {
	return s.repo.MatchIDByDemoID(ctx, demoID)
}

type VariantStats struct {
	Rank    uint64
	SteamID steamid.SteamID
	Variant string

	Personaname         string
	AvatarHash          string
	Kills               uint64
	Assists             uint64
	Deaths              uint64
	PostroundKills      uint64
	PostroundAssists    uint64
	PostroundDeaths     uint64
	Damage              uint64
	DamageTaken         uint64
	Dominations         uint64
	Dominated           uint64
	Revenges            uint64
	Revenged            uint64
	Airshots            uint64
	HeadshotKills       uint64
	BackstabKills       uint64
	Headshots           uint64
	Backstabs           uint64
	WasHeadshot         uint64
	WasBackstabbed      uint64
	PreroundHealing     uint64
	Healing             uint64
	PostroundHealing    uint64
	Drops               uint64
	NearFullChargeDeath uint64
	ChargesUber         uint64
	ChargesKritz        uint64
	ChargesVacc         uint64
	ChargesQuickfix     uint64
	Shots               uint64
	Hits                uint64
	ObjectsBuilt        uint64
	ObjectsDestroyed    uint64
	Captures            uint64
	CapturesBlocked     uint64
	Heals               uint64
	Healed              uint64
	CrossbowHeals       uint64
	CrossbowHealing     uint64
	HealOnHit           uint64
	Extinguishes        uint64
	BuildingHealing     uint64
	DroppedUbers        uint64
	Reflects            uint64
	Defenses            uint64
	DirectHits          uint64
	Teleports           uint64
	PushDistance        uint64
	EnvironmentalDeaths uint64
	EnvironmentalKills  uint64
	ObjectPlaced        uint64
	ObjectUpgraded      uint64
	ObjectCarried       uint64
	ObjectDropped       uint64
	ObjectRemoved       uint64
	ObjectDetonated     uint64
	AmmoPacks           uint64
	HealthPacks         uint64
	HealthPackHealing   uint64
}

type OverallStats struct {
	Rank    uint64
	SteamID steamid.SteamID
	Variant string

	MVP                 bool
	TickStart           uint64
	TickEnd             uint64
	Points              uint64
	ConnectionCount     uint64
	BonusPoints         uint64
	Kills               uint64
	Assists             uint64
	Deaths              uint64
	PostroundKills      uint64
	PostroundAssists    uint64
	PostroundDeaths     uint64
	PostroundHealing    uint64
	Healing             uint64
	PreroundHealing     uint64
	Drops               uint64
	NearFullChargeDeath uint64
	ChargesUber         uint64
	ChargesKritz        uint64
	ChargesVacc         uint64
	ChargesQuickfix     uint64
	Damage              uint64
	DamageTaken         uint64
	Dominations         uint64
	Dominated           uint64
	Revenges            uint64
	Revenged            uint64
	Airshots            uint64
	Headshots           uint64
	HeadshotKills       uint64
	Backstabs           uint64
	BackstabKills       uint64
	WasHeadshot         uint64
	WasBackstabbed      uint64
	Shots               uint64
	Hits                uint64
	ScoreboardKills     uint64
	ScoreboardAssists   uint64
	ScoreboardDeaths    uint64
	ScoreboardHealing   uint64
	Suicides            uint64
	Captures            uint64
	CapturesBlocked     uint64
	ScoreboardDamage    uint64
	Extinguishes        uint64
	Ignites             uint64
	ObjectsBuilt        uint64
	ObjectsDestroyed    uint64
	BuildingsBuilt      uint64
	BUildingsDestroyed  uint64
	Heals               uint64
	Healed              uint64
	CrossbowHeals       uint64
	CrossbowHealing     uint64
	HealOnHit           uint64
	BuildingHealing     uint64
	DroppedUbers        uint64
	Reflects            uint64
	Defenses            uint64
	DirectHits          uint64
	Teleports           uint64
	PushDistance        uint64
	EnvironmentalDeaths uint64
	EnvironmentalKills  uint64
	ObjectPlaced        uint64
	ObjectUpgraded      uint64
	ObjectCarried       uint64
	ObjectDropped       uint64
	ObjectRemoved       uint64
	ObjectDetonated     uint64
	AmmoPacks           uint64
	HealthPacks         uint64
	HealthPackHealing   uint64

	Personaname string
	AvatarHash  string
}

func (s Stats) WeaponList(ctx context.Context) ([]string, error) {
	return s.repo.WeaponList(ctx)
}

func (s Stats) OverallLeaders(ctx context.Context, statsBucketID uint32) ([]OverallStats, error) {
	return s.repo.OverallLeaders(ctx, statsBucketID)
}

func (s Stats) ClassLeaders(ctx context.Context, statsBucketID uint32) ([]VariantLeaderboard, error) {
	return s.repo.ClassLeaders(ctx, statsBucketID)
}

func (s Stats) WeaponLeaders(ctx context.Context, statsBucketID uint32) ([]VariantLeaderboard, error) {
	return s.repo.WeaponLeaders(ctx, statsBucketID)
}

func (s Stats) Buckets(ctx context.Context) ([]Bucket, error) {
	return s.repo.Buckets(ctx)
}

func (s Stats) CreateBucket(ctx context.Context, bucketName string) (*Bucket, error) {
	bucketName = strings.TrimSpace(bucketName)
	if bucketName == "" || len(bucketName) > 64 {
		return nil, ErrInvalidBucket
	}

	return s.repo.CreateBucket(ctx, bucketName)
}

func (s Stats) DeleteBucket(ctx context.Context, bucketID int32) error {
	if bucketID <= 0 {
		return ErrInvalidBucket
	}

	return s.repo.DeleteBucket(ctx, bucketID)
}

func (s Stats) SetBucketEnabled(ctx context.Context, bucketID int32, enabled bool) error {
	if bucketID <= 0 {
		return ErrInvalidBucket
	}

	return s.repo.SetBucketEnabled(ctx, bucketID, enabled)
}

func New(repo Repository, maps maps.Maps, options ...Option) Stats {
	stats := Stats{repo: repo, maps: maps, calculator: TrueSkillCalculator{}, balancer: AlternatingBalancer{}, healthRecorder: new(func(error))}

	for _, option := range options {
		option(&stats)
	}

	return stats
}

func (s Stats) StartRefreshHandler(ctx context.Context) error {
	scheduler, err := gocron.NewScheduler()
	if err != nil {
		return errors.Join(err, ErrJob)
	}

	schedule := s.refreshScheduleValue()

	job, err := scheduler.NewJob(gocron.CronJob(schedule, false), gocron.NewTask(s.UpdateDailyViews(ctx)))
	if err != nil {
		return errors.Join(err, ErrJob)
	}

	scheduler.Start()

	slog.Info("Started stats refresh scheduler", slog.String("schedule", schedule))

	// A fresh deployment has no ratings until the first scheduled refresh.
	// Build them in the background so balancing has data immediately.
	go s.bootstrapRatings(ctx)

	// Likewise, a fresh deployment has no awards until the first nightly run,
	// which would leave the awards page empty for up to a day.
	go s.bootstrapAwards(ctx)

	rescheduleTicker := time.NewTicker(30 * time.Second)
	defer rescheduleTicker.Stop()

	for {
		select {
		case <-ctx.Done():
			if errShutdown := scheduler.Shutdown(); errShutdown != nil {
				return errors.Join(errShutdown, ErrJob)
			}

			return nil
		case <-rescheduleTicker.C:
			nextSchedule := s.refreshScheduleValue()
			if nextSchedule == schedule {
				continue
			}

			updatedJob, errUpdate := scheduler.Update(
				job.ID(),
				gocron.CronJob(nextSchedule, false),
				gocron.NewTask(s.UpdateDailyViews(ctx)),
			)
			if errUpdate != nil {
				slog.Error("Failed to reschedule stats refresh",
					slog.String("schedule", nextSchedule),
					slog.String("error", errUpdate.Error()))

				continue
			}

			job = updatedJob
			schedule = nextSchedule

			slog.Info("Rescheduled stats refresh", slog.String("schedule", schedule))
		}
	}
}

// bootstrapRatings runs a full refresh when no ratings exist yet, so a fresh
// deployment does not wait for the nightly job.
func (s Stats) bootstrapRatings(ctx context.Context) {
	count, errCount := s.repo.RatingCount(ctx)
	if errCount != nil {
		slog.Error("Failed to check player ratings", slog.String("error", errCount.Error()))

		return
	}

	if count > 0 {
		return
	}

	slog.Info("No player ratings found, building them now")

	if err := s.RefreshViews(ctx); err != nil {
		slog.Error("Failed to build player ratings", slog.String("error", err.Error()))
	}
}

// bootstrapAwards runs the award pass once when no awards have ever been
// granted. It backfills the recently closed windows rather than only the most
// recent one, so a fresh deployment has something to show on every scope
// instead of an awards page that is empty until the first nightly refresh.
func (s Stats) bootstrapAwards(ctx context.Context) {
	if !s.awardsEnabledValue() {
		return
	}

	count, errCount := s.repo.AwardGrantCount(ctx)
	if errCount != nil {
		slog.Error("Failed to check award grants", slog.String("error", errCount.Error()))

		return
	}

	if count > 0 {
		return
	}

	slog.Info("No player awards found, backfilling them now")

	if _, errAwards := s.resolvePeriods(ctx, backfillPeriods(time.Now())); errAwards != nil {
		slog.Error("Failed to build player awards", slog.String("error", errAwards.Error()))
	}
}

// refreshScheduleValue returns the configured cron expression, falling back to
// the default when no provider is configured or the value is empty.
// awardsEnabledValue reports whether awards are switched on. Awards default to
// disabled so a deployment opts in explicitly.
func (s Stats) awardsEnabledValue() bool {
	if s.awardsEnabled == nil {
		return false
	}

	return s.awardsEnabled()
}

func (s Stats) refreshScheduleValue() string {
	if s.refreshSchedule == nil {
		return DefaultRefreshSchedule
	}

	schedule := strings.TrimSpace(s.refreshSchedule())
	if schedule == "" {
		return DefaultRefreshSchedule
	}

	return schedule
}

// StatViews lists every materialized view backing QueryStats, refreshed by
// the daily job. Keep in sync with database.validViewNames (minus
// stats_weapons_view, which is only refreshed here for convenience).
func StatViews() []string {
	return []string{
		"stats_summary_daily_overall_view",
		"stats_summary_daily_variants_view",
		"stats_summary_weekly_overall_view",
		"stats_summary_weekly_variants_view",
		"stats_summary_monthly_overall_view",
		"stats_summary_monthly_variants_view",
		"stats_summary_yearly_overall_view",
		"stats_summary_yearly_variants_view",
		"stats_summary_alltime_overall_view",  //nolint:misspell // name must match the database view.
		"stats_summary_alltime_variants_view", //nolint:misspell // name must match the database view.
		"stats_map_daily_view",
		"stats_map_daily_player_view",
		"stats_map_alltime_view", //nolint:misspell // name must match the database view.
		"stats_weapons_view",
		"stats_player_rating_view",
	}
}

// UpdateDailyViews returns the nightly job body: refresh every stats view and
// then hand out awards. Awards are chained here rather than given their own
// cron entry so they never rank a stale view, and so an admin-triggered
// RefreshStats RPC does not also run the much heavier award pass.
func (s Stats) UpdateDailyViews(ctx context.Context) func() {
	return func() {
		errRefresh := s.RefreshViews(ctx)
		if s.healthRecorder != nil && *s.healthRecorder != nil {
			(*s.healthRecorder)(errRefresh)
		}

		if errRefresh != nil {
			slog.Error("Failed to refresh views", slog.String("error", errRefresh.Error()))

			// Awards are ranked off the views, so a failed refresh leaves them
			// showing a stale period. Skip rather than grant from old data.
			return
		}

		if !s.awardsEnabledValue() {
			return
		}

		if _, errAwards := s.ResolveAwards(ctx, time.Now()); errAwards != nil {
			slog.Error("Failed to resolve player awards", slog.String("error", errAwards.Error()))
		}
	}
}

// viewRefreshTimeout bounds a full refresh of every stats summary view.
// Refreshing all views, including the all-time and yearly summaries, over a
// large stats database can take many minutes, so this is deliberately
// generous.
const viewRefreshTimeout = 30 * time.Minute

// The process-wide refresh semaphore. REFRESH MATERIALIZED VIEW CONCURRENTLY
// pins a pool connection for the whole statement, so the cap below is derived
// from the pool size: the refreshes may occupy at most half of it, leaving the
// rest for API traffic. The semaphore is shared by every RefreshViews call
// (daily cron job, admin RefreshStats RPC) so overlapping invocations cannot
// stack their concurrent refreshes.
//
//nolint:gochecknoglobals // process-wide state shared by every refresh caller.
var (
	viewRefreshMu    sync.Mutex
	viewRefreshSem   *semaphore.Weighted
	viewRefreshLimit int64
)

// viewRefreshConcurrency returns the maximum number of view refreshes allowed
// to run concurrently across the whole process, derived from the database
// pool size.
func viewRefreshConcurrency(pool *pgxpool.Pool) int64 {
	limit := int64(1)
	if pool != nil {
		limit = int64(pool.Config().MaxConns) / 2
	}
	if limit < 1 {
		limit = 1
	}

	return limit
}

// acquireViewRefreshSlots reserves slots on the process-wide refresh
// semaphore for every view in one acquisition, so a concurrent RefreshViews
// invocation blocks until this one finishes instead of interleaving with it.
func acquireViewRefreshSlots(ctx context.Context, pool *pgxpool.Pool, viewCount int64) (func(), error) {
	limit := viewRefreshConcurrency(pool)

	viewRefreshMu.Lock()
	if viewRefreshSem == nil || viewRefreshLimit < limit {
		viewRefreshSem = semaphore.NewWeighted(limit)
		viewRefreshLimit = limit
	}
	sem := viewRefreshSem
	viewRefreshMu.Unlock()

	perCall := min(limit, viewCount)

	if err := sem.Acquire(ctx, perCall); err != nil {
		return nil, fmt.Errorf("acquiring stats view refresh slots: %w", err)
	}

	return func() { sem.Release(perCall) }, nil
}

// RefreshViews refreshes every stats summary view concurrently. The number of
// concurrent REFRESH MATERIALIZED VIEW statements is capped by the database
// pool size (see acquireViewRefreshSlots) so API traffic is never starved.
// Used by the daily scheduler and the admin RefreshStats RPC.
func (s Stats) RefreshViews(ctx context.Context) error {
	views := StatViews()

	// Wait for refresh slots under the caller's context: a RefreshStats
	// request issued while another refresh is running blocks here until the
	// in-flight refresh finishes, but if the client stops waiting (or the app
	// is shutting down) we abandon the wait instead of holding the request
	// open for up to viewRefreshTimeout.
	release, errSlots := acquireViewRefreshSlots(ctx, s.repo.Pool(), int64(len(views))) //nolint:gosec
	if errSlots != nil {
		return errSlots
	}
	defer release()

	// The refresh itself is long-running and must not be aborted if the
	// caller's context is canceled (e.g. the RefreshStats RPC request context,
	// which a client or proxy cancels when it stops waiting). Detach from that
	// cancellation and bound the work with our own generous timeout so the
	// views are always left fully refreshed.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), viewRefreshTimeout)
	defer cancel()

	var (
		waitGroup sync.WaitGroup
		errMu     sync.Mutex
		firstErr  error
	)

	// Ratings are path dependent and cannot be expressed as an aggregate, so
	// they are rebuilt with a chronological replay before the views exposing
	// them are refreshed. A failure here must not block the other views.
	if err := s.RecalculateRatings(ctx); err != nil {
		slog.Error("Failed to recalculate player ratings", slog.String("error", err.Error()))

		firstErr = fmt.Errorf("recalculate player ratings: %w", err)
	}

	for _, viewName := range views {
		waitGroup.Add(1)
		go func(viewName string) {
			defer waitGroup.Done()

			start := time.Now()
			if err := s.repo.RefreshMaterializedView(ctx, viewName); err != nil {
				errMu.Lock()
				if firstErr == nil {
					firstErr = fmt.Errorf("refresh view %s: %w", viewName, err)
				}
				errMu.Unlock()

				return
			}

			slog.Debug("Refreshed stats view", slog.String("view", viewName), slog.Duration("duration", time.Since(start)))
		}(viewName)
	}

	waitGroup.Wait()

	return firstErr
}

func (s Stats) Bucket(ctx context.Context, bucketID int32) (*Bucket, error) {
	if bucketID <= 0 {
		return nil, ErrInvalidBucket
	}

	return s.repo.GetBucket(ctx, bucketID)
}

func (s Stats) Match(ctx context.Context, matchID uuid.UUID) (*Match, error) {
	return s.repo.Match(ctx, matchID)
}

func (s Stats) MatchesWithPlayer(ctx context.Context, steamID steamid.SteamID) ([]PlayerMatchHistory, error) {
	return s.repo.MatchesWithPlayer(ctx, steamID)
}

type MatchesOpts struct {
	query.Filter

	serverIDs      []int32
	statsBucketID  uint32
	mapID          int32
	startTimeStart time.Time
	startTimeEnd   time.Time
}

func (s Stats) Matches(ctx context.Context, opts MatchesOpts) ([]Match, uint64, error) {
	return s.repo.Matches(ctx, opts)
}

// ValidPlayerCount returns the number of distinct real player SteamIDs
// referenced across all demo rounds, excluding BOTs, HLTV/SourceTV, replays
// and other fake players.
func ValidPlayerCount(demo *demoparse.Demo) int {
	seen := map[steamid.SteamID]struct{}{}

	for _, round := range demo.Rounds {
		for _, player := range round.Players {
			if player.IsFakePlayer || player.IsHlTv || player.IsReplay {
				continue
			}

			sid := steamid.New(player.SteamID)
			if !sid.Valid() {
				continue
			}

			seen[sid] = struct{}{}
		}
	}

	return len(seen)
}

// ValidateDemoForServer applies the demo filters using the server's own
// settings. Servers with speedruns enabled accept demos below the regular
// player floor because their game modes run with far fewer players.
func (s Stats) ValidateDemoForServer(ctx context.Context, serverID int32, demo *demoparse.Demo) error {
	minPlayers, errMinPlayers := s.minPlayersForServer(ctx, serverID)
	if errMinPlayers != nil {
		return errMinPlayers
	}

	return ValidateDemo(demo, minPlayers)
}

// minPlayersForServer returns the player floor for a server: speedrun servers
// only need a single real player, everything else needs MinPlayers.
func (s Stats) minPlayersForServer(ctx context.Context, serverID int32) (int, error) {
	speedrunsEnabled, errSpeedruns := s.repo.ServerSpeedrunsEnabled(ctx, serverID)
	if errSpeedruns != nil {
		return 0, errSpeedruns
	}

	if speedrunsEnabled {
		return MinSpeedrunPlayers, nil
	}

	return MinPlayers, nil
}

// ValidateDemo rejects demos that should never produce a match: fewer than
// minPlayers distinct real players, or a header duration longer than
// MaxMatchDuration. It performs no database access so demo ingestion can call
// it before persisting anything.
func ValidateDemo(demo *demoparse.Demo, minPlayers int) error {
	if numPlayers := ValidPlayerCount(demo); numPlayers < minPlayers {
		return fmt.Errorf("%w: %w: got %d players, need at least %d",
			ErrMatchFiltered, ErrNotEnoughPlayers, numPlayers, minPlayers)
	}

	if duration := time.Duration(demo.Duration * float64(time.Second)); duration > MaxMatchDuration {
		return fmt.Errorf("%w: %w: got %s, max %s",
			ErrMatchFiltered, ErrMatchTooLong, duration, MaxMatchDuration)
	}

	return nil
}

// DemoIsComplete reports whether a parsed demo reached a game-over event.
// Demos with no events at all predate event recording and are treated as
// complete so older demos keep feeding ratings.
func DemoIsComplete(demo *demoparse.Demo) bool {
	if len(demo.Events) == 0 {
		return true
	}
	for _, event := range demo.Events {
		if event.Type == demoparse.MatchEventGameOver {
			return true
		}
	}

	return false
}

func (s Stats) Import(ctx context.Context, serverID int32, demoID int32, demo *demoparse.Demo, timeStart time.Time) (*uuid.UUID, error) {
	if demo.DemoType != demoparse.HL2Demo {
		return nil, fmt.Errorf("%w: invalid demo type", ErrInvalidState)
	}

	if demo.Server == "" {
		return nil, fmt.Errorf("%w: invalid server name", ErrInvalidState)
	}

	if demo.Filename == "" {
		return nil, fmt.Errorf("%w: invalid file name", ErrInvalidState)
	}

	if len(demo.Rounds) == 0 {
		return nil, fmt.Errorf("%w not enough rounds", ErrInvalidState)
	}

	minPlayers, errMinPlayers := s.minPlayersForServer(ctx, serverID)
	if errMinPlayers != nil {
		return nil, errMinPlayers
	}

	if err := ValidateDemo(demo, minPlayers); err != nil {
		return nil, err
	}

	if demo.Map == "" {
		return nil, fmt.Errorf("%w: empty map invalid", ErrInvalidState)
	}

	mapInfo, errMap := s.maps.Get(ctx, demo.Map)
	if errMap != nil {
		return nil, fmt.Errorf("%w: %w", ErrInvalidState, errMap)
	}

	matchID, errMatch := s.repo.CreateMatch(ctx, serverID, demoID, demo, timeStart, mapInfo, nil, DemoIsComplete(demo))
	if errMatch != nil {
		return nil, errMatch
	}

	match, errMatch := s.repo.Match(ctx, matchID)
	if errMatch != nil {
		return nil, errMatch
	}

	if s.notifier != nil && s.matchLogChannelID != "" {
		s.notifier.Send(notification.NewDiscord(s.matchLogChannelID, MatchMessage(*match)))
	}

	if s.matchNotifier != nil {
		s.matchNotifier.NotifyMatch(ctx, match)
	}

	slog.Info("Got match", slog.String("match", match.Hostname))

	return &matchID, nil
}

func (s Stats) Query(ctx context.Context, opts Opts) ([]any, uint64, error) {
	if (opts.Variant == VariantWeapons || opts.Variant == VariantClasses) && opts.VariantKey == "" {
		return nil, 0, fmt.Errorf("%w: variantKey must be set ", rpc.ErrBadRequest)
	}

	return s.repo.Query(ctx, opts)
}

func (s Stats) MyRank(ctx context.Context, opts Opts, steamID steamid.SteamID) (uint64, error) {
	return s.repo.MyRank(ctx, opts, steamID)
}

func (s Stats) MyIndex(ctx context.Context, opts Opts, steamID steamid.SteamID, rank uint64) (uint64, error) {
	return s.repo.MyIndex(ctx, opts, steamID, rank)
}

// PlayerStats returns steamID's rank and core counters for the window
// described by opts. The rank is 0 when the player does not meet the
// leaderboard's minimum sample size.
func (s Stats) PlayerStats(ctx context.Context, opts Opts, steamID steamid.SteamID) (PlayerStatsRow, error) {
	return s.repo.PlayerStats(ctx, opts, steamID)
}
