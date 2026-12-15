
select set_config('request.jwt.claim.sub', :'uid', false);
select set_config('request.jwt.claims', :'claims', false);
set role authenticated;
select 'projects', string_agg(name, ',' order by name) from projects;
select 'released', string_agg(title, ',' order by title) from work_log_released;
select 'notes', string_agg(title, ',' order by title) from project_notes;
select 'comments', string_agg(body, ',' order by body) from comments;
select 'objects', string_agg(name, ',' order by name) from storage.objects;
select 'raw', count(*) from work_log_raw;
select 'clients', count(*) from clients;
select 'walkers', count(*) from project_walkers;
select 'window_brain', count(*) from window_brain;
select 'my_ids', count(*) from public.my_project_ids();
select 'walk_ids', string_agg(x::text, ',') from public.walker_project_ids() x;

