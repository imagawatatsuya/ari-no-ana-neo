begin;
do $$ begin
 if not public.security_health() then raise exception 'Existing security baseline failed'; end if;
end $$;
create schema if not exists draft_internal;
revoke all on schema draft_internal from public, anon, authenticated;
create table draft_internal.drafts (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null,
 revision integer not null default 1, ciphertext text not null,
 label_ciphertext text not null, updated_at timestamptz not null default now(),
 trashed_at timestamptz, published_id text, base_token text
);
create table draft_internal.revisions (
 draft_id uuid not null references draft_internal.drafts(id) on delete cascade,
 revision integer not null, ciphertext text not null, label_ciphertext text not null,
 saved_at timestamptz not null default now(), primary key(draft_id, revision)
);
create table draft_internal.operations (
 owner_id uuid not null, operation_id uuid not null, draft_id uuid not null,
 novel_id text not null, primary key(owner_id,operation_id)
);
create table draft_internal.key_checks (owner_id uuid primary key, ciphertext text not null);
alter table draft_internal.key_checks enable row level security;
alter table draft_internal.drafts enable row level security;
alter table draft_internal.revisions enable row level security;
alter table draft_internal.operations enable row level security;
revoke all on all tables in schema draft_internal from public, anon, authenticated;

-- All access passes through the checked RPC. Session existence is checked on
-- each operation so a signed-out token cannot continue to access drafts.
create function draft_internal.require_admin() returns uuid
language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); sid uuid;
begin
 if u is null or not exists(select 1 from public.admin_users where user_id=u) then
  raise insufficient_privilege;
 end if;
 begin sid := (auth.jwt()->>'session_id')::uuid;
 exception when invalid_text_representation then raise insufficient_privilege; end;
 if sid is null or not exists(select 1 from auth.sessions where id=sid and user_id=u) then
  raise insufficient_privilege;
 end if;
 return u;
end $$;
revoke all on function draft_internal.require_admin() from public, anon, authenticated;

