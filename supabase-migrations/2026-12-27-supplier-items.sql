-- أصناف كشف حساب المورد
create or replace function public.pos_supplier_items(p_token uuid,p_supplier uuid)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_store uuid; v_user uuid;
begin
  select store_id,user_id into v_store,v_user from public.require_perm(p_token,'purchase_manage');
  return coalesce((select jsonb_agg(x order by x.date desc,x.invoice_no desc) from (
    select i.invoice_no,i.supplier_ref,i.date,it.name,it.milli,it.free_milli,it.returned_milli,it.unit_cost,it.landed_cost,it.line_total
    from public.purchase_invoice_items it
    join public.purchase_invoices i on i.id=it.invoice_id
    where it.store_id=v_store and i.supplier_id=p_supplier and i.status='active') x),'[]'::jsonb);
end $$;
grant execute on function public.pos_supplier_items(uuid,uuid) to anon,authenticated,service_role;
