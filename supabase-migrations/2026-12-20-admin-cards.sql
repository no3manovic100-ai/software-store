-- Admin card management for «شغال»: description + icon on systems, RLS for admin edits.
-- Idempotent: safe to run more than once.
alter table public.systems add column if not exists description text;
alter table public.systems add column if not exists icon text;
alter table public.systems enable row level security;
drop policy if exists "public read systems" on public.systems;
create policy "public read systems" on public.systems for select to anon, authenticated using (true);
drop policy if exists "auth manage systems" on public.systems;
create policy "auth manage systems" on public.systems for all to authenticated using (true) with check (true);
