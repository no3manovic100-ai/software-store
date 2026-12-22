-- عروض السيستم في المتجر الأونلاين: نفس قواعد الكاشير
create or replace function public.online_promo_disc(p_store uuid, p_prod public.products, p_milli bigint, p_gross bigint)
returns bigint language plpgsql stable security definer set search_path to 'public','extensions' as $fn$
declare pr record; v_disc bigint; v_best bigint := 0;
begin
  for pr in select * from public.promotions
     where store_id = p_store and coalesce(active,true)
       and starts_at <= now() and (ends_at is null or ends_at >= now())
       and ((scope='product' and product_id = p_prod.id)
         or (scope='category' and category is not null and category = p_prod.category))
  loop
    v_disc := 0;
    if pr.kind='percent' then v_disc := round(p_gross * coalesce(pr.value_bp,0) / 10000);
    elsif pr.kind='amount' then v_disc := least(coalesce(pr.value_amount,0), p_gross);
    elsif pr.kind='qty_break' and coalesce(pr.min_qty_milli,0)>0 and p_milli >= pr.min_qty_milli then
      v_disc := p_gross - ((p_milli / pr.min_qty_milli) * coalesce(pr.bundle_price,0)
                + round((p_milli % pr.min_qty_milli) * p_prod.sell_price::numeric / 1000));
    elsif pr.kind='bxgy' and coalesce(pr.buy_milli,0)>0 and coalesce(pr.free_milli,0)>0 then
      v_disc := round((p_milli / (pr.buy_milli + pr.free_milli)) * pr.free_milli * p_prod.sell_price::numeric / 1000);
    end if;
    if v_disc > v_best then v_best := v_disc; end if;
  end loop;
  return least(greatest(v_best,0), p_gross);
end $fn$;

create or replace function public.online_catalog(p_slug text)
returns jsonb language plpgsql stable security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_show boolean; v_items jsonb; v_cats jsonb;
begin
  v_store := public.online_store_by_slug(p_slug);
  if v_store is null then return jsonb_build_object('ok', false, 'error', 'المتجر مش متاح دلوقتي'); end if;
  select show_qty into v_show from public.online_settings where store_id = v_store;
  select coalesce(jsonb_agg(jsonb_build_object(
            'id', p.id, 'name', p.name, 'category', coalesce(nullif(p.category,''), 'من غير قسم'),
            'unit', p.unit, 'factor', p.carton_factor, 'price', p.sell_price,
            'in_stock', p.stock_milli > 0,
            'qty_milli', case when coalesce(v_show,false) then p.stock_milli else null end,
            'image', p.image_url,
            'promo', (select jsonb_build_object('name', pr.name, 'kind', pr.kind,
                        'value_bp', pr.value_bp, 'value_amount', pr.value_amount,
                        'min_qty_milli', pr.min_qty_milli, 'bundle_price', pr.bundle_price,
                        'buy_milli', pr.buy_milli, 'free_milli', pr.free_milli)
                      from public.promotions pr
                      where pr.store_id = v_store and coalesce(pr.active,true)
                        and pr.starts_at <= now() and (pr.ends_at is null or pr.ends_at >= now())
                        and ((pr.scope='product' and pr.product_id = p.id)
                          or (pr.scope='category' and pr.category is not null and pr.category = p.category))
                      order by pr.created_at desc limit 1)
            ) order by p.name), '[]'::jsonb)
    into v_items
    from public.products p
   where p.store_id = v_store and p.active and coalesce(p.online_ok, true) and p.sell_price > 0;
  select coalesce(jsonb_agg(distinct coalesce(nullif(p.category,''), 'من غير قسم')), '[]'::jsonb)
    into v_cats
    from public.products p
   where p.store_id = v_store and p.active and coalesce(p.online_ok, true) and p.sell_price > 0;
  return jsonb_build_object('ok', true, 'items', v_items, 'categories', v_cats);
end $fn$;

