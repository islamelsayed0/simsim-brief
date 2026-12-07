-- The Simsim Brief: take the full reader list away from the send role.
-- Until now brief_send could call sheet_export, the one function that returns every address
-- at any time. It moves to its own role, brief_sheet, with its own login. The send role keeps
-- only the claim function, which hands out one address at a time and only during a live send.
-- Apply once, after 001 and 002.

begin;

create role brief_sheet nologin noinherit connection limit 2;
alter role brief_sheet set statement_timeout = '15s';

create schema brief_sheet;
revoke all on schema brief_sheet from public;

alter function brief_send.sheet_export() set schema brief_sheet;
revoke all on function brief_sheet.sheet_export() from public, anon, authenticated, brief_send;

grant usage on schema brief_sheet to brief_sheet;
grant execute on function brief_sheet.sheet_export() to brief_sheet;

commit;

-- After commit, by the owner, by hand: alter role brief_sheet login; then set its password.
