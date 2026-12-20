-- McDonald Home: removes the unlock PIN (022_unlock_pin.sql). Unlock / open go back to a plain confirm.
-- Also revert the app to 2.26.0, or the app keeps asking for a PIN it can no longer check.
drop policy if exists cmd_insert on public.ha_commands;
create policy cmd_insert on public.ha_commands for insert with check (
  case when action = 'snapshot' then public.can_see_cameras()
       when action in ('lock','unlock','open','close') then public.can_unlock()
       else public.can_control() end);
drop function if exists public.unlock_with_pin(text, text, text);
drop function if exists public.pin_status();
drop function if exists public.reset_member_pin(text);
drop function if exists public.set_my_pin(text, text);
drop table if exists public.pin_alerts;
drop table if exists private.member_pins;
