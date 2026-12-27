create or replace function public.pos_online_order_edit(p_token uuid, p_order_id uuid, p_items jsonb, p_patch jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_store uuid; o public.online_orders; v_item jsonb; v_sub bigint; v_vat bigint; v_total bigint;
  v_driver record; v_zone record;
begin
  select store_id into v_store from public.require_session(p_token);
  select * into o from public.online_orders where id=p_order_id and store_id=v_store for update;
  if not found then raise exception 'الأوردر مش موجود'; end if;
  if p_items is not null then
    if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'لازم يفضل صنف واحد على الأقل'; end if;
    delete from public.online_order_items i where i.order_id=o.id
      and not exists(select 1 from jsonb_array_elements(p_items) e where nullif(e->>'id','') is not null and (e->>'id')::uuid=i.id);
    insert into public.online_order_items(order_id, store_id, product_id, name, unit, factor, milli, unit_price, line_total)
    select o.id, v_store, pr.id, pr.name, pr.unit, 1, greatest(coalesce((e->>'milli')::bigint,1000),1),
           pr.sell_price, round(pr.sell_price*greatest(coalesce((e->>'milli')::bigint,1000),1)/1000.0)::bigint
      from jsonb_array_elements(p_items) e join public.products pr on pr.id=(e->>'product_id')::uuid
     where nullif(e->>'id','') is null;
    for v_item in select * from jsonb_array_elements(p_items) loop
      update public.online_order_items set milli=greatest(coalesce((v_item->>'milli')::bigint,milli),1),
        line_total=round(unit_price*greatest(coalesce((v_item->>'milli')::bigint,milli),1)/1000.0)::bigint
       where nullif(v_item->>'id','') is not null and id=(v_item->>'id')::uuid and order_id=o.id;
    end loop;
    select coalesce(sum(line_total),0) into v_sub from public.online_order_items where order_id=o.id;
    if coalesce(o.vat_mode,'included')='included' then
      v_vat:=v_sub-round(v_sub*10000.0/(10000+coalesce(o.vat_bp,0)))::bigint; v_total:=v_sub+coalesce(o.delivery_fee,0);
    else v_vat:=round(v_sub*coalesce(o.vat_bp,0)/10000.0)::bigint; v_total:=v_sub+v_vat+coalesce(o.delivery_fee,0); end if;
    update public.online_orders set subtotal=v_sub,vat=v_vat,total=v_total,updated_at=now() where id=o.id;
    select * into o from public.online_orders where id=o.id;
  end if;
  if p_patch ? 'driver_id' then
    if nullif(p_patch->>'driver_id','') is null then
      update public.online_orders set driver_id=null, driver_name=null where id=o.id;
    else
      select * into v_driver from public.delivery_drivers where id=(p_patch->>'driver_id')::uuid and store_id=v_store;
      if found then update public.online_orders set driver_id=v_driver.id, driver_name=v_driver.name where id=o.id; end if;
    end if;
  end if;
  if p_patch ? 'zone_id' then
    if nullif(p_patch->>'zone_id','') is null then
      update public.online_orders set zone_id=null, zone_name=null where id=o.id;
    else
      select * into v_zone from public.delivery_zones where id=(p_patch->>'zone_id')::uuid and store_id=v_store;
      if found then update public.online_orders set zone_id=v_zone.id, zone_name=v_zone.name,
        delivery_fee=coalesce(v_zone.fee,delivery_fee),
        total=coalesce(subtotal,0)+coalesce(v_zone.fee,delivery_fee) where id=o.id; end if;
    end if;
  end if;
  update public.online_orders set
    customer_name=coalesce(nullif(p_patch->>'customer_name',''),customer_name),
    phone=coalesce(nullif(p_patch->>'phone',''),phone),
    address=coalesce(nullif(p_patch->>'address',''),address),
    notes=case when p_patch?'notes' then p_patch->>'notes' else notes end,
    status=case when coalesce(p_patch->>'status','') in ('new','accepted','preparing','on_way','done','cancelled') then p_patch->>'status' else status end,
    updated_at=now() where id=o.id;
  return jsonb_build_object('ok',true);
end $fn$;
grant execute on function public.pos_online_order_edit(uuid,uuid,jsonb,jsonb) to anon, authenticated, service_role;
