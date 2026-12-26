-- كارت الصنف: سعر الجملة ونصف الجملة + حركة الصنف وسجل الأسعار
alter table public.products add column if not exists wholesale_price bigint not null default 0;
alter table public.products add column if not exists half_wholesale_price bigint not null default 0;

create or replace function public.pos_product_prices(p_token uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_store uuid; v_user uuid; v_role text;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  if v_role <> 'manager' then raise exception 'تعديل الأصناف للمدير بس' using errcode = '42501'; end if;
  update public.products
     set wholesale_price = coalesce((p_payload->>'wholesale_price')::bigint, wholesale_price),
         half_wholesale_price = coalesce((p_payload->>'half_wholesale_price')::bigint, half_wholesale_price)
   where id = (p_payload->>'id')::uuid and store_id = v_store;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.pos_product_prices(uuid, jsonb) to anon, authenticated, service_role;

create or replace function public.pos_product_card(p_token uuid, p_product_id uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_store uuid; v_user uuid;
begin
  select store_id, user_id into v_store, v_user from public.require_perm(p_token, 'inventory_edit');
  return jsonb_build_object(
    'moves', coalesce((
      select jsonb_agg(x order by x.created_at desc) from (
        select sm.created_at,
               case sm.kind when 'sale' then 'بيع' when 'return' then 'مرتجع'
                 when 'waste' then 'تالف' when 'adjust_in' then 'تسوية بالزيادة'
                 when 'adjust_out' then 'تسوية بالنقص' when 'count' then 'جرد'
                 when 'transfer_in' then 'تحويل داخل' when 'transfer_out' then 'تحويل خارج'
                 when 'expiry' then 'انتهاء صلاحية' else sm.kind end as kind_label,
               sm.kind,
               case when sm.kind in ('sale','waste','adjust_out','transfer_out','expiry')
                    then -abs(sm.qty_milli) else abs(sm.qty_milli) end as qty_milli,
               sm.user_name
          from public.stock_moves sm
         where sm.store_id = v_store and sm.product_id = p_product_id
        union all
        select s.created_at,
               case when s.type = 'return' then 'مرتجع' else 'بيع' end,
               s.type,
               case when s.type = 'return' then abs(si.milli * coalesce(si.factor,1))
                    else -abs(si.milli * coalesce(si.factor,1)) end,
               s.cashier_name
          from public.sale_items si
          join public.sales s on s.id = si.sale_id
         where si.store_id = v_store and si.product_id = p_product_id and not s.void
           and not exists (select 1 from public.stock_moves sm2
                            where sm2.store_id = v_store and sm2.product_id = p_product_id
                              and sm2.kind in ('sale','return') and sm2.ref_id = s.id::text)
        order by created_at desc limit 300
      ) x), '[]'::jsonb),
    'prices', coalesce((
      select jsonb_agg(y order by y.at desc) from (
        select a.at, a.details, a.user_name
          from public.audit_log a
         where a.store_id = v_store and a.action = 'price_edit'
           and a.ref = 'product:' || p_product_id::text
        order by a.at desc limit 100
      ) y), '[]'::jsonb)
  );
end $$;
grant execute on function public.pos_product_card(uuid, uuid) to anon, authenticated, service_role;
