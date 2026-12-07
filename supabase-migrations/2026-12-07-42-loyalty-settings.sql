alter table public.shifts add column if not exists credit_total bigint not null default 0;

create or replace function public.pos_store_update_impl(p_token text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $fn$
declare v_store uuid; v_user uuid; v_role text;
        v_earn bigint; v_val bigint; v_earn2 bigint; v_val2 bigint;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  if v_role <> 'manager' then raise exception 'تعديل بيانات المحل للمدير بس' using errcode = '42501'; end if;
  perform set_config('app.store_id', v_store::text, true);
  v_earn := coalesce((p_payload->>'loyalty_earn_per')::bigint, -1);
  v_val  := coalesce((p_payload->>'loyalty_point_value')::bigint, -1);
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
    loyalty_earn_per = case when v_earn >= 0 then v_earn else loyalty_earn_per end,
    loyalty_point_value = case when v_val >= 0 then v_val else loyalty_point_value end
  where id = v_store;
  if v_earn >= 0 or v_val >= 0 then
    select loyalty_earn_per, loyalty_point_value into v_earn2, v_val2 from public.stores where id = v_store;
    insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
    values (v_store, v_user, coalesce(p_payload->>'user_name',''), 'loyalty',
            'تعديل إعدادات النقاط — نقطة لكل ' || coalesce(v_earn2,0) || ' قرش · قيمة النقطة ' || coalesce(v_val2,0) || ' قرش',
            'store:' || v_store);
  end if;
  return jsonb_build_object('ok', true);
end $fn$;

create or replace function public.pos_shift_close_impl(p_token text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $fn$
declare v_store uuid; v_user uuid; v_role text; v_id uuid;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  perform set_config('app.store_id', v_store::text, true);
  v_id := (p_payload->>'id')::uuid;
  update public.shifts set
    status = 'closed',
    closed_at = coalesce((p_payload->>'closed_at')::timestamptz, now()),
    counted_cash = (p_payload->>'counted_cash')::bigint,
    expected_cash = (p_payload->>'expected_cash')::bigint,
    over_short = (p_payload->>'over_short')::bigint,
    invoice_count = coalesce((p_payload->>'invoice_count')::int, 0),
    net_total = coalesce((p_payload->>'net_total')::bigint, 0),
    sales_total = coalesce((p_payload->>'sales_total')::bigint, 0),
    ret_total = coalesce((p_payload->>'ret_total')::bigint, 0),
    cash_total = coalesce((p_payload->>'cash_total')::bigint, 0),
    card_total = coalesce((p_payload->>'card_total')::bigint, 0),
    wallet_total = coalesce((p_payload->>'wallet_total')::bigint, 0),
    visa_total = coalesce((p_payload->>'visa_total')::bigint, 0),
    credit_total = coalesce((p_payload->>'credit_total')::bigint, 0),
    closed_by = coalesce(p_payload->>'closed_by','')
  where id = v_id and store_id = v_store;
  if not found then raise exception 'الوردية مش موجودة' using errcode = 'P0001'; end if;
  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_store, v_user, p_payload->>'closed_by', 'shift',
          'إغلاق وردية — متوقع ' || coalesce(p_payload->>'expected_cash','0') || ' · معدود ' || coalesce(p_payload->>'counted_cash','0')
          || ' · فرق ' || coalesce(p_payload->>'over_short','0') || ' · آجل ' || coalesce(p_payload->>'credit_total','0'),
          'shift:' || v_id);
  return jsonb_build_object('ok', true);
end $fn$;
