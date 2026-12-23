-- سيستم إدارة الجيم — مخطط قاعدة البيانات (قالب، لسه ما اتشغلش)
-- يتشغل يدويًا في SQL Editor بتاع مشروع Supabase الخاص بالسيستم ده بس.
-- Multi-tenant: كل جدول شغل فيه tenant_id، وRLS بيخلي كل جيم يشوف بياناته بس.
-- السيرفر أولًا: الجهاز كاش للشغل من غير نت بس.

create extension if not exists pgcrypto;

-- ============ العملاء (الجيمات) والفروع والموظفون ============
create table if not exists tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  shop_code text unique,               -- كود المحل في «جاهز»
  phone text, whatsapp text,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create table if not exists branches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null, address text, whatsapp text,
  hours jsonb not null default '{}'::jsonb,          -- ساعات العمل والساعات المنفصلة
  created_at timestamptz not null default now()
);
create table if not exists staff (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  branch_id uuid references branches(id),
  auth_user_id uuid unique,            -- ربط بـ Supabase Auth
  name text not null, phone text,
  role text not null default 'reception' check (role in ('owner','manager','reception','trainer','accountant')),
  permissions jsonb not null default '{}'::jsonb,    -- يشوف فلوس/خصم/استرداد/دخول استثنائي/تصدير
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ============ الأعضاء والباقات والاشتراكات ============
create table if not exists members (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  branch_id uuid references branches(id),
  code text not null, name text not null, phone text not null,
  gender text check (gender in ('male','female')),
  birth_date date, emergency_phone text, source text,
  whatsapp_opt_in boolean not null default true,
  notes text, photo_url text,
  created_at timestamptz not null default now(),
  unique (tenant_id, phone), unique (tenant_id, code)
);
create table if not exists plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null,
  kind text not null default 'duration' check (kind in ('duration','sessions')),
  duration_days int, sessions_count int,
  price numeric(12,2) not null default 0, join_fee numeric(12,2) not null default 0,
  freeze_days int not null default 0, freeze_times int not null default 0,
  entry_hours jsonb not null default '{}'::jsonb, all_branches boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  member_id uuid not null references members(id) on delete cascade,
  plan_id uuid references plans(id),
  price_snapshot numeric(12,2) not null default 0,   -- السعر وقت البيع، تعديل الباقة ما يغيروش
  starts_on date not null, ends_on date,
  sessions_total int, sessions_used int not null default 0,
  status text not null default 'active' check (status in ('active','expired','frozen','cancelled')),
  created_by uuid references staff(id),
  created_at timestamptz not null default now()
);
create table if not exists freezes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  from_date date not null, to_date date not null, reason text,
  created_at timestamptz not null default now()
);

-- ============ الفلوس ============
create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  branch_id uuid references branches(id),
  member_id uuid references members(id),
  subscription_id uuid references subscriptions(id),
  kind text not null default 'subscription' check (kind in ('subscription','pos','expense','refund','other')),
  method text not null default 'cash' check (method in ('cash','instapay','wallet','card_manual')),
  amount numeric(12,2) not null,             -- الاسترداد قيد عكسي بسالب، مفيش تعديل عملية قديمة
  due_amount numeric(12,2) not null default 0, due_date date,
  receipt_no bigint, note text,
  shift_id uuid, created_by uuid references staff(id),
  created_at timestamptz not null default now()
);
create table if not exists shifts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  branch_id uuid references branches(id), staff_id uuid references staff(id),
  opened_at timestamptz not null default now(), closed_at timestamptz,
  expected_cash numeric(12,2), counted_cash numeric(12,2), note text
);
alter table payments add constraint payments_shift_fk foreign key (shift_id) references shifts(id);

