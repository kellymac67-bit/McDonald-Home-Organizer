-- McDonald Home: lets automations use the "Say it on a speaker" step (Google speakers via Google Cast). Run after 017.
-- Paste into Supabase SQL Editor > New query > Run. Safe to run again. Needs bridge 1.2.0.
-- (017_automations_undo.sql still removes everything.)
create or replace function public.ha_automation_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare x jsonb; doors boolean := false;
begin
  if public.is_bridge() then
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
    if x->>'type' not in ('switch','scene','flash','thermostat','lock','close','ask','alert','speak','snapshot','wait','check') then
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
