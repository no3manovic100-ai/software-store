-- 2026-12-07 — build .36 — طرق دفع: فيزا / محفظة / دفع مقسّم
-- تشغيل: Supabase SQL Editor (اتنفذ فعلًا على المشروع usvjempuolhcfqokssby)

-- ============================================================
-- 2026-12-07  build .36  طرق دفع: فيزا / محفظة / دفع مقسّم
-- ============================================================

alter table public.sales drop constraint if exists sales_pay_method_check;
alter table public.sales add constraint sales_pay_method_check
  check (pay_method in ('cash','card','visa','wallet','split'));

create table if not exists public.sale_payments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  sale_id uuid not null references public.sales(id) on delete cascade,
  method text not null check (method in ('cash','card','visa','wallet')),
  amount bigint not null check (amount >= 0),
  created_at timestamptz not null default now()
);
create index if not exists sale_payments_sale_idx on public.sale_payments(sale_id);
create index if not exists sale_payments_store_idx on public.sale_payments(store_id, created_at desc);
alter table public.sale_payments enable row level security;
grant all on public.sale_payments to authenticated;
drop policy if exists sale_payments_no_anon on public.sale_payments;
create policy sale_payments_no_anon on public.sale_payments for all to anon using (false) with check (false);
drop policy if exists sale_payments_store_isolation on public.sale_payments;
create policy sale_payments_store_isolation on public.sale_payments for all
  using (store_id = public.current_store_id()) with check (store_id = public.current_store_id());

alter table public.shifts add column if not exists wallet_total bigint not null default 0;
alter table public.shifts add column if not exists visa_total bigint not null default 0;

select 'step1 ok' as result;

