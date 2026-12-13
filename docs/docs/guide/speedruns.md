# 1000 Uncles Speedruns

Speedrun data is recorded automatically when demos are imported. Recording is
off by default and opt-in **per server** in **Admin → Servers**:

- **1KU Speedruns Enabled** must be checked.
- **1KU Speedrun Category** must be set to a non-empty label for the server's mode,
  such as `24_40` for One Thousand Uncles. The label is stored as a snapshot on
  each recorded run, so later configuration changes do not rewrite history.

Servers with speedruns enabled also drop the six player minimum that normally
gates match creation. Those servers run modes like ultiduo that never reach six
players, and a demo with a single real player still produces a valid run. Every
other server keeps the usual floor, and the maximum demo duration still applies
everywhere.

## How a run is recorded

During import the parsed demo is inspected for rounds that satisfy all of the
following:

- One side consists entirely of real players (bots, SourceTV and replays are
  ignored). Rounds where humans are split across both teams are not recorded.
- That side wins the round.
- The demo contains a win event, and timing can be anchored. Timing starts at
  `setup_finished` (falling back to the round start on older demos) and ends at
  the round win.

A demo can only be timed for rounds it captured from the start. SourceTV copies
only record from the tick `tv_record` ran, so a recording that begins partway
through a round has no `round_start` for that round and it is skipped. The
sourcemod plugin therefore starts recording as soon as a real player connects
and restarts the round when recording starts mid-round, so imported demos always
begin with a complete round.

All qualifying rounds played by the same side are merged into a single run per
match and side, so the recorded duration is the total time that side played on
the map. The run stores its players, and one row per point capture across the
merged rounds. Every capture records the players who were in the game at that
tick, along with the elapsed time since the start of its round. The category
configured on the server is always saved with the run.

## Viewing speedruns

The **1KU Speedruns** page (labelled **1000 Uncles Speedruns** in page titles) lists the fastest runs for every map, split by game
mode (the category saved with each run). Each row shows the rank, the run
time, the three highest scoring players and a link to the match the run was
recorded from. A match contributes at most one run per side.

Selecting a map name opens that map's page with every recorded run for the
map, split by mode. Both views are read through the
`speedruns.v1.SpeedrunsService` API.

The page is only visible when **Enable 1000 Uncles Speedruns support** is checked in the general
site settings and the visitor has `PERMISSION_SPEEDRUN_READ`.

## Profile placements

Player profiles carry a **1000 Uncles Speedruns** card listing every map where the player
holds a top three time, following the same layout as the awards card: one
section per placing — 1st, then 2nd, then 3rd — with the winning tiles
highlighted. Each tile shows the map (linked to its leaderboard), the mode, the
run time, the date it was set, and how many players were in the game.

A placement uses the player's own fastest run on the map and mode, so a player
who holds the top three times on a map shows one placement rather than three.
Ranks are always computed against every recorded run, and only the top three
are returned, so a fourth place never appears. The card reads the player's
placements through `SpeedrunsService.PlayerPlacements` and is hidden when
speedruns are disabled or the visitor lacks `PERMISSION_SPEEDRUN_READ`.
