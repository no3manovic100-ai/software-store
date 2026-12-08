-- 2026-12-08-80: shop-level daily report from the server (reports screen must not read one device's rows)
create or replace function public.pos_report_day(p_token uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_s uuid; v_u uuid; v_grp uuid;
  v_sales bigint; v_rets bigint; v_inv int; v_ret int; v_disc bigint; v_vat bigint;
  v_cash bigint; v_card bigint; v_visa bigint; v_wallet bigint; v_credit bigint;
  v_credit_issued bigint; v_credit_count int;
  v_col_cash bigint; v_col_card bigint; v_col_wallet bigint; v_col_count int;
  v_recv bigint; v_cust int; v_over int; v_pts bigint;
begin
  select * into v_s, v_u from public.require_perm(p_token, 'view_reports'::text);
  select coalesce(branch_group_id, id) into v_grp from public.stores where id = v_s;
  select coalesce(sum(case when s.type='sale' then s.total else 0 end),0),
         coalesce(sum(case when s.type='return' then s.total else 0 end),0),
         count(*) filter (where s.type='sale'),
         count(*) filter (where s.type='return'),
         coalesce(sum(s.discount),0),
         coalesce(sum(case when s.type='return' then -s.vat else s.vat end),0)
    into v_sales, v_rets, v_inv, v_ret, v_disc, v_vat
    from public.sales s
   where s.store_id in (select id from public.stores where coalesce(branch_group_id, id) = v_grp)
     and s.created_at >= p_from and s.created_at < p_to
     and s.void is not true and s.deleted_at is null;
  select coalesce(sum(case when q.m='cash' then q.a else 0 end),0),
         coalesce(sum(case when q.m='card' then q.a else 0 end),0),
         coalesce(sum(case when q.m='visa' then q.a else 0 end),0),
         coalesce(sum(case when q.m='wallet' then q.a else 0 end),0),
         coalesce(sum(case when q.m='credit' then q.a else 0 end),0)
    into v_cash, v_card, v_visa, v_wallet, v_credit
    from (select p.method m, case when s.type='return' then -p.amount else p.amount end a
            from public.sale_payments p join public.sales s on s.id = p.sale_id
           where s.store_id in (select id from public.stores where coalesce(branch_group_id, id) = v_grp)
             and s.created_at >= p_from and s.created_at < p_to
             and s.void is not true and s.deleted_at is null) q;
  select coalesce(sum(p.amount),0), count(distinct s.id)
    into v_credit_issued, v_credit_count
    from public.sale_payments p join public.sales s on s.id = p.sale_id
   where s.store_id in (select id from public.stores where coalesce(branch_group_id, id) = v_grp)
     and s.created_at >= p_from and s.created_at < p_to
     and s.void is not true and s.deleted_at is null
     and s.type = 'sale' and p.method = 'credit';
  select coalesce(sum(case when l.method='cash' then -l.amount else 0 end),0),
         coalesce(sum(case when l.method='card' then -l.amount else 0 end),0),
         coalesce(sum(case when l.method='wallet' then -l.amount else 0 end),0),
         count(*)
    into v_col_cash, v_col_card, v_col_wallet, v_col_count
    from public.customer_ledger l
   where l.store_id in (select id from public.stores where coalesce(branch_group_id, id) = v_grp)
     and l.kind = 'payment' and l.created_at >= p_from and l.created_at < p_to;
  select coalesce(sum(c.balance),0), count(*),
         count(*) filter (where c.credit_limit > 0 and c.balance >= c.credit_limit),
         coalesce(sum(c.points),0)
    into v_recv, v_cust, v_over, v_pts
    from public.customers c
   where coalesce(c.branch_group_id, c.store_id) = v_grp and c.active;
  return jsonb_build_object(
    'sales_total', v_sales, 'returns_total', v_rets, 'net', v_sales - v_rets,
    'invoice_count', v_inv, 'return_count', v_ret,
    'discount_total', v_disc, 'vat_total', v_vat,
    'by_method', jsonb_build_object('cash', v_cash, 'card', v_card, 'visa', v_visa, 'wallet', v_wallet, 'credit', v_credit),
    'credit_issued', v_credit_issued, 'credit_count', v_credit_count,
    'collections', jsonb_build_object('cash', v_col_cash, 'card', v_col_card, 'wallet', v_col_wallet,
                                      'total', v_col_cash + v_col_card + v_col_wallet, 'count', v_col_count),
    'customers', jsonb_build_object('receivable', v_recv, 'count', v_cust, 'over_limit', v_over, 'points', v_pts)
  );
end;
$fn$;
grant execute on function public.pos_report_day(uuid, timestamptz, timestamptz) to anon, authenticated;