-- ===== pos_sale_impl مع تفصيل الدفع =====
create or replace function public.pos_sale_impl(p_token uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions'
as $fn$
declare
  v_store uuid; v_user uuid; v_role text; v_reg text; v_sale_id uuid; v_no int; v_item jsonb;
  v_need bigint; v_sub bigint := 0; v_disc bigint; v_net bigint; v_vat bigint; v_total bigint;
  v_bp int; v_mode text; v_client_no int; v_promos jsonb; v_pdisc bigint := 0; v_low text; v_appr uuid;
  v_pays jsonb; v_pay_sum bigint; v_pay_method text; v_pay_kinds int; v_cash_applied bigint;
  v_tendered bigint; v_change bigint; v_break text;
begin
  select store_id, user_id, role into v_store, v_user, v_role from public.require_session(p_token);
  perform set_config('app.store_id', v_store::text, true);
  select vat_bp, vat_mode into v_bp, v_mode from public.stores where id = v_store;

  v_reg := coalesce(p_payload->>'register_id', '1');
  v_sale_id := coalesce((p_payload->>'id')::uuid, gen_random_uuid());
  v_client_no := coalesce((p_payload->>'invoice_no')::int, 1001);

  if exists (select 1 from public.sales where id = v_sale_id) then
    return (select jsonb_build_object('ok', true, 'duplicate', true, 'invoice_no', s.invoice_no, 'total', s.total, 'vat', s.vat) from public.sales s where s.id = v_sale_id);
  end if;

  for v_item in select * from jsonb_array_elements(p_payload->'lines') loop
    v_sub := v_sub + round((v_item->>'unit_price')::numeric * (v_item->>'milli')::numeric / 1000);
  end loop;

  v_appr := nullif(p_payload->>'approval','')::uuid;
  select string_agg(coalesce(l->>'name',''), '، ') into v_low
    from jsonb_array_elements(p_payload->'lines') l
    join public.products p on p.id = (l->>'product_id')::uuid and p.store_id = v_store
   where (l->>'unit_price')::bigint < p.sell_price;
  if v_low is not null then
    perform public.assert_manager_approval(v_store, v_appr, v_sale_id, v_sub);
    insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
    values (v_store, v_user, coalesce(p_payload->>'cashier_name',''), 'price_override',
            'تعديل سعر يدوي في: ' || v_low || ' — فاتورة ' || v_client_no, 'invoice:' || v_client_no);
  end if;

  v_promos := public.promo_apply(v_store, p_payload->'lines', coalesce((p_payload->>'created_at')::timestamptz, now()));
  select coalesce(sum(coalesce((x->>'disc')::bigint,0)),0) into v_pdisc from jsonb_array_elements(v_promos) x;
  v_disc := least(greatest(coalesce((p_payload->>'discount')::bigint, 0) + v_pdisc, 0), v_sub);
  v_net := v_sub - v_disc;
  if v_mode = 'added' then
    v_vat := round(v_net * v_bp / 10000);
    v_total := v_net + v_vat;
  else
    v_total := v_net;
    v_vat := round(v_total * v_bp::numeric / (10000 + v_bp));
  end if;

  -- ===== تفصيل الدفع: نقدي / شبكة / فيزا / محفظة، ومجموعهم لازم يساوي إجمالي الفاتورة =====
  v_pays := coalesce(p_payload->'payments', '[]'::jsonb);
  if jsonb_typeof(v_pays) <> 'array' or jsonb_array_length(v_pays) = 0 then
    v_pays := jsonb_build_array(jsonb_build_object(
      'method', case when coalesce(p_payload->>'pay_method','cash') in ('cash','card','visa','wallet')
                     then coalesce(p_payload->>'pay_method','cash') else 'cash' end,
      'amount', v_total));
  end if;
  if exists (select 1 from jsonb_array_elements(v_pays) x
              where coalesce(x->>'method','') not in ('cash','card','visa','wallet')
                 or coalesce((x->>'amount')::bigint, -1) < 0) then
    raise exception 'طريقة دفع غير معروفة أو مبلغ سالب في الفاتورة' using errcode = 'P0001';
  end if;
  select coalesce(sum((x->>'amount')::bigint),0) into v_pay_sum from jsonb_array_elements(v_pays) x;
  if v_pay_sum <> v_total then
    raise exception 'مجموع طرق الدفع % مش مطابق لإجمالي الفاتورة %',
      round(v_pay_sum::numeric/100, 2)::text, round(v_total::numeric/100, 2)::text using errcode = 'P0001';
  end if;
  select count(*), coalesce(sum(case when x->>'method' = 'cash' then (x->>'amount')::bigint else 0 end),0)
    into v_pay_kinds, v_cash_applied
    from jsonb_array_elements(v_pays) x where (x->>'amount')::bigint > 0;
  if v_pay_kinds > 1 then
    v_pay_method := 'split';
  else
    select x->>'method' into v_pay_method from jsonb_array_elements(v_pays) x where (x->>'amount')::bigint > 0 limit 1;
    v_pay_method := coalesce(v_pay_method, 'cash');
  end if;
  if v_cash_applied > 0 then
    v_tendered := coalesce((p_payload->>'paid')::bigint, v_cash_applied);
    if v_tendered < v_cash_applied then
      raise exception 'المبلغ المستلم نقدًا أقل من الجزء النقدي في الفاتورة' using errcode = 'P0001';
    end if;
    v_change := v_tendered - v_cash_applied;
  else
    v_tendered := v_total;
    v_change := 0;
  end if;

  insert into public.invoice_sequences(store_id, register_id, next_no) values (v_store, v_reg, 1001)
  on conflict (store_id, register_id) do nothing;
  update public.invoice_sequences set next_no = greatest(next_no, v_client_no) + 1
   where store_id = v_store and register_id = v_reg
  returning next_no - 1 into v_no;

  for v_item in select * from jsonb_array_elements(p_payload->'lines') loop
    v_need := (v_item->>'milli')::bigint * coalesce((v_item->>'factor')::bigint, 1);
    update public.products set stock_milli = stock_milli - v_need, updated_at = now()
     where id = (v_item->>'product_id')::uuid and store_id = v_store and stock_milli >= v_need;
    if not found then
      raise exception 'المخزون مش كافي في الصنف %', coalesce(v_item->>'name', '') using errcode = 'P0001';
    end if;
  end loop;

  insert into public.sales (id, store_id, register_id, invoice_no, type, shift_id, cashier_id, cashier_name,
                            pay_method, subtotal, discount, vat, vat_bp, vat_mode, total, paid, change, created_at)
  values (v_sale_id, v_store, v_reg, v_no, 'sale', nullif(p_payload->>'shift_id','')::uuid, v_user,
          coalesce(p_payload->>'cashier_name',''), v_pay_method, v_sub, v_disc, v_vat, v_bp, v_mode,
          v_total, v_tendered, v_change, coalesce((p_payload->>'created_at')::timestamptz, now()));

  insert into public.sale_payments(store_id, sale_id, method, amount)
  select v_store, v_sale_id, x->>'method', (x->>'amount')::bigint
    from jsonb_array_elements(v_pays) x where (x->>'amount')::bigint > 0;

  insert into public.sale_items (sale_id, store_id, product_id, name, unit, factor, milli, unit_price, line_total, discount, promo)
  select v_sale_id, v_store, (l->>'product_id')::uuid, l->>'name', coalesce(l->>'unit','piece'),
         coalesce((l->>'factor')::int,1), (l->>'milli')::bigint, (l->>'unit_price')::bigint,
         round((l->>'unit_price')::numeric * (l->>'milli')::numeric / 1000) - coalesce((pa->>'disc')::bigint, 0),
         coalesce((pa->>'disc')::bigint, 0), pa->>'promo'
    from jsonb_array_elements(p_payload->'lines') with ordinality as t(l, idx)
    left join jsonb_array_elements(v_promos) with ordinality as p2(pa, pidx) on pidx = idx;

  if v_disc > 0 then
    insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
    values (v_store, v_user, p_payload->>'cashier_name', 'discount',
            'خصم ' || (v_disc::numeric/100)::text || ' على فاتورة رقم ' || v_no, 'invoice:' || v_no);
  end if;
  if v_pdisc > 0 then
    insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
    values (v_store, v_user, p_payload->>'cashier_name', 'promo',
            'عروض مطبقة بقيمة ' || (v_pdisc::numeric/100)::text || ' على فاتورة رقم ' || v_no, 'invoice:' || v_no);
  end if;

  if v_pay_method = 'split' then
    select string_agg((x->>'method') || ': ' || round(((x->>'amount')::numeric/100),2)::text, ' · ') into v_break
      from jsonb_array_elements(v_pays) x where (x->>'amount')::bigint > 0;
    insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
    values (v_store, v_user, p_payload->>'cashier_name', 'payment_split',
            'دفع مقسّم على فاتورة رقم ' || v_no || ' — ' || coalesce(v_break,''), 'invoice:' || v_no);
  end if;

  return jsonb_build_object('ok', true, 'invoice_no', v_no, 'total', v_total, 'vat', v_vat,
    'subtotal', v_sub, 'discount', v_disc, 'promo_discount', v_pdisc, 'promos', v_promos,
    'pay_method', v_pay_method, 'paid', v_tendered, 'change', v_change);
end;
$fn$;

select 'pos_sale_impl ok' as result;

-- ===== ترقيع pos_return_impl و pos_shift_close_impl =====
do $do$
declare v_src text; v_new text;
begin
  select prosrc into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname='public' and p.proname='pos_return_impl' order by p.oid desc limit 1;
  v_new := regexp_replace(v_src, 'insert\s+into\s+public\.sale_items',
    $b$insert into public.sale_payments(store_id, sale_id, method, amount) values (v_store, v_ret_id, case when coalesce(p_payload->>'pay_method','cash') in ('cash','card','visa','wallet') then coalesce(p_payload->>'pay_method','cash') else 'cash' end, v_total); insert into public.sale_items$b$);
  if v_new = v_src then raise exception 'pos_return_impl anchor missing'; end if;
  execute $q$create or replace function public.pos_return_impl(p_token uuid, p_payload jsonb, p_approval uuid) returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $q$ || quote_literal(v_new);
end $do$;

do $do$
declare v_src text; v_new text;
begin
  select prosrc into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname='public' and p.proname='pos_shift_close_impl' order by p.oid desc limit 1;
  v_new := regexp_replace(v_src, 'card_total\s*=\s*coalesce\(\(p_payload->>''card_total''\)::bigint, 0\),',
    $b$card_total = coalesce((p_payload->>'card_total')::bigint, 0), wallet_total = coalesce((p_payload->>'wallet_total')::bigint, 0), visa_total = coalesce((p_payload->>'visa_total')::bigint, 0),$b$);
  if v_new = v_src then raise exception 'pos_shift_close_impl anchor missing'; end if;
  execute $q$create or replace function public.pos_shift_close_impl(p_token uuid, p_payload jsonb) returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $q$ || quote_literal(v_new);
end $do$;

select 'patched' as result;
