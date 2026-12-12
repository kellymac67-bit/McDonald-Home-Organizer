-- McDonald Home: Automations (More > Automations) — "When → Only if → Do". Run after 016.
-- Paste into Supabase SQL Editor > New query > Run. Safe to run again.
-- Each automation is saved into Home Assistant by the bridge (1.1.0+) as "Automation: <name>", so it runs on the Pi
-- even when the internet is down. To take all of this out again, run 017_automations_undo.sql.
--
-- Safety rule: an automation can lock the door and close the garage by itself, but never unlock or open them.
-- For those it can only ASK: a phone alert with a button, which works for a few minutes and then expires.

-- ============================================================
-- 1. Who may make automations (admins always; others when "Can make automations" is ticked)
-- ============================================================
alter table public.members add column if not exists can_automate boolean not null default false;

create or replace function public.can_automate() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where email = public.my_email() and (is_admin or can_automate))
$$;
grant execute on function public.can_automate() to authenticated;

-- ============================================================
-- 2. Automations
-- ============================================================
-- triggers:   [{"type":"reading","entity":"sensor.monnit_coop_temperature","op":"below","value":20,"for_min":0}, …]   any one starts it
-- conditions: [{"type":"sun","is":"dark"}, {"type":"state","entity":"switch.chicken_heat","is":"off"}, …]          all must be true
-- actions:    [{"type":"switch","entities":["switch.chicken_heat"],"to":"on"}, {"type":"alert","message":"…"}, …]   in order
create table if not exists public.ha_automations (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) between 1 and 60),
  icon           text not null default 'bolt',
  grp            text not null default 'other' check (grp in ('arrive','safety','animals','weather','power','other')),
  enabled        boolean not null default true,
  triggers       jsonb not null default '[]',
  conditions     jsonb not null default '[]',
  actions        jsonb not null default '[]',
  cooldown_min   int not null default 0 check (cooldown_min between 0 and 1440),
  run_request    jsonb,                     -- {"at":…, "by":…, "skip_conditions":true} — "Test it now" / "Run now"
  run_result     jsonb,                     -- written by the bridge: {"at":…, "ok":true, "text":"…"}
  created_by     text default public.my_email(),
  updated_by     text default public.my_email(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- What's allowed inside an automation (the bridge checks again before it writes anything into Home Assistant)
create or replace function public.ha_automation_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare x jsonb; doors boolean := false;
begin
  if public.is_bridge() then
    -- the bridge only reports results back
    if tg_op = 'UPDATE' and (new.triggers, new.conditions, new.actions, new.enabled, new.name, new.cooldown_min)
       is distinct from (old.triggers, old.conditions, old.actions, old.enabled, old.name, old.cooldown_min) then
      raise exception 'The bridge can''t change automations';
    end if;
    return new;
  end if;
  new.updated_at := now();
  new.updated_by := public.my_email();
  if jsonb_typeof(new.triggers) <> 'array' or jsonb_typeof(new.conditions) <> 'array' or jsonb_typeof(new.actions) <> 'array' then
    raise exception 'Bad automation';
  end if;
  if jsonb_array_length(new.triggers) > 10 or jsonb_array_length(new.conditions) > 10 or jsonb_array_length(new.actions) > 20 then
    raise exception 'That automation is too big — split it into two';
  end if;
  for x in select * from jsonb_array_elements(new.triggers) loop
    if x->>'type' not in ('time','sun','presence','state','reading','camera','generator','surplus','calendar') then
      raise exception 'Unknown "When": %', x->>'type';
    end if;
  end loop;
  for x in select * from jsonb_array_elements(new.conditions) loop
    if x->>'type' not in ('sun','time','state','reading','presence') then
      raise exception 'Unknown "Only if": %', x->>'type';
    end if;
  end loop;
  for x in select * from jsonb_array_elements(new.actions) loop
    if x->>'type' not in ('switch','scene','flash','thermostat','lock','close','ask','alert','snapshot','wait','check') then
      raise exception 'Unknown step: %', x->>'type';
    end if;
    if x->>'type' = 'ask' and coalesce(x->>'what', '') not in ('open','unlock') then raise exception 'Bad question step'; end if;
    if x->>'type' in ('lock','close','ask') then doors := true; end if;
  end loop;
  if doors and not public.can_unlock() then
    if tg_op = 'INSERT' or new.actions is distinct from old.actions then
      raise exception 'Only people allowed to use doors can add door or garage steps';
    end if;
  end if;
  if tg_op = 'INSERT' then new.run_request := null; new.run_result := null;
  elsif new.run_request is not null and new.run_request is distinct from old.run_request then
    if not public.can_automate() then raise exception 'Not allowed'; end if;
    new.run_request := jsonb_build_object('at', now(), 'by', public.my_email(),
                                          'skip_conditions', coalesce((new.run_request->>'skip_conditions')::boolean, true));
  end if;
  return new;
end $$;
drop trigger if exists ha_automations_check on public.ha_automations;
create trigger ha_automations_check before insert or update on public.ha_automations
  for each row execute function public.ha_automation_check();

-- ============================================================
-- 3. The master switch (one row): pause every automation at once
-- ============================================================
create table if not exists public.ha_automation_master (
  id            int primary key default 1 check (id = 1),
  enabled       boolean not null default true,
  paused_until  timestamptz,                -- set = paused until then, then back on by itself
  updated_by    text default public.my_email(),
  updated_at    timestamptz not null default now()
);
insert into public.ha_automation_master (id) values (1) on conflict (id) do nothing;

create or replace function public.ha_master_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin new.updated_at := now(); new.updated_by := public.my_email(); return new; end $$;
drop trigger if exists ha_master_stamp on public.ha_automation_master;
create trigger ha_master_stamp before update on public.ha_automation_master
  for each row execute function public.ha_master_stamp();

-- ============================================================
-- 4. What each automation did (written by the bridge; kept 60 days)
-- ============================================================
create table if not exists public.ha_automation_runs (
  id             bigint generated always as identity primary key,
  automation_id  uuid references public.ha_automations(id) on delete cascade,
  at             timestamptz not null default now(),
  result         text not null default 'ran' check (result in ('ran','asked','approved','declined','expired','test','problem')),
  note           text not null default ''
);
create index if not exists ha_automation_runs_recent on public.ha_automation_runs (automation_id, at desc);

-- the bridge also reports the phones, people, car and calendars it can use
alter table public.ha_bridge_status add column if not exists auto_info jsonb not null default '{}';

-- ============================================================
-- 5. Access rules
-- ============================================================
alter table public.ha_automations       enable row level security;
alter table public.ha_automation_master enable row level security;
alter table public.ha_automation_runs   enable row level security;

drop policy if exists auto_read   on public.ha_automations;
drop policy if exists auto_write  on public.ha_automations;
drop policy if exists auto_bridge on public.ha_automations;
create policy auto_read   on public.ha_automations for select using (public.is_member() or public.is_bridge());
create policy auto_write  on public.ha_automations for all    using (public.can_automate()) with check (public.can_automate());
create policy auto_bridge on public.ha_automations for update using (public.is_bridge())   with check (public.is_bridge());

drop policy if exists master_read   on public.ha_automation_master;
drop policy if exists master_write  on public.ha_automation_master;
create policy master_read  on public.ha_automation_master for select using (public.is_member() or public.is_bridge());
create policy master_write on public.ha_automation_master for update using (public.can_automate()) with check (public.can_automate());

drop policy if exists runs_read   on public.ha_automation_runs;
drop policy if exists runs_bridge on public.ha_automation_runs;
create policy runs_read   on public.ha_automation_runs for select using (public.is_member() or public.is_bridge());
create policy runs_bridge on public.ha_automation_runs for all    using (public.is_bridge())  with check (public.is_bridge());

grant select, insert, update, delete on public.ha_automations, public.ha_automation_runs to authenticated;
grant select, update on public.ha_automation_master to authenticated;
revoke all on public.ha_automations, public.ha_automation_master, public.ha_automation_runs from anon;
