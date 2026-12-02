-- SQL 53 · Google Calendar feed for the "Catering and Events" calendar.
-- The Romualdo's Apps Script (the same one that runs /ops and the website inquiries) reads this every 15 minutes
-- and puts every app event on Google Calendar, with reminders 2 days and 1 day before.
-- It proves who it is with the key it already registered for the /ops link (ops_key_ok). Read-only. Safe to run twice.

create or replace function calendar_feed(p_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not ops_key_ok(p_key) then raise exception 'Not allowed'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', e.id, 'ref', e.ref, 'ops_id', e.ops_id, 'kind', e.kind, 'status', e.status,
      'title', e.title, 'event_type', e.event_type, 'date', e.event_date,
      'serve', to_char(e.serve_time, 'HH24:MI'), 'call', e.sheet->>'call', 'pull', e.sheet->>'pull',
      'venue', e.venue, 'pax', e.pax, 'fulfil', e.sheet->>'fulfil',
      'client', c.name, 'contact', coalesce(e.sheet->>'contact', c.contact), 'mobile', coalesce(e.sheet->>'mobile', c.phone),
      'pkg', e.sheet->>'pkg', 'setup', e.sheet->>'setup', 'motif', e.sheet->>'motif', 'equip', e.sheet->>'equip',
      'allergy', e.sheet->>'allergy', 'special', e.sheet->>'special',
      'coordinator', coalesce(nullif(p.nickname, ''), p.full_name),
      'menu', coalesce((select jsonb_agg(jsonb_build_object(
                 'course', m.course, 'name', coalesce(d.name, ps.name, m.custom_name), 'qty', m.qty, 'note', m.note)
                 order by array_position(array['soup','salad / appetizer','main','pasta / noodles','vegetables','rice','dessert','drinks','station'], lower(m.course)) nulls last, m.sort)
               from event_menu m left join dishes d on d.id = m.dish_id left join pack_sets ps on ps.id = m.pack_id
               where m.event_id = e.id), '[]'::jsonb)
    ) order by e.event_date)
    from events e left join clients c on c.id = e.client_id left join profiles p on p.id = e.coordinator
    where e.status <> 'inquiry' and e.event_date between current_date - 3 and current_date + 400
  ), '[]'::jsonb);
end $$;
revoke all on function calendar_feed(text) from public;
grant execute on function calendar_feed(text) to anon, authenticated;
