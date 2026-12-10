# Player Awards

Design notes for a nightly player award system. This document is in three parts:

1. The award catalog used by [HLStatsX:CE](https://github.com/A1mDev/hlstatsx-community-edition), transcribed from
   its installer schema (`sql/install.sql`, table `hlstats_Awards`), as a reference for what a mature stats system
   hands out.
2. The custom awards communities add on top of that list — the daemon's built-in pseudo-codes, the awards
   HLStatsX:CE's own update files added for TF2, and the pack server owners hand-write.
3. How that maps onto the metrics gbans already computes in its stats views, and a proposed award model for gbans.

Nothing here is implemented yet.

## How HLStatsX:CE does awards

Awards are **not** a separate event log. There is one `hlstats_Awards` row per award per game, and two pairs of
columns on it hold the current holders:

| Column | Meaning |
| --- | --- |
| `d_winner_id`, `d_winner_count` | Current **daily** (per `awards_numdays`, default 1) winner and their count |
| `g_winner_id`, `g_winner_count` | Current **global** (all-time) winner and their count |

A scheduled task recomputes both pairs against a per-game "day start" marker (`awards_d_date` option) and writes an
audit row to `hlstats_Players_Awards` (`playerId`, `awardId`, `count`, `awardTime`) each time a player takes or
retakes an award. The web front end then has three views over that data:

- `mode=awards` — the daily and global grids, one card per award with the current holder, their count and the verb.
- `mode=dailyawardinfo&award=<id>` — the day's kill/action breakdown that decided one award.
- `mode=playerawards&player=<id>` — one player's full award history, "Date Last Earned" + lifetime count.

The important property: **an award is a row in a table, and the winner is resolved by a query over the winner
column, not by replaying events.** Recomputing last night is therefore idempotent.

An award is awarded only if the winner's count is `> 0` — a quiet day produces "No Award Winner" cards rather than
assigning the award to someone with nothing to show.

### Award types

The first column, `awardType`, is a single character that tells the daemon and the templates which metric backs the
award, and therefore which events are counted for it.

| Type | Name | Metric source | Examples |
| --- | --- | --- | --- |
| `W` | Weapon / action count | Rows in `hlstats_Events_*` matching an action code (the code is usually a weapon) | `Most Kills`, `AK47`, `Knife Maniac`, `Best Latency` |
| `O` | Objective / other | A non-weapon action code: objectives, assists, healing, headshots | `Top Defuser`, `Ubermedic`, `Headshot King` |
| `P` | Player-vs-player action | Actions performed *on* another player | `Dominator`, `King of vengence`, `Absolutely Stunning` |
| `V` | Victim side of a `P` action | The same events counted against the target | `Most dominated`, `Yellow Bellied Spies` |

Codes are free-form strings; the same code can appear under two types on purpose (`P` `domination` = "Dominator" for
the player doing it, `V` `domination` = "Most dominated" for the player it was done to). The unique key is
`(game, awardType, code)`.

## Cross-game core awards

These are the non-weapon awards that HLStatsX:CE ships for most games, plus the pseudo-weapon "meta" awards. The
`game` column is where the row first appears in `install.sql`; the same concept is duplicated per game.

| Award | Code | Type | Verb (UI text) | Counted metric | Games |
| --- | --- | --- | --- | --- | --- |
| Most Kills | `mostkills` | W | kills | Kills in the window | all |
| Most Valuable Player | `mvp1` | O | wins as Most Valuable Player | MVP/round-win awards | tf, cstrike |
| Best Latency | `latency` | W | ms average connection | Mean ping | all |
| Suicides | `suicide` | W | suicides | Self-kills | all |
| Team Killer | `teamkills` | W | team kills | Team kills | cstrike, tf |
| Headshot King | `headshot` | O | headshots | Headshot kills | cstrike, tf |
| Dominator | `domination` | P | dominations | Times you dominated someone | tf |
| Most dominated | `domination` | V | times dominated | Times you were dominated | tf |
| King of vengence | `revenge` | P | revenges | Revenges | tf |
| Most Bonus Points | `bonuspoints` | W | bonus points | Bonus round points | tf |
| Assistance | `kill assist` | O | kill assists | Kill assists | tf |
| Medic Assistance | `kill_assist_medic` | O | medic assists | Medic assists | tf |
| Capturer | `pointcaptured` | O | checkpoint captures | Control point captures | tf |
| Blocker | `captureblocked` | O | checkpoint blockings | Control point blocks | tf |
| The Mad Capper | `flagevent_captured` | O | flag captures | Flag captures | tf |
| Defender of the Flag | `flagevent_defended` | O | flag defenses | Flag defences | tf |
| Ubermedic | `chargedeployed` | O | deployed charges | Über/Kritz charges deployed | tf |
| Backstabber | `backstab` | O | backstabs | Backstabs | tf |
| Top Defuser | `Defused_The_Bomb` | O | bomb defusions | Bomb defusals | cstrike |
| Top Demolitionist | `Planted_The_Bomb` | O | bomb plantings | Bomb plants | cstrike |
| Top Hostage Rescuer | `Rescued_A_Hostage` | O | hostages rescued | Hostages rescued | cstrike |
| Top Hostage Killer | `killed_a_hostage` | O | hostages killed | Hostages killed | cstrike |
| Top Assassin | `Assassinated_The_VIP` | O | assassinations | VIP assassinations | cstrike |

## Counter-Strike: Source award catalog

The complete CS:S set as served by a live HLStatsX:CE 1.11 install (36 awards: 24 `W`, 12 `O`). This is the
canonical reference set — every shooter game gets an equivalent list, one weapon award per weapon.

| Award | Code | Type | Verb (UI text) |
| --- | --- | --- | --- |
| AK47 | `ak47` | W | kills with ak47 |
| AWP | `awp` | W | kills with awp |
| Colt M4A1 Carbine | `m4a1` | W | kills with m4a1 |
| Desert Eagle | `deagle` | W | kills with deagle |
| Dual Berretta Elites | `elite` | W | kills with elite |
| Five Seven | `fiveseven` | W | kills with fiveseven |
| Fusil Automatique | `famas` | W | kills with famas |
| G3 SG1 | `g3sg1` | W | kills with g3sg1 |
| Galil | `galil` | W | kills with galil |
| Glock | `glock` | W | kills with glock |
| Knife Maniac | `knife` | W | knifings |
| M3 Shotgun | `m3` | W | kills with m3 shotgun |
| Mac 10 | `mac10` | W | kills with mac10 |
| MP5 Navy | `mp5navy` | W | kills with mp5 |
| P 228 | `p228` | W | kills with p228 |
| P 90 | `p90` | W | kills with p90 |
| Para | `m249` | W | kills with m249 |
| Scout Elite | `scout` | W | kills with scout |
| SG 550 | `sg550` | W | kills with sg550 |
| SG 552 | `sg552` | W | kills with sg552 |
| Steyr Aug | `aug` | W | kills with aug |
| TMP | `tmp` | W | kills with tmp |
| UMP 45 | `ump45` | W | kills with ump45 |
| USP Master | `usp` | W | kills with usp |
| XM automatic Shotgun | `xm1014` | W | kills with xm1014 |
| Top grenadier | `grenade` | W | kills with grenade |
| Most Kills | `mostkills` | W | kills |
| Best Latency | `latency` | W | ms average connection |
| Suicides | `suicide` | W | suicides |
| Team Killer | `teamkills` | W | team kills |
| Headshot King | `headshot` | O | shots in the head |
| Top Defuser | `Defused_The_Bomb` | O | bomb defusions |
| Top Demolitionist | `Planted_The_Bomb` | O | bomb plantings |
| Top Hostage Killer | `killed_a_hostage` | O | hostages killed |
| Top Hostage Rescuer | `Rescued_A_Hostage` | O | hostages rescued |
| Most Valuable Player | `mvp1` | O | times earning Round MVP |

## Team Fortress 2 award catalog

HLStatsX:CE ships 125 awards for `realgame = tf`. This is the list that matters for gbans, since gbans' stats are
TF2-specific. Weapon awards are one per weapon code and get verbs like "kills with X"; the interesting ones are the
`O`/`P`/`V` awards below. Duplicated names ("Shotgun", "Pistol") are separate awards on separate weapon codes.

### Objective, support and player-vs-player awards

| Award | Code | Type | Verb | Counted metric |
| --- | --- | --- | --- | --- |
| Most Valuable Player | `mvp1` | O | wins as Most Valuable Player | MVP awards |
| Assistance | `kill assist` | O | kill assists | Assists |
| Medic Assistance | `kill_assist_medic` | O | medic assists | Medic assists |
| Capturer | `pointcaptured` | O | checkpoint captures | Point captures |
| Blocker | `captureblocked` | O | checkpoint blockings | Point blocks |
| The Mad Capper | `flagevent_captured` | O | flag captures | Flag captures |
| Defender of the Flag | `flagevent_defended` | O | flag defenses | Flag defences |
| Ubermedic | `chargedeployed` | O | deployed charges | ÜberCharges deployed |
| Rootin Tootin Shootin | `buff_deployed` | O | Buffs deployed | Buff banners deployed |
| Get behind me doctor! | `defended_medic` | O | Medics defended | Medics defended |
| Juice Loosener | `killed_charged_medic` | O | Charged Medics killed | Charged medics killed |
| Backstabber | `backstab` | O | backstabs | Backstabs |
| Headache | `headshot` | O | headshots | Headshot kills |
| Give It a Little Blow | `pyro_extinguish` | O | extinguishes with Flamethrower | Extinguishes (Pyro) |
| Douser | `sniper_extinguish` | O | extinguishes with Jarate | Extinguishes (Sniper) |
| Medic Extinguish | `medic_extinguish` | O | extinguishes with Heal Gun | Extinguishes (Medic) |
| Engineer Extinguish | `engineer_extinguish` | O | extinguishes with Dispenser | Extinguishes (Engineer) |
| Bob the Builder | `builtobject_obj_sentrygun` | O | sentry guns built | Sentries built |
| Mini Bob the Builder | `builtobject_obj_sentrygun_mini` | O | mini sentry guns built | Mini-sentries built |
| Dispenser Here! | `builtobject_obj_dispenser` | O | Dispensers built | Dispensers built |
| Super Sapper | `builtobject_obj_attachment_sapper` | O | sappers placed | Sappers placed |
| Say no to sentries | `killedobject_obj_sentrygun` | O | sentry guns destroyed | Sentries destroyed |
| Say no to mini sentries | `killedobject_obj_sentrygun_mini` | O | mini sentry guns destroyed | Mini-sentries destroyed |
| NO METAL FOR YOU! | `killedobject_obj_dispenser` | O | dispensers destroyed | Dispensers destroyed |
| One to beam up! | `teleport` | O | players Teleported | Teleports granted |
| Hungry Hungry Heavy | `sandvich` | O | sandviches eaten | Sandviches eaten |
| Dalokohs is delicious! | `dalokohs` | O | Dalokohs eaten | Dalokohs eaten |
| Don't Run, Its Just Steak | `steak` | O | Buffalo Steak Sandviches eaten | Steak eaten |
| Flattened | `hit_by_train` | O | deaths from train | Train deaths |
| Dominator | `domination` | P | dominations | Domination kills |
| King of vengence | `revenge` | P | revenges | Revenges |
| Absolutely Stunning | `stun` | P | stuns | Sandman stuns |
| Razor Breakin | `shield_blocked` | P | razorbacks broken | Razorbacks broken |
| Urine' For A Surprise | `jarate` | P | jarates | Jarate hits |
| Mmm, Ham | `steal_sandvich` | P | stolen Sandviches | Sandviches stolen |
| Most dominated | `domination` | V | times dominated | Times dominated |
| Broken Back | `shield_blocked` | V | razorbacks broken (sniper) | Razorbacks broken on you |
| Yellow Bellied Spies | `jarate` | V | victims jarated | Times jarated |

### Weapon and kill-type awards (`W`)

Counted per weapon code from the kill events. Names are HLStatsX:CE's own jokes and are kept verbatim so the
catalog can be compared one-to-one.

| Award | Code | Verb |
| --- | --- | --- |
| Most Kills | `mostkills` | kills |
| Most Bonus Points | `bonuspoints` | bonus points |
| Best Latency | `latency` | ms average connection |
| Doctor Assited Suicide | `suicide` | suicides |
| Top Sniper | `sniperrifle` | snipings |
| Submachine gun | `smg` | smg kills |
| Shotgun Soldier | `shotgun_soldier` | shotgun kills |
| Shotgun Pyro | `shotgun_pyro` | shotgun kills |
| Shotgun | `shotgun_primary` | shotgun kills |
| Shotgun Heavy | `shotgun_hwg` | shotgun kills |
| Fast and Furious | `scattergun` | scattergun kills |
| Wayne | `revolver` | revolver kills |
| Pistol | `pistol` | pistol kills |
| Scout Pistol | `pistol_scout` | pistol kills |
| Engineer | `allsentrykills` | sentry kills |
| Terminator | `minigun` | minigun kills |
| Stabber | `knife` | knifings |
| Pyro | `flamethrower` | flame burnings |
| Baseball freak | `bat` | bat kills |
| Soldier | `tf_projectile_rocket` | rocket kills |
| Remote Demolition Man | `tf_projectile_pipe_remote` | pipe bomb kills |
| Demolition Man | `tf_projectile_pipe` | pipe bomb kills |
| Engineer on Rage | `wrench` | wrench kills |
| Grave Digger | `shovel` | shovel kills |
| Axe-O-Mania | `fireaxe` | axe kills |
| Drunken Demoman | `bottle` | bottle kills |
| The Saw | `bonesaw` | sawed bones |
| Fisting king | `fists` | fistings |
| Now that's a knife | `club` | machete kills |
| The Injector | `syringegun_medic` | syringe kills |
| Axtinguisher | `axtinguisher` | kills with the axtinguisher |
| Backburner | `backburner` | burned backs |
| Blutsauger | `blutsauger` | times sucked blood |
| Flare Gun | `flaregun` | flare gun kills |
| Heavy surgery | `gloves` | KGB kills |
| Nataschas Friend | `natascha` | Natascha kills |
| Ubersaw | `ubersaw` | kills with ubersaw |
| Lucky Duck | `telefrag` | kills by telefrag |
| Deflected Flare | `deflect_flare` | kills with deflected flare |
| Deflected Grenade | `deflect_promode` | kills with deflected grenade |
| On the Rebound | `deflect_rocket` | kills with deflected rocket |
| Deflected Sticky | `deflect_sticky` | kills with deflected sticky |
| Deflected Arrow | `deflect_arrow` | kills with deflected arrow |
| POW! Ha Ha | `taunt_heavy` | kills with heavy taunt |
| Hadouken | `taunt_pyro` | kills with Hadouken |
| Who wants some of this? | `force_a_nature` | kills with the Force-A-Nature |
| Diplomatic Immunity | `ambassador` | kills with the Ambassador |
| Quivering Fool | `tf_projectile_arrow` | kills with the Huntsman |
| Fire Flight | `tf_projectile_arrow_fire` | kills with the Flaming Huntsman |
| Dangerous Crab | `taunt_spy` | spy taunt kills |
| Robin Hood | `taunt_sniper` | sniper taunt kills |
| Not even winded | `taunt_scout` | scout taunt kills |
| Sword Swallowers | `taunt_demoman` | Demoman taunt kills |
| Good-bye Cruel Worlds | `taunt_soldier` | Soldier taunt kills |
| Oktoberfest! | `taunt_medic` | medic taunt kills |
| Mixed ya right up! | `robot_arm_blender_kill` | Engineer taunt kills (Gunslinger) |
| Despite all my rage there's a Guitar on your head | `taunt_guitar_kill` | Engineer taunt kills (Guitar) |
| Pumpkin Bomber | `tf_pumpkin_bomb` | kills with a pumpkin bomb |
| Batter Up! | `sandman` | kills with the Sandman |
| Fly Ball | `ball` | kills with the Baseball |
| Skill Rockets | `rocketlauncher_directhit` | kills with the Direct Hit |
| Prospectors Piercings | `unique_pickaxe` | kills with the Equalizer |
| Swords a Slicing | `sword` | kills with the Eyelander |
| Skill Stickies | `sticky_resistance` | kills with the Scottish Resistance |
| Got something for ya! | `demoshield` | kills with the Chargin' Targe |
| Come on ride THE PAIN TRAIN | `paintrain` | kills with The Pain Train |
| Homewreckin | `sledgehammer` | kills with The Homewrecker |
| The Tribalman's Shiv | `tribalkukri` | kills with The Tribalman's Shiv |
| Scotsman's Skullcutter | `battleaxe` | kills with The Scotsman's Skullcutter |
| Justified Kills | `frontier_justice` | kills with the Frontier Justice |
| It's Little and Cute and Ben's Sister Likes It | `obj_minisentry` | Mini Sentry Gun kills |
| Slings Slung | `robot_arm` | kills with the Gunslinger |
| One, Two, Punch! | `robot_arm_combo_kill` | Gunslinger Combo Kills |
| We've got a bleeder | `bleed_kill` | bleed kills |
| Southern This! | `southern_hospitality` | kills with the Southern Hospitality |
| Rustlers Wrangled | `wrangler_kill` | kills with the Wrangler |
| Take your Vita-Saws | `battleneedle` | kills with The Vita-Saw |
| Powerjacking | `powerjack` | kills with The Powerjack |
| Degreased | `degreaser` | kills with The Degreaser |
| Stopping Short | `short_stop` | kills with The Shortstop |
| Something's Fishy | `holy_mackerel` | kills with The Holy Mackerel |
| Ranged | `letranger` | kills with the L'Etranger |
| It goes on and on... | `eternal_reward` | kills with Your Eternal Reward |
| Fried Egg | `fryingpan` | kills with the Frying Pan |
| George Bushwacka | `bushwacka` | kills with The Bushwacka |
| It's Urgent | `gloves_running_urgently` | kills with the Gloves of Running Urgently |
| What's in the box? | `blackbox` | kills with The Black Box |
| Down Under | `sydney_sleeper` | kills with The Sydney Sleeper |

## Custom awards that work for TF2

HLStatsX:CE ships a fixed list, but every active community extends it. Three distinct sources add awards, and all
three are worth considering for gbans.

### Special `W` codes built into the daemon

The admin award editor (`admintasks/awards_weapons.php`) exposes a fixed set of pseudo-weapon codes that are
resolved by the daemon rather than by a weapon code in the kill log. They are not shipped as TF2 awards, but they
work for any game the daemon tracks and are the most commonly added "free" awards.

| Code | Name commonly used | Verb | Counts | gbans source |
| --- | --- | --- | --- | --- |
| `mostkills` | Most Kills | kills | Kills | Shipped for TF2 already |
| `bonuspoints` | Most Bonus Points | bonus points | Bonus round points | Shipped for TF2 already |
| `suicide` | Suicides | suicides | Suicides | Shipped for TF2 already |
| `connectiontime` | Play Time | s in game | Total connected seconds | Derivable from `match_round.tick_start`/`tick_end`, not in a view |
| `killstreak` | Slayer | kill streak | Longest run of kills without dying | `match_event` (`killstreak_ended`) |
| `deathstreak` | Victim | death streak | Longest run of deaths without a kill | `match_event` (`killstreak_ended`) |
| `allsentrykills` | Engineer | sentry kills | Kills by your sentry gun | Variant `obj_sentrygun` |
| `teamkills` | Team Killer | team kills | Team kills | Not recorded (dropped at parse time) |
| `latency` | Best Latency | ms average connection | Mean ping | Not recorded |

### Awards added by HLStatsX:CE's own update files

These were added to existing installs by `web/updater/*.php`, and are the project's own worked examples of custom
TF2 awards. `web/updater/66.php` doubles as the documented template for adding a new award — it spells out the
`W`/`O`/`P`/`V` type meanings and the action flags (`for_PlayerActions`, `for_PlayerPlayerActions`,
`for_TeamActions`, `for_WorldActions`).

| Award | Code | Type | Verb | Counts | gbans source |
| --- | --- | --- | --- | --- | --- |
| Proceed to android hell | `builtobject_obj_teleporter` | O | teleporters built | Teleporters built | `objects_built` (not split by building) |
| Take a walk! | `killedobject_obj_teleporter` | O | teleporters killed | Teleporters destroyed | `objects_destroyed` (not split) |
| Sap This! | `killedobject_obj_attachment_sapper` | O | sappers removed | Sappers removed | `match_event` (`sapper_placed`) |
| Blades of Glory | `death_sawblade` | O | deaths to a sawblade | Sawblade deaths | `environmental_deaths` (no cause split) |
| In and Out | `player_penetration` | O | players penetrated | Players penetrated | Not recorded |
| Creamed | `madmilk` | P | Mad Milk hits | Mad Milk hits | Not recorded |
| Don't Run, Its Just Steak | `steak` | O | Buffalo Steak Sandviches eaten | Steak eaten | Not recorded |
| Forward glorious cart! | `escort_score` | O | Cart Escorts | Cart escort points | `captures` (payload not split out) |
| Prospectors Piercings | `unique_pickaxe` | W | kills with the Equalizer | Equalizer kills | Variant `unique_pickaxe` |

### Community custom award pack

The awards server owners most often hand-write on top of the shipped set. None of these are in `install.sql`; they
come from `Player Actions` in `hlstats_Actions` that ship with no matching award row. All but the last three are
pure counters gbans already has.

| Award | Verb | Counts | gbans source |
| --- | --- | --- | --- |
| Healing Hands | health healed | Healing done | `healing` |
| Ubermensch | ubercharges deployed | ÜberCharges | `charges_uber` (plus `charges_kritz`, `charges_vacc`, `charges_quickfix`) |
| Damage Dealer | damage dealt | Damage | `damage` |
| Punching Bag | damage taken | Damage taken | `damage_taken` |
| Most Deaths | deaths | Deaths | `deaths` |
| Helping Hand | assists | Assists | `assists` |
| Most Points | points | Points | `points` |
| Headhunter | headshot kills | Headshots | `headshot_kills` |
| Backstabber | backstabs | Backstabs | `backstab_kills` |
| Sky's the Limit | airshots | Airshots | `airshots` |
| Vengeful | revenges | Revenges | `revenges` |
| Dominating | dominations | Dominations | `dominations` |
| The Mad Capper | captures | Captures | `captures` |
| Blocker | captures blocked | Blocks | `captures_blocked` |
| Bob the Builder | objects built | Buildings built | `objects_built` |
| Demolition Man | objects destroyed | Buildings destroyed | `objects_destroyed` |
| Dropper | ubers dropped | Übers dropped | `dropped_ubers` |
| First Blood | first kills | First kill of a round | `match_event` kill ordering, not in a view |
| Crit Kills | critical kills | Crit kills | Not recorded separately |
| Longest Kill | longest kill distance | Furthest kill | `match_event` killer/victim positions, not in a view |

The three non-counter rows are the reason `match_event` matters: it stores per-tick kill rows with
`killer_position` and `victim_position`, plus a `killstreak_ended` event. Killstreak, first-blood and longest-kill
can then all be computed without any new parsing — they just cannot be answered from the aggregated views alone,
so each needs its own ranked query against `match_event` rather than a read of `stats_summary_*_view`.

## Coverage against gbans stats

gbans already computes almost every counter these awards need. `match_round_player` (per round, per player) carries
`kills`, `assists`, `deaths`, `suicides`, `damage`, `damage_taken`, `dominations`, `dominated`, `revenges`,
`revenged`, `airshots`, `headshots`, `headshot_kills`, `backstabs`, `backstab_kills`, `shots`, `hits`, `healing`,
`charges_uber`/`_kritz`/`_vacc`/`_quickfix`, `drops`, `near_full_charge_death`, `objects_built`,
`objects_destroyed`, `captures`, `captures_blocked`, `extinguishes`, `ignites`, `points`, `bonus_points`, `mvp`, and
the scoreboard variants. `match_round_player_variants` carries the same counters per weapon/class variant, which is
where the per-weapon awards come from.

`stats_summary_daily_overall_view` and `stats_summary_daily_variants_view` already aggregate those by
`(date_bucket, stats_bucket_id, steam_id)`, and the weekly/monthly/yearly/all-time views do the same over wider
windows — so an award pass is a ranked read over views that are refreshed by `Stats.RefreshViews` on the
`stats_refresh_schedule` cron (default `5 0 * * *`).

| Award concept | gbans source | Status |
| --- | --- | --- |
| Most Kills, Most Bonus Points, Most Points | `kills`, `bonus_points`, `points` | Ready |
| Per-weapon awards | `stats_summary_daily_variants_view` by `variant` | Ready |
| Headshot kills, Backstabs, Airshots | `headshot_kills`, `backstab_kills`, `airshots` | Ready |
| Dominator / Most dominated / Revenges | `dominations`, `dominated`, `revenges`, `revenged` | Ready |
| Assists, Medic Assistance | `assists`, `scoreboard_assists` | Ready |
| Ubermedic, Kritz, Vaccinator, QuickFix | `charges_uber`, `charges_kritz`, `charges_vacc`, `charges_quickfix` | Ready |
| Dropped übers, near-full-charge deaths | `dropped_ubers`, `near_full_charge_death` | Ready |
| Healing (most healing, most healing per minute) | `healing`, `heals`, `healed`, `crossbow_heals` | Ready |
| Capturer / Blocker | `captures`, `captures_blocked` | Ready |
| Builder / Destroyer | `objects_built`, `objects_destroyed` | Ready |
| Extinguish awards | `extinguishes` | Ready, but per class is not split out |
| Most Valuable Player | `mvp` | Not in a view: `match_round_player.mvp` is a per-round flag with no aggregate column |
| Suicides, Deaths (most deaths) | `suicides`, `deaths` | Ready |
| Most damage, most damage taken | `damage`, `damage_taken` | Ready |
| Killstreak, deathstreak, first blood, longest kill | `match_event` kill rows and `killstreak_ended` | Ready, but needs an aggregation not present in the views |
| Play time | `match_round.tick_start`/`tick_end` | Derivable, not aggregated |
| Teleporter / sapper specific awards | `match_event` (`building_*`, `sapper_placed`) | Ready, needs a building-type filter |
| Best Latency | — | **Missing.** No ping is recorded per player in the parsed stats. |
| Team Killer | — | **Missing.** Team kills are excluded at parse time, not counted. |
| Hostage / bomb / VIP objectives | — | **Missing.** CS:S-only; gbans has no such events. |
| Flattened (train deaths) | `environmental_deaths` | Partial — no cause breakdown. |
| Jarate / Sandman stun / Razorback | — | **Missing.** These are player-vs-player actions the parser does not emit. |
| Weapon pickup, sandvich eaten, teleports granted | `teleports`, `ammo_packs`, `health_packs` | Partial |

## The award model gbans implements

Status: the catalog, storage and the nightly pass are implemented in `internal/stats/awards.go` and
`internal/stats/awards_repo.go` (migration `000150_player_awards`). The `match_event` awards are not.

Deliberate differences from HLStatsX:CE, which resolve the problems in its model (a single mutable winner per award
loses history when a player retakes an award on the same day, and "global" is an unbounded all-time race that is
decided once and never moves again):

1. **Award definitions are code, not database rows.** A fixed Go slice of definitions (key, category, title, verb,
   scope, metric, direction) that is seeded into an `award_definition` table on startup. No admin UI to add codes,
   no `game` dimension — gbans is TF2-only, and stats buckets already do the game-mode split.
2. **Scope is part of the award key.** `daily`, `weekly`, `monthly`, `yearly`, `alltime` instead of just
   daily/global. Each scope is resolved independently over its own stats view.
3. **Results are immutable.** Every pass inserts one `award_grant` row per `(scope, period_start, award_key)` with
   the winner, the count and a `resolved_at`. Re-running a pass for a closed period is a no-op if a grant already
   exists, so a retried or manually re-triggered cron cannot rewrite history. This is what the existing
   `hlstats_Players_Awards` table was trying to do.
4. **Eligibility is gated on matches played**, per the original goal: a player must have at least
   `minMatches` completed matches inside the period to be ranked at all. This keeps a single lucky round out of the
   daily boards, which the 5-kill threshold on the leaderboards does not fully prevent. The threshold is per scope:
   daily 2, weekly 5, monthly 10, yearly 15, all-time 25. It is currently a code constant per scope, not a config
   key, because the config table is proto-backed and adding a knob is a separate change.
5. **Ties are broken deterministically**, never by row order: primary metric descending, then `points`, then
   `steam_id` ascending. A tie produces one winner, not several.
6. **Two resolver shapes, one grant table.** Most awards are a ranked read of a summary view. The `match_event`
   awards — killstreak, deathstreak, first blood, longest kill — need a per-event query and their own resolver.
   Only the view resolver is implemented; the event ones are the next step.

### Tables

| Table | Columns |
| --- | --- |
| `award_definition` | `award_key` PK, `category`, `title`, `verb`, `metric`, `tiebreak`, `variant` — synced from code on every run |
| `award_grant` | `award_grant_id` PK, `award_key` FK, `scope`, `period_start`, `stats_bucket_id` FK, `steam_id` FK, `count`, `resolved_at`; unique on `(award_key, scope, period_start, stats_bucket_id)` |

Grants are per concrete stats bucket rather than a synthetic "all buckets" row, because the summary views are
already grouped by bucket and the stats pages work the same way.

Because `award_definition` is seeded from code, adding a custom award is one entry in the Go slice plus, for the
`match_event` shapes, one query. That is the whole reason for preferring definitions-as-code over the
HLStatsX:CE admin editor: the custom pack in this document should be a data change, not a migration.

### Pass order

The award pass is chained to the end of `Stats.UpdateDailyViews`, immediately after `Stats.RefreshViews` completes —
it has no cron entry of its own, so it can never rank a stale view. A failed refresh returns before the award pass
runs. Order per run: the daily window, then weekly/monthly/yearly when yesterday closed them, then a rolling
all-time recompute.

The admin `RefreshStats` RPC calls `RefreshViews` directly and deliberately does not run the award pass, so an
operator forcing a leaderboard refresh does not also pay for the much heavier award resolution.

## Not portable, and why

| HLStatsX:CE award | Why gbans cannot do it |
| --- | --- |
| Best Latency | Ping is not part of the parsed demos; it would need a live server source. |
| Team Killer | Team kills are dropped at parse time; counting them would change how stats are built. |
| Hostage / bomb / VIP awards | CS:S objectives, not TF2 game modes. |
| Sandman stun, Jarate, Razorback | Player-vs-player action events the parser does not record. |
| Per-class extinguishes | `extinguishes` is one counter; the variant table stores it per weapon, not per extinguishing class. |

## Open questions

- Awards have no frontend surface yet; `Repository.Awards` is there for the page to use.
- All-time awards are recomputed every night. That is cheap at the current data volume, but it is the first thing
  that will need an incrementality story.
- Per-scope minimum matches should move from code constants to admin-editable settings once the config proto change
  is worth making.

## Next steps

1. `match_event` resolvers for killstreak, deathstreak, first blood and longest kill.
2. Expose grants over RPC, then the player award history and per-day award grid.
3. Make the per-scope minimum matches configurable.
