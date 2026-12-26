-- تعديل طريقة دفع فاتورة (للمدير بس بموافقة رقم السر)
create or replace function public.pos_sale_pay_update(p_token uuid, p_payload jsonb, p_approval uuid)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_store uuid; v_user uuid; v_role text;
  v_sale public.sales;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  perform set_config('app.store_id', v_store::text, true);

  select * into v_sale from public.sales
   where id = (p_payload->>'id')::uuid and store_id = v_store and type = 'sale' and not void;
  if not found then
    raise exception 'الفاتورة مش موجودة أو ملغاة' using errcode = 'P0001';
  end if;

  perform public.assert_manager_approval(v_store, p_approval, v_sale.id, v_sale.total);

  update public.sale_payments set method = p_payload->>'method' where sale_id = v_sale.id;
  if not found then
    insert into public.sale_payments (sale_id, method, amount)
    values (v_sale.id, p_payload->>'method', v_sale.total);
  end if;

  update public.sales set pay_method = coalesce(p_payload->>'bucket', pay_method)
   where id = v_sale.id;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'sales' and column_name = 'mid') then
    execute 'update public.sales set mid = $1 where id = $2' using p_payload->>'method', v_sale.id;
  end if;

  return jsonb_build_object('ok', true, 'invoice_no', v_sale.invoice_no);
end $$;
grant execute on function public.pos_sale_pay_update(uuid, jsonb, uuid) to anon, authenticated, service_role;
