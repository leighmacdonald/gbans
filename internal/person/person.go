package person

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/netip"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/leighmacdonald/gbans/internal/database"
	"github.com/leighmacdonald/gbans/internal/database/query"
	"github.com/leighmacdonald/gbans/internal/domain/person"
	rolesv1 "github.com/leighmacdonald/gbans/internal/roles/v1"
	"github.com/leighmacdonald/gbans/internal/thirdparty"
	steamv1 "github.com/leighmacdonald/gbans/internal/thirdparty/tfapi/steam/v1"
	"github.com/leighmacdonald/gbans/pkg/stringutil"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"golang.org/x/sync/errgroup"
)

var (
	ErrPlayerDoesNotExist        = errors.New("player does not exist")
	ErrDiscordAlreadyLinked      = errors.New("discord account is already linked")
	ErrSteamAPIArgLimit          = errors.New("steam api support a max of 100 steam ids")
	ErrFetchSteamBans            = errors.New("failed to fetch ban status from steam api")
	ErrSteamAPISummaries         = errors.New("failed to fetch player summaries")
	ErrSteamAPI                  = errors.New("steam api requests have errors")
	ErrUpdatePerson              = errors.New("failed to save updated person profile")
	ErrNilPerson                 = errors.New("nil person")
	ErrClientPrefValueTooLong    = errors.New("clientpref value exceeds maximum length")
	ErrClientPrefInvalidValue    = errors.New("clientpref value is invalid for its type")
	ErrClientPrefValueOutOfRange = errors.New("clientpref value is out of range")
)

type SteamMember interface {
	IsMember(steamID steamid.SteamID) (int64, bool)
}

type Query struct {
	query.Filter

	PersonaName          string
	DiscordID            string
	SteamUpdateOlderThan time.Time
	SteamIDs             []string
	VacBans              int32
	GameBans             int32
	AvatarHash           string
	CommunityBanned      *bool
	TimeCreatedAfter     *time.Time
	TimeCreatedBefore    *time.Time
}

// EconBanState  holds the users current economy ban status.
type EconBanState string

// EconBanState values
//
//goland:noinspection ALL
const (
	EconBanNone      EconBanState = "none"
	EconBanProbation EconBanState = "probation"
	EconBanBanned    EconBanState = "banned"
)

type Person struct {
	SteamID           steamid.SteamID
	CreatedOn         time.Time
	UpdatedOn         time.Time
	Muted             bool
	isNew             bool
	DiscordID         string
	PatreonID         string
	IPAddr            netip.Addr
	CommunityBanned   bool
	VACBans           int32
	GameBans          int32
	EconomyBan        EconBanState
	DaysSinceLastBan  int32
	UpdatedOnSteam    time.Time
	AvatarHash        string
	CommentPermission int32
	LastLogoff        *time.Time
	LocCityID         int32
	LocCountryCode    string
	LocStateCode      string
	PersonaName       string
	PersonaState      int32
	PersonaStateFlags int32
	PrimaryClanID     string
	ProfileState      int32
	ProfileURL        string
	RealName          string
	TimeCreated       int64
	VisibilityState   int32
	BanID             int32
	// Permissions is the union of granular permissions granted via role assignments.
	Permissions []rolesv1.Permission
}

func (p Person) ApplySteamInfo(summary *steamv1.PlayerSummary, steamBan *steamv1.SteamBan) Person {
	p.PersonaName = summary.GetPersonaName()
	p.AvatarHash = summary.GetAvatarHash()
	p.LocCityID = summary.GetLocCityId()
	p.LocCountryCode = summary.GetLocCountryCode()
	p.LastLogoff = new(time.Unix(int64(summary.GetLastLogoff()), 0))
	p.LocStateCode = summary.GetLocStateCode()
	p.VisibilityState = summary.GetVisibilityState()
	p.PersonaState = summary.GetPersonaState()
	p.PersonaStateFlags = summary.GetPersonaStateFlags()
	p.PrimaryClanID = summary.GetPrimaryClanId()
	p.ProfileState = summary.GetProfileState()
	p.RealName = summary.GetRealName()
	p.TimeCreated = int64(summary.GetTimeCreated())
	p.CommentPermission = summary.GetCommentPermission()
	p.VACBans = steamBan.GetNumberOfVacBans()
	p.GameBans = steamBan.GetNumberOfGameBans()
	p.DaysSinceLastBan = steamBan.GetDaysSinceLastBan()
	p.CommunityBanned = steamBan.GetCommunityBanned()
	p.EconomyBan = EconBanState(steamBan.GetEconomyBan()) //nolint:gosec
	p.UpdatedOn = time.Now()
	p.UpdatedOnSteam = time.Now()

	return p
}

