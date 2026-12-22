alter table public.stores add column if not exists invoice_show jsonb;
-- شعار المحل (2026-12-19) — idempotent، يتشغّل مرة واحدة على Supabase
-- الشعار بيتحفظ في سجل المحل (data URL مصغّرة من المتصفح، أقصى ~١٨٠ ك.ب)
-- فبيتزامن مع بيانات المحل وبيوصل لكل الأجهزة وبيتطبع فوق الفاتورة.
begin;

alter table public.stores add column if not exists logo text;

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
    logo = case when p_payload ? 'logo' then nullif(p_payload->>'logo', '') else logo end,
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

CREATE OR REPLACE FUNCTION public.pos_store_login(p_code text, p_password text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
declare s public.stores; v_token uuid; v_users jsonb; v_key text;
begin
  -- P0: قفل محاولات الدخول. الفشل بيرجع ok:false بدل exception عشان
  -- تسجيل المحاولة ما يتلغيش مع rollback المعاملة.
  v_key := 'store:' || lower(trim(coalesce(p_code,'')));
  if public.pos_login_locked(v_key) then
    return jsonb_build_object('ok', false, 'error', 'محاولات دخول كتير غلط — استنى ١٥ دقيقة وحاول تاني');
  end if;
  select * into s from public.stores where coalesce(code, store_code) = p_code and is_active limit 1;
  if not found then
    perform public.pos_login_fail(v_key, 8);
    return jsonb_build_object('ok', false, 'error', 'كود المحل أو كلمة السر غلط');
  end if;
  if s.password_hash is null or extensions.crypt(p_password, s.password_hash) <> s.password_hash then
    perform public.pos_login_fail(v_key, 8);
    return jsonb_build_object('ok', false, 'error', 'كود المحل أو كلمة السر غلط');
  end if;
  perform public.pos_login_ok(v_key);
  if s.subscription_ends_at is not null and s.subscription_ends_at < now() then
    raise exception 'الاشتراك منتهي — جدد الاشتراك عشان تقدر تدخل' using errcode = '28000';
  end if;
  insert into public.store_sessions(store_id, kind, expires_at) values (s.id, 'session', now() + interval '12 hours')
    returning token into v_token;
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'role', u.role) order by u.role desc, u.name), '[]'::jsonb)
    into v_users from public.store_users u where u.store_id = s.id and u.active;
  return jsonb_build_object(
    'token', v_token,
    'store', jsonb_build_object(
      'id', s.id, 'code', s.code, 'name', s.name, 'address', s.address, 'phone', s.phone,
      'tax_reg_no', s.tax_reg_no, 'register_id', s.register_id, 'vat_bp', s.vat_bp, 'vat_mode', s.vat_mode,
      'scale_mode', s.scale_mode, 'qr_payload', s.qr_payload, 'logo', s.logo, 'invoice_start', s.invoice_start,
      'subscription_type', s.subscription_type, 'subscription_ends_at', s.subscription_ends_at,
      'loyalty_earn_per', coalesce(s.loyalty_earn_per, 0), 'loyalty_point_value', coalesce(s.loyalty_point_value, 0), 'invoice_show', s.invoice_show),
    'users', v_users);
end $function$;

commit;
