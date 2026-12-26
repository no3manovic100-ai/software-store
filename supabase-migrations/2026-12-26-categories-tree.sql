-- أقسام فرعية + لون لكل قسم
alter table public.categories add column if not exists parent_id uuid references public.categories(id) on delete set null;
alter table public.categories add column if not exists color text;
alter table public.categories add column if not exists sort_order int not null default 0;

create or replace function public.pos_categories_tree(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_store uuid; v_user uuid;
begin
  select store_id, user_id into v_store, v_user from public.require_perm(p_token, 'inventory_edit');
  return coalesce((
    select jsonb_agg(x order by x.sort_order, x.name) from (
      select c.id, c.name, c.parent_id, c.color, c.sort_order,
             (select count(*) from public.products p where p.store_id = v_store and p.category_id = c.id and p.active) as products
        from public.categories c
       where c.store_id = v_store
    ) x), '[]'::jsonb);
end $$;
grant execute on function public.pos_categories_tree(uuid) to anon, authenticated, service_role;

create or replace function public.pos_category_save2(p_token uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_store uuid; v_user uuid; v_role text; v_id uuid; v_parent uuid;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  if v_role <> 'manager' then raise exception 'تعديل الأقسام للمدير بس' using errcode = '42501'; end if;
  v_id := nullif(p_payload->>'id','')::uuid;
  v_parent := nullif(p_payload->>'parent_id','')::uuid;
  if v_parent is not null and not exists (
    select 1 from public.categories where id = v_parent and store_id = v_store) then
    raise exception 'القسم الرئيسي مش موجود';
  end if;
  if v_id is not null and v_parent = v_id then
    raise exception 'القسم ماينفعش يتبع نفسه';
  end if;
  if v_id is null then
    insert into public.categories (store_id, name, parent_id, color, sort_order)
    values (v_store, p_payload->>'name', v_parent, nullif(p_payload->>'color',''),
            coalesce((p_payload->>'sort_order')::int, 0))
    returning id into v_id;
  else
    update public.categories
       set name = p_payload->>'name', parent_id = v_parent,
           color = nullif(p_payload->>'color',''),
           sort_order = coalesce((p_payload->>'sort_order')::int, sort_order)
     where id = v_id and store_id = v_store;
    update public.products set category = p_payload->>'name'
     where store_id = v_store and category_id = v_id;
  end if;
  return jsonb_build_object('id', v_id);
end $$;
grant execute on function public.pos_category_save2(uuid, jsonb) to anon, authenticated, service_role;
