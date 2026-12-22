alter table public.stores add column if not exists invoice_show jsonb;

CREATE OR REPLACE FUNCTION public.pos_product_upsert_impl(p_token uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_store uuid; v_user uuid; v_role text;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  if v_role <> 'manager' then
    raise exception 'تعديل الأصناف للمدير بس' using errcode = '42501';
  end if;
  perform set_config('app.store_id', v_store::text, true);

  insert into public.products (id, store_id, name, barcode, item_code, category, unit, carton_factor,
                               buy_price, sell_price, stock_milli, min_milli, expiry_date, active, updated_at, image_url)
  values (coalesce((p_payload->>'id')::uuid, gen_random_uuid()), v_store,
          p_payload->>'name', p_payload->>'barcode', nullif(p_payload->>'item_code',''),
          p_payload->>'category', coalesce(p_payload->>'unit','piece'),
          coalesce((p_payload->>'carton_factor')::int, 1),
          coalesce((p_payload->>'buy_price')::bigint, 0),
          coalesce((p_payload->>'sell_price')::bigint, 0),
          coalesce((p_payload->>'stock_milli')::bigint, 0),
          coalesce((p_payload->>'min_milli')::bigint, 0),
          nullif(p_payload->>'expiry_date','')::date, true, now(), nullif(p_payload->>'image_url',''))
  on conflict (id) do update
     set name = excluded.name, barcode = excluded.barcode, item_code = excluded.item_code,
         category = excluded.category, unit = excluded.unit, carton_factor = excluded.carton_factor,
         buy_price = excluded.buy_price, sell_price = excluded.sell_price,
         stock_milli = excluded.stock_milli, min_milli = excluded.min_milli,
         expiry_date = excluded.expiry_date, active = true, updated_at = now(), image_url = excluded.image_url
   where public.products.store_id = v_store;

  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_store, v_user, p_payload->>'updated_by', 'price_edit',
          'حفظ صنف: ' || coalesce(p_payload->>'name',''), 'product:' || coalesce(p_payload->>'id',''));

  return jsonb_build_object('ok', true);
end;
$function$;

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

-- بيانات تجربة لمحل supermarket
do $do$
declare v_store uuid;
begin
  select id into v_store from public.stores where code='supermarket';
  if v_store is null then raise notice 'store not found'; return; end if;
  -- عروض تجريبية
  insert into public.promotions(store_id,name,kind,scope,product_id,value_bp,active)
  select v_store, 'عرض السكر 20%', 'percent','product', p.id, 2000, true from public.products p
   where p.store_id=v_store and p.name like 'سكر%'
     and not exists (select 1 from public.promotions x where x.store_id=v_store and x.name='عرض السكر 20%');
  insert into public.promotions(store_id,name,kind,scope,product_id,value_bp,active)
  select v_store, 'عرض الزيت 15%', 'percent','product', p.id, 1500, true from public.products p
   where p.store_id=v_store and p.name like 'زيت%'
     and not exists (select 1 from public.promotions x where x.store_id=v_store and x.name='عرض الزيت 15%');
  insert into public.promotions(store_id,name,kind,scope,product_id,value_bp,active)
  select v_store, 'عرض الجبنة 10%', 'percent','product', p.id, 1000, true from public.products p
   where p.store_id=v_store and p.name like 'جبنة%'
     and not exists (select 1 from public.promotions x where x.store_id=v_store and x.name='عرض الجبنة 10%');
  -- صور تجريبية للأصناف
  update public.products set image_url='https://images.unsplash.com/photo-1581441363689-1790c1c5c0d9?w=400' where store_id=v_store and name like 'سكر%' and image_url is null;
  update public.products set image_url='https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?w=400' where store_id=v_store and name like 'زيت%' and image_url is null;
  update public.products set image_url='https://images.unsplash.com/photo-1486297678162-eb2a19b0a32d?w=400' where store_id=v_store and name like 'جبنة%' and image_url is null;
  update public.products set image_url='https://images.unsplash.com/photo-1550583724-b2692b85b150?w=400' where store_id=v_store and name like 'لبن%' and image_url is null;
  update public.products set image_url='https://images.unsplash.com/photo-1582722872445-44dc5f7e3c8f?w=400' where store_id=v_store and name like 'بيض%' and image_url is null;
  update public.products set image_url='https://images.unsplash.com/photo-1542838132-92c53300491e?w=400' where store_id=v_store and image_url is null;
  -- عملاء تجربة
  insert into public.customers(store_id,name,phone,address,credit_limit)
  select v_store, x.name, x.phone, x.addr, x.lim from (values
    ('أحمد محمود','01001234567','وسط البلد، شارع الجمهورية',50000),
    ('سارة علي','01112345678','الحي السابع، عمارة 12',30000),
    ('محل النور','01223456789','المنطقة الصناعية',200000)) as x(name,phone,addr,lim)
  where not exists (select 1 from public.customers c where c.store_id=v_store and c.phone=x.phone);
  -- موردين تجربة
  insert into public.suppliers(store_id,name,phone,notes)
  select v_store, x.name, x.phone, x.notes from (values
    ('شركة الأغذية المتحدة','01098765432','مواد غذائية جافة'),
    ('موزع الألبان الطازجة','01198765432','ألبان وجبن'),
    ('تاجر الجملة الكبير','01298765432','زيوت وسكر')) as x(name,phone,notes)
  where not exists (select 1 from public.suppliers s2 where s2.store_id=v_store and s2.phone=x.phone);
end $do$;
select (select count(*) from public.promotions pr join public.stores s on s.id=pr.store_id where s.code='supermarket' and pr.active) as promos,
       (select count(*) from public.customers c join public.stores s on s.id=c.store_id where s.code='supermarket') as customers,
       (select count(*) from public.suppliers sp join public.stores s on s.id=sp.store_id where s.code='supermarket') as suppliers,
       (select count(*) from public.products p join public.stores s on s.id=p.store_id where s.code='supermarket' and p.image_url is not null) as products_with_image;
