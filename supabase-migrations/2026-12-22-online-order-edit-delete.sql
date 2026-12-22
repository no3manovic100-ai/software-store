-- تعديل أوردر دليفري (كميات/حذف أصناف/بيانات/حالة) وحذف الأوردر كامل
-- يتنفذ على مشروع جاهز usvjempuolhcfqokssby

create or replace function public.pos_online_order_edit(p_token uuid, p_order_id uuid, p_items jsonb, p_patch jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare
  v_store uuid; o public.online_orders; v_item jsonb; v_sub bigint; v_vat bigint; v_total bigint;
begin
  select store_id into v_store from public.require_session(p_token);
  select * into o from public.online_orders where id = p_order_id and store_id = v_store for update;
  if not found then raise exception 'الأوردر مش موجود' using errcode = 'P0001'; end if;
  if o.invoice_id is not null then raise exception 'الأوردر اتحول لفاتورة ومينفعش يتعدل' using errcode = 'P0001'; end if;

  if p_items is not null then
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
      raise exception 'لازم يفضل صنف واحد على الأقل — أو احذف الأوردر كامل' using errcode = 'P0001';
    end if;
    -- حذف الأصناف اللي مش موجودة في القائمة الجديدة
    delete from public.online_order_items i
     where i.order_id = o.id
       and not exists (select 1 from jsonb_array_elements(p_items) e where (e->>'id')::uuid = i.id);
    -- تحديث الكميات وإعادة حساب سطر كل صنف بسعره الأصلي
    for v_item in select * from jsonb_array_elements(p_items) loop
      update public.online_order_items set
        milli = greatest(coalesce((v_item->>'milli')::bigint, milli), 1),
        line_total = round(unit_price * greatest(coalesce((v_item->>'milli')::bigint, milli), 1) / 1000.0)::bigint
       where id = (v_item->>'id')::uuid and order_id = o.id;
    end loop;
    select coalesce(sum(line_total),0) into v_sub from public.online_order_items where order_id = o.id;
    if coalesce(o.vat_mode,'included') = 'included' then
      v_vat := v_sub - round(v_sub * 10000.0 / (10000 + coalesce(o.vat_bp,0)))::bigint;
      v_total := v_sub + coalesce(o.delivery_fee,0);
    else
      v_vat := round(v_sub * coalesce(o.vat_bp,0) / 10000.0)::bigint;
      v_total := v_sub + v_vat + coalesce(o.delivery_fee,0);
    end if;
    update public.online_orders set subtotal = v_sub, vat = v_vat, total = v_total, updated_at = now()
     where id = o.id;
  end if;

  update public.online_orders set
    customer_name = coalesce(nullif(p_patch->>'customer_name',''), customer_name),
    phone         = coalesce(nullif(p_patch->>'phone',''), phone),
    address       = coalesce(nullif(p_patch->>'address',''), address),
    notes         = case when p_patch ? 'notes' then p_patch->>'notes' else notes end,
    status        = case when coalesce(p_patch->>'status','') in ('new','accepted','preparing','on_way','done','cancelled')
                         then p_patch->>'status' else status end,
    cancel_reason = case when p_patch->>'status' = 'cancelled'
                         then coalesce(nullif(p_patch->>'cancel_reason',''), cancel_reason) else cancel_reason end,
    updated_at    = now()
   where id = o.id;
  return jsonb_build_object('ok', true);
end $fn$;

create or replace function public.pos_online_order_delete(p_token uuid, p_order_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; o public.online_orders;
begin
  select store_id into v_store from public.require_session(p_token);
  select * into o from public.online_orders where id = p_order_id and store_id = v_store for update;
  if not found then raise exception 'الأوردر مش موجود' using errcode = 'P0001'; end if;
  if o.invoice_id is not null then raise exception 'الأوردر اتحول لفاتورة ومينفعش يتحذف' using errcode = 'P0001'; end if;
  delete from public.online_orders where id = o.id;  -- الأصناف بتتحذف cascade
  return jsonb_build_object('ok', true, 'order_no', o.order_no);
end $fn$;

-- pos_online_orders: ضيف id لكل صنف + vat_bp/vat_mode عشان التعديل والطباعة
create or replace function public.pos_online_orders(p_token uuid, p_days int default 2)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_orders jsonb;
begin
  select store_id into v_store from public.require_session(p_token);
  select coalesce(jsonb_agg(o.j), '[]'::jsonb) into v_orders from (
    select jsonb_build_object(
      'id', ord.id, 'order_no', ord.order_no, 'status', ord.status,
      'customer_name', ord.customer_name, 'phone', ord.phone, 'address', ord.address,
      'zone_name', ord.zone_name, 'notes', ord.notes,
      'subtotal', ord.subtotal, 'vat', ord.vat, 'vat_bp', ord.vat_bp, 'vat_mode', ord.vat_mode,
      'delivery_fee', ord.delivery_fee, 'total', ord.total,
      'pay_label', ord.pay_label, 'pos_method', ord.pos_method,
      'driver_name', ord.driver_name, 'cancel_reason', ord.cancel_reason,
      'invoice_no', ord.invoice_no, 'created_at', ord.created_at,
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'product_id', i.product_id, 'name', i.name,
                 'unit', i.unit, 'factor', i.factor, 'milli', i.milli, 'price', i.unit_price,
                 'total', i.line_total) order by i.id)
                 from public.online_order_items i where i.order_id = ord.id), '[]'::jsonb)
    ) as j
    from public.online_orders ord
    where ord.store_id = v_store and ord.created_at > now() - (greatest(coalesce(p_days,2),1) || ' days')::interval
    order by ord.created_at desc
    limit 300
  ) o;
  return jsonb_build_object('ok', true, 'orders', v_orders);
end $fn$;
