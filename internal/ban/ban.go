package ban

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"sync"
	"time"

	"github.com/leighmacdonald/gbans/internal/ban/bantype"
	"github.com/leighmacdonald/gbans/internal/ban/reason"
	"github.com/leighmacdonald/gbans/internal/config/link"
	"github.com/leighmacdonald/gbans/internal/database"
	"github.com/leighmacdonald/gbans/internal/datetime"
	"github.com/leighmacdonald/gbans/internal/discord"
	"github.com/leighmacdonald/gbans/internal/domain/person"
	"github.com/leighmacdonald/gbans/internal/httphelper"
	"github.com/leighmacdonald/gbans/internal/notification"
	rolesv1 "github.com/leighmacdonald/gbans/internal/roles/v1"
	"github.com/leighmacdonald/gbans/internal/servers"
	"github.com/leighmacdonald/steamid/v4/steamid"
)

var (
	ErrFetchPerson        = errors.New("failed to fetch/create person")
	ErrInvalidBanOpts     = errors.New("invalid ban options")
	ErrGetBan             = errors.New("failed to load existing ban")
	ErrSaveBan            = errors.New("failed to save ban")
	ErrInvalidBanDuration = errors.New("invalid ban duration")
	ErrDuplicateBan       = errors.New("duplicate ban")
	ErrBanDoesNotExist    = errors.New("ban does not exist")
)

const maxCIDRHosts = 256 * 256

type Config struct {
	sync.RWMutex

	BDEnabled      bool
	ValveEnabled   bool
	AuthorizedKeys string
}

// Origin defines the origin of the ban or action.
type Origin int

const (
	// System is an automatic ban triggered by the service.
	System Origin = iota
	// Bot is a ban using the discord bot interface.
	Bot
	// Web is a ban using the web-ui.
	Web
	// InGame is a ban using the sourcemod plugin.
	InGame
	Reported
)

func (s Origin) String() string {
	switch s {
	case System:
		return "System"
	case Bot:
		return "Bot"
	case Web:
		return "Web"
	case InGame:
		return "In-Game"
	case Reported:
		return "Reported"
	default:
		return "Unknown"
	}
}

const Permanent = "Permanent"

// Opts defines common ban options that apply to all types to varying degrees
// It should not be instantiated directly, but instead use one of the composites that build
// upon it.
type Opts struct {
	TargetID    steamid.SteamID
	SourceID    steamid.SteamID
	ValidUntil  time.Time
	BanType     bantype.Type
	Reason      reason.Reason
	ReasonText  string
	Origin      Origin
	ReportID    *int32
	AnticheatID *int64
	CIDR        *string
	EvadeOk     bool
	Name        string
	DemoID      *int32
	DemoTick    *int32
	Note        string
}

func cidrStr(s *string) string {
	if s == nil {
		return ""
	}

	return *s
}

func (opts *Opts) Validate() error {
	if opts.ValidUntil.Before(time.Now()) {
		return fmt.Errorf("%w: %w", ErrInvalidBanOpts, ErrInvalidBanDuration)
	}

	if opts.Reason == reason.Custom && len(opts.ReasonText) < 3 {
		return fmt.Errorf("%w: Custom reason must be at least 3 characters", ErrInvalidBanOpts)
	}

	if cidrVal := cidrStr(opts.CIDR); cidrVal != "" {
		_, ipnet, errCIDR := net.ParseCIDR(cidrVal)
		if errCIDR != nil {
			return fmt.Errorf("%w: Invalid CIDR", ErrInvalidBanOpts)
		}

		if count := AddressCount(ipnet); count > maxCIDRHosts {
			return fmt.Errorf("%w: Invalid CIDR, too many hosts: %d", ErrInvalidBanOpts, count)
		}
	}

	return nil
}

// AddressCount returns the number of distinct host addresses within the given
// CIDR range.
func AddressCount(network *net.IPNet) uint64 {
	prefixLen, bits := network.Mask.Size()

	return 1 << (uint64(bits) - uint64(prefixLen)) //nolint:gosec
}

