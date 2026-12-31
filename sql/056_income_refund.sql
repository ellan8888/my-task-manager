-- 056: Refund order dari Riwayat Saldo — pendapatan order yang di-refund dinolkan (saldo pemilik/penjoki
-- berkurang otomatis) dan bisa dibatalkan. Ledger mencatat jenis 'order_refund'.
alter table public.income_log
  add column if not exists refunded_at timestamptz,
  add column if not exists refunded_by text,
  add column if not exists refund_amount integer,
  add column if not exists refund_note text;

create or replace function public.ledger_on_income_log()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_old_user text;
  v_new_user text;
  v_is_joki  boolean;
begin
  if tg_op = 'INSERT' then
    v_new_user := lower(trim(coalesce(new.joki_name, '')));
    if v_new_user <> '' and coalesce(new.amount, 0) <> 0 then
      v_is_joki := ledger_is_joki(new.order_id, new.product_title);
      insert into balance_ledger (username, amount, kind, title, detail, order_id, ref_table, ref_id)
      values (
        v_new_user, round(new.amount),
        case when v_is_joki then 'income_joki' else 'income_akun' end,
        ledger_income_title(v_is_joki, new.roblox_username),
        nullif(new.product_title, ''), new.order_id, 'income_log', new.id::text
      );
    end if;
    return new;

  elsif tg_op = 'UPDATE' then
    v_old_user := lower(trim(coalesce(old.joki_name, '')));
    v_new_user := lower(trim(coalesce(new.joki_name, '')));

    -- Refund order (dari Riwayat Saldo) / refund dibatalkan
    if old.refunded_at is null and new.refunded_at is not null then
      if v_new_user <> '' and coalesce(old.amount, 0) <> 0 then
        insert into balance_ledger (username, amount, kind, title, detail, order_id, ref_table, ref_id, created_by)
        values (v_new_user, -round(old.amount), 'order_refund',
                'Refund order ' || coalesce(nullif(new.roblox_username, ''), ''),
                trim(coalesce(new.product_title, '') || coalesce(' · ' || nullif(new.refund_note, ''), ''), ' ·'),
                new.order_id, 'income_log', new.id::text, new.refunded_by);
      end if;
      return new;
    elsif old.refunded_at is not null and new.refunded_at is null then
      if v_new_user <> '' and coalesce(new.amount, 0) <> 0 then
        insert into balance_ledger (username, amount, kind, title, detail, order_id, ref_table, ref_id)
        values (v_new_user, round(new.amount), 'order_refund',
                'Refund dibatalkan ' || coalesce(nullif(new.roblox_username, ''), ''),
                nullif(new.product_title, ''), new.order_id, 'income_log', new.id::text);
      end if;
      return new;
    end if;

    if v_old_user <> v_new_user then
      if v_old_user <> '' and coalesce(old.amount, 0) <> 0 then
        insert into balance_ledger (username, amount, kind, title, detail, order_id, ref_table, ref_id)
        values (v_old_user, -round(old.amount), 'moved_out',
                'Pendapatan dipindah ke ' || coalesce(nullif(v_new_user, ''), '-'),
                trim(coalesce(old.roblox_username, '') || ' · ' || coalesce(old.product_title, ''), ' ·'),
                old.order_id, 'income_log', old.id::text);
      end if;
      if v_new_user <> '' and coalesce(new.amount, 0) <> 0 then
        insert into balance_ledger (username, amount, kind, title, detail, order_id, ref_table, ref_id)
        values (v_new_user, round(new.amount), 'moved_in',
                'Pendapatan pindahan dari ' || coalesce(nullif(v_old_user, ''), '-'),
                trim(coalesce(new.roblox_username, '') || ' · ' || coalesce(new.product_title, ''), ' ·'),
                new.order_id, 'income_log', new.id::text);
      end if;

    elsif coalesce(old.amount, 0) <> coalesce(new.amount, 0) and v_new_user <> '' then
      insert into balance_ledger (username, amount, kind, title, detail, order_id, ref_table, ref_id)
      values (v_new_user, round(coalesce(new.amount, 0)) - round(coalesce(old.amount, 0)), 'income_fix',
              'Koreksi pendapatan ' || coalesce(new.roblox_username, ''),
              'Dari ' || round(coalesce(old.amount, 0))::text || ' jadi ' || round(coalesce(new.amount, 0))::text,
              new.order_id, 'income_log', new.id::text);
    end if;
    return new;

  else -- DELETE
    v_old_user := lower(trim(coalesce(old.joki_name, '')));
    if v_old_user <> '' and coalesce(old.amount, 0) <> 0 then
      insert into balance_ledger (username, amount, kind, title, detail, order_id, ref_table, ref_id)
      values (v_old_user, -round(old.amount), 'income_removed',
              'Pendapatan dihapus',
              trim(coalesce(old.roblox_username, '') || ' · ' || coalesce(old.product_title, ''), ' ·'),
              old.order_id, 'income_log', old.id::text);
    end if;
    return old;
  end if;
end;
$function$;

-- trigger juga dipicu saat kolom refund berubah
drop trigger if exists trg_ledger_income_log on public.income_log;
create trigger trg_ledger_income_log after insert or delete or update of joki_name, amount, refunded_at
  on public.income_log for each row execute function ledger_on_income_log();
