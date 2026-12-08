-- 042 — perintah sekali jalan untuk bot di PC (mis. tombol "Susun jendela Roblox" di My Task)
create table if not exists public.ram_commands (
  id           bigint generated always as identity primary key,
  kind         text not null check (kind in ('arrange', 'arrange_all')),
  requested_by text,
  created_at   timestamptz not null default now(),
  taken_at     timestamptz
);
create index if not exists ram_commands_pending on public.ram_commands (created_at) where taken_at is null;
alter table public.ram_commands enable row level security;
