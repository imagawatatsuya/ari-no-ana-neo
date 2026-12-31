begin;
set local lock_timeout='5s';
lock table public.novels, private.editions in access exclusive mode;
do $$ begin if public.editorial_schema_ready_v19() is not true then raise exception 'Check v19'; end if; end $$;

alter table public.novels add column x_handle text;

-- Keep in sync with lib/authorProfile.ts. Strip whitespace, controls, invisible
-- formatting and variation selectors for comparison only, never rewrite names.
create function private.reserved_author(a text) returns boolean language sql immutable set search_path='' as $$
 select regexp_replace(pg_catalog.normalize(a,'NFKC') collate "C",
 U&'[\0001-\0020\007F-\00A0\00AD\034F\061C\115F\1160\1680\17B4\17B5\180B-\180F\2000-\200F\2028-\202F\205F-\206F\2800\3000\3164\FE00-\FE0F\FEFF\FFA0\FFF0-\FFFB\+01BCA0-\+01BCA3\+01D173-\+01D17A\+0E0000-\+0E0FFF]', '', 'g')
 ~ '^管理人(\(@[A-Za-z0-9_]+\))?$';
$$;
do $$ declare works bigint; versions bigint; begin
 select count(*) into works from public.novels where private.reserved_author(author);
 select count(*) into versions from private.editions where private.reserved_author(manuscript->>'author');
 if works+versions>0 then raise warning 'Reserved author matches: works %, editions %. No changes made.',works,versions; end if;
end $$;

create function private.profile_fields(h text) returns jsonb language plpgsql immutable set search_path='' as $$
begin
 if h is null then return '{}'::jsonb; end if;
 if h collate "C" !~ '^@[A-Za-z0-9_]{1,15}$' or lower(h collate "C") in
 ('@i','@home','@explore','@search','@settings','@messages','@notifications','@login','@logout','@signup','@intent','@share','@compose','@tos','@privacy','@account','@hashtag','@help','@about','@download','@jobs','@communities','@bookmarks','@lists','@premium','@grok')
 then raise invalid_parameter_value; end if;
 return jsonb_build_object('xHandle',h,'xUrl','https://x.com/'||substr(h,2));
end $$;
create function private.profile_handle(doc jsonb) returns text language plpgsql immutable set search_path='' as $$
declare h text := doc->>'xHandle';
begin
 if coalesce(doc->'xHandle','""'::jsonb)='""'::jsonb and coalesce(doc->'xUrl','""'::jsonb)='""'::jsonb then return null; end if;
 if h is null or not (doc @> private.profile_fields(h)) then raise invalid_parameter_value; end if;
 return h;
end $$;
create function private.guard_author() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if ((tg_op='INSERT' or new.author is distinct from old.author) and private.reserved_author(new.author))
 or (tg_op='INSERT' and new.x_handle is not null)
 or (tg_op='UPDATE' and new.x_handle is distinct from old.x_handle) then
  perform draft_internal.require_admin();
  perform private.profile_fields(new.x_handle);
 end if;
 return new;
end $$;
revoke all on function private.guard_author(),private.profile_fields(text),private.profile_handle(jsonb),private.reserved_author(text) from public,anon,authenticated;
create trigger guard_author before insert or update of author,x_handle on public.novels for each row execute function private.guard_author();
create or replace function private.edition_text(n public.novels) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('title',n.title,'author',n.author,'trip',n.trip,'description',n.description,
 'authorMessage',n.author_message,'body',n.body,'authorIndentMode',n.author_indent_mode) || private.profile_fields(n.x_handle);
$$;
drop trigger zz_editions on public.novels;
create trigger zz_editions before insert or update of id,title,author,trip,description,author_message,body,author_indent_mode,is_hidden,trashed_at,edition_no,x_handle
 on public.novels for each row execute function private.track_edition();

