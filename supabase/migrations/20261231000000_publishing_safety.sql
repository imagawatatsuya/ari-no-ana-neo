begin;
set local lock_timeout='5s';
do $$ begin
 if public.editorial_schema_ready_v15() is not true then raise exception 'Unexpected baseline'; end if;
end $$;

-- A signed token can outlive the session. Apply the same check to direct reads.
create function private.active_admin_session() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from auth.sessions s where s.user_id=auth.uid()
   and s.id::text=auth.jwt()->>'session_id')
$$;
revoke all on function private.active_admin_session() from public,anon,authenticated;
grant execute on function private.active_admin_session() to authenticated;
create policy active_session on public.admin_users as restrictive for select to authenticated
 using ((select private.active_admin_session()));

-- Owner's recent receipts, or all rows from one atomic operation. No manuscript fields.
create function public.admin_article_receipts(request_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=draft_internal.require_admin();
begin
 return (select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc,r.operation_id,r.novel_id),'[]'::jsonb)
  from (select operation_id,novel_id,action,created_at,previous_revision,previous_hidden,previous_archive
    from draft_internal.article_events where owner_id=u and (request_id is null or operation_id=request_id)
    order by created_at desc,operation_id,novel_id limit 100) r);
end $$;
revoke all on function public.admin_article_receipts(uuid) from public,anon,authenticated;
grant execute on function public.admin_article_receipts(uuid) to authenticated;

-- An operation number is single-use for the whole batch, including disjoint targets.
do $$
declare def text; marker text:='for n in select * from public.novels';
begin
 select pg_get_functiondef('public.admin_novel_mutate(text,text,jsonb,jsonb)'::regprocedure) into def;
 if position(marker in def)=0 then raise exception 'Unexpected mutation'; end if;
 execute replace(def,marker,$v$perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(u::text||op::text,0));
 if exists(select from draft_internal.article_events where owner_id=u and operation_id=op) then
  raise exception using errcode='40001',message='publication_conflict';
 end if;
 $v$||marker);
 select pg_get_functiondef('private.security_fingerprint()'::regprocedure) into def;
 def:=replace(def,'''editorial_schema_ready_v15''','''editorial_schema_ready_v15'',''admin_article_receipts'',''editorial_schema_ready_v16''');
 def:=replace(def,'''article_version''','''article_version'',''active_admin_session''');
 if position('admin_article_receipts' in def)=0 or position('active_admin_session' in def)=0 then raise exception 'Incomplete attestation'; end if;
 execute def;
end $$;
insert into private.app_migrations(version) values ('20261231000000_publishing_safety');
create or replace function public.security_health() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline
  where version='20261231000000_publishing_safety'),false)
  and exists(select from private.app_migrations where version='20261231000000_publishing_safety');
$$;
create function public.editorial_schema_ready_v16() returns boolean
language sql stable security definer set search_path='' as $$
 select public.editorial_schema_ready_v15()
 and not has_function_privilege('anon','public.admin_article_receipts(uuid)','execute')
 and has_function_privilege('authenticated','public.admin_article_receipts(uuid)','execute')
 and exists(select from pg_catalog.pg_policy where polrelid='public.admin_users'::regclass and polname='active_session' and not polpermissive)
$$;
revoke all on function public.editorial_schema_ready_v16() from public,anon,authenticated;
grant execute on function public.editorial_schema_ready_v16() to anon,authenticated;
insert into private.security_baseline(version,fingerprint)
 values ('20261231000000_publishing_safety',private.security_fingerprint());
do $$ begin
 if public.editorial_schema_ready_v16() is not true then raise exception 'Readiness failed'; end if;
end $$;
notify pgrst,'reload schema';
commit;
