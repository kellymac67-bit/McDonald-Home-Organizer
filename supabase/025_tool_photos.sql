-- McDonald Home: more than one photo per tool (app 2.30.0). Run after 024.
-- Paste into Supabase SQL Editor > New query > Run. Safe to run again. Remove it with 025_tool_photos_undo.sql.
-- The first time, each tool's existing photo is copied in as its main photo. Nothing in the tools table changes.
-- The lowest sort is the main photo, the one shown in lists.
do $$
begin
  if to_regclass('public.tool_photos') is null then
    create table public.tool_photos (
      id          uuid primary key default gen_random_uuid(),
      tool_id     uuid not null references public.tools(id) on delete cascade,
      path        text not null,
      thumb_path  text not null,
      sort        int not null default 0,
      created_by  text default (auth.jwt() ->> 'email'),
      created_at  timestamptz not null default now()
    );
    insert into public.tool_photos (tool_id, path, thumb_path, created_by, created_at)
      select id, photo_path, thumb_path, created_by, created_at from public.tools where photo_path is not null and thumb_path is not null;
  end if;
end $$;
create index if not exists tool_photos_tool_idx on public.tool_photos(tool_id);
alter table public.tool_photos enable row level security;
drop policy if exists tool_photos_family on public.tool_photos;
create policy tool_photos_family on public.tool_photos for all using (public.is_member()) with check (public.is_member());
grant select, insert, update, delete on public.tool_photos to authenticated;
revoke all on public.tool_photos from anon;
notify pgrst, 'reload schema';
