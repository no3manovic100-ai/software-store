-- clothing-pos sync hardening (2026-12-20)
-- Apply in the clothing-pos Supabase project (the one in js/config.js),
-- NOT the supermarket pos_ project.
--
-- The client fix (js/cloud.js) works without this migration: it orders ops
-- by dependency, isolates a poison op instead of failing the whole batch,
-- dedupes by fingerprint, and reconciles return/exchange/void/shift/
-- customer-payment rows through the op kinds cl_push already knows
-- (sale/shift/customer/...). No new op kind is introduced, so an
-- un-migrated server cannot be poisoned by the new client.
--
-- This migration only persists what the client now sends and the old
-- schema may silently drop, and stops duplicate invoice numbers at the
-- source. Everything is guarded/idempotent: safe to run twice, and safe
-- if a table/column already exists or a cl_ table is named differently
-- (missing tables are skipped with a NOTICE instead of failing).

do $$
begin
  if to_regclass('public.cl_sales') is null then
    raise notice 'cl_sales not found - skipping sale columns/index';
    return;
  end if;

  -- void / delete / restore now ride the normal "sale" upsert.
  alter table public.cl_sales add column if not exists void boolean not null default false;
  alter table public.cl_sales add column if not exists voided_at timestamptz;
  alter table public.cl_sales add column if not exists voided_by text;
  alter table public.cl_sales add column if not exists deleted_at timestamptz;
  alter table public.cl_sales add column if not exists deleted_by text;
  alter table public.cl_sales add column if not exists delete_reason text;
  -- return / exchange rows are sales with type + ref_invoice_id.
  alter table public.cl_sales add column if not exists type text not null default 'sale';
  alter table public.cl_sales add column if not exists ref_invoice_id uuid;
  alter table public.cl_sales add column if not exists ref_no bigint;
  alter table public.cl_sales add column if not exists credit_rev bigint not null default 0;
  alter table public.cl_sales add column if not exists renumbered_from bigint;

  -- One invoice number per store+register. Two devices selling offline
  -- used to mint the same number; the second push then failed forever.
  -- The client now renumbers on this conflict and retries, so the index
  -- turns a stuck queue into a visible, self-healing renumber.
  -- If duplicates already exist on the server the index cannot be built:
  -- we NOTICE and continue instead of failing the whole migration.
  begin
    create unique index if not exists cl_sales_store_register_invoice_uidx
      on public.cl_sales (store_id, register_id, invoice_no)
      where invoice_no is not null and invoice_no > 0;
  exception when others then
    raise notice 'invoice unique index not created (existing duplicates?): %', sqlerrm;
  end;

  create index if not exists cl_sales_store_created_idx
    on public.cl_sales (store_id, created_at);
end $$;

do $$
begin
  if to_regclass('public.cl_shifts') is not null then
    -- shift open/close now sync via reconcile (kind "shift" already known).
    alter table public.cl_shifts add column if not exists status text;
    alter table public.cl_shifts add column if not exists closed_at timestamptz;
    alter table public.cl_shifts add column if not exists counted_cash bigint;
    alter table public.cl_shifts add column if not exists expected_cash bigint;
    alter table public.cl_shifts add column if not exists over_short bigint;
  else
    raise notice 'cl_shifts not found - skipping';
  end if;

  if to_regclass('public.cl_customers') is not null then
    -- customer collection syncs as the absolute balance on "customer".
    alter table public.cl_customers add column if not exists balance bigint not null default 0;
    alter table public.cl_customers add column if not exists points bigint not null default 0;
  else
    raise notice 'cl_customers not found - skipping';
  end if;
end $$;
