-- 043 — join ulang otomatis saat akun terputus/crash + kirim foto bukti ke chat pembeli
alter table public.ram_join_jobs drop constraint if exists ram_join_jobs_source_check;
alter table public.ram_join_jobs add constraint ram_join_jobs_source_check check (source in ('auto', 'button', 'rejoin'));
alter table public.joki_orders
  add column if not exists ram_drop_note text,          -- "21.40 · terputus (Error 277) → join ulang"
  add column if not exists ram_drop_at timestamptz,
  add column if not exists ram_shot_sent_at timestamptz, -- foto bukti sudah masuk antrean chat pembeli
  add column if not exists ram_shot_chat_error text;
-- ram_join_claim: join ulang & tombol didahulukan dari join otomatis
-- (isi fungsi sama dengan 039, hanya urutan: (source <> 'auto') desc)
