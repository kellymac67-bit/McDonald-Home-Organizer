-- McDonald Home: removes "destroyed" boxes (023_destroyed_boxes.sql). Boxes that were marked destroyed become normal boxes again.
-- Also revert the app to 2.27.x, or it keeps trying to save the destroyed date.
drop index if exists public.boxes_destroyed_idx;
alter table public.boxes drop column if exists destroyed_by;
alter table public.boxes drop column if exists destroyed_at;
