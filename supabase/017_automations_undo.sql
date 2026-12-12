-- McDonald Home: removes Automations (undoes 017_automations.sql). Paste into Supabase SQL Editor > Run.
-- Deletes every automation made in the app and its history.
-- Do this FIRST in the app: More > Automations > master switch Off, and wait a minute — the bridge then removes
-- every "Automation: …" it made from Home Assistant. (Or delete them by hand in Home Assistant > Automations.)
drop table if exists public.ha_automation_runs;
drop table if exists public.ha_automation_master;
drop table if exists public.ha_automations;
drop function if exists public.ha_automation_check();
drop function if exists public.ha_master_stamp();
drop function if exists public.can_automate();
alter table public.members drop column if exists can_automate;
alter table public.ha_bridge_status drop column if exists auto_info;
