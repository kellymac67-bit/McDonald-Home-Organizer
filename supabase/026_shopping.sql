-- McDonald Home: shopping list with photos (app 2.31.0). Run after 025.
-- Paste into Supabase SQL Editor > New query > Run. Safe to run again. Remove it with 026_shopping_undo.sql.
--
-- shop_items   things you buy. need = on the shopping list now; in_cart = ticked off at the store.
--              After shopping they stay saved, so a scan or a search puts them back on the list.
-- shop_photos  any number of photos per item; the lowest sort is the main one.
-- Only family members can see or change these.
create table if not exists public.shop_items (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique check (code ~ '^[A-Z0-9-]{2,20}$'),
  name            text not null check (btrim(name) <> ''),
  details         text not null default '',
  type            text not null default '',
  store           text not null default '',
  qty             text not null default '',
  need            boolean not null default false,
  in_cart         boolean not null default false,
  added_by        text,
  added_at        timestamptz,
  last_bought_on  date,
  location_id     uuid references public.locations(id) on delete set null,
  level           int check (level is null or level >= 1),
  box_id          uuid references public.boxes(id) on delete set null,
  want_label      boolean not null default false,
  labeled         boolean not null default false,
  created_by      text default (auth.jwt() ->> 'email'),
  created_at      timestamptz not null default now()
);
create table if not exists public.shop_photos (
  id            uuid primary key default gen_random_uuid(),
  shop_item_id  uuid not null references public.shop_items(id) on delete cascade,
  path          text not null,
  thumb_path    text not null,
  sort          int not null default 0,
  created_by    text default (auth.jwt() ->> 'email'),
  created_at    timestamptz not null default now()
);
create index if not exists shop_photos_item_idx on public.shop_photos(shop_item_id);
alter table public.shop_items  enable row level security;
alter table public.shop_photos enable row level security;
drop policy if exists shop_items_family  on public.shop_items;
drop policy if exists shop_photos_family on public.shop_photos;
create policy shop_items_family  on public.shop_items  for all using (public.is_member()) with check (public.is_member());
create policy shop_photos_family on public.shop_photos for all using (public.is_member()) with check (public.is_member());
grant select, insert, update, delete on public.shop_items, public.shop_photos to authenticated;
revoke all on public.shop_items, public.shop_photos from anon;
notify pgrst, 'reload schema';
