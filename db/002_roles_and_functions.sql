-- The Simsim Brief: one role and one schema of functions per component.
-- No component role has any table privilege. The function bodies are the whole boundary.
-- Row level security stays on with zero policies. Do not add these schemas to the Data API.
-- Roles are created without login. The owner turns login on and sets each password by hand.

begin;

alter default privileges revoke execute on functions from public;

create role brief_web        nologin noinherit connection limit 10;
create role brief_checkpoint nologin noinherit connection limit 3;
create role brief_send       nologin noinherit connection limit 3;
create role brief_watchdog   nologin noinherit connection limit 2;
alter role brief_web        set statement_timeout = '5s';
alter role brief_checkpoint set statement_timeout = '5s';
alter role brief_send       set statement_timeout = '15s';
alter role brief_watchdog   set statement_timeout = '5s';

create schema brief_internal;
create schema brief_web;
create schema brief_checkpoint;
create schema brief_send;
create schema brief_watchdog;
revoke all on schema brief_internal, brief_web, brief_checkpoint, brief_send, brief_watchdog from public;

-- ---------- Internal helpers and guard triggers ----------

-- The one clock. Tests replace this function to move time.
create function brief_internal.clock() returns timestamptz
language sql stable set search_path = '' as $$
  select now();
$$;

create function brief_internal.ny_date() returns date
language sql stable set search_path = '' as $$
  select (brief_internal.clock() at time zone 'America/New_York')::date;
$$;

create function brief_internal.ny_time() returns time
language sql stable set search_path = '' as $$
  select (brief_internal.clock() at time zone 'America/New_York')::time;
$$;

-- Today's edition date if and only if a live send is allowed right now. Otherwise null.
create function brief_internal.live_edition_date() returns date
language sql stable set search_path = '' as $$
  select e.edition_date
    from public.settings st
    join public.editions e on e.edition_date = brief_internal.ny_date()
   where st.mode = 'live'
     and not st.sending_paused
     and e.status = 'ready'
     and brief_internal.ny_time() >= time '04:55'
     and brief_internal.ny_time() <  time '11:00';
$$;

create function brief_internal.subscribers_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'unsubscribed' and new.status = 'active' then
    raise exception 'unsubscribed reader cannot be activated directly';
  end if;
  if new.status = 'active' and old.status <> 'active' then
    new.approved_at := now();
    new.resubscribe_requested_at := null;
  end if;
  if new.status = 'unsubscribed' and old.status <> 'unsubscribed' then
    new.unsubscribed_at := now();
  end if;
  return new;
end $$;
create trigger subscribers_guard before update on public.subscribers
  for each row execute function brief_internal.subscribers_guard();

create function brief_internal.editions_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'sent' and new.status <> 'sent' then
    raise exception 'a sent edition cannot change status';
  end if;
  if new.content is distinct from old.content or new.edition_date <> old.edition_date then
    raise exception 'edition content is immutable';
  end if;
  return new;
end $$;
create trigger editions_guard before update on public.editions
  for each row execute function brief_internal.editions_guard();

create function brief_internal.settings_audit() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.mode <> old.mode or new.sending_paused <> old.sending_paused then
    insert into public.settings_log (mode, sending_paused) values (new.mode, new.sending_paused);
  end if;
  return new;
end $$;
create trigger settings_audit before update on public.settings
  for each row execute function brief_internal.settings_audit();

-- ---------- Website ----------

-- Same silent result whether the email is new, pending, active or unsubscribed.
-- New email: one pending row. Pending or active: nothing changes.
-- Unsubscribed: becomes a flagged rejoin request with a new token, and the owner
-- confirms with the person before approving.
create function brief_web.signup(
  p_email text, p_first_name text,
  p_ai_tech boolean, p_business boolean, p_world_us boolean, p_nyc boolean
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(p_email));
  v_name  text := nullif(btrim(p_first_name), '');
