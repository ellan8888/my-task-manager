-- 039 — Join game otomatis lewat Roblox Account Manager (RAM)
--
--   roblox_games   : peta nama game di judul produk → Place ID (diatur di halaman Game Roblox)
--   ram_accounts   : salinan daftar akun di RAM (dikirim bot di PC tiap ±30 dtk)
--   ram_join_jobs  : antrean join, dikerjakan satu per satu oleh bot di PC
--   joki_orders.ram_* : status join terakhir per card (dipakai tampilan card)

create table if not exists public.roblox_games (
  id          bigint generated always as identity primary key,
  place_id    bigint not null unique,
  name        text   not null,
  aliases     text[] not null default '{}',   -- huruf kecil, dicocokkan persis dengan nama game di judul produk
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.ram_accounts (
  username_lc text primary key,               -- lower(username)
  username    text   not null,
  user_id     bigint,
  seen_at     timestamptz not null default now()
);

create table if not exists public.ram_join_jobs (
  id          bigint generated always as identity primary key,
  order_id    text   not null,
  username    text   not null,
  place_id    bigint not null,
  source      text   not null check (source in ('auto', 'button')),
  status      text   not null default 'queued' check (status in ('queued', 'launching', 'joined', 'failed', 'cancelled')),
  error       text,
  requested_by text,
  created_at  timestamptz not null default now(),
  started_at  timestamptz,
  finished_at timestamptz
);

-- satu akun hanya boleh punya satu antrean aktif
create unique index if not exists ram_join_jobs_active_user
  on public.ram_join_jobs (lower(username)) where status in ('queued', 'launching');
create index if not exists ram_join_jobs_status_created on public.ram_join_jobs (status, created_at);
create index if not exists ram_join_jobs_order on public.ram_join_jobs (order_id, created_at desc);

alter table public.joki_orders
  add column if not exists ram_join_status text,          -- queued | launching | joined | failed | unmapped
  add column if not exists ram_join_error  text,
  add column if not exists ram_join_at     timestamptz,
  add column if not exists ram_autojoin_at timestamptz;   -- join otomatis sudah diputuskan (sekali per card)

-- Card yang SUDAH processing saat fitur ini dipasang jangan ikut join otomatis (akunnya sedang dikerjakan)
update public.joki_orders set ram_autojoin_at = now()
 where queue_status = 'processing' and ram_autojoin_at is null;

alter table public.roblox_games  enable row level security;
alter table public.ram_accounts  enable row level security;
alter table public.ram_join_jobs enable row level security;

-- Ambil SATU antrean berikutnya untuk dijalankan — hanya kalau tidak ada yang sedang "launching"
-- (join satu per satu). Antrean launching yang macet > 4 menit dianggap gagal dulu.
create or replace function public.ram_join_claim()
returns setof public.ram_join_jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  j public.ram_join_jobs;
begin
  update public.ram_join_jobs
     set status = 'failed', error = coalesce(error, 'Tidak ada kabar dari PC (macet > 4 menit)'), finished_at = now()
   where status = 'launching' and started_at < now() - interval '4 minutes';

  if exists (select 1 from public.ram_join_jobs where status = 'launching') then
    return;
  end if;

  select * into j from public.ram_join_jobs
   where status = 'queued'
   order by (source = 'button') desc, created_at
   limit 1
   for update skip locked;
  if not found then
    return;
  end if;

  update public.ram_join_jobs set status = 'launching', started_at = now() where id = j.id returning * into j;
  return next j;
end;
$$;

revoke all on function public.ram_join_claim() from public, anon, authenticated;

insert into public.roblox_games (place_id, name, aliases) values
  (134649509355224, 'Snipe For Animals',      array['snipe for animals', 'sniper for animals', 'tembak untuk hewan']),
  (105628449621876, 'Steal An Egg',           array['steal an egg']),
  (114326934417838, 'Break and Steal An Egg', array['break and steal an egg']),
  (120219252362013, 'Throw Food For Animals', array['throw food for animals', 'lemparkan makanan untuk hewan']),
  (107573139811370, 'Tentara Salib Anime X',  array['tentara salib anime x']),
  (124216119978534, 'Naik Hewan Peliharaan',  array['naik hewan peliharaan']),
  (85738654635245,  'Panjat untuk Telur Hewan', array['panjat untuk telur hewan']),
  (5315046213,      'bhop',                   array['bhop']),
  (107778070777162, 'Unknown',                array[]::text[])
on conflict (place_id) do nothing;
