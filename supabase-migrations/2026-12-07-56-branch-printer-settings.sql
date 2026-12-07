create table if not exists public.store_printers(
  store_id uuid primary key references public.stores(id) on delete cascade,
  mode text default 'browser', paper int default 80, auto boolean default false, name text default '',
  updated_at timestamptz default now());
alter table public.store_printers enable row level security;

create or replace function public.pos_printer_get(p_token uuid) returns jsonb
language plpgsql security definer set search_path to 'public','extensions' as $function$
declare v uuid; r jsonb;
begin
  select store_id into v from public.require_session(p_token);
  select jsonb_build_object('mode', coalesce(mode,'browser'), 'paper', coalesce(paper,80), 'auto', coalesce(auto,false), 'name', coalesce(name,''))
    into r from public.store_printers where store_id = v;
  return coalesce(r, '{}'::jsonb);
end $function$;

create or replace function public.pos_printer_save(p_token uuid, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path to 'public','extensions' as $function$
declare v uuid; u uuid;
begin
  select store_id, user_id into v, u from public.require_session(p_token);
  insert into public.store_printers(store_id, mode, paper, auto, name, updated_at)
  values (v, coalesce(p_payload->>'mode','browser'), coalesce((p_payload->>'paper')::int, 80),
          coalesce((p_payload->>'auto')::boolean, false), coalesce(p_payload->>'name',''), now())
  on conflict (store_id) do update set mode = excluded.mode, paper = excluded.paper,
    auto = excluded.auto, name = excluded.name, updated_at = now();
  insert into public.audit_log(store_id, user_id, user_name, action, details, ref)
  values (v, u, '', 'printer_save', 'حفظ إعدادات الطباعة للفرع', 'printer:' || v::text);
  return jsonb_build_object('ok', true);
end $function$;
