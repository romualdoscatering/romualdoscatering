-- SQL 97 · Facebook Page and Instagram messages → Inquiries.
-- Every new conversation on the Romualdo's Catering Services Page (and the linked Instagram) becomes an inquiry in
-- the staff app, with a poke to the event team, the same as a website booking. Staff keep replying in Meta Business
-- Suite; their replies are seen here too, so an inquiry turns "Contacted" by itself once someone answers, and the
-- 9 AM / 3 PM reminder also lists conversations where the customer wrote last and nobody has answered for 6 hours.
-- Messages arrive through the edge function meta-webhook or the hourly Blotato sync (they are the only writers).
-- Privacy: long numbers (card, bank account, ID) are saved hidden as ••••1234; mobile numbers stay so staff can call back (landlines of 10 digits are hidden too).
-- Photos and files are not copied (only "[photo sent]"); they stay in Meta Business Suite. Copied messages are deleted
-- after 120 days (the inquiry itself stays). Run AFTER SQL 96. Safe to run again.

create table if not exists social_messages (
  mid text primary key,                       -- Meta's message id (each message is saved once)
  platform text not null check (platform in ('facebook', 'instagram')),
  thread_id text not null,                    -- the customer's id on that platform
  direction text not null check (direction in ('in', 'out')),
  body text,
  attachments jsonb,
  at timestamptz not null,
  booking_id uuid references bookings(id) on delete set null
);
create index if not exists social_messages_thread on social_messages (platform, thread_id, at);
alter table social_messages enable row level security;   -- read through social_thread() only

create table if not exists social_threads (
  platform text not null,
  thread_id text not null,
  name text,
  last_in_at timestamptz,
  last_out_at timestamptz,
  booking_id uuid references bookings(id) on delete set null,
  primary key (platform, thread_id)
);
alter table social_threads enable row level security;

-- hide card, bank account and ID numbers: any run of 10 or more digits (spaces and dashes allowed) that is not
-- a Philippine mobile number becomes ••••1234
create or replace function social_mask(t text) returns text language plpgsql immutable as $$
declare m text; d text; out text := coalesce(t, '');
begin
  for m in select x[1] from regexp_matches(out, '((?:\d[ -]?){9,}\d)', 'g') x loop
    d := regexp_replace(m, '\D', '', 'g');
    continue when d ~ '^(09|639)\d{9}$';
    if length(d) >= 10 then out := replace(out, m, '••••' || right(d, 4)); end if;
  end loop;
  return out;
end $$;

-- called by meta-webhook / the Blotato sync (service role only) for each message
create or replace function social_ingest(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pf text := p ->> 'platform'; th text := p ->> 'thread'; dir text := p ->> 'direction'; at_ timestamptz := coalesce((p ->> 'at')::timestamptz, now());
        txt text := social_mask(left(coalesce(p ->> 'text', ''), 4000)); nm text := nullif(btrim(coalesce(p ->> 'name', '')), ''); t social_threads; bid uuid; b bookings; isnew boolean := false;
begin
  if pf not in ('facebook', 'instagram') or coalesce(th, '') = '' or dir not in ('in', 'out') then return jsonb_build_object('skipped', true); end if;
  if exists (select 1 from social_messages where mid = p ->> 'mid') then return jsonb_build_object('dup', true); end if;
  insert into social_threads(platform, thread_id, name) values (pf, th, nm) on conflict (platform, thread_id) do update set name = coalesce(excluded.name, social_threads.name);
  select * into t from social_threads where platform = pf and thread_id = th for update;
  -- the open inquiry for this conversation (one per conversation; a new one after 30 quiet days or once it is closed)
  select * into b from bookings where id = t.booking_id and status in ('new', 'contacted', 'quoted') and received_at > now() - interval '60 days';
  if dir = 'in' and (b.id is null or t.last_in_at < now() - interval '30 days') then
    insert into bookings(ref, source, status, client_name, payload, received_at)
    values (next_doc_no('BK'), pf, 'new', coalesce(t.name, case pf when 'facebook' then 'Facebook customer' else 'Instagram customer' end),
            jsonb_build_object('platform', pf, 'thread', th, 'first_text', left(txt, 500), 'notes', left(txt, 1000)), at_)
    returning * into b; isnew := true;
    update social_threads set booking_id = b.id where platform = pf and thread_id = th;
  end if;
  insert into social_messages(mid, platform, thread_id, direction, body, attachments, at, booking_id)
  values (p ->> 'mid', pf, th, dir, nullif(txt, ''),
          (select jsonb_agg(jsonb_build_object('type', a ->> 'type')) from jsonb_array_elements(case when jsonb_typeof(p -> 'attachments') = 'array' then p -> 'attachments' else '[]' end) a),
          at_, b.id) on conflict (mid) do nothing;
  if dir = 'in' then
    update social_threads set last_in_at = greatest(coalesce(last_in_at, at_), at_) where platform = pf and thread_id = th;
    if b.id is not null then update bookings set payload = payload || jsonb_build_object('last_text', left(txt, 500), 'last_in_at', at_) where id = b.id; end if;
  else
    update social_threads set last_out_at = greatest(coalesce(last_out_at, at_), at_) where platform = pf and thread_id = th;
    if b.id is not null then
      update bookings set payload = payload || jsonb_build_object('last_out_at', at_), status = case when status = 'new' then 'contacted' else status end where id = b.id;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'booking', b.id, 'new', isnew);
