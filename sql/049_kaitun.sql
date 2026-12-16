-- 049 — Kaitun Anime Pixel Legends: status rencana per order (dari bot di PC) + permintaan dari My Task.
--   kaitun_plans    : satu baris per order — langkah, detak terakhir dari Roblox, peringatan.
--   kaitun_requests : permintaan yang diisi di kartu My Task, diambil bot lalu dijalankan.
create table if not exists public.kaitun_plans (
  order_id        text primary key,
  username        text,
  status          text,                         -- waiting | planned | done
  source          text,                         -- default | buyer | admin
  steps           jsonb not null default '[]',  -- [{ label, start, end }]  (detik epoch)
  heartbeat_at    timestamptz,
  heartbeat_step  text,
  alert           text,
  alert_notified  text,                         -- peringatan terakhir yang sudah dikirim notifikasinya
  updated_at      timestamptz not null default now()
);

create table if not exists public.kaitun_requests (
  id            bigserial primary key,
  order_id      text not null,
  request       text not null,
  notify        boolean not null default false,
  requested_by  text,
  status        text not null default 'pending',   -- pending | done | failed
  result        text,
  created_at    timestamptz not null default now(),
  done_at       timestamptz
);
create index if not exists kaitun_requests_pending on public.kaitun_requests (status, id) where status = 'pending';
create index if not exists kaitun_requests_order on public.kaitun_requests (order_id, id desc);

alter table public.kaitun_plans enable row level security;
alter table public.kaitun_requests enable row level security;
