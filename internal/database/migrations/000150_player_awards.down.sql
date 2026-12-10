begin;

alter table config drop column if exists general_awards_enabled;

drop table if exists award_grant;
drop table if exists award_definition;

commit;
