-- 045 — Sinyal "daftar akun RAM berubah" lewat Supabase Realtime Broadcast.
-- Supaya tombol Join Game di card muncul/hilang dalam hitungan detik setelah akun ditambah/dihapus di RAM,
-- bukan menunggu polling halaman (45 dtk). Payload kosong, sama seperti 017.
-- Update rutin seen_at (detak tiap 30 dtk) TIDAK memicu sinyal, kecuali daftar sebelumnya sudah basi
-- (bot/RAM sempat mati > 150 dtk) — saat itu tombol perlu muncul lagi.

create or replace function public.notify_ram_accounts_changed()
returns trigger
language plpgsql
security definer
set search_path = public, realtime
as $$
begin
  if tg_op = 'UPDATE' then
    if not exists (
      select 1 from old_rows o join new_rows n using (username_lc)
      where n.seen_at - o.seen_at > interval '150 seconds'
    ) then
      return null;
    end if;
  end if;
  begin
    perform realtime.send('{}'::jsonb, 'changed', 'ram_accounts_changed', false);
  exception when others then
    null;
  end;
  return null;
end;
$$;

revoke execute on function public.notify_ram_accounts_changed() from public, anon, authenticated;

drop trigger if exists trg_ram_accounts_ins on public.ram_accounts;
drop trigger if exists trg_ram_accounts_del on public.ram_accounts;
drop trigger if exists trg_ram_accounts_upd on public.ram_accounts;

create trigger trg_ram_accounts_ins
  after insert on public.ram_accounts
  for each statement execute function public.notify_ram_accounts_changed();
create trigger trg_ram_accounts_del
  after delete on public.ram_accounts
  for each statement execute function public.notify_ram_accounts_changed();
create trigger trg_ram_accounts_upd
  after update on public.ram_accounts
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.notify_ram_accounts_changed();
