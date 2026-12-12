package network_test

import (
	"net/netip"
	"testing"
	"time"

	"github.com/leighmacdonald/gbans/internal/database/query"
	"github.com/leighmacdonald/gbans/internal/network"
	"github.com/leighmacdonald/gbans/internal/tests"
	"github.com/stretchr/testify/require"
)

// TestQueryConnections_DefaultRecentFirst covers the unfiltered connection
// lookup used by the admin connection history page: it must not require a
// steam id filter and must return the newest connections first.
func TestQueryConnections_DefaultRecentFirst(t *testing.T) {
	testFixture := tests.NewFixture()
	defer testFixture.Close()

	ctx := t.Context()
	player := testFixture.CreateTestPerson(ctx, tests.GuestSID)
	server := testFixture.CreateTestServer(ctx)

	older := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	newer := older.Add(time.Hour)

	for _, conn := range []struct {
		ipAddr  string
		created time.Time
	}{
		{ipAddr: "10.0.0.1", created: older},
		{ipAddr: "10.0.0.2", created: newer},
	} {
		require.NoError(t, testFixture.Database.Exec(ctx, `
			INSERT INTO person_connections (steam_id, persona_name, created_on, server_id, ip_addr)
			VALUES ($1, $2, $3, $4, $5)`,
			player.SteamID.Int64(), player.Name, conn.created, server.ServerID, conn.ipAddr))
	}

	repo := network.NewRepository(testFixture.Database, testFixture.Persons)

	filter := query.Filter{Limit: 25, OrderBy: "created_on", Desc: true}
	connections, errQuery := repo.QueryConnections(ctx, network.ConnectionHistoryQuery{Filter: filter})
	require.NoError(t, errQuery)
	require.Len(t, connections, 2)

	require.Equal(t, newer, connections[0].CreatedOn.UTC())
	require.Equal(t, netip.MustParseAddr("10.0.0.2"), connections[0].IPAddr)
	require.Equal(t, older, connections[1].CreatedOn.UTC())
	require.Equal(t, server.ShortName, connections[0].ServerNameShort)
}
