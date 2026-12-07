-- 어디쓰: 제보 표와 배출 장소를 고친 자리의 표.
-- Supabase 대시보드의 SQL Editor에 통째로 붙여 넣고 실행한다. 여러 번 실행해도 표와 자료는 그대로다.
-- (처음 만들 때도, 이미 있는 표에 칸을 더할 때도 이 파일 하나를 실행한다.)
-- 무료 요금제는 백업을 내려받을 수 없으므로, 표의 구조는 이 파일이 기준이다. 표를 고치면 이 파일도 고친다.
--
-- 칸 이름은 시민 제보를 기관 시스템과 주고받는 공개 규격 Open311 GeoReport v2에 맞췄다
-- (service_code, lat, long, description, media_url, status, requested_datetime, updated_datetime).
-- 어디쓰에만 있는 칸은 아래쪽에 따로 두었다.

create table if not exists public.reports (
  service_request_id  uuid primary key default gen_random_uuid(),
                      -- 화면이 제보마다 만들어 보내는 번호. 같은 제보가 두 번 와도 번호가 같아 한 줄만 남는다.

  -- Open311에 있는 칸
  service_code        text not null,
                      -- dumping: 무단투기 / unofficial_spot: 배출 장소가 아닌데 내놓고 수거해 가는 곳
                      -- place_fix: 공식 배출 장소의 위치가 틀렸다는 제보 (공개 지도에 찍지 않는다)
  lat                 double precision not null check (lat between 33 and 39),
  long                double precision not null check (long between 124 and 132),
                      -- 사람이 지도에서 스스로 정한 자리만 넣는다. 카카오에서 받은 좌표는 넣지 않는다.
  description         text check (char_length(description) <= 200),
  media_url           text,              -- Open311의 칸. 어디쓰는 쓰지 않고 아래 media_path를 쓴다
  status              text not null default 'open' check (status in ('open', 'closed')),
  status_notes        text,
  requested_datetime  timestamptz not null default now(),
  updated_datetime    timestamptz not null default now(),

  -- 어디쓰에만 있는 칸
  sender_hash         text not null      -- 보낸 곳을 가르는 값. 주소 그대로가 아니라 날짜와 섞어 바꾼 값이라 다음 날에는 달라진다
);

-- 2026-12-02에 더한 칸. 이미 있으면 건너뛴다.
alter table public.reports
  add column if not exists media_path     text,         -- 사진 보관함(report-photos) 안의 경로. 사진이 없으면 비어 있다
  add column if not exists photo_source   text,         -- camera: 제보하면서 바로 찍음 / gallery: 찍어 둔 사진을 고름
  add column if not exists photo_taken_at timestamptz,  -- 사진에 적혀 있던 찍은 시각. 없으면 비어 있다
  add column if not exists photo_place    text,         -- 사진을 찍은 자리와 정한 자리를 휴대폰 안에서 견준 결과. near, far, unknown. 사진의 좌표 자체는 받지 않는다
  add column if not exists place_id       text,         -- place_fix일 때 바로잡을 배출 장소의 번호 (public/data/hayang.json의 id)
  add column if not exists original_path  text;         -- 가리기 전 사진의 경로. 보관함 report-originals 안에 있고 담당자만 본다. 가린 곳이 없는 사진은 비어 있다

-- 2026-12-02 저녁에 더한 칸: 로그인한 사람이 보낸 제보의 작성자.
-- Supabase 로그인 기능이 사람마다 만드는 계정 번호(auth.users의 id)다. 로그인하지 않고 보낸 제보는 비어 있다.
-- 계정을 지우면(탈퇴) 이 칸만 비우고 제보는 남긴다(on delete set null).
alter table public.reports
  add column if not exists author_id uuid references auth.users (id) on delete set null;
create index if not exists reports_author_idx on public.reports (author_id);

-- 2026-12-02 밤에 더한 칸: 지도에 작성자의 별명을 보일지. 처음 값은 꺼짐이다(드러나는 개인정보를 가장 적게).
alter table public.reports
  add column if not exists show_name boolean not null default false;