func (p Person) GetVACBans() int32 {
	return p.VACBans
}

func (p Person) GetGameBans() int32 {
	return p.GameBans
}

func (p Person) GetTimeCreated() time.Time {
	return time.Unix(p.TimeCreated, 0)
}

func (p Person) Avatar() string {
	return p.GetAvatar().Small()
}

func (p Person) AvatarMedium() string {
	return p.GetAvatar().Medium()
}

func (p Person) AvatarFull() string {
	return p.GetAvatar().Full()
}

func (p Person) Profile() string {
	return "https://steamcommunity.com/profiles/" + p.SteamID.String()
}

func (p Person) Expired() bool {
	return p.isNew || time.Since(p.UpdatedOnSteam) > time.Hour*24*30
}

func (p Person) GetDiscordID() string {
	return p.DiscordID
}

func (p Person) GetName() string {
	if p.PersonaName == "" {
		return p.SteamID.String()
	}

	return p.PersonaName
}

func (p Person) GetAvatar() person.Avatar {
	return person.Avatar(p.AvatarHash)
}

func (p Person) GetSteamID() steamid.SteamID {
	return p.SteamID
}

func (p Person) GetSteamIDString() string {
	return p.SteamID.String()
}

func (p Person) GetPermissions() []rolesv1.Permission {
	return p.Permissions
}

func (p Person) Path() string {
	return fmt.Sprintf("/profile/%d", p.SteamID.Int64())
}

// LoggedIn checks for a valid steamID.
func (p Person) LoggedIn() bool {
	return p.SteamID.Valid() && p.SteamID.Int64() > 0
}

func (p Person) Core() person.Core {
	return person.Core{
		SteamID:     p.SteamID,
		Name:        p.GetName(),
		Avatarhash:  p.AvatarHash,
		DiscordID:   p.DiscordID,
		PatreonID:   p.PatreonID,
		VacBans:     p.VACBans,
		GameBans:    p.GameBans,
		TimeCreated: p.CreatedOn,
		BanID:       p.BanID,
		Permissions: p.Permissions,
	}
}

type ProfileResponse struct {
	Player   *Person
	Friends  []*steamv1.SteamFriend
	Settings Settings
}

// New allocates a new default person instance.
func New(sid64 steamid.SteamID) Person {
	curTime := time.Now()

	return Person{
		SteamID:          sid64,
		CreatedOn:        curTime,
		UpdatedOn:        curTime,
		Muted:            false,
		isNew:            true,
		DiscordID:        "",
		CommunityBanned:  false,
		VACBans:          0,
		GameBans:         0,
		EconomyBan:       "none",
		DaysSinceLastBan: 0,
		UpdatedOnSteam:   time.Unix(0, 0),
	}
}

type People []Person

func (p People) ToSteamIDCollection() steamid.Collection {
	collection := make(steamid.Collection, len(p))
	for idx, player := range p {
		collection[idx] = player.SteamID
	}

	return collection
}

func (p People) AsMap() map[steamid.SteamID]Person {
	m := map[steamid.SteamID]Person{}
	for _, player := range p {
		m[player.SteamID] = player
	}

	return m
}

type Settings struct {
	PersonSettingsID     int64
	SteamID              steamid.SteamID
	ForumSignature       string
	ForumProfileMessages bool
	StatsHidden          bool
	MatchNotifications   bool

	CreatedOn time.Time
	UpdatedOn time.Time
}

