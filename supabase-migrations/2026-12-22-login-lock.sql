-- =====================================================================
-- P0 security fix — 2026-12-19
-- يتشغّل مرة واحدة في Supabase SQL Editor. آمن لإعادة التشغيل (idempotent).
-- الترتيب: انشر نسخة التطبيق اللي بتنادي pos_customer_save الأول، وبعدين
-- شغّل الملف ده، عشان مزامنة حفظ العملاء في النسخ القديمة ما تقفش.
-- مفيش أي تغيير في شكل الواجهة.
-- =====================================================================

begin;

-- 1) قفل محاولات الدخول (جدول + دوال داخلية)
create table if not exists public.login_attempts (
  key text primary key,
  fail_count integer not null default 0,
  window_started_at timestamp with time zone not null default now(),
  locked_until timestamp with time zone,
  updated_at timestamp with time zone not null default now()
);
alter table public.login_attempts enable row level security;
revoke all on table public.login_attempts from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_login_locked(p_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  select coalesce((select locked_until > now() from public.login_attempts where key = p_key), false);
$function$;

CREATE OR REPLACE FUNCTION public.pos_login_fail(p_key text, p_max integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_count integer; v_start timestamptz;
begin
  insert into public.login_attempts(key, fail_count, window_started_at, updated_at)
  values (p_key, 1, now(), now())
  on conflict (key) do update
    set fail_count = case when public.login_attempts.window_started_at < now() - interval '15 minutes'
                          then 1 else public.login_attempts.fail_count + 1 end,
        window_started_at = case when public.login_attempts.window_started_at < now() - interval '15 minutes'
                                 then now() else public.login_attempts.window_started_at end,
        updated_at = now()
  returning fail_count, window_started_at into v_count, v_start;
  if v_count >= p_max then
    update public.login_attempts
       set locked_until = now() + interval '15 minutes', fail_count = 0, window_started_at = now()
     where key = p_key;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.pos_login_ok(p_key text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  delete from public.login_attempts where key = p_key;
$function$;

revoke execute on function public.pos_login_locked(text) from public, anon, authenticated;
revoke execute on function public.pos_login_fail(text, integer) from public, anon, authenticated;
revoke execute on function public.pos_login_ok(text) from public, anon, authenticated;

-- 2) الجلسة لمستخدم نشط بس
CREATE OR REPLACE FUNCTION public.require_session(p_token uuid)
