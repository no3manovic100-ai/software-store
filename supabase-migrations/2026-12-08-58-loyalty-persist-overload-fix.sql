-- 2026-12-08-58: loyalty settings persistence + duplicate-overload fix
-- 1) pos_store_update_impl(text,jsonb) and pos_shift_close_impl(text,jsonb) called
--    require_session(p_token) without a cast; require_session takes uuid, so the
--    new versions errored out and the stale (uuid,jsonb) overloads stayed in use.
--    Both text bodies were patched to require_session(p_token::uuid).
-- 2) The stale (uuid,jsonb) overloads now delegate to the text versions so the
--    existing wrappers reach the current code (loyalty columns, credit_total).
create or replace function public.pos_store_update_impl(p_token uuid, p_payload jsonb) returns jsonb language sql security definer set search_path=public, extensions as $f$ select public.pos_store_update_impl(p_token::text, p_payload) $f$;

create or replace function public.pos_shift_close_impl(p_token uuid, p_payload jsonb) returns jsonb language sql security definer set search_path=public, extensions as $f$ select public.pos_shift_close_impl(p_token::text, p_payload) $f$;

-- 3) store row for a remembered session: the client rebuilt S.store from the
--    remember-me record (id/name/code only), so VAT, loyalty and print settings
--    read as 0 after a page reload.
create or replace function public.pos_store_get(p_token uuid) returns jsonb language plpgsql security definer set search_path=public, extensions as $f$
declare v_store uuid;
begin
  select store_id into v_store from public.require_session(p_token);
  return (select to_jsonb(s) - 'password_hash' - 'recovery_hash' from public.stores s where s.id = v_store);
end $f$;
