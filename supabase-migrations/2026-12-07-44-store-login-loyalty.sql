create or replace function public.pos_store_login(p_code text, p_password text)
returns jsonb language plpgsql security definer as $fn$
declare s public.stores; v_token uuid; v_users jsonb;
begin
  select * into s from public.stores where coalesce(code, store_code) = p_code and is_active limit 1;
  if not found then raise exception 'كود المحل أو كلمة السر غلط' using errcode = '28000'; end if;
  if s.password_hash is null or extensions.crypt(p_password, s.password_hash) <> s.password_hash then
    raise exception 'كود المحل أو كلمة السر غلط' using errcode = '28000';
  end if;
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
      'scale_mode', s.scale_mode, 'qr_payload', s.qr_payload, 'invoice_start', s.invoice_start,
      'subscription_type', s.subscription_type, 'subscription_ends_at', s.subscription_ends_at,
      'loyalty_earn_per', coalesce(s.loyalty_earn_per, 0), 'loyalty_point_value', coalesce(s.loyalty_point_value, 0)),
    'users', v_users);
end $fn$;
