-- SQL 91 · Pause the after-event check reminders (Dec 14, 2026).
-- No one is assigned to file after-event checks yet, so the "After-event check overdue" pokes stop for now.
-- The after-event check page stays in the app for anyone who wants to use it.
-- Existing reminders are cleared from everyone's pokes and bell count.
-- To turn the reminders back on later, run:
--   select cron.schedule('after-check-reminders', '*/15 * * * *', $job$ select public.after_check_reminders() $job$);
-- Safe to run more than once.

select cron.unschedule(jobid) from cron.job where jobname = 'after-check-reminders';

update pokes set cancelled_at = now()
 where cancelled_at is null
   and body ~* '^(After-event check|Still no after-event)';

select count(*) as after_event_reminders_still_open
from poke_to t join pokes k on k.id = t.poke_id
where k.cancelled_at is null and t.done_at is null and k.body ~* '^(After-event check|Still no after-event)';
