package chat_test

import (
	"testing"
	"time"

	"github.com/gofrs/uuid/v5"
	"github.com/leighmacdonald/gbans/internal/chat"
	"github.com/leighmacdonald/gbans/internal/tests"
	"github.com/stretchr/testify/require"
)

// TestQueryChatHistoryMixedDemoMessages ensures chat history containing both
// demo/matched messages and plain server messages does not panic and resolves
// the demo asset for the matched message only.
func TestQueryChatHistoryMixedDemoMessages(t *testing.T) {
	testFixture := tests.NewFixture()
	defer testFixture.Close()

	ctx := t.Context()
	playerSID := tests.GuestSID
	testFixture.CreateTestPerson(ctx, playerSID)
	server := testFixture.CreateTestServer(ctx)

	var mapID int32
	require.NoError(t, testFixture.Database.QueryRow(ctx,
		`INSERT INTO map (map_name, updated_on, created_on) VALUES ($1, now(), now()) RETURNING map_id`,
		"cp_test").Scan(&mapID))

	var demoID int32
	require.NoError(t, testFixture.Database.QueryRow(ctx,
		`INSERT INTO demo (server_id, title, map_name, created_on) VALUES ($1, $2, $3, now()) RETURNING demo_id`,
		server.ServerID, "chat-repo-demo", "cp_test").Scan(&demoID))

	assetID, errUUID := uuid.NewV4()
	require.NoError(t, errUUID)
	require.NoError(t, testFixture.Database.Exec(ctx, `
		INSERT INTO asset (asset_id, bucket, mime_type, size, name, hash, author_id, created_on, updated_on)
		VALUES ($1, 'gbans', 'application/octet-stream', 1, 'chat-repo-demo', $2, $3, now(), now())`,
		assetID, []byte("chat-repo-demo"), playerSID.Int64()))
	require.NoError(t, testFixture.Database.Exec(ctx,
		`UPDATE demo SET asset_id = $1 WHERE demo_id = $2`, assetID, demoID))

	matchID, errUUID := uuid.NewV4()
	require.NoError(t, errUUID)
	require.NoError(t, testFixture.Database.Exec(ctx, `
		INSERT INTO match (
			match_id, server_id, map_id, demo_id, stats_bucket_id, hostname,
			score_red, score_blu, start_time, duration_ms, created_on
		) VALUES ($1, $2, $3, $4, 1, 'chat-repo', 0, 0, now(), 1000, now())`,
		matchID, server.ServerID, mapID, demoID))

	repo := chat.NewRepository(testFixture.Database)
	now := time.Now()

	matchedMessage := chat.Message{
		SteamID:     playerSID,
		ServerID:    server.ServerID,
		Body:        "from a demo",
		CreatedOn:   now,
		PersonaName: "ChatRepo",
		DemoID:      &demoID,
		MatchID:     &matchID,
	}
	require.NoError(t, repo.AddChatHistory(ctx, &matchedMessage))

	plainMessage := chat.Message{
		SteamID:     playerSID,
		ServerID:    server.ServerID,
		Body:        "from the live server",
		CreatedOn:   now.Add(time.Second),
		PersonaName: "ChatRepo",
	}
	require.NoError(t, repo.AddChatHistory(ctx, &plainMessage))

	messages, errQuery := repo.QueryChatHistory(ctx, chat.HistoryQueryFilter{Unrestricted: true})
	require.NoError(t, errQuery)
	require.Len(t, messages, 2)

	for _, message := range messages {
		require.Equal(t, server.ShortName, message.ServerName)

		if message.PersonMessageID == matchedMessage.PersonMessageID {
			require.Equal(t, assetID, message.AssetID)

			continue
		}

		require.Equal(t, uuid.Nil, message.AssetID)
	}
}
