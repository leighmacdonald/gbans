//nolint:testpackage // Derivation helpers are intentionally package-private.
package speedruns

import (
	"testing"
	"time"

	"github.com/leighmacdonald/gbans/pkg/demoparse"
	"github.com/leighmacdonald/steamid/v4/steamid"
	"github.com/stretchr/testify/require"
)

func testDemo() (demoparse.Demo, steamid.SteamID, steamid.SteamID) {
	one := steamid.New("[U:1:100]")
	two := steamid.New("[U:1:101]")
	steam3One := string(one.Steam3())
	steam3Two := string(two.Steam3())

	demo := demoparse.Demo{
		Filename: "20250101-000000-cp_test.dem",
		Map:      "cp_test",
		Ticks:    10000,
		Duration: 100,
		Rounds: []demoparse.RoundSummary{{
			Winner:  "blue",
			Winners: []string{steam3One, steam3Two},
			Losers:  []string{"BOT"},
			Players: []demoparse.PlayerSummary{
				{Name: "one", SteamID: steam3One},
				{Name: "two", SteamID: steam3Two},
				{Name: "bot", SteamID: "BOT", IsFakePlayer: true},
			},
		}},
		Events: []demoparse.MatchEvent{
			{Tick: 100, Type: demoparse.MatchEventRoundStarted, RoundStarted: &demoparse.RoundStartedEvent{}},
			{Tick: 1000, Type: demoparse.MatchEventSetupFinished},
			{Tick: 2000, Type: demoparse.MatchEventCapture, Capture: &demoparse.CaptureEvent{
				Cp: 1, CpName: "A", CapTeam: 3, Cappers: []string{steam3One},
			}},
			{Tick: 5000, Type: demoparse.MatchEventRoundWon, RoundWon: &demoparse.RoundWonEvent{Winner: "blue"}},
		},
	}

	return demo, one, two
}

func TestSpeedrunsFromDemo(t *testing.T) {
	t.Parallel()

	demo, one, _ := testDemo()
	start := time.Unix(1000, 0)

	runs := speedrunsFromDemo(&demo, 7, "24_40", start)
	require.Len(t, runs, 1)
	require.Equal(t, SpeedrunCategory("24_40"), runs[0].Category)
	require.Equal(t, SideBlu, runs[0].Side)
	require.Equal(t, "cp_test", runs[0].MapDetail.MapName)
	require.Equal(t, int32(7), runs[0].ServerID)
	require.Equal(t, 40*time.Second, runs[0].Duration)
	require.Equal(t, int32(2), runs[0].PlayerCount)
	require.Equal(t, int32(1), runs[0].BotCount)
	require.Equal(t, start.Add(50*time.Second), runs[0].CreatedOn)
	require.Len(t, runs[0].Players, 2)
	require.Equal(t, one.Int64(), runs[0].Players[0].SteamID.Int64())
	for _, player := range runs[0].Players {
		require.Equal(t, 40*time.Second, player.Duration)
	}

	require.Len(t, runs[0].PointCaptures, 1)
	require.Equal(t, "A", runs[0].PointCaptures[0].PointName)
	require.Equal(t, 10*time.Second, runs[0].PointCaptures[0].Duration)
	require.Len(t, runs[0].PointCaptures[0].Players, 2)
}

func TestSpeedrunsFromDemoMergesRoundsPerSide(t *testing.T) {
	t.Parallel()

	demo, one, two := testDemo()
	start := time.Unix(1000, 0)
	steam3One := string(one.Steam3())
	steam3Two := string(two.Steam3())

	// A second round played by the same side at a later point in the demo.
	demo.Rounds = append(demo.Rounds, demoparse.RoundSummary{
		Winner:  "blue",
		Winners: []string{steam3One},
		Losers:  []string{"BOT"},
		Players: []demoparse.PlayerSummary{
			{Name: "one", SteamID: steam3One},
			{Name: "two", SteamID: steam3Two, TickStart: 6000},
			{Name: "bot", SteamID: "BOT", IsFakePlayer: true},
		},
	})
	demo.Events = append(demo.Events,
		demoparse.MatchEvent{Tick: 5500, Type: demoparse.MatchEventRoundStarted, RoundStarted: &demoparse.RoundStartedEvent{}},
		demoparse.MatchEvent{Tick: 6000, Type: demoparse.MatchEventSetupFinished},
		demoparse.MatchEvent{Tick: 6500, Type: demoparse.MatchEventCapture, Capture: &demoparse.CaptureEvent{
			Cp: 1, CpName: "A", CapTeam: 3, Cappers: []string{steam3One},
		}},
		demoparse.MatchEvent{Tick: 9000, Type: demoparse.MatchEventRoundWon, RoundWon: &demoparse.RoundWonEvent{Winner: "blue"}},
	)

	runs := speedrunsFromDemo(&demo, 7, "24_40", start)
	require.Len(t, runs, 1, "both rounds belong to the same side of the same match")
	require.Equal(t, 70*time.Second, runs[0].Duration, "total time played by the side")
	require.Len(t, runs[0].PointCaptures, 2)
	require.Len(t, runs[0].Players, 2)
	for _, player := range runs[0].Players {
		require.Equal(t, 70*time.Second, player.Duration)
	}
}