type Ban struct {
	// SteamID is the steamID of the banned person
	TargetID steamid.SteamID
	SourceID steamid.SteamID
	BanID    int32
	ReportID *int32
	LastIP   *string
	EvadeOk  bool

	// Reason defines the overall ban classification
	BanType bantype.Type
	// Reason defines the overall ban classification
	Reason reason.Reason
	// ReasonText is returned to the client when kicked trying to join the server
	ReasonText      string
	UnbanReasonText string
	// Note is a supplementary note added by admins that is hidden from normal view
	Note        string
	Origin      Origin
	CIDR        *string
	DemoID      *int32
	AnticheatID *int64
	AppealState AppealState
	// Name is the name at time of banning.
	Name string

	// Deleted is used for soft-deletes
	Deleted   bool
	IsEnabled bool
	// ValidUntil is when the ban will be no longer valid. 0 denotes forever
	ValidUntil time.Time
	CreatedOn  time.Time
	UpdatedOn  time.Time

	SourcePersonaname string
	SourceAvatarhash  string
	TargetPersonaname string
	TargetAvatarhash  string
}

func (b Ban) IsGroup() bool {
	return b.TargetID.Int64() >= int64(steamid.BaseGID)
}

func (b Ban) Path() string {
	return fmt.Sprintf("/ban/%d", b.BanID)
}

func (b Ban) String() string {
	return fmt.Sprintf("SID: %d Origin: %s Reason: %s Type: %v", b.TargetID.Int64(), b.Origin, b.ReasonText, b.BanType)
}

func (b Ban) Expired() bool {
	return time.Now().After(b.ValidUntil)
}

type BansQueryFilter struct {
	httphelper.TargetIDField

	Deleted bool
}

type NewBanMessage struct {
	Message string
}

type RequestUnban struct {
	UnbanReasonText string
}

type QueryOpts struct {
	SourceID steamid.SteamID
	// TargetID can represent a SteamID or a group ID. They both use steamID formats, just in a different numberspace
	TargetID      steamid.SteamID
	GroupsOnly    bool
	BanID         int32
	Deleted       bool
	EvadeOk       bool
	ReportID      int32
	Reasons       []reason.Reason
	Personaname   string
	CIDR          string
	CIDROnly      bool
	IncludeGroups bool
	LatestOnly    bool
	ValidUntil    time.Time
}

type Stats struct {
	BansTotal     int
	BansDay       int
	BansWeek      int
	BansMonth     int
	Bans3Month    int
	Bans6Month    int
	BansYear      int
	BansCIDRTotal int
	AppealsOpen   int
	AppealsClosed int
	FilteredWords int
	ServersAlive  int
	ServersTotal  int
}

type LastIPProvider interface {
	GetPlayerMostRecentIP(ctx context.Context, steamID steamid.SteamID) net.IP
}

// serverMessenger exposes the server operations used when a player is banned.
type serverMessenger interface {
	FindPlayer(opts servers.FindOpts) (servers.FindResult, bool)
	KickAll(ctx context.Context, target steamid.SteamID, reason string) error
	SilenceAll(ctx context.Context, target steamid.SteamID, reason string) error
}

type Bans struct {
	repo          Repository
	persons       person.Provider
	reports       Reports
	notif         notification.Notifier
	logChannelID  string
	kickChannelID string
	owner         steamid.SteamID
	servers       serverMessenger
	ipProvider    LastIPProvider
}

func New(repository Repository, person person.Provider, logChannelID string, kickChannelID string,
	owner steamid.SteamID, reports Reports, notif notification.Notifier, serverState *servers.Servers,
	ipProvider LastIPProvider,
) Bans {
	var messenger serverMessenger
	if serverState != nil {
		messenger = serverState
	}

	return Bans{
		repo:          repository,
		persons:       person,
		reports:       reports,
		notif:         notif,
		logChannelID:  logChannelID,
		owner:         owner,
		kickChannelID: kickChannelID,
		servers:       messenger,
		ipProvider:    ipProvider,
	}
}

func (s Bans) Query(ctx context.Context, opts QueryOpts) ([]Ban, error) {
	return s.repo.Query(ctx, opts)
}

func (s Bans) QueryOne(ctx context.Context, opts QueryOpts) (Ban, error) {
	results, errResults := s.repo.Query(ctx, opts)
	if errResults != nil {
		return Ban{}, errResults
	}

	if len(results) == 0 {
		return Ban{}, ErrBanDoesNotExist
	}

	return results[0], nil
}

