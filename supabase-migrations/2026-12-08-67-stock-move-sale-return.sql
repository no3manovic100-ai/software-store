-- 2026-12-08-67: stock movement ledger for sales and returns
-- movement rows are written by a trigger on sale_items, so they commit in the same
-- transaction as the sale or the return and can never diverge from products.stock_milli.
alter table public.stock_moves drop constraint if exists stock_moves_kind_check;
alter table public.stock_moves add constraint stock_moves_kind_check check (kind = any (array['adjust_in','adjust_out','waste','transfer_out','transfer_in','count','expiry','sale','return']));
create or replace function public.stock_move_from_sale_item() returns trigger
language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare v_s public.sales; v_kind text; v_reason text; v_note text; v_cost bigint;
begin
  select * into v_s from public.sales where id = new.sale_id;
  if v_s.id is null then return new; end if;
  select coalesce(buy_price,0) into v_cost from public.products where id = new.product_id;
  if v_s.type = 'return' then
    v_kind := 'return'; v_reason := 'مرتجع';
    v_note := 'أصل الفاتورة #' || coalesce(v_s.ref_no::text,'') || ' (' || coalesce(v_s.ref_invoice_id::text,'') || ')';
  else
    v_kind := 'sale'; v_reason := 'بيع'; v_note := null;
  end if;
  insert into public.stock_moves (store_id, product_id, kind, qty_milli, unit_cost, reason, note, ref_type, ref_id, user_id, user_name, created_at)
  values (new.store_id, new.product_id, v_kind, new.milli, coalesce(v_cost, new.unit_price), v_reason, v_note, v_kind, v_s.id::text, v_s.cashier_id, v_s.cashier_name, coalesce(v_s.created_at, now()));
  return new;
end $fn$;
drop trigger if exists trg_stock_move_sale_item on public.sale_items;
create trigger trg_stock_move_sale_item after insert on public.sale_items for each row execute function public.stock_move_from_sale_item();
