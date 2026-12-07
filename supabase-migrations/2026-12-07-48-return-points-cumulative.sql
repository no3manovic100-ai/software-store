create or replace function public.pos_return(p_token uuid, p_payload jsonb, p_approval uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $fn$
declare r jsonb; v_store uuid; v_user uuid; v_orig uuid; v_ret uuid; v_cust uuid;
        v_credit bigint; v_pts_earn bigint; v_pts_use bigint; v_total_orig bigint;
        v_ret_total bigint; v_credit_prev bigint; v_credit_rev bigint;
        v_delta bigint; v_ret_no int; v_pts_prev bigint; v_cum_ret bigint; v_target bigint;
        v_name text; v_bal bigint;
begin
  perform public.require_perm(p_token, 'refund');
  r := public.pos_return_impl(p_token, p_payload, p_approval);
  if r is null or coalesce((r->>'ok')::boolean, false) is not true then return r; end if;

  select store_id, user_id into v_store, v_user from public.require_session(p_token);
  v_orig := nullif(p_payload->>'ref_invoice_id','')::uuid;
  select customer_id, coalesce(credit_amount,0), coalesce(points_earned,0), coalesce(points_used,0), total
    into v_cust, v_credit, v_pts_earn, v_pts_use, v_total_orig
    from public.sales where id = v_orig and store_id = v_store;
  if v_cust is null then return r; end if;   -- فاتورة أصلية بدون عميل: مفيش حاجة تترجع على الحساب

  v_ret := nullif(p_payload->>'id','')::uuid;
  v_ret_total := coalesce((r->>'total')::bigint, 0);
  v_ret_no := coalesce((r->>'invoice_no')::int, 0);

  -- الآجل: المرتجع بيتخصم من آجل الفاتورة الأصلية الأول، والباقي بيرجع للعميل كاش
  select coalesce(sum(case when l.amount < 0 then -l.amount else 0 end),0) into v_credit_prev
    from public.customer_ledger l
   where l.store_id = v_store and l.customer_id = v_cust and l.kind = 'return'
     and l.sale_id in (select s2.id from public.sales s2 where s2.type = 'return' and s2.ref_invoice_id = v_orig);
  v_credit_rev := least(greatest(v_credit - v_credit_prev, 0), v_ret_total);

  -- النقاط: بنحسب المستهدف التراكمي لكل المرتجعات على الفاتورة، ونطبّق الفرق بس
  -- (كده التقريب مايتراكمش ويبقى في نقاط زيادة بعد ما الفاتورة تترجع بالكامل)
  select coalesce(sum(case when l.points is not null then l.points else 0 end),0) into v_pts_prev
    from public.customer_ledger l
   where l.store_id = v_store and l.customer_id = v_cust and l.kind = 'return'
     and l.sale_id in (select s2.id from public.sales s2 where s2.type = 'return' and s2.ref_invoice_id = v_orig);
  select coalesce(sum(s2.total),0) into v_cum_ret
    from public.sales s2 where s2.type = 'return' and s2.ref_invoice_id = v_orig and not s2.void;
  if coalesce(v_total_orig,0) > 0 then
    v_target := floor(v_pts_use::numeric * v_cum_ret / v_total_orig)
              - floor(v_pts_earn::numeric * v_cum_ret / v_total_orig);
  else
    v_target := 0;
  end if;
  v_delta := v_target - v_pts_prev;

  update public.customers
     set balance = greatest(balance - v_credit_rev, 0),
         points  = greatest(points + v_delta, 0)
   where id = v_cust and store_id = v_store
   returning name, balance into v_name, v_bal;

  if v_credit_rev <> 0 or v_delta <> 0 then
    insert into public.customer_ledger(store_id, customer_id, sale_id, kind, amount, points, note, user_name)
    values (v_store, v_cust, v_ret, 'return', -v_credit_rev, v_delta,
            'مرتجع فاتورة رقم ' || v_ret_no || ' على الفاتورة الأصلية', p_payload->>'cashier_name');
    insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
    values (v_store, v_user, p_payload->>'cashier_name', 'customer_return',
            'مرتجع على حساب العميل ' || coalesce(v_name,'') || ' — آجل اتخصم ' || v_credit_rev
            || ' قرش · نقاط ' || v_delta, 'invoice:' || v_ret_no);
  end if;

  update public.sales set customer_id = v_cust where id = v_ret;
  return r || jsonb_build_object('customer_name', v_name, 'credit_reversed', v_credit_rev,
                                 'points_delta', v_delta, 'customer_balance', v_bal);
end $fn$;

drop function if exists public.pos_return(text, jsonb, uuid);
