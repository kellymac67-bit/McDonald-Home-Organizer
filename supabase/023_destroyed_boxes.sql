-- McDonald Home: mark a box as destroyed and keep the date (app 2.28.0). Run after 022.
-- Paste into Supabase SQL Editor > New query > Run. Safe to run again. Remove it with 023_destroyed_boxes_undo.sql.
--
-- A destroyed box keeps its number, photos, contents and history. It drops out of shelves, search and labels,
-- and is listed under Organizer > Destroyed boxes with the date it was marked and who marked it.

alter table public.boxes add column if not exists destroyed_at timestamptz;
alter table public.boxes add column if not exists destroyed_by text;
create index if not exists boxes_destroyed_idx on public.boxes(destroyed_at) where destroyed_at is not null;
