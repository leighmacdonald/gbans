//nolint:testpackage // exercises the unexported broadcast kick helpers directly.
package servers

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/leighmacdonald/steamid/v4/steamid"
	"github.com/stretchr/testify/require"
)

var errUnexpectedRCONPacket = errors.New("unexpected rcon packet size")

// recordingRCONServer speaks enough of the RCON protocol to capture commands.
type recordingRCONServer struct {
	listener net.Listener
	mu       sync.Mutex
	commands []string
}

func newRecordingRCONServer(t *testing.T) *recordingRCONServer {
	t.Helper()

	var listenConfig net.ListenConfig
	listener, err := listenConfig.Listen(t.Context(), "tcp", "127.0.0.1:0")
	require.NoError(t, err)

	fake := &recordingRCONServer{listener: listener}
	t.Cleanup(func() { require.NoError(t, listener.Close()) })

	go func() {
		for {
			conn, errAccept := listener.Accept()
			if errAccept != nil {
				return
			}

			go fake.handle(conn)
		}
	}()

	return fake
}

func (f *recordingRCONServer) hostPort(t *testing.T) (string, uint16) {
	t.Helper()

	host, portStr, err := net.SplitHostPort(f.listener.Addr().String())
	require.NoError(t, err)

	port, err := strconv.Atoi(portStr)
	require.NoError(t, err)

	return host, uint16(port) //nolint:gosec // test port from a listener
}

func (f *recordingRCONServer) received() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]string(nil), f.commands...)
}

func (f *recordingRCONServer) handle(conn net.Conn) {
	defer func() { _ = conn.Close() }()

	reqID, cmdType, _, err := readRCONPacket(conn)
	if err != nil || cmdType != 3 {
		return
	}
	if err := writeRCONPacket(conn, reqID, 2, ""); err != nil {
		return
	}

	for {
		reqID, cmdType, body, errRead := readRCONPacket(conn)
		if errRead != nil || cmdType != 2 {
			return
		}

		f.mu.Lock()
		f.commands = append(f.commands, body)
		f.mu.Unlock()

		if err := writeRCONPacket(conn, reqID, 0, ""); err != nil {
			return
		}
	}
}

func readRCONPacket(conn net.Conn) (int32, int32, string, error) {
	var size int32
	if err := binary.Read(conn, binary.LittleEndian, &size); err != nil {
		return 0, 0, "", fmt.Errorf("read packet size: %w", err)
	}
	if size < 10 || size > 4110 {
		return 0, 0, "", errUnexpectedRCONPacket
	}

	buf := make([]byte, size)
	if _, err := io.ReadFull(conn, buf); err != nil {
		return 0, 0, "", fmt.Errorf("read packet: %w", err)
	}

	var reqID, cmdType int32
	if err := binary.Read(bytes.NewReader(buf[:4]), binary.LittleEndian, &reqID); err != nil {
		return 0, 0, "", fmt.Errorf("read request id: %w", err)
	}
	if err := binary.Read(bytes.NewReader(buf[4:8]), binary.LittleEndian, &cmdType); err != nil {
		return 0, 0, "", fmt.Errorf("read command type: %w", err)
	}

	return reqID, cmdType, strings.TrimRight(string(buf[8:]), "\x00"), nil
}

func writeRCONPacket(conn net.Conn, reqID, cmdType int32, body string) error {
	var buf bytes.Buffer
	if err := binary.Write(&buf, binary.LittleEndian, int32(10+len(body))); err != nil { //nolint:gosec // bounded by the protocol
		return fmt.Errorf("write packet size: %w", err)
	}
	if err := binary.Write(&buf, binary.LittleEndian, reqID); err != nil {
		return fmt.Errorf("write request id: %w", err)
	}
	if err := binary.Write(&buf, binary.LittleEndian, cmdType); err != nil {
		return fmt.Errorf("write command type: %w", err)
	}
	buf.WriteString(body)
	buf.WriteByte(0)
	buf.WriteByte(0)

	if _, err := conn.Write(buf.Bytes()); err != nil {
		return fmt.Errorf("write packet: %w", err)
	}

	return nil
}

func TestBroadcastPunishmentReachesEveryServer(t *testing.T) {
	sid := steamid.New(76561198000000001)

	for _, testCase := range []struct {
		name     string
		apply    func(context.Context, *Servers, steamid.SteamID, string) error
		expected string
	}{
		{
			name: "kick", expected: "sm_kick",
			apply: func(ctx context.Context, s *Servers, target steamid.SteamID, reason string) error {
				return s.KickAll(ctx, target, reason)
			},
		},
		{
			name: "silence", expected: "sm_silence",
			apply: func(ctx context.Context, s *Servers, target steamid.SteamID, reason string) error {
				return s.SilenceAll(ctx, target, reason)
			},
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			fakeA := newRecordingRCONServer(t)
			fakeB := newRecordingRCONServer(t)
			hostA, portA := fakeA.hostPort(t)
			hostB, portB := fakeB.hostPort(t)

			serverA := NewServer("alpha", hostA, portA)
			serverA.RCON = "pass"
			serverB := NewServer("bravo", hostB, portB)
			serverB.RCON = "pass"

			serverCase := &Servers{servers: Collection{&serverA, &serverB}}
			require.NoError(t, testCase.apply(t.Context(), serverCase, sid, "Cheating"))

			for _, fake := range []*recordingRCONServer{fakeA, fakeB} {
				commands := fake.received()
				require.Len(t, commands, 1)
				require.Contains(t, commands[0], testCase.expected)
				require.Contains(t, commands[0], sid.Steam(false))
			}
		})
	}
}
