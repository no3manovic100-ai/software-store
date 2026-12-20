-- System screenshots for «جاهز»: screenshots jsonb on systems + public storage bucket.
-- Idempotent: safe to run more than once in Supabase SQL Editor (project usvjempuolhcfqokssby).
alter table public.systems add column if not exists screenshots jsonb not null default '[]'::jsonb;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('system-screenshots', 'system-screenshots', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists "public read system screenshots" on storage.objects;
create policy "public read system screenshots" on storage.objects
  for select to anon, authenticated using (bucket_id = 'system-screenshots');

drop policy if exists "auth write system screenshots" on storage.objects;
create policy "auth write system screenshots" on storage.objects
  for insert to authenticated with check (bucket_id = 'system-screenshots');

drop policy if exists "auth update system screenshots" on storage.objects;
create policy "auth update system screenshots" on storage.objects
  for update to authenticated using (bucket_id = 'system-screenshots')
  with check (bucket_id = 'system-screenshots');

drop policy if exists "auth delete system screenshots" on storage.objects;
create policy "auth delete system screenshots" on storage.objects
  for delete to authenticated using (bucket_id = 'system-screenshots');

-- Brand rename: شغال -> جاهز
update public.settings set value = 'جاهز'
  where key = 'storeName' and value in ('شغال', 'متجر البرامج');

-- Seed main supermarket cashier screenshots (repo assets) if none set yet.
update public.systems set screenshots = jsonb_build_array(
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/supermarket-cashier.svg','caption','شاشة الكاشير — بيع سريع بالباركود وأصناف سريعة'),
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/supermarket-inventory.svg','caption','المخزون وتنبيهات النواقص وقرب انتهاء الصلاحية'),
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/supermarket-reports.svg','caption','تقارير المبيعات والأرباح وطرق الدفع'),
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/supermarket-shift.svg','caption','الوردية ومطابقة الصندوق بفئات النقد'),
  jsonb_build_object('url','https://no3manovic100-ai.github.io/software-store/assets/screenshots/supermarket-products.svg','caption','إدارة المنتجات والأسعار والباركود')
) where slug = 'supermarket' and (screenshots is null or screenshots = '[]'::jsonb);