begin
  if not (coalesce(p_ai_tech, false) or coalesce(p_business, false)
          or coalesce(p_world_us, false) or coalesce(p_nyc, false)) then
    raise exception 'no_sections' using errcode = '22023';
  end if;
  -- Global backstop. The per address limit lives at the edge.
  if (select count(*) from public.subscribers where created_at > now() - interval '1 hour') >= 30
     or (select count(*) from public.subscribers where status = 'pending') >= 500 then
    raise exception 'throttled' using errcode = '53400';
  end if;
  insert into public.subscribers as s (email, first_name, ai_tech, business, world_us, nyc)
  values (v_email, v_name, coalesce(p_ai_tech, false), coalesce(p_business, false),
          coalesce(p_world_us, false), coalesce(p_nyc, false))
  on conflict (email) do update
     set status = 'pending',
         first_name = excluded.first_name,
         ai_tech = excluded.ai_tech, business = excluded.business,
         world_us = excluded.world_us, nyc = excluded.nyc,
         token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
         approved_at = null,
         resubscribe_requested_at = now()
   where s.status = 'unsubscribed';
end $$;

-- No email or name is returned. Zero rows means "this link is not valid".
create function brief_web.get_prefs(p_token text)
returns table (status text, ai_tech boolean, business boolean, world_us boolean, nyc boolean)
language sql stable security definer set search_path = '' as $$
  select s.status, s.ai_tech, s.business, s.world_us, s.nyc
    from public.subscribers s
   where p_token ~ '^[0-9a-f]{64}$' and s.token = p_token;
$$;