end $$;
revoke all on function social_ingest(jsonb) from public, anon, authenticated;
grant execute on function social_ingest(jsonb) to service_role;

-- keep copied messages 120 days (the inquiry stays)
create or replace function social_cleanup() returns int language sql security definer set search_path = public as $$
  with d as (delete from social_messages where at < now() - interval '120 days' returning 1) select count(*)::int from d $$;
revoke all on function social_cleanup() from public, anon, authenticated;
create extension if not exists pg_cron;
do $$ begin perform cron.unschedule('social-cleanup') where exists (select 1 from cron.job where jobname = 'social-cleanup'); end $$;
select cron.schedule('social-cleanup', '20 19 * * *', $job$ select public.social_cleanup() $job$);   -- 3:20 AM Manila

-- the conversation for an inquiry, for staff who can see Inquiries
create or replace function social_thread(p_booking uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not member_of('catering'::workspace) then raise exception 'Not allowed'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('dir', m.direction, 'text', m.body, 'att', m.attachments, 'at', m.at) order by m.at), '[]'::jsonb)
            from social_messages m join bookings b on b.id = p_booking
           where m.platform = b.payload ->> 'platform' and m.thread_id = b.payload ->> 'thread' and m.at > now() - interval '120 days');
end $$;
revoke all on function social_thread(uuid) from public, anon;
grant execute on function social_thread(uuid) to authenticated;

-- the new-inquiry poke says where it came from
create or replace function inquiry_alert() returns trigger language plpgsql security definer set search_path = public as $$
declare sender uuid; k uuid; msg text;
begin
  sender := coalesce(auth.uid(), (select id from profiles where is_admin and active order by created_at limit 1));
  if sender is null then return new; end if;
  msg := 'New inquiry' || case when new.source = 'facebook' then ' on Facebook' when new.source = 'instagram' then ' on Instagram'
                               when coalesce(new.source, '') ilike '%web%' or new.website_ref is not null then ' from the website' else '' end
    || ': ' || coalesce(nullif(btrim(new.client_name), ''), 'no name')
    || coalesce(' · ' || nullif(btrim(new.event_type), ''), '')
    || coalesce(' · ' || to_char(new.event_date, 'Dy, Mon FMDD'), '')
    || coalesce(' · ' || new.pax || ' pax', '')
    || case when new.source in ('facebook', 'instagram') then coalesce(' · "' || left(nullif(btrim(new.payload ->> 'first_text'), ''), 120) || '"', '') else '' end
    || coalesce(' (' || new.ref || ')', '') || ' · see Inquiries';
  insert into pokes(from_user, body, to_label, push_pending) values (sender, left(msg, 500), 'Event team', true) returning id into k;
  insert into poke_to(poke_id, user_id) select k, u from unnest(event_alert_team()) u where u <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000') on conflict do nothing;
  if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; end if;
  return new;
end $$;

-- 9 AM / 3 PM reminder: also Facebook/Instagram conversations where the customer wrote last, unanswered for 6 hours
create or replace function inquiry_waiting_reminder() returns int
language plpgsql security definer set search_path = public as $$
declare owner uuid; k uuid; n int; old int; names text; msg text;
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;
  select count(*), count(*) filter (where w.since < now() - interval '2 days'),
         string_agg(w.label, ', ' order by w.since)
    into n, old, names
    from (
      select received_at as since, coalesce(nullif(btrim(client_name), ''), 'No name') || coalesce(' (' || nullif(btrim(event_type), '') || ')', '') as label
        from bookings where status = 'new' and received_at < now() - interval '6 hours' and (event_date is null or event_date >= current_date)
      union all
      select (b.payload ->> 'last_in_at')::timestamptz, coalesce(nullif(btrim(b.client_name), ''), 'No name') || ' (' || initcap(b.source) || ', wrote again)'
        from bookings b
       where b.source in ('facebook', 'instagram') and b.status in ('contacted', 'quoted')
         and (b.payload ->> 'last_in_at')::timestamptz < now() - interval '6 hours'
         and (b.payload ->> 'last_in_at')::timestamptz > coalesce((b.payload ->> 'last_out_at')::timestamptz, '-infinity'::timestamptz)
         and (b.payload ->> 'last_in_at')::timestamptz > now() - interval '14 days'
    ) w;
  if n = 0 then return 0; end if;
  msg := case when n = 1 then '1 inquiry is still waiting for a reply: ' else n || ' inquiries are still waiting for a reply: ' end
      || names || '. Reply to the customer, then set it to Contacted.';
  insert into pokes(from_user, body, to_label, push_pending, urgent)
  values (owner, left(msg, 500), case when old > 0 then 'Event team + managers' else 'Event team' end, true, old > 0) returning id into k;
  insert into poke_to(poke_id, user_id) select k, u from unnest(event_alert_team()) u where u <> owner on conflict do nothing;
  if old > 0 then
    insert into poke_to(poke_id, user_id)
    select k, p.id from profiles p where p.active and p.id <> owner
      and exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering' and m.role = 'manager')
    on conflict do nothing;
    insert into poke_to(poke_id, user_id) values (k, owner) on conflict do nothing;
  end if;
  if not exists (select 1 from poke_to where poke_id = k) then insert into poke_to(poke_id, user_id) values (k, owner) on conflict do nothing; end if;
  return n;
end $$;
revoke all on function inquiry_waiting_reminder() from public, anon, authenticated;
