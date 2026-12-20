-- 050: nama lain akun di RAM/RoALT (nama tampilan Roblox & alias RoALT), huruf kecil.
-- Kartu boleh memakai username ASLI atau salah satu nama ini; semua pencocokan kartu ↔ akun memakai keduanya.
alter table public.ram_accounts add column if not exists names text[] not null default '{}';
create index if not exists ram_accounts_names_gin on public.ram_accounts using gin (names);
