-- 047 — username Roblox yang diganti manual di My Task tidak boleh ditimpa lagi oleh bot.
-- Sebelumnya: bot memanggil /api/jokian/sync lagi saat jadwal diset (order mulai berjalan) dengan
-- username asli dari Itemku, sehingga pilihan dari daftar RAM kembali ke username awal.
alter table public.joki_orders add column if not exists roblox_username_manual boolean not null default false;
alter table public.joki_orders add column if not exists roblox_username_itemku text;
comment on column public.joki_orders.roblox_username_manual is 'true = username diganti manual di My Task; sync/refetch bot tidak boleh menimpanya';
comment on column public.joki_orders.roblox_username_itemku is 'username asli dari pesanan Itemku (selalu diperbarui bot), untuk referensi';
