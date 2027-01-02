-- McDonald Home: back to one photo per tool (removes 025_tool_photos.sql). Keeps each tool's main photo; extra photos drop off the tools.
-- Then revert the "Tools: several photos" commit.
update public.tools t set photo_path = p.path, thumb_path = p.thumb_path
  from (select distinct on (tool_id) tool_id, path, thumb_path from public.tool_photos order by tool_id, sort, created_at) p where p.tool_id = t.id;
update public.tools t set photo_path = null, thumb_path = null where not exists (select 1 from public.tool_photos p where p.tool_id = t.id);
drop table if exists public.tool_photos;
notify pgrst, 'reload schema';
