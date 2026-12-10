begin;

-- Player awards (see awards.md).
--
-- The award catalog is defined in Go (internal/stats/awards.go) and synced into
-- award_definition on every award run, so adding an award is a code change and
-- never a migration. The table exists so grants can reference a definition and
-- so the catalog is queryable by the web layer.

create table if not exists award_definition (
  award_key   text primary key,
  category    text not null,
  title       text not null,
  verb        text not null,
  -- Column of the stats summary view the award ranks players by.
  metric      text not null,
  -- Optional secondary sort column used to break ties (empty when the view
  -- has no such column, e.g. the variant views have no points).
  tiebreak    text not null default '',
  -- Weapon/class variant code for variant-view awards; empty for overall.
  variant     text not null default '',
  created_on  timestamptz not null default now(),
  updated_on  timestamptz not null default now()
);

-- One immutable podium per award, scope and period. Rank 1..3 is stored so the
-- awards page can show a top three without re-querying the summary views. A
-- re-run of a closed period inserts nothing because of the unique constraint,
-- so a retried or manually triggered award run can never rewrite history.
create table if not exists award_grant (
  award_grant_id  bigserial primary key,
  award_key       text not null references award_definition (award_key) on delete cascade,
  scope           text not null check (scope in ('daily', 'weekly', 'monthly', 'yearly', 'alltime')),
  -- Start of the awarded window, already truncated to the scope unit
  -- (day/week/month/year). All-time awards use the epoch.
  period_start    timestamptz not null,
  stats_bucket_id integer not null references stats_bucket (stats_bucket_id) on delete cascade,
  -- 1 = winner, 2 and 3 = runners up.
  rank            integer not null check (rank between 1 and 3),
  steam_id        bigint not null references person (steam_id) on delete cascade,
  count           bigint not null,
  resolved_at     timestamptz not null default now(),
  unique (award_key, scope, period_start, stats_bucket_id, rank)
);

create index if not exists award_grant_steam_id_idx on award_grant (steam_id, resolved_at desc);

create index if not exists award_grant_period_idx on award_grant (scope, period_start desc);

-- Global switch for the award pass and every awards surface in the web app.
-- Off by default like the other feature toggles, so a deployment opts in.
alter table config add column if not exists general_awards_enabled boolean not null default false;

commit;
