-- 041 — minta bot memotret ulang (tombol 'Ambil foto lagi' di card saat foto gagal)
alter table public.joki_orders add column if not exists ram_shot_requested_at timestamptz;