create function public.admin_draft_action(
 action text, draft_id uuid default null, expected_revision integer default null,
 encrypted_body text default null, encrypted_label text default null,
 operation_id uuid default null, restore_revision integer default null, publication jsonb default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; d draft_internal.drafts; result jsonb; new_id uuid;
begin
 u := draft_internal.require_admin();
 if action = 'key_check' then
  select jsonb_build_object('ciphertext',ciphertext) into result from draft_internal.key_checks where owner_id=u;
  return result;
 end if;
 if action = 'key_register' then
  if encrypted_body is null or length(encrypted_body) not between 20 and 16000 then raise invalid_parameter_value; end if;
  if not exists(select 1 from jsonb_array_elements(coalesce(auth.jwt()->'amr','[]'::jsonb)) a
    where a->>'method'='password' and (a->>'timestamp') ~ '^[0-9]{1,12}$'
      and (a->>'timestamp')::numeric between extract(epoch from now())-300 and extract(epoch from now())+30)
   and not exists(select 1 from draft_internal.key_checks where owner_id=u)
   then raise exception using errcode='42501', message='reauth_required'; end if;
  insert into draft_internal.key_checks values(u,encrypted_body) on conflict do nothing;
  select jsonb_build_object('ciphertext',ciphertext) into result from draft_internal.key_checks where owner_id=u;
  return result;
 end if;
 if action = 'list' then
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'revision',revision,
   'label',label_ciphertext,'updatedAt',updated_at,'trashedAt',trashed_at,
   'publishedId',published_id) order by updated_at desc),'[]'::jsonb)
   into result from draft_internal.drafts where owner_id=u;
  return result;
 end if;
 if action = 'result' then
  select jsonb_build_object('novelId',novel_id) into result from draft_internal.operations
   where operations.owner_id=u and operations.operation_id=admin_draft_action.operation_id;
  return result;
 end if;
 if action = 'create' then
  if not exists(select 1 from draft_internal.key_checks where owner_id=u) then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text, 419));
  if (select count(*) from draft_internal.drafts where owner_id=u) >= 100 then
   raise exception using errcode='54000', message='draft_limit';
  end if;
  if encrypted_body is null or encrypted_label is null or
    length(encrypted_body)>2000000 or length(encrypted_label)>16000 or
    length(encrypted_body)<20 or length(encrypted_label)<20 then raise invalid_parameter_value; end if;
  insert into draft_internal.drafts(id,owner_id,ciphertext,label_ciphertext)
   values(coalesce(draft_id,gen_random_uuid()),u,encrypted_body,encrypted_label) returning * into d;
  insert into draft_internal.revisions values(d.id,d.revision,d.ciphertext,d.label_ciphertext,now());
  return jsonb_build_object('id',d.id,'revision',d.revision);
 end if;
 select * into d from draft_internal.drafts where id=draft_id and owner_id=u for update;
 if not found then raise insufficient_privilege; end if;
 if draft_internal.require_admin() is distinct from u then raise insufficient_privilege; end if;
 if action = 'get' then
  return jsonb_build_object('id',d.id,'revision',d.revision,'body',d.ciphertext,
   'label',d.label_ciphertext,'trashedAt',d.trashed_at,'publishedId',d.published_id);
 elsif action = 'history' then
  select coalesce(jsonb_agg(jsonb_build_object('revision',revision,'savedAt',saved_at)
   order by revision desc),'[]'::jsonb) into result from draft_internal.revisions
   where revisions.draft_id=d.id;
  return result;
 elsif action = 'revision' then
  select jsonb_build_object('body',ciphertext,'label',label_ciphertext)
   into result from draft_internal.revisions where revisions.draft_id=d.id and revision=restore_revision;
  if result is null then raise insufficient_privilege; end if;
  return result;
 end if;
 if expected_revision is distinct from d.revision then
  raise exception using errcode='40001', message='revision_conflict';
 end if;
 if action = 'publish' then
  if operation_id is null or publication is null or d.trashed_at is not null then raise invalid_parameter_value; end if;
  if not exists(select 1 from jsonb_array_elements(coalesce(auth.jwt()->'amr','[]'::jsonb)) a
    where a->>'method'='password' and (a->>'timestamp') ~ '^[0-9]{1,12}$'
     and (a->>'timestamp')::numeric between extract(epoch from now())-300 and extract(epoch from now())+30)
   then raise exception using errcode='42501', message='reauth_required'; end if;
  if coalesce(length(btrim(publication->>'title')),0) not between 1 and 200 or
     coalesce(length(btrim(publication->>'body')),0) not between 1 and 100000 or
     coalesce(length(publication->>'author'),0) not between 1 and 100 or
     coalesce(length(publication->>'description'),0)>500 or
     coalesce(length(publication->>'authorMessage'),0)>500 or
     coalesce(publication->>'authorIndentMode','') not in ('none','jisage','raw')
    then raise invalid_parameter_value; end if;
  if exists(select 1 from draft_internal.operations o where o.owner_id=u and o.operation_id=admin_draft_action.operation_id)
   then raise invalid_parameter_value; end if;
  if d.published_id is null then
   new_id := gen_random_uuid();
   insert into public.novels(id,title,body,author,description,author_message,author_indent_mode,date,view_count,is_hidden,is_ryuseigai)
    values(new_id::text,publication->>'title',publication->>'body',publication->>'author',
     nullif(publication->>'description',''),nullif(publication->>'authorMessage',''),
     publication->>'authorIndentMode',now(),0,false,false);
  else
   perform 1 from public.novels n where n.id=d.published_id for update;
   if draft_internal.require_admin() is distinct from u then raise insufficient_privilege; end if;
   if not found or d.base_token is distinct from
     (select md5(jsonb_build_array(n.title,n.body,n.author,n.description,n.author_message,n.author_indent_mode,n.is_hidden,n.is_ryuseigai)::text)
      from public.novels n where n.id=d.published_id and not n.is_hidden and not n.is_ryuseigai)
     then raise exception using errcode='40001', message='publication_conflict'; end if;
   new_id := d.published_id::uuid;
   update public.novels set title=publication->>'title',body=publication->>'body',author=publication->>'author',
    description=nullif(publication->>'description',''),author_message=nullif(publication->>'authorMessage',''),
    author_indent_mode=publication->>'authorIndentMode' where id=d.published_id;
  end if;
  update draft_internal.drafts set published_id=new_id::text,
   base_token=(select md5(jsonb_build_array(n.title,n.body,n.author,n.description,n.author_message,n.author_indent_mode,n.is_hidden,n.is_ryuseigai)::text)
    from public.novels n where n.id=new_id::text),
   revision=revision+1,updated_at=now() where id=d.id returning * into d;
  insert into draft_internal.operations values(u,operation_id,d.id,new_id::text);
  return jsonb_build_object('novelId',new_id::text,'revision',d.revision);
 elsif action = 'delete' then
  if d.trashed_at is null then raise invalid_parameter_value; end if;
  if not exists(select 1 from jsonb_array_elements(coalesce(auth.jwt()->'amr','[]'::jsonb)) a
    where a->>'method'='password' and (a->>'timestamp') ~ '^[0-9]{1,12}$'
      and (a->>'timestamp')::numeric between extract(epoch from now())-300 and extract(epoch from now())+30)
   then raise exception using errcode='42501', message='reauth_required'; end if;
  delete from draft_internal.drafts where id=d.id;
  return jsonb_build_object('deleted',true);
 elsif action in ('trash','restore') then
  update draft_internal.drafts set trashed_at=case when action='trash' then now() else null end,
    revision=revision+1, updated_at=now() where id=d.id returning * into d;
 elsif action in ('save','autosave') then
  if d.trashed_at is not null or encrypted_body is null or encrypted_label is null or
   length(encrypted_body) not between 20 and 2000000 or length(encrypted_label) not between 20 and 16000
   then raise invalid_parameter_value; end if;
  update draft_internal.drafts set ciphertext=encrypted_body,label_ciphertext=encrypted_label,
   revision=revision+1,updated_at=now() where id=d.id returning * into d;
 else raise invalid_parameter_value; end if;
 if action <> 'autosave' then
  insert into draft_internal.revisions values(d.id,d.revision,d.ciphertext,d.label_ciphertext,now());
 end if;
 delete from draft_internal.revisions where revisions.draft_id=d.id and revision not in
  (select revision from draft_internal.revisions r where r.draft_id=d.id order by revision desc limit 10);
 return jsonb_build_object('id',d.id,'revision',d.revision);