-- Apply only exact v19 edits. Preserve ownership, grants, reauthentication,
-- idempotency and the mandatory correction backup.
do $$ declare r record; def text; begin
 for r in select * from (values
 ('public.admin_article_page(integer,text[])','n.id,n.title,n.author,','n.id,n.title,n.author,n.x_handle,'),
 ('public.admin_draft_action(text,uuid,integer,text,text,uuid,integer,jsonb)','novels(id,title,body,author,','novels(id,title,body,author,x_handle,'),
 ('public.admin_draft_action(text,uuid,integer,text,text,uuid,integer,jsonb)',$a$publication->>'body',publication->>'author',$a$,$a$publication->>'body',publication->>'author',private.profile_handle(publication),$a$),
 ('public.admin_correct_novel(text,jsonb,jsonb,text,uuid,text)','(snap || jsonb_build_object','(snap || private.profile_fields(n.x_handle) || jsonb_build_object'),
 ('public.admin_correct_novel(text,jsonb,jsonb,text,uuid,text)',$a$author=patch->>'author',$a$,$a$author=patch->>'author',x_handle=case when patch ?| array['xHandle','xUrl'] then private.profile_handle(patch) else n.x_handle end,$a$),
 ('public.manage_edition(text,int,bigint,uuid,text,jsonb)',$a$'authorMessage','note')$a$,$a$'authorMessage','note','removeProfile')$a$),
 ('public.manage_edition(text,int,bigint,uuid,text,jsonb)',$a$doc:=doc||(replacement-'note');$a$,$a$doc:=doc||(replacement-'note'-'removeProfile');
   if replacement->>'removeProfile'='yes' then doc:=doc-'xHandle'-'xUrl'; end if;$a$),
 ('public.manage_edition(text,int,bigint,uuid,text,jsonb)',$a$trip=doc->>'trip' where$a$,$a$trip=doc->>'trip',x_handle=private.profile_handle(doc) where$a$),
 ('private.guard_editorial_update()','new.author_indent_mode)','new.author_indent_mode,new.x_handle)'),
 ('private.guard_editorial_update()','old.author_indent_mode)','old.author_indent_mode,old.x_handle)'),
 ('private.security_fingerprint()',$a$'editorial_schema_ready_v19'$a$,$a$'editorial_schema_ready_v19','editorial_schema_ready_v20'$a$),
 ('private.security_fingerprint()',$a$'edition_text'$a$,$a$'edition_text','reserved_author','profile_handle','profile_fields','guard_author'$a$)
 ) as edits(sig,needle,replacement) loop
  def:=pg_get_functiondef(r.sig::regprocedure);
  if array_length(string_to_array(def,r.needle),1) is distinct from 2 then raise exception 'Unexpected definition %',r.sig; end if;
  execute replace(def,r.needle,r.replacement);
 end loop;
end $$;

insert into private.app_migrations(version) values ('20270104000000_author_profiles');
create or replace function public.security_health() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline where version='20270104000000_author_profiles'),false)
 and exists(select from private.app_migrations where version='20270104000000_author_profiles');
$$;
create function public.editorial_schema_ready_v20() returns boolean language sql stable security definer set search_path='' as $$
 select public.editorial_schema_ready_v19() and exists(select from pg_attribute where attrelid='public.novels'::regclass and attname='x_handle' and atttypid='text'::regtype and not attisdropped)
 and not exists(select from (values ('anon'),('authenticated')) r(role_name) where has_column_privilege(role_name,'public.novels','x_handle','update'))
 and not exists(select from private.editions where manuscript ?| array['xHandle','xUrl'] and private.profile_handle(manuscript) is null)
 and not exists(select from public.novels where x_handle is not null and private.profile_fields(x_handle)='{}'::jsonb);
$$;
revoke all on function public.editorial_schema_ready_v20() from public;
grant execute on function public.editorial_schema_ready_v20() to anon,authenticated;
insert into private.security_baseline(version,fingerprint) values ('20270104000000_author_profiles',private.security_fingerprint());
do $$ begin if public.editorial_schema_ready_v20() is not true then raise exception 'Readiness failed';end if;end $$;
notify pgrst,'reload schema';
commit;
