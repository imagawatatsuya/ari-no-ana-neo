begin;
set local lock_timeout='5s';
do $$ begin
 if public.editorial_schema_ready_v16() is not true or public.security_health() is not true then raise exception 'Unexpected baseline'; end if;
end $$;
alter table draft_internal.article_events
 add column after_revision bigint, add column after_hidden boolean, add column after_archive boolean,
 add column after_trash boolean, add column batch_size integer,
 add constraint complete_receipt check (
   num_nonnulls(after_revision,after_hidden,after_archive,after_trash,batch_size)=0 or
   (num_nonnulls(after_revision,after_hidden,after_archive,after_trash,batch_size)=5
    and batch_size between 1 and 100 and after_revision between previous_revision and previous_revision+1
    and (not after_trash or after_hidden)));
create index receipt_order on draft_internal.article_events(owner_id,created_at desc,operation_id desc);

create or replace function public.admin_novel_mutate(target_id text, operation text,
 expected jsonb default null, patch jsonb default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid := draft_internal.require_admin(); op uuid := (patch->>'op')::uuid;
 n public.novels%rowtype; item jsonb; affected integer := 0; v boolean; final public.novels%rowtype;
begin
 if op is null or operation is null or operation not in ('trash','restore','hide','bulk_hide','ryuseigai')
   or jsonb_typeof(expected) is distinct from 'array' or jsonb_array_length(expected) not between 1 and 100
   or (operation<>'bulk_hide' and (jsonb_array_length(expected)<>1 or target_id is distinct from expected->0->>'id'))
 then raise invalid_parameter_value; end if;
 if operation in ('hide','bulk_hide','ryuseigai') then
  if jsonb_typeof(patch->'value') is distinct from 'boolean' then raise invalid_parameter_value; end if;
  v:=(patch->>'value')::boolean;
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(u::text||op::text,0));
 if exists(select from draft_internal.article_events where owner_id=u and operation_id=op) then
  raise exception using errcode='40001',message='publication_conflict';
 end if;
 for n in select * from public.novels where id in (select x->>'id' from jsonb_array_elements(expected) x)
   order by id for update loop
  select x into item from jsonb_array_elements(expected) x where x->>'id'=n.id;
  if (item->>'revision')::bigint is distinct from n.revision
    or (item->>'hidden')::boolean is distinct from n.is_hidden
    or (item->>'archive')::boolean is distinct from n.is_ryuseigai
    or (operation='restore')<>(n.trashed_at is not null)
    or (operation='trash' and (item->>'comments')::bigint is distinct from
       (select count(*) from public.comments where novel_id=n.id))
  then raise exception using errcode='40001',message='publication_conflict'; end if;
  update public.novels set
    trashed_at=case when operation='trash' then now() else null end,
    is_hidden=case when operation in ('restore','trash') then true when operation='ryuseigai' then n.is_hidden else v end,
    is_ryuseigai=case when operation='ryuseigai' then v else n.is_ryuseigai end
  where id=n.id returning * into strict final;
  insert into draft_internal.article_events(owner_id,operation_id,novel_id,previous_revision,previous_hidden,previous_archive,action,
    after_revision,after_hidden,after_archive,after_trash,batch_size)
  values(u,op,n.id,n.revision,n.is_hidden,n.is_ryuseigai,operation,
    final.revision,final.is_hidden,final.is_ryuseigai,final.trashed_at is not null,jsonb_array_length(expected));
  affected:=affected+1;
 end loop;
 if affected<>jsonb_array_length(expected) then raise exception using errcode='40001',message='publication_conflict'; end if;
 return true;
end $$;

-- Keyset pagination over operations, never individual rows. The old RPC stays available.
create function public.admin_receipt_page(request_id uuid default null, before_time timestamptz default null, before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=draft_internal.require_admin();
begin
 if (before_time is null)<>(before_id is null) then raise invalid_parameter_value; end if;
 return (with ops as (
  select distinct created_at,operation_id from draft_internal.article_events
  where owner_id=u and (request_id is null or operation_id=request_id)
   and (before_time is null or (created_at,operation_id)<(before_time,before_id))
  order by created_at desc,operation_id desc limit 10
 ), entries as (
  select operation_id,novel_id,action,created_at,previous_revision,previous_hidden,previous_archive,
   after_revision,after_hidden,after_archive,after_trash,batch_size
  from draft_internal.article_events join ops using(created_at,operation_id) where owner_id=u
 )
 select coalesce(jsonb_agg(to_jsonb(e) order by created_at desc,operation_id desc,novel_id),'[]'::jsonb) from entries e);
end $$;
revoke all on function public.admin_receipt_page(uuid,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.admin_receipt_page(uuid,timestamptz,uuid) to authenticated;
do $$
declare def text;
begin
 select pg_get_functiondef('private.security_fingerprint()'::regprocedure) into def;
 def:=replace(def,'''editorial_schema_ready_v16''','''editorial_schema_ready_v16'',''admin_receipt_page'',''editorial_schema_ready_v17''');
 if position('admin_receipt_page' in def)=0 then raise exception 'Incomplete attestation'; end if;
 execute def;
end $$;
insert into private.app_migrations(version) values ('20270101000000_receipt_integrity');
create or replace function public.security_health() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline
  where version='20270101000000_receipt_integrity'),false)
  and exists(select from private.app_migrations where version='20270101000000_receipt_integrity');
$$;
create function public.editorial_schema_ready_v17() returns boolean
language sql stable security definer set search_path='' as $$
 select public.editorial_schema_ready_v16()
 and not has_function_privilege('anon','public.admin_receipt_page(uuid,timestamptz,uuid)','execute')
 and has_function_privilege('authenticated','public.admin_receipt_page(uuid,timestamptz,uuid)','execute')
 and exists(select from pg_catalog.pg_policy where polrelid='public.admin_users'::regclass and polname='active_session' and not polpermissive)
$$;
revoke all on function public.editorial_schema_ready_v17() from public,anon,authenticated;
grant execute on function public.editorial_schema_ready_v17() to anon,authenticated;
insert into private.security_baseline(version,fingerprint)
 values ('20270101000000_receipt_integrity',private.security_fingerprint());
do $$ begin
 if public.editorial_schema_ready_v17() is not true then raise exception 'Readiness failed'; end if;
end $$;
notify pgrst,'reload schema';
commit;
