-- صفحة المشتريات: فواتير شراء + مرتجع مشتريات + آخر مورد لكل صنف
create table if not exists public.purchase_invoices(
  id uuid primary key default gen_random_uuid(), store_id uuid not null, invoice_no bigint not null,
  supplier_id uuid, supplier_name text, supplier_ref text, date date not null default current_date,
  total bigint not null default 0, paid bigint not null default 0, pay_method text, note text,
  expenses jsonb not null default '[]'::jsonb, status text not null default 'active',
  supplier_invoice_id uuid, created_by_name text, created_at timestamptz not null default now());
create table if not exists public.purchase_invoice_items(
  id uuid primary key default gen_random_uuid(), invoice_id uuid not null references public.purchase_invoices(id) on delete cascade,
  store_id uuid not null, product_id uuid, name text, unit text, factor int not null default 1,
  milli bigint not null default 0, free_milli bigint not null default 0, returned_milli bigint not null default 0,
  unit_cost bigint not null default 0, landed_cost bigint not null default 0, line_total bigint not null default 0);
create table if not exists public.purchase_returns(
  id uuid primary key default gen_random_uuid(), store_id uuid not null, return_no bigint not null,
  invoice_id uuid, supplier_name text, invoice_no bigint, reason text, total bigint not null default 0,
  date date not null default current_date, created_at timestamptz not null default now());
alter table public.purchase_invoices enable row level security;
alter table public.purchase_invoice_items enable row level security;
alter table public.purchase_returns enable row level security;

