-- McDonald Home: Chicken Heat settings in the app (More > Chicken Heat). Run after 015.
-- Paste into Supabase SQL Editor > New query > Run. Safe to run again.
-- Admins set when the heat lamp comes on and goes off. The bridge saves it into Home Assistant as the
-- "Chicken Heat by coop temperature" automation, so it keeps running on the Pi when the internet is down.
-- The first time, the bridge copies in the temperatures already set in Home Assistant.

create table if not exists public.ha_heat_controls (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (length(name) between 1 and 60),
  switch_entity    text not null,                       -- the heat lamp, e.g. switch.chicken_heat
  sensor_entity    text not null,                       -- the thermometer, e.g. sensor.monnit_coop_temperature
  ha_automation_id text,                                -- which Home Assistant automation it writes
  on_below         numeric not null default 35,         -- lamp on when it drops below this
  off_above        numeric not null default 50,         -- lamp off when it rises above this
  use_hours        boolean not null default false,      -- only run between start_time and end_time
  start_time       time not null default '18:00',
  end_time         time not null default '08:00',
  enabled          boolean not null default true,       -- off = the lamp is only switched by hand
  from_ha          boolean not null default false,      -- the bridge has copied in Home Assistant's own numbers
  updated_at       timestamptz not null default now(),
  constraint ha_heat_controls_temps check (on_below between -20 and 100 and off_above between -20 and 110 and off_above > on_below)
);

alter table public.ha_heat_controls enable row level security;
drop policy if exists heat_read   on public.ha_heat_controls;
drop policy if exists heat_write  on public.ha_heat_controls;
drop policy if exists heat_bridge on public.ha_heat_controls;
create policy heat_read   on public.ha_heat_controls for select using (public.is_member() or public.is_bridge());
create policy heat_write  on public.ha_heat_controls for all    using (public.is_admin())  with check (public.is_admin());
create policy heat_bridge on public.ha_heat_controls for update using (public.is_bridge()) with check (public.is_bridge());
grant select, insert, update, delete on public.ha_heat_controls to authenticated;
revoke all on public.ha_heat_controls from anon;

-- Chicken Heat, taking over the automation that was set up in Home Assistant
insert into public.ha_heat_controls (name, switch_entity, sensor_entity, ha_automation_id)
select 'Chicken Heat', 'switch.chicken_heat', 'sensor.monnit_coop_temperature', 'chicken_heat_by_coop_temp'
 where not exists (select 1 from public.ha_heat_controls);
