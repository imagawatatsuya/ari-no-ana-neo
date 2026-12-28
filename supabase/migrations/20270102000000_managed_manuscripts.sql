begin;
do $$ begin
 if public.editorial_schema_ready_v17() is not true or public.security_health() is not true then raise exception 'Unexpected baseline'; end if;
 if to_regclass('vault.decrypted_secrets') is null then raise exception 'Vault required'; end if;
end $$;

-- No raw keys in application tables. Provision explicitly, with independent recovery escrow.
create table draft_internal.keyring (
 owner_id uuid primary key, secret_id uuid unique not null, wrapped text not null,
 digest bytea not null, check(octet_length(digest)=32 and length(wrapped)>128)
);
create table draft_internal.legacy_copies (
 owner_id uuid not null, kind text not null, source_id uuid not null, original jsonb not null,
 primary key(owner_id,kind,source_id)
);
alter table draft_internal.keyring enable row level security;
alter table draft_internal.legacy_copies enable row level security;
revoke all on draft_internal.keyring,draft_internal.legacy_copies from public,anon,authenticated;

create function public.admin_manuscript_key() returns text
language plpgsql security definer set search_path='' as $$
declare u uuid:=draft_internal.require_admin(); k text;
begin
 perform set_config('response.headers','[{"Cache-Control":"private, no-store"}]',true);
 select s.decrypted_secret into strict k from draft_internal.keyring r
 join vault.decrypted_secrets s on s.id=r.secret_id
 where r.owner_id=u and r.digest=sha256(convert_to(s.decrypted_secret,'UTF8'));
 if k is null or length(k)<>64 or draft_internal.require_admin() is distinct from u then raise insufficient_privilege; end if;
 return k;
end $$;
revoke all on function public.admin_manuscript_key() from public,anon,authenticated;
grant execute on function public.admin_manuscript_key() to authenticated;

-- Block obsolete clients from writing old-key material after cutover.
do $$ declare def text; begin
 select pg_get_functiondef('public.admin_draft_action(text,uuid,integer,text,text,uuid,integer,jsonb)'::regprocedure) into def;
 def:=replace(def,'if action = ''key_check'' then',$v$
 if action='key_check' then return null; end if;
 if action='key_register' then raise insufficient_privilege; end if;
 if action in ('create','save','autosave') then
   perform public.admin_manuscript_key();
   if coalesce(encrypted_body,'') not like 'ari2:-----BEGIN PGP MESSAGE-----%'
      or coalesce(encrypted_label,'') not like 'ari2:-----BEGIN PGP MESSAGE-----%' then raise invalid_parameter_value; end if;
 end if;
 if action='key_check' then$v$);
 def:=replace(def,'if expected_revision is distinct from d.revision then',$v$
 if d.ciphertext not like 'ari2:%' then raise insufficient_privilege; end if;
 if expected_revision is distinct from d.revision then$v$);
 if position('perform public.admin_manuscript_key' in def)=0 or position('d.ciphertext not like' in def)=0 then raise exception 'Unexpected draft function'; end if;
 execute def;
 select pg_get_functiondef('public.admin_correct_novel(text,jsonb,jsonb,text,uuid,text)'::regprocedure) into def;
 def:=replace(def,'if backup is null or length(backup)', $v$perform public.admin_manuscript_key();
 if backup not like 'ari2:-----BEGIN PGP MESSAGE-----%' or backup is null or length(backup)$v$);
 if position('perform public.admin_manuscript_key' in def)=0 then raise exception 'Unexpected correction function'; end if;
 execute def;
 select pg_get_functiondef('private.security_fingerprint()'::regprocedure) into def;
 def:=replace(def,'''editorial_schema_ready_v17''','''editorial_schema_ready_v17'',''admin_manuscript_key'',''editorial_schema_ready_v18''');
 def:=replace(def,'''article_events''','''article_events'',''keyring'',''legacy_copies''');
 def:=replace(def,'''draft_internal.article_events''::regclass)', '''draft_internal.article_events''::regclass,''draft_internal.keyring''::regclass,''draft_internal.legacy_copies''::regclass)');
 if position('admin_manuscript_key' in def)=0 or position('legacy_copies' in def)=0 then raise exception 'Incomplete attestation'; end if;
 execute def;
end $$;
insert into private.app_migrations(version) values ('20270102000000_managed_manuscripts');
create or replace function public.security_health() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline
  where version='20270102000000_managed_manuscripts'),false)
  and exists(select from private.app_migrations where version='20270102000000_managed_manuscripts');
$$;
create function public.editorial_schema_ready_v18() returns boolean
language sql stable security definer set search_path='' as $$
 select public.editorial_schema_ready_v17()
 and not exists(select from (values ('anon'),('authenticated')) roles(r)
   where has_table_privilege(r,'draft_internal.keyring','select,insert,update,delete')
      or has_table_privilege(r,'draft_internal.legacy_copies','select,insert,update,delete')
      or has_table_privilege(r,'vault.decrypted_secrets','select'))
 and not has_function_privilege('anon','public.admin_manuscript_key()','execute')
 and has_function_privilege('authenticated','public.admin_manuscript_key()','execute')
 and (select count(*)=2 from pg_class where oid in ('draft_internal.keyring'::regclass,'draft_internal.legacy_copies'::regclass) and relrowsecurity)
$$;
revoke all on function public.editorial_schema_ready_v18() from public,anon,authenticated;
grant execute on function public.editorial_schema_ready_v18() to anon,authenticated;
insert into private.security_baseline(version,fingerprint)
 values ('20270102000000_managed_manuscripts',private.security_fingerprint());
do $$ begin
 if public.editorial_schema_ready_v18() is not true then raise exception 'Readiness failed'; end if;
end $$;
-- Provision once here, before commit.
notify pgrst,'reload schema';
commit;
