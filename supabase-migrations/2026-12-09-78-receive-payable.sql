-- 2026-12-09-78: receiving stock creates the supplier payable (credit by default, or paid cash now)
drop function if exists public.pos_receive_v2(text, jsonb);
create or replace function public.pos_receive_v2(p_token uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_s uuid; v_u uuid; v_uname text; v_sup uuid; v_total bigint; v_mode text;
  v_r jsonb; v_rid uuid; v_inv uuid; v_bal bigint;
begin
  v_mode := coalesce(nullif(p_payload->>'pay_mode',''), 'credit');
  if v_mode not in ('credit','cash') then
    raise exception 'طريقة الدفع غلط' using errcode = '22023';
  end if;
  v_r := public.pos_receive(p_token, p_payload);
  v_total := coalesce((v_r->>'total_cost')::bigint, 0);
  v_rid := nullif(v_r->>'receipt_id','')::uuid;
  v_sup := nullif(p_payload->>'supplier_id','')::uuid;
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
  return v_r || jsonb_build_object('pay_mode', v_mode, 'supplier_balance', v_bal);
end;
$fn$;
grant execute on function public.pos_receive_v2(uuid, jsonb) to anon, authenticated;
