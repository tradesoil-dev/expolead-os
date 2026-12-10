-- ELOS show debrief: sort each day's connections and brief the user.
--
-- connection_triage: one row per connection, saying which team it belongs with
-- (Sales, Business Development, Marketing, needs notes, not a fit), how much
-- focus it deserves and the next step. One row per connection, so a contact
-- always belongs to exactly one team. set_by = 'user' means the user moved it
-- by hand, and ELOS never changes it again.
--
-- show_debriefs: the written briefing, one per exhibition per scope. scope is
-- a date (one show day) or 'overall' (the whole show).
--
-- New tables only; no existing table or policy is changed. Safe to re-run.

create table if not exists public.connection_triage (
  supplier_id uuid primary key references public.suppliers(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  team text not null check (team in ('sales', 'business_development', 'marketing', 'needs_notes', 'not_fit')),
  focus text not null default 'medium' check (focus in ('high', 'medium', 'low')),
  timing text not null default 'after' check (timing in ('now', 'office', 'after')),
  reason text not null default '' check (char_length(reason) <= 400),
  next_step text not null default '' check (char_length(next_step) <= 400),
  set_by text not null default 'elos' check (set_by in ('elos', 'user')),
  input_hash text not null default '' check (char_length(input_hash) <= 64),
  updated_at timestamptz not null default now()
);

create index if not exists connection_triage_user_idx
  on public.connection_triage (user_id);

alter table public.connection_triage enable row level security;

drop policy if exists "connection_triage select own" on public.connection_triage;
create policy "connection_triage select own" on public.connection_triage
  for select using (auth.uid() = user_id);

drop policy if exists "connection_triage insert own" on public.connection_triage;
create policy "connection_triage insert own" on public.connection_triage
  for insert with check (
    auth.uid() = user_id
    and exists (select 1 from public.suppliers s where s.id = supplier_id and s.user_id = auth.uid())
  );

drop policy if exists "connection_triage update own" on public.connection_triage;
create policy "connection_triage update own" on public.connection_triage
  for update using (auth.uid() = user_id) with check (
    auth.uid() = user_id
    and exists (select 1 from public.suppliers s where s.id = supplier_id and s.user_id = auth.uid())
  );

revoke all on public.connection_triage from anon;
grant select, insert, update on public.connection_triage to authenticated;
grant select, insert, update, delete on public.connection_triage to service_role;

create table if not exists public.show_debriefs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  exhibition_id uuid not null references public.exhibitions(id) on delete cascade,
  scope text not null check (scope = 'overall' or scope ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  content jsonb not null check (pg_column_size(content) < 32000),
  connection_count integer not null default 0,
  updated_at timestamptz not null default now(),
  unique (exhibition_id, scope)
);

create index if not exists show_debriefs_user_idx
  on public.show_debriefs (user_id);

alter table public.show_debriefs enable row level security;

drop policy if exists "show_debriefs select own" on public.show_debriefs;
create policy "show_debriefs select own" on public.show_debriefs
  for select using (auth.uid() = user_id);

drop policy if exists "show_debriefs insert own" on public.show_debriefs;
create policy "show_debriefs insert own" on public.show_debriefs
  for insert with check (
    auth.uid() = user_id
    and exists (select 1 from public.exhibitions e where e.id = exhibition_id and e.user_id = auth.uid())
  );

drop policy if exists "show_debriefs update own" on public.show_debriefs;
create policy "show_debriefs update own" on public.show_debriefs
  for update using (auth.uid() = user_id) with check (
    auth.uid() = user_id
    and exists (select 1 from public.exhibitions e where e.id = exhibition_id and e.user_id = auth.uid())
  );

revoke all on public.show_debriefs from anon;
grant select, insert, update on public.show_debriefs to authenticated;
grant select, insert, update, delete on public.show_debriefs to service_role;
