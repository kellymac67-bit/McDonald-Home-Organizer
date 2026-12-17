-- McDonald Home: emergency page for fire / EMS (app 2.24.0, bridge 1.2.2). Run after 019.
-- Paste into Supabase SQL Editor > New query > Run. Safe to run again. Remove it with 020_emergency_undo.sql.
--
-- Responders scan the QR sign at the entry, open /e and type the code you gave the fire district.
-- The "emergency" Edge Function checks the code and hands out the responder part of the house tour
-- (photos marked Family only are left out) plus the info below. Fire mode: when a smoke or CO alarm
-- reported by the bridge goes off, the page opens without the code for 6 hours (changeable).

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- What the page shows (one row). Family members can read it; admins change it.
create table if not exists public.emergency_info (
  id              int primary key default 1 check (id = 1),
  enabled         boolean not null default false,
  people          text not null default '',          -- who lives there / who may be home
  contacts        jsonb not null default '[]'::jsonb, -- [{name, phone}]
  entry           text not null default '',          -- gate, key box, which door
  notes           text not null default '',
  floorplan_path  text,                              -- in the private 'tour' bucket
  fire_minutes    int not null default 360 check (fire_minutes between 30 and 2880),
  fire_until      timestamptz,                       -- page opens without the code until then
  code_set_at     timestamptz,
  updated_at      timestamptz not null default now(),
  updated_by      text
);
insert into public.emergency_info (id) values (1) on conflict do nothing;
alter table public.emergency_info enable row level security;
drop policy if exists emerg_read  on public.emergency_info;
drop policy if exists emerg_write on public.emergency_info;
create policy emerg_read  on public.emergency_info for select using (public.is_member());
create policy emerg_write on public.emergency_info for update using (public.is_admin()) with check (public.is_admin());

create or replace function public.touch_emergency_info() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin() then new.updated_at := now(); new.updated_by := public.my_email(); end if;
  if jsonb_typeof(new.contacts) <> 'array' then raise exception 'Bad contacts'; end if;
  if new.code_set_at is distinct from old.code_set_at and coalesce(current_setting('app.emerg_code', true), '') <> '1' then
    new.code_set_at := old.code_set_at;   -- only set_emergency_code() changes this
  end if;
  return new;
end $$;
drop trigger if exists emergency_info_touch on public.emergency_info;
create trigger emergency_info_touch before update on public.emergency_info
  for each row execute function public.touch_emergency_info();

-- The code itself, hashed, where nobody can read it (not even admins).
create table if not exists private.emergency_code (
  id         int primary key default 1 check (id = 1),
  code_hash  text not null,
  set_by     text,
  set_at     timestamptz not null default now()
);
alter table private.emergency_code enable row level security;   -- no policies: only the owner (functions) can touch it
revoke all on private.emergency_code from public, anon, authenticated;

create or replace function public.set_emergency_code(p_code text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare c text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
begin
  if not public.is_admin() then raise exception 'Only an admin can change the code'; end if;
  if length(c) < 6 then raise exception 'Use at least 6 letters or numbers'; end if;
  insert into private.emergency_code (id, code_hash, set_by, set_at)
  values (1, extensions.crypt(c, extensions.gen_salt('bf', 8)), public.my_email(), now())
  on conflict (id) do update set code_hash = excluded.code_hash, set_by = excluded.set_by, set_at = excluded.set_at;
  perform set_config('app.emerg_code', '1', true);
  update public.emergency_info set code_set_at = now() where id = 1;
  perform set_config('app.emerg_code', '', true);
end $$;
revoke all on function public.set_emergency_code(text) from public, anon;
grant execute on function public.set_emergency_code(text) to authenticated;

-- Every open (and failed try). The bridge turns new rows with notify = true into phone alerts.
create table if not exists public.emergency_views (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  event      text not null check (event in ('opened','fire_open','failed','locked_out','fire_on')),
  ip         text not null default '',
  agent      text not null default '',
  notify     boolean not null default false,
  notified   boolean not null default false
);
create index if not exists emergency_views_at_idx on public.emergency_views(at desc);
create index if not exists emergency_views_ip_idx on public.emergency_views(ip, at desc);
alter table public.emergency_views enable row level security;
drop policy if exists ev_read   on public.emergency_views;
drop policy if exists ev_bridge on public.emergency_views;
create policy ev_read   on public.emergency_views for select using (public.is_member() or public.is_bridge());
create policy ev_bridge on public.emergency_views for update using (public.is_bridge()) with check (public.is_bridge());

-- Fire mode: a smoke / CO / gas alarm turning on opens the page for fire_minutes.
create or replace function public.emergency_fire_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'binary_sensor' and new.device_class in ('smoke', 'carbon_monoxide', 'gas')
     and new.state = 'on' and old.state is distinct from 'on' then
    update public.emergency_info
       set fire_until = greatest(coalesce(fire_until, now()), now() + make_interval(mins => fire_minutes))
     where id = 1 and enabled;
    if found then
      insert into public.emergency_views (event, agent, notify)
      values ('fire_on', coalesce(nullif(new.display_name, ''), new.name, new.entity_id), true);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ha_devices_fire on public.ha_devices;
create trigger ha_devices_fire after update of state on public.ha_devices
  for each row execute function public.emergency_fire_check();
