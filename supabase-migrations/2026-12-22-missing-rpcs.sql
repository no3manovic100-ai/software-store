CREATE OR REPLACE FUNCTION public.pos_audit_list(p_token uuid, p_limit int DEFAULT 300)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
declare v_store uuid; v_user uuid;
begin
  select * into v_store, v_user from public.require_perm(p_token, 'view_audit');
  return coalesce((
    select jsonb_agg(row_to_json(a)::jsonb order by a.at desc)
    from (select id, store_id, at, user_id, user_name, action, details, ref
            from public.audit_log where store_id = v_store
           order by at desc limit least(greatest(coalesce(p_limit, 300), 1), 1000)) a
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.pos_customer_save(p_token uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
begin
  perform public.require_perm(p_token, 'customers');
  return public.pos_customer_save_impl(p_token, p_payload);
end;
$function$;

CREATE OR REPLACE FUNCTION public.pos_logout(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
begin
  delete from public.store_sessions where token = p_token and kind in ('session','approval');
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.pos_po_delete(p_token uuid, p_po uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_s uuid; v_u uuid; v_po public.purchase_orders; v_rev jsonb;
  v_warnings jsonb := '[]'::jsonb;
begin
  select * into v_s, v_u from public.require_perm(p_token, 'purchase_manage');
  perform set_config('app.store_id', v_s::text, true);
  select * into v_po from public.purchase_orders
   where id = p_po and store_id = v_s for update;
  if not found then
    raise exception 'أمر الشراء مش موجود' using errcode = '22023';
  end if;

  -- عكس أي استلام مربوط (المستلم أساساً، وأي استلام شاذ على مسودة/ملغي)
  v_rev := public.pos_po_reverse_received(v_s, v_u, p_po, false);

  select coalesce(jsonb_agg(p.name), '[]'::jsonb) into v_warnings
    from public.products p
   where p.store_id = v_s and p.stock_milli < 0
     and p.id::text in (select jsonb_array_elements_text(coalesce(v_rev->'touched', '[]'::jsonb)));

  delete from public.purchase_orders where id = p_po and store_id = v_s;

  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_s, v_u, (select name from public.store_users where id = v_u), 'po_delete',
          'حذف أمر شراء رقم ' || v_po.po_no::text || ' (' || v_po.status || ')'
          || case when coalesce((v_rev->>'had_receipt')::boolean, false)
                  then ' — اتعكس استلام ' || coalesce(v_rev->>'old_total', '0') || ' قرش'
                       || case when coalesce((v_rev->>'was_cash')::boolean, false)
                               then ' والدفع النقدي بتاعه' else ' وفاتورة المورد' end
                  else '' end
          || case when jsonb_array_length(v_warnings) > 0
                  then ' — تحذير: مخزون سالب بعد العكس: ' || v_warnings::text else '' end,
          'po:' || p_po::text);

  return jsonb_build_object('ok', true, 'id', p_po, 'po_no', v_po.po_no,
    'deleted', true, 'status_was', v_po.status,
    'reversed_total', coalesce((v_rev->>'old_total')::bigint, 0),
    'warnings', v_warnings,
    'supplier_balance', public.supplier_balance(v_s, v_po.supplier_id));
end;
$function$;

CREATE OR REPLACE FUNCTION public.pos_po_edit_received(p_token uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_s uuid; v_u uuid; v_uname text; v_po public.purchase_orders;
  v_sup uuid; v_rev jsonb; v_receipt uuid; v_no int; v_inv uuid;
  v_total bigint := 0; v_cash boolean; l jsonb;
  v_pid uuid; v_milli bigint; v_factor bigint; v_cost bigint; v_need bigint;
  v_stock bigint; v_buy bigint; v_pname text;
  v_consumed_milli bigint; v_batch_qty bigint;
  v_warnings jsonb := '[]'::jsonb; v_touched text[] := '{}';
begin
  select * into v_s, v_u from public.require_perm(p_token, 'purchase_manage');
  perform set_config('app.store_id', v_s::text, true);
  select name into v_uname from public.store_users where id = v_u;

  select * into v_po from public.purchase_orders
   where id = nullif(p_payload->>'id', '')::uuid and store_id = v_s for update;
  if not found then
    raise exception 'أمر الشراء مش موجود' using errcode = '22023';
  end if;
  if v_po.status <> 'received' then
    raise exception 'الأمر ده مش مستلم — المسودة بتتعدل من حفظ المسودة' using errcode = '22023';
  end if;
  v_sup := nullif(p_payload->>'supplier_id', '')::uuid;
  if v_sup is null or not exists (select 1 from public.suppliers where id = v_sup and store_id = v_s) then
    raise exception 'اختار مورد صحيح' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_payload->'lines', '[]'::jsonb)) = 0 then
    raise exception 'أمر الشراء لازم يكون فيه صنف واحد على الأقل' using errcode = '22023';
  end if;
  for l in select * from jsonb_array_elements(p_payload->'lines') loop
    if coalesce((l->>'milli')::bigint, 0) <= 0 then
      raise exception 'كمية غير صحيحة في %', coalesce(l->>'name', '') using errcode = '22023';
    end if;
    if coalesce((l->>'expected_cost')::bigint, (l->>'unit_cost')::bigint, 0) <= 0 then
      raise exception 'تكلفة غير صحيحة في %', coalesce(l->>'name', '') using errcode = '22023';
    end if;
    if nullif(l->>'product_id', '') is not null and not exists (
         select 1 from public.products
          where id = (l->>'product_id')::uuid and store_id = v_s) then
      raise exception 'الصنف مش موجود في المحل ده: %', coalesce(l->>'name', '') using errcode = '22023';
    end if;
  end loop;

  -- ١) عكس الاستلام القديم كله (مخزون/دفعات/حركات/فاتورة/دفع نقدي)
  v_rev := public.pos_po_reverse_received(v_s, v_u, v_po.id, true);
  v_receipt := nullif(v_rev->>'receipt_id', '')::uuid;
  v_no := (v_rev->>'receipt_no')::int;
  v_cash := case coalesce(nullif(p_payload->>'pay_mode', ''), '')
              when 'cash' then true
              when 'credit' then false
              else coalesce((v_rev->>'was_cash')::boolean, false) end;
  select coalesce(array_agg(t.x), '{}') into v_touched
    from jsonb_array_elements_text(coalesce(v_rev->'touched', '[]'::jsonb)) as t(x);

  -- استلام مفقود (بيانات قديمة): نعمل استلام جديد برقم جديد
  if v_receipt is null then
    v_no := public.next_doc_no(v_s, 'receipt');
    insert into public.goods_receipts (store_id, supplier_id, po_id, receipt_no,
                                        received_by, received_by_name, notes)
    values (v_s, v_sup, v_po.id, v_no, v_u, v_uname, 'تعديل أمر شراء مستلم')
    returning id into v_receipt;
  end if;

  -- ٢) تطبيق السطور الجديدة زي pos_receive بالظبط
  delete from public.purchase_order_lines where po_id = v_po.id;
  for l in select * from jsonb_array_elements(p_payload->'lines') loop
    v_pid := nullif(l->>'product_id', '')::uuid;
    v_milli := (l->>'milli')::bigint;
    v_factor := coalesce((l->>'factor')::bigint, 1);
    v_cost := coalesce((l->>'expected_cost')::bigint, (l->>'unit_cost')::bigint);
    v_need := v_milli * v_factor;
    v_total := v_total + round(v_cost::numeric * v_milli::numeric / 1000);

    insert into public.purchase_order_lines (po_id, store_id, product_id, name, unit,
                                             factor, milli, expected_cost, line_total)
    values (v_po.id, v_s, v_pid, coalesce(l->>'name', 'صنف'), coalesce(l->>'unit', 'piece'),
            v_factor::int, v_milli, v_cost, round(v_cost::numeric * v_milli::numeric / 1000));
    insert into public.goods_receipt_lines (receipt_id, store_id, product_id, name, unit,
                                            factor, milli, unit_cost, line_total)
    values (v_receipt, v_s, v_pid, coalesce(l->>'name', 'صنف'), coalesce(l->>'unit', 'piece'),
            v_factor::int, v_milli, v_cost, round(v_cost::numeric * v_milli::numeric / 1000));

    if v_pid is not null then
      if not (v_pid::text = any (v_touched)) then
        v_touched := v_touched || v_pid::text;
      end if;
      select stock_milli, coalesce(buy_price, 0), name into v_stock, v_buy, v_pname
        from public.products where id = v_pid and store_id = v_s for update;
      update public.products
         set stock_milli = stock_milli + v_need,
             buy_price = case when (v_stock + v_need) > 0
                              then round(((v_stock * v_buy) + (v_need * v_cost))::numeric
                                         / (v_stock + v_need))
                              else v_cost end,
             updated_at = now()
       where id = v_pid and store_id = v_s;

      -- الدفعة: الكمية الجديدة ناقص اللي كان اتباع من الدفعة القديمة
      v_consumed_milli := coalesce((v_rev->'consumed'->v_pid::text->>'milli')::bigint, 0);
      v_batch_qty := greatest(v_need - v_consumed_milli, 0);
      if v_consumed_milli > 0 then -- سطور مكررة لنفس الصنف: اللي اتباع يتحسب مرة واحدة
        v_rev := jsonb_set(v_rev, array['consumed', v_pid::text, 'milli'],
                           to_jsonb(greatest(v_consumed_milli - v_need, 0)));
      end if;
      if v_batch_qty > 0 then
        insert into public.product_batches (store_id, product_id, batch_no, expiry,
                                            qty_milli, unit_cost, supplier_id, receipt_id)
        values (v_s, v_pid,
                coalesce(nullif(l->>'batch_no', ''),
                         nullif(v_rev->'consumed'->v_pid::text->>'batch_no', '')),
                coalesce(nullif(l->>'expiry', '')::date,
                         nullif(v_rev->'consumed'->v_pid::text->>'expiry', '')::date),
                v_batch_qty, v_cost, v_sup, v_receipt);
      end if;

      insert into public.stock_moves (store_id, product_id, kind, qty_milli, unit_cost,
                                      reason, note, ref_type, ref_id, user_id, user_name)
      values (v_s, v_pid, 'adjust_in', v_need, v_cost,
              'تعديل استلام أمر شراء', 'إعادة تطبيق بعد عكس الاستلام القديم',
              'receipt', v_no::text, v_u, v_uname);
    end if;
  end loop;

  -- ٣) الأمر والاستلام وفاتورة المورد والدفع النقدي بالإجمالي الجديد
  update public.purchase_orders
     set supplier_id = v_sup, expected_total = v_total,
         notes = nullif(p_payload->>'notes', '')
   where id = v_po.id and store_id = v_s;
  update public.goods_receipts
     set supplier_id = v_sup, total_cost = v_total
   where id = v_receipt;

  if v_total > 0 then
    insert into public.supplier_invoices (store_id, supplier_id, receipt_id, invoice_no,
                                           issued_at, total, notes)
    values (v_s, v_sup, v_receipt, 'R' || v_no::text, current_date, v_total,
            'فاتورة استلام بضاعة')
    returning id into v_inv;
    if v_cash then
      insert into public.supplier_payments (store_id, supplier_id, invoice_id, amount,
                                            method, paid_at, notes, created_by, created_by_name)
      values (v_s, v_sup, v_inv, v_total, 'cash', current_date,
              'دفع نقدي مع الاستلام', v_u, v_uname);
    end if;
  end if;

  select coalesce(jsonb_agg(p.name), '[]'::jsonb) into v_warnings
    from public.products p
   where p.store_id = v_s and p.stock_milli < 0 and p.id::text = any (v_touched);

  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_s, v_u, v_uname, 'po_edit_received',
          'تعديل أمر شراء مستلم رقم ' || v_po.po_no::text || ': '
          || coalesce(v_rev->>'old_total', '0') || ' -> ' || v_total::text || ' قرش'
          || case when v_sup is distinct from v_po.supplier_id
                  then ' — المورد اتغير' else '' end
          || case when v_cash then ' — مدفوع نقدي' else ' — على الحساب' end
          || case when jsonb_array_length(v_warnings) > 0
                  then ' — تحذير: مخزون سالب بعد التعديل: ' || v_warnings::text else '' end,
          'po:' || v_po.id::text);

  return jsonb_build_object('ok', true, 'id', v_po.id, 'po_no', v_po.po_no,
    'status', 'received', 'receipt_no', v_no,
    'old_total', coalesce((v_rev->>'old_total')::bigint, 0), 'total_cost', v_total,
    'pay_mode', case when v_cash then 'cash' else 'credit' end,
    'warnings', v_warnings,
    'supplier_balance', public.supplier_balance(v_s, v_sup));
