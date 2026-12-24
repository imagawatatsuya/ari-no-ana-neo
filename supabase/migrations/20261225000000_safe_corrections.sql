begin;
do $$ begin
 if not public.security_health() then raise exception 'Security baseline mismatch'; end if;
end $$;
create table draft_internal.correction_backups (
 owner_id uuid not null, operation_id uuid not null, novel_id text not null,
 ciphertext text not null, created_at timestamptz not null default now(),
 primary key(owner_id, operation_id)
);
alter table draft_internal.correction_backups enable row level security;
revoke all on draft_internal.correction_backups from public, anon, authenticated;

-- The backup is encrypted in the browser. Compare the full editorial snapshot
-- while holding the row lock, including visibility flags.
create function public.admin_correct_novel(target_id text, expected jsonb, patch jsonb,
 backup text, operation_id uuid, action text default 'apply')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid; n public.novels%rowtype; snap jsonb; prior draft_internal.correction_backups%rowtype;
begin
 u := draft_internal.require_admin();
 if action='list' then
  if target_id is null or target_id !~ '^[0-9]{1,6}$' then raise invalid_parameter_value; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',b.novel_id,'op',b.operation_id,'date',b.created_at)
    order by b.created_at desc,b.operation_id), '[]'::jsonb)
   from (select * from draft_internal.correction_backups where owner_id=u
     order by created_at desc,operation_id limit 100 offset target_id::integer) b);
 end if;
 if operation_id is null then raise invalid_parameter_value; end if;
 -- Serialize retries for this owner and operation before checking the result.
 perform pg_advisory_xact_lock(hashtextextended(u::text || ':' || operation_id::text, 817));
 select * into prior from draft_internal.correction_backups b
  where b.owner_id=u and b.operation_id=admin_correct_novel.operation_id;
 if action='result' then
  if found and prior.novel_id=target_id then return jsonb_build_object('done',true); end if;
  return jsonb_build_object('done',false);
 end if;
 if action='restore' then
  if not exists(select 1 from jsonb_array_elements(coalesce(auth.jwt()->'amr','[]'::jsonb)) a
   where a->>'method'='password' and (a->>'timestamp') ~ '^[0-9]{1,12}$'
    and (a->>'timestamp')::numeric between extract(epoch from now())-300 and extract(epoch from now())+30)
   then raise exception using errcode='42501', message='reauth_required'; end if;
  if not found or prior.novel_id<>target_id then raise insufficient_privilege; end if;
  return jsonb_build_object('ciphertext',prior.ciphertext);
 end if;
 if action<>'apply' or operation_id is null then raise invalid_parameter_value; end if;
 if found then
  if prior.novel_id<>target_id then raise invalid_parameter_value; end if;
  return jsonb_build_object('done',true);
 end if;
 if not exists(select 1 from jsonb_array_elements(coalesce(auth.jwt()->'amr','[]'::jsonb)) a
   where a->>'method'='password' and (a->>'timestamp') ~ '^[0-9]{1,12}$'
    and (a->>'timestamp')::numeric between extract(epoch from now())-300 and extract(epoch from now())+30)
   then raise exception using errcode='42501', message='reauth_required'; end if;
 if backup is null or length(backup) not between 20 and 2000000 or
    coalesce(length(btrim(patch->>'body')),0) not between 1 and 100000 or
    coalesce(length(btrim(patch->>'title')),0) not between 1 and 200 or
    coalesce(length(patch->>'author'),0) not between 1 and 100 or
    coalesce(length(patch->>'description'),0)>500 or
    coalesce(length(patch->>'authorMessage'),0)>500 or
    coalesce(patch->>'authorIndentMode','') not in ('none','jisage','raw') then
   raise invalid_parameter_value;
 end if;
 select * into n from public.novels where id=target_id for update;
 if not found then raise exception using errcode='40001', message='publication_conflict'; end if;
 snap := jsonb_build_object('title',n.title,'body',n.body,'author',n.author,
  'description',coalesce(n.description,''),'authorMessage',coalesce(n.author_message,''),
  'authorIndentMode',coalesce(n.author_indent_mode,'raw'),'isHidden',n.is_hidden,'isRyuseigai',n.is_ryuseigai);
 if expected is distinct from snap then raise exception using errcode='40001', message='publication_conflict'; end if;
 insert into draft_internal.correction_backups(owner_id,operation_id,novel_id,ciphertext)
 values(u,operation_id,target_id,backup);
 update public.novels set title=patch->>'title',body=patch->>'body',author=patch->>'author',
  description=nullif(patch->>'description',''),author_message=nullif(patch->>'authorMessage',''),
  author_indent_mode=patch->>'authorIndentMode' where id=target_id;
 return jsonb_build_object('done',true);
end $$;
revoke all on function public.admin_correct_novel(text,jsonb,jsonb,text,uuid,text) from public,anon,authenticated;
grant execute on function public.admin_correct_novel(text,jsonb,jsonb,text,uuid,text) to authenticated;
do $$
declare definition text;
begin
 select pg_get_functiondef('private.security_fingerprint()'::regprocedure) into definition;
 if position('''admin_novel_mutate''' in definition)=0 then raise exception 'Unexpected fingerprint'; end if;
 definition := replace(definition, '''admin_novel_mutate''', '''admin_novel_mutate'',''admin_correct_novel''');
 definition := replace(definition, '''key_checks''))', '''key_checks'',''correction_backups''))');
 definition := replace(definition, '''draft_internal.key_checks''::regclass)', '''draft_internal.key_checks''::regclass,''draft_internal.correction_backups''::regclass)');
 execute definition;
end $$;
insert into private.app_migrations(version) values ('20261225000000_safe_corrections');
insert into private.security_baseline(version,fingerprint)
 values ('20261225000000_safe_corrections',private.security_fingerprint());
create or replace function public.security_health() returns boolean
language sql stable security definer set search_path = '' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline
  where version='20261225000000_safe_corrections'),false)
  and exists(select 1 from private.app_migrations where version='20261225000000_safe_corrections');
$$;
update private.security_baseline set fingerprint=private.security_fingerprint()
 where version='20261225000000_safe_corrections';
notify pgrst, 'reload schema';
commit;
