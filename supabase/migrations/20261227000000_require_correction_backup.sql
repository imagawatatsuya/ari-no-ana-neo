begin;
do $$ begin
 if not public.correction_schema_ready() then raise exception 'Security baseline mismatch'; end if;
end $$;

-- Updating a published article from a draft would bypass the correction backup.
-- Keep new draft publications available and direct existing updates to the editor.
do $$
declare definition text; old_clause text := 'perform 1 from public.novels n where n.id=d.published_id for update;';
begin
 select pg_get_functiondef('public.admin_draft_action(text,uuid,integer,text,text,uuid,integer,jsonb)'::regprocedure) into definition;
 if position(old_clause in definition)=0 then raise exception 'Unexpected draft publication function'; end if;
 definition := replace(definition, old_clause, 'raise exception using errcode=''42501'', message=''correction_editor_required''; ' || old_clause);
 execute definition;
end $$;

-- The older mutation endpoint still serves visibility and deletion operations.
-- Editorial changes must use admin_correct_novel so a backup is committed atomically.
do $$
declare definition text; old_clause text := 'if operation = ''edit'' then';
begin
 select pg_get_functiondef('public.admin_novel_mutate(text,text,jsonb,jsonb)'::regprocedure) into definition;
 if position(old_clause in definition)=0 then raise exception 'Unexpected mutation function'; end if;
 definition := replace(definition, old_clause, old_clause || ' raise insufficient_privilege;');
 execute definition;
end $$;

insert into private.app_migrations(version) values ('20261227000000_require_correction_backup');
create or replace function public.security_health() returns boolean
language sql stable security definer set search_path = '' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline
  where version='20261227000000_require_correction_backup'),false)
  and exists(select 1 from private.app_migrations where version='20261227000000_require_correction_backup');
$$;
create or replace function public.correction_schema_ready() returns boolean
language sql stable security definer set search_path = '' as $$
 select public.security_health() and exists(select 1 from private.app_migrations
  where version='20261227000000_require_correction_backup');
$$;
insert into private.security_baseline(version,fingerprint)
 values ('20261227000000_require_correction_backup',private.security_fingerprint());
notify pgrst, 'reload schema';
commit;
