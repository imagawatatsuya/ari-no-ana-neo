begin;
set local lock_timeout='5s';
lock table public.novels, public.comments in access exclusive mode;
do $$ begin if public.editorial_schema_ready_v18() is not true then raise exception 'Check v18'; end if; end $$;

-- edition_no is a reader pointer, separate from optimistic write revisions.
alter table public.novels add column edition_no integer;
alter table public.comments add column edition_no integer;
create table private.editions (
 novel_id text not null, num integer not null check(num>0),
 published timestamptz not null default clock_timestamp(),
 kind text not null check(kind in ('start','first','edit')),
 manuscript jsonb, note text check(length(note)<=200),
 restricted boolean not null default false, stamp uuid not null default gen_random_uuid(),
 primary key(novel_id,num), check(manuscript is not null or (restricted and note is null))
);
alter table private.editions enable row level security;
revoke all on private.editions from public,anon,authenticated;

create function private.edition_text(n public.novels) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('title',n.title,'author',n.author,'trip',n.trip,'description',n.description,
 'authorMessage',n.author_message,'body',n.body,'authorIndentMode',n.author_indent_mode);
$$;
-- Do not fire article revision or lint triggers during initial indexing.
alter table public.novels disable trigger user;
update public.novels set edition_no=1 where not is_hidden and trashed_at is null;
alter table public.novels enable trigger user;
insert into private.editions(novel_id,num,kind,manuscript)
 select id,1,'start',private.edition_text(n) from public.novels n where edition_no=1;

create function private.track_edition() returns trigger language plpgsql security definer set search_path='' as $$
declare last_no integer; doc jsonb;
begin
 if tg_op='INSERT' then
  if exists(select from private.editions where novel_id=new.id) then raise unique_violation;end if;
  new.edition_no:=null;
 else
  if new.id<>old.id then raise invalid_parameter_value;end if;
  new.edition_no:=old.edition_no;
 end if;
 if new.is_hidden or new.trashed_at is not null then return new;end if;
 doc:=private.edition_text(new);
 if exists(select from private.editions where novel_id=new.id and num=new.edition_no and not restricted and manuscript=doc) then return new;end if;
 if exists(select from private.editions where novel_id=new.id and restricted and manuscript=doc) then raise exception 'restricted';end if;
 select coalesce(max(num),0) into last_no from private.editions where novel_id=new.id;
 new.edition_no:=last_no+1;
 insert into private.editions(novel_id,num,kind,manuscript,note) values
 (new.id,new.edition_no,case when last_no=0 then 'first' else 'edit' end,doc,nullif(current_setting('ari.change_note',true),''));
 return new;
end $$;
create trigger zz_editions before insert or update of id,title,author,trip,description,author_message,body,author_indent_mode,is_hidden,trashed_at,edition_no
 on public.novels for each row execute function private.track_edition();
create function private.check_edition() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.edition_no is not null and not exists(select from private.editions where novel_id=new.novel_id and exists(select from public.novels where id=new.novel_id and not is_hidden and trashed_at is null) and num=new.edition_no and not restricted and manuscript is not null)
 then raise exception 'edition_unavailable';end if;
 return new;
end $$;
create trigger verify_comment_edition before insert on public.comments for each row execute function private.check_edition();
revoke all on function private.edition_text(public.novels),private.track_edition(),private.check_edition() from public,anon,authenticated;

