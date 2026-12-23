begin;
do $$ begin
 if not public.security_health() then raise exception 'Security baseline mismatch'; end if;
end $$;

-- Reject legacy direct editorial writes from API clients.
create function private.guard_editorial_update() returns trigger
language plpgsql set search_path = '' as $$
begin
 if current_user in ('authenticated','anon') and
  row(new.title,new.body,new.author,new.description,new.author_message,new.author_indent_mode)
  is distinct from row(old.title,old.body,old.author,old.description,old.author_message,old.author_indent_mode)
 then raise insufficient_privilege; end if;
 return new;
end $$;
revoke all on function private.guard_editorial_update() from public, anon, authenticated;
create trigger guard_editorial_update before update on public.novels
 for each row execute function private.guard_editorial_update();

-- Compare only editorial fields. Views and comments can change independently.
create function public.admin_novel_mutate(
 target_id text, operation text, expected jsonb default null, patch jsonb default null
) returns boolean language plpgsql security definer set search_path = '' as $$
declare n public.novels%rowtype; snapshot jsonb;
begin
 perform draft_internal.require_admin();
 if operation = 'bulk_hide' then
  if jsonb_typeof(patch->'ids') is distinct from 'array'
    or jsonb_typeof(patch->'value') is distinct from 'boolean' then raise invalid_parameter_value; end if;
  if jsonb_array_length(patch->'ids') not between 1 and 100 then raise invalid_parameter_value; end if;
  perform id from public.novels where id in (select jsonb_array_elements_text(patch->'ids')) order by id for update;
  if (select count(*) from public.novels where id in (select jsonb_array_elements_text(patch->'ids')))
    <> jsonb_array_length(patch->'ids') then raise exception using errcode='40001', message='not_found'; end if;
  update public.novels set is_hidden=(patch->>'value')::boolean
   where id in (select jsonb_array_elements_text(patch->'ids'));
  return true;
 end if;
 select * into n from public.novels where id=target_id for update;
 if not found then raise exception using errcode='40001', message='not_found'; end if;
 if operation = 'edit' then
  snapshot := jsonb_build_object('title',n.title,'body',n.body,'author',n.author,
   'description',coalesce(n.description,''),'authorMessage',coalesce(n.author_message,''));
  if expected is distinct from snapshot then
   raise exception using errcode='40001', message='publication_conflict';
  end if;
  if coalesce(length(btrim(patch->>'title')),0) not between 1 and 200
    or coalesce(length(btrim(patch->>'body')),0) not between 1 and 100000
    or coalesce(length(patch->>'author'),0) not between 1 and 100
    or coalesce(length(patch->>'description'),0)>500
    or coalesce(length(patch->>'authorMessage'),0)>500 then raise invalid_parameter_value; end if;
  update public.novels set title=patch->>'title', body=patch->>'body',
   author=patch->>'author', description=nullif(patch->>'description',''),
   author_message=nullif(patch->>'authorMessage','') where id=target_id;
 elsif operation = 'delete' then
  delete from public.comments where novel_id=target_id;
  delete from public.novels where id=target_id;
 elsif operation = 'hide' then
  if jsonb_typeof(patch->'value') is distinct from 'boolean' then raise invalid_parameter_value; end if;
  update public.novels set is_hidden=(patch->>'value')::boolean where id=target_id;
 elsif operation = 'ryuseigai' then
  if jsonb_typeof(patch->'value') is distinct from 'boolean' then raise invalid_parameter_value; end if;
  update public.novels set is_ryuseigai=(patch->>'value')::boolean where id=target_id;
 else raise invalid_parameter_value;
 end if;
 return true;
end $$;
revoke all on function public.admin_novel_mutate(text,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.admin_novel_mutate(text,text,jsonb,jsonb) to authenticated;
do $$
declare definition text;
begin
 select pg_get_functiondef('private.security_fingerprint()'::regprocedure) into definition;
 if position('''admin_draft_action''' in definition)=0 then raise exception 'Unexpected fingerprint'; end if;
 definition := replace(definition, 'p.proname = ''admin_draft_action''', 'p.proname in (''admin_draft_action'',''admin_novel_mutate'')');
 definition := replace(definition, '''guard_public_post''', '''guard_public_post'',''guard_editorial_update''');
 execute definition;
end $$;
insert into private.app_migrations(version) values ('20261223000000_safe_admin_mutations');
insert into private.security_baseline(version,fingerprint)
 values ('20261223000000_safe_admin_mutations',private.security_fingerprint());
create or replace function public.security_health() returns boolean
language sql stable security definer set search_path = '' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline
  where version='20261223000000_safe_admin_mutations'),false)
  and exists(select 1 from private.app_migrations where version='20261223000000_safe_admin_mutations');
$$;
update private.security_baseline set fingerprint=private.security_fingerprint()
 where version='20261223000000_safe_admin_mutations';
notify pgrst, 'reload schema';
commit;
