-- ELOS agent, step 1: follow-up drafts.
--
-- followup_drafts: one row per message ELOS drafts for a connection. A first
-- follow-up, or a chase on day 3, 7 or 14 after the first one was sent. ELOS
-- only drafts; the user approves, edits or skips each one, and sending happens
-- from the user's own email or WhatsApp. Nothing is sent by ExpoLead.
--
-- elos_settings: the user's draft preferences (tone, which chase days).
--
-- Both are user-owned tables: RLS restricts every row to its owner, like
-- suppliers. Drafts are deleted with their connection. New tables only; no
-- existing table or policy is changed.
--
-- Safe to re-run.

create table if not exists public.followup_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  kind text not null check (kind in ('first', 'chase')),
  chase_day integer check (chase_day is null or chase_day in (3, 7, 14)),
  subject text not null default '' check (char_length(subject) <= 200),
  body text not null check (char_length(body) between 1 and 4000),
  reason text not null default '' check (char_length(reason) <= 400),
  status text not null default 'ready' check (status in ('ready', 'sent', 'skipped')),
  channel text check (channel is null or channel in ('email', 'whatsapp')),
  model text,
  acted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'first' and chase_day is null) or (kind = 'chase' and chase_day is not null))
);

-- One first draft per connection, one chase per connection per chase day.
create unique index if not exists followup_drafts_one_per_step
  on public.followup_drafts (supplier_id, kind, coalesce(chase_day, 0));

create index if not exists followup_drafts_user_status_idx
  on public.followup_drafts (user_id, status, created_at desc);

alter table public.followup_drafts enable row level security;

drop policy if exists "followup_drafts select own" on public.followup_drafts;
create policy "followup_drafts select own" on public.followup_drafts
  for select using (auth.uid() = user_id);

drop policy if exists "followup_drafts insert own" on public.followup_drafts;
create policy "followup_drafts insert own" on public.followup_drafts
  for insert with check (
    auth.uid() = user_id
    and exists (select 1 from public.suppliers s where s.id = supplier_id and s.user_id = auth.uid())
  );

drop policy if exists "followup_drafts update own" on public.followup_drafts;
create policy "followup_drafts update own" on public.followup_drafts
  for update using (auth.uid() = user_id) with check (
    auth.uid() = user_id
    and exists (select 1 from public.suppliers s where s.id = supplier_id and s.user_id = auth.uid())
  );

drop policy if exists "followup_drafts delete own" on public.followup_drafts;
create policy "followup_drafts delete own" on public.followup_drafts
  for delete using (auth.uid() = user_id);

-- Explicit grants (Supabase no longer auto-grants new tables).
revoke all on public.followup_drafts from anon;
grant select, insert, update, delete on public.followup_drafts to authenticated;
grant select, insert, update, delete on public.followup_drafts to service_role;

create table if not exists public.elos_settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  tone text not null default 'friendly' check (tone in ('friendly', 'formal')),
  chase_days integer[] not null default '{3,7,14}' check (chase_days <@ array[3, 7, 14]),
  updated_at timestamptz not null default now()
);

alter table public.elos_settings enable row level security;

drop policy if exists "elos_settings select own" on public.elos_settings;
create policy "elos_settings select own" on public.elos_settings
  for select using (auth.uid() = user_id);

drop policy if exists "elos_settings insert own" on public.elos_settings;
create policy "elos_settings insert own" on public.elos_settings
  for insert with check (auth.uid() = user_id);

drop policy if exists "elos_settings update own" on public.elos_settings;
create policy "elos_settings update own" on public.elos_settings
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

revoke all on public.elos_settings from anon;
grant select, insert, update on public.elos_settings to authenticated;
grant select, insert, update, delete on public.elos_settings to service_role;
