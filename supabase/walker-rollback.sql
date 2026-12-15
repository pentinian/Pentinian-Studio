-- The way back from supabase/walker.sql. Drops every object that file made and
-- nothing else. Safe to run twice, and safe to run if walker.sql never ran.
--
-- Order for the Lead:
--   1. node scripts/remove-walker.mjs --apply   (the auth user and its rows)
--   2. this file
--   3. supabase/walker-catalog.sql, and diff against the listing taken before
--      walker.sql ran. The diff must be empty.
--
-- No CASCADE anywhere. If something outside walker.sql has come to depend on
-- these objects, the drop fails loudly instead of taking that thing with it.

-- Policies first: they call walker_project_ids().
drop policy if exists shots_walker_read             on storage.objects;
drop policy if exists comments_walker_read          on public.comments;
drop policy if exists project_notes_walker_read     on public.project_notes;
drop policy if exists work_log_released_walker_read on public.work_log_released;
drop policy if exists projects_walker_read          on public.projects;

-- Then the function, then the table it reads (its own policy goes with it).
drop function if exists public.walker_project_ids();

drop table if exists public.project_walkers;
