begin;
do $$ begin
 if not public.security_health() then raise exception 'Security baseline mismatch'; end if;
end $$;

-- Check named note correspondence at the write boundary. Existing rows are
-- untouched. Unchanged bodies and hiding remain available for legacy articles.
create function private.note_publication_valid(source text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
 field_pattern text := $re$(?n)^([\[［]([@＠^＾~])([^\[\]［］\r\n]*)[\]］][:：][ \t]*)$re$;
 ref_pattern text := $re$(?:[｜|]([^｜|《》\[\]［］\r\n]+)(《[^｜|《》\r\n]+》)?|[\[［]([^\[\]［］\r\n]*)[\]］])?[\[［]([@＠^＾])([^\[\]［］\r\n]*)[\]］]|[\[［]~([^[:space:]\]|:］]+)(?:\|([^\]\n］]+))?[\]］]$re$;
 ruby_pattern text := $re$[｜|]([^｜|《》\[\]［］\r\n]+)《([^｜|《》\[\]［］\r\n]+)》$re$;
 m text[]; defs jsonb := '{}'::jsonb;
 body text := source; k text; label text; first_pos integer; last_end integer := 0;
 field_text text; previous_key text;
begin
 if source is null or length(source)>100000 then return false; end if;
 for m in select regexp_matches(source,field_pattern,'g') loop
  field_text := m[1];
  first_pos := strpos(substring(source from last_end+1),field_text) + last_end;
  if first_pos <= last_end then return false; end if;
  if last_end=0 then body := substring(source from 1 for first_pos-1); end if;
  if previous_key is not null and btrim(substring(source from last_end+1 for first_pos-last_end-1))='' then return false; end if;
  k := (case when m[2] in ('^','＾') then '^' else '@' end) || btrim(m[3]);
  if length(k)=1 or defs ? k then return false; end if;
  defs := defs || jsonb_build_object(k,true);
  last_end := first_pos + length(field_text)-1;
  previous_key := k;
 end loop;
 if previous_key is not null and btrim(substring(source from last_end+1))='' then return false; end if;
 for m in select regexp_matches(body,ref_pattern,'g') loop
  if m[6] is not null then
   k := '@' || btrim(m[6]); label := null;
  else
   label := coalesce(m[1],m[3]);
   label := regexp_replace(label,ruby_pattern,'\1','g');
   k := (case when m[4] in ('^','＾') then '^' else '@' end) || coalesce(nullif(btrim(m[5]),''),label,'');
   if label is not null and label is distinct from substring(k from 2) then return false; end if;
  end if;
  if length(k)=1 or not (defs ? k) then return false; end if;
 end loop;
 if exists(select 1 from regexp_matches(body,$re$[\[［]([@＠^＾~])[^\[\]［］\r\n]*(?=$|[\r\n\[［])$re$,'g')) then return false; end if;
 return true;
end $$;
revoke all on function private.note_publication_valid(text) from public,anon,authenticated;

create function private.format_publication_valid(source text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
 m text[]; raw text; kind text; closing boolean; stack text[] := array[]::text[];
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
   stack := stack[1:cardinality(stack)-1];
  else
   if cardinality(stack)>=8 then return false; end if;
   if kind='ari:出典' and rtrim(substring(source from 1 for start_pos-1), E' \t\r\n') not like '%［＃ari:引用終わり］'
    then return false; end if;
   stack := array_append(stack,kind);
  end if;
 end loop;
 return cardinality(stack)=0;
end $$;
revoke all on function private.format_publication_valid(text) from public,anon,authenticated;

create function private.guard_note_publication() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if new.is_hidden or new.is_ryuseigai then return new; end if;
 if tg_op='UPDATE' then
  if new.body is not distinct from old.body and not old.is_hidden and not old.is_ryuseigai then return new; end if;
 end if;
 if not private.note_publication_valid(new.body) or not private.format_publication_valid(new.body) then
  raise exception using errcode='23514', message='note_publication_invalid';
 end if;
 return new;
end $$;
revoke all on function private.guard_note_publication() from public,anon,authenticated;
create trigger guard_note_publication before insert or update of body,is_hidden,is_ryuseigai on public.novels
 for each row execute function private.guard_note_publication();
do $$
declare definition text;
begin
 select pg_get_functiondef('private.security_fingerprint()'::regprocedure) into definition;
 if position('''guard_editorial_update''' in definition)=0 then raise exception 'Unexpected fingerprint'; end if;
 definition := replace(definition, '''guard_editorial_update''', '''guard_editorial_update'',''guard_note_publication'',''note_publication_valid'',''format_publication_valid''');
 definition := replace(definition, '''admin_correct_novel''', '''admin_correct_novel'',''correction_schema_ready''');
 execute definition;
end $$;
create or replace function public.security_health() returns boolean
language sql stable security definer set search_path = '' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline
  where version='20261226000000_publication_lint'),false)
  and exists(select 1 from private.app_migrations where version='20261226000000_publication_lint');
$$;
-- Deployment checks require this version explicitly, so an older healthy
-- database cannot accidentally serve the new application.
create function public.correction_schema_ready() returns boolean
language sql stable security definer set search_path = '' as $$
 select public.security_health() and exists(select 1 from private.app_migrations
  where version='20261226000000_publication_lint');
$$;
revoke all on function public.correction_schema_ready() from public,anon,authenticated;
grant execute on function public.correction_schema_ready() to anon,authenticated;
insert into private.app_migrations(version) values ('20261226000000_publication_lint');
insert into private.security_baseline(version,fingerprint)
 values ('20261226000000_publication_lint',private.security_fingerprint());
notify pgrst, 'reload schema';
commit;
