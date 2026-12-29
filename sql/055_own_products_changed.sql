-- Harga/stok dagangan KITA (dari Tokoku) berubah → Jual Item → Pasar ikut memuat ulang (topik item_market_changed).
create or replace function public.notify_own_products_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if tg_op = 'INSERT' then
      if not exists (select 1 from new_rows) then return null; end if;
    elsif not exists (
      select 1 from old_rows o join new_rows n using (product_id)
      where (o.price, o.stock, o.active, o.name) is distinct from (n.price, n.stock, n.active, n.name)
    ) then
      return null;
    end if;
    perform realtime.send('{}'::jsonb, 'changed', 'item_market_changed', false);
  exception when others then
    null;
  end;
  return null;
end;
$$;
revoke execute on function public.notify_own_products_changed() from public, anon, authenticated;

drop trigger if exists trg_item_own_products_ins on public.item_own_products;
drop trigger if exists trg_item_own_products_upd on public.item_own_products;
create trigger trg_item_own_products_ins
  after insert on public.item_own_products
  referencing new table as new_rows
  for each statement execute function public.notify_own_products_changed();
create trigger trg_item_own_products_upd
  after update on public.item_own_products
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.notify_own_products_changed();
