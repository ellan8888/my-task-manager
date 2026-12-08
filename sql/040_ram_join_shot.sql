-- 040 — Foto bukti "akun sudah masuk game" (diambil bot di PC 20 dtk setelah join), dilihat di card & halaman pembeli
alter table public.joki_orders
  add column if not exists ram_shot_path  text,          -- path di bucket join-shots
  add column if not exists ram_shot_at    timestamptz,
  add column if not exists ram_shot_error text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('join-shots', 'join-shots', false, 5242880, array['image/png', 'image/jpeg'])
on conflict (id) do nothing;
