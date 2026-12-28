-- McDonald Home: mark a box as destroyed and keep the date (app 2.28.0). Run after 022.
-- Paste into Supabase SQL Editor > New query > Run. Safe to run again. Remove it with 023_destroyed_boxes_undo.sql.
--
-- Only an admin can mark a box destroyed or undo it (enforced here, not just in the app).
-- A destroyed box keeps its number, photos, contents and history. It drops out of shelves, search and labels,
-- and is listed under Organizer > Destroyed boxes with the date it was marked and who marked it.

alter table public.boxes add column if not exists destroyed_at timestamptz;
alter table public.boxes add column if not exists destroyed_by text;
create index if not exists boxes_destroyed_idx on public.boxes(destroyed_at) where destroyed_at is not null;

-- Only an admin can mark a box destroyed, change the date, or undo it.
create or replace function public.guard_box_destroyed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.destroyed_at is not null)
     or (tg_op = 'UPDATE' and (new.destroyed_at is distinct from old.destroyed_at or new.destroyed_by is distinct from old.destroyed_by)) then
    if not public.is_admin() then
      raise exception 'Only an admin can mark a box destroyed or undo it.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists boxes_guard_destroyed on public.boxes;
create trigger boxes_guard_destroyed before insert or update on public.boxes
  for each row execute function public.guard_box_destroyed();