-- Only explicit public fields. No admin bypass on reader requests.
create function public.read_editions(work text, wanted int[] default '{}', archive boolean default false, managing boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare n public.novels;
begin
 if managing then perform draft_internal.require_admin();end if;
 if cardinality(wanted)>2 then raise invalid_parameter_value;end if;
 select * into n from public.novels where id=work and (managing or (not is_hidden and trashed_at is null and is_ryuseigai=archive)) for share;
 if not found then return null;end if;
 return jsonb_build_object('current',n.edition_no,'revision',case when managing then n.revision end,
 'versions',coalesce((select jsonb_agg(jsonb_build_object('num',num,'kind',kind,'published',published,'note',note,
 'restricted',restricted,'stamp',case when managing then stamp end,'doc',case when num=any(wanted) then manuscript end) order by num desc)
 from private.editions where novel_id=work and manuscript is not null and (managing or not restricted)),'[]'::jsonb));
end $$;
revoke all on function public.read_editions(text,int[],boolean,boolean) from public;
grant execute on function public.read_editions(text,int[],boolean,boolean) to anon,authenticated;

create function public.manage_edition(work text, target int, expected bigint, token uuid, action text, replacement jsonb default null)
returns void language plpgsql security definer set search_path='' as $$
declare n public.novels; e private.editions; doc jsonb; active boolean;
begin
 perform draft_internal.require_admin();
 select * into n from public.novels where id=work for update;
 if not found or expected is distinct from n.revision then raise serialization_failure;end if;
 select * into e from private.editions where novel_id=work and num=target and manuscript is not null for update;
 if not found or token is distinct from e.stamp then raise serialization_failure;end if;
 active:=coalesce(n.edition_no=target,false);
 if action='purge' then
  if n.trashed_at is null then raise invalid_parameter_value;end if;
  update private.editions set restricted=true,manuscript=null,note=null,stamp=gen_random_uuid() where novel_id=work;
  delete from public.comments where novel_id=work;
  delete from public.novels where id=work;
 elsif action in ('restrict','delete','allow') then
  if action='delete' and active then raise exception 'replace_current_first';end if;
  if action='restrict' and active then update public.novels set is_hidden=true where id=work;end if;
  update private.editions set restricted=action<>'allow',manuscript=case when action='delete' then null else manuscript end,
   note=case when action='delete' then null else note end,stamp=gen_random_uuid() where novel_id=work and num=target;
 elsif action in ('restore','redact') then
  doc:=e.manuscript;
  if action='restore' then
   if n.is_hidden or n.trashed_at is not null or e.restricted or active then raise invalid_parameter_value;end if;
  else
   if jsonb_typeof(replacement) is distinct from 'object' or
    exists(select from jsonb_each(replacement) where key not in ('title','body','description','author','trip','authorMessage','note') or jsonb_typeof(value)<>'string')
   then raise invalid_parameter_value;end if;
   doc:=doc||(replacement-'note');
   if length(btrim(doc->>'title')) not between 1 and 200 or length(btrim(doc->>'body')) not between 1 and 100000
    or length(doc->>'author')>100 or length(doc->>'description')>500 or length(doc->>'authorMessage')>500 or length(doc->>'trip')>100 then raise invalid_parameter_value;end if;
   update private.editions set manuscript=doc,stamp=gen_random_uuid(),note=coalesce(replacement->>'note',note) where novel_id=work and num=target;
   if not active then return;end if;
   if private.edition_text(n)<>e.manuscript then raise exception 'unpublished_changes';end if;
  end if;
  update public.novels set title=doc->>'title',author=doc->>'author',body=doc->>'body',description=doc->>'description',
   author_message=doc->>'authorMessage',author_indent_mode=doc->>'authorIndentMode',trip=doc->>'trip' where id=work;
 else raise invalid_parameter_value;end if;
end $$;
revoke all on function public.manage_edition(text,int,bigint,uuid,text,jsonb) from public,anon;
grant execute on function public.manage_edition(text,int,bigint,uuid,text,jsonb) to authenticated;
-- Bind the optional public note to this correction transaction only.
do $$ declare def text; begin
 select pg_get_functiondef('public.admin_correct_novel(text,jsonb,jsonb,text,uuid,text)'::regprocedure) into def;
 if position('update public.novels set title=' in def)=0 then raise exception 'Unexpected correction API';end if;
 execute replace(def,'update public.novels set title=', $q$perform set_config('ari.change_note',coalesce(patch->>'changeNote',''),true);
 update public.novels set title=$q$);
end $$;
insert into private.app_migrations(version) values ('20270103000000_public_editions');
create or replace function public.security_health() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select fingerprint=private.security_fingerprint() from private.security_baseline where version='20270103000000_public_editions'),false)
 and exists(select from private.app_migrations where version='20270103000000_public_editions');
$$;
create function public.editorial_schema_ready_v19() returns boolean language sql stable security definer set search_path='' as $$
 select public.editorial_schema_ready_v18() and not has_function_privilege('anon','public.manage_edition(text,int,bigint,uuid,text,jsonb)','execute')
 and not exists(select from (values ('anon'),('authenticated')) r(role_name) where has_table_privilege(role_name,'private.editions','select,insert,update,delete'))
 and not exists(select from public.novels n where not is_hidden and trashed_at is null and not exists(
 select from private.editions e where e.novel_id=n.id and e.num=n.edition_no and not restricted and manuscript=private.edition_text(n)));
$$;
revoke all on function public.editorial_schema_ready_v19() from public;
grant execute on function public.editorial_schema_ready_v19() to anon,authenticated;
do $$ declare def text; begin
 select pg_get_functiondef('private.security_fingerprint()'::regprocedure) into def;
 def:=replace(def,'''editorial_schema_ready_v18''','''editorial_schema_ready_v18'',''read_editions'',''manage_edition'',''editorial_schema_ready_v19''');
 def:=replace(def,'''comment_available''','''comment_available'',''track_edition'',''edition_text'',''check_edition''');
 if position('manage_edition' in def)=0 or position('track_edition' in def)=0 then raise exception 'Incomplete attestation';end if;
 execute def;
end $$;
insert into private.security_baseline(version,fingerprint) values ('20270103000000_public_editions',private.security_fingerprint());
do $$ begin if public.editorial_schema_ready_v19() is not true then raise exception 'Readiness failed';end if;end $$;
notify pgrst,'reload schema';
commit;
