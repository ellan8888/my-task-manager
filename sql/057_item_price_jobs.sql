-- 057: ubah harga dagangan dari My Task (Pasar → "Ikuti −1" / harga manual). Antrean dikerjakan tokoku-bot
-- (PUT tokoku-gateway /product/{id} dari halaman Tokoku yang sudah login), hasilnya dilaporkan balik.
create table if not exists public.item_price_jobs (
  id bigserial primary key,
  product_id bigint not null,
  game_id integer,
  product_name text,
  old_price numeric,
  new_price numeric not null,
  status text not null default 'pending',   -- pending | running | done | failed | replaced
  message text,
  created_by text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  done_at timestamptz
);
create index if not exists item_price_jobs_status_idx on public.item_price_jobs (status, created_at);
create index if not exists item_price_jobs_product_idx on public.item_price_jobs (product_id, created_at desc);
alter table public.item_price_jobs enable row level security;
