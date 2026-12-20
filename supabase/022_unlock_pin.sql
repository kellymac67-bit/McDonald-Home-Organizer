-- McDonald Home: 4-digit PIN for Unlock and Open garage (app 2.27.0, bridge 1.2.4). Run after 021.
-- Paste into Supabase SQL Editor > New query > Run. Safe to run again. Remove it with 022_unlock_pin_undo.sql.
--
-- Each person with "Can lock/unlock doors and open the garage" sets their own 4-digit PIN in the app.
-- Unlocking a door or opening the garage from the app then needs that PIN. The PIN is checked here in the
-- database (not on the phone), stored only as a scrambled hash, and nobody can read it, not even admins.
-- 5 wrong PINs in a row block that person's unlocking for 15 minutes and send a phone alert.
-- Locking and closing stay one tap. Automation "Ask" buttons and the smoke/CO alert's unlock button are unchanged.

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.member_pins (
  email         text primary key,
  pin_hash      text not null,
  set_at        timestamptz not null default now(),
  set_by        text,
  fails         int not null default 0,
  locked_until  timestamptz
);
alter table private.member_pins enable row level security;   -- no policies: only the functions below touch it
revoke all on private.member_pins from public, anon, authenticated;

-- Lockout alerts for the bridge to send as phone alerts.
create table if not exists public.pin_alerts (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  email     text not null,
  notified  boolean not null default false
);
alter table public.pin_alerts enable row level security;
drop policy if exists pin_alerts_read   on public.pin_alerts;
drop policy if exists pin_alerts_bridge on public.pin_alerts;
create policy pin_alerts_read   on public.pin_alerts for select using (public.is_admin() or public.is_bridge());
create policy pin_alerts_bridge on public.pin_alerts for update using (public.is_bridge()) with check (public.is_bridge());
grant select, update on public.pin_alerts to authenticated;
revoke all on public.pin_alerts from anon;

-- Set or change my own PIN. Changing an existing PIN needs the old one.
create or replace function public.set_my_pin(p_pin text, p_old text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare me text := public.my_email(); r private.member_pins;
begin
  if not public.can_unlock() then return jsonb_build_object('ok', false, 'msg', 'You don''t have permission to unlock doors'); end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then return jsonb_build_object('ok', false, 'msg', 'The PIN must be exactly 4 numbers'); end if;
  if p_pin ~ '^(.)\1{3}$' or '0123456789' like '%' || p_pin || '%' or '9876543210' like '%' || p_pin || '%' then
    return jsonb_build_object('ok', false, 'msg', 'Too easy to guess — avoid 1111 or 1234');
  end if;
  select * into r from private.member_pins where email = me;
  if found then
    if r.locked_until > now() then return jsonb_build_object('ok', false, 'msg', 'Too many wrong PINs — try again in a few minutes'); end if;
    if p_old is null or extensions.crypt(p_old, r.pin_hash) <> r.pin_hash then
      update private.member_pins set fails = fails + 1,
        locked_until = case when fails + 1 >= 5 then now() + interval '15 minutes' end
      where email = me;
      return jsonb_build_object('ok', false, 'msg', 'Your current PIN is wrong');
    end if;
  end if;
  insert into private.member_pins (email, pin_hash, set_at, set_by, fails, locked_until)
  values (me, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), now(), me, 0, null)
  on conflict (email) do update set pin_hash = excluded.pin_hash, set_at = now(), set_by = me, fails = 0, locked_until = null;
  return jsonb_build_object('ok', true);
end $$;

-- Admin: clear someone's PIN so they set a new one (also clears a lockout).
create or replace function public.reset_member_pin(p_email text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an admin can reset a PIN'; end if;
  delete from private.member_pins where email = lower(p_email);
end $$;

-- Who has a PIN (admins see everyone, others only themselves). Never returns the PIN.
create or replace function public.pin_status() returns table (email text, has_pin boolean, locked_until timestamptz)
language sql stable security definer set search_path = public as $$
  select m.email, p.email is not null, case when p.locked_until > now() then p.locked_until end
  from members m left join private.member_pins p on p.email = m.email
  where public.is_admin() or m.email = public.my_email()
$$;

-- Unlock a door / open the garage with my PIN. Returns {ok, id} or {ok:false, msg}.
create or replace function public.unlock_with_pin(p_entity text, p_action text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare me text := public.my_email(); r private.member_pins; left_ int; cmd bigint; nm text;
begin
  if p_action not in ('unlock', 'open') then return jsonb_build_object('ok', false, 'msg', 'Only unlock or open needs a PIN'); end if;
  if not public.can_unlock() then return jsonb_build_object('ok', false, 'msg', 'You don''t have permission to unlock doors'); end if;
  select * into r from private.member_pins where email = me for update;
  if not found then return jsonb_build_object('ok', false, 'msg', 'Set your unlock PIN first', 'no_pin', true); end if;
  if r.locked_until > now() then
    return jsonb_build_object('ok', false, 'msg', format('Too many wrong PINs — unlocking is blocked until %s',
      to_char(r.locked_until at time zone 'America/Los_Angeles', 'FMHH12:MI am')), 'locked', true);
  end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' or extensions.crypt(p_pin, r.pin_hash) <> r.pin_hash then
    if r.fails + 1 >= 5 then
      update private.member_pins set fails = 0, locked_until = now() + interval '15 minutes' where email = me;
      insert into public.pin_alerts (email) values (me);
      select coalesce(nullif(display_name, ''), name, p_entity) into nm from ha_devices where entity_id = p_entity;
      insert into public.ha_activity (entity_id, name, kind, event, by_who)
      values (p_entity, coalesce(nm, p_entity), 'lock', 'Blocked — 5 wrong PINs', me);
      return jsonb_build_object('ok', false, 'msg', 'Wrong PIN. Unlocking is blocked for 15 minutes.', 'locked', true);
    end if;
    update private.member_pins set fails = r.fails + 1 where email = me;
    left_ := 5 - (r.fails + 1);
    return jsonb_build_object('ok', false, 'msg', format('Wrong PIN — %s %s left', left_, case when left_ = 1 then 'try' else 'tries' end));
  end if;
  update private.member_pins set fails = 0 where email = me;
  perform set_config('app.pin_ok', '1', true);
  insert into public.ha_commands (entity_id, action) values (p_entity, p_action) returning id into cmd;
  perform set_config('app.pin_ok', '', true);
  return jsonb_build_object('ok', true, 'id', cmd);
end $$;

revoke all on function public.set_my_pin(text, text), public.reset_member_pin(text), public.pin_status(), public.unlock_with_pin(text, text, text) from public, anon;
grant execute on function public.set_my_pin(text, text), public.reset_member_pin(text), public.pin_status(), public.unlock_with_pin(text, text, text) to authenticated;

-- From now on, unlock / open can only be sent through unlock_with_pin(). Lock / close stay as they were.
drop policy if exists cmd_insert on public.ha_commands;
create policy cmd_insert on public.ha_commands for insert with check (
  case when action = 'snapshot' then public.can_see_cameras()
       when action in ('unlock','open') then public.can_unlock() and coalesce(current_setting('app.pin_ok', true), '') = '1'
       when action in ('lock','close') then public.can_unlock()
       else public.can_control() end);
