-- StonePulse Multi-Crusher ERP — Zero-Trust RLS & Server Session Schema
-- Blocks ALL direct anon/authenticated browser access; only the server-side
-- stonepulse-api Edge Function (service_role) can read/write isolated tenant rows.

create table if not exists public.erp_store (
  id text primary key,
  payload jsonb not null,
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists public.audit_events (
  id bigserial primary key,
  plant_id text not null default 'stonepulse-main',
  actor text,
  event_type text,
  detail text,
  severity text default 'info',
  created_at timestamptz not null default now()
);

create table if not exists public.erp_sessions (
  token text primary key,
  session_type text not null check (session_type in ('crusher', 'super')),
  crusher_code text,
  staff_id text,
  role_id text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_events_plant_created
  on public.audit_events (plant_id, created_at desc);

create index if not exists idx_erp_sessions_expires
  on public.erp_sessions (expires_at);

-- Enable strict Row Level Security on all tables
alter table public.erp_store enable row level security;
alter table public.audit_events enable row level security;
alter table public.erp_sessions enable row level security;

-- Drop any legacy permissive anon policies
drop policy if exists "internal_erp_store_all" on public.erp_store;
drop policy if exists "internal_audit_events_all" on public.audit_events;

-- Deny all direct browser (anon / authenticated) access — service_role bypasses RLS
revoke all on public.erp_store from anon, authenticated;
revoke all on public.audit_events from anon, authenticated;
revoke all on public.erp_sessions from anon, authenticated;

-- Remove erp_store from public Realtime publication so anon cannot sniff cross-crusher broadcasts
do $$
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'erp_store'
  ) then
    alter publication supabase_realtime drop table public.erp_store;
  end if;
end $$;

-- Ensure Super Admin registry exists (never overwrites existing registry)
insert into public.erp_store (id, payload, updated_by)
values (
  '__super_admin_registry__',
  '{"superAdminId":"SUPER-01","superAdminPin":"777777","crushers":[]}'::jsonb,
  'SYSTEM'
)
on conflict (id) do nothing;