-- ============ الحضور والكلاسات ============
create table if not exists checkins (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  branch_id uuid references branches(id),
  member_id uuid not null references members(id) on delete cascade,
  checked_in_at timestamptz not null default now(), checked_out_at timestamptz,
  exceptional boolean not null default false, exception_reason text,
  created_by uuid references staff(id)
);
create table if not exists trainers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  staff_id uuid references staff(id), name text not null, phone text,
  commission_rate numeric(5,2) not null default 0, active boolean not null default true
);
create table if not exists classes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  branch_id uuid references branches(id), trainer_id uuid references trainers(id),
  name text not null, room text,
  audience text not null default 'mixed' check (audience in ('men','women','mixed')),
  starts_at timestamptz not null, ends_at timestamptz not null,
  capacity int not null default 20, recurrence jsonb,
  status text not null default 'scheduled' check (status in ('scheduled','cancelled','done'))
);
create table if not exists bookings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  class_id uuid not null references classes(id) on delete cascade,
  member_id uuid not null references members(id) on delete cascade,
  status text not null default 'booked' check (status in ('booked','attended','absent','late_cancel','waitlist','cancelled')),
  created_at timestamptz not null default now(),
  unique (class_id, member_id)
);
create table if not exists pt_packages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  member_id uuid not null references members(id) on delete cascade,
  trainer_id uuid references trainers(id),
  sessions_total int not null, sessions_used int not null default 0,
  price_snapshot numeric(12,2) not null default 0, ends_on date,
  created_at timestamptz not null default now()
);
create table if not exists pt_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  package_id uuid references pt_packages(id), trainer_id uuid references trainers(id),
  member_id uuid not null references members(id) on delete cascade,
  starts_at timestamptz not null, ends_at timestamptz not null,
  status text not null default 'booked' check (status in ('booked','done','late_cancel','cancelled')),
  commission_amount numeric(12,2) not null default 0
);

-- ============ نقطة البيع ============
create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null, barcode text,
  price numeric(12,2) not null default 0, stock int not null default 0,
  min_stock int not null default 0, active boolean not null default true
);
create table if not exists pos_orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  branch_id uuid references branches(id), member_id uuid references members(id),
  items jsonb not null default '[]'::jsonb,
  total numeric(12,2) not null default 0, discount numeric(12,2) not null default 0,
  method text not null default 'cash', shift_id uuid references shifts(id),
  created_by uuid references staff(id), created_at timestamptz not null default now()
);

-- ============ العملاء المحتملون والواتساب والتدقيق ============
create table if not exists leads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null, phone text, source text,
  stage text not null default 'new' check (stage in ('new','contacted','trial_booked','trial_attended','subscribed','lost')),
  lost_reason text, last_contact_at timestamptz, follow_up_at timestamptz,
  member_id uuid references members(id),
  created_at timestamptz not null default now()
);
create table if not exists whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  key text not null, name text not null, body text not null,
  timing text, enabled boolean not null default true,
  unique (tenant_id, key)
);
create table if not exists whatsapp_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  member_id uuid references members(id), phone text, template_key text,
  body text, status text not null default 'queued',
  sent_at timestamptz, created_at timestamptz not null default now()
);
create table if not exists audit_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  staff_id uuid references staff(id), action text not null,
  entity text, entity_id uuid, details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_members_tenant_phone on members(tenant_id, phone);
create index if not exists idx_subs_member on subscriptions(member_id, status);
create index if not exists idx_payments_tenant_date on payments(tenant_id, created_at);
create index if not exists idx_checkins_tenant_date on checkins(tenant_id, checked_in_at);
create index if not exists idx_classes_tenant_date on classes(tenant_id, starts_at);

-- ============ عزل العملاء RLS ============
-- الموظف المسجل دخوله يشوف بيانات الجيم بتاعه بس (tenant_id من جدول staff).
create or replace function current_tenant_id() returns uuid
language sql stable security definer set search_path = public as $$
  select tenant_id from staff where auth_user_id = auth.uid() and active limit 1
$$;

do $$
declare t text;
begin
  foreach t in array array['branches','staff','members','plans','subscriptions','freezes',
    'payments','shifts','checkins','trainers','classes','bookings','pt_packages','pt_sessions',
    'products','pos_orders','leads','whatsapp_templates','whatsapp_log','audit_log']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on %I', t);
    execute format('create policy tenant_isolation on %I for all to authenticated
                    using (tenant_id = current_tenant_id())
                    with check (tenant_id = current_tenant_id())', t);
  end loop;
end $$;

alter table tenants enable row level security;
drop policy if exists tenant_self on tenants;
create policy tenant_self on tenants for all to authenticated
  using (id = current_tenant_id()) with check (id = current_tenant_id());
