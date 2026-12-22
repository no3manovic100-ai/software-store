-- إدارة الماكينات (2026-12-19) — idempotent، يتشغّل مرة واحدة على Supabase
-- الفكرة: الماكينات بتتعدّ في الإعدادات بس (بنبدأ بواحدة)، والجهاز الجديد
-- بيختار ماكينة موجودة ومفيش إنشاء تلقائي. إزالة ماكينة ليها فواتير = إيقاف
-- بس (soft-disable) عشان التقارير والإيصالات القديمة ما تتكسرش.
begin;

-- قائمة الماكينات مع الحالة: شغالة/متوقفة، مفتوحة دلوقتي، بتاعة الجهاز ده
create or replace function public.pos_machines_list(p_token uuid, p_device_id text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_store uuid; v_out jsonb;
begin
  select store_id into v_store from public.require_session(p_token);
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'number', r.number, 'name', r.name, 'active', r.active,
           'sales', (select count(*) from public.sales s where s.store_id = v_store and s.register_id = r.number::text),
           'open_live', exists (select 1 from public.register_claims c
                                 where c.store_id = v_store and c.register_id = r.number::text
                                   and c.last_seen > now() - interval '3 minutes'),
           'is_mine', exists (select 1 from public.store_devices d
                               where d.store_id = v_store and d.register_id = r.id
                                 and p_device_id is not null and d.device_id = p_device_id)
         ) order by r.number), '[]'::jsonb)
    into v_out from public.store_registers r where r.store_id = v_store;
  return jsonb_build_object('ok', true, 'machines', v_out);
end $$;

