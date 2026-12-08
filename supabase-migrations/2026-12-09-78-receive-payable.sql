-- 2026-12-09-78: receiving stock creates the supplier payable (credit by default, or paid cash now)
create or replace function public.pos_receive_v2(p_token text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_s uuid; v_u uuid; v_uname text; v_sup uuid; v_total bigint; v_mode text;
  v_r jsonb; v_inv uuid; v_bal bigint;
begin
  select store_id, user_id into v_s, v_u from public.require_perm(p_token, 'receive_stock');
  perform set_config('app.store_id', v_s::text, true);
  v_mode := coalesce(nullif(p_payload->>'pay_mode',''), 'credit');
  if v_mode not in ('credit','cash') then
    raise exception 'طريقة الدفع غلط' using errcode = '22023';
  end if;
  v_r := public.pos_receive(p_token, p_payload);
  v_total := coalesce((v_r->>'total_cost')::bigint, 0);
  v_sup := nullif(p_payload->>'supplier_id','')::uuid;
  select name into v_uname from public.store_users where id = v_u;
  if v_total > 0 then
    insert into public.supplier_invoices (store_id, supplier_id, receipt_id, invoice_no, issued_at, total, notes)
    values (v_s, v_sup, nullif(v_r->>'receipt_id','')::uuid, 'R' || (v_r->>'receipt_no'), current_date, v_total, 'فاتورة استلام بضاعة')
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
grant execute on function public.pos_receive_v2(text, jsonb) to anon, authenticated;
