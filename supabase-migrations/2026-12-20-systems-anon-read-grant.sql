-- Storefront must read systems as anon. RLS policy existed but table grant was missing,
-- so anon select failed with 42501 and the storefront fell back to static cards
-- (deleted systems kept showing). Idempotent.
grant select on public.systems to anon;
grant select, insert, update, delete on public.systems to authenticated;
alter table public.systems enable row level security;
drop policy if exists "public read systems" on public.systems;
create policy "public read systems" on public.systems for select to anon, authenticated using (true);
drop policy if exists "auth manage systems" on public.systems;
create policy "auth manage systems" on public.systems for all to authenticated using (true) with check (true);