type SettingsUpdate struct {
	ForumSignature       string
	ForumProfileMessages bool
	StatsHidden          bool
	MatchNotifications   bool
}

// ClientPrefType controls the editor rendered for a SourceMod clientpref.
type ClientPrefType int

const (
	ClientPrefTypeText ClientPrefType = iota
	ClientPrefTypeBoolean
	ClientPrefTypeNumber
)

// ClientPref is a SourceMod clientpref and the current player's cached value.
// Min and Max are the inclusive range enforced on numeric values; zero means
// no bound on that side.
type ClientPref struct {
	CookieID    int32
	Name        string
	Description string
	Access      int32
	Type        ClientPrefType
	Value       string
	Min         int32
	Max         int32
}

// Editable reports whether the logged-in user may change this cookie. Only
// public cookies are editable; protected cookies are read-only and private
// ones are never returned.
func (c ClientPref) Editable() bool {
	return c.Access == 0
}

func clientPrefType(name string) ClientPrefType {
	switch name {
	case "no_motd", "random_team", "random_class", "remember_class", "tf2centerprojectiles", "tfdb_speedhud_pref":
		return ClientPrefTypeBoolean
	case "fov_override":
		return ClientPrefTypeNumber
	default:
		return ClientPrefTypeText
	}
}

// clientPrefBounds returns the inclusive min and max for a numeric
// clientpref. Zero means no bound on that side.
func clientPrefBounds(name string) (int32, int32) {
	switch name {
	case "fov_override":
		return 20, 130
	default:
		return 0, 0
	}
}

type Persons struct {
	repo               Repository
	tfAPI              thirdparty.APIProvider
	knownPersonsMu     *sync.RWMutex
	knownPersons       map[steamid.SteamID]bool
	skipProfileRefresh atomic.Bool
}

// DisableProfileRefresh stops refreshing stored profile data from Steam when
// a person is ensured or fetched. Bulk imports use this to avoid thousands of
// serial Steam API round-trips; the data refreshes on the person's next login.
func (u *Persons) DisableProfileRefresh() {
	u.skipProfileRefresh.Store(true)
}

func NewPersons(repository Repository, tfAPI thirdparty.APIProvider) *Persons {
	return &Persons{repo: repository, tfAPI: tfAPI, knownPersons: map[steamid.SteamID]bool{}, knownPersonsMu: &sync.RWMutex{}}
}

func (u *Persons) QueryProfile(ctx context.Context, query string) (ProfileResponse, error) {
	var resp ProfileResponse

	sid, errResolveSID64 := steamid.Resolve(ctx, query)
	if errResolveSID64 != nil {
		return resp, steamid.ErrInvalidSID
	}

	if err := u.EnsurePerson(ctx, sid); err != nil {
		return resp, err
	}

	player, errGetProfile := u.BySteamID(ctx, sid)
	if errGetProfile != nil {
		return resp, errGetProfile
	}

	if player.Expired() {
		if err := UpdatePlayerSummary(ctx, &player, u.tfAPI); err != nil {
			slog.Warn("Failed to update player summary", slog.String("error", err.Error()))
			player.UpdatedOnSteam = time.Now()
		}
		if errSave := u.Save(ctx, &player); errSave != nil {
			slog.Error("Failed to save person summary", slog.String("error", errSave.Error()))
		}
	}

	// friendList, errFetchFriends := u.tfAPI.Friends(ctx, player.SteamID)
	// if errFetchFriends == nil {
	// 	resp.Friends = friendList
	// }

	resp.Player = &player

	settings, err := u.GetPersonSettings(ctx, sid)
	if err != nil {
		return resp, err
	}

	resp.Settings = settings

	return resp, nil
}

