-- دالة ping خفيفة لفحص إن مشروع Supabase بيرد، من غير قراءة أي جداول
create or replace function public.gym_ping()
returns jsonb
language sql
stable
as $$ select '{"ok": true, "app": "gym"}'::jsonb $$;

grant execute on function public.gym_ping() to anon, authenticated;
