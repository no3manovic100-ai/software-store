-- .54 — الاستبدال بيسوّي حساب العميل زي المرتجع، والفرق بيتدفع بالطريقة اللي الكاشير يختارها:
-- 1) الجزء الراجع بيتخصم من آجل الفاتورة الأصلية (بحد أقصى المتبقي) وبتترجع نقاطه تراكمياً.
-- 2) الجزء الجديد بيتضاف على آجل العميل لو الفاتورة الأصلية كانت آجل، وبياخد نقاطه.
-- 3) طريقة رد المبلغ على صف المرتجع = آجل مش كاش، والجهاز بيقرأ الرصيد والنقاط من السيرفر بعده.
-- 4) فرق الاستبدال مش بيتفرض على الآجل: بيتدفع نقدي/شبكة/فيزا/محفظة/آجل زي أي بيع، وحد الآجل بيتطبق لو اتختار آجل.
create or replace function public.pos_exchange(p_token uuid, p_payload jsonb, p_approval uuid default null)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $fn$
declare v_store uuid; v_user uuid; v_orig uuid; v_reg text; v_ret jsonb; v_sale jsonb;
        v_ret_id uuid; v_sale_id uuid; v_ret_total bigint; v_sale_total bigint; v_balance bigint;
        v_orig_no int; v_user_name text;
        v_cust uuid; v_credit bigint; v_pts_earn bigint; v_pts_use bigint; v_total_orig bigint;
        v_credit_prev bigint; v_credit_rev bigint; v_cum_ret bigint; v_prior_pts bigint; v_delta bigint;
        v_name text; v_bal bigint; v_pts bigint; v_limit bigint; v_cust_credit bigint;
        v_pays_new jsonb; v_remaining bigint; v_take bigint; v_chosen text; v_credit_new bigint; v_p record;
