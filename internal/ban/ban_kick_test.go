//nolint:testpackage // exercises the unexported ban side effects directly.
package ban

import (
	"context"
	"testing"

	"github.com/leighmacdonald/gbans/internal/ban/bantype"
	"github.com/leighmacdonald/gbans/internal/ban/reason"
	"github.com/leighmacdonald/gbans/internal/domain/person"
	"github.com/leighmacdonald/gbans/internal/notification"
	"github.com/leighmacdonald/gbans/internal/servers"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"github.com/stretchr/testify/require"
)

type recordedPunishment struct {
	target steamid.SteamID
	reason string
}

type stubServerMessenger struct {
	kicks    []recordedPunishment
	silences []recordedPunishment
}

// FindPlayer deliberately returns nothing: kicking a banned player must not
// depend on the periodically refreshed status snapshot knowing where they are.
func (m *stubServerMessenger) FindPlayer(servers.FindOpts) (servers.FindResult, bool) {
	return servers.FindResult{}, false
}

func (m *stubServerMessenger) KickAll(_ context.Context, target steamid.SteamID, reason string) error {
	m.kicks = append(m.kicks, recordedPunishment{target: target, reason: reason})

	return nil
}

func (m *stubServerMessenger) SilenceAll(_ context.Context, target steamid.SteamID, reason string) error {
	m.silences = append(m.silences, recordedPunishment{target: target, reason: reason})

	return nil
}

func TestBanBroadcastsPunishmentToServers(t *testing.T) {
	sid := steamid.New(76561198000000001)

	for _, testCase := range []struct {
		name    string
		banType bantype.Type
	}{
		{name: "ban", banType: bantype.Banned},
		{name: "mute", banType: bantype.NoComm},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			messenger := &stubServerMessenger{}
			bans := Bans{servers: messenger, notif: notification.NewDiscard()}

			bans.sendBanNotification(t.Context(), Ban{
				TargetID: sid,
				BanType:  testCase.banType,
				Reason:   reason.Cheating,
			}, person.Core{}, person.Core{})

			expected := []recordedPunishment{{target: sid, reason: reason.Cheating.String()}}
			if testCase.banType == bantype.Banned {
				require.Equal(t, expected, messenger.kicks)
				require.Empty(t, messenger.silences)
			} else {
				require.Equal(t, expected, messenger.silences)
				require.Empty(t, messenger.kicks)
			}
		})
	}
}
