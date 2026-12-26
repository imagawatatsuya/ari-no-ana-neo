begin;
do $$ begin
 if not public.security_health() or not exists (
   select 1 from private.app_migrations where version='20261227000000_require_correction_backup'
 ) then raise exception 'Unexpected security baseline'; end if;
end $$;

-- No article writes. Reuse the existing publication trigger and function ACLs.
create or replace function private.note_publication_valid(source text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
 ws text := U&' \0009\000a\000b\000c\000d\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff';
 field_pattern text := $re$^[\[［]([@＠^＾~])([^\[\]［］\r\n]*)[\]］][:：][ \t]*$re$;
 ref_pattern text := $re$(?:[｜|]([^｜|《》\[\]［］\r\n]+)(?:《[^｜|《》\r\n]+》)?|[\[［](?![@＠^＾~])([^\[\]［］\r\n]*)[\]］])?[\[［]([@＠^＾])([^\[\]［］\r\n]*)[\]］]$re$;
 ruby_pattern text := $re$[｜|]([^｜|《》\[\]［］\r\n]+)《([^｜|《》\[\]［］\r\n]+)》$re$;
 m text[]; defs jsonb := '{}'::jsonb; k text; label text; line text;
 in_notes boolean := false; has_text boolean := false; body_end integer := 0;
begin
 if source is null or length(source)>100000 then return false; end if;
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

create or replace function private.format_publication_valid(source text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
 m text[]; raw text; kind text; closing boolean; stack text[] := array[]::text[];
 ws text := U&' \0009\000a\000b\000c\000d\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff';
 starts integer[] := array[]::integer[];
 consumed integer := 0; pos integer; marker text; start_pos integer;
begin
 if source !~ '^(﻿)?［＃ari:組版V1］(\r\n|\n|\r|$)' then return true; end if;
 for m in select regexp_matches(source,$re$［＃([^］\r\n]{1,24})］$re$,'g') loop
  marker := '［＃' || m[1] || '］';
  pos := strpos(substring(source from consumed+1),marker);
  if pos=0 then return false; end if;
  start_pos := consumed + pos;
  consumed := start_pos + length(marker)-1;
  raw := m[1]; closing := right(raw,3)='終わり';
  kind := case when closing then left(raw,length(raw)-3) else raw end;
  if kind not in ('大見出し','中見出し','小見出し','傍点','丸傍点','白丸傍点','太字','取消線',
                  'ari:引用','ari:書簡','ari:作中資料','ari:出典') then continue; end if;
  if closing then
   if cardinality(stack)=0 or stack[cardinality(stack)]<>kind then return false; end if;
   if btrim(substring(source from starts[cardinality(stack)] for start_pos-starts[cardinality(stack)]),ws)='' then return false; end if;
   stack := stack[1:cardinality(stack)-1];
  else
   if cardinality(stack)>=8 then return false; end if;
   if kind='ari:出典' and rtrim(substring(source from 1 for start_pos-1), ws) not like '%［＃ari:引用終わり］'
    then return false; end if;
   stack := array_append(stack,kind);
   starts[cardinality(stack)] := consumed+1;
  end if;
 end loop;
 return cardinality(stack)=0;
end $$;

insert into private.app_migrations(version) values ('20261228000000_canonical_notes');
create or replace function public.security_health() returns boolean
language sql stable security definer set search_path = '' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline
  where version='20261228000000_canonical_notes'),false)
  and exists(select 1 from private.app_migrations where version='20261228000000_canonical_notes');
$$;
create or replace function public.correction_schema_ready() returns boolean
language sql stable security definer set search_path = '' as $$
 select public.security_health() and exists(select 1 from private.app_migrations
  where version='20261228000000_canonical_notes');
$$;
insert into private.security_baseline(version,fingerprint)
 values ('20261228000000_canonical_notes',private.security_fingerprint());
notify pgrst, 'reload schema';
commit;