func (s Bans) Save(ctx context.Context, ban *Ban) error {
	oldState := Open
	if ban.BanID > 0 {
		existing, errExisting := s.QueryOne(ctx, QueryOpts{
			BanID:      ban.BanID,
			EvadeOk:    true,
			Deleted:    true,
			LatestOnly: true,
		})
		if errExisting != nil {
			slog.Error("Failed to get existing ban", slog.String("error", errExisting.Error()))

			return errExisting
		}

		oldState = existing.AppealState
	}

	if err := s.repo.Save(ctx, ban); err != nil {
		return err
	}

	if oldState != ban.AppealState {
		s.notif.Send(notification.NewSiteGroup(
			[]rolesv1.Permission{rolesv1.Permission_PERMISSION_BAN_READ},
			notification.Info,
			fmt.Sprintf("Ban appeal state changed: %s -> %s", oldState, ban.AppealState),
			link.Path(ban)))

		s.notif.Send(notification.NewSiteUser(
			[]steamid.SteamID{ban.TargetID},
			notification.Info,
			fmt.Sprintf("Your mute/ban appeal status has changed: %s -> %s", oldState, ban.AppealState),
			link.Path(ban)))
	}

	return nil
}

// Create will ban the steam id from all servers. Players are immediately kicked from servers
// once executed. If duration is 0, the value of Config.DefaultExpiration() will be used.
func (s Bans) Create(ctx context.Context, opts Opts) (Ban, error) {
	if errValidate := opts.Validate(); errValidate != nil {
		return Ban{}, errValidate
	}
	var lastIP *string
	if ipAddr := s.ipProvider.GetPlayerMostRecentIP(ctx, opts.TargetID); ipAddr != nil {
		lastIP = new(ipAddr.String())
	}
	newBan := Ban{
		LastIP:      lastIP,
		EvadeOk:     opts.EvadeOk,
		BanType:     opts.BanType,
		Reason:      opts.Reason,
		TargetID:    opts.TargetID,
		SourceID:    opts.SourceID,
		ReportID:    opts.ReportID,
		CIDR:        opts.CIDR,
		ReasonText:  opts.ReasonText,
		Note:        opts.Note,
		Origin:      opts.Origin,
		Name:        opts.Name,
		ValidUntil:  opts.ValidUntil,
		DemoID:      opts.DemoID,
		AnticheatID: opts.AnticheatID,
	}

	author, errAuthor := s.persons.GetOrCreatePersonBySteamID(ctx, opts.SourceID)
	if errAuthor != nil {
		return newBan, errAuthor
	}

	target, errTarget := s.persons.GetOrCreatePersonBySteamID(ctx, opts.TargetID)
	if errTarget != nil {
		return newBan, errTarget
	}

	if errSave := s.repo.Save(ctx, &newBan); errSave != nil {
		return newBan, errors.Join(errSave, ErrSaveBan)
	}

	// Close the report if the ban was attached to one
	if newBan.ReportID != nil {
		if _, errSaveReport := s.reports.SetReportStatus(ctx, *newBan.ReportID, author, RequestReportStatusUpdate{Status: ClosedWithAction}); errSaveReport != nil {
			return newBan, errors.Join(errSaveReport, ErrReportStateUpdate)
		}
	}

	s.sendBanNotification(ctx, newBan, author, target)

	return s.QueryOne(ctx, QueryOpts{BanID: newBan.BanID, EvadeOk: true})
}

