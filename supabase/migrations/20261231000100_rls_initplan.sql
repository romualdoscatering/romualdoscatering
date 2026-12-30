-- SQL 103: speed. Row security checks like member_of('catering') were run once per row
-- (thousands of times per read). Wrapping each constant-argument check in (SELECT ...)
-- makes Postgres run it once per query. The rules themselves do not change.
do $$
declare p record; nq text; nw text;
  re constant text := '(?<!SELECT )((?:auth\.)?(?:member_of|has_role_any|has_role|is_admin|is_active_user|uid|can_bill)\((?:''[^'']*''(?:::[a-z_]+(?:\[\])?)?|ARRAY\[[^\]]*\](?:::[a-z_]+\[\])?|\s|,)*\))';
begin
  for p in select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' loop
    nq := regexp_replace(p.qual, re, '(SELECT \1)', 'g');
    nw := regexp_replace(p.with_check, re, '(SELECT \1)', 'g');
    if nq is distinct from p.qual then execute format('alter policy %I on public.%I using (%s)', p.policyname, p.tablename, nq); end if;
    if nw is distinct from p.with_check then execute format('alter policy %I on public.%I with check (%s)', p.policyname, p.tablename, nw); end if;
  end loop;
end $$;
