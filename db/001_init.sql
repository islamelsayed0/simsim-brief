-- The Simsim Brief: tables.
-- Every table has row level security on with no policies, so the Data API can reach nothing.
-- Components reach the data only through their own role and functions (see 002).
-- A fresh database sends nothing: mode starts as dry_run and sending starts paused.
-- Apply once, to the Simsim Brief project only. Not safe to rerun; it fails loudly if tables exist.

begin;

-- One row per reader. Email is always stored in lower case.
-- New signups start as pending and become active only when the owner approves them.
create table public.subscribers (
  id                        uuid primary key default gen_random_uuid(),
  email                     text not null unique
                            check (char_length(email) between 6 and 254
                                   and email ~ '^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$'),
  -- The website allows letters, spaces, apostrophes, periods and hyphens only.
  -- This is the backstop: no markup, no control characters, no spreadsheet formula starters.
  first_name                text
                            check (first_name is null
                                   or (char_length(first_name) between 1 and 60
                                       and first_name !~ '[<>"\\[:cntrl:]]'
                                       and first_name !~ '^[=+@ -]')),
  ai_tech                   boolean not null default true,
  business                  boolean not null default true,
  world_us                  boolean not null default true,
  nyc                       boolean not null default true,
  status                    text not null default 'pending'
                            check (status in ('pending', 'active', 'unsubscribed')),
  -- 64 hex characters from two random uuids. Used in the reader's own links.
  token                     text not null unique
                            default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
                            check (token ~ '^[0-9a-f]{64}$'),
  created_at                timestamptz not null default now(),
  approved_at               timestamptz,
  unsubscribed_at           timestamptz,
  -- Set when an unsubscribed address is typed into the signup form again.
  -- The owner confirms with the person before approving a row that has this set.
  resubscribe_requested_at  timestamptz,
  prefs_updated_at          timestamptz,
  constraint subscribers_active_has_section
    check (status <> 'active' or ai_tech or business or world_us or nyc),
  constraint subscribers_active_approved
    check (status <> 'active' or approved_at is not null),
  constraint subscribers_unsub_dated
    check (status <> 'unsubscribed' or unsubscribed_at is not null)
);

-- One row per morning edition. The checkpoint sets edition_date itself, in New York time.
create table public.editions (
  edition_date  date primary key,
  content       jsonb not null
                check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 61440),
  status        text not null default 'ready' check (status in ('ready', 'held', 'sent')),
  created_at    timestamptz not null default now(),
  sent_at       timestamptz
);

-- One row per reader per edition. The send script inserts a row with status sending
-- BEFORE it sends, so a crash can never lead to a second email.
-- A row left as sending means nobody knows whether the email went out. It is never retried.
-- error holds a fixed code only, never an address, a token or any text from an edition.
create table public.sends (
  subscriber_id  uuid not null references public.subscribers (id) on delete restrict,
  edition_date   date not null references public.editions (edition_date) on delete restrict,
  status         text not null check (status in ('sending', 'sent', 'failed', 'skipped')),
  error          text check (error is null or error ~ '^[a-z0-9_]{1,40}$'),
  attempts       int not null default 1 check (attempts between 1 and 2),
  claimed_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  sent_at        timestamptz,
  primary key (subscriber_id, edition_date),
  constraint sends_sent_has_no_error check (status <> 'sent' or error is null)
);
create index sends_by_date on public.sends (edition_date, status);

-- The one send made in test mode each day, to the owner's test address.
create table public.test_sends (
  edition_date  date primary key references public.editions (edition_date) on delete restrict,
  status        text not null check (status in ('sending', 'sent', 'failed')),
  error         text check (error is null or error ~ '^[a-z0-9_]{1,40}$'),
  updated_at    timestamptz not null default now()
);

-- Editions the checkpoint refused. reason is a fixed code plus a field path, never content.
create table public.checkpoint_rejections (
  id            bigint generated always as identity primary key,
  received_at   timestamptz not null default now(),
  edition_date  date not null,
  reason        text not null check (reason ~ '^[a-z0-9_.]{1,80}$')
);
create index checkpoint_rejections_by_date on public.checkpoint_rejections (edition_date);

-- Single row of switches. Only the owner changes it.
-- mode dry_run: build everything, send nothing.
-- mode test:    send only to test_recipient.
-- mode live:    send to active readers. Needs the publisher name and mailing address filled.
-- sending_paused true stops all sending in every mode.
-- max_live_recipients is a hard ceiling on one morning's live sends.
create table public.settings (
  id                   boolean primary key default true check (id),
  mode                 text not null default 'dry_run' check (mode in ('dry_run', 'test', 'live')),
  sending_paused       boolean not null default true,
  test_recipient       text check (test_recipient is null
                                   or test_recipient ~ '^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$'),
  max_live_recipients  int not null default 25 check (max_live_recipients between 1 and 200),
  publisher_name       text check (publisher_name is null or publisher_name !~ '[<>[:cntrl:]]'),
  postal_address       text check (postal_address is null or postal_address !~ '[<>[:cntrl:]]'),
  updated_at           timestamptz not null default now(),
  constraint settings_test_needs_recipient check (mode <> 'test' or test_recipient is not null),
  constraint settings_live_needs_legal
    check (mode <> 'live' or (publisher_name is not null and postal_address is not null))
);
insert into public.settings (id) values (true);

-- Every change of mode or pause, for the record.
create table public.settings_log (
  id              bigint generated always as identity primary key,
  changed_at      timestamptz not null default now(),
  changed_by      text not null default session_user,
  mode            text not null,
  sending_paused  boolean not null
);

-- One row per send script run. This is the heartbeat the report and any watchdog read.
create table public.send_runs (
  id            bigint generated always as identity primary key,
  edition_date  date not null,
  started_at    timestamptz not null default now(),
  mode          text not null,
  outcome       text not null check (outcome ~ '^[a-z0-9_]{1,40}$'),
  expected      int not null default 0,
  sent          int not null default 0,
  failed        int not null default 0,
  skipped       int not null default 0,
  unknown       int not null default 0
);
create index send_runs_by_date on public.send_runs (edition_date);

alter table public.subscribers           enable row level security;
alter table public.editions              enable row level security;
alter table public.sends                 enable row level security;
alter table public.test_sends            enable row level security;
alter table public.checkpoint_rejections enable row level security;
alter table public.settings              enable row level security;
alter table public.settings_log          enable row level security;
alter table public.send_runs             enable row level security;

-- Supabase grants its public roles on everything in the public schema by default. Close that,
-- for these tables and for anything created later.
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

commit;
