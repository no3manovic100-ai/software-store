-- ===== طرق دفع الموردين: قائمة مستقلة قابلة للتعديل من الإعدادات =====
-- منفصلة عن payment_methods (طرق دفع الكاشير) عن قصد:
--   * طرق الكاشير بتأثر على الدرج وتقارير الوردية (is_cash / is_credit)
--   * دفعة المورد مش بتخرج من الدرج بالمعنى ده، وليها طرق تانية (تحويل، شيك)
-- فلو خلطنا الاتنين في جدول واحد، أي طريقة تتحط للكاشير هتظهر للموردين والعكس.

create table if not exists public.supplier_payment_methods (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  key text not null,
  name text not null,
  icon text,
  sort integer not null default 0,
  active boolean not null default true,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  unique (store_id, key)
);

create index if not exists supplier_payment_methods_store_idx on public.supplier_payment_methods(store_id);

alter table public.supplier_payment_methods enable row level security;

drop policy if exists spm_select on public.supplier_payment_methods;
create policy spm_select on public.supplier_payment_methods for select
  using (store_id in (select id from public.stores where coalesce(branch_group_id, id) = coalesce(branch_group_id, id)));

grant select, insert, update, delete on public.supplier_payment_methods to anon, authenticated, service_role;

-- القيد القديم كان بيسمح بتلاتة بس (cash/bank/check)؛ بنشيله عشان الطرق الجديدة تشتغل.
-- الدفعات القديمة بتفضل زي ما هي، ومفاتيحها زي ما هي.
alter table public.supplier_payments drop constraint if exists supplier_payments_method_check;

-- القائمة: المحفوظة، ولو مفيش بترجع التلاتة الافتراضية
CREATE OR REPLACE FUNCTION public.pos_supplier_pay_methods_list(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_store uuid; v_user uuid; v_role text; v_out jsonb;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token::uuid);
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', m.key, 'name', m.name, 'icon', m.icon,
           'sort', m.sort, 'active', m.active) order by m.sort, m.name), '[]'::jsonb)
    into v_out
    from public.supplier_payment_methods m
   where m.store_id = v_store;
  if v_out = '[]'::jsonb then
    v_out := jsonb_build_array(
      jsonb_build_object('key','cash','name','نقدي','icon','💵','sort',0,'active',true),
      jsonb_build_object('key','bank','name','تحويل بنكي','icon','🏦','sort',1,'active',true),
      jsonb_build_object('key','check','name','شيك','icon','🧾','sort',2,'active',true));
  end if;
  return jsonb_build_object('methods', v_out);
end $function$;

-- الحفظ (المدير بس). p_payload = { methods: [ {key,name,icon,sort,active}, ... ] }
CREATE OR REPLACE FUNCTION public.pos_supplier_pay_methods_save(p_token text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_store uuid; v_user uuid; v_role text; v_item jsonb; v_i int := 0; v_keys text[] := '{}';
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token::uuid);
  if v_role <> 'manager' then raise exception 'تعديل طرق دفع الموردين للمدير بس' using errcode = '42501'; end if;
  perform set_config('app.store_id', v_store::text, true);

  for v_item in select * from jsonb_array_elements(coalesce(p_payload->'methods','[]'::jsonb)) loop
    if coalesce(trim(v_item->>'key'),'') = '' then continue; end if;
    v_keys := array_append(v_keys, v_item->>'key');
    insert into public.supplier_payment_methods(store_id, key, name, icon, sort, active, updated_at)
    values (v_store, v_item->>'key', coalesce(nullif(trim(v_item->>'name'),''), v_item->>'key'),
            v_item->>'icon', v_i, coalesce((v_item->>'active')::boolean,true), now())
    on conflict (store_id, key) do update set
      name = excluded.name, icon = excluded.icon, sort = excluded.sort,
      active = excluded.active, updated_at = now();
    v_i := v_i + 1;
  end loop;

  -- الطرق اللي اتشالت من القائمة بتتقفل (مش بتتمسح) عشان الدفعات القديمة تفضل مفهومة
  update public.supplier_payment_methods set active = false, updated_at = now()
   where store_id = v_store and not (key = any(v_keys));

  return public.pos_supplier_pay_methods_list(p_token);
end $function$;