func (u *Persons) UpdateProfiles(ctx context.Context, _ pgx.Tx, people People) (int, error) {
	if len(people) > 100 {
		return 0, ErrSteamAPIArgLimit
	}

	var (
		banStates           []*steamv1.SteamBan
		summaries           []*steamv1.PlayerSummary
		steamIDs            = people.ToSteamIDCollection()
		errGroup, cancelCtx = errgroup.WithContext(ctx)
	)

	errGroup.Go(func() error {
		newBanStates, errBans := FetchPlayerBans(cancelCtx, u.tfAPI, steamIDs)
		if errBans != nil {
			return errors.Join(errBans, ErrFetchSteamBans)
		}

		banStates = newBanStates

		return nil
	})

	errGroup.Go(func() error {
		newSummaries, errSummaries := u.tfAPI.Summaries(ctx, steamIDs)
		if errSummaries != nil {
			return errors.Join(errSummaries, ErrSteamAPISummaries)
		}

		summaries = newSummaries

		return nil
	})

	if errFetch := errGroup.Wait(); errFetch != nil {
		return 0, errors.Join(errFetch, ErrSteamAPI)
	}

	for _, player := range people {
		player.isNew = false
		player.UpdatedOnSteam = time.Now()

		for _, newSummary := range summaries {
			summary := newSummary
			if player.SteamID.String() != summary.GetSteamId() {
				continue
			}

			player.AvatarHash = summary.GetAvatarHash()
			player.CommentPermission = summary.GetCommentPermission()
			player.LastLogoff = new(time.Unix(int64(summary.GetLastLogoff()), 0))
			player.LocCityID = summary.GetLocCityId()
			player.LocCountryCode = summary.GetLocCountryCode()
			player.LocStateCode = summary.GetLocStateCode()
			player.PersonaName = summary.GetPersonaName()
			player.PersonaState = summary.GetPersonaState()
			player.PersonaStateFlags = summary.GetPersonaStateFlags()
			player.PrimaryClanID = summary.GetPrimaryClanId()
			player.ProfileState = summary.GetProfileState()
			player.ProfileURL = summary.GetProfileUrl()
			player.RealName = summary.GetRealName()
			player.TimeCreated = int64(summary.GetTimeCreated())
			player.VisibilityState = summary.GetVisibilityState()

			break
		}

		for _, banState := range banStates {
			if player.SteamID.String() != banState.GetSteamId() {
				continue
			}

			player.CommunityBanned = banState.GetCommunityBanned()
			player.VACBans = banState.GetNumberOfVacBans()
			player.GameBans = banState.GetNumberOfGameBans()
			player.EconomyBan = EconBanState(banState.GetEconomyBan())
			player.CommunityBanned = banState.GetCommunityBanned()
			player.DaysSinceLastBan = banState.GetDaysSinceLastBan()
		}

		if errSavePerson := u.repo.Save(ctx, &player); errSavePerson != nil {
			return 0, errors.Join(errSavePerson, ErrUpdatePerson)
		}
	}

	return len(people), nil
}

// SetSteam is used to associate a discord user with either steam id. This is used
// instead of requiring users to link their steam account to discord itself. It also
// means the discord does not require more privileged intents.
func (u *Persons) SetSteam(ctx context.Context, sid64 steamid.SteamID, discordID string) error {
	if !sid64.Valid() {
		return steamid.ErrInvalidSID
	}

	newPerson, errGetPerson := u.BySteamID(ctx, sid64)
	if errGetPerson != nil {
		return errGetPerson
	}

	if newPerson.DiscordID != "" {
		return ErrDiscordAlreadyLinked
	}

	newPerson.DiscordID = discordID
	if errSavePerson := u.Save(ctx, &newPerson); errSavePerson != nil {
		return errors.Join(errSavePerson, database.ErrSaveChanges)
	}

	slog.Info("Discord steamid set", slog.Int64("sid64", sid64.Int64()), slog.String("discordId", discordID))

	return nil
}

func (u *Persons) BySteamID(ctx context.Context, steamID steamid.SteamID) (Person, error) {
	return u.getFirst(ctx, Query{SteamIDs: []string{steamID.String()}})
}

func (u *Persons) Drop(ctx context.Context, steamID steamid.SteamID) error {
	return u.repo.DropPerson(ctx, steamID)
}

func (u *Persons) Save(ctx context.Context, person *Person) error {
	if person == nil {
		return ErrNilPerson
	}

	return u.repo.Save(ctx, person)
}

