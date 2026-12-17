-- McDonald Home: removes the emergency page (020_emergency.sql). Also delete the "emergency" Edge Function in Supabase.
drop trigger if exists ha_devices_fire on public.ha_devices;
drop function if exists public.emergency_fire_check();
drop table if exists public.emergency_views;
drop function if exists public.set_emergency_code(text);
drop table if exists private.emergency_code;
drop trigger if exists emergency_info_touch on public.emergency_info;
drop function if exists public.touch_emergency_info();
drop table if exists public.emergency_info;
