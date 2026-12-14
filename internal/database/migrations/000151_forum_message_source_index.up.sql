begin;

-- The profile page lists the threads a player was most recently active in,
-- which reads forum_message by author. Without this the lookup falls back to a
-- sequential scan of the whole table.
create index if not exists forum_message_source_created_idx
    on forum_message (source_id, created_on desc);

commit;
