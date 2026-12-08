-- 044 — ganti waktu yang hilang saat akun terputus: waktu joki diperpanjang sebesar lama akun di luar game
alter table public.joki_orders
  add column if not exists ram_down_since timestamptz,              -- akun terputus sejak (dari log Roblox); kosong = sedang di game
  add column if not exists ram_downtime_sec integer not null default 0; -- total waktu yang sudah diganti (detik)
