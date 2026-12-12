//nolint:testpackage // Needs access to the unexported update guard.
package network

import (
	"context"
	"net/netip"
	"strconv"
	"testing"
	"time"

	"github.com/leighmacdonald/gbans/internal/network/ip2location"
	v1 "github.com/leighmacdonald/gbans/internal/network/v1"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"github.com/stretchr/testify/require"
)

func TestRefreshLocationData_AlreadyUpdating(t *testing.T) {
	t.Parallel()

	networks := NewNetworks(nil, Repository{}, &Config{}, &ip2location.Config{
		Enabled:   true,
		CachePath: t.TempDir(),
		Token:     "token",
	})
	networks.updating.Store(true)

	err := networks.RefreshLocationData(context.Background())

	require.ErrorIs(t, err, ErrUpdateInProgress)
	// The in progress flag belongs to the other updater, not us.
	require.True(t, networks.updating.Load())
}

func TestStartGeoUpdater_ReturnsWhenDisabled(t *testing.T) {
	t.Parallel()

	tests := map[string]func(cachePath string) *ip2location.Config{
		"nil config": func(_ string) *ip2location.Config {
			return nil
		},
		"disabled": func(cachePath string) *ip2location.Config {
			return &ip2location.Config{Enabled: false, CachePath: cachePath, Token: "token", UpdateIntervalDays: 30}
		},
		"missing token": func(cachePath string) *ip2location.Config {
			return &ip2location.Config{Enabled: true, CachePath: cachePath, UpdateIntervalDays: 30}
		},
		"zero interval": func(cachePath string) *ip2location.Config {
			return &ip2location.Config{Enabled: true, CachePath: cachePath, Token: "token"}
		},
		"negative interval": func(cachePath string) *ip2location.Config {
			return &ip2location.Config{Enabled: true, CachePath: cachePath, Token: "token", UpdateIntervalDays: -1}
		},
	}

	for name, newConf := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			networks := NewNetworks(nil, Repository{}, &Config{}, newConf(t.TempDir()))

			done := make(chan struct{})
			go func() {
				networks.StartGeoUpdater(context.Background())
				close(done)
			}()

			select {
			case <-done:
			case <-time.After(time.Second):
				t.Fatal("StartGeoUpdater did not return for disabled config")
			}
		})
	}
}

func TestToPersonConnection_AllColumns(t *testing.T) {
	t.Parallel()

	createdOn := time.Date(2026, 2, 3, 4, 5, 6, 0, time.UTC)
	hist := PersonConnection{
		PersonConnectionID: 7,
		IPAddr:             netip.MustParseAddr("10.1.2.3"),
		SteamID:            steamid.New(76561198084134025),
		PersonaName:        "Conn",
		ServerID:           42,
		CreatedOn:          createdOn,
		ServerNameShort:    "atl-3",
		ServerName:         "Uncletopia | Atlanta | 3",
		ASNum:              1234,
		ASName:             "Example AS",
		CountryCode:        "US",
		CountryName:        "United States",
		CityName:           "Atlanta",
		LatLong:            ip2location.LatLong{Latitude: 33.7, Longitude: -84.4},
	}

	conn := toPersonConnection(hist)

	require.Equal(t, hist.PersonConnectionID, conn.GetPersonConnectionId())
	require.Equal(t, hist.IPAddr.String(), conn.GetIpAddr())
	require.Equal(t, hist.SteamID.Int64(), conn.GetSteamId())
	require.Equal(t, hist.PersonaName, conn.GetPersonaName())
	require.Equal(t, hist.ServerID, conn.GetServerId())
	require.Equal(t, hist.ServerNameShort, conn.GetServerNameShort())
	require.Equal(t, hist.ASNum, conn.GetAsNum())
	require.Equal(t, hist.ASName, conn.GetAsName())
	require.Equal(t, hist.CountryCode, conn.GetCountryCode())
	require.Equal(t, hist.CountryName, conn.GetCountryName())
	require.Equal(t, hist.CityName, conn.GetCityName())
	require.InDelta(t, hist.LatLong.Latitude, conn.GetLocation().GetLatitude(), 0.0001)
	require.InDelta(t, hist.LatLong.Longitude, conn.GetLocation().GetLongitude(), 0.0001)
	require.Equal(t, createdOn, conn.GetCreatedOn().AsTime())
}

func TestToPersonConnection_NoGeoData(t *testing.T) {
	t.Parallel()

	conn := toPersonConnection(PersonConnection{
		PersonConnectionID: 8,
		IPAddr:             netip.MustParseAddr("10.9.9.9"),
		SteamID:            steamid.New(76561198084134025),
		PersonaName:        "NoGeo",
		CreatedOn:          time.Now(),
	})

	require.Nil(t, conn.GetLocation(), "addresses without geo data must not report a location")
}

func TestConnectionHistoryQuery_SteamID(t *testing.T) {
	t.Parallel()

	unfiltered := connectionHistoryQuery(&v1.QueryConnectionsRequest{})
	require.Empty(t, unfiltered.SourceID, "an unset steam id must not become the invalid steamid \"0\"")

	const steamID = 76561198084134025
	filtered := connectionHistoryQuery(&v1.QueryConnectionsRequest{
		SteamId: new(int64(steamID)),
		AsNum:   new(int32(1234)),
		AsName:  new("Example AS"),
	})
	require.Equal(t, strconv.FormatInt(steamID, 10), filtered.SourceID)
	require.Equal(t, int32(1234), filtered.ASNum)
	require.Equal(t, "Example AS", filtered.ASName)
}
