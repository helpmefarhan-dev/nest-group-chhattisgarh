-- WhatsApp automation log + queue (Nest Group).
-- DO NOT assume this has run: run it once in the Supabase Dashboard >
-- SQL Editor, as the project owner, BEFORE the automation log/queue
-- persist. Until then, the API routes degrade honestly to preview /
-- queue-in-response only and never crash.
--
-- whatsapp_logs: one row per automation attempt (and per STOP opt-out).
-- automation_queue: messages deferred by quiet hours (09:00-21:00 IST).
-- Both tables are admin-only: no public read or write. They reuse the
-- existing public.is_admin() helper from supabase/schema.sql.

create table if not exists public.whatsapp_logs (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid references public.enquiries(id) on delete set null,
  trigger text not null,
  template text not null,
  status text not null default 'queued',
  sent_at timestamptz not null default now()
);

create table if not exists public.automation_queue (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid references public.enquiries(id) on delete set null,
  trigger text not null,
  payload text not null default '',
  due_at timestamptz not null default now(),
  status text not null default 'pending',
  created_at timestamptz not null default now()
);

alter table public.whatsapp_logs enable row level security;
alter table public.automation_queue enable row level security;

drop policy if exists "whatsapp_logs admin all" on public.whatsapp_logs;
create policy "whatsapp_logs admin all" on public.whatsapp_logs
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "automation_queue admin all" on public.automation_queue;
create policy "automation_queue admin all" on public.automation_queue
  for all using (public.is_admin()) with check (public.is_admin());

-- Helpful indexes for the Admin log view and the cron evaluation.
create index if not exists whatsapp_logs_enquiry_idx on public.whatsapp_logs (enquiry_id, sent_at desc);
create index if not exists automation_queue_due_idx on public.automation_queue (due_at, status);