create or replace function public.online_place_order(p_slug text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare
  v_store uuid; s public.online_settings; st public.stores;
  v_name text; v_phone text; v_addr text; v_notes text;
  v_zone public.delivery_zones; v_fee bigint := 0; v_min bigint := 0; v_zone_name text;
  v_pm public.online_pay_methods;
  v_item jsonb; v_prod public.products; v_milli bigint; v_line bigint;
  v_sub bigint := 0; v_disc bigint := 0; v_line_disc bigint; v_net bigint; v_vat bigint; v_total bigint;
  v_no int; v_id uuid; v_tok uuid;
  v_recent int;
begin
  v_store := public.online_store_by_slug(p_slug);
  if v_store is null then
    return jsonb_build_object('ok', false, 'error', 'المتجر مش متاح دلوقتي');
  end if;
  if not public.online_is_open(v_store) then
    return jsonb_build_object('ok', false, 'error', 'المحل مش شغال دلوقتي — جرّب في وقت العمل');
  end if;

  select * into s from public.online_settings where store_id = v_store;
  select * into st from public.stores where id = v_store;

  v_name  := nullif(trim(coalesce(p_payload->>'name','')), '');
  v_phone := nullif(trim(coalesce(p_payload->>'phone','')), '');
  v_addr  := nullif(trim(coalesce(p_payload->>'address','')), '');
  v_notes := nullif(trim(coalesce(p_payload->>'notes','')), '');
  if v_name is null then return jsonb_build_object('ok', false, 'error', 'اكتب اسمك'); end if;
  if v_phone is null or length(regexp_replace(v_phone, '\D', '', 'g')) < 8 then
    return jsonb_build_object('ok', false, 'error', 'اكتب رقم موبايل صح');
  end if;
  if v_addr is null then return jsonb_build_object('ok', false, 'error', 'اكتب العنوان'); end if;

  -- حماية بسيطة: نفس الرقم ما يعملش أكتر من 6 أوردرات في الساعة
  select count(*) into v_recent from public.online_orders
   where store_id = v_store and phone = v_phone and created_at > now() - interval '1 hour';
  if v_recent >= 6 then
    return jsonb_build_object('ok', false, 'error', 'بعتّ أوردرات كتير — كلّم المحل أو جرّب بعد شوية');
  end if;

  if coalesce(jsonb_array_length(coalesce(p_payload->'items','[]'::jsonb)), 0) = 0 then
    return jsonb_build_object('ok', false, 'error', 'السلة فاضية');
  end if;

  -- المنطقة ورسومها
  if nullif(p_payload->>'zone_id','') is not null then
    select * into v_zone from public.delivery_zones
     where id = (p_payload->>'zone_id')::uuid and store_id = v_store and active;
    if found then
      v_fee := v_zone.fee;
      v_zone_name := v_zone.name;
      v_min := coalesce(v_zone.min_order, s.min_order, 0);
    end if;
  end if;
  if v_min = 0 then v_min := coalesce(s.min_order, 0); end if;

  -- طريقة الدفع
  if nullif(p_payload->>'pay_method_id','') is not null then
    select * into v_pm from public.online_pay_methods
     where id = (p_payload->>'pay_method_id')::uuid and store_id = v_store and enabled;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'طريقة الدفع دي مش متاحة');
    end if;
  end if;

  -- السطور بأسعار قاعدة البيانات
  for v_item in select * from jsonb_array_elements(p_payload->'items') loop
    v_milli := coalesce((v_item->>'milli')::bigint, 0);
    if v_milli <= 0 then continue; end if;
    select * into v_prod from public.products
     where id = (v_item->>'id')::uuid and store_id = v_store and active and coalesce(online_ok, true);
    if not found then
      return jsonb_build_object('ok', false, 'error', 'صنف مش متاح في المتجر — اعمله تحديث للصفحة');
    end if;
    v_line := round(v_prod.sell_price::numeric * v_milli::numeric / 1000);
    v_line_disc := public.online_promo_disc(v_store, v_prod, v_milli, v_line);
    v_disc := v_disc + v_line_disc;
    v_sub := v_sub + v_line;
  end loop;

  if v_sub <= 0 then
    return jsonb_build_object('ok', false, 'error', 'السلة فاضية');
  end if;
  if v_sub < v_min then
    return jsonb_build_object('ok', false, 'error', 'الحد الأدنى للأوردر ' || trim(to_char(v_min::numeric/100, 'FM999999990.00')) || ' ج');
  end if;

  v_net := v_sub - v_disc;
  if coalesce(st.vat_mode,'included') = 'added' then
    v_vat := round(v_net * coalesce(st.vat_bp,1400) / 10000);
    v_total := v_net + v_vat + v_fee;
  else
    v_total := v_net + v_fee;
    v_vat := round(v_net * coalesce(st.vat_bp,1400)::numeric / (10000 + coalesce(st.vat_bp,1400)));
  end if;

  -- رقم أوردر متسلسل لكل فرع
  perform pg_advisory_xact_lock(hashtext('online_orders:' || v_store::text));
  select coalesce(max(order_no), 1000) + 1 into v_no from public.online_orders where store_id = v_store;

  insert into public.online_orders (store_id, order_no, customer_name, phone, address, zone_id, zone_name,
            notes, subtotal, discount, vat, vat_bp, vat_mode, delivery_fee, total, pay_label, pay_kind, pos_method)
  values (v_store, v_no, v_name, v_phone, v_addr, v_zone.id, v_zone_name,
          v_notes, v_sub, v_disc, v_vat, coalesce(st.vat_bp,1400), coalesce(st.vat_mode,'included'),
          v_fee, v_total, v_pm.label, v_pm.kind, coalesce(v_pm.pos_method,'cash'))
  returning id, track_token into v_id, v_tok;

  for v_item in select * from jsonb_array_elements(p_payload->'items') loop
    v_milli := coalesce((v_item->>'milli')::bigint, 0);
    if v_milli <= 0 then continue; end if;
    select * into v_prod from public.products
     where id = (v_item->>'id')::uuid and store_id = v_store;
    v_line := round(v_prod.sell_price::numeric * v_milli::numeric / 1000);
    insert into public.online_order_items (order_id, store_id, product_id, name, unit, factor, milli, unit_price, line_total)
    values (v_id, v_store, v_prod.id, v_prod.name, v_prod.unit, v_prod.carton_factor, v_milli, v_prod.sell_price, v_line);
  end loop;

  return jsonb_build_object('ok', true, 'order_no', v_no, 'token', v_tok, 'subtotal', v_sub,
                            'discount', v_disc, 'vat', v_vat, 'delivery_fee', v_fee, 'total', v_total,
                            'pay_label', v_pm.label, 'zone', v_zone_name);
end $fn$;