-- All four off is refused here. The page asks the reader to confirm and calls unsubscribe.
create function brief_web.set_prefs(
  p_token text, p_ai_tech boolean, p_business boolean, p_world_us boolean, p_nyc boolean
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_ai_tech is null or p_business is null or p_world_us is null or p_nyc is null
     or not (p_ai_tech or p_business or p_world_us or p_nyc) then
    raise exception 'no_sections' using errcode = '22023';
  end if;
  update public.subscribers s
     set ai_tech = p_ai_tech, business = p_business, world_us = p_world_us, nyc = p_nyc,
         prefs_updated_at = now()
   where p_token ~ '^[0-9a-f]{64}$' and s.token = p_token
     and s.status in ('pending', 'active');
  return found;
end $$;

-- Safe to repeat. True when the token is known, whether or not it was already unsubscribed.
create function brief_web.unsubscribe(p_token text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return false; end if;
  update public.subscribers s set status = 'unsubscribed'
   where s.token = p_token and s.status <> 'unsubscribed';
  if found then return true; end if;
  return exists (select 1 from public.subscribers s where s.token = p_token);
end $$;

-- ---------- Checkpoint ----------

-- Full validation stays in checkpoint code. This is a last structural wall.
-- Returns saved, exists or held. A held edition is never replaced.
create function brief_checkpoint.save_edition(p_content jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_date   date := brief_internal.ny_date();
  v_status text;
begin
  if p_content is null or jsonb_typeof(p_content) <> 'object'
     or octet_length(p_content::text) > 61440
     or not (p_content ?& array['greeting_line', 'top_story', 'sections']) then
    raise exception 'bad_shape' using errcode = '22023';
  end if;
  insert into public.editions (edition_date, content, status)
  values (v_date, p_content, 'ready')
  on conflict (edition_date) do nothing;
  if found then return 'saved'; end if;
  select e.status into v_status from public.editions e where e.edition_date = v_date;
  return case when v_status = 'held' then 'held' else 'exists' end;
end $$;

-- Code only, never edition text. Capped per day so it cannot be flooded.
create function brief_checkpoint.record_rejection(p_code text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_code is null or p_code !~ '^[a-z0-9_.]{1,80}$' then
    raise exception 'bad_code' using errcode = '22023';
  end if;
  if (select count(*) from public.checkpoint_rejections r
       where r.edition_date = brief_internal.ny_date()) >= 20 then
    return;
  end if;
  insert into public.checkpoint_rejections (edition_date, reason)
  values (brief_internal.ny_date(), p_code);
end $$;

-- none, ready, held or sent. Lets the 3:45 run skip the work when an edition exists.
create function brief_checkpoint.edition_status() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select e.status from public.editions e where e.edition_date = brief_internal.ny_date()),
    'none');
$$;

-- ---------- Send script ----------

create function brief_send.get_run_context()
returns table (edition_date date, mode text, sending_paused boolean, has_test_recipient boolean,
               edition_status text, content jsonb, past_cutoff boolean, before_window boolean,
               max_live_recipients int, publisher_name text, postal_address text)
language sql stable security definer set search_path = '' as $$
  select brief_internal.ny_date(), st.mode, st.sending_paused, st.test_recipient is not null,
         coalesce(e.status, 'none'),
         case when e.status = 'ready' then e.content end,
         brief_internal.ny_time() >= time '11:00',
         brief_internal.ny_time() <  time '04:55',
         st.max_live_recipients, st.publisher_name, st.postal_address
    from public.settings st
    left join public.editions e on e.edition_date = brief_internal.ny_date();
$$;

-- Readers still unclaimed today. No address and no token. Enough for a dry run build.
create function brief_send.list_recipients()
returns table (subscriber_id uuid, first_name text,
               ai_tech boolean, business boolean, world_us boolean, nyc boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, s.first_name, s.ai_tech, s.business, s.world_us, s.nyc
    from public.subscribers s
   where s.status = 'active'
     and (s.ai_tech or s.business or s.world_us or s.nyc)
     and not exists (select 1 from public.sends x
                      where x.subscriber_id = s.id and x.edition_date = brief_internal.ny_date())
   order by s.created_at, s.id;
$$;

-- The lock. Returns the address only when the claim succeeded and a live send is allowed
-- at this moment: live mode, not paused, edition ready, inside the morning window,
-- reader still active, and the day's ceiling not reached.
create function brief_send.claim(p_subscriber_id uuid)
returns table (email text, first_name text, token text,
               ai_tech boolean, business boolean, world_us boolean, nyc boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_date date := brief_internal.live_edition_date();
begin
  if v_date is null then return; end if;
  if (select count(*) from public.sends x where x.edition_date = v_date)
     >= (select st.max_live_recipients from public.settings st) then
    return;
  end if;
  insert into public.sends (subscriber_id, edition_date, status)
  select s.id, v_date, 'sending'
    from public.subscribers s
   where s.id = p_subscriber_id and s.status = 'active'
     and (s.ai_tech or s.business or s.world_us or s.nyc)
  on conflict do nothing;
  if not found then return; end if;
  return query
    select s.email, s.first_name, s.token, s.ai_tech, s.business, s.world_us, s.nyc
      from public.subscribers s where s.id = p_subscriber_id;
end $$;

-- Only a row still in sending can be finished. sent has no error, the others need a code.
create function brief_send.finish(p_subscriber_id uuid, p_outcome text, p_error text default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_outcome is null or p_outcome not in ('sent', 'failed', 'skipped')
     or (p_outcome = 'sent') <> (p_error is null) then
    raise exception 'bad_outcome' using errcode = '22023';
  end if;
  update public.sends x
     set status = p_outcome, error = p_error, updated_at = now(),
         sent_at = case when p_outcome = 'sent' then now() end
   where x.subscriber_id = p_subscriber_id
     and x.edition_date = brief_internal.ny_date()
     and x.status = 'sending';
  return found;
end $$;

-- One retry, only for codes that prove nothing was delivered.
create function brief_send.reclaim_failed(p_subscriber_id uuid)
returns table (email text, first_name text, token text,
               ai_tech boolean, business boolean, world_us boolean, nyc boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_date date := brief_internal.live_edition_date();
begin
  if v_date is null then return; end if;
  update public.sends x
     set status = 'sending', attempts = x.attempts + 1, error = null, updated_at = now()
   where x.subscriber_id = p_subscriber_id and x.edition_date = v_date
     and x.status = 'failed' and x.attempts = 1
     and x.error in ('rate_limited', 'connect_failed')
     and exists (select 1 from public.subscribers s
                  where s.id = x.subscriber_id and s.status = 'active');
  if not found then return; end if;
  return query
    select s.email, s.first_name, s.token, s.ai_tech, s.business, s.world_us, s.nyc
      from public.subscribers s where s.id = p_subscriber_id;
end $$;

-- Readers whose failed row may be retried once. Ids only.
create function brief_send.list_retryable() returns table (subscriber_id uuid)
language sql stable security definer set search_path = '' as $$
  select x.subscriber_id from public.sends x
   where x.edition_date = brief_internal.ny_date()
     and x.status = 'failed' and x.attempts = 1
     and x.error in ('rate_limited', 'connect_failed')
   order by x.claimed_at;
$$;

-- Test mode. Returns the owner's test address only. No 11:00 cutoff, so daytime tests work.
-- One test email per edition. A failed one may be tried again.
create function brief_send.claim_test() returns table (email text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_date date;
begin
  select e.edition_date into v_date
    from public.settings st
    join public.editions e on e.edition_date = brief_internal.ny_date()
   where st.mode = 'test' and not st.sending_paused
     and st.test_recipient is not null and e.status = 'ready';
  if v_date is null then return; end if;
  insert into public.test_sends as t (edition_date, status)
  values (v_date, 'sending')
  on conflict (edition_date) do update
     set status = 'sending', error = null, updated_at = now()
   where t.status = 'failed';
  if not found then return; end if;
  return query select st.test_recipient from public.settings st;
end $$;

create function brief_send.finish_test(p_outcome text, p_error text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_outcome is null or p_outcome not in ('sent', 'failed')
     or (p_outcome = 'sent') <> (p_error is null) then
    raise exception 'bad_outcome' using errcode = '22023';
  end if;
  update public.test_sends t
     set status = p_outcome, error = p_error, updated_at = now()
   where t.edition_date = brief_internal.ny_date() and t.status = 'sending';
  return found;
end $$;

-- Live only. True when every active reader with a section has a row for today.
create function brief_send.mark_edition_sent() returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.editions e
     set status = 'sent', sent_at = now()
   where e.edition_date = brief_internal.ny_date()
     and e.status = 'ready'
     and exists (select 1 from public.settings st where st.mode = 'live' and not st.sending_paused)
     and not exists (
       select 1 from public.subscribers s
        where s.status = 'active'
          and (s.ai_tech or s.business or s.world_us or s.nyc)
          and not exists (select 1 from public.sends x
                           where x.subscriber_id = s.id and x.edition_date = e.edition_date));
  return found;
end $$;

-- Heartbeat. The mode and every count are read here, never passed in, except how many
-- readers the script expected to send to. In test mode the counts describe the one test send.
create function brief_send.record_run(p_outcome text, p_expected int default 0) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_date date := brief_internal.ny_date();
  v_mode text;
begin
  if p_outcome is null or p_outcome !~ '^[a-z0-9_]{1,40}$' or p_expected is null
     or p_expected < 0 or p_expected > 100000 then
    raise exception 'bad_outcome' using errcode = '22023';
  end if;
  select st.mode into v_mode from public.settings st;
  if v_mode = 'test' then
    insert into public.send_runs (edition_date, mode, outcome, expected, sent, failed, unknown)
    select v_date, v_mode, p_outcome, p_expected,
           count(*) filter (where t.status = 'sent')::int,
           count(*) filter (where t.status = 'failed')::int,
           count(*) filter (where t.status = 'sending')::int
      from (select 1) one
      left join public.test_sends t on t.edition_date = v_date;
  else
    insert into public.send_runs (edition_date, mode, outcome, expected, sent, failed, skipped, unknown)
    select v_date, v_mode, p_outcome, p_expected,
           count(*) filter (where x.status = 'sent')::int,
           count(*) filter (where x.status = 'failed')::int,
           count(*) filter (where x.status = 'skipped')::int,
           count(*) filter (where x.status = 'sending')::int
      from (select 1) one
      left join public.sends x on x.edition_date = v_date;
  end if;
end $$;

-- Counts only. Nothing in the report can carry text from a reader or an edition.
create function brief_send.run_report()
returns table (sent int, failed int, skipped int, unknown int, rejections int)
language sql stable security definer set search_path = '' as $$
  select
    (select count(*)::int from public.sends x
      where x.edition_date = brief_internal.ny_date() and x.status = 'sent'),
    (select count(*)::int from public.sends x
      where x.edition_date = brief_internal.ny_date() and x.status = 'failed'),
    (select count(*)::int from public.sends x
      where x.edition_date = brief_internal.ny_date() and x.status = 'skipped'),
    (select count(*)::int from public.sends x
      where x.edition_date = brief_internal.ny_date() and x.status = 'sending'),
    (select count(*)::int from public.checkpoint_rejections r
      where r.edition_date = brief_internal.ny_date());
$$;

-- Sheet copy. No tokens. This is the one call that returns every address.
create function brief_send.sheet_export()
returns table (email text, first_name text,
               ai_tech boolean, business boolean, world_us boolean, nyc boolean,
               status text, created_at timestamptz, unsubscribed_at timestamptz,
               rejoin_requested boolean)
language sql stable security definer set search_path = '' as $$
  select s.email, s.first_name, s.ai_tech, s.business, s.world_us, s.nyc,
         s.status, s.created_at, s.unsubscribed_at, s.resubscribe_requested_at is not null
    from public.subscribers s
   order by s.created_at, s.id;
$$;

-- ---------- Watchdog ----------

-- No personal data. Alert when runs = 0 and sending is not paused, or when unknown > 0.
create function brief_watchdog.status()
returns table (edition_date date, mode text, sending_paused boolean, edition_status text,
               runs int, sent int, failed int, unknown int)
language sql stable security definer set search_path = '' as $$
  select brief_internal.ny_date(), st.mode, st.sending_paused,
         coalesce((select e.status from public.editions e
                    where e.edition_date = brief_internal.ny_date()), 'none'),
         (select count(*)::int from public.send_runs r
           where r.edition_date = brief_internal.ny_date()),
         (select count(*)::int from public.sends x
           where x.edition_date = brief_internal.ny_date() and x.status = 'sent'),
         (select count(*)::int from public.sends x
           where x.edition_date = brief_internal.ny_date() and x.status = 'failed'),
         (select count(*)::int from public.sends x
           where x.edition_date = brief_internal.ny_date() and x.status = 'sending')
    from public.settings st;
$$;

-- ---------- Grants: each role reaches its own schema and nothing else ----------

revoke all on all functions in schema brief_internal, brief_web, brief_checkpoint,
                                      brief_send, brief_watchdog from public;
revoke all on all functions in schema brief_internal, brief_web, brief_checkpoint,
                                      brief_send, brief_watchdog from anon, authenticated;

grant usage on schema brief_web        to brief_web;
grant usage on schema brief_checkpoint to brief_checkpoint;
grant usage on schema brief_send       to brief_send;
grant usage on schema brief_watchdog   to brief_watchdog;

grant execute on all functions in schema brief_web        to brief_web;
grant execute on all functions in schema brief_checkpoint to brief_checkpoint;
grant execute on all functions in schema brief_send       to brief_send;
grant execute on all functions in schema brief_watchdog   to brief_watchdog;

commit;

-- After commit, by the owner, by hand, outside any file or chat:
--   alter role brief_web login;  then \password brief_web   (same for checkpoint and send)
-- Then run the Supabase security advisor.
