-- 046 — perintah "tutup jendela Roblox akun X" untuk bot di PC (saat order selesai).
-- Tidak lagi bergantung pada RAM modifikasi (RemoveAccount yang ikut menutup Roblox): bot menutup prosesnya
-- lewat pembantu Administrator berdasarkan log Roblox, jadi jalan juga di RAM resmi.
alter table public.ram_commands add column if not exists user_id text;
alter table public.ram_commands drop constraint if exists ram_commands_kind_check;
alter table public.ram_commands add constraint ram_commands_kind_check
  check (kind in ('arrange', 'arrange_all', 'close'));
