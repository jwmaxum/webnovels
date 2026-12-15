-- Issue a new notice for future consents. Existing signed texts and hashes stay addressable.
begin;
set local lock_timeout = '5s';
do $$
declare
  prior authoring.enrollment_documents%rowtype;
  notice text;
begin
  if current_setting('webnovels.authoring_apply_verified', true) is distinct from 'true'
     or not exists (select from authoring.migrations where version = 'launch-045') then
    raise exception 'Reviewed launch-045 prerequisite required';
  end if;
  select * into strict prior from authoring.enrollment_documents
    where id = 'identity-privacy' and version = '2026-12-01.1';
  notice := replace(prior.content, 'ultodangto1@gmail.com', 'bazier.stage@gmail.com');
  if notice = prior.content or not exists (
    select from authoring.current_enrollment_documents
    where id = prior.id and version in (prior.version, '2026-12-15.1')
  ) then
    raise exception 'Unexpected identity notice';
  end if;
  insert into authoring.enrollment_documents(id, version, hash, title, content)
    values (prior.id, '2026-12-15.1', encode(sha256(convert_to(notice,'UTF8')), 'hex'), prior.title, notice)
    on conflict (id, version) do nothing;
  if not exists (
    select from authoring.enrollment_documents
    where id = prior.id and version = '2026-12-15.1' and content = notice and title = prior.title
      and hash = encode(sha256(convert_to(notice,'UTF8')), 'hex')
  ) then
    raise exception 'Conflicting support contact notice';
  end if;
end $$;

create or replace view authoring.current_enrollment_documents with (security_invoker=true) as
  select id,version,hash,title,content from authoring.enrollment_documents
  where id <> 'identity-privacy' or version = '2026-12-15.1';
revoke all on authoring.current_enrollment_documents from public, anon, authenticated, service_role;
insert into authoring.migrations(version) values ('launch-099') on conflict do nothing;
commit;
