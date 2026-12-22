-- إصلاحات 2026-12-22: الشعار ميتسمحش بمزامنة فاضية + كل أصناف السوبر ماركت تظهر في الدليفري
-- يتنفذ على مشروع جاهز usvjempuolhcfqokssby

CREATE OR REPLACE FUNCTION public.pos_store_update_impl(p_token text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_store uuid; v_user uuid; v_role text;
        v_earn bigint; v_val bigint; v_earn2 bigint; v_val2 bigint;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token::uuid);
  if v_role <> 'manager' then raise exception 'تعديل بيانات المحل للمدير بس' using errcode = '42501'; end if;
  perform set_config('app.store_id', v_store::text, true);
  v_earn := coalesce((p_payload->>'loyalty_earn_per')::bigint, -1);
  v_val  := coalesce((p_payload->>'loyalty_point_value')::bigint, -1);
  if p_payload ? 'logo' and length(coalesce(p_payload->>'logo','')) > 300000 then
    raise exception 'شعار المحل كبير أوي' using errcode = '22023';
  end if;
  update public.stores set
    name = coalesce(p_payload->>'name', name),
    address = coalesce(p_payload->>'address', address),
    phone = coalesce(p_payload->>'phone', phone),
    tax_reg_no = coalesce(p_payload->>'tax_reg_no', tax_reg_no),
    register_id = coalesce(p_payload->>'register_id', register_id),
    vat_bp = coalesce((p_payload->>'vat_bp')::int, vat_bp),
    vat_mode = coalesce(p_payload->>'vat_mode', vat_mode),
    scale_mode = coalesce(p_payload->>'scale_mode', scale_mode),
    qr_payload = coalesce(p_payload->>'qr_payload', qr_payload),
    logo = case when coalesce(p_payload->>'logo','') <> '' then p_payload->>'logo' else logo end,
    loyalty_earn_per = case when v_earn >= 0 then v_earn else loyalty_earn_per end,
    loyalty_point_value = case when v_val >= 0 then v_val else loyalty_point_value end,
    invoice_show = coalesce(p_payload->'invoice_show', invoice_show)
  where id = v_store;
  if v_earn >= 0 or v_val >= 0 then
    select loyalty_earn_per, loyalty_point_value into v_earn2, v_val2 from public.stores where id = v_store;
    insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
    values (v_store, v_user, coalesce(p_payload->>'user_name',''), 'loyalty',
            'تعديل إعدادات النقاط — نقطة لكل ' || coalesce(v_earn2,0) || ' قرش · قيمة النقطة ' || coalesce(v_val2,0) || ' قرش',
            'store:' || v_store);
  end if;
  return jsonb_build_object('ok', true);
end $function$;


update public.stores set logo='https://no3manovic100-ai.github.io/software-store/pos/assets/store-logo.png'
 where coalesce(code, store_code)='supermarket';

update public.products p set online_ok=true, updated_at=now()
  from public.stores s
 where p.store_id=s.id and coalesce(s.code, s.store_code)='supermarket' and p.active;
