-- McDonald Home: removes the 360° house tour (019_house_tour.sql).
-- Run this, then delete the photos: Supabase > Storage > tour > ⋮ > Delete bucket.
drop policy if exists "family read tour"   on storage.objects;
drop policy if exists "admin add tour"     on storage.objects;
drop policy if exists "admin change tour"  on storage.objects;
drop policy if exists "admin delete tour"  on storage.objects;
drop trigger if exists house_tour_touch on public.house_tour;
drop function if exists public.touch_house_tour();
drop table if exists public.house_tour;
