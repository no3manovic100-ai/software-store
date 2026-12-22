-- قيمة العروض والخصومات (discount) تظهر في متابعة العميل وشاشة أوردرات الدليفري
-- يتنفذ على مشروع جاهز usvjempuolhcfqokssby

create or replace function public.online_order_track(p_order_no int, p_token uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public','extensions' as $fn$
declare o public.online_orders; v_items jsonb;
begin
  select * into o from public.online_orders where order_no = p_order_no and track_token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'الأوردر مش موجود'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'milli', i.milli,
            'price', i.unit_price, 'total', i.line_total) order by i.id), '[]'::jsonb)
    into v_items from public.online_order_items i where i.order_id = o.id;
  return jsonb_build_object('ok', true, 'order_no', o.order_no, 'status', o.status,
    'total', o.total, 'delivery_fee', o.delivery_fee, 'vat', o.vat, 'subtotal', o.subtotal,
    'discount', coalesce(o.discount,0),
    'pay_label', o.pay_label, 'zone', o.zone_name, 'created_at', o.created_at,
    'driver_name', o.driver_name, 'cancel_reason', o.cancel_reason, 'items', v_items);
end $fn$;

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
      'subtotal', ord.subtotal, 'discount', coalesce(ord.discount,0),
      'vat', ord.vat, 'vat_bp', ord.vat_bp, 'vat_mode', ord.vat_mode,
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
