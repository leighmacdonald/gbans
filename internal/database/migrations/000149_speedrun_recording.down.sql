begin;

drop index if exists speedrun_match_id_idx;

alter table if exists speedrun_capture
    drop column if exists match_round_id;

alter table if exists speedrun
    drop constraint if exists speedrun_category_nonempty,
    drop column if exists side,
    drop column if exists match_id;

alter table if exists server
    drop column if exists speedrun_category,
    drop column if exists speedruns_enabled;

commit;
