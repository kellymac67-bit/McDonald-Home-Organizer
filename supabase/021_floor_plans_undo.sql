-- Removes the per-floor plans list (021). The photos stay in the 'tour' bucket under emergency/.
alter table public.emergency_info drop column if exists floorplans;
