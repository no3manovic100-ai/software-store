-- بيانات تجريبية لعرض الشاشات (محمد طلبها 2026-12-27)
do $$
declare v_store uuid; v_sup uuid; v_inv uuid; v_sinv uuid; v_cust uuid;
begin
  select id into v_store from public.stores where code='supermarket';
  if exists(select 1 from public.suppliers where store_id=v_store and name='مورد تجريبي') then return; end if;
  insert into public.suppliers(store_id,name,phone,rep_name,phone2,notes,active)
  values(v_store,'مورد تجريبي','01009998877','أستاذ كريم','01112223334','بيانات تجريبية للعرض',true) returning id into v_sup;
  insert into public.supplier_invoices(store_id,supplier_id,invoice_no,issued_at,total,notes)
  values(v_store,v_sup,'TEST-100',current_date,125000,'فاتورة تجريبية') returning id into v_sinv;
  insert into public.purchase_invoices(store_id,supplier_id,supplier_invoice_id,invoice_no,supplier_ref,date,items_total,expenses_total,total,paid,notes)
  values(v_store,v_sup,v_sinv,9001,'TEST-100',current_date,120000,5000,125000,50000,'فاتورة تجريبية') returning id into v_inv;
  insert into public.purchase_invoice_items(store_id,invoice_id,product_id,name,milli,free_milli,unit_cost,landed_cost,sell_price,line_total)
  select v_store,v_inv,id,name,20000,1000,buy_price,round(buy_price*1.04),sell_price,20000*buy_price/1000 from public.products where store_id=v_store and active order by name limit 3;
  insert into public.supplier_payments(store_id,supplier_id,invoice_id,amount,method,paid_at,notes,created_by_name)
  values(v_store,v_sup,v_sinv,50000,'cash',now(),'دفعة تجريبية','تجريبي');
  select id into v_cust from public.customers where store_id=v_store order by created_at limit 1;
  if v_cust is not null and not exists(select 1 from public.customer_ledger where store_id=v_store and customer_id=v_cust and note like '%تجريبي%') then
    insert into public.customer_ledger(store_id,customer_id,kind,amount,note,created_by_name)
    values(v_store,v_cust,'debt',45000,'فاتورة آجل تجريبية','تجريبي'),
          (v_store,v_cust,'payment',20000,'تحصيل تجريبي','تجريبي');
    update public.customers set balance=balance+25000 where id=v_cust;
  end if;
end $$;
