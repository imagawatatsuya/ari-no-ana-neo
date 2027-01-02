begin;
set local lock_timeout='5s';
do $$ begin if public.editorial_schema_ready_v20() is not true then raise exception 'Check v20'; end if; end $$;

-- A deleted UUIDv8 slot can return at the same revision. Compare the previous
-- randomized encrypted label under the existing FOR UPDATE lock. Never publish it.
do $$ declare def text; needle text := 'if expected_revision is distinct from d.revision then';
begin
 def:=pg_get_functiondef('public.admin_draft_action(text,uuid,integer,text,text,uuid,integer,jsonb)'::regprocedure);
 if array_length(string_to_array(def,needle),1) is distinct from 2 then raise exception 'Unexpected draft function'; end if;
 execute replace(def,needle,$guard$
 if substr(d.id::text,15,1)='8' then
  if (publication->>'expectedCopyLabel') is distinct from d.label_ciphertext then
   raise exception using errcode='40001', message='revision_conflict';
  end if;
  publication:=publication-'expectedCopyLabel';
 end if;
 $guard$||needle);
 def:=pg_get_functiondef('private.security_fingerprint()'::regprocedure);
 if array_length(string_to_array(def,'''editorial_schema_ready_v20'''),1) is distinct from 2 then raise exception 'Unexpected fingerprint'; end if;
 execute replace(def,'''editorial_schema_ready_v20''','''editorial_schema_ready_v20'',''editorial_schema_ready_v21''');
end $$;

insert into private.app_migrations(version) values ('20270105000000_copy_guard');
create or replace function public.security_health() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline where version='20270105000000_copy_guard'),false)
 and exists(select from private.app_migrations where version='20270105000000_copy_guard');
$$;
create function public.editorial_schema_ready_v21() returns boolean language sql stable security definer set search_path='' as $$
 select public.editorial_schema_ready_v20() and exists(select from private.app_migrations where version='20270105000000_copy_guard');
$$;
revoke all on function public.editorial_schema_ready_v21() from public;
grant execute on function public.editorial_schema_ready_v21() to anon,authenticated;
insert into private.security_baseline(version,fingerprint) values ('20270105000000_copy_guard',private.security_fingerprint());
do $$ begin if public.editorial_schema_ready_v21() is not true then raise exception 'Readiness failed';end if;end $$;
notify pgrst,'reload schema';
commit;
