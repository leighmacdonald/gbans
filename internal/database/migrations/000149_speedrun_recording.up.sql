begin;

-- Speedrun recording is opt-in per server. The category is a snapshot of the
-- server's mode label at the time of import, so changing it later does not
-- rewrite historical runs.
alter table if exists server
    add column if not exists speedruns_enabled bool not null default false,
    add column if not exists speedrun_category text not null default '';

-- Tie runs to the match they were derived from. Every qualifying round of a
-- side is merged into a single run, so a match produces at most one run per
-- side. Forced re-imports delete the match, which cascades to any previously
-- recorded runs for it, so re-processing a demo cannot leave duplicates behind.
alter table if exists speedrun
    add column if not exists match_id uuid references match (match_id) on delete cascade,
    add column if not exists side text not null default '',
    add constraint speedrun_category_nonempty check (btrim(category) <> '');

-- Keep a pointer to the parsed round each split came from for future display.
alter table if exists speedrun_capture
    add column if not exists match_round_id int references match_round (round_id) on delete cascade;

create index if not exists speedrun_match_id_idx on speedrun (match_id);

commit;
