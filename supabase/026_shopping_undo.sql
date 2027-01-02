-- McDonald Home: removes the shopping list (026_shopping.sql). This DELETES every saved shopping item.
-- Then revert the "Shopping list" commit. Photos stay in the photos bucket under shopping/.
drop table if exists public.shop_photos;
drop table if exists public.shop_items;
notify pgrst, 'reload schema';
