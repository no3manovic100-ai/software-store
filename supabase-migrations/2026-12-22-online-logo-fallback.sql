-- لوجو صفحة الدليفري: لو مفيش لينك لوجو في إعدادات الأونلاين، استخدم شعار المحل المرفوع
-- يتنفذ على مشروع جاهز usvjempuolhcfqokssby

create or replace function public.online_store_info(p_slug text)
returns jsonb language plpgsql stable security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; s public.online_settings; st public.stores; v_zones jsonb; v_pay jsonb; v_open boolean;
begin
  v_store := public.online_store_by_slug(p_slug);
  if v_store is null then
    return jsonb_build_object('ok', false, 'error', 'المتجر مش متاح دلوقتي');
  end if;
  select * into s from public.online_settings where store_id = v_store;
  select * into st from public.stores where id = v_store;
  v_open := public.online_is_open(v_store);
  select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'fee', z.fee,
            'min_order', z.min_order, 'eta', z.eta_minutes) order by z.sort, z.name), '[]'::jsonb)
    into v_zones from public.delivery_zones z
   where z.store_id = v_store and z.active;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'label', m.label, 'kind', m.kind,
            'instructions', m.instructions, 'pos_method', m.pos_method) order by m.sort), '[]'::jsonb)
    into v_pay from public.online_pay_methods m
   where m.store_id = v_store and m.enabled;
  return jsonb_build_object(
    'ok', true,
    'store', jsonb_build_object(
      'name', coalesce(nullif(s.display_name,''), st.name),
      'logo', coalesce(nullif(s.logo_url,''), st.logo), 'cover', s.cover_url,
      'phone', coalesce(nullif(s.phone,''), st.phone),
      'whatsapp', s.whatsapp,
      'address', st.address,
      'vat_bp', coalesce(st.vat_bp,1400), 'vat_mode', coalesce(st.vat_mode,'included')),
    'open', v_open,
    'closed_message', s.closed_message,
    'min_order', s.min_order,
    'prep_minutes', s.prep_minutes,
    'show_qty', s.show_qty,
    'delivery_note', s.delivery_note,
    'zones', v_zones,
    'pay_methods', v_pay);
end $fn$;
