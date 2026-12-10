# Stats Overview

Stats are generated for many game events. They are summarized into atomic matches and stored in the database. The
design goal is to have a cross between [logs.tf](https://logs.tf)
and [hlstatsx:ce](https://github.com/A1mDev/hlstatsx-community-edition).

## Game Stats page

The `/stats` page (requires the `stats_read` permission) shows leaderboards per stats bucket for a chosen time
window (day, week, month, year, or all time), overall or broken down by kills, healing, weapon, or class.

Leaderboards only include players that meet a minimum activity threshold: a player needs at least 5 kills to
appear on any view except healing, which requires at least 1000 healing. Ranks are still resolved against the
full window, so a player below the threshold has no rank on that leaderboard.

When the signed-in player has stats in the selected window, their rank is shown in the page header. Clicking it
jumps the leaderboard table to the page containing their row and briefly highlights it.

Skill ratings, which are separate from these leaderboards and used for matchmaking, are described in
[Player ratings](#player-ratings).

## Top Leaders

The `/leaders` pages (also requiring `stats_read`) show short all-time boards for the selected stats bucket:

- `/leaders/overall` — top 10 players by points.
- `/leaders/classes` — top 5 players for each of the eight TF2 classes.
- `/leaders/weapons` — top 3 players for each known weapon, with a name filter for large lists.

Only enabled buckets are selectable, and the same 5-kill activity threshold as the Game Stats page applies. Non-weapon
variants such as `world`, `unknown`, reflected projectiles and taunt kills are excluded from the weapon boards. Missing
weapon icons are hidden rather than showing a broken image. Clicking a class or weapon title opens the full `/stats`
leaderboard for that variant and stats bucket.

These pages are served by `StatsService.OverallLeaders`, `StatsService.ClassLeaders` and `StatsService.WeaponLeaders`.

### Find Player

The filter form has a **Find Player** field that accepts any form of Steam ID or profile link. Submitting the form
locates that player in the selected stats window: the table jumps to the page containing their row, which is
briefly highlighted and stays emphasized for as long as the search is active. The player's full-window rank is
shown in the page header next to your own; clicking it re-runs the jump.

The search is not part of the page URL — it only affects the current page until you submit the form again or
clear the field. If the player has no stats in the selected window, an error is shown instead. Changing the
stats group, time window, or stat type re-runs the search against the new window.

## Stat Buckets

Buckets group matches by game mode (for example `casual` and `1ku`) so their statistics are not skewed by mixing
modes. They are managed from the **Stats** tab on the admin system settings page.

Admins can:

- **Create** a bucket by giving it a unique name (up to 64 characters). New buckets are enabled by default.
- **Delete** a bucket. Deletion is blocked while the bucket still has matches or servers assigned to it, and the
  default bucket can never be deleted.
- **Enable/disable** a bucket. Disabled buckets are hidden from selection for new matches, but their historical
  statistics are kept. The default bucket cannot be disabled.

Buckets can only be modified by users with the `config_write` permission; viewing them only requires `stats_read`.

## Player ratings

Every player has a skill rating per stats bucket, intended for skill-based matchmaking and team balancing. Ratings
are inferred purely from match win/loss: kills, damage and other performance stats do not influence them.

- A new player starts at **1000**.
- A win moves the rating up, a loss moves it down, and a draw counts as a result: it mostly reduces the uncertainty
  of both teams.
- Ratings are **provisional** for the first 5 rated matches. Until then the player reports the default rating and is
  unranked, while the underlying estimate already updates so the real rating is available as soon as they qualify.
- The public rating is produced by the configured calculator. The default TrueSkill calculator maps the underlying
  mean onto a 1000-centred scale (`1000 + 40 * (mu - 25)`); `rating_sigma` and `rating_conservative` (the lower
  confidence bound, `mu - 3 * sigma`) express how confident the estimate is. Elo instead reports its scalar rating
  directly and has no uncertainty.
- Matches without a recorded result (`0-0`) and players who never joined a team are not rated. Players whose recorded
  stats are entirely empty for a match (for example spectators) are also skipped.
- Team membership is taken from the round-end rosters captured in the demo.

### Choosing a rating algorithm

The calculation is pluggable through the `RatingCalculator` interface. Choose an implementation from the
**Rating Algorithm** selector in the admin **Stats** settings tab:

- `trueskill` (default): two-team TrueSkill/Bayesian updates with draw support and per-match skill drift.
- `elo`: classic team Elo starting at 1000 with a K-factor of 32. Fewer moving parts, but no uncertainty estimate.
- `synelo`: team Elo with a dynamic K-factor derived from each player's convergence over their last 500 rated events,
  a Gaussian compression term, a rating floor of 100 and a 50-round shadow period during which the rating stays
  hidden. This is the algorithm described in [issue #696](https://github.com/leighmacdonald/gbans/issues/696).

Changing the algorithm **requires a restart** because the rating service is constructed at startup. The next stats
refresh rebuilds every rating with the new algorithm, so switching rebases all players; existing rating history is
replaced as part of the same replay. Each calculator owns its display scale and its visibility/staleness policy,
which are persisted with the rating; the leaderboard view contains no algorithm-specific rules.

Calculators that need per-player history (such as SynElo) receive each player's identity, rating and a bounded window
of past ratings, expected scores and outcomes. Those expectations and the round count are stored in the rating
history alongside the usual result.

Ratings are rebuilt from scratch on every stats refresh by replaying every rated match in chronological order, so
late-imported demos and deleted matches are handled automatically. The current rating is exposed by
`StatsService.PlayerRating`, rating-over-time snapshots by `StatsService.PlayerRatingHistory`, and the per-bucket
ranking by `StatsService.RatingLeaderboard`. All three require the `stats_read` permission.

### Team balancing

Ratings are also used to split players into balanced teams. The **Balancer** selector in the admin **Stats** settings
tab chooses the implementation; changing it requires a restart.

- `alternating` (default): sorts players by rating and assigns them red/blue/red/blue from strongest to weakest. Fast
  and predictable.
- `serpentine`: uses a snake draft (red/blue/blue/red) so the strongest players are spread more evenly.
- `gosper`: searches for the split with the smallest rating difference using Gosper's hack for pools up to a
  configurable size, with a greedy swap fallback for larger pools.

The game server calls `GB_ScrambleTeams` from `gbans.inc`, passing the client indexes to include. The plugin filters
out bots, SourceTV, replay clients and players without a valid SteamID64, then sends the remaining players to the
backend. Spectators and unassigned players are included. The backend resolves the stats bucket and balancer itself,
looks up each player's internal rating (`mu`, using the calculator's starting value for unrated players), and returns
the teams. The gbans plugin then applies the team changes and invokes the caller's callback with the result.

Set `gb_debug_scramble` to `1` to log the resulting red/blu/waiting assignments (name, user ID, SteamID64 and each
player's balancing mu) to the server log, along with the average mu of each team. Failed scrambles are logged there as
well.

With `gb_prematch_scramble` enabled, the plugin performs one check per map on the first live round (after warmup). It
sends the current RED and BLU memberships to the backend, which returns the absolute difference between the teams'
average ratings. If that gap reaches `gb_prematch_scramble_gap` (default `25.0`) and at least
`gb_prematch_scramble_minplayers` (default `6`) real players are present, the same balanced split is applied
automatically and a short notice is printed to chat announcing the detected gap and the rebalance. When
`gb_prematch_scramble_suggest` is enabled instead (with `gb_prematch_scramble` off), the same check runs but only prints
a chat and server-log notice suggesting a scramble; teams are left untouched. The check never ends warmup or starts a
match; that remains the job of the server's match plugin.

## Stats refresh schedule

The aggregated stats views (daily, weekly, monthly, yearly and all-time summaries, per-map views and player ratings)
are refreshed by a background cron job. The schedule is configured from the same **Stats** settings tab as a standard 5-field cron
expression (minute, hour, day of month, month, day of week), evaluated in the server's local time. The default is
`5 0 * * *`, which refreshes the views daily at 00:05.

Changes take effect within about 30 seconds of saving; no restart is required. On a fresh installation the player
ratings are built once in the background at startup instead of waiting for the first scheduled run.

## Player awards

Awards are behind a global switch: **Enable player awards** in **Admin → Settings → General**. It is off by default, so
a deployment opts in. While it is off the nightly refresh skips the award pass, `StatsService.AwardLeaderboard` and
`StatsService.PlayerAwards` return empty results, the `/awards` route redirects, the Awards menu entry disappears and
profile pages hide the awards card. Existing grants are kept, so turning it back on restores the same award history
without waiting for a new pass.

Every stats refresh is followed by an award pass that hands out the best performances of the period. Awards are
resolved from the same summary views the leaderboards use, so they never disagree with what the stats pages show,
and a failed view refresh skips the award pass rather than awarding against stale data.

Awards are handed out at five scopes: `daily`, `weekly`, `monthly`, `yearly` and `alltime`. A nightly run always
resolves the daily and all-time windows, and resolves the weekly, monthly and yearly windows only when the previous
day closed them (Monday, the first of the month, and January 1st respectively).

Awards are resolved per stats bucket, so a player's `1ku` and `casual` performances are awarded independently.
Periods are UTC days, weeks, months and years so they line up with the view buckets regardless of the host or
database time zone.

**Eligibility.** A player must have completed a minimum number of matches inside the awarded window before they can
win anything, which keeps a single lucky round off the boards. The minimum grows with the scope: 2 matches daily, 5
weekly, 10 monthly, 15 yearly and 25 all-time. These are currently code constants in `internal/stats/awards.go`.

**Results are immutable.** Each period stores one grant per award, bucket and player. Re-running a pass for a period
that already has grants inserts nothing, so a retried cron job or a manual re-run cannot rewrite award history.

**Ties** are broken deterministically: the award metric descending, then points descending where the view has them,
then steam id ascending. Exactly one player wins an award; there are no shared awards.

### The catalog

The catalog lives in code (`internal/stats/awards.go`) and is synced into the `award_definition` table on every run,
so adding an award is a code change and never a migration. It covers the awards from HLStatsX:CE that gbans can
actually support — kills, deaths, points, damage, headshots, backstabs, airshots, dominations, revenges, suicides,
healing, uber and kritz charges, dropped ubers, extinguishes, teleports, health packs, buildings built and destroyed,
reflects, defenses, captures and blocks.

Per-weapon awards are generated from the known weapon list: one "Top Weapon" award per weapon variant, resolved from
the variant views. Awards that exist in HLStatsX:CE but cannot be computed here are the ones that depend on data
gbans does not record: ping (Best Latency), team kills (dropped at parse time), chalkboard MVP counts, and the
CS:S objectives.

The full catalog, including the HLStatsX:CE reference tables this was derived from, is documented in
[`awards.md`](https://github.com/leighmacdonald/gbans/blob/master/awards.md) at the repository root.

### The awards page

`/awards` (requires `stats_read`) shows every award grouped by category with its top three placings. First place is
rendered larger and highlighted, second and third sit underneath. A scope toggle switches between daily, weekly,
monthly, yearly and all-time, and the same stats group picker as the leaderboards filters by bucket.

The page reads the most recently resolved period for the selected scope and group, so it is empty until a period has
been awarded. Award windows are UTC days, weeks, months and years: the daily board always covers the previous day, and
the header label is rendered in UTC for that reason.

A brand new installation has no awards at all, so the app runs the award pass once in the background at startup when
the `award_grant` table is empty, exactly like the initial player rating build. That first run backfills every daily,
weekly, monthly and yearly window that closed in the last 14 days plus all-time, so the page is not empty until the
next nightly run. Windows that are still in progress are skipped, because a stored award is final.

Player profiles show the awards a player has won in an **Awards** card, split into one section per award window:
all-time first, then yearly, monthly, weekly and daily. Each heading count sums every win in that window, so a daily
streak of nine adds nine rather than one. Inside a section the 1st places come first and stay highlighted, followed by
runner-up placings. The card sits next to the profile's 1000 Uncles Speedruns card.

Wins are grouped per award, scope and placing, so a run of daily wins is a single tile showing the number of wins and
the most recent time it was won instead of one tile per day. All-time awards have no date. Best placings come first, all-time wins outrank narrower windows of the same
placing, and the card is hidden when the player has hidden their stats. It is backed by
`StatsService.PlayerAwards`, which reads at most 25 grants by default.

### Storage

Two tables back the feature:

- `award_definition` — the synced catalog: key, category, title, verb, ranking metric, tiebreak column and weapon
  variant.
- `award_grant` — one immutable row per award, scope, period, bucket and winner, with the winning count and the time
  it was resolved. Unique on `(award_key, scope, period_start, stats_bucket_id)`.