-- 별명 표. 로그인한 사람마다 한 줄이다. 계정을 지우면(탈퇴) 함께 지워진다.
-- 별명은 지도에 보일 수 있는 이름이다. 카카오 닉네임(실명일 수 있다)은 여기에 넣지 않는다.
-- 만 14세 이상 확인과 이용약관 동의는 체크한 시각으로, 개인정보 처리 안내는 확인한("시작하기"를 누른) 시각으로 남긴다.
-- 처리방침에 동의를 받지 않는다: 개인정보보호위원회 통합 안내서 p.129, 질의응답 61번 (문서/계정·동의·요청_법령과_국내사례.html).
create table if not exists public.profiles (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  nickname    text not null check (char_length(nickname) between 2 and 12 and nickname ~ '^[가-힣A-Za-z0-9]+$'),
  age14_at    timestamptz not null,
  terms_at    timestamptz not null,
  notice_at   timestamptz not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
-- 2026-12-02 밤: 처음 만든 표의 privacy_at(처리방침 동의 시각)을 notice_at(안내 확인 시각)으로 바꾼다. 이미 바뀌었으면 건너뛴다.
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'privacy_at') then
    alter table public.profiles rename column privacy_at to notice_at;
  end if;
end $$;
-- 별명은 겹치지 않는다. 영문은 대소문자를 가리지 않고 같은 것으로 본다.
create unique index if not exists profiles_nickname_key on public.profiles (lower(nickname));

alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;
grant select, insert, update, delete on public.profiles to service_role;
-- 주민이 자기 제보를 지울 수 있게 서버에 지우기 권한을 준다(서버는 자기 제보인지 확인한 뒤에만 지운다).
grant delete on public.reports to service_role;

-- 값의 범위를 다시 건다. 종류를 늘릴 때는 아래 목록과 src/worker.js의 SERVICES를 함께 고친다.
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.reports'::regclass and contype = 'c'
      and (pg_get_constraintdef(oid) like '%service_code%' or pg_get_constraintdef(oid) like '%photo_%')
  loop
    execute format('alter table public.reports drop constraint %I', c);
  end loop;
end $$;
alter table public.reports
  add constraint reports_service_code_check check (service_code in ('dumping', 'unofficial_spot', 'place_fix', 'litter_bin')),
  add constraint reports_place_fix_check    check ((service_code = 'place_fix') = (place_id is not null)),
  add constraint reports_photo_source_check check (photo_source in ('camera', 'gallery')),
  add constraint reports_photo_place_check  check (photo_place in ('near', 'far', 'unknown'));

create index if not exists reports_requested_idx on public.reports (requested_datetime desc);
create index if not exists reports_sender_idx on public.reports (sender_hash, requested_datetime);

-- 담당자가 고쳐 놓은 배출 장소의 자리. 정부 자료의 주소가 가리키는 곳과 실제 장소가 다를 때 쓴다.
-- 여기의 좌표는 주민이 지도에서 정하고 담당자가 승인한 것이다 (사람이 정한 좌표라 저장해도 된다).
-- 줄이 있으면 화면은 카카오에 묻지 않고 이 자리에 찍는다. 담당자 화면을 만들 때부터 줄이 생긴다.
create table if not exists public.place_overrides (
  place_id       text primary key,                 -- public/data/hayang.json의 id
  lat            double precision not null check (lat between 33 and 39),
  long           double precision not null check (long between 124 and 132),
  source_report  uuid references public.reports (service_request_id),   -- 근거가 된 place_fix 제보
  decided_by     text,                              -- 승인한 담당자
  decided_at     timestamptz not null default now(),
  note           text
);

-- 표를 잠근다. 줄 단위 보안을 켜고 규칙을 하나도 두지 않으면, 공개 열쇠로는 아무것도 읽거나 쓸 수 없다.
-- 서버(Cloudflare Worker)만 비밀 열쇠로 읽고 쓴다. 비밀 열쇠는 이 보안을 건너뛴다.
alter table public.reports enable row level security;
alter table public.place_overrides enable row level security;

-- 기본으로 주어진 권한도 거둔다 (Supabase 문서: 규칙을 넣어도 기본 권한은 남으므로 따로 거둔다).
revoke all on public.reports from anon, authenticated;
revoke all on public.place_overrides from anon, authenticated;

-- 서버가 쓰는 비밀 열쇠의 역할(service_role)에는 권한을 준다.
-- 프로젝트를 만들 때 "새 표에 권한을 자동으로 주기"를 꺼 두었으므로, 이 줄이 없으면 서버도 표를 읽고 쓰지 못한다.
grant select, insert, update on public.reports to service_role;
grant select, insert, update, delete on public.place_overrides to service_role;

