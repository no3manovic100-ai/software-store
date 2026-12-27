-- الموردين: اسم المندوب + رقم آخر + ما علينا (عدد الفواتير)
alter table public.suppliers add column if not exists rep_name text;
alter table public.suppliers add column if not exists phone2 text;

create or replace function public.pos_suppliers_list2(p_token uuid)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_store uuid; v_user uuid;
begin
  select store_id,user_id into v_store,v_user from public.require_perm(p_token,'purchase_manage');
  return coalesce((select jsonb_agg(x order by x.name) from (
    select s.id,s.name,s.rep_name,s.phone,s.phone2,s.notes,s.opening_balance,s.active,
      s.opening_balance
      + coalesce((select sum(total) from public.supplier_invoices i where i.supplier_id=s.id and i.store_id=v_store),0)
      - coalesce((select sum(amount) from public.supplier_payments p where p.supplier_id=s.id and p.store_id=v_store),0) as balance
    from public.suppliers s where s.store_id=v_store and s.active is not false) x),'[]'::jsonb);
end $$;
grant execute on function public.pos_suppliers_list2(uuid) to anon,authenticated,service_role;

create or replace function public.pos_supplier_save2(p_token uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_store uuid; v_user uuid; v_id uuid;
begin
  select store_id,user_id into v_store,v_user from public.require_perm(p_token,'purchase_manage');
  if coalesce(trim(p_payload->>'name'),'')='' then raise exception 'اسم المورد مطلوب'; end if;
  if p_payload->>'id' is not null and p_payload->>'id'<>'' then
    update public.suppliers set name=p_payload->>'name',rep_name=p_payload->>'rep_name',phone=p_payload->>'phone',
      phone2=p_payload->>'phone2',notes=p_payload->>'notes',updated_at=now()
      where id=(p_payload->>'id')::uuid and store_id=v_store returning id into v_id;
    if v_id is null then raise exception 'المورد مش موجود'; end if;
  else
    insert into public.suppliers(store_id,name,rep_name,phone,phone2,notes,opening_balance,active)
      values(v_store,p_payload->>'name',p_payload->>'rep_name',p_payload->>'phone',p_payload->>'phone2',p_payload->>'notes',0,true)
      returning id into v_id;
  end if;
  return jsonb_build_object('ok',true,'id',v_id);
end $$;
grant execute on function public.pos_supplier_save2(uuid,jsonb) to anon,authenticated,service_role;

create or replace function public.pos_suppliers_due(p_token uuid)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_store uuid; v_user uuid; v_count bigint;
begin
  select store_id,user_id into v_store,v_user from public.require_perm(p_token,'purchase_manage');
  select count(*) into v_count from public.purchase_invoices
    where store_id=v_store and status='active' and total>paid;
  return jsonb_build_object('invoice_count',coalesce(v_count,0));
end $$;
grant execute on function public.pos_suppliers_due(uuid) to anon,authenticated,service_role;
