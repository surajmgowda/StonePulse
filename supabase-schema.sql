-- Naagamale Stone Crushers & M-Sand Unit ERP — Supabase Live Sync Schema
-- Paste this entire script into Supabase -> SQL Editor -> New Query -> Run

create table if not exists public.erp_store (
  id text primary key,
  payload jsonb not null,
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists public.audit_events (
  id bigserial primary key,
  plant_id text not null default 'naagamale-main',
  actor text,
  event_type text,
  detail text,
  severity text default 'info',
  created_at timestamptz not null default now()
);

alter table public.erp_store enable row level security;
alter table public.audit_events enable row level security;

drop policy if exists "internal_erp_store_all" on public.erp_store;
create policy "internal_erp_store_all" on public.erp_store
  for all using (true) with check (true);

drop policy if exists "internal_audit_events_all" on public.audit_events;
create policy "internal_audit_events_all" on public.audit_events
  for all using (true) with check (true);

alter publication supabase_realtime add table public.erp_store;
