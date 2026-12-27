-- 053: stok produk di pantauan Pasar (dibaca dari halaman produk Itemku)
alter table public.item_market add column if not exists stock integer, add column if not exists stock_at timestamptz;
alter table public.item_market_history add column if not exists stock integer;