create or replace function public.pos_purchase_invoice_save(p_token uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_store uuid; v_user uuid; v_name text; v_sup record; v_inv uuid; v_no bigint;
  v_items bigint:=0; v_exp bigint:=0; v_total bigint; v_paid bigint; l jsonb; e jsonb; v_landed bigint; v_supinv uuid;
begin
  select store_id,user_id into v_store,v_user from public.require_perm(p_token,'purchase_manage');
  select name into v_name from public.users where id=v_user;
  select * into v_sup from public.suppliers where id=(p_payload->>'supplier_id')::uuid and store_id=v_store;
  if not found then raise exception 'المورد مش موجود'; end if;
  for l in select * from jsonb_array_elements(coalesce(p_payload->'lines','[]'::jsonb)) loop
    v_items := v_items + round((l->>'milli')::numeric*(l->>'unit_cost')::numeric/1000);
  end loop;
  for e in select * from jsonb_array_elements(coalesce(p_payload->'expenses','[]'::jsonb)) loop
    v_exp := v_exp + coalesce((e->>'amount')::bigint,0);
  end loop;
  v_total := v_items+v_exp; v_paid := least(coalesce((p_payload->>'paid')::bigint,0), v_total);
  select coalesce(max(invoice_no),0)+1 into v_no from public.purchase_invoices where store_id=v_store;
  insert into public.supplier_invoices(store_id,supplier_id,invoice_no,issued_at,total,notes)
    values(v_store,v_sup.id,coalesce(p_payload->>'supplier_ref',''),coalesce((p_payload->>'date')::date,current_date),v_total,p_payload->>'note')
    returning id into v_supinv;
  insert into public.purchase_invoices(store_id,invoice_no,supplier_id,supplier_name,supplier_ref,date,total,paid,pay_method,note,expenses,supplier_invoice_id,created_by_name)
    values(v_store,v_no,v_sup.id,v_sup.name,p_payload->>'supplier_ref',coalesce((p_payload->>'date')::date,current_date),v_total,v_paid,p_payload->>'pay_method',p_payload->>'note',coalesce(p_payload->'expenses','[]'::jsonb),v_supinv,v_name)
    returning id into v_inv;
  if v_paid>0 then
    insert into public.supplier_payments(store_id,supplier_id,invoice_id,amount,method,notes,created_by,created_by_name)
      values(v_store,v_sup.id,v_supinv,v_paid,coalesce(p_payload->>'pay_method','cash'),'دفعة فاتورة شراء '||v_no,v_user,v_name);
  end if;
  for l in select * from jsonb_array_elements(coalesce(p_payload->'lines','[]'::jsonb)) loop
    v_landed := case when v_items>0 then round((l->>'unit_cost')::numeric*(v_total::numeric/v_items)) else (l->>'unit_cost')::bigint end;
    insert into public.purchase_invoice_items(invoice_id,store_id,product_id,name,unit,factor,milli,free_milli,unit_cost,landed_cost,line_total)
      values(v_inv,v_store,(l->>'product_id')::uuid,l->>'name',l->>'unit',coalesce((l->>'factor')::int,1),(l->>'milli')::bigint,coalesce((l->>'free_milli')::bigint,0),(l->>'unit_cost')::bigint,v_landed,round((l->>'milli')::numeric*(l->>'unit_cost')::numeric/1000));
    update public.products set stock_milli=stock_milli+((l->>'milli')::bigint+coalesce((l->>'free_milli')::bigint,0))*coalesce((l->>'factor')::int,1),
      buy_price=case when coalesce((p_payload->>'update_prices')::boolean,true) then v_landed else buy_price end,
      sell_price=case when coalesce((p_payload->>'update_prices')::boolean,true) and coalesce((l->>'sell_price')::bigint,0)>0 then (l->>'sell_price')::bigint else sell_price end,
      updated_at=now()
      where id=(l->>'product_id')::uuid and store_id=v_store;
    insert into public.stock_moves(store_id,product_id,kind,qty_milli,unit_cost,reason,ref_type,ref_id,user_id,user_name)
      values(v_store,(l->>'product_id')::uuid,'purchase',((l->>'milli')::bigint+coalesce((l->>'free_milli')::bigint,0))*coalesce((l->>'factor')::int,1),v_landed,'فاتورة شراء '||v_no,'purchase_invoice',v_inv::text,v_user,v_name);
  end loop;
  return jsonb_build_object('ok',true,'id',v_inv,'invoice_no',v_no,'total',v_total);
end $$;
grant execute on function public.pos_purchase_invoice_save(uuid,jsonb) to anon,authenticated,service_role;

create or replace function public.pos_purchase_invoices_list(p_token uuid,p_from date,p_to date)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_store uuid; v_user uuid;
begin
  select store_id,user_id into v_store,v_user from public.require_perm(p_token,'purchase_manage');
  return coalesce((select jsonb_agg(x order by x.date desc,x.invoice_no desc) from (
    select i.id,i.invoice_no,i.date,i.supplier_id,i.supplier_name,i.supplier_ref,i.total,i.paid,i.status,
      (select coalesce(sum(milli+free_milli),0) from public.purchase_invoice_items it where it.invoice_id=i.id) as pieces
    from public.purchase_invoices i where i.store_id=v_store and i.status='active' and i.date between p_from and p_to) x),'[]'::jsonb);
end $$;
grant execute on function public.pos_purchase_invoices_list(uuid,date,date) to anon,authenticated,service_role;

create or replace function public.pos_purchase_invoice_detail(p_token uuid,p_id uuid)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_store uuid; v_user uuid; v_inv jsonb; v_items jsonb;
begin
  select store_id,user_id into v_store,v_user from public.require_perm(p_token,'purchase_manage');
  select to_jsonb(i) into v_inv from public.purchase_invoices i where i.id=p_id and i.store_id=v_store;
  if v_inv is null then return null; end if;
  select coalesce(jsonb_agg(to_jsonb(it) order by it.name),'[]'::jsonb) into v_items from public.purchase_invoice_items it where it.invoice_id=p_id;
  return jsonb_build_object('invoice',v_inv,'items',v_items);
end $$;
grant execute on function public.pos_purchase_invoice_detail(uuid,uuid) to anon,authenticated,service_role;

create or replace function public.pos_purchase_invoice_pay(p_token uuid,p_id uuid,p_amount bigint)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_store uuid; v_user uuid; v_name text; v_inv record;
begin
  select store_id,user_id into v_store,v_user from public.require_perm(p_token,'purchase_manage');
  select name into v_name from public.users where id=v_user;
  select * into v_inv from public.purchase_invoices where id=p_id and store_id=v_store and status='active';
  if not found then raise exception 'الفاتورة مش موجودة'; end if;
  if coalesce(p_amount,0)<=0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
  update public.purchase_invoices set paid=paid+p_amount where id=p_id;
  insert into public.supplier_payments(store_id,supplier_id,invoice_id,amount,method,notes,created_by,created_by_name)
    values(v_store,v_inv.supplier_id,v_inv.supplier_invoice_id,p_amount,'cash','تسديد فاتورة شراء '||v_inv.invoice_no,v_user,v_name);
  return jsonb_build_object('ok',true);
end $$;
grant execute on function public.pos_purchase_invoice_pay(uuid,uuid,bigint) to anon,authenticated,service_role;

create or replace function public.pos_purchase_return_save(p_token uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_store uuid; v_user uuid; v_name text; v_inv record; l jsonb; v_item record; v_total bigint:=0; v_no bigint; v_val bigint;
begin
  select store_id,user_id into v_store,v_user from public.require_perm(p_token,'purchase_manage');
  select name into v_name from public.users where id=v_user;
  select * into v_inv from public.purchase_invoices where id=(p_payload->>'invoice_id')::uuid and store_id=v_store and status='active';
  if not found then raise exception 'الفاتورة مش موجودة'; end if;
  for l in select * from jsonb_array_elements(coalesce(p_payload->'lines','[]'::jsonb)) loop
    select * into v_item from public.purchase_invoice_items where id=(l->>'item_id')::uuid and invoice_id=v_inv.id;
    if not found then continue; end if;
    if (l->>'milli')::bigint > v_item.milli+v_item.free_milli-v_item.returned_milli then raise exception 'كمية المرتجع أكبر من المتاح في %', v_item.name; end if;
    v_val := round((l->>'milli')::numeric*v_item.landed_cost/1000); v_total:=v_total+v_val;
    update public.purchase_invoice_items set returned_milli=returned_milli+(l->>'milli')::bigint where id=v_item.id;
    update public.products set stock_milli=stock_milli-(l->>'milli')::bigint*v_item.factor, updated_at=now() where id=v_item.product_id and store_id=v_store;
    insert into public.stock_moves(store_id,product_id,kind,qty_milli,unit_cost,reason,ref_type,ref_id,user_id,user_name)
      values(v_store,v_item.product_id,'purchase_return',-(l->>'milli')::bigint*v_item.factor,v_item.landed_cost,'مرتجع مشتريات فاتورة '||v_inv.invoice_no,'purchase_invoice',v_inv.id::text,v_user,v_name);
  end loop;
  select coalesce(max(return_no),0)+1 into v_no from public.purchase_returns where store_id=v_store;
  insert into public.purchase_returns(store_id,return_no,invoice_id,supplier_name,invoice_no,reason,total)
    values(v_store,v_no,v_inv.id,v_inv.supplier_name,v_inv.invoice_no,p_payload->>'reason',v_total);
  update public.purchase_invoices set total=greatest(total-v_total,0) where id=v_inv.id;
  update public.supplier_invoices set total=greatest(total-v_total,0) where id=v_inv.supplier_invoice_id;
  return jsonb_build_object('ok',true,'return_no',v_no,'total',v_total);
end $$;
grant execute on function public.pos_purchase_return_save(uuid,jsonb) to anon,authenticated,service_role;

create or replace function public.pos_purchase_returns_list(p_token uuid,p_from date,p_to date)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_store uuid; v_user uuid;
begin
  select store_id,user_id into v_store,v_user from public.require_perm(p_token,'purchase_manage');
  return coalesce((select jsonb_agg(to_jsonb(r) order by r.date desc,r.return_no desc) from public.purchase_returns r
    where r.store_id=v_store and r.date between p_from and p_to),'[]'::jsonb);
end $$;
grant execute on function public.pos_purchase_returns_list(uuid,date,date) to anon,authenticated,service_role;

create or replace function public.pos_purchase_invoice_cancel(p_token uuid,p_id uuid)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_store uuid; v_user uuid; v_name text; v_inv record; v_item record;
begin
  select store_id,user_id into v_store,v_user from public.require_perm(p_token,'purchase_manage');
  select name into v_name from public.users where id=v_user;
  select * into v_inv from public.purchase_invoices where id=p_id and store_id=v_store and status='active';
  if not found then raise exception 'الفاتورة مش موجودة أو ملغية'; end if;
  for v_item in select * from public.purchase_invoice_items where invoice_id=p_id loop
    update public.products set stock_milli=stock_milli-(v_item.milli+v_item.free_milli-v_item.returned_milli)*v_item.factor, updated_at=now()
      where id=v_item.product_id and store_id=v_store;
    insert into public.stock_moves(store_id,product_id,kind,qty_milli,unit_cost,reason,ref_type,ref_id,user_id,user_name)
      values(v_store,v_item.product_id,'purchase_cancel',-(v_item.milli+v_item.free_milli-v_item.returned_milli)*v_item.factor,v_item.landed_cost,'إلغاء فاتورة شراء '||v_inv.invoice_no,'purchase_invoice',v_inv.id::text,v_user,v_name);
  end loop;
  update public.purchase_invoices set status='cancelled' where id=p_id;
  delete from public.supplier_payments where invoice_id=v_inv.supplier_invoice_id;
  delete from public.supplier_invoices where id=v_inv.supplier_invoice_id;
  return jsonb_build_object('ok',true);
end $$;
grant execute on function public.pos_purchase_invoice_cancel(uuid,uuid) to anon,authenticated,service_role;

create or replace function public.pos_purchase_last_suppliers(p_token uuid)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_store uuid; v_user uuid;
begin
  select store_id,user_id into v_store,v_user from public.require_perm(p_token,'purchase_manage');
  return coalesce((select jsonb_agg(x) from (
    select distinct on (it.product_id) it.product_id, i.supplier_name
    from public.purchase_invoice_items it join public.purchase_invoices i on i.id=it.invoice_id
    where it.store_id=v_store and i.status='active' order by it.product_id, i.created_at desc) x),'[]'::jsonb);
end $$;
grant execute on function public.pos_purchase_last_suppliers(uuid) to anon,authenticated,service_role;