-- إضافة ماكينة جديدة باسمها (صلاحية الإعدادات)
create or replace function public.pos_machine_add(p_token uuid, p_name text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_store uuid; v_name text; v_num integer; v_reg public.store_registers;
begin
  select store_id into v_store from public.require_perm(p_token, 'settings');
  v_name := nullif(btrim(coalesce(p_name,'')), '');
  if v_name is null then raise exception 'اسم الماكينة مطلوب' using errcode='P0001'; end if;
  select coalesce(max(number),0) + 1 into v_num from public.store_registers where store_id = v_store;
  insert into public.store_registers(store_id, number, name, active)
  values (v_store, v_num, left(v_name,40), true) returning * into v_reg;
  return jsonb_build_object('ok', true, 'id', v_reg.id, 'number', v_reg.number, 'name', v_reg.name);
end $$;

-- إزالة ماكينة: لو ليها فواتير أو هي آخر ماكينة شغالة = إيقاف بس، غير كده حذف
create or replace function public.pos_machine_remove(p_token uuid, p_register_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_store uuid; v_reg public.store_registers; v_sales bigint; v_active_left integer;
begin
  select store_id into v_store from public.require_perm(p_token, 'settings');
  select * into v_reg from public.store_registers where id = p_register_id and store_id = v_store;
  if v_reg.id is null then raise exception 'الماكينة مش موجودة في المحل ده' using errcode='P0001'; end if;
  select count(*) into v_sales from public.sales where store_id = v_store and register_id = v_reg.number::text;
  select count(*) into v_active_left from public.store_registers
   where store_id = v_store and active and id <> v_reg.id;
  delete from public.store_devices where store_id = v_store and register_id = v_reg.id;
  delete from public.register_claims where store_id = v_store and register_id = v_reg.number::text;
  if v_sales > 0 or v_active_left = 0 then
    update public.store_registers set active = false where id = v_reg.id;
    return jsonb_build_object('ok', true, 'mode', 'disabled', 'sales', v_sales);
  end if;
  delete from public.store_registers where id = v_reg.id;
  return jsonb_build_object('ok', true, 'mode', 'deleted');
end $$;

-- تشغيل ماكينة متوقفة تاني
create or replace function public.pos_machine_activate(p_token uuid, p_register_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_store uuid;
begin
  select store_id into v_store from public.require_perm(p_token, 'settings');
  update public.store_registers set active = true where id = p_register_id and store_id = v_store;
  if not found then raise exception 'الماكينة مش موجودة في المحل ده' using errcode='P0001'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- اختيار الجهاز لماكينة مُعدّة بعينها (من شاشة الحظر أو أول تشغيل)
create or replace function public.pos_device_choose(p_token uuid, p_device_id text, p_number integer)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_store uuid; v_reg public.store_registers; v_claim public.register_claims;
begin
  select store_id into v_store from public.require_session(p_token);
  if p_device_id is null or length(btrim(p_device_id)) = 0 then
    raise exception 'الجهاز مش معرّف' using errcode='P0001';
  end if;
  select * into v_reg from public.store_registers
   where store_id = v_store and number = p_number and active;
  if v_reg.id is null then
    raise exception 'الماكينة رقم % مش موجودة أو متوقفة — اختار ماكينة شغالة من الإعدادات', p_number using errcode='P0001';
  end if;
  select * into v_claim from public.register_claims
   where store_id = v_store and register_id = p_number::text;
  if found and v_claim.last_seen > now() - interval '3 minutes' and v_claim.device_id <> p_device_id then
    raise exception 'الماكينة رقم % مفتوحة على جهاز تاني دلوقتي — اقفلها من الجهاز الأول أو استنى ٣ دقايق', p_number using errcode='P0001';
  end if;
  insert into public.store_devices(store_id, device_id, register_id) values (v_store, p_device_id, v_reg.id)
  on conflict (store_id, device_id) do update set register_id = excluded.register_id, last_seen = now();
  return jsonb_build_object('ok', true, 'id', v_reg.id, 'number', v_reg.number, 'name', v_reg.name);
end $$;

-- ماكينة الجهاز من غير إنشاء تلقائي:
-- جهاز معروف على ماكينة شغالة = نفس الماكينة. جهاز جديد = أول ماكينة شغالة
-- مش مربوطة بجهاز. مفيش ماكينة متاحة = error واضح. محل من غير أي ماكينة
-- خالص = بنعمل ماكينة 1 بس (البداية بماكينة واحدة).
create or replace function public.pos_device_register(p_token uuid, p_device_id text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_store uuid; v_user uuid; v_reg public.store_registers;
begin
  select store_id, user_id into v_store, v_user from public.require_session(p_token);
  if p_device_id is null or length(btrim(p_device_id)) = 0 then
    raise exception 'الجهاز مش معرّف' using errcode='P0001';
  end if;
  select r.* into v_reg from public.store_devices d join public.store_registers r on r.id = d.register_id
   where d.store_id = v_store and d.device_id = p_device_id and r.active;
  if v_reg.id is not null then
    update public.store_devices set last_seen = now() where store_id = v_store and device_id = p_device_id;
    return jsonb_build_object('ok',true,'id',v_reg.id,'number',v_reg.number,'name',v_reg.name);
  end if;
  if not exists (select 1 from public.store_registers where store_id = v_store) then
    insert into public.store_registers(store_id, number, name, active)
    values (v_store, 1, 'ماكينة 1', true) returning * into v_reg;
  else
    select r.* into v_reg from public.store_registers r
     where r.store_id = v_store and r.active
       and not exists (select 1 from public.store_devices d where d.store_id = v_store and d.register_id = r.id)
     order by r.number limit 1;
    if v_reg.id is null then
      return jsonb_build_object('ok', false, 'error', 'no_machine',
        'message', 'مفيش ماكينة متاحة للجهاز ده. الماكينات الموجودة كلها مربوطة بأجهزة تانية — ضيف ماكينة جديدة من الإعدادات، أو اختار ماكينة موجودة لو متأكد إنها مقفولة هناك.');
    end if;
  end if;
  insert into public.store_devices(store_id, device_id, register_id) values (v_store, p_device_id, v_reg.id)
  on conflict (store_id, device_id) do update set register_id = excluded.register_id, last_seen = now();
  return jsonb_build_object('ok',true,'id',v_reg.id,'number',v_reg.number,'name',v_reg.name);
end $$;

grant execute on function public.pos_machines_list(uuid, text) to anon, authenticated, service_role;
grant execute on function public.pos_machine_add(uuid, text) to anon, authenticated, service_role;
grant execute on function public.pos_machine_remove(uuid, uuid) to anon, authenticated, service_role;
grant execute on function public.pos_machine_activate(uuid, uuid) to anon, authenticated, service_role;
grant execute on function public.pos_device_choose(uuid, text, integer) to anon, authenticated, service_role;

commit;