func TestSpeedrunsFromDemoSeparatesSides(t *testing.T) {
	t.Parallel()

	demo, one, two := testDemo()
	steam3One := string(one.Steam3())
	steam3Two := string(two.Steam3())

	// The second round is played by the other side.
	demo.Rounds = append(demo.Rounds, demoparse.RoundSummary{
		Winner:  "red",
		Winners: []string{steam3Two},
		Losers:  []string{"BOT"},
		Players: []demoparse.PlayerSummary{
			{Name: "two", SteamID: steam3Two},
			{Name: "bot", SteamID: "BOT", IsFakePlayer: true},
		},
	})
	demo.Events = append(demo.Events,
		demoparse.MatchEvent{Tick: 5500, Type: demoparse.MatchEventRoundStarted, RoundStarted: &demoparse.RoundStartedEvent{}},
		demoparse.MatchEvent{Tick: 6000, Type: demoparse.MatchEventSetupFinished},
		demoparse.MatchEvent{Tick: 9000, Type: demoparse.MatchEventRoundWon, RoundWon: &demoparse.RoundWonEvent{Winner: "red"}},
	)

	runs := speedrunsFromDemo(&demo, 7, "24_40", time.Unix(1000, 0))
	require.Len(t, runs, 2)
	require.Equal(t, SideBlu, runs[0].Side)
	require.Equal(t, 40*time.Second, runs[0].Duration)
	require.Equal(t, SideRed, runs[1].Side)
	require.Equal(t, 30*time.Second, runs[1].Duration)
	require.Len(t, runs[1].Players, 1)
	require.Equal(t, steam3One, string(one.Steam3()))
}

func TestSpeedrunsFromDemoRequiresSingleRealSide(t *testing.T) {
	t.Parallel()

	t.Run("mixed real sides", func(t *testing.T) {
		t.Parallel()

		demo, _, two := testDemo()
		demo.Rounds[0].Losers = append(demo.Rounds[0].Losers, string(two.Steam3()))

		require.Empty(t, speedrunsFromDemo(&demo, 7, "24_40", time.Now()))
	})

	t.Run("real side loses", func(t *testing.T) {
		t.Parallel()

		demo, _, _ := testDemo()
		demo.Rounds[0].Winner = "red"
		demo.Rounds[0].Winners = []string{"BOT"}
		one := steamid.New("[U:1:100]")
		two := steamid.New("[U:1:101]")
		demo.Rounds[0].Losers = []string{string(one.Steam3()), string(two.Steam3())}
		demo.Events[3].RoundWon.Winner = "red"

		require.Empty(t, speedrunsFromDemo(&demo, 7, "24_40", time.Now()))
	})
}

func TestSpeedrunsFromDemoFallsBackToRoundStart(t *testing.T) {
	t.Parallel()

	demo, _, _ := testDemo()
	demo.Events = append(demo.Events[:1], demo.Events[2:]...)

	runs := speedrunsFromDemo(&demo, 7, "24_40", time.Now())
	require.Len(t, runs, 1)
	require.Equal(t, 49*time.Second, runs[0].Duration)
}

func TestSpeedrunsFromDemoCaptureRosterAndFallback(t *testing.T) {
	t.Parallel()

	demo, _, two := testDemo()
	demo.Rounds[0].Players[1].TickEnd = 1500
	demo.Events[2].Capture.CapTeam = 0 // Force the capper-based fallback.

	runs := speedrunsFromDemo(&demo, 7, "24_40", time.Now())
	require.Len(t, runs, 1)
	require.Len(t, runs[0].PointCaptures, 1)
	require.Len(t, runs[0].PointCaptures[0].Players, 1)
	one := steamid.New("[U:1:100]")
	require.Equal(t, one.Int64(), runs[0].PointCaptures[0].Players[0].SteamID.Int64())
	require.NotEqual(t, two.Int64(), runs[0].PointCaptures[0].Players[0].SteamID.Int64())
}

func TestSaveRejectsMissingCategory(t *testing.T) {
	t.Parallel()

	var service Speedruns
	_, err := service.Save(t.Context(), Speedrun{
		PointCaptures: []SpeedrunPointCaptures{{PointName: "A"}},
		Category:      "  ",
	})
	require.ErrorIs(t, err, ErrInvalidCategory)
}

func TestDemoHasRoundStart(t *testing.T) {
	t.Parallel()

	demo, _, _ := testDemo()
	require.True(t, demoHasRoundStart(&demo))

	demo.Events = []demoparse.MatchEvent{{Tick: 1, Type: demoparse.MatchEventKill}}
	require.False(t, demoHasRoundStart(&demo))
}