-- 2026-12-02 늦은 밤: 문의함과 삭제 요청 (근거: 문서/계정·동의·요청_법령과_국내사례.html 법4·법5, 사10~사14).
-- 제보에 더하는 칸: 삭제 요청으로 가린 시각과 사유의 종류, 운영자가 판단해 다시 보이게 한 시각.
-- 가린 제보는 공개 목록에 위치와 "가려 둠"만 나가고 메모·사진·별명은 나가지 않는다. 다시 보이게 된 제보에는 다시 삭제 요청을 받지 않는다.
alter table public.reports
  add column if not exists hidden_at     timestamptz,
  add column if not exists hidden_reason text check (hidden_reason in ('face', 'home', 'car', 'other')),
  add column if not exists restored_at   timestamptz;

-- 문의와 삭제 요청. 한 건마다 한 줄이다.
--   kind: use(이용 문의) / bug(오류 신고) / report(제보에 대한 신고) / privacy(개인정보 요청, 10일) / takedown(삭제 요청, 로그인 없이, 30일)
--   문의는 보낸 사람의 계정(author_id)에 묶이고 탈퇴하면 함께 지워진다.
--   삭제 요청은 계정이 없다. 요청한 사람은 화면에 한 번 보여 준 조회 번호로 결과를 본다. 서버에는 그 번호를 바꾼 값(lookup_hash)만 둔다.
--   report_author_id는 가려진 제보를 쓴 사람이다. 그 사람의 "내 제보"에 사유의 종류와 결과를 보이려고 둔다(요청한 사람이 누구인지는 어디에도 없다).
create table if not exists public.inquiries (
  id                uuid primary key default gen_random_uuid(),
  kind              text not null check (kind in ('use', 'bug', 'report', 'privacy', 'takedown')),
  author_id         uuid references auth.users (id) on delete cascade,
  status            text not null default 'waiting' check (status in ('waiting', 'answered', 'decided')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  due_at            timestamptz not null,              -- 이 날까지 답한다. 개인정보 요청 10일, 삭제 요청 30일, 그 밖 3일
  answered_at       timestamptz,                       -- 운영자가 마지막으로 답하거나 판단한 시각. 보관 기간(1년)을 여기서 센다
  user_unread       boolean not null default false,    -- 문의한 사람이 아직 읽지 않은 답이 있다
  -- 삭제 요청에만 쓰는 칸
  report_id         uuid references public.reports (service_request_id) on delete set null,
  report_code       text,                              -- 가린 제보의 종류. 제보가 지워져도 결과 화면에 보이려고 따로 둔다
  report_requested  timestamptz,                       -- 가린 제보를 받은 날. 같은 까닭
  report_author_id  uuid references auth.users (id) on delete set null,
  author_unread     boolean not null default false,    -- 제보를 쓴 사람이 아직 보지 않은 소식(요청이 들어옴, 판단함)이 있다
  reason            text check (reason in ('face', 'home', 'car', 'other')),
  lookup_hash       text,
  sender_hash       text,                              -- 한 곳에서 하루 3건까지 세는 값. 접속 주소를 날짜와 섞어 바꾼 값이다
  decision          text check (decision in ('remove', 'photo', 'restore')),
  check ((kind = 'takedown') = (author_id is null))
);
create index if not exists inquiries_author_idx on public.inquiries (author_id, created_at desc);
create index if not exists inquiries_report_author_idx on public.inquiries (report_author_id);
create index if not exists inquiries_status_idx on public.inquiries (status, due_at);
create unique index if not exists inquiries_lookup_key on public.inquiries (lookup_hash) where lookup_hash is not null;

-- 문의 안에서 주고받은 글. 고치지 않고 아래로 쌓기만 한다.
--   who: user(문의한 사람) / operator(운영자) / requester(삭제를 요청한 사람) / author(가려진 제보를 쓴 사람의 까닭)
create table if not exists public.inquiry_messages (
  id          uuid primary key default gen_random_uuid(),
  inquiry_id  uuid not null references public.inquiries (id) on delete cascade,
  who         text not null check (who in ('user', 'operator', 'requester', 'author')),
  body        text not null check (char_length(body) between 1 and 1000),
  created_at  timestamptz not null default now()
);
create index if not exists inquiry_messages_idx on public.inquiry_messages (inquiry_id, created_at);

alter table public.inquiries enable row level security;
alter table public.inquiry_messages enable row level security;
revoke all on public.inquiries from anon, authenticated;
revoke all on public.inquiry_messages from anon, authenticated;
grant select, insert, update, delete on public.inquiries to service_role;
grant select, insert, update, delete on public.inquiry_messages to service_role;

-- 2026-12-03: 제보 검사와 승인 (문서/설계_구조.html 5·9절, 사용자 결정: 세 번 불합격은 사람에게, 반려는 사람이).
-- review: pending(검사 대기) / ai_passed(AI 통과) / needs_human(사람 확인 필요) / approved(승인, 지도에 보임) / rejected(반려)
-- 이 칸이 생기기 전의 제보는 이미 공개돼 있었으므로 approved로 둔다. 새 제보는 서버가 pending으로 넣는다.
alter table public.reports
  add column if not exists review        text not null default 'approved' check (review in ('pending', 'ai_passed', 'needs_human', 'approved', 'rejected')),
  add column if not exists reject_reason text check (reject_reason in ('no_trash', 'face_plate', 'memo_personal', 'out_or_dup')),
  add column if not exists reject_note   text check (char_length(reject_note) <= 300),
  add column if not exists reviewed_at   timestamptz,
  add column if not exists appeal_at     timestamptz,                 -- "다시 봐 주세요"를 누른 시각(한 번만)
  add column if not exists author_news   boolean not null default false;  -- 제보자가 아직 보지 않은 소식(승인, 반려)
create index if not exists reports_review_idx on public.reports (review, requested_datetime);

-- 작업 기록. 검사 한 걸음마다 한 줄을 쌓는다. 앞 줄은 지우지 않고, 총괄이 불합격을 준 담당의 답은 void로 표시만 한다.
create table if not exists public.work_log (
  id          uuid primary key default gen_random_uuid(),
  report_id   uuid not null references public.reports (service_request_id) on delete cascade,
  step        text not null,        -- program_check, inspect, supervise, ai_passed, handoff, approve, reject, appeal
  actor       text not null,        -- program, inspector(담당 Sonnet), supervisor(총괄 Opus), operator(운영자), author(제보자)
  attempt     int,
  model       text,
  cost        numeric,              -- 어림 비용(달러)
  result      jsonb,
  void        boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists work_log_report_idx on public.work_log (report_id, created_at);
create index if not exists work_log_created_idx on public.work_log (created_at);
alter table public.work_log enable row level security;
revoke all on public.work_log from anon, authenticated;
grant select, insert, update, delete on public.work_log to service_role;

-- 2026-12-03: 쓰레기통 제보(litter_bin). 근거: 참고자료/쓰레기통_제보_원문/ (국내_조사_정리.md, 해외_조사_정리.md)
--   bin_kind: general(일반쓰레기) / recycle(재활용) / both(둘 다). 모르면 비어 있다. 국내 공개 자료와 제보 앱이 이 둘로 가른다.
--   seen_*: "아직 있어요"를 누른 사람 수와 마지막으로 누른 때(OpenStreetMap의 check_date와 같은 쓰임).
--   gone_*: "없어졌어요"를 누른 사람 수와 마지막으로 누른 때. 운영자가 "그대로 두기"를 누르면 0으로 돌아간다.
--   지도에서 내린 쓰레기통은 지우지 않고 status를 closed로 둔다.
alter table public.reports
  add column if not exists bin_kind     text,
  add column if not exists seen_count   int not null default 0,
  add column if not exists seen_last_at timestamptz,
  add column if not exists gone_count   int not null default 0,
  add column if not exists gone_last_at timestamptz;
-- 종류와 반려 사유의 목록을 다시 건다(쓰레기통 장소, "공공 쓰레기통이 보이지 않아요"를 더함)
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.reports'::regclass and contype = 'c'
      and (pg_get_constraintdef(oid) like '%reject_reason%' or pg_get_constraintdef(oid) like '%bin_kind%')
  loop
    execute format('alter table public.reports drop constraint %I', c);
  end loop;
end $$;
-- (종류의 목록 reports_service_code_check는 위쪽 "값의 범위를 다시 건다"에서 litter_bin까지 넣어 다시 건다)
alter table public.reports
  add constraint reports_reject_reason_check check (reject_reason in ('no_trash', 'face_plate', 'memo_personal', 'out_or_dup', 'no_bin', 'not_cleaned', 'not_same')),
  add constraint reports_bin_kind_check      check (bin_kind is null or (service_code = 'litter_bin' and bin_kind in ('general', 'recycle', 'both')));
create index if not exists reports_gone_idx on public.reports (gone_last_at desc) where gone_count > 0;
-- work_log의 step에 seen, gone, gone_cleared, bin_closed가, actor에 resident(주민)가 더해졌다. 누가 눌렀는지는 계정 번호가 아니라 바꾼 값(result.by)으로만 남는다.

-- 표가 바뀐 것을 서버 창구(PostgREST)에 바로 알린다.
notify pgrst, 'reload schema';

-- 확인: 여섯 줄이 모두 rowsecurity = true 로 나오면 된 것이다.
select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename in ('reports', 'place_overrides', 'profiles', 'inquiries', 'inquiry_messages', 'work_log') order by tablename;

-- ---------- 2026-12-03 밤: 현장 담당 AI의 답을 제보에 둔다 ----------
-- ai_scene: 현장 담당이 사진에서 읽은 것. 무단투기·비공식 배출 장소는 { trash_present, trash_kinds, amount, matches_report_kind, reason },
--   쓰레기통은 { bin_present, bin_seen, reason }. 나중에 같은 곳의 제보를 묶고 "오늘 갈 곳"을 만들 때 읽는다.
-- 이 칸이 없어도 검사는 돈다(서버가 상태만 적는다). 공개 목록에는 내주지 않는다.
-- work_log의 step에 privacy, scene, judge, decide가, actor에 privacy_a, privacy_b(공개 담당 둘), scene(현장 담당)이 더해졌다. supervisor는 이제 어긋난 것만 판정하는 총괄이다.
alter table public.reports add column if not exists ai_scene jsonb;

-- ---------- 2026-12-03 밤: 운영자의 부분 가리기 ----------
-- photo_redacted_at: 운영자가 사진의 일부(남은 얼굴, 번호판, 문패)를 가려 덮어쓴 시각. 제보한 분의 "내 제보"에 "사진의 일부를 가려 올렸습니다"를 보이는 데 쓴다.
-- 가리기 전 사진은 보관하지 않는다(보관함의 같은 경로에 덮어쓴다). 이 칸이 없어도 가리기는 되고 작업 기록(step redact)에는 남는다.
-- work_log의 step에 locate(actor locator: 자리 찾기 AI), boxes(프로그램이 거른 네모), redact(운영자가 가림)가 더해졌다.
alter table public.reports add column if not exists photo_redacted_at timestamptz;

-- ---------- 2026-12-03 밤: 삭제 요청의 판단에 "그 부분만 가리고 다시 보이게"(redact) ----------
-- inquiries.decision의 값에 redact를 더한다. 이 명령을 실행하기 전에는 진짜 표에서 이 판단을 저장하지 못한다(다른 세 판단은 그대로 된다).
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.inquiries'::regclass and pg_get_constraintdef(oid) like '%decision%' loop
    execute format('alter table public.inquiries drop constraint %I', c);
  end loop;
end $$;
alter table public.inquiries add constraint inquiries_decision_check check (decision in ('remove', 'photo', 'redact', 'restore'));

-- ---------- 2026-12-03 늦은 밤: 같은 곳 제보 묶기 ----------
-- same_as: 이 제보가 묶인 대표 제보의 번호. 비어 있으면 대표이거나 묶이지 않은 제보. 운영자가 승인할 때 정한다(견주기 AI는 제안만 한다).
--   대표가 지워지면 비게 되고(on delete set null), 서버가 남은 것 가운데 가장 먼저 들어온 것을 새 대표로 옮긴다.
-- 견주기용 작은 사진은 보관함 report-photos의 reports/{번호}.small.jpg에 둔다(가린 사진을 줄인 것, 공개로 내주지 않음).
-- work_log의 step에 match(actor matcher: 견주기 AI, 또는 program: 건너뜀), group_head, ungroup이 더해졌다.
alter table public.reports add column if not exists same_as uuid references public.reports (service_request_id) on delete set null;
alter table public.reports add column if not exists same_as_at timestamptz;
create index if not exists reports_same_as_idx on public.reports (same_as);

-- ---------- 2026-12-03 늦은 밤: 지자체 공개 자료의 쓰레기통 ----------
-- 자료는 화면 쪽 파일(public/bins/public-bins.json)에 있고 이 표는 알림만 둔다. 한 줄에 한 일이고 지우지 않는다.
--   kind: gone(주민의 "없어졌어요"), hidden(운영자가 지도에서 내림), cleared(운영자가 알림을 비움)
--   bin_id: p{위도×10만}_{경도×10만}. by_hash: 누른 사람을 알아볼 수 없게 바꾼 값(같은 사람이 두 번 세어지지 않게). 운영자의 줄은 'operator'.
create table if not exists public.public_bin_flags (
  id          uuid primary key default gen_random_uuid(),
  bin_id      text not null check (bin_id ~ '^p[0-9]{6,8}_[0-9]{7,9}$'),
  kind        text not null check (kind in ('gone', 'hidden', 'cleared')),
  by_hash     text not null,
  lat         double precision,
  long        double precision,
  place       text check (place is null or char_length(place) <= 80),
  created_at  timestamptz not null default now()
);
create index if not exists public_bin_flags_bin_idx on public.public_bin_flags (bin_id, created_at);
alter table public.public_bin_flags enable row level security;
revoke all on public.public_bin_flags from anon, authenticated;
grant select, insert on public.public_bin_flags to service_role;

-- ---------- 2026-12-03 늦은 밤: "치워졌어요" 제보 ----------
-- cleanup: 지도의 무단투기·비공식 배출 장소 제보(target_id)가 치워졌다고 주민이 알린 것. 공개 지도에 찍지 않는다.
--   현장 담당·견주기 담당·총괄이 검증하고 운영자가 승인하면 target과 묶인 제보가 status closed가 된다.
-- work_log의 step에 judge_cleanup, cleanup_decide, cleaned, hide_op, unhide_op, close_op이 더해졌다.
alter table public.reports add column if not exists target_id uuid references public.reports (service_request_id) on delete set null;
alter table public.reports drop constraint if exists reports_service_code_check;
alter table public.reports add constraint reports_service_code_check check (service_code in ('dumping', 'unofficial_spot', 'place_fix', 'litter_bin', 'cleanup'));

-- ---------- 2026-12-03 저녁: 사진 기한, 지운 기록, 다시 생긴 곳, 아직 그대로예요 ----------
-- closed_at: 지도에서 내린 때. 내린 지 1년이 지나면 그 제보의 사진을 지우고(줄은 남김), 1년 안의 것은 같은 자리의 새 제보에 "다시 생긴 곳"으로 센다.
--   이 칸이 없으면 서버는 updated_datetime으로 셈한다(나중에 다른 칸이 고쳐지면 늦게 지워질 수 있다).
-- confirmed_at: 제보한 분이 "아직 그대로예요"를 누른 때. 지도 카드의 "마지막으로 알려진 날"에 쓴다.
alter table public.reports add column if not exists closed_at timestamptz;
alter table public.reports add column if not exists confirmed_at timestamptz;
update public.reports set closed_at = updated_datetime where status = 'closed' and closed_at is null;

-- 치워졌다는 제보의 반려 사유 둘(아직 치워지지 않았어요, 같은 자리인지 알 수 없어요)
alter table public.reports drop constraint if exists reports_reject_reason_check;
alter table public.reports add constraint reports_reject_reason_check check (reject_reason in ('no_trash', 'face_plate', 'memo_personal', 'out_or_dup', 'no_bin', 'not_cleaned', 'not_same'));

-- deletion_log: 지운 사실만 남긴다(무엇을, 왜, 누가, 언제). 제보의 내용·사진·계정 번호는 넣지 않는다. 덧붙이기만 하고 지우지 않는다.
--   근거: 개인정보 처리 통합 안내서(2025-07) 108쪽이 인용한 표준 개인정보 보호지침 제10조(파기에 관한 사항을 기록·관리), Signalen의 지운 기록 표.
--   what: report(줄과 사진) | photo(사진만). why: author(본인이 지움), op_purge(운영자 강제 삭제), takedown(삭제 요청), target_removed(원래 제보와 함께),
--         cleanup_7d(치운 뒤 사진 7일), closed_1y(내린 제보 사진 1년), op_now(운영자가 사진만 지금 지움). by: author | operator | program
create table if not exists public.deletion_log (
  id                 uuid primary key default gen_random_uuid(),
  report_id          uuid not null,
  service_code       text not null,
  what               text not null check (what in ('report', 'photo')),
  why                text not null check (char_length(why) <= 40),
  by                 text not null check (by in ('author', 'operator', 'program')),
  requested_datetime timestamptz,
  deleted_at         timestamptz not null default now()
);
create index if not exists deletion_log_at_idx on public.deletion_log (deleted_at desc);
alter table public.deletion_log enable row level security;
revoke all on public.deletion_log from anon, authenticated;
grant select, insert on public.deletion_log to service_role;
notify pgrst, 'reload schema';

-- ---------- 2026-12-04: 써 본 뒤 고친 것 ----------
-- 별명을 바꾼 때. 바꾼 날부터 180일 동안 다시 못 바꾼다(사용자 요청, src/words.js의 NICK_CHANGE_DAYS). 처음 정한 것은 바꾼 것으로 치지 않는다
alter table public.profiles add column if not exists nickname_changed_at timestamptz;

-- 장소 메모: 배출 장소·쓰레기통·제보 표시에 이용자가 남기는 짧은 글. 다른 이용자가 좋아요를 누르고, 가장 많이 받은 것이 카드에 BEST로 보인다.
--   target: 'r:제보 번호' | 'o:공식 배출 장소 번호' | 'p:공공 쓰레기통 번호'. 2~80자. 신고가 들어오면 hidden_at을 적어 가린다.
--   메모는 쓴 사람이 지우거나 탈퇴하면 함께 지운다(on delete cascade).
create table if not exists public.place_memos (
  id          uuid primary key default gen_random_uuid(),
  target      text not null check (target ~ '^(r|o|p):[A-Za-z0-9_-]{1,40}$'),
  author_id   uuid not null references auth.users (id) on delete cascade,
  body        text not null check (char_length(body) between 2 and 80),
  show_name   boolean not null default false,
  hidden_at   timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists place_memos_target_idx on public.place_memos (target, created_at desc);
create index if not exists place_memos_author_idx on public.place_memos (author_id, created_at desc);
alter table public.place_memos enable row level security;
revoke all on public.place_memos from anon, authenticated;
grant select, insert, update, delete on public.place_memos to service_role;

-- 좋아요: 한 사람이 한 메모에 한 번. 다시 누르면 지운다
create table if not exists public.memo_likes (
  memo_id     uuid not null references public.place_memos (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (memo_id, user_id)
);
alter table public.memo_likes enable row level security;
revoke all on public.memo_likes from anon, authenticated;
grant select, insert, delete on public.memo_likes to service_role;
notify pgrst, 'reload schema';

-- 신고하기(삭제 요청을 합침): 로그인한 사람만 받는다. 신고한 사람의 계정(author_id)을 적고, 결과는 그 사람의 문의함에 보인다.
--   사유: obscene(신체 노출·음란), face(얼굴·몸), private(전화번호·주소·문패·번호판), abuse(욕설·비방·혐오), spam(쓰레기와 상관없음), other(그 밖의 권리침해).
--   home·car는 예전 삭제 요청의 사유라 남긴다.
alter table public.inquiries drop constraint if exists inquiries_check;
alter table public.inquiries drop constraint if exists inquiries_reason_check;
alter table public.inquiries add constraint inquiries_reason_check check (reason is null or reason in ('obscene', 'face', 'private', 'abuse', 'spam', 'other', 'home', 'car'));
alter table public.reports drop constraint if exists reports_hidden_reason_check;
alter table public.reports add constraint reports_hidden_reason_check check (hidden_reason is null or hidden_reason in ('obscene', 'face', 'private', 'abuse', 'spam', 'other', 'home', 'car'));
notify pgrst, 'reload schema';

-- 2026-12-04: 닉네임을 숨긴 장소 메모의 익명 번호(장소마다 1부터, 저장할 때 정함). 지운 번호는 당겨지지 않는다.
alter table public.place_memos add column if not exists anon_no int;
