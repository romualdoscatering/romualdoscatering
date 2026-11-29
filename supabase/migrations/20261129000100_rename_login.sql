-- Change what a staff member types to log in: username@staff.romualdos.ph changes together with their username.
-- Owner only. Only for staff logins (@staff.romualdos.ph); a real email address (Gmail etc.) is never touched.
-- Their password, roles, history and photo stay the same, and they stay signed in on their phone.
create or replace function admin_rename_login(p_user uuid, p_new_username text) returns text
language plpgsql security definer set search_path = public, auth as $$
declare old_email text; new_u text := lower(trim(p_new_username)); new_email text;
begin
  if not is_admin() then raise exception 'Only the owner can change login names' using errcode = '42501'; end if;
  if new_u !~ '^[a-z0-9._-]{2,40}$' then raise exception 'Use 2 to 40 lower-case letters, numbers, dots, dashes or underscores'; end if;
  select email into old_email from auth.users where id = p_user;
  if old_email is null then raise exception 'Login not found'; end if;
  if lower(old_email) not like '%@staff.romualdos.ph' then raise exception 'This person logs in with their own email (%). Change it in Supabase instead.', old_email; end if;
  new_email := new_u || '@staff.romualdos.ph';
  if lower(old_email) = new_email then return new_u; end if;
  if exists (select 1 from auth.users where lower(email) = new_email and id <> p_user)
     or exists (select 1 from profiles where lower(username) = new_u and id <> p_user) then
    raise exception 'The login name "%" is already taken', new_u;
  end if;
  update auth.users set email = new_email, updated_at = now() where id = p_user;
  if to_regclass('auth.identities') is not null then
    execute 'update auth.identities set identity_data = identity_data || jsonb_build_object(''email'', $1::text), updated_at = now() where user_id = $2 and provider = ''email'''
      using new_email, p_user;
  end if;
  update profiles set username = new_u where id = p_user;
  insert into audit_log(actor, tbl, row_id, action, old_row, new_row)
  values (auth.uid(), 'auth.users', p_user::text, 'LOGIN_RENAMED', jsonb_build_object('email', old_email), jsonb_build_object('email', new_email));
  return new_u;
end $$;
revoke all on function admin_rename_login(uuid, text) from public, anon;
grant execute on function admin_rename_login(uuid, text) to authenticated;
