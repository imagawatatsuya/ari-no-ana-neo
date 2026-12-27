begin;
set local lock_timeout='5s';
do $$ begin
 if public.editorial_schema_ready_v14() is not true then raise exception 'Unexpected baseline'; end if;
end $$;
alter table public.novels add column revision bigint not null default 1,
 add column trashed_at timestamptz,
 add constraint trash_hidden check (trashed_at is null or is_hidden);
revoke update,delete,truncate on public.novels,public.comments from public,anon,authenticated;
create table draft_internal.article_events(
 owner_id uuid not null, operation_id uuid not null, novel_id text not null,
 previous_revision bigint not null, previous_hidden boolean not null, previous_archive boolean not null,
 action text not null, created_at timestamptz not null default now(),
 primary key(owner_id,operation_id,novel_id)
);
alter table draft_internal.article_events enable row level security;
revoke all on draft_internal.article_events from public,anon,authenticated;

create function private.article_version() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
  if new.trashed_at is not null or new.revision<>1 then raise invalid_parameter_value; end if;
 else
  new.revision := old.revision;
  if (to_jsonb(old)-'view_count') is distinct from (to_jsonb(new)-'view_count') then
   new.revision := old.revision+1;
  end if;
 end if;
 return new;
end $$;
revoke all on function private.article_version() from public,anon,authenticated;
create trigger version_article before insert or update on public.novels for each row execute function private.article_version();
-- A trashed work is never a reader resource, even in an admin session.
create policy exclude_trash on public.novels as restrictive for select to anon,authenticated using (trashed_at is null);
create function private.comment_available() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.novels where id=new.novel_id and not is_hidden and not is_ryuseigai and trashed_at is null for share;
 if not found then raise insufficient_privilege; end if;
 return new;
end $$;
revoke all on function private.comment_available() from public,anon,authenticated;
create trigger comment_available before insert on public.comments for each row execute function private.comment_available();

create function public.admin_article_page(start_at integer, requested text[] default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform draft_internal.require_admin();
 if start_at is null or start_at<0 or (requested is not null and cardinality(requested) not between 1 and 25)
 then raise invalid_parameter_value; end if;
 return (select jsonb_build_object('total',(select count(*) from public.novels),
  'items',coalesce(jsonb_agg(to_jsonb(s) order by s.date desc,s.id),'[]'::jsonb)) from (
   select n.id,n.title,n.author,n.date,n.is_hidden,n.is_ryuseigai,n.view_count,n.revision,n.trashed_at,
    (select count(*) from public.comments c where c.novel_id=n.id) comment_count,
    case when requested is not null then n.body end body,
    case when requested is not null then n.description end description,
    case when requested is not null then n.author_message end author_message,
    case when requested is not null then n.author_indent_mode end author_indent_mode
   from public.novels n where requested is null or n.id=any(requested)
   order by n.date desc,n.id limit 500 offset start_at
  ) s);
end $$;
revoke all on function public.admin_article_page(integer,text[]) from public,anon,authenticated;
grant execute on function public.admin_article_page(integer,text[]) to authenticated;

create or replace function public.admin_novel_mutate(target_id text, operation text,
 expected jsonb default null, patch jsonb default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid := draft_internal.require_admin(); op uuid := (patch->>'op')::uuid;
 n public.novels%rowtype; item jsonb; affected integer := 0; v boolean;
begin
 if op is null or operation is null or operation not in ('trash','restore','hide','bulk_hide','ryuseigai')
   or jsonb_typeof(expected) is distinct from 'array' or jsonb_array_length(expected) not between 1 and 100
   or (operation<>'bulk_hide' and (jsonb_array_length(expected)<>1 or target_id is distinct from expected->0->>'id'))
 then raise invalid_parameter_value; end if;
 if operation in ('hide','bulk_hide','ryuseigai') then
  if jsonb_typeof(patch->'value') is distinct from 'boolean' then raise invalid_parameter_value; end if;
  v:=(patch->>'value')::boolean;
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
  insert into draft_internal.article_events(owner_id,operation_id,novel_id,previous_revision,previous_hidden,previous_archive,action)
   values(u,op,n.id,n.revision,n.is_hidden,n.is_ryuseigai,operation);
  update public.novels set
    trashed_at=case when operation='trash' then now() else null end,
    is_hidden=case when operation in ('restore','trash') then true when operation='ryuseigai' then n.is_hidden else v end,
    is_ryuseigai=case when operation='ryuseigai' then v else n.is_ryuseigai end
  where id=n.id;
  affected:=affected+1;
 end loop;
 if affected<>jsonb_array_length(expected) then raise exception using errcode='40001',message='publication_conflict'; end if;
 return true;
end $$;

do $$
declare def text; clause text:='if expected is distinct from snap then';
begin
 select pg_get_functiondef('public.admin_correct_novel(text,jsonb,jsonb,text,uuid,text)'::regprocedure) into def;
 if position(clause in def)=0 then raise exception 'Unexpected correction'; end if;
 execute replace(def,clause,$v$if n.trashed_at is not null or expected is distinct from (snap || jsonb_build_object('revision',n.revision)) then$v$);
 select pg_get_functiondef('private.security_fingerprint()'::regprocedure) into def;
 def:=replace(def,'''admin_novel_mutate''','''admin_novel_mutate'',''admin_article_page'',''editorial_schema_ready_v15''');
 def:=replace(def,'''guard_editorial_update''','''guard_editorial_update'',''article_version'',''comment_available''');
 def:=replace(def,'''correction_backups''','''correction_backups'',''article_events''');
 def:=replace(def,'''draft_internal.correction_backups''::regclass)', '''draft_internal.correction_backups''::regclass,''draft_internal.article_events''::regclass)');
 if position('article_events' in def)=0 or position('admin_article_page' in def)=0 or position('article_version' in def)=0 then raise exception 'Incomplete attestation'; end if;
 execute def;
end $$;
insert into private.app_migrations(version) values ('20261230000000_editorial_guardrails');
create or replace function public.security_health() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline
  where version='20261230000000_editorial_guardrails'),false)
  and exists(select from private.app_migrations where version='20261230000000_editorial_guardrails');
$$;
create function public.editorial_schema_ready_v15() returns boolean
language sql stable security definer set search_path='' as $$
 select public.editorial_schema_ready_v14()
 and not has_table_privilege('authenticated','public.novels','update,delete')
 and not has_table_privilege('authenticated','public.comments','update,delete')
 and not has_table_privilege('authenticated','draft_internal.article_events','select,insert,update,delete')
 and not has_function_privilege('anon','public.admin_article_page(integer,text[])','execute')
 and exists(select from pg_catalog.pg_class where oid='draft_internal.article_events'::regclass and relrowsecurity)
$$;
revoke all on function public.editorial_schema_ready_v15() from public,anon,authenticated;
grant execute on function public.editorial_schema_ready_v15() to anon,authenticated;
insert into private.security_baseline(version,fingerprint)
 values ('20261230000000_editorial_guardrails',private.security_fingerprint());
do $$ begin
 if public.editorial_schema_ready_v15() is not true then raise exception 'Readiness failed'; end if;
end $$;
notify pgrst,'reload schema';
commit;
