-- 058: antrean yang sama juga untuk menambah stok dagangan di Itemku (dari Restock), tanpa mengubah harga.
alter table public.item_price_jobs
  add column if not exists kind text not null default 'price',     -- price | stock
  add column if not exists stock_delta integer,                      -- kind=stock: stok ditambah sebanyak ini
  add column if not exists old_stock integer,
  add column if not exists new_stock integer,
  alter column new_price drop not null;
