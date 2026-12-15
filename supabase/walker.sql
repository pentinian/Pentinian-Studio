-- The walker: one read only account that walks a client's Window for checks.
--
-- Paste into the Supabase SQL editor and run. Safe to run twice.
-- The way back is supabase/walker-rollback.sql, which drops every object made
-- here and nothing else. Run supabase/walker-catalog.sql before this file and
-- after the rollback; the two listings must be identical.
--
-- WHY THIS SHAPE. A client reaches a project through clients.user_id and
-- projects.client_id: one user per client row, one client per project. The
-- family project's client row belongs to David, so a second account cannot see
-- that project as a client without taking his place. And almost every client
-- WRITE policy (notes, comments, questions, storage) keys on my_project_ids(),
-- so widening that function would hand the walker a pen. So the walker gets its
-- own door, separate from the client one, and that door only opens for reading:
--
--   project_walkers          which user may walk which project (staff read only)
--   walker_project_ids()     the walker's projects, shaped like my_project_ids()
--   <table>_walker_read      SELECT only, one per table the Window reads, each
--                            mirroring the client SELECT rule for that table
--
-- Nothing existing is altered. No INSERT, UPDATE or DELETE policy mentions the
-- walker, and the walker is never a client row, so every client write policy
-- (all keyed on my_project_ids() or is_admin()) stays false for it.
--
-- KNOWN GAP, on purpose. The window_brain view (the brand book face and the
-- Console's brand count) filters on my_project_ids() inside the view itself.
-- A view takes no policy, and giving the walker that read means replacing the
-- view, which alters an existing object. Not done here: the walker sees an
-- empty brand book. None of the features it exists to walk (the work log, its
-- day view, its faces, its downloads) read that view.

-- ------------------------------------------------------------ project_walkers
create table if not exists public.project_walkers (
  user_id    uuid not null references auth.users (id) on delete cascade,
  project_id uuid not null references public.projects (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, project_id)
);

alter table public.project_walkers enable row level security;

-- Supabase grants new public tables to every browser role by default. Take that
-- back, then give staff a way to read it and nobody a way to write it.
revoke all on public.project_walkers from anon;
revoke all on public.project_walkers from authenticated;
grant select on public.project_walkers to authenticated;

drop policy if exists project_walkers_staff_read on public.project_walkers;
create policy project_walkers_staff_read on public.project_walkers for select
  to authenticated
  using (public.is_admin());

-- ------------------------------------------------------- walker_project_ids()
-- Security definer so it can read project_walkers, which the caller cannot.
-- auth.uid() still resolves to the caller, so the answer is the caller's.
create or replace function public.walker_project_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select w.project_id
  from public.project_walkers w
  where w.user_id = auth.uid();
$$;

revoke all on function public.walker_project_ids() from public;
revoke all on function public.walker_project_ids() from anon;
grant execute on function public.walker_project_ids() to authenticated;

-- ------------------------------------------------------------------- projects
-- Mirrors projects_read: the client sees the projects their client row owns.
drop policy if exists projects_walker_read on public.projects;
create policy projects_walker_read on public.projects for select
  to authenticated
  using (id in (select public.walker_project_ids()));

-- ---------------------------------------------------------- work_log_released
-- Mirrors released_read: own project, visible, and released by now.
drop policy if exists work_log_released_walker_read on public.work_log_released;
create policy work_log_released_walker_read on public.work_log_released for select
  to authenticated
  using (
    project_id in (select public.walker_project_ids())
    and visible
    and (release_at is null or release_at <= now())
  );

-- -------------------------------------------------------------- project_notes
-- Mirrors notes_read (console-pipeline.sql): own project, and only what has
-- been released or what the client wrote.
drop policy if exists project_notes_walker_read on public.project_notes;
create policy project_notes_walker_read on public.project_notes for select
  to authenticated
  using (
    project_id in (select public.walker_project_ids())
    and (released_at is not null or from_client)
  );

-- ------------------------------------------------------------------- comments
-- Mirrors comments_read: own project.
drop policy if exists comments_walker_read on public.comments;
create policy comments_walker_read on public.comments for select
  to authenticated
  using (project_id in (select public.walker_project_ids()));

-- ------------------------------------------------------------ storage: shots
-- Mirrors shots_read (shots-gate.sql): own project folder, and within it only
-- deliberate attachments under files/, screenshots of released work, and
-- images carried by a console note the caller may see. The two subqueries run
-- under the caller's own RLS, so they inherit the walker read policies above.
drop policy if exists shots_walker_read on storage.objects;
create policy shots_walker_read on storage.objects for select
  to authenticated
  using (
    bucket_id = 'shots'
    and (storage.foldername(name))[1] in (select p::text from public.walker_project_ids() p)
    and (
      (storage.foldername(name))[2] = 'files'
      or exists (
        select 1 from public.work_log_released w
        where w.project_id::text = (storage.foldername(name))[1]
          and name = any (w.shots)
      )
      or exists (
        select 1 from public.project_notes n
        where n.shot = name
      )
    )
  );
