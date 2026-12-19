-- McDonald Home: one floor plan per floor on the emergency page (app 2.26.0). Run after 020.
-- Paste into Supabase SQL Editor > New query > Run. Safe to run again. Undo: 021_floor_plans_undo.sql.
-- floorplans = [{ "label": "Main floor", "path": "emergency/plan-main-….jpg" }, …] in the private 'tour' bucket.
alter table public.emergency_info add column if not exists floorplans jsonb not null default '[]'::jsonb;
-- the single plan from 020 becomes the first entry
update public.emergency_info
   set floorplans = jsonb_build_array(jsonb_build_object('label', 'Floor plan', 'path', floorplan_path))
 where id = 1 and floorplan_path is not null and floorplans = '[]'::jsonb;