func (s Bans) sendBanNotification(ctx context.Context, newBan Ban, author person.Core, target person.Core) {
	expIn := Permanent
	expAt := Permanent

	if newBan.ValidUntil.Year()-time.Now().Year() < 5 {
		expIn = datetime.FmtDuration(newBan.ValidUntil)
		expAt = datetime.FmtTimeShort(newBan.ValidUntil)
	}

	go func() {
		s.notif.Send(notification.NewDiscord(s.logChannelID, createBanResponse(newBan, author, target)))
		s.notif.Send(notification.NewSiteUserWithAuthor(
			[]rolesv1.Permission{rolesv1.Permission_PERMISSION_BAN_READ},
			notification.Info,
			fmt.Sprintf("User banned (steam): %s Duration: %s Author: %s",
				newBan.Name, expIn, author.GetName()),
			link.Path(newBan),
			author,
		))
		s.notif.Send(notification.NewSiteUser(
			[]steamid.SteamID{newBan.TargetID},
			notification.Warn,
			fmt.Sprintf("You have been %s, Reason: %s, Duration: %s, Ends: %s", newBan.BanType, newBan.Reason.String(), expIn, expAt),
			link.Path(newBan),
		))
	}()

	if s.servers == nil {
		return
	}

	// A player can only be connected to one server at a time, but there are many
	// servers they could be on. Broadcast the kick/silence so it reaches whichever
	// server they are actually in, instead of trusting the periodically refreshed
	// status snapshot to locate them.
	serverName := "unknown"
	playerName := newBan.TargetID.String()
	if result, found := s.servers.FindPlayer(servers.FindOpts{SteamID: newBan.TargetID}); found {
		serverName = result.Server.ShortName
		playerName = result.Player.Name
	}

	switch newBan.BanType {
	case bantype.Banned:
		if errKick := s.servers.KickAll(ctx, newBan.TargetID, newBan.Reason.String()); errKick != nil {
			slog.Error("Failed to kick player", slog.String("error", errKick.Error()),
				slog.Int64("sid64", newBan.TargetID.Int64()))
		}
		kickMsg := discord.NewMessage(
			discord.Heading("User Kicked [%s]", serverName),
			discord.BodyColouredText(discord.ColourInfo, fmt.Sprintf("%s — by **[%s](%s)** Steam ID: **%s**",
				playerName, author.GetName(), link.Path(author), strconv.FormatInt(author.SteamID.Int64(), 10))),
			discord.Buttons(
				discord.Link("🔎 View Ban", link.Path(newBan)),
				discord.Link("👤 Author", link.Path(author))))
		s.notif.Send(notification.NewDiscord(s.kickChannelID, kickMsg))
	case bantype.NoComm:
		if errSilence := s.servers.SilenceAll(ctx, newBan.TargetID, newBan.Reason.String()); errSilence != nil {
			slog.Error("Failed to silence player", slog.String("error", errSilence.Error()),
				slog.Int64("sid64", newBan.TargetID.Int64()))
		}
		muteMsg := discord.NewMessage(
			discord.Heading("User Muted [%s]", serverName),
			discord.BodyColouredText(discord.ColourInfo, fmt.Sprintf("%s — by **[%s](%s)** Steam ID: **%s**",
				playerName, author.GetName(), link.Path(author), strconv.FormatInt(author.SteamID.Int64(), 10))),
			discord.Buttons(
				discord.Link("🔎 View Ban", link.Path(newBan)),
				discord.Link("👤 Author", link.Path(author))))
		s.notif.Send(notification.NewDiscord(s.kickChannelID, muteMsg))
	default:
		slog.Error("Unknown ban type")
	}
}

// Unban will set the Current ban to now, making it expired.
// Returns true, nil if the ban exists, and was successfully banned.
// Returns false, nil if the ban does not exist.
func (s Bans) Unban(ctx context.Context, targetSID steamid.SteamID, reason string, author person.BaseUser) (bool, error) {
	playerBan, errGetBan := s.QueryOne(ctx, QueryOpts{TargetID: targetSID, EvadeOk: true})
	if errGetBan != nil {
		if errors.Is(errGetBan, database.ErrNoResult) {
			return false, nil
		}

		return false, errors.Join(errGetBan, ErrGetBan)
	}

	playerBan.Deleted = true
	playerBan.UnbanReasonText = reason

	if errSave := s.repo.Save(ctx, &playerBan); errSave != nil {
		return false, errors.Join(errSave, ErrSaveBan)
	}

	player, err := s.persons.GetOrCreatePersonBySteamID(ctx, targetSID)
	if err != nil {
		return false, errors.Join(err, ErrFetchPerson)
	}

	s.notif.Send(notification.NewDiscord(s.logChannelID, unbanMessage(player, reason, author)))
	s.notif.Send(notification.NewSiteGroupNotificationWithAuthor(
		[]rolesv1.Permission{rolesv1.Permission_PERMISSION_BAN_READ},
		notification.Info,
		fmt.Sprintf("A user has been unbanned: %s, Reason: %s", player.GetName(), reason),
		link.Path(player),
		author,
	))
	s.notif.Send(notification.NewSiteUser(
		[]steamid.SteamID{player.SteamID},
		notification.Info,
		"You have been unmuted/unbanned",
		link.Path(player),
	))

	return true, nil
}

