-- 048 — antrean join yang macet (PC/bot mati saat "launching") juga memperbarui card-nya.
-- Sebelumnya hanya baris ram_join_jobs yang ditandai gagal; card tetap "Sedang masuk game…" selamanya.
create or replace function public.ram_join_claim()
 returns setof public.ram_join_jobs
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  j public.ram_join_jobs;
begin
  with stale as (
    update public.ram_join_jobs
       set status = 'failed', error = coalesce(error, 'Tidak ada kabar dari PC (macet > 4 menit)'), finished_at = now()
     where status = 'launching' and started_at < now() - interval '4 minutes'
    returning order_id, error
  )
  update public.joki_orders o
     set ram_join_status = 'failed', ram_join_error = s.error, ram_join_at = now()
    from stale s
   where o.order_id = s.order_id and o.ram_join_status in ('launching', 'queued');

  if exists (select 1 from public.ram_join_jobs where status = 'launching') then
    return;
  end if;
  select * into j from public.ram_join_jobs
   where status = 'queued'
   order by (source <> 'auto') desc, created_at
   limit 1
   for update skip locked;
  if not found then
    return;
  end if;
  update public.ram_join_jobs set status = 'launching', started_at = now() where id = j.id returning * into j;
  return next j;
end;
$function$;

-- card yang sudah telanjur macet
update public.joki_orders o
   set ram_join_status = 'failed', ram_join_error = 'Tidak ada kabar dari PC (macet > 4 menit)'
 where o.ram_join_status = 'launching'
   and not exists (select 1 from public.ram_join_jobs j where j.order_id = o.order_id and j.status in ('launching', 'queued'));