begin
  select * into v_store, v_user from public.require_perm(p_token, 'exchange');
  perform set_config('app.store_id', v_store::text, true);
  v_orig := (p_payload->>'ref_invoice_id')::uuid;
  v_ret_id := (p_payload->>'ret_id')::uuid;
  v_sale_id := (p_payload->>'sale_id')::uuid;
  v_reg := coalesce(p_payload->>'register_id','1');
  if v_orig is null or v_ret_id is null or v_sale_id is null then
    raise exception 'بيانات الاستبدال ناقصة' using errcode = '22023';
  end if;
  select invoice_no, customer_id, coalesce(credit_amount,0), coalesce(points_earned,0), coalesce(points_used,0), total
    into v_orig_no, v_cust, v_credit, v_pts_earn, v_pts_use, v_total_orig
    from public.sales where id = v_orig and store_id = v_store and type = 'sale' and not void;
  if v_orig_no is null then
    raise exception 'الفاتورة الأصلية مش موجودة أو ملغاة' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.sales where id = v_ret_id) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'return_no', (select invoice_no from public.sales where id = v_ret_id));
  end if;
  select name into v_user_name from public.store_users where id = v_user;

  -- 1) نستلم الصنف القديم (يرجّع المخزون ويسجل مرتجع)
  v_ret := public.pos_return_impl(p_token, jsonb_build_object(
     'id', v_ret_id, 'invoice_no', p_payload->>'ret_no', 'register_id', v_reg,
     'ref_invoice_id', v_orig, 'ref_no', v_orig_no, 'shift_id', p_payload->>'shift_id',
     'cashier_name', coalesce(p_payload->>'cashier_name', v_user_name),
     'pay_method', coalesce(p_payload->>'pay_method','cash'),
     'reason', coalesce(p_payload->>'reason', 'استبدال'), 'created_at', p_payload->>'created_at',
     'lines', coalesce(p_payload->'lines', '[]'::jsonb)), p_approval);
  v_ret_total := coalesce((v_ret->>'total')::bigint, 0);

  -- 1ب) حساب العميل للجزء الراجع: آجل + نقاط (نفس منطق pos_return)
  if v_cust is not null and coalesce(v_total_orig,0) > 0 then
    select coalesce(sum(case when l.amount < 0 then -l.amount else 0 end),0) into v_credit_prev
      from public.customer_ledger l
     where l.store_id = v_store and l.customer_id = v_cust and l.kind = 'return'
       and l.sale_id in (select s2.id from public.sales s2
                          where s2.type = 'return' and s2.ref_invoice_id = v_orig and s2.id <> v_ret_id);
    v_credit_rev := least(greatest(v_credit - v_credit_prev, 0), v_ret_total);

    select coalesce(sum(s2.total),0) into v_cum_ret
      from public.sales s2
     where s2.type = 'return' and s2.ref_invoice_id = v_orig and not s2.void and s2.id <> v_ret_id;
    select coalesce(sum(l.points),0) into v_prior_pts
      from public.customer_ledger l
     where l.store_id = v_store and l.customer_id = v_cust and l.kind = 'return'
       and l.sale_id in (select s2.id from public.sales s2
                          where s2.type = 'return' and s2.ref_invoice_id = v_orig and s2.id <> v_ret_id);
    v_cum_ret := v_cum_ret + v_ret_total;
    v_delta := (floor(v_pts_use::numeric * v_cum_ret / v_total_orig)
                - floor(v_pts_earn::numeric * v_cum_ret / v_total_orig)) - v_prior_pts;

    update public.customers
       set balance = greatest(balance - v_credit_rev, 0),
           points  = greatest(points + v_delta, 0)
     where id = v_cust and store_id = v_store
     returning name, balance, points into v_name, v_bal, v_pts;

    if v_credit_rev <> 0 or v_delta <> 0 then
      insert into public.customer_ledger(store_id, customer_id, sale_id, kind, amount, points, note, user_name)
      values (v_store, v_cust, v_ret_id, 'return', -v_credit_rev, v_delta,
              'مرتجع استبدال على الفاتورة الأصلية', coalesce(p_payload->>'cashier_name', v_user_name));
    end if;

    update public.sales
       set customer_id = v_cust, credit_amount = v_credit_rev,
           pay_method = case when v_credit_rev >= v_ret_total and v_ret_total > 0 then 'credit'
                             when v_credit_rev > 0 then 'split'
                             else pay_method end
     where id = v_ret_id;
    delete from public.sale_payments where sale_id = v_ret_id;
    if v_credit_rev > 0 then
      insert into public.sale_payments(store_id, sale_id, method, amount) values (v_store, v_ret_id, 'credit', v_credit_rev);
    end if;
    if v_ret_total - v_credit_rev > 0 then
      insert into public.sale_payments(store_id, sale_id, method, amount) values (v_store, v_ret_id, 'cash', v_ret_total - v_credit_rev);
    end if;
  end if;

  -- 2) نسلّم الصنف الجديد (بيخصم المخزون ويسجل فاتورة). بنبعت العميل عشان النقاط تتحسب عليه
  v_sale := public.pos_sale_impl(p_token, jsonb_build_object(
     'id', v_sale_id, 'invoice_no', p_payload->>'sale_no', 'register_id', v_reg,
     'shift_id', p_payload->>'shift_id', 'cashier_name', coalesce(p_payload->>'cashier_name', v_user_name),
     'pay_method', coalesce(p_payload->>'pay_method','cash'), 'discount', 0,
     'created_at', p_payload->>'created_at',
     'customer_id', v_cust,
     'lines', coalesce(p_payload->'new_lines', '[]'::jsonb)));
  v_sale_total := coalesce((v_sale->>'total')::bigint, 0);
  v_balance := v_sale_total - v_ret_total;   -- موجب: العميل يدفع. سالب: المحل يرد.

  -- 2ب) دفعات الفاتورة الجديدة: الجزء المكافئ للراجع بنفس طريقة تسويته،
  --     والفرق بالطريقة اللي الكاشير اختارها (نقدي / شبكة / فيزا / محفظة / آجل).
  if v_cust is not null and v_sale_total > 0 then
    v_chosen := coalesce(p_payload->>'pay_method','cash');
    if v_chosen not in ('cash','card','visa','wallet','credit') then v_chosen := 'cash'; end if;
    v_remaining := v_sale_total;
    v_pays_new := '[]'::jsonb;
    for v_p in select method, amount from public.sale_payments where sale_id = v_ret_id and amount > 0 order by (method = 'credit') desc
    loop
      exit when v_remaining <= 0;
      v_take := least(v_p.amount, v_remaining);
      if v_take > 0 then
        v_pays_new := v_pays_new || jsonb_build_object('method', v_p.method, 'amount', v_take);
        v_remaining := v_remaining - v_take;
      end if;
    end loop;
    if v_remaining > 0 then
      v_pays_new := v_pays_new || jsonb_build_object('method', v_chosen, 'amount', v_remaining);
      v_remaining := 0;
    end if;
    select coalesce(sum((x->>'amount')::bigint),0) into v_credit_new
      from jsonb_array_elements(v_pays_new) x where x->>'method' = 'credit';
    if v_credit_new > 0 then
      select balance, credit_limit into v_bal, v_limit from public.customers where id = v_cust and store_id = v_store;
      if coalesce(v_limit,0) > 0 and (coalesce(v_bal,0) + v_credit_new) > v_limit then
        raise exception 'الحد الائتماني للعميل اتعدّى — المستحق عليه % والمتاح %',
          round(coalesce(v_bal,0)::numeric/100,2)::text,
          round((v_limit - coalesce(v_bal,0))::numeric/100,2)::text using errcode = 'P0001';
      end if;
      update public.customers set balance = balance + v_credit_new where id = v_cust and store_id = v_store;
      insert into public.customer_ledger(store_id, customer_id, sale_id, kind, amount, note, user_name)
      values (v_store, v_cust, v_sale_id, 'sale', v_credit_new,
              'فاتورة استبدال رقم ' || coalesce(v_sale->>'invoice_no',''), coalesce(p_payload->>'cashier_name', v_user_name));
    end if;
    update public.sales
       set credit_amount = v_credit_new,
           pay_method = case when (select count(*) from jsonb_array_elements(v_pays_new) x where (x->>'amount')::bigint > 0) > 1 then 'split'
                             else coalesce((select x->>'method' from jsonb_array_elements(v_pays_new) x where (x->>'amount')::bigint > 0 limit 1), 'cash') end,
           paid = greatest(v_sale_total - v_credit_new, 0), change = 0
     where id = v_sale_id and store_id = v_store;
    delete from public.sale_payments where sale_id = v_sale_id;
    insert into public.sale_payments(store_id, sale_id, method, amount)
    select v_store, v_sale_id, x->>'method', (x->>'amount')::bigint
      from jsonb_array_elements(v_pays_new) x where (x->>'amount')::bigint > 0;
  end if;

  -- نربط فاتورة البيع بالفاتورة الأصلية ونوضح إنها استبدال
  update public.sales set ref_invoice_id = v_orig, ref_no = v_orig_no,
         reason = 'استبدال على فاتورة ' || v_orig_no
   where id = v_sale_id and store_id = v_store;
  update public.sales set reason = coalesce(nullif(reason,''), 'استبدال') where id = v_ret_id and store_id = v_store;
  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_store, v_user, coalesce(v_user_name,''), 'exchange',
          'استبدال على فاتورة ' || v_orig_no || ' — مرتجع ' || (v_ret_total::numeric/100)::text
          || ' / بيع ' || (v_sale_total::numeric/100)::text || ' — الفرق ' || (v_balance::numeric/100)::text,
          'exchange:' || (v_ret->>'invoice_no') || '/' || (v_sale->>'invoice_no'));
  return jsonb_build_object('ok', true,
    'return_no', (v_ret->>'invoice_no')::int, 'sale_no', (v_sale->>'invoice_no')::int,
    'return_total', v_ret_total, 'sale_total', v_sale_total, 'balance', v_balance,
    'due', greatest(v_balance, 0), 'refund', greatest(-v_balance, 0), 'ref_no', v_orig_no,
    'customer_name', v_name, 'credit_reversed', v_credit_rev, 'points_delta', v_delta);
end $fn$;