end $$;
revoke all on function public.admin_draft_action(text,uuid,integer,text,text,uuid,integer,jsonb) from public, anon;
grant execute on function public.admin_draft_action(text,uuid,integer,text,text,uuid,integer,jsonb) to authenticated;
-- Extend the existing catalog attestation to cover draft objects and grants.
do $$
declare definition text;
begin
 select pg_get_functiondef('private.security_fingerprint()'::regprocedure) into definition;
 if position('where (n.nspname = ''public''' in definition)=0 or
    position('where (n.nspname = ''private'' and p.proname' in definition)=0 or
    position('where n.nspname = ''private''' in definition)=0 then
   raise exception 'Unexpected security fingerprint definition';
 end if;
 definition := replace(definition, 'where (n.nspname = ''public''',
  'where (n.nspname = ''draft_internal'' and c.relname in (''drafts'',''revisions'',''operations'',''key_checks'')) or (n.nspname = ''public''');
 definition := replace(definition, 'where (n.nspname = ''private'' and p.proname',
  'where (n.nspname = ''draft_internal'' and p.proname = ''require_admin'') or (n.nspname = ''public'' and p.proname = ''admin_draft_action'') or (n.nspname = ''private'' and p.proname');
 definition := replace(definition, 'where n.nspname = ''private''',
  'where n.nspname in (''private'',''draft_internal'')');
 definition := replace(definition,
  '''public.admin_users''::regclass)',
  '''public.admin_users''::regclass,''draft_internal.drafts''::regclass,''draft_internal.revisions''::regclass,''draft_internal.operations''::regclass,''draft_internal.key_checks''::regclass)');
 definition := replace(definition,
  '''public.comments''::regclass)',
  '''public.comments''::regclass,''draft_internal.drafts''::regclass,''draft_internal.revisions''::regclass,''draft_internal.operations''::regclass,''draft_internal.key_checks''::regclass)');
 execute definition;
end $$;
insert into private.app_migrations(version) values ('20261222000000_admin_drafts');
insert into private.security_baseline(version,fingerprint)
 values ('20261222000000_admin_drafts',private.security_fingerprint());
create or replace function public.security_health() returns boolean
language sql stable security definer set search_path = '' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline
  where version='20261222000000_admin_drafts'),false)
  and exists(select 1 from private.app_migrations where version='20261222000000_admin_drafts');
$$;
-- The health function definition is itself fingerprinted.
update private.security_baseline set fingerprint=private.security_fingerprint()
 where version='20261222000000_admin_drafts';
notify pgrst, 'reload schema';
commit;