end;
$function$;

CREATE OR REPLACE FUNCTION public.pos_po_reject(p_token uuid, p_po uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_s uuid; v_u uuid; v_po public.purchase_orders;
begin
  select * into v_s, v_u from public.require_perm(p_token, 'purchase_manage');
  perform set_config('app.store_id', v_s::text, true);
  select * into v_po from public.purchase_orders
   where id = p_po and store_id = v_s for update;
  if not found then
    raise exception 'أمر الشراء مش موجود' using errcode = '22023';
  end if;
  if v_po.status <> 'draft' then
    raise exception 'الرفض للمسودة بس — الأمر ده %',
      case v_po.status when 'received' then 'مستلم خلاص' else 'مرفوض/ملغي أصلاً' end
      using errcode = '22023';
  end if;
  update public.purchase_orders set status = 'cancelled' where id = p_po;
  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v_s, v_u, (select name from public.store_users where id = v_u), 'po_reject',
          'رفض أمر شراء رقم ' || v_po.po_no::text || ' — ' || v_po.expected_total::text || ' قرش',
          'po:' || p_po::text);
  return jsonb_build_object('ok', true, 'id', p_po, 'po_no', v_po.po_no, 'status', 'cancelled');
end;
$function$;

CREATE OR REPLACE FUNCTION public.pos_report_day_methods(p_token text, p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_store uuid; v_user uuid; v_role text; v_grp uuid; v_out jsonb;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token::uuid);
  select coalesce(branch_group_id, id) into v_grp from public.stores where id = v_store;

  with pay as (
    select p.method as key,
           case when s.type = 'return' then -p.amount else p.amount end as amount,
           s.id as sale_id, s.type
      from public.sale_payments p join public.sales s on s.id = p.sale_id
     where s.store_id in (select id from public.stores where coalesce(branch_group_id, id) = v_grp)
       and s.created_at >= p_from and s.created_at < p_to
       and s.void is not true and s.deleted_at is null
  ), agg as (
    select key,
           coalesce(sum(amount) filter (where amount > 0), 0) as gross,
           coalesce(sum(-amount) filter (where amount < 0), 0) as returns,
           coalesce(sum(amount), 0) as net,
           count(distinct sale_id) as cnt
      from pay group by key
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', a.key,
           'name', coalesce(m.name, a.key),
           'is_cash', coalesce(m.is_cash, a.key = 'cash'),
           'is_credit', coalesce(m.is_credit, a.key = 'credit'),
           'gross', a.gross, 'returns', a.returns, 'net', a.net, 'count', a.cnt)
           order by coalesce(m.sort, 99), a.key), '[]'::jsonb)
    into v_out
    from agg a
    left join public.payment_methods m on m.store_id = v_store and m.key = a.key;

  return jsonb_build_object('methods', v_out);
