-- SQL 82 · A quieter bell.
--   1. Pokes the app sends by itself (summaries, reminders, alerts) are marked "auto". Staff marking those done no
--      longer counts as "replies" for the owner, whose name the app uses as the sender. Only pokes a person really
--      wrote count as Sent updates.
--   2. Automatic updates clear themselves after 2 days (they are information, not tasks). Messages from people stay
--      until someone marks them done.
-- Safe to run more than once.

alter table pokes add column if not exists auto boolean not null default false;

-- A poke is automatic when nobody is signed in (scheduled jobs), it is sent in someone else's name, or a trigger sends it
create or replace function poke_mark_auto() returns trigger language plpgsql as $$
begin
  -- pg_trigger_depth() > 1: sent from inside another automatic step (e.g. "Added tomorrow" when a booking is confirmed)
  if auth.uid() is null or new.from_user is distinct from auth.uid() or pg_trigger_depth() > 1 then new.auto := true; end if;
  return new;
end $$;
drop trigger if exists poke_mark_auto on pokes;
create trigger poke_mark_auto before insert on pokes for each row execute function poke_mark_auto();

-- Earlier automatic pokes, recognised by their wording or team label
update pokes set auto = true
where not auto and (
  to_label in ('Kitchen', 'Restaurant team', 'Restaurant cashier', 'Event team', 'Schedule', 'HR', 'On-call + managers', 'You')
  or body ~ '^(Today|Tomorrow), '
  or body ~* '^(Food ready|Reservation|New booking|New inquiry|Updated:|Changed:|Confirmed|Cancelled:|Added (today|tomorrow)|Event |Z-reading|Kitchen count|Borrow|Past your shift|Overtime|Missed punch|Late |You are past|After-event|Time clock)'
);

create or replace function poke_unread() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'open', (select count(*) from poke_to t join pokes k on k.id = t.poke_id where t.user_id = auth.uid() and t.done_at is null and k.cancelled_at is null),
    'unseen', (select count(*) from poke_to t join pokes k on k.id = t.poke_id where t.user_id = auth.uid() and t.seen_at is null and k.cancelled_at is null),
    'latest', (select jsonb_build_object('id', k.id, 'body', k.body, 'from', coalesce(nullif(btrim(p.nickname), ''), split_part(p.full_name, ' ', 1)), 'urgent', k.urgent)
               from poke_to t join pokes k on k.id = t.poke_id join profiles p on p.id = k.from_user
               where t.user_id = auth.uid() and t.seen_at is null and k.cancelled_at is null order by k.created_at desc limit 1),
    'replies', (select count(*) from poke_to t join pokes k on k.id = t.poke_id
                where k.from_user = auth.uid() and not k.auto and k.cancelled_at is null and t.done_at > coalesce(k.sender_seen_at, k.created_at)),
    'latest_reply', (select jsonb_build_object('key', k.id::text || t.user_id::text || t.done_at::text, 'body', k.body, 'reply', t.reply,
                       'from', coalesce(nullif(btrim(p.nickname), ''), split_part(p.full_name, ' ', 1)))
               from poke_to t join pokes k on k.id = t.poke_id join profiles p on p.id = t.user_id
               where k.from_user = auth.uid() and not k.auto and k.cancelled_at is null and t.done_at > coalesce(k.sender_seen_at, k.created_at)
               order by t.done_at desc limit 1))
$$;

-- Automatic updates older than 2 days clear themselves (hourly)
create or replace function poke_auto_expire() returns int language sql security definer set search_path = public as $$
  with u as (update poke_to t set done_at = now(), seen_at = coalesce(t.seen_at, now())
             from pokes k where k.id = t.poke_id and k.auto and t.done_at is null and k.created_at < now() - interval '2 days'
             returning 1)
  select count(*)::int from u
$$;
revoke all on function poke_auto_expire() from public, anon, authenticated;
select poke_auto_expire() as cleared_now;

create extension if not exists pg_cron;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'poke-auto-expire') then perform cron.unschedule('poke-auto-expire'); end if;
end $$;
select cron.schedule('poke-auto-expire', '17 * * * *', $job$ select public.poke_auto_expire() $job$);
