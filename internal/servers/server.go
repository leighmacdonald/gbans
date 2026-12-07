package servers

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/leighmacdonald/gbans/internal/config/link"
	"github.com/leighmacdonald/gbans/internal/log"
	"github.com/leighmacdonald/gbans/pkg/stringutil"
	"github.com/leighmacdonald/rcon/rcon"
	"github.com/leighmacdonald/steamid/v4/extra"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"golang.org/x/sync/errgroup"
)

var (
	maxPlayersRx = regexp.MustCompile(`^"sv_visiblemaxplayers" = "(\d{1,2})"\s`)
	playersRx    = regexp.MustCompile(`players\s: (\d+)\s+humans,\s+(\d+)\s+bots\s\((\d+)\s+max`)
	sourceTVRx   = regexp.MustCompile(`(?m)^sourcetv\s*:`)
)

func sanitizeRCONArg(arg string) string {
	arg = strings.ReplaceAll(arg, `\`, `\\`)
	arg = strings.ReplaceAll(arg, `"`, `\"`)

	return arg
}

// SafeServer provides a server struct stripped of any sensitive info suitable for public-facing
// services.
type SafeServer struct {
	ServerID          int32
	Host              string
	Port              uint16
	IP                string
	Name              string
	NameShort         string
	Region            string
	CC                string
	Players           int32
	MaxPlayers        int32
	MaxPlayersVisible int32
	Bots              int32
	Map               string
	GameTypes         []string
	Latitude          float32
	Longitude         float32
	Distance          float32
	Humans            int32
	Tags              []string
	StatsBucketID     int32
	EnableSpeedruns   bool
	SpeedrunCategory  string
}

func (s SafeServer) Addr() string {
	return fmt.Sprintf("%s:%d", s.Host, s.Port)
}

func (s SafeServer) Connect() string {
	return link.Raw(fmt.Sprintf("/connect/%d", s.ServerID))
}

func (s SafeServer) MaxPlayerDisplay() int32 {
	if s.MaxPlayersVisible > 0 {
		return s.MaxPlayersVisible
	}

	return s.MaxPlayers
}

type Server struct {
	*sync.RWMutex

	// Auto generated id
	ServerID int32
	// ShortName is a short reference name for the server eg: us-1
	// This is used as a unique identifier for servers and is used for many different things such as paths,
	// so it's best to keep it short and without whitespace.
	ShortName string
	// Name holds a default hostname. But its replaced with any updated title as they come in.
	Name string
	// Address is the ip of the server
	Address string
	// Internal/VPN network. When defined it's used for things like pulling demos over ssh.
	AddressInternal string
	SDREnabled      bool
	// Port is the port of the server
	Port uint16
	// RCON is the RCON password for the server
	RCON          string
	ReservedSlots int32 // TODO remove and ignore
	// Password is what the sourcemod plugin on each server uses to generate a token to make authenticated calls.
	// This is *NOT* the general game server password (sv_password)
	Password string
	// STVPassword is the optional password used to connect to the server's SourceTV broadcast.
	STVPassword string
	IsEnabled   bool
	Deleted     bool
	Region      string
	// CC is the 2 letter country code. Used for flags emojis.
	CC string
	// Physical Latitude location
	Latitude float32
	// Physical Longitude location
	Longitude float32
	// LogSecret is a unique integer used to "authenticate" UDP log packets.
	LogSecret        uint32
	EnableStats      bool
	StatsBucketID    *int32
	EnableSpeedruns  bool
	SpeedrunCategory string
	// TokenCreatedOn is set when changing the token
	TokenCreatedOn time.Time
	CreatedOn      time.Time
	UpdatedOn      time.Time
	// DiscordSeedRoleIDs stores the discord role IDs for those who which to be notified of seed requests.
	DiscordSeedRoleIDs   []string //nolint:tagliatelle
	DiscordSeedChannelID string
	// IP is distinct from Address as it can only contain a real IP and not DNS name like Address.
	IP net.IP
	// IPInternal works identical to IP except it uses the internal/VPN address from AddressInternal.
	// This is never exposed to client facing systems and is meant for when you want to communicate over
	// a VPN to the RCOn port instead of having it exposed publicly.
	IPInternal net.IP

	lastMaxPlayersUpdate        time.Time
	lastMaxVisiblePlayersUpdate time.Time
	rconRecorder                rconRecorder

	// state holds all information we know about the current dynamic game state of the server.
	state *state
}

func NewServer(shortName string, address string, port uint16) Server {
	return Server{
		RWMutex:            &sync.RWMutex{},
		state:              &state{Rules: map[string]string{}},
		ShortName:          shortName,
		Address:            address,
		Port:               port,
		RCON:               stringutil.SecureRandomString(10),
		ReservedSlots:      0,
		Password:           stringutil.SecureRandomString(10),
		IsEnabled:          true,
		EnableStats:        true,
		SpeedrunCategory:   "",
		TokenCreatedOn:     time.Unix(0, 0),
		CreatedOn:          time.Now(),
		UpdatedOn:          time.Now(),
		DiscordSeedRoleIDs: []string{},
	}
}

// snapshot returns a copy of the server's static config and dynamic state. The caller must hold
// the server's read lock.
func (s *Server) snapshot() SafeServer {
	return SafeServer{
		Host:              s.Address,
		Port:              s.Port,
		IP:                s.IP.String(),
		Name:              s.Name,
		NameShort:         s.ShortName,
		Region:            s.Region,
		CC:                s.CC,
		ServerID:          s.ServerID,
		Players:           s.state.PlayerCount,
		MaxPlayers:        s.state.MaxPlayers,
		MaxPlayersVisible: s.state.MaxPlayersVisible,
		Bots:              s.state.Bots,
		Humans:            s.state.Humans,
		Map:               s.state.Map,
		Tags:              s.state.Tags,
		GameTypes:         []string{},
		Latitude:          s.Latitude,
		Longitude:         s.Longitude,
		EnableSpeedruns:   s.EnableSpeedruns,
		SpeedrunCategory:  s.SpeedrunCategory,
	}
}

func (s *Server) resolveAll() error {
	waitGroup := errgroup.Group{}
	waitGroup.Go(s.resolveIP)
	waitGroup.Go(s.resolveIPInternal)

	if err := waitGroup.Wait(); err != nil {
		return fmt.Errorf("%w: %w", ErrResolveIP, err)
	}

	return nil
}

func (s *Server) resolveIP() error {
	// Future: Make sure this is able to keep up with SDR changes.
	s.Lock()
	defer s.Unlock()

	if s.IP != nil {
		return nil
	}

	ipAddr := net.ParseIP(s.Address)
	if ipAddr == nil {
		ctx, cancel := context.WithTimeout(context.Background(), dnsResolveTimeout)
		defer cancel()

		ipAddr = resolveIP(ctx, s.Address)
	}

	if ipAddr == nil {
		return ErrResolveIP
	}

	s.IP = ipAddr

	return nil
}

func (s *Server) resolveIPInternal() error {
	s.RLock()
	if s.AddressInternal == "" || s.IPInternal != nil {
		s.RUnlock()

		return nil
	}

	ipAddr := net.ParseIP(s.AddressInternal)
	if ipAddr == nil {
		ctx, cancel := context.WithTimeout(context.Background(), dnsResolveTimeout)
		defer cancel()

		ipAddr = resolveIP(ctx, s.AddressInternal)
	}
	if ipAddr == nil {
		s.RUnlock()

		return ErrResolveIP
	}
	s.RUnlock()

	s.Lock()
	s.IPInternal = ipAddr
	s.Unlock()

	return nil
}

func (s *Server) LogAddressAdd(ctx context.Context, logAddress string) error {
	slog.Debug("Adding logaddress", slog.String("address", logAddress))

	return s.ExecDiscardF(ctx, "logaddress_add %s", logAddress)
}

func (s *Server) LogAddressDel(ctx context.Context, logAddress string) error {
	return s.ExecDiscardF(ctx, "logaddress_del %s", logAddress)
}

type SayOpts struct {
	Type    SayType
	Message string
	Targets []steamid.SteamID
	Colour  SayColour
}

func (s *Server) Say(ctx context.Context, opts SayOpts) error {
	switch opts.Type {
	case Say:
		return s.ExecDiscardF(ctx, "sm_say %s", opts.Message)
	case CSay:
		return s.ExecDiscardF(ctx, "sm_csay %s", opts.Message)
	case TSay:
		return s.ExecDiscardF(ctx, `sm_tsay "%s" "%s"`, opts.Colour, opts.Message)
	case PSay:
		if len(opts.Targets) == 0 || len(opts.Targets) > 100 {
			return fmt.Errorf("%w: invalid steamid count for psay", ErrExecRCON)
		}
		for _, target := range opts.Targets {
			if err := s.ExecDiscardF(ctx, `sm_psay "#%s" "%s"`, target.Steam(false), opts.Message); err != nil {
				return err
			}
		}
	default:
		return fmt.Errorf("%w: invalid say type", ErrExecRCON)
	}

	return nil
}

func (s *Server) ExecDiscardF(ctx context.Context, command string, args ...any) error {
	return s.ExecDiscard(ctx, fmt.Sprintf(command, args...))
}

func (s *Server) ExecDiscard(ctx context.Context, command string) error {
	resp, err := s.Exec(ctx, command)
	if err != nil {
		return err
	}
	if resp != "" {
		slog.Debug("RCON Response", slog.String("command", command), slog.String("resp", resp))
	}

	return nil
}

func (s *Server) ExecF(ctx context.Context, command string, args ...any) (string, error) {
	return s.Exec(ctx, fmt.Sprintf(command, args...))
}

func (s *Server) Exec(ctx context.Context, command string) (string, error) {
	if command == "" {
		return "", fmt.Errorf("%w: empty command", ErrExecRCON)
	}

	s.RLock()
	disabled := s.Deleted || !s.IsEnabled
	addr := s.Addr()
	passwd := s.RCON
	s.RUnlock()

	if disabled {
		return "", fmt.Errorf("%w: %w", ErrExecRCON, ErrServerDisabled)
	}

	conn, errConn := rcon.Dial(ctx, addr, passwd, serverQueryTimeout)
	if errConn != nil {
		s.recordRCON(errConn)

		return "", fmt.Errorf("%w: %w", ErrExecRCON, errConn)
	}
	defer log.Closer(conn)

	resp, errExec := conn.Exec(command)
	s.recordRCON(errExec)
	if errExec != nil {
		return "", fmt.Errorf("%w: %w", ErrExecRCON, errExec)
	}

	return resp, nil
}

// Kick will kick the steam id from whatever server it is connected to.
func (s *Server) Kick(ctx context.Context, target steamid.SteamID, reason string) error {
	if !target.Valid() {
		return steamid.ErrInvalidSID
	}

	return s.ExecDiscardF(ctx, `sm_kick "#%s" "%s"`, target.Steam(false), sanitizeRCONArg(reason))
}

// KickPlayerID will kick the steam id from whatever server it is connected to.
func (s *Server) KickPlayerID(ctx context.Context, targetPlayerID int, reason string) error {
	return s.ExecDiscardF(ctx, `sm_kick #%d "%s"`, targetPlayerID, sanitizeRCONArg(reason))
}

// Silence will gag & mute a player.
func (s *Server) Silence(ctx context.Context, target steamid.SteamID, reason string) error {
	if !target.Valid() {
		return steamid.ErrInvalidSID
	}

	return s.ExecDiscardF(ctx, `sm_silence "#%s" "%s"`, target.Steam(false), sanitizeRCONArg(reason))
}

func (s *Server) Addr() string {
	return fmt.Sprintf("%s:%d", s.AddrInternalOrDefault(), s.Port)
}

func (s *Server) AddrInternalOrDefault() string {
	if s.AddressInternal != "" {
		return s.AddressInternal
	}

	return s.Address
}

func (s *Server) Slots(statusSlots int32) int32 {
	return statusSlots - s.ReservedSlots
}

func (s *Server) Connect() string {
	return link.Raw(fmt.Sprintf("/connect/%d", s.ServerID))
}

func (s *Server) SteamLink() string {
	ipAddr, err := net.ResolveIPAddr("ip4", s.Address)
	if err != nil {
		slog.Error("Failed to resolve ip4", slog.String("error", err.Error()))

		return fmt.Sprintf("steam://run/440//+connect %s:%d", s.Address, s.Port)
	}

	return fmt.Sprintf("steam://run/440//+connect %s:%d", ipAddr.String(), s.Port)
}

// parseStatusResponse parses the `status` command output. Bots are not included in the parsed
// player list, so the totals reported by the status header are used for the player count.
func parseStatusResponse(statusResp string) (Status, error) {
	pStatus, errParse := extra.ParseStatus(statusResp, true)
	if errParse != nil {
		return Status{}, errors.Join(errParse, ErrStatusParse)
	}

	status := Status{Status: pStatus}

	matches := playersRx.FindStringSubmatch(statusResp)
	if len(matches) == 0 {
		return status, nil
	}

	humans, errHumans := strconv.Atoi(matches[1])
	if errHumans != nil {
		return Status{}, ErrStatusParse
	}

	status.Humans = humans

	botsParsed, errBots := strconv.ParseInt(matches[2], 10, 32)
	if errBots != nil {
		return Status{}, ErrStatusParse
	}

	status.Bots = int(int32(botsParsed))

	maxPlayers, errMaxPlayers := strconv.Atoi(matches[3])
	if errMaxPlayers != nil {
		return Status{}, ErrStatusParse
	}

	status.PlayersMax = maxPlayers

	if sourceTVRx.MatchString(statusResp) {
		// SourceTV occupies one of the client slots and is reported as a bot, it is not a player.
		if status.Bots > 0 {
			status.Bots--
		}

		if status.PlayersMax > 0 {
			status.PlayersMax--
		}
	}

	status.PlayersCount = status.Humans + status.Bots

	return status, nil
}

func (s *Server) updateStatus(ctx context.Context) error {
	statusResp, errStatus := s.ExecF(ctx, "status")
	if errStatus != nil {
		return errStatus
	}

	status, errParse := parseStatusResponse(statusResp)
	if errParse != nil {
		return errParse
	}

	s.Lock()
	defer s.Unlock()

	s.state.LastUpdate = time.Now()
	s.state.PlayerCount = int32(status.PlayersCount) //nolint:gosec
	s.state.Bots = int32(status.Bots)                //nolint:gosec
	players := make([]*Player, len(status.Players))
	for index, player := range status.Players {
		players[index] = &Player{
			UserID:        player.UserID,
			Name:          player.Name,
			SID:           player.SID,
			ConnectedTime: player.ConnectedTime,
			Ping:          player.Ping,
			Loss:          player.Loss,
			State:         player.State,
			IP:            player.IP,
			Port:          player.Port,
		}
	}
	s.state.Players = players
	if s.state.MaxPlayers == 0 && status.PlayersMax > 0 {
		// Prefer the sv_visiblemaxplayers value
		s.state.MaxPlayers = int32(status.PlayersMax) //nolint:gosec
	}
	s.state.Map = status.Map
	s.state.IP = status.IPInfo.FakeIP
	s.state.IPPublic = status.IPInfo.PublicIP
	s.state.Port = uint16(status.IPInfo.FakePort)         //nolint:gosec
	s.state.PortPublic = uint16(status.IPInfo.PublicPort) //nolint:gosec
	s.state.Tags = status.Tags
	s.state.Edicts = status.Edicts
	s.state.Hostname = status.ServerName
	s.state.Humans = int32(status.Humans) //nolint:gosec
	s.state.Version = status.Version
	s.state.STVIP = status.IPInfo.SourceTVIP
	s.state.STVPort = uint16(status.IPInfo.SourceTVFPort) //nolint:gosec
	if status.ServerName != "" {
		s.Name = status.ServerName
	}

	return nil
}

func (s *Server) updateMaxVisiblePlayers(ctx context.Context) error {
	maxPlayersResp, errMaxPlayers := s.ExecF(ctx, "sv_visiblemaxplayers")
	if errMaxPlayers != nil {
		return errMaxPlayers
	}

	matches := maxPlayersRx.FindStringSubmatch(maxPlayersResp)
	if matches == nil || len(matches) != 2 {
		return ErrMaxPlayerParse
	}

	maxPlayers, errCast := strconv.ParseInt(matches[1], 10, 32)
	if errCast != nil {
		return errors.Join(errCast, ErrMaxPlayerIntParse)
	}

	if maxPlayers > maxPlayersSupported {
		maxPlayers = -1
	}

	s.Lock()
	if maxPlayers > 0 {
		s.state.MaxPlayersVisible = int32(maxPlayers)
	}
	s.lastMaxVisiblePlayersUpdate = time.Now()
	s.Unlock()

	return nil
}

func (s *Server) updateState(ctx context.Context) error {
	s.RLock()
	if s.Deleted || !s.IsEnabled {
		s.RUnlock()

		return nil
	}
	lastPlayersUpdate := s.lastMaxVisiblePlayersUpdate
	s.RUnlock()

	var updateErr error

	waitGroup := &sync.WaitGroup{}

	waitGroup.Go(func() {
		if err := s.updateStatus(ctx); err != nil {
			updateErr = errors.Join(updateErr, err)
			slog.Debug("Failed to parse status", slog.String("error", err.Error()),
				slog.String("server", s.ShortName))
		}
	})

	if time.Since(lastPlayersUpdate) > time.Hour {
		waitGroup.Go(func() {
			if err := s.updateMaxVisiblePlayers(ctx); err != nil {
				slog.Warn("Got invalid max players value", slog.String("error", err.Error()),
					slog.String("server", s.ShortName))

				return
			}
		})
	}

	waitGroup.Wait()

	return updateErr
}
