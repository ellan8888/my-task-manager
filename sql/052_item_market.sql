-- 052 — Pasar item (Jual Item → tab Pasar): produk item pesaing di kategori Itemku (hanya yang sudah terjual),
-- dibaca worker Harga Pasar (itemku_item_market.py). Riwayat dicatat setiap harga / terjual berubah.
create table if not exists public.item_market (
  product_id   bigint primary key,
  game         text not null,
  name         text,
  url          text,
  shop         text,
  is_own       boolean not null default false,
  kind         text,                 -- choc | pts | fruit | null (barang lain)
  fruit        text,
  unit_qty     integer,              -- jumlah per produk (100 Chocolate, 1000 P Coin, 1 buah, …)
  price        integer,
  unit_price   numeric,              -- per 100 Chocolate / per 1.000 P Coin / per buah
  sold         integer,
  active       boolean not null default true,
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  changed_at   timestamptz,          -- terakhir harga berubah
  updated_at   timestamptz not null default now()
);
create index if not exists item_market_game_kind on public.item_market (game, kind, active, unit_price);
create table if not exists public.item_market_history (
  id          bigserial primary key,
  product_id  bigint not null references public.item_market(product_id) on delete cascade,
  price       integer,
  prev_price  integer,
  sold        integer,
  prev_sold   integer,
  unit_price  numeric,
  at          timestamptz not null default now()
);
create index if not exists item_market_history_product on public.item_market_history (product_id, at desc);
create index if not exists item_market_history_at on public.item_market_history (at desc);
alter table public.item_market enable row level security;
alter table public.item_market_history enable row level security;
revoke all on public.item_market from anon, authenticated;
revoke all on public.item_market_history from anon, authenticated;