func (u *Persons) BySteamIDs(ctx context.Context, steamIDs steamid.Collection) (People, error) {
	people, _, err := u.repo.Query(ctx, Query{SteamIDs: steamIDs.ToStringSlice()})
	if err != nil {
		return nil, err
	}

	return people, nil
}

func (u *Persons) GetPeople(ctx context.Context, filter Query) (People, uint64, error) {
	if (filter.TimeCreatedAfter != nil && filter.TimeCreatedBefore != nil) &&
		(filter.TimeCreatedAfter.Before(*filter.TimeCreatedBefore) || filter.TimeCreatedBefore.After(*filter.TimeCreatedAfter)) {
		filter.TimeCreatedAfter, filter.TimeCreatedBefore = filter.TimeCreatedBefore, filter.TimeCreatedAfter
	}

	return u.repo.Query(ctx, filter)
}

func (u *Persons) GetOrCreatePersonBySteamID(ctx context.Context, sid64 steamid.SteamID) (person.Core, error) {
	return u.getOrCreatePerson(ctx, sid64, false)
}

// RefreshFromSteam ensures the person exists and always refreshes the stored
// profile summary from Steam, regardless of staleness. It is used on login so
// the user's name, avatar and ban state are current. A Steam API failure is
// logged and the cached profile is returned, so login never fails just
// because Steam is unreachable.
func (u *Persons) RefreshFromSteam(ctx context.Context, sid64 steamid.SteamID) (person.Core, error) {
	return u.getOrCreatePerson(ctx, sid64, true)
}

func (u *Persons) getOrCreatePerson(
	ctx context.Context,
	sid64 steamid.SteamID,
	forceRefresh bool,
) (person.Core, error) {
	fetchedPerson, errGetPerson := u.BySteamID(ctx, sid64)
	if errGetPerson != nil {
		if !errors.Is(errGetPerson, ErrPlayerDoesNotExist) {
			// Continuing with the zero-value Person would send an invalid
			// steam id ("0") to the Steam API and return a bogus profile.
			return person.Core{}, fmt.Errorf("failed to fetch person %s: %w", sid64.String(), errGetPerson)
		}

		fetchedPerson = New(sid64)
		if err := u.repo.Save(ctx, &fetchedPerson); err != nil {
			return person.Core{}, err
		}
	}

	if (forceRefresh || fetchedPerson.Expired()) && !u.skipProfileRefresh.Load() {
		if errUpdate := u.updatePerson(ctx, &fetchedPerson); errUpdate != nil {
			slog.Error("Failed to update steam profile data", slog.String("steamid", sid64.String()),
				slog.String("error", errUpdate.Error()))
		}
	}

	return person.Core{
		SteamID:     fetchedPerson.SteamID,
		Name:        fetchedPerson.PersonaName,
		Avatarhash:  fetchedPerson.AvatarHash,
		DiscordID:   fetchedPerson.DiscordID,
		PatreonID:   fetchedPerson.PatreonID,
		GameBans:    fetchedPerson.GameBans,
		VacBans:     fetchedPerson.VACBans,
		TimeCreated: time.Unix(fetchedPerson.TimeCreated, 0),
		BanID:       fetchedPerson.BanID,
	}, nil
}

func (u *Persons) updatePerson(ctx context.Context, person *Person) error {
	if u.tfAPI == nil {
		return nil
	}

	if !person.SteamID.Valid() {
		return fmt.Errorf("%w: invalid steam id %s", ErrSteamUpdate, person.SteamID.String())
	}

	summaries, errSummaries := u.tfAPI.Summaries(ctx, []steamid.SteamID{person.SteamID})
	if errSummaries != nil {
		return errSummaries
	}

	if len(summaries) != 1 {
		return ErrSteamUpdate
	}

	vacInfo, errVacInfo := u.tfAPI.SteamBans(ctx, []steamid.SteamID{person.SteamID})
	if errVacInfo != nil {
		return errVacInfo
	}

	if len(vacInfo) != 1 {
		return ErrSteamUpdate
	}

	*person = person.ApplySteamInfo(summaries[0], vacInfo[0])

	return u.Save(ctx, person)
}

