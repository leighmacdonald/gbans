# Speedruns

Speedrun data is recorded automatically when demos are imported. Recording is
off by default and opt-in **per server** in **Admin → Servers**:

- **Speedruns Enabled** must be checked.
- **Speedrun Category** must be set to a non-empty label for the server's mode,
  such as `24_40` for One Thousand Uncles. The label is stored as a snapshot on
  each recorded run, so later configuration changes do not rewrite history.

## How a run is recorded

During import the parsed demo is inspected for rounds that satisfy all of the
following:

- One side consists entirely of real players (bots, SourceTV and replays are
  ignored). Rounds where humans are split across both teams are not recorded.
- That side wins the round.
- The demo contains a win event, and timing can be anchored. Timing starts at
  `setup_finished` (falling back to the round start on older demos) and ends at
  the round win.

All qualifying rounds played by the same side are merged into a single run per
match and side, so the recorded duration is the total time that side played on
the map. The run stores its players, and one row per point capture across the
merged rounds. Every capture records the players who were in the game at that
tick, along with the elapsed time since the start of its round. The category
configured on the server is always saved with the run.

## Viewing speedruns

The **Speedruns** page lists the fastest runs for every map, split by game
mode (the category saved with each run). Each row shows the rank, the run
time, the three highest scoring players and a link to the match the run was
recorded from. A match contributes at most one run per side.

Selecting a map name opens that map's page with every recorded run for the
map, split by mode. Both views are read through the
`speedruns.v1.SpeedrunsService` API.

The page is only visible when **Speedruns Enabled** is checked in the general
site settings and the visitor has `PERMISSION_SPEEDRUN_READ`.
