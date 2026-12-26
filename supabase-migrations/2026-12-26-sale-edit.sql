-- تعديل فاتورة كاملة: أصناف وكميات وطريقة دفع (للمدير بس بموافقة رقم السر)
create or replace function public.pos_sale_edit(p_token uuid, p_payload jsonb, p_approval uuid)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid; v_user uuid; v_role text;
  v_sale public.sales;
  v_item jsonb;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  perform set_config('app.store_id', v_store::text, true);

  select * into v_sale from public.sales
   where id = (p_payload->>'id')::uuid and store_id = v_store and type = 'sale' and not void;
  if not found then
    raise exception 'الفاتورة مش موجودة أو ملغاة' using errcode = 'P0001';
  end if;

  perform public.assert_manager_approval(v_store, p_approval, v_sale.id,
    coalesce((p_payload->>'total')::bigint, v_sale.total));

  -- رجّع مخزون الأصناف القديمة
  update public.products p
     set stock_milli = p.stock_milli + (si.milli * coalesce(si.factor,1)), updated_at = now()
    from public.sale_items si
   where si.sale_id = v_sale.id and p.id = si.product_id;

  delete from public.sale_items where sale_id = v_sale.id;
  delete from public.sale_payments where sale_id = v_sale.id;

  for v_item in select * from jsonb_array_elements(coalesce(p_payload->'items','[]'::jsonb))
  loop
    insert into public.sale_items (id, sale_id, store_id, product_id, name, unit, factor, unit_price, milli, line_total)
    values (coalesce((v_item->>'id')::uuid, gen_random_uuid()), v_sale.id, v_store,
      nullif(v_item->>'product_id','')::uuid, v_item->>'name', coalesce(v_item->>'unit','قطعة'),
      coalesce((v_item->>'factor')::int,1), coalesce((v_item->>'unit_price')::bigint,0),
      coalesce((v_item->>'milli')::bigint,0), coalesce((v_item->>'line_total')::bigint,0));
    update public.products
       set stock_milli = stock_milli - (coalesce((v_item->>'milli')::bigint,0) * coalesce((v_item->>'factor')::int,1)),
           updated_at = now()
     where id = nullif(v_item->>'product_id','')::uuid and store_id = v_store;
  end loop;

  if jsonb_typeof(p_payload->'payments') = 'array' and jsonb_array_length(p_payload->'payments') > 0 then
    insert into public.sale_payments (store_id, sale_id, method, amount)
    select v_store, v_sale.id, x->>'method', coalesce((x->>'amount')::bigint,0)
      from jsonb_array_elements(p_payload->'payments') x;
  else
    insert into public.sale_payments (store_id, sale_id, method, amount)
    values (v_store, v_sale.id, p_payload->>'method', coalesce((p_payload->>'total')::bigint, v_sale.total));
  end if;

  update public.sales
     set subtotal = coalesce((p_payload->>'subtotal')::bigint, subtotal),
         discount = coalesce((p_payload->>'discount')::bigint, discount),
         total = coalesce((p_payload->>'total')::bigint, total),
         paid = coalesce((p_payload->>'total')::bigint, total),
         change = 0,
         pay_method = coalesce(p_payload->>'bucket', pay_method)
   where id = v_sale.id;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'sales' and column_name = 'mid') then
    execute 'update public.sales set mid = $1 where id = $2' using nullif(p_payload->>'method','split'), v_sale.id;
  end if;

  return jsonb_build_object('ok', true, 'invoice_no', v_sale.invoice_no);
end $$;
grant execute on function public.pos_sale_edit(uuid, jsonb, uuid) to anon, authenticated, service_role;
