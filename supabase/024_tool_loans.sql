-- McDonald Home: tool checkout — who has borrowed which tool (app 2.29.0). Run after 023.
-- Paste into Supabase SQL Editor > New query > Run. Safe to run again. Remove it with 024_tool_loans_undo.sql.
--
-- tools       one row per tool you might lend, with its photo and where it belongs
-- tool_loans  one row each time a tool goes out; returned_at is empty while it is still out
-- Only family members can see or change these. Borrowers never sign in.
-- The home bridge (1.2.6+) can read loans and note when it sent an overdue alert, nothing else.

create table if not exists public.tools (
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique check (code ~ '^[A-Z0-9-]{2,20}$'),
  name         text not null check (btrim(name) <> ''),
  notes        text not null default '',
  location_id  uuid references public.locations(id) on delete set null,
  level        int check (level is null or level >= 1),
  box_id       uuid references public.boxes(id) on delete set null,
  photo_path   text,
  thumb_path   text,
  labeled      boolean not null default false,
  created_by   text default (auth.jwt() ->> 'email'),
  created_at   timestamptz not null default now()
);

create table if not exists public.tool_loans (
  id                   uuid primary key default gen_random_uuid(),
  tool_id              uuid not null references public.tools(id) on delete cascade,
  borrower             text not null check (btrim(borrower) <> ''),
  phone                text not null default '',
  lent_on              date not null,
  due_on               date,
  note                 text not null default '',
  photo_path           text,
  thumb_path           text,
  lent_by              text default (auth.jwt() ->> 'email'),
  created_at           timestamptz not null default now(),
  returned_at          timestamptz,
  returned_by          text,
  return_note          text not null default '',
  overdue_notified_on  date,
  check (due_on is null or due_on >= lent_on)
);

-- A tool can only be out to one person at a time.
create unique index if not exists tool_loans_one_open on public.tool_loans(tool_id) where returned_at is null;
create index if not exists tool_loans_tool_idx on public.tool_loans(tool_id, lent_on desc);

alter table public.tools      enable row level security;
alter table public.tool_loans enable row level security;
drop policy if exists tools_family      on public.tools;
drop policy if exists tools_bridge      on public.tools;
drop policy if exists tool_loans_family on public.tool_loans;
drop policy if exists tool_loans_bridge on public.tool_loans;
create policy tools_family      on public.tools      for all using (public.is_member()) with check (public.is_member());
create policy tools_bridge      on public.tools      for select using (public.is_bridge());
create policy tool_loans_family on public.tool_loans for all using (public.is_member()) with check (public.is_member());
create policy tool_loans_bridge on public.tool_loans for select using (public.is_bridge());
grant select, insert, update, delete on public.tools, public.tool_loans to authenticated;
revoke all on public.tools, public.tool_loans from anon;

-- The bridge notes the day it sent an overdue alert, so it doesn't repeat it every few minutes.
create or replace function public.tool_loans_alerted(loan_ids uuid[], sent_on date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_bridge() then raise exception 'Only the home bridge can do this.' using errcode = '42501'; end if;
  update tool_loans set overdue_notified_on = sent_on where id = any(loan_ids) and returned_at is null;
end $$;
revoke all on function public.tool_loans_alerted(uuid[], date) from public, anon;
grant execute on function public.tool_loans_alerted(uuid[], date) to authenticated;

notify pgrst, 'reload schema';
