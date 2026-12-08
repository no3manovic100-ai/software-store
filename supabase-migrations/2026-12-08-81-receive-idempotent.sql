-- 2026-12-08-81: a direct receipt cannot be posted twice (operation id on the receipt)
alter table public.goods_receipts add column if not exists op_id text;
create unique index if not exists goods_receipts_op_uniq on public.goods_receipts(store_id, op_id) where op_id is not null;

create or replace function public.pos_receive_v2(p_token uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_s uuid; v_u uuid; v_uname text; v_sup uuid; v_total bigint; v_mode text; v_op text;
  v_r jsonb; v_rid uuid; v_inv uuid; v_bal bigint;
  v_prev uuid; v_prev_no int; v_prev_total bigint;
begin
  select * into v_s, v_u from public.require_perm(p_token, 'receive_stock'::text);
  perform set_config('app.store_id', v_s::text, true);
  v_mode := coalesce(nullif(p_payload->>'pay_mode',''), 'credit');
  if v_mode not in ('credit','cash') then
    raise exception 'طريقة الدفع غلط' using errcode = '22023';
  end if;
  v_op := nullif(p_payload->>'op_id','');
  if v_op is not null then
    select id, receipt_no, total_cost into v_prev, v_prev_no, v_prev_total
      from public.goods_receipts where store_id = v_s and op_id = v_op limit 1;
    if found then
      return jsonb_build_object('ok', true, 'duplicate', true, 'receipt_id', v_prev,
                                'receipt_no', v_prev_no, 'total_cost', coalesce(v_prev_total,0),
                                'pay_mode', v_mode, 'supplier_balance', public.supplier_balance(v_s, nullif(p_payload->>'supplier_id','')::uuid));
    end if;
  end if;
  v_r := public.pos_receive(p_token, p_payload);
  v_total := coalesce((v_r->>'total_cost')::bigint, 0);
  v_rid := nullif(v_r->>'receipt_id','')::uuid;
  v_sup := nullif(p_payload->>'supplier_id','')::uuid;
  if v_op is not null and v_rid is not null then
    begin
      update public.goods_receipts set op_id = v_op where id = v_rid;
    exception when unique_violation then
      raise exception 'الاستلام ده اتسجل قبل كده — مفيش استلام مكرر.' using errcode = 'P0001';
    end;
  end if;
  select store_id, received_by, received_by_name into v_s, v_u, v_uname from public.goods_receipts where id = v_rid;
  if v_total > 0 and v_s is not null then
    insert into public.supplier_invoices (store_id, supplier_id, receipt_id, invoice_no, issued_at, total, notes)
    values (v_s, v_sup, v_rid, 'R' || (v_r->>'receipt_no'), current_date, v_total, 'فاتورة استلام بضاعة')
    returning id into v_inv;
    insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
    values (v_s, v_u, v_uname, 'supplier_invoice', 'فاتورة مورد من استلام ' || v_total::text || ' قرش', 'sinv:' || v_inv::text);
    if v_mode = 'cash' then
      insert into public.supplier_payments (store_id, supplier_id, invoice_id, amount, method, paid_at, notes, created_by, created_by_name)
      values (v_s, v_sup, v_inv, v_total, 'cash', current_date, 'دفع نقدي مع الاستلام', v_u, v_uname);
      insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
      values (v_s, v_u, v_uname, 'supplier_payment', 'دفعة لمورد ' || v_total::text || ' قرش', 'spay:' || v_inv::text);
    end if;
  end if;
  v_bal := public.supplier_balance(v_s, v_sup);
  return v_r || jsonb_build_object('pay_mode', v_mode, 'supplier_balance', v_bal, 'duplicate', false);
end;
$fn$;
grant execute on function public.pos_receive_v2(uuid, jsonb) to anon, authenticated;
