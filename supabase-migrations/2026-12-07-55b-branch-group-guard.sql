create or replace function public.pos_customers_set_group() returns trigger language plpgsql security definer set search_path to 'public','extensions' as $f$
begin
  if new.branch_group_id is null then
    select coalesce(s.branch_group_id, s.id) into new.branch_group_id from public.stores s where s.id = new.store_id;
  end if;
  return new;
end $f$;
drop trigger if exists trg_customers_group on public.customers;
create trigger trg_customers_group before insert or update of store_id on public.customers for each row execute function public.pos_customers_set_group();
update public.customers c set branch_group_id = coalesce(s.branch_group_id, s.id) from public.stores s where s.id = c.store_id and c.branch_group_id is null;

do $do$ declare s text; begin
  select pg_get_functiondef(p.oid) into s from pg_proc p where p.proname='pos_branch_switch';
  if position('''name'', s.name' in s) = 0 then raise exception 'anchor missing'; end if;
  s := replace(s, '''name'', s.name', '''name'', coalesce(nullif(s.branch_name,''''), s.name)');
  execute s;
end $do$;
