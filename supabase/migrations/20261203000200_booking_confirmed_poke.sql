-- SQL 54 · When a booking becomes Confirmed, the whole team gets a poke about it.
-- Works however it gets confirmed (status dropdown, event page, any screen). The poke shows in everyone's Pokes and home
-- screen, and goes to their phones within a minute (the every-minute job sends it). Only the first time an upcoming
-- event is confirmed; confirming it again later doesn't repeat it. Safe to run more than once.

alter table pokes add column if not exists push_pending boolean not null default false;
alter table pokes add column if not exists event_id uuid references events(id) on delete set null;
alter table events add column if not exists confirmed_poked_at timestamptz;
create index if not exists pokes_push_pending_idx on pokes (created_at) where push_pending;

create or replace function booking_confirmed_poke() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  sender uuid; k uuid; who text; msg text; t text;
  fmt_t constant text := 'FMHH12:MI AM';
begin
  if new.status <> 'confirmed' or new.confirmed_poked_at is not null or new.event_date < current_date then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'confirmed' then return new; end if;
  sender := coalesce(auth.uid(), new.updated_by, new.coordinator, new.created_by,
                     (select id from profiles where is_admin and active order by created_at limit 1));
  if sender is null then return new; end if;

  select coalesce(nullif(btrim(c.name), ''), new.title) into who from clients c where c.id = new.client_id;
  who := coalesce(who, new.title, 'Client');
  t := nullif(new.sheet->>'call', '');
  if new.kind in ('trays', 'packs') then
    msg := 'Confirmed: ' || case when new.kind = 'trays' then 'food trays' else 'food packs' end || ' for ' || who
        || ' · ' || coalesce(nullif(new.sheet->>'fulfil', ''), 'Pick-up') || ' ' || to_char(new.event_date, 'Dy, Mon FMDD')
        || coalesce(', ready by ' || to_char(new.serve_time, fmt_t), '')
        || coalesce(' · ' || nullif(btrim(new.venue), ''), '');
  else
    msg := 'Confirmed booking: ' || who || coalesce(' · ' || nullif(btrim(new.event_type), ''), '')
        || ' · ' || to_char(new.event_date, 'Dy, Mon FMDD')
        || coalesce(' · ' || new.pax || ' pax', '')
        || coalesce(' · ' || nullif(btrim(new.venue), ''), '')
        || case when t ~ '^\d{1,2}:\d{2}' then ' · Call ' || to_char(t::time, fmt_t) else '' end
        || coalesce(' · Serve ' || to_char(new.serve_time, fmt_t), '')
        || ' (' || new.ref || ')';
  end if;

  insert into pokes(from_user, body, to_label, push_pending, event_id)
  values (sender, left(msg, 500), 'Whole team', true, new.id) returning id into k;
  insert into poke_to(poke_id, user_id)
  select k, p.id from profiles p where p.active and p.id <> sender
  on conflict do nothing;
  update events set confirmed_poked_at = now() where id = new.id;
  return new;
end $$;

drop trigger if exists booking_confirmed_poke on events;
create trigger booking_confirmed_poke after insert or update of status on events
  for each row execute function booking_confirmed_poke();

-- Events already confirmed before today's change don't get a poke now
update events set confirmed_poked_at = coalesce(confirmed_poked_at, now()) where status in ('confirmed', 'in_prep', 'done', 'closed');

-- For the phone job: the pokes waiting to be sent, each with who it goes to (and marks them sent)
create or replace function take_pending_pokes() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  with p as (
    update pokes set push_pending = false
    where id in (select id from pokes where push_pending and cancelled_at is null order by created_at limit 20)
    returning id, from_user, body)
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'body', p.body,
           'from', (select coalesce(nullif(btrim(pr.nickname), ''), split_part(pr.full_name, ' ', 1)) from profiles pr where pr.id = p.from_user),
           'to', (select coalesce(jsonb_agg(t.user_id), '[]') from poke_to t where t.poke_id = p.id))), '[]')
    into r from p;
  return r;
end $$;
revoke all on function take_pending_pokes() from public, anon, authenticated;
grant execute on function take_pending_pokes() to service_role;