func (u *Persons) getFirst(ctx context.Context, query Query) (Person, error) {
	people, _, errPeople := u.repo.Query(ctx, query)
	if errPeople != nil {
		return Person{}, errPeople
	}

	if len(people) != 1 {
		return Person{}, ErrPlayerDoesNotExist
	}

	player := people[0]
	if player.Expired() && !u.skipProfileRefresh.Load() {
		if errGetProfile := UpdatePlayerSummary(ctx, &player, u.tfAPI); errGetProfile != nil {
			slog.Warn("Failed to update player summary for expired player", slog.String("error", errGetProfile.Error()))
		}
	}

	return player, nil
}

func (u *Persons) GetPersonByDiscordID(ctx context.Context, discordID string) (person.Core, error) {
	fetchedPerson, errGetPerson := u.getFirst(ctx, Query{DiscordID: discordID})
	if errGetPerson != nil {
		return person.Core{}, errGetPerson
	}

	return person.Core{
		SteamID:     fetchedPerson.SteamID,
		Name:        fetchedPerson.PersonaName,
		Avatarhash:  fetchedPerson.AvatarHash,
		PatreonID:   fetchedPerson.PatreonID,
		GameBans:    fetchedPerson.GameBans,
		VacBans:     fetchedPerson.VACBans,
		TimeCreated: time.Unix(fetchedPerson.TimeCreated, 0),
		DiscordID:   fetchedPerson.DiscordID,
		BanID:       fetchedPerson.BanID,
	}, nil
}

func (u *Persons) GetExpiredProfiles(ctx context.Context, limit uint64) ([]Person, uint64, error) {
	return u.repo.Query(ctx, Query{
		Limit:                limit,
		SteamUpdateOlderThan: time.Now().AddDate(0, 0, -30),
	})
}

func (u *Persons) GetPersonSettings(ctx context.Context, steamID steamid.SteamID) (Settings, error) {
	settings, errSettings := u.repo.Settings(ctx, steamID)
	if errSettings != nil {
		if !errors.Is(errSettings, database.ErrNoResult) {
			return settings, errSettings
		}

		return Settings{
			SteamID:   steamID,
			CreatedOn: time.Now(),
			UpdatedOn: time.Now(),
		}, nil
	}

	return settings, nil
}

func (u *Persons) SavePersonSettings(ctx context.Context, user person.BaseUser, update SettingsUpdate) (Settings, error) {
	settings, err := u.GetPersonSettings(ctx, user.GetSteamID())
	if err != nil {
		return settings, err
	}

	settings.ForumProfileMessages = update.ForumProfileMessages
	settings.StatsHidden = update.StatsHidden
	settings.MatchNotifications = update.MatchNotifications
	settings.ForumSignature = stringutil.SanitizeMarkdown(update.ForumSignature)

	if errSave := u.repo.SaveSettings(ctx, &settings); errSave != nil {
		return settings, errSave
	}

	return settings, nil
}

func (u *Persons) ClientPrefsEnabled() bool {
	return u.repo.clientPrefsEnabled
}

func (u *Persons) GetPersonClientPrefs(ctx context.Context, steamID steamid.SteamID) ([]ClientPref, error) {
	return u.repo.ClientPrefs(ctx, steamID)
}

func (u *Persons) SavePersonClientPrefs(ctx context.Context, steamID steamid.SteamID, values map[string]string) error {
	return u.repo.SaveClientPrefs(ctx, steamID, values)
}

func (u *Persons) EnsurePerson(ctx context.Context, steamID steamid.SteamID) error {
	u.knownPersonsMu.RLock()
	_, exists := u.knownPersons[steamID]
	if exists {
		u.knownPersonsMu.RUnlock()

		return nil
	}
	u.knownPersonsMu.RUnlock()

	if _, err := u.GetOrCreatePersonBySteamID(ctx, steamID); err != nil {
		return err
	}

	u.knownPersonsMu.Lock()
	u.knownPersons[steamID] = true
	u.knownPersonsMu.Unlock()

	return nil
}
