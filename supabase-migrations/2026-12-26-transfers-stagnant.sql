-- سجل التحويل بين الفروع + تأكيد الاستلام + عدد أيام الراكد
alter table public.stores add column if not exists stagnant_days int not null default 90;

create or replace function public.pos_stagnant_days_get(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_store uuid; v_user uuid; v_days int;
begin
  select store_id, user_id into v_store, v_user from public.require_perm(p_token, 'inventory_edit');
  select coalesce(stagnant_days, 90) into v_days from public.stores where id = v_store;
  return jsonb_build_object('days', coalesce(v_days, 90));
end $$;
grant execute on function public.pos_stagnant_days_get(uuid) to anon, authenticated, service_role;

create or replace function public.pos_stagnant_days_set(p_token uuid, p_days int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_store uuid; v_user uuid; v_role text;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  if v_role <> 'manager' then raise exception 'تعديل الإعدادات للمدير بس' using errcode = '42501'; end if;
  if coalesce(p_days,0) <= 0 then raise exception 'عدد الأيام لازم يكون أكبر من صفر'; end if;
  update public.stores set stagnant_days = p_days where id = v_store;
  return jsonb_build_object('ok', true, 'days', p_days);
end $$;
grant execute on function public.pos_stagnant_days_set(uuid, int) to anon, authenticated, service_role;

create or replace function public.pos_transfers_log(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_store uuid; v_user uuid;
begin
  select store_id, user_id into v_store, v_user from public.require_perm(p_token, 'inventory_edit');
  return coalesce((
    select jsonb_agg(x order by x.created_at desc) from (
      select t.id, t.transfer_no, t.to_branch, t.status, t.created_at, t.sent_at, t.received_at,
             (select s.name from public.stores s where s.id = t.store_id) as from_branch,
             (select string_agg(l.name || ' ×' || (l.milli/1000.0), '، ')
                from public.stock_transfer_lines l where l.transfer_id = t.id) as items,
             (select coalesce(sum(l.milli/1000.0 * l.unit_cost),0)::bigint
                from public.stock_transfer_lines l where l.transfer_id = t.id) as total_cost
        from public.stock_transfers t
       where t.store_id = v_store
       order by t.created_at desc limit 200
    ) x), '[]'::jsonb);
end $$;
grant execute on function public.pos_transfers_log(uuid) to anon, authenticated, service_role;

create or replace function public.pos_transfer_receive(p_token uuid, p_transfer uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_store uuid; v_user uuid;
begin
  select store_id, user_id into v_store, v_user from public.require_perm(p_token, 'inventory_edit');
  update public.stock_transfers
     set received_at = now(), status = 'received'
   where id = p_transfer and store_id = v_store and received_at is null;
  if not found then raise exception 'التحويل مش موجود أو استلم قبل كده'; end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.pos_transfer_receive(uuid, uuid) to anon, authenticated, service_role;
