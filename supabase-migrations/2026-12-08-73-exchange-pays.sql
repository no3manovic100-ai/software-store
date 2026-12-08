create or replace function public.pos_exchange_v2(p_token uuid, p_payload jsonb, p_approval uuid) returns jsonb
language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_res jsonb; v_orig uuid; v_ret uuid; v_sale uuid; v_chosen text; v_store uuid;
        v_ret_total bigint; v_sale_total bigint; v_credit bigint; v_left bigint; v_take bigint; v_cap bigint; v_p record;
begin
  v_res := public.pos_exchange_impl(p_token, p_payload, p_approval);
  v_orig := nullif(p_payload->>'ref_invoice_id','')::uuid;
  v_ret := nullif(p_payload->>'ret_id','')::uuid;
  v_sale := nullif(p_payload->>'sale_id','')::uuid;
  v_chosen := coalesce(p_payload->>'pay_method','cash');
  if v_chosen not in ('cash','card','visa','wallet','credit') then v_chosen := 'cash'; end if;
  select store_id, total, coalesce(credit_amount,0) into v_store, v_ret_total, v_credit from public.sales where id = v_ret;
  select total into v_sale_total from public.sales where id = v_sale;
  if v_store is null or v_orig is null or v_sale is null then return v_res; end if;
  v_cap := least(coalesce(v_ret_total,0), coalesce(v_sale_total,0));
  /* فاتورة المرتجع: الجزء اللي الجديد غطاه بنفس طريقة دفع الفاتورة الأصلية، وأي زيادة ترجع للعميل بالطريقة اللي اختارها */
  delete from public.sale_payments where sale_id = v_ret;
  v_left := v_cap;
  if v_credit > 0 and v_left > 0 then
    v_take := least(v_credit, v_left);
    insert into public.sale_payments(store_id, sale_id, method, amount) values (v_store, v_ret, 'credit', v_take);
    v_left := v_left - v_take;
  end if;
  if v_left > 0 then
    for v_p in select method, amount from public.sale_payments where sale_id = v_orig and method <> 'credit' and amount > 0 order by amount desc loop
      exit when v_left <= 0;
      v_take := least(v_p.amount, v_left);
      if v_take > 0 then insert into public.sale_payments(store_id, sale_id, method, amount) values (v_store, v_ret, v_p.method, v_take); v_left := v_left - v_take; end if;
    end loop;
    if v_left > 0 then insert into public.sale_payments(store_id, sale_id, method, amount) values (v_store, v_ret, 'cash', v_left); v_left := 0; end if;
  end if;
  if coalesce(v_ret_total,0) > v_cap then
    insert into public.sale_payments(store_id, sale_id, method, amount) values (v_store, v_ret, v_chosen, coalesce(v_ret_total,0) - v_cap);
  end if;
  /* فاتورة البيع الجديدة: نفس تقسيم الأصل لحد قيمتها، والباقي بالطريقة اللي اختارها الكاشير */
  delete from public.sale_payments where sale_id = v_sale;
  v_left := coalesce(v_sale_total,0);
  if v_credit > 0 and v_left > 0 then
    v_take := least(v_credit, v_left);
    insert into public.sale_payments(store_id, sale_id, method, amount) values (v_store, v_sale, 'credit', v_take);
    v_left := v_left - v_take;
  end if;
  if v_left > 0 then
    for v_p in select method, amount from public.sale_payments where sale_id = v_orig and method <> 'credit' and amount > 0 order by amount desc loop
      exit when v_left <= 0;
      v_take := least(v_p.amount, v_left);
      if v_take > 0 then insert into public.sale_payments(store_id, sale_id, method, amount) values (v_store, v_sale, v_p.method, v_take); v_left := v_left - v_take; end if;
    end loop;
    if v_left > 0 then insert into public.sale_payments(store_id, sale_id, method, amount) values (v_store, v_sale, v_chosen, v_left); v_left := 0; end if;
  end if;
  update public.sales set pay_method = (select case when count(*) > 1 then 'split' else min(method) end from public.sale_payments where sale_id = v_sale) where id = v_sale;
  v_res := coalesce(v_res, '{}'::jsonb) || jsonb_build_object(
    'payments_ret', coalesce((select jsonb_agg(jsonb_build_object('method', method, 'amount', amount) order by amount desc) from public.sale_payments where sale_id = v_ret), '[]'::jsonb),
    'payments_sale', coalesce((select jsonb_agg(jsonb_build_object('method', method, 'amount', amount) order by amount desc) from public.sale_payments where sale_id = v_sale), '[]'::jsonb));
  return v_res;
end $fn$;
select 'v4 pays' as st;
