-- 051 — Jual Item (tokoku-bot): order item APL / Chop a Tree, status bot, pengaturan, dan aksi dari My Task.
--   item_orders    : satu baris per order item (dikirim bot tiap ada perubahan)
--   item_bot_state : status bot jual item (stok tas akun stok, bot trade, pertemanan, katalog) — satu baris
--   item_settings  : pengaturan jual item (diubah di My Task, diambil bot) — satu baris, version naik tiap simpan
--   item_commands  : aksi order dari My Task (Sudah Dikirim, antre ulang, ganti username, tutup, …)
create table if not exists public.item_orders (
  id             text primary key,               -- nomor order Itemku (OD…)
  game           text,
  game_key       text,                           -- apl | chop | other
  title          text,
  qty            integer,
  items_text     text,
  status         text,                           -- new | need_username | queued | waiting_stock | problem | unmapped | manual | delivered | closed | released
  problem        text,
  buyer          text,                           -- username Roblox
  buyer_id       bigint,
  buyer_display  text,
  buyer_itemku   text,
  form_username  text,
  test           boolean not null default false,
  events         jsonb not null default '[]',
  created_at     timestamptz,
  updated_at     timestamptz,
  delivered_at   timestamptz,
  synced_at      timestamptz not null default now()
);
create index if not exists item_orders_status on public.item_orders (status);
create index if not exists item_orders_created on public.item_orders (created_at desc);

create table if not exists public.item_bot_state (
  id          smallint primary key default 1 check (id = 1),
  state       jsonb not null default '{}',
  updated_at  timestamptz not null default now()
);

create table if not exists public.item_settings (
  id          smallint primary key default 1 check (id = 1),
  config      jsonb not null default '{}',
  version     integer not null default 1,
  updated_by  text,
  updated_at  timestamptz not null default now()
);

create table if not exists public.item_commands (
  id            bigserial primary key,
  order_id      text not null,
  action        text not null,                   -- deliver | requeue | set_username | reprocess | close
  payload       jsonb not null default '{}',
  requested_by  text,
  status        text not null default 'pending', -- pending | sent | done | failed
  result        text,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz,
  done_at       timestamptz
);
create index if not exists item_commands_open on public.item_commands (status, id) where status in ('pending', 'sent');
create index if not exists item_commands_order on public.item_commands (order_id, id desc);

alter table public.item_orders enable row level security;
alter table public.item_bot_state enable row level security;
alter table public.item_settings enable row level security;
alter table public.item_commands enable row level security;