func (s Bans) Delete(ctx context.Context, ban *Ban, hardDelete bool) error {
	return s.repo.Delete(ctx, ban, hardDelete)
}

func (s Bans) Expired(ctx context.Context) ([]Ban, error) {
	return s.repo.Query(ctx, QueryOpts{
		ValidUntil: time.Now(),
	})
}

// CheckEvadeStatus checks if the address matches an existing user who is currently banned already. This
// function will always fail-open and allow players in if an error occurs.
// TODO make the behaviour configurable.
func (s Bans) CheckEvadeStatus(ctx context.Context, steamID steamid.SteamID, address netip.Addr) (bool, error) {
	existing, errMatch := s.QueryOne(ctx, QueryOpts{CIDR: address.String()})
	if errMatch != nil {
		if errors.Is(errMatch, database.ErrNoResult) {
			return false, nil
		}

		return false, errMatch
	}

	if existing.BanType == bantype.NoComm {
		// Currently we do not ban for mute evasion.
		// TODO make this configurable
		return false, errMatch
	}

	existing.Note += " Previous expiry: " + existing.ValidUntil.Format(time.DateTime)
	existing.ValidUntil = time.Now().AddDate(10, 0, 0)

	if errSave := s.Save(ctx, &existing); errSave != nil {
		slog.Error("Could not update previous ban.", slog.String("error", errSave.Error()))

		return false, errSave
	}

	req := Opts{
		SourceID:   s.owner,
		TargetID:   steamID,
		Origin:     System,
		ValidUntil: time.Now().AddDate(10, 0, 0),
		BanType:    bantype.Banned,
		Reason:     reason.Evading,
		Note:       fmt.Sprintf("Connecting from same IP as banned player.\n\nEvasion of: [#%d](%s)", existing.BanID, link.Path(existing)),
	}

	_, errSave := s.Create(ctx, req)
	if errSave != nil {
		if errors.Is(errSave, database.ErrDuplicate) {
			// Already banned
			return true, nil
		}

		slog.Error("Could not save evade ban", slog.String("error", errSave.Error()))

		return false, errSave
	}

	return true, nil
}

func (s Bans) UpdateGroupCache(ctx context.Context) error {
	groups, errGroups := s.Query(ctx, QueryOpts{GroupsOnly: true})
	if errGroups != nil {
		return errGroups
	}

	if err := s.repo.TruncateCache(ctx); err != nil {
		return err
	}

	client := httphelper.NewClient()

	for _, group := range groups {
		listURL := fmt.Sprintf("https://steamcommunity.com/gid/%d/memberslistxml/?xml=1", group.TargetID.Int64())

		req, errReq := http.NewRequestWithContext(ctx, http.MethodGet, listURL, nil)
		if errReq != nil {
			return errors.Join(errReq, httphelper.ErrRequestCreate)
		}

		resp, errResp := client.Do(req)
		if errResp != nil {
			return errors.Join(errResp, httphelper.ErrRequestPerform)
		}

		var list SteamGroupInfo

		decoder := xml.NewDecoder(resp.Body)
		if err := decoder.Decode(&list); err != nil {
			_ = resp.Body.Close()

			return errors.Join(err, httphelper.ErrRequestDecode)
		}

		_ = resp.Body.Close()

		groupID := steamid.New(list.GroupID64)
		if !groupID.Valid() {
			return steamid.ErrInvalidSID
		}

		for _, member := range list.Members.SteamID64 {
			steamID := steamid.New(member)
			if !steamID.Valid() {
				continue
			}

			// Satisfy FK
			if errCreate := s.persons.EnsurePerson(ctx, steamID); errCreate != nil {
				return errCreate
			}
		}

		if err := s.repo.InsertCache(ctx, groupID, list.Members.SteamID64); err != nil {
			return err
		}
	}

	return nil
}

func (s Bans) GetMembersList(ctx context.Context, parentID int64, list *MembersList) error {
	return s.repo.GetMembersList(ctx, parentID, list)
}

func (s Bans) SaveMembersList(ctx context.Context, list *MembersList) error {
	return s.repo.SaveMembersList(ctx, list)
}
