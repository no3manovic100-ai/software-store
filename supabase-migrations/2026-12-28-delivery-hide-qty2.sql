create or replace function public.online_catalog(p_slug text)
returns jsonb language plpgsql stable security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_show boolean; v_hide int; v_items jsonb; v_cats jsonb;
begin
  v_store := public.online_store_by_slug(p_slug);
  if v_store is null then return jsonb_build_object('ok', false, 'error', 'المتجر مش متاح دلوقتي'); end if;
  select show_qty, coalesce(hide_qty,5) into v_show, v_hide from public.online_settings where store_id = v_store;
  select coalesce(jsonb_agg(jsonb_build_object(
            'id', p.id, 'name', p.name, 'category', coalesce(nullif(p.category,''), 'من غير قسم'),
            'unit', p.unit, 'factor', p.carton_factor, 'price', p.sell_price,
            'in_stock', p.stock_milli > 0,
            'qty_milli', p.stock_milli, 'hide_qty', coalesce(p.online_hide_qty, v_hide, 5),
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
   where p.store_id = v_store and p.active and coalesce(p.online_ok, true) and p.sell_price > 0 and p.stock_milli > coalesce(p.online_hide_qty, v_hide, 5)*1000;
  select coalesce(jsonb_agg(distinct coalesce(nullif(p.category,''), 'من غير قسم')), '[]'::jsonb)
    into v_cats
    from public.products p
   where p.store_id = v_store and p.active and coalesce(p.online_ok, true) and p.sell_price > 0;
  return jsonb_build_object('ok', true, 'items', v_items, 'categories', v_cats);
end $fn$;

create or replace function public.pos_online_hide_save(p_token uuid, p_hide int, p_items jsonb)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; v_role text; v_it jsonb;
begin
  select store_id, role into v_store, v_role from public.require_session(p_token);
  if coalesce(v_role,'') <> 'manager' then raise exception 'محتاجة صلاحية مدير' using errcode='P0001'; end if;
  insert into public.online_settings(store_id,hide_qty) values(v_store,coalesce(p_hide,5))
    on conflict(store_id) do update set hide_qty=coalesce(p_hide,5);
  update public.products set online_hide_qty=null where store_id=v_store;
  for v_it in select * from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
    update public.products set online_hide_qty=(v_it->>'qty')::int
      where id=(v_it->>'id')::uuid and store_id=v_store;
  end loop;
  return jsonb_build_object('ok',true);
end $fn$;
grant execute on function public.pos_online_hide_save(uuid,int,jsonb) to anon;