end $function$;

CREATE OR REPLACE FUNCTION public.pos_user_delete(p_token uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_s uuid; v_u uuid; v_target public.store_users; v_name text;
begin
  select * into v_s, v_u from public.require_perm(p_token, 'manage_users');
  perform set_config('app.store_id', v_s::text, true);

  if not exists (select 1 from public.store_users
                  where id = v_u and store_id = v_s and active and role = 'manager') then
    raise exception 'حذف المستخدمين للمدير بس' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'اختار المستخدم اللي هيتحذف' using errcode = '22023';
  end if;
  if p_user_id = v_u then
    raise exception 'مش ممكن تحذف حسابك انت' using errcode = '22023';
  end if;

  select * into v_target from public.store_users
   where id = p_user_id and store_id = v_s
   for update;
  if not found then
    raise exception 'المستخدم مش موجود في المحل ده' using errcode = '22023';
  end if;
  v_name := v_target.name;

  if v_target.active and v_target.role = 'manager'
     and not exists (select 1 from public.store_users
                      where store_id = v_s and id <> p_user_id
                        and active and role = 'manager') then
    raise exception 'ده آخر مدير شغال في المحل — عيّن مدير تاني الأول' using errcode = '22023';
  end if;

  -- ١) نكمّل اسم الموظف في أي صف قديم الاسم فيه فاضي، وبعدين نصفّر الرابط
  update public.sales
     set cashier_name = case when coalesce(btrim(cashier_name), '') = '' then v_name else cashier_name end,
         cashier_id = null
   where store_id = v_s and cashier_id = p_user_id;

  update public.shifts
     set cashier_name = case when coalesce(btrim(cashier_name), '') = '' then v_name else cashier_name end,
         cashier_id = null
   where store_id = v_s and cashier_id = p_user_id;

  update public.stock_moves
     set user_name = coalesce(nullif(btrim(user_name), ''), v_name),
         user_id = null
   where store_id = v_s and user_id = p_user_id;

  update public.goods_receipts
     set received_by_name = coalesce(nullif(btrim(received_by_name), ''), v_name),
         received_by = null
   where store_id = v_s and received_by = p_user_id;

  update public.purchase_orders
     set created_by_name = coalesce(nullif(btrim(created_by_name), ''), v_name),
         created_by = null
   where store_id = v_s and created_by = p_user_id;

  update public.supplier_payments
     set created_by_name = coalesce(nullif(btrim(created_by_name), ''), v_name),
         created_by = null
   where store_id = v_s and created_by = p_user_id;

  -- ٢) جداول من غير مفتاح خارجي: الاسم محفوظ، نصفّر الرابط بس
  --    (audit_log append-only فمش بيتلعب فيه، واسمه محفوظ أصلاً)
  update public.approvals
     set user_name = coalesce(nullif(btrim(user_name), ''), v_name),
         user_id = null
   where store_id = v_s and user_id = p_user_id;

  update public.register_claims
     set user_id = null
   where store_id = v_s and user_id = p_user_id;

  -- ٣) إلغاء الجلسات وبعدين الحذف النهائي
  delete from public.store_sessions where store_id = v_s and user_id = p_user_id;
  delete from public.store_users where id = p_user_id and store_id = v_s;

  insert into public.audit_log (store_id, user_id, user_name, action, details, ref)
  values (v_s, v_u, (select name from public.store_users where id = v_u),
          'user_delete', v_name, p_user_id::text);

  return jsonb_build_object('ok', true, 'id', p_user_id, 'name', v_name, 'deleted', true);
end;
$function$;
