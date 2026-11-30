-- SQL 47 · After-event check: filled after each catering event by the on-call staff (or the coordinator,
-- event specialist, chef, driver or manager). One check per event; it shows on the event page.
create table if not exists event_checks (
  event_id      uuid primary key references events(id) on delete cascade,
  served_pax    int check (served_pax >= 0),
  food_left     jsonb not null default '[]',   -- [{dish, level: none|little|half|most}]
  leftover_to   text,                          -- client | brought_back | staff | discarded
  equipment_ok  boolean,
  equipment_note text,
  issues        text[] not null default '{}',
  client_mood   text check (client_mood in ('happy', 'ok', 'unhappy')),
  notes         text,
  filed_by      uuid references profiles(id) default auth.uid(),
  filed_at      timestamptz not null default now(),
  updated_by    uuid references profiles(id),
  updated_at    timestamptz not null default now()
);
alter table event_checks enable row level security;
drop policy if exists "read" on event_checks;
drop policy if exists "write" on event_checks;
create policy "read" on event_checks for select using (member_of('catering'));
create policy "write" on event_checks for all
  using (has_role('catering', array['on_call', 'coordinator', 'event_specialist', 'manager', 'chef', 'head_chef', 'driver']::app_role[]))
  with check (has_role('catering', array['on_call', 'coordinator', 'event_specialist', 'manager', 'chef', 'head_chef', 'driver']::app_role[]));
grant select, insert, update on event_checks to authenticated;

create or replace function event_checks_touch() returns trigger language plpgsql security definer set search_path = public as $$
begin new.updated_by := auth.uid(); new.updated_at := now(); return new; end $$;
drop trigger if exists touch on event_checks;
create trigger touch before update on event_checks for each row execute function event_checks_touch();

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'audit' and tgrelid = 'event_checks'::regclass) then
    create trigger audit after insert or update or delete on event_checks for each row execute function audit_trigger();
  end if;
end $$;
