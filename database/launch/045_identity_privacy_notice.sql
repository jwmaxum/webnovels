-- The current consent notice can change independently of a previously accepted document.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$ declare key_def text; begin
 if current_setting('webnovels.authoring_apply_verified',true) is distinct from 'true'
  or not exists(select from authoring.migrations where version='authoring-023') then
  raise exception 'Reviewed authoring-023 prerequisite required';
 end if;
 select pg_get_constraintdef(oid) into key_def from pg_constraint
  where conrelid='authoring.enrollment_documents'::regclass and contype='p';
 -- All consent FKs refer to the separate unique (id,version,hash) constraint.
 if key_def='PRIMARY KEY (id)' then
  alter table authoring.enrollment_documents drop constraint enrollment_documents_pkey;
  alter table authoring.enrollment_documents add primary key (id,version);
 elsif key_def is distinct from 'PRIMARY KEY (id, version)' then
  raise exception 'Unexpected enrollment document key';
 end if;
end $$;
-- The copyright documents retain the single-row lookup used by free-beta enrollment.
create unique index if not exists enrollment_documents_single_version
 on authoring.enrollment_documents(id) where id<>'identity-privacy';

do $$ declare
 notice constant text:=$notice$WebNovels는 별도의 작가 실명 본인확인 절차에서 본인확인, 동일 본인의 여러 계정 연결 및 인증 증빙을 위해 본인확인 결과와 거래번호, 확인 시각, 계정 식별자, 동의 문서·시각, 제공자가 제공한 CI 또는 DI의 서버 전용 HMAC 변환값을 처리합니다. 실명과 CI/DI 원문은 서버 확인 과정에서만 사용하고 저장하지 않으며 전화번호·주민등록번호·통신사 비밀번호를 수집하지 않습니다. 동의 및 계정 연결정보는 작가 계정 유지 기간 동안 보관하고 탈퇴 시 삭제합니다. 미완료 인증 정보는 24시간 이내 파기합니다. 제공자의 자체 처리 사항은 인증 화면의 별도 안내를 확인해 주세요. 동의를 거부하면 이 실명 본인확인 절차를 진행할 수 없습니다. 지갑 정산에는 이 동의가 필요하지 않습니다. 동일 본인의 별도 이메일 ID·필명 가입은 허용되며 계정별 작품 권한은 분리됩니다. 개인정보 문의와 탈퇴 요청은 ultodangto1@gmail.com으로 접수합니다.$notice$;
 digest_hex text:=encode(sha256(convert_to(notice,'UTF8')),'hex');
begin
 insert into authoring.enrollment_documents(id,version,hash,title,content)
 values('identity-privacy','2026-12-01.1',digest_hex,'작가 본인확인 개인정보 수집·이용 동의',notice)
 on conflict(id,version) do nothing;
 if not exists(select from authoring.enrollment_documents where id='identity-privacy' and version='2026-12-01.1'
  and hash=digest_hex and content=notice and title='작가 본인확인 개인정보 수집·이용 동의') then
  raise exception 'Identity notice version already holds different content';
 end if;
end $$;

create or replace view authoring.current_enrollment_documents with (security_invoker=true) as
 select id,version,hash,title,content from authoring.enrollment_documents
 where id<>'identity-privacy' or version='2026-12-01.1';
revoke all on authoring.current_enrollment_documents from public,anon,authenticated,service_role;

create or replace function public.author_enrollment_config() returns jsonb
language sql stable security definer set search_path='' as $$
 select to_jsonb(s)-'provider_review_ref'-'legal_review_ref' || jsonb_build_object('documents',
  coalesce((select jsonb_agg(jsonb_build_object('id',id,'version',version,'hash',hash) order by id)
   from authoring.current_enrollment_documents),'[]'::jsonb)) from authoring.enrollment_settings s where singleton
$$;
-- Change only the selection for NEW starts. Verification and completion still read
-- the immutable original version/hash that belongs to the existing attempt.
do $$ declare
 definition text:=pg_get_functiondef('public.author_enrollment(uuid,text,jsonb)'::regprocedure);
 original text:=$q$select * into privacy from authoring.enrollment_documents where id='identity-privacy';$q$;
 revised text:=$q$select * into privacy from authoring.current_enrollment_documents where id='identity-privacy';$q$;
begin
 if strpos(definition,original)>0 then
  execute replace(definition,original,revised);
 elsif strpos(definition,revised)=0 then
  raise exception 'Unexpected author_enrollment start definition';
 end if;
end $$;
revoke all on function public.author_enrollment_config(),public.author_enrollment(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.author_enrollment_config(),public.author_enrollment(uuid,text,jsonb) to service_role;
insert into authoring.migrations(version) values('launch-045') on conflict do nothing;
notify pgrst,'reload schema';
commit;
