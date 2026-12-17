-- McDonald Home: 360° house tour (app 2.23.0). Run after 018.
-- Paste into Supabase SQL Editor > New query > Run. Safe to run again.
-- Remove it all with 019_house_tour_undo.sql.

-- One row holds the whole tour: rooms, doorway arrows and note pins (made on the PC with Home Tour.html).
create table if not exists public.house_tour (
  id          int primary key default 1 check (id = 1),
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  updated_by  text
);
alter table public.house_tour enable row level security;

drop policy if exists tour_read  on public.house_tour;
drop policy if exists tour_write on public.house_tour;
create policy tour_read  on public.house_tour for select using (public.is_member());
create policy tour_write on public.house_tour for all using (public.is_admin()) with check (public.is_admin());

create or replace function public.touch_house_tour() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now(); new.updated_by := public.my_email();
  if jsonb_typeof(new.data -> 'scenes') <> 'object' then raise exception 'That isn''t a tour file'; end if;
  return new;
end $$;
drop trigger if exists house_tour_touch on public.house_tour;
create trigger house_tour_touch before insert or update on public.house_tour
  for each row execute function public.touch_house_tour();

-- Private storage for the 360° photos and pin close-ups: family can look, only admins can change.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tour', 'tour', false, 20971520, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 20971520, allowed_mime_types = array['image/jpeg'];

drop policy if exists "family read tour"   on storage.objects;
drop policy if exists "admin add tour"     on storage.objects;
drop policy if exists "admin change tour"  on storage.objects;
drop policy if exists "admin delete tour"  on storage.objects;
create policy "family read tour"  on storage.objects for select to authenticated
  using (bucket_id = 'tour' and public.is_member());
create policy "admin add tour"    on storage.objects for insert to authenticated
  with check (bucket_id = 'tour' and public.is_admin());
create policy "admin change tour" on storage.objects for update to authenticated
  using (bucket_id = 'tour' and public.is_admin()) with check (bucket_id = 'tour' and public.is_admin());
create policy "admin delete tour" on storage.objects for delete to authenticated
  using (bucket_id = 'tour' and public.is_admin());
