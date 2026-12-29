-- 054 — Sinyal "harga pasar berubah" lewat Supabase Realtime Broadcast (payload kosong, sama seperti 017 & 045).
-- Halaman Harga Pasar (topik market_changed) dan Jual Item → Pasar (topik item_market_changed) memuat ulang
-- datanya lewat API begitu bot menyimpan perubahan, tanpa refresh.
-- Bot menulis ulang semua baris tiap selesai membaca (last_seen/updated_at/terjual); itu TIDAK memicu sinyal —
-- hanya perubahan harga, stok, status tampil, penjual/judul, spesifikasi, atau banner.
-- Upsert memicu trigger INSERT dan UPDATE sekaligus: masing-masing hanya melihat barisnya sendiri.
-- Seluruh pengecekan dibungkus exception: sinyal yang gagal tidak boleh menggagalkan tulisan bot.

create or replace function public.notify_market_listings_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if tg_op = 'INSERT' then
      if not exists (select 1 from new_rows) then return null; end if;
    elsif not exists (
      select 1 from old_rows o join new_rows n using (product_id)
      where (o.price, o.stock, o.active, o.is_own, o.name, o.seller, o.specs, o.banner_changed_at)
        is distinct from
            (n.price, n.stock, n.active, n.is_own, n.name, n.seller, n.specs, n.banner_changed_at)
    ) then
      return null;
    end if;
    perform realtime.send('{}'::jsonb, 'changed', 'market_changed', false);
  exception when others then
    null;
  end;
  return null;
end;
$$;

-- Harga produk kita sendiri (daftar Live Stock). price_synced_at (detak sinkron) tidak dihitung.
create or replace function public.notify_kategori_links_price_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if not exists (
      select 1 from old_rows o join new_rows n using (id)
      where (o.price, o.active, o.link, o.nama_produk) is distinct from (n.price, n.active, n.link, n.nama_produk)
    ) then
      return null;
    end if;
    perform realtime.send('{}'::jsonb, 'changed', 'market_changed', false);
  exception when others then
    null;
  end;
  return null;
end;
$$;

create or replace function public.notify_item_market_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if tg_op = 'INSERT' then
      if not exists (select 1 from new_rows) then return null; end if;
    elsif not exists (
      select 1 from old_rows o join new_rows n using (product_id)
      where (o.price, o.unit_price, o.stock, o.active, o.is_own, o.name, o.shop, o.item_key)
        is distinct from
            (n.price, n.unit_price, n.stock, n.active, n.is_own, n.name, n.shop, n.item_key)
    ) then
      return null;
    end if;
    perform realtime.send('{}'::jsonb, 'changed', 'item_market_changed', false);
  exception when others then
    null;
  end;
  return null;
end;
$$;

revoke execute on function public.notify_market_listings_changed() from public, anon, authenticated;
revoke execute on function public.notify_kategori_links_price_changed() from public, anon, authenticated;
revoke execute on function public.notify_item_market_changed() from public, anon, authenticated;

drop trigger if exists trg_market_listings_ins on public.market_listings;
drop trigger if exists trg_market_listings_upd on public.market_listings;
drop trigger if exists trg_kategori_links_price_upd on public.kategori_links;
drop trigger if exists trg_item_market_ins on public.item_market;
drop trigger if exists trg_item_market_upd on public.item_market;

create trigger trg_market_listings_ins
  after insert on public.market_listings
  referencing new table as new_rows
  for each statement execute function public.notify_market_listings_changed();
create trigger trg_market_listings_upd
  after update on public.market_listings
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.notify_market_listings_changed();
create trigger trg_kategori_links_price_upd
  after update on public.kategori_links
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.notify_kategori_links_price_changed();
create trigger trg_item_market_ins
  after insert on public.item_market
  referencing new table as new_rows
  for each statement execute function public.notify_item_market_changed();
create trigger trg_item_market_upd
  after update on public.item_market
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.notify_item_market_changed();
