-- بيانات تجربة في كل أجزاء السيستم لمحل supermarket (مرة واحدة، بعلامات تجريبية)
do $do$
declare v_store uuid; v_shift uuid; v_sale uuid; v_prod record; v_cust uuid; v_sup uuid; i int;
begin
  select id into v_store from public.stores where code='supermarket';
  if v_store is null then return; end if;
  if exists (select 1 from public.sales where store_id=v_store and cashier_name='تجربة') then
    raise notice 'trial data already exists'; return;
  end if;

  -- أقسام من أصناف المحل + أقسام إضافية
  insert into public.categories(store_id,name)
  select v_store, x from (values ('مواد غذائية'),('ألبان وجبن'),('مشروبات'),('منظفات'),('حلويات')) t(x)
  where not exists (select 1 from public.categories c where c.store_id=v_store and c.name=t.x);
  update public.products set category='مواد غذائية' where store_id=v_store and (category is null or category='' or category='باقي');

  -- ماكينات
  insert into public.store_registers(store_id,number,name)
  select v_store, x.n, x.name from (values (1,'الماكينة الرئيسية'),(2,'ماكينة 2')) x(n,name)
  where not exists (select 1 from public.store_registers r where r.store_id=v_store and r.number=x.n);

  -- طرق دفع الكاشير والموردين
  insert into public.payment_methods(store_id,key,name,icon,is_cash,is_credit,sort)
  select v_store,x.k,x.n,x.i,x.c,x.cr,x.s from (values
    ('cash','نقدي','💵',true,false,0),('visa','فيزا','💳',false,false,1),
    ('wallet','محفظة','📱',false,false,2),('credit','آجل','🧾',false,true,3)) x(k,n,i,c,cr,s)
  on conflict (store_id,key) do nothing;
  insert into public.supplier_payment_methods(store_id,key,name,icon,sort)
  select v_store,x.k,x.n,x.i,x.s from (values
    ('cash','نقدي','💵',0),('bank','تحويل بنكي','🏦',1),('check','شيك','🧾',2)) x(k,n,i,s)
  on conflict (store_id,key) do nothing;

  -- وردية مقفولة امبارح
  insert into public.shifts(store_id,register_id,cashier_name,opened_at,opening_float,closed_at,counted_cash,expected_cash,over_short,invoice_count,net_total,sales_total,cash_total,status)
  values (v_store,'1','تجربة', now()-interval '1 day', 50000, now()-interval '20 hours', 125000,125000,0,8,75000,75000,75000,'closed')
  returning id into v_shift;

  select id into v_cust from public.customers where store_id=v_store order by created_at limit 1;

  -- 8 فواتير بيع تجريبية بأصناف حقيقية من المحل
  for i in 1..8 loop
    select * into v_prod from public.products where store_id=v_store and active order by name offset (i-1) limit 1;
    if v_prod.id is null then exit; end if;
    insert into public.sales(store_id,register_id,invoice_no,type,shift_id,cashier_name,pay_method,subtotal,discount,vat,total,paid,change,customer_id,created_at)
    values (v_store,'1', 9000+i,'sale',v_shift,'تجربة','cash', v_prod.sell_price*2,0,
            round(v_prod.sell_price*2*1400/11400), v_prod.sell_price*2, v_prod.sell_price*2,0,
            case when i=1 then v_cust else null end, now()-interval '1 day' + (i||' hours')::interval)
    returning id into v_sale;
    insert into public.sale_items(sale_id,store_id,product_id,name,unit,milli,unit_price,line_total)
    values (v_sale,v_store,v_prod.id,v_prod.name,coalesce(v_prod.unit,'piece'),2000,v_prod.sell_price,v_prod.sell_price*2);
  end loop;

  -- حركات كاش ومصروفات
  insert into public.cash_moves(store_id,shift_id,kind,category,amount,note,user_name)
  values (v_store,v_shift,'expense','كهرباء',15000,'فاتورة كهرباء تجريبية','تجربة'),
         (v_store,v_shift,'expense','نقل',8000,'أجرة نقل بضاعة تجريبية','تجربة'),
         (v_store,v_shift,'deposit','إيداع',50000,'إيداع تجريبي في الدرج','تجربة');

  -- أمر شراء تجريبي
  select id into v_sup from public.suppliers where store_id=v_store order by created_at limit 1;
  if v_sup is not null then
    insert into public.purchase_orders(store_id,supplier_id,po_no,status,expected_total,notes,created_by_name)
    values (v_store,v_sup,9001,'draft',250000,'أمر شراء تجريبي','تجربة');
  end if;

  -- طيارين توصيل
  insert into public.delivery_drivers(store_id,name,phone,active)
  select v_store,x.n,x.p,true from (values ('كابتن محمود','01011112222'),('كابتن كريم','01033334444')) x(n,p)
  where not exists (select 1 from public.delivery_drivers d where d.store_id=v_store and d.phone=x.p);

  -- حركة مخزون تجريبية
  insert into public.stock_moves(store_id,product_id,kind,qty_milli,unit_cost,reason,note)
  select v_store,p.id,'adjust_in',10000,p.buy_price,'تجربة','حركة مخزون تجريبية'
  from public.products p where p.store_id=v_store order by p.name limit 1;
end $do$;

select (select count(*) from public.sales s join public.stores st on st.id=s.store_id where st.code='supermarket') as sales,
       (select count(*) from public.categories c join public.stores st on st.id=c.store_id where st.code='supermarket') as categories,
       (select count(*) from public.store_registers r join public.stores st on st.id=r.store_id where st.code='supermarket') as machines,
       (select count(*) from public.cash_moves m join public.stores st on st.id=m.store_id where st.code='supermarket') as cash_moves,
       (select count(*) from public.delivery_drivers d join public.stores st on st.id=d.store_id where st.code='supermarket') as drivers,
       (select count(*) from public.purchase_orders o join public.stores st on st.id=o.store_id where st.code='supermarket') as purchase_orders;
