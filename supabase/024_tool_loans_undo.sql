-- McDonald Home: removes tool checkout (024_tool_loans.sql). This DELETES the tool list and the whole loan history.
-- In the app, open Organizer > Tools > Download list first if you want to keep a copy.
-- Then revert the "Tool checkout" commit. Tool photos stay in the photos bucket under tools/.
drop function if exists public.tool_loans_alerted(uuid[], date);
drop table if exists public.tool_photos;   -- from 025_tool_photos.sql
drop table if exists public.tool_loans;
drop table if exists public.tools;
notify pgrst, 'reload schema';
