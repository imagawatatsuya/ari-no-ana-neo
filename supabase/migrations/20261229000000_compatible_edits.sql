begin;
set local lock_timeout='4s';
do $$ begin
 if public.security_health() is not true or not exists (
   select 1 from private.app_migrations where version='20261228000000_canonical_notes'
 ) then raise exception 'Unexpected security baseline'; end if;
end $$;

-- Compare ordered, complete source markers, including ruby, plus the unmodified
-- definition block. A changed ambiguous token must pass the strict validator.
create function private.editorial_structure(source text) returns jsonb
language sql immutable strict set search_path='' as $$
 with normalized as (select replace(replace(source,E'\r\n',E'\n'),E'\r',E'\n') as s),
 parts as (select s, regexp_instr(s,$re$(?n)^[\[［][@＠^＾~][^\[\]［］\r\n]*[\]］][:：]$re$) as pos from normalized)
 select jsonb_build_array(
   case when pos=0 then '' else substring(s from pos) end,
   (select jsonb_agg(m[1] order by ord) from regexp_matches(
      case when pos=0 then s else left(s,pos-1) end,$re$(?:[｜|][^｜|《》\[\]［］\r\n]+(?:《[^｜|《》\r\n]+》)?|[\[［](?![@＠^＾~])[^\[\]［］\r\n]*[\]］]|[^｜|《》\[\]［］\r\n、。！？　 \t]{1,24})?[\[［][@＠^＾~][^\[\]［］\r\n]*[\]］]|[\[［][@＠^＾~][^\[\]［］\r\n]*|［＃[^］\r\n]*］?$re$,'g') with ordinality as refs(m,ord))
 ) from parts
$$;
revoke all on function private.editorial_structure(text) from public,anon,authenticated;

create function private.notes_without_limit(source text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
 ws text := U&' \0009\000a\000b\000c\000d\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff';
 field_pattern text := $re$^[\[［]([@＠^＾~])([^\[\]［］\r\n]*)[\]］][:：][ \t]*$re$;
 ref_pattern text := $re$(?:[｜|]([^｜|《》\[\]［］\r\n]+)(?:《[^｜|《》\r\n]+》)?|[\[［](?![@＠^＾~])([^\[\]［］\r\n]*)[\]］])?[\[［]([@＠^＾])([^\[\]［］\r\n]*)[\]］]$re$;
 ruby_pattern text := $re$[｜|]([^｜|《》\[\]［］\r\n]+)《([^｜|《》\[\]［］\r\n]+)》$re$;
 m text[]; defs jsonb := '{}'::jsonb; k text; label text; line text;
 in_notes boolean := false; has_text boolean := false; body_end integer := 0;
begin
 if source is null then return false; end if;
 source := replace(replace(source,E'\r\n',E'\n'),E'\r',E'\n');
 foreach line in array string_to_array(source,E'\n') loop
  m := regexp_match(line,field_pattern);
  if m is not null then
   if (in_notes and not has_text) or m[1]='~' then return false; end if;
   in_notes := true;
   k := (case when m[1] in ('^','＾') then '^' else '@' end) || btrim(m[2],ws);
   if length(k)=1 or defs ? k then return false; end if;
   defs := defs || jsonb_build_object(k,true);
   has_text := btrim(regexp_replace(line,field_pattern,''),ws)<>'';
  elsif in_notes then
   has_text := has_text or btrim(line,ws)<>'';
  else
   body_end := body_end + length(line)+1;
  end if;
 end loop;
 if in_notes and not has_text then return false; end if;
 source := left(source,body_end);
 if source ~ $re$[\[［]~|[\[［][@＠^＾][^\[\]［］\r\n]*(?=$|[\r\n\[［])$re$ then return false; end if;
 for m in select regexp_matches(source,ref_pattern,'g') loop
  if m[4]<>'' then return false; end if;
  label := coalesce(m[1],regexp_replace(m[2],ruby_pattern,'\1','g'));
  if label is null or label='' or label<>btrim(label,ws) or label ~ '[｜|《》]' then return false; end if;
  k := (case when m[3] in ('^','＾') then '^' else '@' end) || label;
  if not (defs ? k) then return false; end if;
 end loop;
 return true;
end $$;

revoke all on function private.notes_without_limit(text) from public,anon,authenticated;
create or replace function private.note_publication_valid(source text) returns boolean
language sql immutable set search_path='' as $$
 select case when source is null or length(source)>100000 then false else private.notes_without_limit(source) end
$$;

create function private.compatible_edit(previous text, proposed text) returns boolean
language plpgsql immutable strict set search_path='' as $$
declare
 ws text := U&' \0009\000a\000b\000c\000d\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff';
begin
 if length(proposed) not between 1 and greatest(length(previous),100000) then return false; end if;
 if proposed=previous then return true; end if;
 if not private.format_publication_valid(proposed) then
   -- Keep the marker sequence and the nonempty gaps between markers.
   if private.format_publication_valid(previous) or
     array(select m[1] from regexp_matches(previous,$re$(［＃[^］\r\n]{1,24}］)$re$,'g') m)
       is distinct from
     array(select m[1] from regexp_matches(proposed,$re$(［＃[^］\r\n]{1,24}］)$re$,'g') m)
     or array(select btrim(gap,ws)<>'' from regexp_split_to_table(previous,$re$［＃[^］\r\n]{1,24}］$re$) gap)
       is distinct from
     array(select btrim(gap,ws)<>'' from regexp_split_to_table(proposed,$re$［＃[^］\r\n]{1,24}］$re$) gap)
     then return false; end if;
 end if;
 return private.notes_without_limit(proposed) or
   (not private.notes_without_limit(previous)
    and private.editorial_structure(previous)=private.editorial_structure(proposed));
end $$;
revoke all on function private.compatible_edit(text,text) from public,anon,authenticated;

-- Replace the NOT VALID upper bound atomically. The trigger enforces it on
-- every insert and permits only non-growing historic excess on updates.
alter table public.novels drop constraint novels_body_length,
 add constraint novels_body_length check (length(body)>=1) not valid;
create or replace function private.guard_note_publication() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then
   if length(new.body)>100000 then raise exception using errcode='23514',message='body_length'; end if;
   if new.is_hidden or new.is_ryuseigai then return new; end if;
 elsif (old.is_hidden or old.is_ryuseigai) and not new.is_hidden and not new.is_ryuseigai then
   null; -- Re-publication is strict, including simultaneous body changes.
 elsif new.body is distinct from old.body then
   if private.compatible_edit(old.body,new.body) is true then return new; end if;
   raise exception using errcode='23514',message='note_publication_invalid';
 elsif new.is_hidden or new.is_ryuseigai or (not old.is_hidden and not old.is_ryuseigai) then
   return new;
 end if;
 if not private.note_publication_valid(new.body) or not private.format_publication_valid(new.body)
 then raise exception using errcode='23514',message='note_publication_invalid'; end if;
 return new;
end $$;

do $$
declare definition text;
 clause text := $find$coalesce(length(btrim(patch->>'body')),0) not between 1 and 100000$find$;
begin
 select pg_get_functiondef('public.admin_correct_novel(text,jsonb,jsonb,text,uuid,text)'::regprocedure) into definition;
 if position(clause in definition)=0 then raise exception 'Unexpected correction RPC'; end if;
 -- The locked row and trigger decide the upper bound, never the client snapshot.
 execute replace(definition,clause,$new$coalesce(length(btrim(patch->>'body')),0)<1$new$);
end $$;

create function public.editorial_schema_ready_v14() returns boolean
language sql stable security definer set search_path='' as $$
 select public.security_health() and
 (select count(*)=10 from private.app_migrations where version in (
 '20261022_public_access_hardening','20261022_security_attestation','20261121055457_ryuseigai_read_only',
 '20261222000000_admin_drafts','20261223000000_safe_admin_mutations','20261225000000_safe_corrections',
 '20261226000000_publication_lint','20261227000000_require_correction_backup',
 '20261228000000_canonical_notes','20261229000000_compatible_edits'))
 and not exists (
   select from (values ('public.novels','body'),('public.novels','is_hidden'),('public.novels','is_ryuseigai'),
    ('draft_internal.correction_backups','ciphertext'),('draft_internal.correction_backups','owner_id'),
    ('draft_internal.drafts','ciphertext'),('draft_internal.revisions','ciphertext')) v(rel,col)
   where not exists(select from pg_catalog.pg_attribute a where a.attrelid=to_regclass(v.rel)
     and a.attname=v.col and a.attnotnull and not a.attisdropped))
 and exists(select from pg_catalog.pg_trigger where tgrelid='public.novels'::regclass
   and tgname='guard_note_publication' and tgenabled='O')
 and not has_table_privilege('anon','draft_internal.correction_backups','select,insert,update,delete')
 and not has_function_privilege('anon','public.admin_correct_novel(text,jsonb,jsonb,text,uuid,text)','execute')
$$;
revoke all on function public.editorial_schema_ready_v14() from public,anon,authenticated;
grant execute on function public.editorial_schema_ready_v14() to anon,authenticated;
do $$
declare definition text;
begin
 select pg_get_functiondef('private.security_fingerprint()'::regprocedure) into definition;
 if position('''note_publication_valid''' in definition)=0 then raise exception 'Unexpected fingerprint'; end if;
 definition := replace(definition,'''note_publication_valid''','''note_publication_valid'',''notes_without_limit'',''editorial_structure'',''compatible_edit''');
 definition := replace(definition,'''admin_correct_novel''','''admin_correct_novel'',''editorial_schema_ready_v14'',''correction_schema_ready''');
 execute definition;
end $$;
insert into private.app_migrations(version) values ('20261229000000_compatible_edits');
create or replace function public.security_health() returns boolean
language sql stable security definer set search_path = '' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline
  where version='20261229000000_compatible_edits'),false)
  and exists(select 1 from private.app_migrations where version='20261229000000_compatible_edits');
$$;
create or replace function public.correction_schema_ready() returns boolean
language sql stable security definer set search_path = '' as $$
 select public.security_health() and exists(select 1 from private.app_migrations
  where version='20261229000000_compatible_edits');
$$;
insert into private.security_baseline(version,fingerprint)
 values ('20261229000000_compatible_edits',private.security_fingerprint());
do $$ begin
 if public.editorial_schema_ready_v14() is not true then raise exception 'Readiness failed'; end if;
end $$;
notify pgrst, 'reload schema';
commit;
