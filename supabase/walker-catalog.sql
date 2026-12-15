-- The proof that walker-rollback.sql restores the catalog. Read only.
--
-- Run both queries BEFORE supabase/walker.sql and save the output, then again
-- AFTER supabase/walker-rollback.sql. The two listings must be identical, line
-- for line. Each line carries an md5 of the definition, so a policy or function
-- that changed body under the same name still shows up as a difference.
--
-- Between the two (with walker.sql applied), the expected difference is exactly:
--   policy   public.project_walkers.project_walkers_staff_read   SELECT
--   policy   public.projects.projects_walker_read                 SELECT
--   policy   public.work_log_released.work_log_released_walker_read SELECT
--   policy   public.project_notes.project_notes_walker_read       SELECT
--   policy   public.comments.comments_walker_read                 SELECT
--   policy   storage.objects.shots_walker_read                    SELECT
--   function public.walker_project_ids()
--   table    public.project_walkers
-- and nothing else, no changed md5 on any line that existed before.

-- Query 1: every policy in public and storage.
select
  'policy' as kind,
  schemaname || '.' || tablename || '.' || policyname as name,
  cmd,
  array_to_string(roles, ',') as roles,
  md5(coalesce(qual, '') || '|' || coalesce(with_check, '') || '|' || permissive) as def
from pg_policies
where schemaname in ('public', 'storage')
order by name;

-- Query 2: every function and every table in public, with RLS state and grants.
select kind, name, def from (
  select
    'function' as kind,
    n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as name,
    md5(pg_get_functiondef(p.oid) || '|' || coalesce(array_to_string(p.proacl, ','), '')) as def
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f'
  union all
  select
    case c.relkind when 'r' then 'table' when 'v' then 'view' else c.relkind::text end,
    n.nspname || '.' || c.relname,
    md5(c.relrowsecurity::text || '|' || c.relforcerowsecurity::text || '|' ||
        coalesce(array_to_string(c.relacl, ','), ''))
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'v', 'p')
) x
order by kind, name;
