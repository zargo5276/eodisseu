// 어디쓰의 서버. 화면의 요청을 받아 값을 검사하고 저장소(store.js)를 부른다.
//   GET    /api/reports                  공개 지도에 찍는 제보 목록. 위치는 50m 칸으로 뭉개서 내준다. 닉네임 공개를 켠 제보에만 닉네임을 붙인다
//   POST   /api/reports                  제보 하나를 넣는다. 로그인하고 닉네임을 정한 사람만. 사람이 지도에서 스스로 정한 좌표만 받는다
//   PUT    /api/reports/{번호}/photo     방금 넣은 제보에 사진 한 장을 붙인다. 휴대폰에서 줄이고 가린 JPEG만 받는다
//   PUT    /api/reports/{번호}/original  가리기 전 사진을 따로 보관한다. 담당자만 본다. 공개로 내주는 길은 없다
//   GET    /api/reports/{번호}/photo     공개 제보의 사진. 보관함의 한 시간짜리 주소로 넘겨 준다
//   GET    /api/places/overrides         담당자가 고쳐 놓은 배출 장소의 좌표
//   --- 로그인한 사람만 (Authorization: Bearer <입장권>) ---
//   GET    /api/me                       내 닉네임과 동의 기록. 아직 안 정했으면 profile: null
//   PUT    /api/me                       닉네임을 정하거나 바꾼다. 처음에는 만 14세 확인과 이용약관 동의가 있어야 한다
//   DELETE /api/me                       탈퇴. 계정과 닉네임을 지운다. 제보는 작성자 연결만 끊고 남는다
//   GET    /api/me/reports               내가 보낸 제보 전부
//   PATCH  /api/me/reports/{번호}        내 제보의 닉네임 공개를 켜고 끈다
//   DELETE /api/me/reports/{번호}        내 제보를 사진과 함께 지운다
//   GET    /api/me/unread                아직 읽지 않은 문의 답과 내 제보에 온 삭제 요청 소식의 수
//   GET    /api/me/inquiries             내 문의 목록 / POST 새 문의
//   GET    /api/me/inquiries/{번호}      문의 하나와 주고받은 글. 열면 "읽음"이 된다
//   POST   /api/me/inquiries/{번호}/messages  같은 문의 안에서 이어 묻는다
//   GET    /api/me/takedowns             내 제보에 들어온 삭제 요청(사유의 종류와 결과만. 요청한 사람의 글은 내주지 않는다)
//   POST   /api/me/takedowns/{번호}/objection 가려진 내 제보가 남아야 하는 까닭을 한 번 적는다
//   --- 로그인하지 않아도 ---
//   POST   /api/reports/{번호}/takedown  삭제 요청. 받는 즉시 제보를 가리고 조회 번호를 한 번 돌려준다
//   POST   /api/takedowns/lookup         조회 번호로 삭제 요청의 결과를 본다
//   --- 운영자만 (로그인한 계정 번호가 env.ADMIN_USER_IDS에 있어야 한다) ---
//   GET    /api/admin/me                 운영자인지와 내 계정 번호 (운영자 설정을 할 때 쓴다)
//   GET    /api/admin/queue              기다리는 일, 답한 일 수, 지울 때가 된 기록 수
//   GET    /api/admin/inquiries/{번호}   문의나 삭제 요청 하나. 삭제 요청이면 가린 제보 전체를 붙인다
//   POST   /api/admin/inquiries/{번호}/answer  문의에 답한다. 거절·연기하면 이유와 이의 방법이 있어야 한다
//   POST   /api/admin/inquiries/{번호}/decide  삭제 요청을 판단한다: remove / photo / redact(그 부분만 가리고 다시 보이게) / restore
//   PUT    /api/admin/reports/{번호}/photo     운영자가 일부를 가린 사진으로 덮어쓴다
//   POST   /api/admin/reports/{번호}/ungroup   같은 곳 제보 묶기를 푼다
//   GET    /api/admin/groups                   묶인 제보 목록
//   GET    /api/public-bins/hidden             운영자가 지도에서 내린 공개 자료 쓰레기통의 번호(누구나)
//   POST   /api/public-bins/gone               공개 자료 쓰레기통에 "없어졌어요"(로그인하고 닉네임을 정한 사람)
//   GET    /api/admin/public-bins              없어졌다는 공개 자료 쓰레기통
//   POST   /api/admin/public-bins/hide|keep    지도에서 내리기 / 그대로 두기
//   POST   /api/admin/reports/{번호}/locate    가릴 곳 표시 AI를 불러 얼굴·번호판·문패의 네모를 받는다
//   GET    /api/admin/reports/{번호}/photo     가려 둔 제보의 사진(운영자만)
//   POST   /api/admin/purge              답한 지 1년이 지난 문의와 삭제 요청 기록을 지운다
//   그 밖의 주소                         public/ 의 파일
// 칸 이름은 Open311 GeoReport v2에 맞췄다. 열쇠는 코드에 없고 env로만 받는다.
import { openStore } from './store.js';
import { advance, summarize, aiCallsToday, findBoxes, REJECT_REASONS, nearbyCandidates, GROUP_KINDS } from './review.js';
import { notify } from './notify.js';
import { nicknameProblem, textProblem, NICK_CHANGE_DAYS } from './words.js';
import { photoDue, dropPhoto, expirePhotos, logDeletion, recurOf, lastSeen, closedAt, ASK_STILL_MS, OLD_REPORT_MS, RECUR_KINDS } from './retention.js';
// 승인된 제보만 다른 사람에게 보인다(2026-12-03). 검사 칸이 없던 옛 제보는 승인으로 본다
const isApproved = r => (r.review ?? 'approved') === 'approved';
const REVIEW_DUE_MS = 7 * 24 * 3600 * 1000;   // "보통 3일, 늦어도 7일 안에 확인합니다"

const SERVICES = {
  dumping: '무단투기 장소',
  unofficial_spot: '비공식 배출 장소 (공식 배출 장소가 아닌데 내놓으면 수거해 가는 곳)',
  place_fix: '배출 장소의 위치 바로잡기',   // 공개 지도에 찍지 않는다. 담당자가 보고 장소를 옮긴다
  litter_bin: '쓰레기통 장소 (길에 놓인 공공 쓰레기통)',
  cleanup: '치워졌다는 제보',   // 2026-12-03 늦은 밤. 지도의 무단투기·비공식 배출 장소 제보(target_id)가 치워졌다고 알림. 공개 지도에 찍지 않는다   // 2026-12-03. 근거: 참고자료/쓰레기통_제보_원문/
};
// 쓰레기통에 버릴 수 있는 것. 국내 공개 자료(종로구·강동구·양주시)와 제보 앱이 모두 일반쓰레기/재활용 둘로 가른다. 모르면 비워 둔다
const BIN_KINDS = { general: '일반쓰레기', recycle: '재활용', both: '일반쓰레기와 재활용 둘 다' };
const GONE_NOTE = 1;   // "없어졌어요"가 이만큼 모이면 운영자에게 알린다
const BIN_GAP_M = 10;  // 이 거리 안에 이미 쓰레기통 제보가 있으면 새로 받지 않는다(선례: 통 사이 최소 10m)
const metersBetween = (a, b) => { const dy = (a.lat - b.lat) * 111320, dx = (a.long - b.long) * 111320 * Math.cos(a.lat * Math.PI / 180); return Math.hypot(dx, dy); };
// 시연 지역(경산시 하양읍)을 넉넉히 감싸는 네모. 이 밖의 좌표는 받지 않는다. public/config.js의 area와 같은 값이다.
const AREA = { latMin: 35.86, latMax: 35.99, longMin: 128.74, longMax: 128.92 };
const DAILY_LIMIT = 20;          // 한 곳에서 하루에 넣을 수 있는 제보 수
const LAT_STEP = 0.00045;        // 위도 약 50m
const LONG_STEP = 0.00055;       // 북위 36도에서 경도 약 50m
const PHOTO_MAX = 2 * 1024 * 1024;     // 사진 한 장의 크기. 보관함의 제한과 같다
const PHOTO_WINDOW_MS = 15 * 60 * 1000; // 제보를 넣고 이 시간 안에만 사진을 붙일 수 있다
const PUBLIC_KINDS = ['dumping', 'unofficial_spot', 'litter_bin'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// 닉네임: 2~12자, 한글·영문·숫자. supabase/reports.sql의 profiles 규칙과 같다.
// 닉네임 규칙은 words.js에 있다(2026-12-04에 사칭·욕설·전화번호 꼴 막기를 더함)
const profileView = p => ({ nickname: p.nickname, age14_at: p.age14_at, terms_at: p.terms_at, notice_at: p.notice_at, nickname_changed_at: p.nickname_changed_at ?? null });

// 문의와 삭제 요청 (근거: 문서/계정·동의·요청_법령과_국내사례.html 법4·법5, 사10~사14)
const INQ_KINDS = { use: '이용 문의', bug: '오류 신고', report: '제보에 대한 신고', privacy: '개인정보 요청' };
// 신고하기(2026-12-04, 삭제 요청을 합침. 사용자: "불건전한 사진도 있을 수 있으니 신고하기로 통합"). 로그인한 사람만 받는다.
//   근거와 사례: 참고자료/사용후_개선_조사/신고하기와_장소메모.md A절(카카오 권리침해·유해 신고, 디시 신고 화면, 당근 가이드라인, KISO).
//   home·car는 예전 삭제 요청의 사유라 지난 기록을 읽을 때만 쓴다.
const REASONS = { obscene: '신체 노출·음란한 사진', face: '얼굴이나 몸을 알아볼 수 있어요', private: '전화번호·주소·문패·번호판이 보여요', abuse: '욕설·비방·혐오', spam: '쓰레기와 상관없어요(광고·장난·도배)', other: '그 밖에 내 권리를 침해해요', home: '내 집이나 가게가 나왔어요', car: '내 차가 나왔어요' };
const REPORT_REASONS = ['obscene', 'face', 'private', 'abuse', 'spam', 'other'];
// 신고 1건에 바로 가리는 사유(음란, 사람·개인정보 노출, 당사자의 권리침해). 나머지(욕설, 상관없음)는 서로 다른 두 사람이 신고하면 가린다
const HIDE_AT_ONCE = ['obscene', 'face', 'private', 'other', 'home', 'car'];
const LIKE_DAILY = 200, INQ_FOLLOW_DAILY = 30;   // 2026-12-04 점검: 좋아요와 문의 이어 쓰기의 하루 한도
const REPORT_DAILY = 5;                           // 한 계정이 하루에 보낼 수 있는 신고
const DAY_MS = 24 * 3600 * 1000;
const DUE_DAYS = { privacy: 10, takedown: 30 };   // 개인정보 요청은 시행령의 10일, 삭제 요청은 정보통신망법 제44조의2 제4항의 30일. 그 밖은 보통 3일
const KEEP_MS = 365 * DAY_MS;                      // 답하거나 판단한 뒤 이만큼 두고 지운다
const INQ_DAILY = 10;                              // 한 계정이 하루에 보낼 수 있는 새 문의
const TAKEDOWN_DAILY = 3;                          // 한 곳에서 하루에 보낼 수 있는 삭제 요청
const INQ_MAX = 500, NOTE_MAX = 1000, DETAIL_MAX = 300;
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 헷갈리는 I, O, 0, 1을 뺀 32글자
const adminIds = env => String(env.ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
const dueFrom = (kind, from = Date.now()) => new Date(from + (DUE_DAYS[kind] || 3) * DAY_MS).toISOString();
const todayStart = () => new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
// 조회 번호: 12글자(60비트)를 4글자씩 끊는다. 서버에는 번호 자체가 아니라 바꾼 값만 둔다.
function newCode() {
  const s = [...crypto.getRandomValues(new Uint8Array(12))].map(x => CODE_ABC[x % 32]).join('');
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
async function codeHash(code, env) {
  const plain = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (plain.length !== 12) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`lookup|${plain}|${hashSalt(env)}`));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const cleanText = (v, max) => { const s = typeof v === 'string' ? v.trim() : ''; return s && s.length <= max ? s : null; };

// 모든 응답에 붙이는 보안 머리말 (근거: OWASP HTTP Security Response Headers Cheat Sheet, 문서/보안_점검.html)
//   nosniff: 브라우저가 파일 종류를 멋대로 짐작하지 않게 / Referrer-Policy: 다른 사이트로 갈 때 주소 전체를 넘기지 않게
//   frame-ancestors 'none'·X-Frame-Options: 다른 사이트가 어디쓰를 자기 화면 안에 넣지 못하게(속임 누르기 막기)
//   Permissions-Policy: 위치·카메라는 어디쓰 자신만, 마이크는 아무도
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=()',
};

// 사진 파일 앞머리의 부가 정보(EXIF: 찍은 곳의 위도·경도, 시각, 기기)와 메모·설명 칸을 잘라 낸다(2026-12-04 점검).
//   주민 화면은 사진을 다시 그려 이미 지우지만, 화면을 거치지 않고 올린 사진도 위치가 남지 않게 서버에서 한 번 더 지운다(처리방침 "사진의 위치는 받지 않는다").
//   지우는 칸: APP1(EXIF·XMP), APP13(Photoshop·IPTC), COM(주석). 색 정보(APP2 ICC)와 그림 데이터는 그대로 둔다. 모양이 이상하면 손대지 않고 그대로 돌려준다.
export function stripJpegMeta(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return bytes;
  const keep = [bytes.subarray(0, 2)];
  let i = 2, sos = false;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xFF) return bytes;
    const marker = bytes[i + 1];
    if (marker === 0xDA) { keep.push(bytes.subarray(i)); sos = true; break; }   // 그림 데이터 시작: 나머지는 그대로
    if (marker === 0xD8 || (marker >= 0xD0 && marker <= 0xD7) || marker === 0x01) { keep.push(bytes.subarray(i, i + 2)); i += 2; continue; }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2 || i + 2 + len > bytes.length) return bytes;
    if (!(marker === 0xE1 || marker === 0xED || marker === 0xFE)) keep.push(bytes.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  if (!sos) return bytes;   // 그림 데이터를 찾지 못한 파일은 손대지 않는다(잘라 내면 사진이 망가진다)
  const out = new Uint8Array(keep.reduce((n, b) => n + b.length, 0));
  let o = 0; for (const b of keep) { out.set(b, o); o += b.length; }
  return out;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const fail = (status, message) => json({ error: message }, status);
// 공개 지도에 내줄 위치. 칸의 가운데로 옮긴다.
const blur = (value, step) => Number(((Math.floor(value / step) + 0.5) * step).toFixed(6));
// 화면에 내주는 꼴. 보낸 곳을 가르는 값, 계정 번호, 정확한 위치, 보관함 안의 경로는 내주지 않는다.
// 닉네임은 작성자가 공개를 켠 제보에만 붙인다.
// 쓰레기통은 찾아갈 수 있어야 하므로 옮기지 않고 정한 자리 그대로(약 1m 단위) 내준다. 공공 시설물의 자리이고, 사람이 지도에서 정한 좌표다.
const fullView = (r, nickname = null) => ({
  service_request_id: r.service_request_id, service_code: r.service_code,
  // 2026-12-04부터 모든 종류를 정한 자리 그대로(약 1m 단위) 내준다. 사용자: "수십 미터 옮겨진 점으로 보이면 이 서비스의 의미가 없다".
  //   50m로 흐렸던 원래 이유(특정 집을 지목하는 지도가 되지 않게)는 "사진은 공개하지 않는다"가 함께였는데, 지금은 가린 사진이 공개되어 흐려도
  //   어느 집인지 보인다. 그래서 위치 대신 사진의 문패·간판을 운영자가 승인 때 가리고, 집·가게를 탓하는 제보는 약관으로 막는다.
  //   근거: 참고자료/사용후_개선_조사/위치_권한_닉네임.md 1절(FixMyStreet는 좌표를 소수 여섯 자리로 공개). blur()는 되돌릴 때를 위해 남긴다
  lat: Number(Number(r.lat).toFixed(5)), long: Number(Number(r.long).toFixed(5)), exact: true,
  ...(r.service_code === 'litter_bin'
    ? { bin_kind: r.bin_kind ?? null, gone_count: r.gone_count ?? 0, gone_last_at: r.gone_last_at ?? null, seen_count: r.seen_count ?? 0, seen_last_at: r.seen_last_at ?? null }
    : {}),
  description: r.description ?? null, status: r.status, requested_datetime: r.requested_datetime,
  // 가리기 전 사진이 있는지와 그 경로(original_path)는 내주지 않는다
  has_photo: Boolean(r.media_path), photo_source: r.photo_source ?? null,
  // 사진을 찍은 때는 날짜만 내준다(2026-12-04 점검: 시각까지 공개하면 그 사람이 그 시각 그 자리에 있었다는 것이 드러난다)
  photo_taken_at: r.photo_taken_at ? String(r.photo_taken_at).slice(0, 10) : null,
  nickname: r.show_name ? nickname : null,
  takedown_closed: Boolean(r.restored_at),   // 운영자가 판단해 다시 보이게 한 제보. 다시 삭제 요청을 받지 않는다
});
// 삭제 요청으로 가린 제보는 번호, 종류, 위치, 가린 날만 내준다. 메모, 사진, 닉네임은 내주지 않는다.
// 가렸다는 사실은 누구나 알 수 있게 한다 (정보통신망법 제44조의2 제2항 뒷부분).
const publicView = (r, nickname = null) => r.hidden_at
  ? { service_request_id: r.service_request_id, service_code: r.service_code, lat: blur(r.lat, LAT_STEP), long: blur(r.long, LONG_STEP), status: r.status, requested_datetime: r.requested_datetime, hidden: true, hidden_at: r.hidden_at }
  : fullView(r, nickname);
// 작성자 본인에게 내주는 꼴. 가려졌어도 자기 글은 보인다. 닉네임 공개 여부와 가린 사유의 종류를 더한다.
const ownView = (r, nickname) => ({ ...fullView(r, nickname), show_name: Boolean(r.show_name), hidden: Boolean(r.hidden_at), hidden_at: r.hidden_at ?? null, hidden_reason: r.hidden_reason ?? null,
  review: r.review ?? 'approved', review_due: new Date(new Date(r.requested_datetime).getTime() + REVIEW_DUE_MS).toISOString(), reviewed_at: r.reviewed_at ?? null,
  photo_redacted: Boolean(r.photo_redacted_at), grouped: Boolean(r.same_as), target_id: r.target_id ?? null,
  reject_reason: r.reject_reason ?? null, reject_name: REJECT_REASONS[r.reject_reason]?.name ?? null, reject_fix: REJECT_REASONS[r.reject_reason]?.fix ?? null, reject_note: r.reject_note ?? null,
  appeal_at: r.appeal_at ?? null, news: Boolean(r.author_news),
  // 지도에서 내린 까닭(치워짐 확인, 운영자, 없어진 쓰레기통)과 "아직 그대로인가요?"(접수나 마지막 확인 4주 뒤, 지도에 보이는 무단투기·비공식 배출 장소)
  status_notes: r.status === 'closed' ? r.status_notes ?? null : null,
  ask_still: r.status === 'open' && isApproved(r) && !r.hidden_at && RECUR_KINDS.includes(r.service_code) && !r.same_as && Date.now() - new Date(r.confirmed_at || r.requested_datetime).getTime() > ASK_STILL_MS });

// 한 곳(대표 제보와 묶인 제보)을 지도에서 내린다(status closed). 줄과 사진은 남긴다. step은 작업 기록의 이름(cleaned: 치워짐 승인, close_op: 운영자가 내림)
// 내린 때(closed_at)를 적고, 그 제보들을 낸 분들의 "내 제보"에 새 소식 표시를 켠다(2026-12-03 저녁. 누가 치워졌다고 알렸는지는 알리지 않는다).
async function closeGroup(store, id, step, extra) {
  const now = new Date().toISOString();
  const head = await store.get(id);
  const kids = (await store.list(2000)).filter(x => x.same_as === id);
  const note = step === 'cleaned' ? '치워졌다는 알림을 운영자가 확인해 지도에서 내림' : '운영자가 지도에서 내림';
  for (const x of [head || { service_request_id: id }, ...kids]) await updateSoft(store, x.service_request_id, { status: 'closed', status_notes: note, closed_at: now, author_news: Boolean(x.author_id), updated_datetime: now });
  await store.addWork({ report_id: id, step, actor: 'operator', result: { members: kids.length + 1, ...extra } });
}
// 2026-12-03 저녁에 더한 칸(closed_at, confirmed_at)은 supabase/reports.sql 끝을 실행해야 생긴다. 없으면 그 칸만 빼고 다시 적는다(나머지는 그대로 된다).
const SOFT_COLUMNS = ['closed_at', 'confirmed_at'];
async function updateSoft(store, id, fields) {
  try { return await store.update(id, fields); }
  catch (e) {
    if (!SOFT_COLUMNS.some(k => k in fields) || !/column|PGRST204|schema cache/i.test(String(e && e.message))) throw e;
    console.error('새 칸이 저장소에 아직 없어 빼고 적었습니다. supabase/reports.sql 끝을 실행해 주세요');
    return store.update(id, Object.fromEntries(Object.entries(fields).filter(([k]) => !SOFT_COLUMNS.includes(k))));
  }
}
// 제보 하나를 지운다(본인, 운영자의 강제 삭제, 삭제 요청의 "지움"이 함께 쓴다). 사진을 먼저 지우고 줄을 지운다(줄을 먼저 지우면 사진의 경로를 잃는다).
//   이 제보에 딸린 "치워졌다는 제보"와 그 사진도 함께 지운다. 남기면 어느 화면에도 나오지 않는 사진이 된다(2026-12-03 저녁, 진짜 저장소 시험에서 찾음).
//   지운 사실(무엇을, 왜, 누가, 언제)만 deletion_log에 남긴다. 작업 기록은 표의 규칙(on delete cascade)대로 함께 지워진다.
export async function removeReport(store, r, why, by) {
  if (r.service_code !== 'cleanup') for (const c of (await store.listCleanups()).filter(c => c.target_id === r.service_request_id)) await removeReport(store, c, 'target_removed', by);
  if (r.media_path) await store.removePhoto(r.media_path);
  if (r.original_path) await store.removePhoto(r.original_path, true);
  await promoteGroup(store, r.service_request_id).catch(() => {});
  await store.remove(r.service_request_id);
  await logDeletion(store, r, 'report', why, by);
}
// 같은 곳 제보(3번 조각): 대표 제보가 지워지거나 반려되면, 묶인 제보 가운데 가장 먼저 들어온 것이 새 대표가 되고 나머지는 그 아래로 옮긴다.
async function promoteGroup(store, id) {
  const kids = (await store.list(500)).filter(r => r.same_as === id).sort((a, b) => String(a.requested_datetime).localeCompare(String(b.requested_datetime)));
  if (!kids.length) return;
  const [head, ...rest] = kids;
  await store.update(head.service_request_id, { same_as: null, same_as_at: null });
  for (const k of rest) await store.update(k.service_request_id, { same_as: head.service_request_id });
  await store.addWork({ report_id: head.service_request_id, step: 'group_head', actor: 'program', result: { from: id, kids: rest.length } });
}
// 공개 목록: 대표 제보에 묶인 제보는 따로 찍지 않고 대표에 "같은 곳 제보 N건"과 마지막 제보 날짜를 붙인다.
//   묶인 제보의 사진·메모·닉네임·시각은 공개하지 않는다(좁은 동네에서 누가 냈는지 짐작될 수 있다. FixMyStreet도 직원 화면에만 둔다).
//   대표가 지도에 없으면(검사 중, 지워짐) 묶인 제보는 따로 보인다. 대표가 가려졌으면 묶인 제보도 함께 가려진다.
function groupForMap(list) {
  const byId = new Map(list.map(r => [r.service_request_id, r])), kids = new Map(), shown = [];
  for (const r of list) {
    const head = r.same_as && byId.get(r.same_as);
    if (head && !head.same_as) { (kids.get(head.service_request_id) || kids.set(head.service_request_id, []).get(head.service_request_id)).push(r); continue; }
    shown.push(r);
  }
  return shown.map(r => ({ r, kids: kids.get(r.service_request_id) || [] }));
}

// 접속 주소와 조회 번호를 바꿀 때 섞는 값. 공개된 기본값이면 표가 새어 나갔을 때 접속 주소를 거꾸로 맞춰 볼 수 있으므로,
// 저장소를 쓰는 서버에서는 env.HASH_SALT(남에게 보이지 않는 설정 값)를 꼭 둔다. 임시 저장 시험에서만 기본값을 허용한다.
function hashSalt(env) {
  if (env.HASH_SALT && env.HASH_SALT.length >= 16) return env.HASH_SALT;
  if (env.ALLOW_MEMORY_STORE === 'on' && !(env.SUPABASE_URL && env.SUPABASE_SECRET_KEY)) return 'eodisseu-test';
  throw new Error('HASH_SALT가 없다');
}

async function senderHash(request, env) {
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'local';
  const day = new Date().toISOString().slice(0, 10);
  const data = new TextEncoder().encode(`${ip}|${day}|${hashSalt(env)}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

// 사람인지 확인(Cloudflare Turnstile). env.TURNSTILE_SECRET이 없으면 확인하지 않고 지나간다(이 PC, 아직 설정하지 않은 서버).
// 화면이 받은 확인표(token)를 Cloudflare에 보내 맞는지 묻는다. 확인표는 5분 동안 한 번만 쓸 수 있다(문서 "Server-side validation").
// Cloudflare에 닿지 못하면 막는다(확인하지 못한 채로 받지 않는다).
async function humanCheck(request, env, token) {
  if (!env.TURNSTILE_SECRET) return true;
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  try {
    const ip = request.headers.get('cf-connecting-ip');
    const res = await fetch(env.TURNSTILE_URL || 'https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token, ...(ip ? { remoteip: ip } : {}) }),
    });
    const out = await res.json();
    if (!out.success) console.error('사람 확인 실패', (out['error-codes'] || []).join(','));
    return out.success === true;
  } catch (e) { console.error('사람 확인을 묻지 못함', e && e.message); return false; }
}

function validate(body) {
  if (!body || typeof body !== 'object') return '보낸 내용을 읽지 못했습니다. 다시 보내 주세요';
  if (body.service_request_id != null && !UUID.test(String(body.service_request_id))) return '제보를 다시 보내 주세요';
  if (!Object.hasOwn(SERVICES, body.service_code)) return '무엇을 알리는지 하나를 골라 주세요';
  const lat = Number(body.lat), long = Number(body.long);
  if (!Number.isFinite(lat) || !Number.isFinite(long)) return '정한 자리를 읽지 못했습니다. 자리를 다시 골라 주세요';
  if (lat < AREA.latMin || lat > AREA.latMax || long < AREA.longMin || long > AREA.longMax) return '지금은 경산시 하양읍 근처의 제보만 받습니다';
  if (body.description != null && (typeof body.description !== 'string' || body.description.length > 200)) return '메모는 200자까지 적을 수 있습니다';
  if (body.show_name != null && typeof body.show_name !== 'boolean') return '닉네임 공개 설정을 읽지 못했습니다. 다시 눌러 주세요';
  const isFix = body.service_code === 'place_fix';
  if (isFix && !/^[0-9A-Za-z_-]{1,40}$/.test(String(body.place_id ?? ''))) return '바로잡을 배출 장소를 다시 골라 주세요';
  if (!isFix && body.place_id != null) return '보낸 내용을 읽지 못했습니다. 다시 보내 주세요';
  if ((body.service_code === 'cleanup') !== (body.target_id != null)) return '치워졌다는 곳을 다시 골라 주세요';
  if (body.target_id != null && !UUID.test(String(body.target_id))) return '치워졌다는 곳을 다시 골라 주세요';
  if (body.bin_kind != null && (body.service_code !== 'litter_bin' || !Object.hasOwn(BIN_KINDS, body.bin_kind))) return '쓰레기통의 종류를 다시 골라 주세요';
  return null;
}

async function handleApi(request, env, url) {
  const store = openStore(env);
  // 입장권을 확인한다. 없으면 { user: null }, 붙었는데 틀리면 { bad: 401 응답 }.
  async function who() {
    const auth = request.headers.get('authorization') || '';
    if (!auth) return { user: null };
    const token = /^Bearer\s+(\S+)$/i.exec(auth)?.[1];
    const user = token ? await store.whoIs(token) : null;
    return user ? { user } : { bad: fail(401, '로그인이 끝났습니다. 다시 로그인해 주세요') };
  }
  // 로그인해야 하는 창구에서 부른다. 로그인하지 않았으면 401.
  async function needUser() {
    const w = await who();
    if (w.bad) return w;
    if (!w.user) return { bad: fail(401, '로그인이 필요합니다. 로그인해 주세요') };
    return w;
  }

  if (url.pathname === '/api/services' && request.method === 'GET') {
    return json(Object.entries(SERVICES).map(([service_code, service_name]) => ({ service_code, service_name })));
  }
  if (url.pathname === '/api/places/overrides' && request.method === 'GET') {
    return json(await store.overrides());
  }

  // ---------- 내 계정 ----------
  if (url.pathname === '/api/me') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    if (request.method === 'GET') {
      const p = await store.profile(user.id);
      return json({ profile: p ? profileView(p) : null, provider: user.provider ?? null, user_id: user.id });
    }
    if (request.method === 'PUT') {
      let body;
      try { body = await request.json(); } catch { return fail(400, '보낸 내용을 읽지 못했습니다. 다시 보내 주세요'); }
      const nickname = String(body?.nickname ?? '').trim();
      const bad = nicknameProblem(nickname);
      if (bad) return fail(400, bad);
      const old = await store.profile(user.id);
      const now = new Date().toISOString();
      // 닉네임을 바꾸면 180일 동안 다시 못 바꾼다(2026-12-04 사용자 요청). 처음 정한 것은 바꾼 것으로 치지 않는다
      if (old && old.nickname !== nickname && old.nickname_changed_at && Date.now() - new Date(old.nickname_changed_at).getTime() < NICK_CHANGE_DAYS * 864e5) {
        const next = new Date(new Date(old.nickname_changed_at).getTime() + NICK_CHANGE_DAYS * 864e5);
        return fail(409, `닉네임은 바꾼 날부터 ${NICK_CHANGE_DAYS}일이 지나야 다시 바꿀 수 있습니다(${next.getFullYear()}년 ${next.getMonth() + 1}월 ${next.getDate()}일부터)`);
      }
      // 처음 정할 때는 만 14세 이상 확인과 이용약관 동의가 있어야 한다. 개인정보 처리는 동의를 받지 않고 안내하며,
      // 안내를 본 채 "시작하기"를 누른 시각을 notice_at으로 남긴다 (통합 안내서 p.129: 필수 동의 대신 고지 후 확인).
      // 시각은 처음 것을 그대로 둔다.
      if (!old && !(body.age14 === true && body.terms === true)) return fail(400, '만 14세 이상 확인과 이용약관 동의에 체크해 주세요');
      const row = { user_id: user.id, nickname, updated_at: now, ...(old ? {} : { age14_at: now, terms_at: now, notice_at: now }), ...(old && old.nickname !== nickname ? { nickname_changed_at: now } : {}) };
      let saved;
      try { saved = await store.saveProfile(old ? { ...old, ...row } : row); }
      catch (e) {
        // supabase/reports.sql을 아직 다시 실행하지 않아 nickname_changed_at 칸이 없으면 그 칸만 빼고 적는다
        if (!/nickname_changed_at|column|PGRST204|schema cache/i.test(String(e && e.message))) throw e;
        const { nickname_changed_at, ...rest } = old ? { ...old, ...row } : row;
        saved = await store.saveProfile(rest);
      }
      if (saved.taken) return fail(409, '이미 쓰는 닉네임입니다. 다른 닉네임을 적어 주세요');
      return json({ profile: profileView(saved.row) }, old ? 200 : 201);
    }
    if (request.method === 'DELETE') {
      // 탈퇴: 계정을 지우면 닉네임 줄은 함께 지워지고 제보의 작성자 칸은 비워진다(supabase/reports.sql의 연결 규칙).
      await store.removeUser(user.id);
      return json({ ok: true });
    }
    return fail(405, '지원하지 않는 요청입니다');
  }
  // 마이페이지의 "내 장소 메모"(2026-12-04): 내가 쓴 메모와 좋아요 수, 익명 번호, 가려졌는지. 장소 이름은 화면이 지도 자료에서 찾는다
  if (url.pathname === '/api/me/memos' && request.method === 'GET') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const list = await store.memosBy(user.id).catch(() => []);
    const likes = await store.likesFor(list.map(m => m.id)).catch(() => []);
    return json(list.map(m => ({ id: m.id, target: m.target, body: m.body, show_name: m.show_name, anon: m.show_name ? null : (m.anon_no ?? null), hidden: Boolean(m.hidden_at), hidden_until: m.hidden_at ? new Date(new Date(m.hidden_at).getTime() + 30 * 864e5).toISOString() : null, created_at: m.created_at, likes: likes.filter(l => l.memo_id === m.id).length })));
  }
  if (url.pathname === '/api/me/reports' && request.method === 'GET') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const p = await store.profile(user.id);
    const mineList = await store.listByAuthor(user.id);
    const out = mineList.map(r => ownView(r, p?.nickname ?? null));
    await Promise.all(mineList.filter(r => r.author_news).map(r => store.update(r.service_request_id, { author_news: false })));
    return json(out);
  }
  // 내 제보의 사진(2026-12-04): 승인 전이거나 반려된 내 제보는 공개 사진 주소가 404라 깨져 보였다. 본인만 이 길로 받는다
  const myPhoto = /^\/api\/me\/reports\/([0-9a-fA-F-]{36})\/photo$/.exec(url.pathname);
  if (myPhoto && request.method === 'GET') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const r = await store.get(myPhoto[1].toLowerCase());
    if (!r || r.author_id !== user.id || !r.media_path) return fail(404, '사진을 찾지 못했습니다');
    const photo = await store.photo(r.media_path);
    if (photo.url) return new Response(null, { status: 302, headers: { location: photo.url, 'cache-control': 'private, no-store' } });
    return new Response(photo.bytes, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, no-store' } });
  }
  // "아직 그대로예요"(2026-12-03 저녁): 제보한 분이 4주 뒤 다시 알려 준다. 지도 카드의 "마지막으로 알려진 날"이 오늘로 바뀐다.
  //   치워졌으면 지도의 "치워졌어요"로 알린다(사진과 AI 검증을 거친다). 근거: FixMyStreet가 4주 뒤 제보자에게 고쳐졌는지 묻는 것.
  const stillId = /^\/api\/me\/reports\/([0-9a-fA-F-]{36})\/still$/.exec(url.pathname);
  if (stillId && request.method === 'POST') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const r = await store.get(stillId[1].toLowerCase());
    if (!r || r.author_id !== user.id) return fail(404, '내 제보에서 찾지 못했습니다. 목록을 다시 열어 주세요');
    if (r.status !== 'open' || !isApproved(r) || r.hidden_at) return fail(409, '지도에 보이는 제보에만 알릴 수 있습니다');
    const now = new Date().toISOString();
    try { await store.update(r.service_request_id, { confirmed_at: now }); }
    catch (e) { console.error('confirmed_at 칸이 없음', e && e.message); return fail(503, '아직 이 기능을 쓸 준비가 되지 않았습니다. 잠시 뒤 다시 눌러 주세요'); }
    await store.addWork({ report_id: r.service_request_id, step: 'still', actor: 'author', result: {} });
    return json({ ok: true, confirmed_at: now });
  }
  // 반려된 내 제보에 "다시 봐 주세요"(한 번만). 운영자 대기열의 "사람 확인 필요"로 돌아간다
  const appealId = /^\/api\/me\/reports\/([0-9a-fA-F-]{36})\/appeal$/.exec(url.pathname);
  if (appealId && request.method === 'POST') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const r = await store.get(appealId[1].toLowerCase());
    if (!r || r.author_id !== user.id) return fail(404, '내 제보에서 찾지 못했습니다. 목록을 다시 열어 주세요');
    if (r.review !== 'rejected') return fail(409, '반려된 제보에만 다시 봐 달라고 할 수 있습니다');
    if (r.appeal_at) return fail(409, '다시 봐 달라는 요청은 한 번만 할 수 있습니다');
    const now = new Date().toISOString();
    await store.update(r.service_request_id, { review: 'needs_human', appeal_at: now, updated_datetime: now });
    await store.addWork({ report_id: r.service_request_id, step: 'appeal', actor: 'author', result: {} });
    await notify(env, { kind: 'appeal', ref: r.service_request_id, title: '반려한 제보에 다시 봐 달라는 요청 1건', lines: ['운영자 화면의 "사람 확인 필요"에 올라왔습니다'] });
    return json({ ok: true });
  }
  const mine = /^\/api\/me\/reports\/([0-9a-fA-F-]{36})$/.exec(url.pathname);
  if (mine) {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const id = mine[1].toLowerCase();
    const report = UUID.test(id) ? await store.get(id) : null;
    // 남의 제보는 있어도 없는 것처럼 답한다.
    if (!report || report.author_id !== user.id) return fail(404, '내 제보에서 찾지 못했습니다. 목록을 다시 열어 주세요');
    if (request.method === 'PATCH') {
      let body;
      try { body = await request.json(); } catch { return fail(400, '보낸 내용을 읽지 못했습니다. 다시 보내 주세요'); }
      if (typeof body?.show_name !== 'boolean') return fail(400, '닉네임 공개 설정을 읽지 못했습니다. 다시 눌러 주세요');
      const saved = await store.update(id, { show_name: body.show_name, updated_datetime: new Date().toISOString() });
      const p = await store.profile(user.id);
      return json(ownView(saved, p?.nickname ?? null));
    }
    if (request.method === 'DELETE') {
      // "제보 취소"(2026-12-04 사용자: 취소는 되고 내역 지우기는 없어도 된다). 지도와 운영자 확인에서 빼고 사진과 메모를 지운다.
      //   종류·날짜만 남은 줄은 마이페이지에 "취소한 제보"로 남는다. 그 줄까지 지우려면 문의함의 개인정보 요청으로 한다(처리방침 6절).
      if (report.status === 'closed' && /취소/.test(report.status_notes || '')) return json({ ok: true, canceled: true });
      for (const c of (await store.listCleanups()).filter(c => c.target_id === id)) await removeReport(store, c, 'target_removed', 'author');
      if (report.media_path) await dropPhoto(store, report, 'author_cancel', 'author');
      const now = new Date().toISOString();
      await updateSoft(store, id, { status: 'closed', description: null, status_notes: '제보한 분이 취소함', closed_at: now, updated_datetime: now });
      await promoteGroup(store, id).catch(() => {});
      await store.addWork({ report_id: id, step: 'canceled', actor: 'author', result: {} });
      return json({ ok: true, canceled: true });
    }
    return fail(405, '지원하지 않는 요청입니다');
  }

  const readBody = async () => { try { return await request.json(); } catch { return null; } };
  const UUID_PART = '([0-9a-fA-F-]{36})';
  const match = re => { const m = re.exec(url.pathname); return m && UUID.test(m[1]) ? m[1].toLowerCase() : null; };

  // ---------- 장소 메모와 좋아요 (2026-12-04 사용자 요청) ----------
  //   GET    /api/memos?target=r:번호|o:번호|p:번호   메모 수, BEST(좋아요가 가장 많은 것, 1개 이상), 목록(좋아요 많은 순 → 새 순)
  //   POST   /api/memos            { target, body, show_name }  로그인하고 닉네임을 정한 사람. 2~80자, 하루 5개, 한 장소에 한 사람 하나(카카오맵 후기 규칙을 본뜸)
  //   POST   /api/memos/{번호}/like { on }  좋아요 켜고 끄기(한 사람 한 번)
  //   DELETE /api/memos/{번호}       쓴 사람이나 운영자
  //   메모에도 신고하기가 있다(신고하기의 target이 m:번호). 신고가 들어오면 바로 가린다.
  const MEMO_MAX = 80, MEMO_DAILY = 5, TARGET = /^(r:[0-9a-f-]{36}|o:[A-Za-z0-9_-]{1,40}|p:p\d{1,9}_\d{1,9})$/;
  if (url.pathname === '/api/memos' && request.method === 'GET') {
    const target = String(url.searchParams.get('target') || '');
    if (!TARGET.test(target)) return fail(400, '메모를 찾을 곳을 읽지 못했습니다');
    let me = null; const tok = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (tok) me = await store.whoIs(tok).catch(() => null);
    let list;
    try { list = await store.listMemos(target); } catch (e) { console.error('장소 메모 표 없음', e && e.message); return json({ count: 0, best: null, items: [], missing: true }); }
    const likes = await store.likesFor(list.map(m => m.id)).catch(() => []);
    const names = await store.nicknames([...new Set(list.filter(m => m.show_name && m.author_id).map(m => m.author_id))]);
    // 닉네임을 숨긴 메모는 장소마다 "익명 1, 익명 2"(2026-12-04 사용자 요청, 근거 참고자료/사용후_개선_조사/익명_번호/). 번호는 저장할 때 적은 anon_no.
    //   anon_no가 없으면(칸을 만들기 전의 메모) 이 장소의 숨긴 메모를 쓴 순서로 센다. 작성자 계정은 내주지 않고 mine(내 것인지)만 준다
    const counted = list.filter(m => !m.show_name && !m.anon_no).sort((a, b) => a.created_at.localeCompare(b.created_at));
    const base = list.reduce((n, m) => Math.max(n, m.anon_no || 0), 0);
    const anonOf = m => m.show_name ? null : (m.anon_no || base + counted.indexOf(m) + 1);
    const items = list.map(m => ({ id: m.id, body: m.body, nickname: m.show_name ? names[m.author_id] ?? null : null, anon: anonOf(m), created_at: String(m.created_at).slice(0, 10),
      likes: likes.filter(l => l.memo_id === m.id).length, liked: Boolean(me && likes.some(l => l.memo_id === m.id && l.user_id === me.id)), mine: Boolean(me && m.author_id === me.id) }))
      .sort((a, b) => b.likes - a.likes || b.created_at.localeCompare(a.created_at));
    // BEST: 좋아요 2개 이상, 쓴 지 1년 안, 그 가운데 가장 많은 것(같으면 최근 것). 근거: 참고자료/사용후_개선_조사/신고하기와_장소메모.md B절
    const best = items.find(m => m.likes >= 2 && Date.now() - new Date(m.created_at).getTime() < 365 * 864e5) || null;
    return json({ count: items.length, best, items });
  }
  if (url.pathname === '/api/memos' && request.method === 'POST') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const profile = await store.profile(user.id);
    if (!profile) return fail(403, '닉네임을 먼저 정해 주세요');
    let body; try { body = await request.json(); } catch { return fail(400, '보낸 내용을 읽지 못했습니다. 다시 보내 주세요'); }
    const target = String(body?.target || ''), text = String(body?.body ?? '').trim();
    if (!TARGET.test(target)) return fail(400, '메모를 남길 곳을 읽지 못했습니다');
    if (text.length < 2 || text.length > MEMO_MAX) return fail(400, `메모는 2~${MEMO_MAX}자로 적어 주세요`);
    const problem = textProblem(text);
    if (problem) return fail(400, problem);
    if (target.startsWith('r:')) { const r = await store.get(target.slice(2)); if (!r || r.status !== 'open' || !isApproved(r) || r.hidden_at) return fail(404, '지도에 보이는 곳에만 메모를 남길 수 있습니다'); }
    const since = new Date(Date.now() - 864e5).toISOString();
    if ((await store.listMemos(target).catch(() => [])).some(m => m.author_id === user.id)) return fail(409, '이 장소에는 이미 메모를 남기셨습니다. 고치려면 남긴 메모를 삭제하고 다시 써 주세요');
    if ((await store.memosSince(user.id, since)).length >= MEMO_DAILY) return fail(429, `메모는 하루에 ${MEMO_DAILY}개까지 남길 수 있습니다`);
    let saved;
    const show = body?.show_name === true;
    // 숨긴 메모에는 이 장소의 가장 큰 번호 + 1을 적어 둔다(앞 메모가 지워져도 번호가 당겨지지 않게). 칸이 없으면 번호 없이 저장하고 목록이 순서로 센다
    let anonNo = null;
    if (!show) anonNo = await store.maxAnon(target).then(n => n + 1).catch(() => null);
    try { saved = await store.addMemo({ target, author_id: user.id, body: text, show_name: show, ...(anonNo ? { anon_no: anonNo } : {}) }); }
    catch (e) {
      if (anonNo) { try { saved = await store.addMemo({ target, author_id: user.id, body: text, show_name: show }); } catch {} }
      if (!saved) { console.error('장소 메모 저장 실패', e && e.message); return fail(503, '아직 메모 기능을 쓸 준비가 되지 않았습니다. 잠시 뒤 다시 해 주세요'); }
    }
    return json({ id: saved.id, body: saved.body, nickname: saved.show_name ? profile.nickname : null, anon: saved.show_name ? null : (saved.anon_no || null), created_at: saved.created_at, likes: 0, liked: false, mine: true }, 201);
  }
  const memoLike = match(new RegExp(`^/api/memos/${'([0-9a-fA-F-]{36})'}/like$`));
  if (memoLike && request.method === 'POST') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    if (!await store.profile(user.id)) return fail(403, '닉네임을 먼저 정해 주세요');
    const m = await store.getMemo(memoLike);
    if (!m || m.hidden_at) return fail(404, '메모를 찾지 못했습니다');
    if (m.author_id === user.id) return fail(409, '내 메모에는 좋아요를 누를 수 없습니다');
    let body; try { body = await request.json(); } catch { body = {}; }
    if (body?.on !== false && (await store.likesSince(user.id, todayStart()).catch(() => [])).length >= LIKE_DAILY) return fail(429, `좋아요는 하루 ${LIKE_DAILY}번까지 누를 수 있습니다`);
    await store.like(m.id, user.id, body?.on !== false);
    const likes = (await store.likesFor([m.id])).length;
    return json({ id: m.id, likes, liked: body?.on !== false });
  }
  const memoId = match(new RegExp(`^/api/memos/${'([0-9a-fA-F-]{36})'}$`));
  if (memoId && request.method === 'DELETE') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const m = await store.getMemo(memoId);
    if (!m || (m.author_id !== user.id && !adminIds(env).includes(user.id))) return fail(404, '메모를 찾지 못했습니다');
    await store.removeMemo(m.id);
    return json({ ok: true });
  }

  // ---------- 문의 (로그인한 사람) ----------
  if (url.pathname === '/api/me/unread' && request.method === 'GET') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const inq = await store.findInquiries({ author_id: user.id, user_unread: true });
    const td = await store.findInquiries({ report_author_id: user.id, author_unread: true });
    const reviews = (await store.listByAuthor(user.id)).filter(r => r.author_news).length;
    return json({ inquiries: inq.length, takedowns: td.length, reviews });
  }
  // 문의 한 건을 화면에 내주는 꼴. 첫 글을 붙인다.
  const inquiryView = async (q, withMessages = false) => {
    const msgs = await store.messages(q.id);
    const view = { id: q.id, kind: q.kind, kind_name: INQ_KINDS[q.kind] || '삭제 요청', status: q.status, created_at: q.created_at, due_at: q.due_at, answered_at: q.answered_at ?? null, unread: Boolean(q.user_unread), first: msgs[0]?.body ?? '', count: msgs.length };
    if (withMessages) view.messages = msgs.map(m => ({ who: m.who, body: m.body, created_at: m.created_at }));
    return view;
  };
  if (url.pathname === '/api/me/inquiries') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    if (request.method === 'GET') return json(await Promise.all((await store.findInquiries({ author_id: user.id }, 50)).map(q => inquiryView(q))));
    if (request.method === 'POST') {
      const body = await readBody();
      if (!body || !Object.hasOwn(INQ_KINDS, body.kind)) return fail(400, '문의 유형을 골라 주세요');
      const text = cleanText(body.body, INQ_MAX);
      if (!text) return fail(400, `내용을 1~${INQ_MAX}자로 적어 주세요`);
      if (await store.countInquiries({ author_id: user.id }, todayStart()) >= INQ_DAILY) return fail(429, `새 문의는 하루에 ${INQ_DAILY}건까지 보낼 수 있습니다. 내일 다시 보내 주세요`);
      const q = await store.addInquiry({ kind: body.kind, author_id: user.id, due_at: dueFrom(body.kind) });
      if (body.kind === 'privacy') await notify(env, { kind: 'privacy', ref: q.id, title: '새 개인정보 요청 1건', lines: [`답할 기한: ${q.due_at.slice(0, 10)} (10일)`] });
      await store.addMessage({ inquiry_id: q.id, who: 'user', body: text });
      return json(await inquiryView(q, true), 201);
    }
    return fail(405, '지원하지 않는 요청입니다');
  }
  const inqId = match(new RegExp(`^/api/me/inquiries/${UUID_PART}(/messages)?$`));
  if (inqId) {
    const { user, bad } = await needUser();
    if (bad) return bad;
    let q = await store.getInquiry(inqId);
    if (!q || q.author_id !== user.id) return fail(404, '내 문의에서 찾지 못했습니다. 목록을 다시 열어 주세요');
    if (url.pathname.endsWith('/messages') && request.method === 'POST') {
      const text = cleanText((await readBody())?.body, INQ_MAX);
      if (!text) return fail(400, `내용을 1~${INQ_MAX}자로 적어 주세요`);
      const today = todayStart();
      if ((await store.messages(q.id)).filter(m => m.who === 'user' && m.created_at >= today).length >= INQ_FOLLOW_DAILY) return fail(429, `한 문의에 이어 쓰기는 하루 ${INQ_FOLLOW_DAILY}번까지 할 수 있습니다. 내일 다시 보내 주세요`);
      await store.addMessage({ inquiry_id: q.id, who: 'user', body: text });
      // 이어 물으면 다시 기다리는 상태가 되고 기한을 새로 센다
      q = await store.updateInquiry(q.id, { status: 'waiting', due_at: dueFrom(q.kind), updated_at: new Date().toISOString() });
      return json(await inquiryView(q, true));
    }
    if (!url.pathname.endsWith('/messages') && request.method === 'GET') {
      if (q.user_unread) q = await store.updateInquiry(q.id, { user_unread: false });
      return json(await inquiryView(q, true));
    }
    return fail(405, '지원하지 않는 요청입니다');
  }
  // 내 제보에 들어온 삭제 요청. 사유의 종류, 기한, 결과, 운영자의 판단 이유, 내가 적은 까닭만 내준다.
  // 요청한 사람이 누구인지와 그 사람이 적은 글은 내주지 않는다.
  if (url.pathname === '/api/me/takedowns' && request.method === 'GET') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const list = await store.findInquiries({ report_author_id: user.id }, 100);
    const out = await Promise.all(list.map(async q => {
      const msgs = await store.messages(q.id);
      return { id: q.id, report_id: q.report_id ?? null, report_code: q.report_code, report_requested: q.report_requested, reason: q.reason, reason_name: REASONS[q.reason] || '', status: q.status, decision: q.decision ?? null, created_at: q.created_at, due_at: q.due_at, answered_at: q.answered_at ?? null, unread: Boolean(q.author_unread),
        objection: msgs.find(m => m.who === 'author')?.body ?? null, note: msgs.filter(m => m.who === 'operator').at(-1)?.body ?? null };
    }));
    await Promise.all(list.filter(q => q.author_unread).map(q => store.updateInquiry(q.id, { author_unread: false })));
    return json(out);
  }
  const objId = match(new RegExp(`^/api/me/takedowns/${UUID_PART}/objection$`));
  if (objId && request.method === 'POST') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const q = await store.getInquiry(objId);
    if (!q || q.report_author_id !== user.id) return fail(404, '삭제 요청을 찾지 못했습니다');
    if (q.status !== 'waiting') return fail(409, '운영자가 이미 판단한 요청입니다');
    if ((await store.messages(q.id)).some(m => m.who === 'author')) return fail(409, '까닭은 한 번만 적을 수 있습니다');
    const text = cleanText((await readBody())?.body, INQ_MAX);
    if (!text) return fail(400, `까닭을 1~${INQ_MAX}자로 적어 주세요`);
    await store.addMessage({ inquiry_id: q.id, who: 'author', body: text });
    await store.updateInquiry(q.id, { updated_at: new Date().toISOString() });
    return json({ ok: true }, 201);
  }

  // ---------- 지자체 공개 자료의 쓰레기통 (2026-12-03 늦은 밤) ----------
  // 자료 자체는 화면이 public/bins/public-bins.json에서 읽는다(scripts/import-bins.mjs가 만듦). 서버는 "없어졌어요" 알림과 운영자가 내린 것만 둔다.
  // 쓰레기통 번호는 좌표로 만든다: p{위도×10만}_{경도×10만}. 자료를 다시 받아도 같은 자리면 같은 번호가 된다.
  // 원래 자료는 지자체 것이라 고치지 않는다. 운영자가 "지도에서 내리기"를 누르면 우리 지도에서만 숨긴다.
  const PB_ID = /^p\d{6,8}_\d{7,9}$/;
  const pbState = async () => {
    const rows = await store.binFlags(), by = new Map();
    for (const f of rows) {
      const x = by.get(f.bin_id) || { id: f.bin_id, lat: f.lat, long: f.long, place: f.place, gone: [], hidden: false, last: '' };
      if (f.kind === 'gone') x.gone.push(f); if (f.kind === 'hidden') x.hidden = true; if (f.kind === 'cleared') x.gone = [];
      x.last = f.created_at; by.set(f.bin_id, x);
    }
    return [...by.values()];
  };
  if (url.pathname === '/api/public-bins/hidden' && request.method === 'GET') return json({ hidden: (await pbState()).filter(x => x.hidden).map(x => x.id) });
  if (url.pathname === '/api/public-bins/gone' && request.method === 'POST') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    if (!await store.profile(user.id)) return fail(403, '닉네임을 먼저 정해 주세요');
    const body = await readBody();
    const id = String(body?.id || ''), lat = Number(body?.lat), long = Number(body?.long);
    if (!PB_ID.test(id) || !Number.isFinite(lat) || !Number.isFinite(long) || `p${Math.round(lat * 1e5)}_${Math.round(long * 1e5)}` !== id) return fail(400, '쓰레기통을 찾지 못했습니다');
    const by = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`pbgone|${user.id}|${id}|${hashSalt(env)}`)))].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
    const st = (await pbState()).find(x => x.id === id);
    if (st?.hidden) return fail(404, '이미 지도에서 내린 쓰레기통입니다');
    if (st?.gone.some(f => f.by_hash === by)) return fail(409, '이미 알려 주셨습니다. 운영자가 확인하고 있습니다');
    await store.addBinFlag({ bin_id: id, kind: 'gone', by_hash: by, lat, long, place: cleanText(body?.place, 80) || null });
    await notify(env, { kind: 'bin_gone', ref: id, title: '없어졌다는 공공 쓰레기통 1곳', lines: ['지자체 자료의 쓰레기통에 "없어졌어요"가 왔습니다'] });
    return json({ ok: true, gone_count: (st?.gone.length || 0) + 1 });
  }

  // ---------- 쓰레기통: "없어졌어요" (로그인한 사람) ----------
  // "아직 있어요"는 2026-12-03 늦은 밤 사용자 결정으로 뺐다("없어졌어요만 있으면 될 것 같아"). 표의 seen_count, seen_last_at 칸과 예전 기록은 그대로 둔다.
  // 지우지 않고 확인과 알림을 날짜와 함께 쌓는다(BinVoyage의 "Found it / Can't find it", OSM의 check_date, StreetComplete의 "Is this still here?").
  // 누가 눌렀는지는 계정 번호 그대로가 아니라 바꾼 값으로만 남긴다. 지도에서 내리는 것은 운영자가 한다.
  const goneId = match(new RegExp(`^/api/reports/${UUID_PART}/gone$`));
  if (goneId && request.method === 'POST') {
    const what = 'gone';
    const { user, bad } = await needUser();
    if (bad) return bad;
    if (!await store.profile(user.id)) return fail(403, '닉네임을 먼저 정해 주세요');
    const report = await store.get(goneId);
    if (!report || report.service_code !== 'litter_bin' || report.status !== 'open' || report.hidden_at || !isApproved(report)) return fail(404, '쓰레기통 제보를 찾지 못했습니다. 이미 지도에서 내려갔을 수 있습니다');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${what}|${user.id}|${goneId}|${hashSalt(env)}`));
    const by = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
    const rows = await store.workFor(goneId);
    const lastClear = rows.filter(w => w.step === 'gone_cleared').at(-1)?.created_at ?? '';
    const now = new Date().toISOString();
    if (what === 'seen') {
      // 같은 사람은 30일에 한 번만 센다. 마지막 확인 날짜는 누를 때마다 새로 적는다
      const mine = rows.filter(w => w.step === 'seen' && w.result?.by === by).at(-1);
      const fresh = !mine || Date.now() - new Date(mine.created_at).getTime() > 30 * DAY_MS;
      const seen = (report.seen_count ?? 0) + (fresh ? 1 : 0);
      if (fresh) await store.addWork({ report_id: goneId, step: 'seen', actor: 'resident', result: { by } });
      await store.update(goneId, { seen_count: seen, seen_last_at: now, updated_datetime: now });
      return json({ ok: true, seen_count: seen, seen_last_at: now });
    }
    if (rows.some(w => w.step === 'gone' && w.result?.by === by && w.created_at > lastClear)) return fail(409, '이미 알려 주셨습니다. 운영자가 확인하고 있습니다');
    const count = (report.gone_count ?? 0) + 1;
    await store.addWork({ report_id: goneId, step: 'gone', actor: 'resident', result: { by } });
    await store.update(goneId, { gone_count: count, gone_last_at: now, updated_datetime: now });
    if (count >= GONE_NOTE) await notify(env, { kind: 'bin_gone', ref: goneId, title: '쓰레기통이 없어졌다는 알림 1건', lines: [`지금까지 ${count}건`, '운영자 화면의 "없어졌다는 쓰레기통"에서 지도에서 내리거나 그대로 둡니다'] });
    return json({ ok: true, gone_count: count, gone_last_at: now });
  }

  // ---------- 신고하기 (로그인한 사람, 2026-12-04에 삭제 요청을 합침) ----------
  // 음란·사람·개인정보 노출·권리침해는 받는 즉시 가린다(정보통신망법 제44조의2 제2항 "지체 없이"를 본뜸). 욕설·상관없음은 서로 다른 두 사람이 신고하면 가린다.
  // 한 계정이 같은 제보는 한 번, 하루 5건까지. 계정이 없는 피해 당사자는 처리방침의 운영자 이메일로 요청한다(약관 제6조).
  const tdId = match(new RegExp(`^/api/reports/${UUID_PART}/takedown$`));
  if (tdId && request.method === 'POST') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const body = await readBody();
    if (!body || !REPORT_REASONS.includes(body.reason)) return fail(400, '신고하는 이유를 하나 골라 주세요');
    const detail = body.detail ? cleanText(body.detail, DETAIL_MAX) : '';
    if (body.detail && detail === null) return fail(400, `자세한 내용은 ${DETAIL_MAX}자까지 적을 수 있습니다`);
    const report = await store.get(tdId);
    if (!report || report.status !== 'open' || !isApproved(report) || !PUBLIC_KINDS.includes(report.service_code)) return fail(404, '제보를 찾지 못했습니다. 이미 지워졌을 수 있습니다');
    if (report.author_id === user.id) return fail(409, '내 제보는 신고할 수 없습니다. 마이페이지에서 취소해 주세요');
    if (report.restored_at) return fail(409, '운영자가 신고를 판단해 다시 보이게 한 제보라 다시 신고할 수 없습니다. 문의함으로 알려 주세요');
    const mineTd = await store.findInquiries({ kind: 'takedown', author_id: user.id }, 200);
    if (mineTd.some(q => q.report_id === tdId)) return fail(409, '이미 신고한 제보입니다. 결과는 문의함에서 볼 수 있습니다');
    if (mineTd.filter(q => q.created_at >= todayStart()).length >= REPORT_DAILY) return fail(429, `신고는 하루 ${REPORT_DAILY}건까지 보낼 수 있습니다. 내일 다시 보내 주세요`);
    const now = new Date();
    // 바로 가릴지: 즉시 사유이거나, 같은 제보에 다른 사람의 욕설·상관없음 신고가 이미 있을 때
    const others = (await store.findInquiries({ kind: 'takedown', report_id: tdId }, 50)).filter(q => q.author_id && q.author_id !== user.id && q.status === 'waiting');
    const hide = !report.hidden_at && (HIDE_AT_ONCE.includes(body.reason) || others.length > 0);
    if (hide) await store.update(tdId, { hidden_at: now.toISOString(), hidden_reason: body.reason, updated_datetime: now.toISOString() });
    const q = await store.addInquiry({
      kind: 'takedown', author_id: user.id, due_at: dueFrom('takedown', now.getTime()),
      report_id: tdId, report_code: report.service_code, report_requested: report.requested_datetime,
      report_author_id: report.author_id ?? null, author_unread: Boolean(report.author_id && hide),
      reason: body.reason, sender_hash: await senderHash(request, env),
    });
    await store.addMessage({ inquiry_id: q.id, who: 'requester', body: detail || `(${REASONS[body.reason]})` });
    await notify(env, { kind: 'takedown', ref: q.id, title: hide ? '새 신고 1건 (제보를 가렸습니다)' : '새 신고 1건', lines: [`이유: ${REASONS[body.reason]}`, `판단할 기한: ${q.due_at.slice(0, 10)} (30일)`] });
    return json({ id: q.id, hidden: hide, due_at: q.due_at }, 201);
  }
  // 장소 메모 신고: 짧은 글이라 이유와 상관없이 받는 즉시 가리고 운영자가 판단한다(다시 보이게 하거나 지운다)
  const memoRep = match(new RegExp(`^/api/memos/${UUID_PART}/report$`));
  if (memoRep && request.method === 'POST') {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const body = await readBody();
    if (!body || !REPORT_REASONS.includes(body.reason)) return fail(400, '신고하는 이유를 하나 골라 주세요');
    const m = await store.getMemo(memoRep);
    if (!m || m.hidden_at) return fail(404, '메모를 찾지 못했습니다. 이미 가려졌을 수 있습니다');
    if (m.author_id === user.id) return fail(409, '내 메모는 신고할 수 없습니다. 삭제해 주세요');
    // 2026-12-04 점검(참고자료/보안약관_점검_2026-12-04): 한 계정이 모든 메모를 가릴 수 있었다. 제보 신고와 같은 규칙으로 바꾼다.
    //   같은 메모는 한 번, 신고는 하루 5건까지(제보 신고와 합쳐 셈), 즉시 사유는 바로 가리고 욕설·상관없음은 서로 다른 두 사람이 신고하면 가린다.
    //   메모 신고는 문의(kind report)의 report_code에 "memo:메모번호"를 적어 센다(표에 칸을 더하지 않으려고)
    const code = 'memo:' + m.id;
    const mine = await store.findInquiries({ kind: 'report', author_id: user.id }, 200);
    if (mine.some(q => q.report_code === code)) return fail(409, '이미 신고한 메모입니다. 결과는 문의함에서 볼 수 있습니다');
    const mineTd = await store.findInquiries({ kind: 'takedown', author_id: user.id }, 200);
    if ([...mine.filter(q => q.report_code && q.report_code.startsWith('memo:')), ...mineTd].filter(q => q.created_at >= todayStart()).length >= REPORT_DAILY) return fail(429, `신고는 하루 ${REPORT_DAILY}건까지 보낼 수 있습니다. 내일 다시 보내 주세요`);
    const others = (await store.findInquiries({ kind: 'report', report_code: code }, 50)).filter(q => q.author_id !== user.id && q.status === 'waiting');
    const hide = HIDE_AT_ONCE.includes(body.reason) || others.length > 0;
    const now = new Date();
    if (hide) await store.updateMemo(m.id, { hidden_at: now.toISOString() });
    const detail = body.detail ? cleanText(body.detail, DETAIL_MAX) || '' : '';
    const q = await store.addInquiry({ kind: 'report', author_id: user.id, due_at: dueFrom('report', now.getTime()), report_code: code });
    await store.addMessage({ inquiry_id: q.id, who: 'user', body: `[장소 메모 신고] 이유: ${REASONS[body.reason]}\n메모 번호: ${m.id}\n메모: ${m.body}${detail ? `\n덧붙인 말: ${detail}` : ''}` });
    await notify(env, { kind: 'report', ref: q.id, title: `장소 메모 신고 1건${hide ? ' (메모를 가렸습니다)' : ''}`, lines: [`이유: ${REASONS[body.reason]}`] });
    return json({ id: q.id, hidden: hide }, 201);
  }
  if (url.pathname === '/api/takedowns/lookup' && request.method === 'POST') {
    const hash = await codeHash((await readBody())?.code, env);
    const q = hash ? (await store.findInquiries({ lookup_hash: hash }, 1))[0] : null;
    if (!q) return fail(404, '조회 번호를 찾지 못했습니다. 번호를 다시 확인해 주세요');
    const msgs = await store.messages(q.id);
    return json({ created_at: q.created_at, due_at: q.due_at, reason: q.reason, reason_name: REASONS[q.reason] || '', report_code: q.report_code, report_requested: q.report_requested,
      status: q.status, decision: q.decision ?? null, answered_at: q.answered_at ?? null,
      detail: msgs.find(m => m.who === 'requester')?.body ?? null, note: msgs.filter(m => m.who === 'operator').at(-1)?.body ?? null });
  }

  // ---------- 운영자 ----------
  if (url.pathname.startsWith('/api/admin/')) {
    const { user, bad } = await needUser();
    if (bad) return bad;
    const isAdmin = adminIds(env).includes(user.id);
    // 운영자 설정을 하려면 자기 계정 번호를 알아야 한다. 이 창구는 로그인한 본인의 번호만 돌려준다.
    if (url.pathname === '/api/admin/me' && request.method === 'GET') return json({ admin: isAdmin, id: user.id });
    if (!isAdmin) return fail(403, '운영자만 쓸 수 있는 화면입니다');
    // 신고로 가린 장소 메모를 다시 보이게 하거나 지운다(2026-12-04)
    const admMemo = /^\/api\/admin\/memos\/([0-9a-fA-F-]{36})$/.exec(url.pathname);
    // 운영자는 숨긴 메모도 누가 썼는지 본다(신고를 판단하려면). 화면의 "익명 N"과 실제 닉네임을 함께 준다
    if (admMemo && request.method === 'GET') {
      const m = await store.getMemo(admMemo[1].toLowerCase());
      if (!m) return fail(404, '메모를 찾지 못했습니다. 이미 지워졌을 수 있습니다');
      const nick = (await store.nicknames([m.author_id]))[m.author_id] ?? null;
      return json({ id: m.id, body: m.body, nickname: nick, show_name: m.show_name, anon: m.anon_no ?? null, hidden: Boolean(m.hidden_at) });
    }
    if (admMemo && request.method === 'POST') {
      const body = await readBody();
      const m = await store.getMemo(admMemo[1].toLowerCase());
      if (!m) return fail(404, '메모를 찾지 못했습니다. 이미 지워졌을 수 있습니다');
      if (body?.action === 'restore') { await store.updateMemo(m.id, { hidden_at: null }); return json({ ok: true }); }
      if (body?.action === 'remove') { await store.removeMemo(m.id); return json({ ok: true }); }
      return fail(400, '다시 보이게 할지 지울지 골라 주세요');
    }
    const now = new Date();
    if (url.pathname === '/api/admin/queue' && request.method === 'GET') {
      const waiting = await store.findInquiries({ status: 'waiting' }, 300);
      const names = await store.nicknames([...new Set(waiting.map(q => q.author_id).filter(Boolean))]);
      const items = await Promise.all(waiting.map(async q => {
        const msgs = await store.messages(q.id);
        return { id: q.id, kind: q.kind, kind_name: INQ_KINDS[q.kind] || '삭제 요청', created_at: q.created_at, due_at: q.due_at, nickname: q.author_id ? names[q.author_id] ?? '닉네임 없음' : null,
          reason_name: REASONS[q.reason] || null, report_code: q.report_code ?? null, report_requested: q.report_requested ?? null, first: msgs[0]?.body ?? '', has_objection: msgs.some(m => m.who === 'author'), count: msgs.length };
      }));
      items.sort((a, b) => a.due_at.localeCompare(b.due_at));
      const done = (await store.findInquiries({ status: 'answered' }, 1000)).length + (await store.findInquiries({ status: 'decided' }, 1000)).length;
      // 지울 때가 된 기록: 1년 지난 문의·삭제 요청 + 기한이 지난 사진(치운 뒤 사진 7일, 지도에서 내린 제보의 사진 1년). 인터넷에 올리면 하루 일이 저절로 지운다
      return json({ waiting: items, done, purgeable: await store.purgeInquiries(new Date(now - KEEP_MS).toISOString(), true) + await expirePhotos(store, new Date(now), true) });
    }
    if (url.pathname === '/api/admin/purge' && request.method === 'POST') {
      return json({ removed: await store.purgeInquiries(new Date(now - KEEP_MS).toISOString()), photos: await expirePhotos(store, new Date(now)) });
    }
    // 지운 사실의 목록(2026-12-03 저녁): 무엇을, 왜, 누가, 언제. 내용과 사진은 남기지 않았다
    if (url.pathname === '/api/admin/deletions' && request.method === 'GET') {
      try { return json({ items: await store.listDeletions(200) }); }
      catch (e) { console.error('지운 기록을 읽지 못함', e && e.message); return json({ items: [], missing: true }); }
    }
    // ---------- 없어졌다는 쓰레기통 ----------
    if (url.pathname === '/api/admin/bins' && request.method === 'GET') {
      const list = await store.listGone();
      return json({ items: list.map(r => ({ id: r.service_request_id, lat: r.lat, long: r.long, memo: r.description ?? '', bin_kind: r.bin_kind ?? null, has_photo: Boolean(r.media_path), requested: r.requested_datetime, gone_count: r.gone_count, gone_last_at: r.gone_last_at, seen_count: r.seen_count ?? 0, seen_last_at: r.seen_last_at ?? null })) });
    }
    const binId = /^\/api\/admin\/bins\/([0-9a-fA-F-]{36})\/(close|keep)$/.exec(url.pathname);
    if (binId && request.method === 'POST') {
      const r = await store.get(binId[1].toLowerCase());
      if (!r || r.service_code !== 'litter_bin' || r.status !== 'open') return fail(404, '쓰레기통 제보를 찾지 못했습니다');
      const at = now.toISOString();
      if (binId[2] === 'close') {
        // 지우지 않고 닫는다(줄과 사진은 남는다). 공개 목록과 사진 창구는 status가 open인 것만 내준다
        await updateSoft(store, r.service_request_id, { status: 'closed', status_notes: '없어졌다는 알림으로 운영자가 지도에서 내림', closed_at: at, author_news: Boolean(r.author_id), updated_datetime: at });
        await store.addWork({ report_id: r.service_request_id, step: 'bin_closed', actor: 'operator', result: { gone_count: r.gone_count ?? 0 } });
      } else {
        await store.update(r.service_request_id, { gone_count: 0, gone_last_at: null, updated_datetime: at });
        await store.addWork({ report_id: r.service_request_id, step: 'gone_cleared', actor: 'operator', result: { gone_count: r.gone_count ?? 0 } });
      }
      return json({ ok: true });
    }
    // ---------- 제보 검사와 승인 ----------
    if (url.pathname === '/api/admin/reviews' && request.method === 'GET') {
      const list = await store.listByReview(['needs_human', 'ai_passed', 'pending']);
      const order = { needs_human: 0, ai_passed: 1, pending: 2 };
      list.sort((a, b) => order[a.review] - order[b.review] || a.requested_datetime.localeCompare(b.requested_datetime));
      const names = await store.nicknames([...new Set(list.map(r => r.author_id).filter(Boolean))]);
      const items = await Promise.all(list.map(async r => ({ id: r.service_request_id, review: r.review, code: r.service_code, memo: r.description ?? '', nickname: names[r.author_id] ?? null,
        requested: r.requested_datetime, due: new Date(new Date(r.requested_datetime).getTime() + REVIEW_DUE_MS).toISOString(), appeal: Boolean(r.appeal_at), ...summarize(await store.workFor(r.service_request_id)) })));
      const since = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
      return json({ items, aiToday: await aiCallsToday(store), aiLimit: Number(env.AI_DAILY_LIMIT || 50), costToday: await store.workCostSince(since), fake: env.AI_FAKE === 'on',
        // 오늘 예비 AI(Gemini)가 대신 답한 횟수. 0이 아니면 운영자 화면 위에 알린다(설계 구조 8절)
        fallbackToday: await store.fallbackSince(since) });
    }
    if (url.pathname === '/api/admin/reviews/run' && request.method === 'POST') {
      // 검사 대기 제보를 오래된 것부터 차례로 검사한다. 한 번 누를 때 최대 5건(시험 비용을 지키려고)
      const pending = (await store.listByReview(['pending'])).slice(0, 5);
      const results = [];
      for (const r of pending) {
        const res = await advance(env, store, r, { loadPhotoBase64: p => store.photoBase64(p) });
        results.push({ id: r.service_request_id, ...res });
        if (res.state === 'limit') break;
      }
      return json({ results });
    }
    const revId = /^\/api\/admin\/reviews\/([0-9a-fA-F-]{36})(\/approve|\/reject)?$/.exec(url.pathname);
    if (revId) {
      const r = await store.get(revId[1].toLowerCase());
      if (!r) return fail(404, '제보를 찾지 못했습니다');
      if (!revId[2] && request.method === 'GET') {
        const rows = await store.workFor(r.service_request_id);
        // 운영자가 제보를 열어 본 기록(2026-12-04 점검: 안전성 확보조치 기준 제8조 접속기록). 작업 기록에 한 줄, 지우지 않는다(제보가 지워지면 함께 지워짐).
        //   (임시) 문의를 열어 본 기록과 1년 보관 규칙은 실제 서비스 전에 따로 정한다
        store.addWork({ report_id: r.service_request_id, step: 'op_view', actor: 'operator', result: { at: new Date().toISOString() } }).catch(() => {});
        const nick = r.author_id ? (await store.profile(r.author_id))?.nickname ?? null : null;
        const nearby = GROUP_KINDS.includes(r.service_code) ? await nearbyCandidates(store, r) : [];
        const target = r.target_id ? await store.get(r.target_id) : null;
        // 다시 생긴 곳: 이 자리(50m)에서 1년 안에 치워지거나 내려간 같은 종류의 지난 제보
        const recur = RECUR_KINDS.includes(r.service_code) ? recurOf(r, (await store.list(2000)).filter(c => c.status === 'closed')).map(c => ({ requested: c.requested_datetime, closed: closedAt(c), notes: c.status_notes ?? null })) : [];
        return json({ report: { ...fullView(r, nick), review: r.review ?? 'approved', appeal: Boolean(r.appeal_at), nickname_hidden: !r.show_name, same_as: r.same_as ?? null }, nickname: nick, summary: summarize(rows), nearby, recur, target: target ? { id: target.service_request_id, code: target.service_code, memo: target.description ?? '', requested: target.requested_datetime, status: target.status, has_photo: Boolean(target.media_path) } : null,
          log: rows.map(w => ({ at: w.created_at, step: w.step, actor: w.actor, attempt: w.attempt ?? null, model: w.model ?? null, cost: w.cost ?? null, void: Boolean(w.void), result: w.result })), reasons: REJECT_REASONS });
      }
      if (request.method !== 'POST') return fail(405, '지원하지 않는 요청입니다');
      if (!['pending', 'ai_passed', 'needs_human'].includes(r.review)) return fail(409, '이미 판단한 제보입니다');
      const now = new Date().toISOString();
      if (revId[2] === '/approve') {
        // 같은 곳 제보로 묶기(운영자가 고른 경우). 지금 다시 찾은 후보 가운데 있어야 한다
        const ab = await readBody().catch(() => null);
        let sameAs = null;
        if (ab?.same_as) {
          const c = (await nearbyCandidates(store, r)).find(x => x.id === String(ab.same_as).toLowerCase());
          if (!c) return fail(400, '묶을 제보를 찾지 못했습니다. 화면을 새로 고쳐 다시 골라 주세요');
          sameAs = c.id;
        }
        try { await store.update(r.service_request_id, { review: 'approved', reviewed_at: now, author_news: Boolean(r.author_id), updated_datetime: now, ...(sameAs ? { same_as: sameAs, same_as_at: now } : {}) }); }
        catch (e) { if (!sameAs) throw e; return fail(409, '묶기 칸이 저장소에 아직 없습니다. supabase/reports.sql 끝의 명령을 실행한 뒤 다시 눌러 주세요'); }
        await store.addWork({ report_id: r.service_request_id, step: 'approve', actor: 'operator', result: sameAs ? { same_as: sameAs } : {} });
        if (r.service_code === 'cleanup' && r.target_id) await closeGroup(store, r.target_id, 'cleaned', { by: 'cleanup', cleanup: r.service_request_id });
        return json({ ok: true });
      }
      const body = await readBody();
      if (!Object.hasOwn(REJECT_REASONS, body?.reason)) return fail(400, '반려 사유를 하나 골라 주세요');
      if (REJECT_REASONS[body.reason].for && !REJECT_REASONS[body.reason].for.includes(r.service_code)) return fail(400, '이 종류의 제보에 맞는 반려 사유를 골라 주세요');
      const note = body.note == null || body.note === '' ? null : cleanText(body.note, 300);
      if (body.note && !note) return fail(400, '덧붙이는 말은 300자까지 적을 수 있습니다');
      await store.update(r.service_request_id, { review: 'rejected', reject_reason: body.reason, reject_note: note, reviewed_at: now, author_news: Boolean(r.author_id), updated_datetime: now });
      await store.addWork({ report_id: r.service_request_id, step: 'reject', actor: 'operator', result: { reason: body.reason, note } });
      await promoteGroup(store, r.service_request_id).catch(() => {});
      return json({ ok: true });
    }
    const photoOf = match(new RegExp(`^/api/admin/reports/${UUID_PART}/photo$`));
    const ungroupOf = match(new RegExp(`^/api/admin/reports/${UUID_PART}/ungroup$`));
    if (ungroupOf && request.method === 'POST') {
      const report = await store.get(ungroupOf);
      if (!report || !report.same_as) return fail(409, '묶인 제보가 아닙니다');
      await store.update(report.service_request_id, { same_as: null, same_as_at: null, updated_datetime: new Date().toISOString() });
      await store.addWork({ report_id: report.service_request_id, step: 'ungroup', actor: 'operator', result: { from: report.same_as } });
      return json({ ok: true });
    }
    // ---------- 제보 내역 (2026-12-03 늦은 밤) ----------
    // 모든 공개 종류의 제보를 상태와 함께 내준다. 지역(리·동) 이름은 운영자 화면이 지도 창구(map.js)로 그때그때 물어 보이기만 한다(저장하지 않는다)
    if (url.pathname === '/api/admin/history' && request.method === 'GET') {
      const all = await store.list(2000), byId = new Map(all.map(r => [r.service_request_id, r]));
      const cleanups = await store.listCleanups();
      // 치워졌다는 제보도 함께 내준다(2026-12-03 저녁). 원래 제보 아래에 붙여 보이고, 원래 제보가 없으면(예전에 지워짐) 따로 보인다
      const row = r => ({ id: r.service_request_id, code: r.service_code, lat: r.lat, long: r.long, memo: r.description ?? '', requested: r.requested_datetime, review: r.review ?? 'approved', status: r.status, hidden: Boolean(r.hidden_at), hidden_reason: r.hidden_reason ?? null, same_as: r.same_as && byId.get(r.same_as) ? r.same_as : null, has_photo: Boolean(r.media_path), photo_due: photoDue(r), status_notes: r.status === 'closed' ? r.status_notes ?? null : null });
      return json({ items: [
        ...all.map(r => ({ ...row(r), cleanup_waiting: cleanups.filter(c => c.target_id === r.service_request_id && c.review !== 'approved' && c.review !== 'rejected').length })),
        ...cleanups.map(c => ({ ...row(c), target_id: c.target_id && byId.get(c.target_id) ? c.target_id : null, orphan: !(c.target_id && byId.get(c.target_id)) })),
      ] });
    }
    const opAct = /^\/api\/admin\/reports\/([0-9a-fA-F-]{36})\/(hide|unhide|close|purge|dropphoto)$/.exec(url.pathname);
    if (opAct && request.method === 'POST') {
      const r = await store.get(opAct[1].toLowerCase());
      if (!r) return fail(404, '제보를 찾지 못했습니다');
      const now = new Date().toISOString(), id = r.service_request_id, what = opAct[2];
      if (what === 'hide') { await store.update(id, { hidden_at: now, hidden_reason: 'other', updated_datetime: now }); await store.addWork({ report_id: id, step: 'hide_op', actor: 'operator', result: {} }); }
      if (what === 'unhide') { await store.update(id, { hidden_at: null, hidden_reason: null, updated_datetime: now }); await store.addWork({ report_id: id, step: 'unhide_op', actor: 'operator', result: {} }); }
      if (what === 'close') { if (r.service_code === 'cleanup' || r.status !== 'open') return fail(409, '지도에 보이는 제보만 내릴 수 있습니다'); await closeGroup(store, id, 'close_op', {}); }
      // 강제 삭제: 줄과 사진을 지운다. 되돌릴 수 없다. 묶인 제보는 다음 대표로 옮기고, 딸린 치워졌다는 제보도 함께 지운다
      if (what === 'purge') await removeReport(store, r, 'op_purge', 'operator');
      // 사진만 지금 지우기(치운 뒤 사진을 7일 기다리지 않고). 줄은 남는다
      if (what === 'dropphoto') { if (!r.media_path) return fail(409, '지울 사진이 없습니다'); await dropPhoto(store, r, 'op_now', 'operator'); }
      return json({ ok: true });
    }
    if (url.pathname === '/api/admin/public-bins' && request.method === 'GET') {
      return json({ items: (await pbState()).filter(x => !x.hidden && x.gone.length).map(x => ({ id: x.id, lat: x.lat, long: x.long, place: x.place, gone_count: x.gone.length, gone_last_at: x.gone.at(-1).created_at })) });
    }
    const pbAct = /^\/api\/admin\/public-bins\/(p\d{6,8}_\d{7,9})\/(hide|keep)$/.exec(url.pathname);
    if (pbAct && request.method === 'POST') {
      const st = (await pbState()).find(x => x.id === pbAct[1]);
      if (!st) return fail(404, '쓰레기통을 찾지 못했습니다');
      await store.addBinFlag({ bin_id: st.id, kind: pbAct[2] === 'hide' ? 'hidden' : 'cleared', by_hash: 'operator', lat: st.lat, long: st.long, place: st.place });
      return json({ ok: true });
    }
    if (url.pathname === '/api/admin/groups' && request.method === 'GET') {
      const all = await store.list(500), byId = new Map(all.map(r => [r.service_request_id, r]));
      const groups = new Map();
      for (const r of all) if (r.same_as && byId.get(r.same_as)) (groups.get(r.same_as) || groups.set(r.same_as, []).get(r.same_as)).push(r);
      return json({ groups: [...groups.entries()].map(([id, kids]) => { const h = byId.get(id); return { id, code: h.service_code, memo: h.description ?? '', requested: h.requested_datetime, review: h.review ?? 'approved', kids: kids.map(k => ({ id: k.service_request_id, memo: k.description ?? '', requested: k.requested_datetime, review: k.review ?? 'approved' })) }; }) });
    }
    const locateOf = match(new RegExp(`^/api/admin/reports/${UUID_PART}/locate$`));
    if (locateOf && request.method === 'POST') {
      const report = await store.get(locateOf);
      if (!report || !report.media_path) return fail(404, '사진을 찾지 못했습니다');
      const b64 = await store.photoBase64(report.media_path);
      if (!b64) return fail(404, '사진을 찾지 못했습니다');
      const found = await findBoxes(env, store, report, b64);
      if (found.error) return fail(503, found.error);
      return json({ boxes: found.boxes });
    }
    // 운영자가 사진의 일부를 가린 뒤 올린다(2026-12-03 밤). 보관함의 사진을 가린 사진으로 덮어쓴다. 가리기 전 사진은 남기지 않는다.
    //   가리는 일은 운영자의 브라우저(public/redact.js)가 한다. 서버는 JPEG인지와 크기만 본다.
    //   ?total=가린 곳 수&ai=그중 AI가 찾은 것&hand=손으로 그린 것&why=review|takedown 을 작업 기록에 남긴다(누가 언제 몇 군데를 가렸는지).
    if (photoOf && request.method === 'PUT') {
      const report = await store.get(photoOf);
      if (!report || !report.media_path) return fail(404, '사진을 찾지 못했습니다');
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length < 100 || !(bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF)) return fail(400, '사진 파일이 아닙니다');
      if (bytes.length > 2 * 1024 * 1024) return fail(413, '사진이 너무 큽니다');
      const n = k => Math.max(0, Math.min(50, Number(url.searchParams.get(k)) || 0));
      if (!n('total')) return fail(400, '가릴 곳을 하나 이상 정해 주세요');
      await store.putPhoto(report.service_request_id, stripJpegMeta(bytes));
      if (report.original_path) await store.removePhoto(report.original_path, true);
      const now = new Date().toISOString();
      const fields = { photo_redacted_at: now, original_path: null, updated_datetime: now };
      // 진짜 표에 photo_redacted_at 칸이 아직 없으면(supabase/reports.sql 끝의 명령을 실행하기 전) 그 칸을 빼고 적는다. 작업 기록에는 남는다
      try { await store.update(report.service_request_id, fields); } catch { await store.update(report.service_request_id, { original_path: null, updated_datetime: now }); }
      await store.addWork({ report_id: report.service_request_id, step: 'redact', actor: 'operator', result: { total: n('total'), ai: n('ai'), hand: n('hand'), why: url.searchParams.get('why') === 'takedown' ? 'takedown' : 'review' } });
      return json({ ok: true });
    }
    if (photoOf && request.method === 'GET') {
      const report = await store.get(photoOf);
      if (!report || !report.media_path) return fail(404, '사진을 찾지 못했습니다');
      // 가리기 화면은 사진을 캔버스에 그려 고쳐야 해서 다른 주소의 그림이 아니라 바이트가 필요하다
      if (url.searchParams.get('raw') === '1') {
        const b64 = await store.photoBase64(report.media_path);
        if (!b64) return fail(404, '사진을 찾지 못했습니다');
        return new Response(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } });
      }
      const photo = await store.photo(report.media_path);
      // 운영자 화면은 입장권을 머리말에 붙여 부르므로, 주소를 JSON으로 돌려주고 화면이 그 주소로 사진을 연다
      if (photo.url) return json({ url: photo.url });
      return new Response(photo.bytes, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } });
    }
    const aId = match(new RegExp(`^/api/admin/inquiries/${UUID_PART}(/answer|/decide)?$`));
    if (aId) {
      const q = await store.getInquiry(aId);
      if (!q) return fail(404, '문의를 찾지 못했습니다');
      if (request.method === 'GET' && url.pathname.endsWith(aId)) {
        const msgs = await store.messages(q.id);
        const nick = q.author_id ? (await store.profile(q.author_id))?.nickname ?? '닉네임 없음' : null;
        let report = null;
        if (q.report_id) { const r = await store.get(q.report_id); if (r) report = { ...fullView(r, null), hidden: Boolean(r.hidden_at), hidden_at: r.hidden_at ?? null }; }
        return json({ id: q.id, kind: q.kind, kind_name: INQ_KINDS[q.kind] || '삭제 요청', status: q.status, created_at: q.created_at, due_at: q.due_at, answered_at: q.answered_at ?? null, nickname: nick,
          reason: q.reason ?? null, reason_name: REASONS[q.reason] || null, decision: q.decision ?? null, report_code: q.report_code ?? null, report_requested: q.report_requested ?? null, report,
          messages: msgs.map(m => ({ who: m.who, body: m.body, created_at: m.created_at })) });
      }
      const body = await readBody();
      if (url.pathname.endsWith('/answer') && request.method === 'POST') {
        if (q.kind === 'takedown') return fail(400, '삭제 요청은 판단 단추로 처리해 주세요');
        let text = cleanText(body?.body, NOTE_MAX);
        if (!text) return fail(400, `답을 1~${NOTE_MAX}자로 적어 주세요`);
        // 개인정보 요청을 거절하거나 미룰 때는 이유와 이의를 내는 방법을 함께 알린다 (시행령 제43조 제3항, 질의응답 모음집 p.58)
        if (body.refuse === true) {
          const why = cleanText(body.why, 300), appeal = cleanText(body.appeal, 300);
          if (!why || !appeal) return fail(400, '들어드리지 못하거나 미룰 때는 이유와 이의를 내는 방법을 모두 적어 주세요');
          text = `${text}\n\n들어드리지 못한(미룬) 이유: ${why}\n이의를 내는 방법: ${appeal}`;
          if (text.length > NOTE_MAX) return fail(400, `답 전체가 ${NOTE_MAX}자를 넘습니다. 줄여 주세요`);
        }
        await store.addMessage({ inquiry_id: q.id, who: 'operator', body: text });
        await store.updateInquiry(q.id, { status: 'answered', answered_at: now.toISOString(), user_unread: true, updated_at: now.toISOString() });
        return json({ ok: true });
      }
      if (url.pathname.endsWith('/decide') && request.method === 'POST') {
        if (q.kind !== 'takedown') return fail(400, '삭제 요청에만 쓰는 단추입니다');
        if (q.status !== 'waiting') return fail(409, '이미 판단한 요청입니다');
        if (!['remove', 'photo', 'redact', 'restore'].includes(body?.decision)) return fail(400, '판단을 하나 골라 주세요');
        const note = cleanText(body.note, NOTE_MAX);
        if (!note || note.length < 2) return fail(400, '두 사람에게 보일 판단 이유를 적어 주세요');
        const r = q.report_id ? await store.get(q.report_id) : null;
        // 그 부분만 가리고 다시 보이게: 이 요청을 받은 뒤에 운영자가 가린 사진을 올린 기록이 있어야 한다. 가리지 않은 사진이 다시 공개되는 일을 막는다.
        //   다시 보이게 하되 restored_at은 적지 않는다. 요청한 분이 덜 가려졌다고 보면 다시 요청할 수 있어야 한다.
        if (body.decision === 'redact') {
          if (!r || !r.media_path) return fail(409, '가릴 사진이 없습니다');
          const done = (await store.workFor(r.service_request_id)).some(w => w.step === 'redact' && w.result?.why === 'takedown' && w.created_at >= q.created_at);
          if (!done) return fail(409, '먼저 사진에서 가릴 곳을 정해 가린 사진을 올려 주세요');
          await store.addMessage({ inquiry_id: q.id, who: 'operator', body: note });
          await store.updateInquiry(q.id, { status: 'decided', decision: 'redact', answered_at: now.toISOString(), author_unread: Boolean(q.report_author_id), user_unread: Boolean(q.author_id), updated_at: now.toISOString() });
          await store.update(r.service_request_id, { hidden_at: null, hidden_reason: null, updated_datetime: now.toISOString() });
          return json({ ok: true });
        }
        if (r) {
          if (body.decision === 'remove') {
            await removeReport(store, r, 'takedown', 'operator');
          } else {
            const fields = { hidden_at: null, hidden_reason: null, restored_at: now.toISOString(), updated_datetime: now.toISOString() };
            if (body.decision === 'photo') {
              if (r.media_path) { await store.removePhoto(r.media_path); await logDeletion(store, r, 'photo', 'takedown', 'operator'); }
              if (r.original_path) await store.removePhoto(r.original_path, true);
              Object.assign(fields, { media_path: null, original_path: null, photo_source: null, photo_place: null, photo_taken_at: null });
            }
            await store.update(r.service_request_id, fields);
          }
        }
        await store.addMessage({ inquiry_id: q.id, who: 'operator', body: note });
        await store.updateInquiry(q.id, { status: 'decided', decision: body.decision, answered_at: now.toISOString(), author_unread: Boolean(q.report_author_id), user_unread: Boolean(q.author_id), updated_at: now.toISOString() });
        return json({ ok: true });
      }
      return fail(405, '지원하지 않는 요청입니다');
    }
    return fail(404, '찾는 주소가 없습니다');
  }

  // 사진의 종류와 크기를 본다. 맞으면 내용을, 틀리면 거절하는 답을 돌려준다.
  async function readJpeg() {
    if ((request.headers.get('content-type') || '').split(';')[0].trim() !== 'image/jpeg') return { no: fail(415, '이 사진 형식은 올릴 수 없습니다. 다른 사진을 골라 주세요') };
    if (Number(request.headers.get('content-length') || 0) > PHOTO_MAX) return { no: fail(413, '사진이 너무 큽니다. 다른 사진을 골라 주세요') };
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!bytes.length || bytes.length > PHOTO_MAX) return { no: fail(413, '사진이 너무 큽니다. 다른 사진을 골라 주세요') };
    // 이름표만 믿지 않고 파일의 첫 글자를 본다. JPEG는 FF D8 FF로 시작한다.
    if (bytes[0] !== 0xFF || bytes[1] !== 0xD8 || bytes[2] !== 0xFF) return { no: fail(415, '이 사진 형식은 올릴 수 없습니다. 다른 사진을 골라 주세요') };
    return { bytes: stripJpegMeta(bytes) };
  }
  // 사진을 붙일 수 있는 사람인지 본다: 제보를 넣은 그곳에서, 그 제보를 쓴 계정으로.
  async function ownsFresh(report) {
    const w = await who();
    if (w.bad) return false;
    if (report.author_id && (!w.user || w.user.id !== report.author_id)) return false;
    return report.sender_hash === await senderHash(request, env);
  }
  const originalPath = /^\/api\/reports\/([0-9a-fA-F-]{36})\/original$/.exec(url.pathname);
  if (originalPath && request.method === 'PUT') {
    // 가리기 전 사진은 설정을 켠 곳에서만 받는다. 개인이 운영할 때는 꺼 둔다 (찍힌 사람의 얼굴을 보관할 근거가 없다).
    if (env.KEEP_ORIGINALS !== 'on') return fail(403, '가리기 전 사진은 받지 않습니다');
    const id = originalPath[1].toLowerCase();
    if (!UUID.test(id)) return fail(400, '제보를 찾지 못했습니다');
    const { bytes, no } = await readJpeg();
    if (no) return no;
    const report = await store.get(id);
    // 가린 사진이 먼저 붙어 있어야 하고, 제보를 넣은 그곳에서, 넣은 지 얼마 안 됐을 때만 받는다.
    if (!report || !await ownsFresh(report)) return fail(404, '사진을 붙일 제보를 찾지 못했습니다');
    if (!report.media_path) return fail(409, '가린 사진을 먼저 올려 주세요');
    if (report.original_path) return json({ ok: true }, 200);
    if (Date.now() - new Date(report.requested_datetime).getTime() > PHOTO_WINDOW_MS) return fail(409, '제보를 보낸 지 15분이 지나 사진을 붙일 수 없습니다. 새로 제보해 주세요');
    const original_path = await store.putPhoto(id, bytes, true);
    await store.update(id, { original_path, updated_datetime: new Date().toISOString() });
    return json({ ok: true }, 201);
  }
  const photoPath = /^\/api\/reports\/([0-9a-fA-F-]{36})\/photo$/.exec(url.pathname);
  if (photoPath && request.method === 'PUT') {
    const id = photoPath[1].toLowerCase();
    if (!UUID.test(id)) return fail(400, '제보를 찾지 못했습니다');
    const { bytes, no } = await readJpeg();
    if (no) return no;
    const source = url.searchParams.get('source'), place = url.searchParams.get('place'), taken = url.searchParams.get('taken_at');
    if (!['camera', 'gallery'].includes(source)) return fail(400, '사진 정보를 읽지 못했습니다. 다시 골라 주세요');
    if (!['near', 'far', 'unknown'].includes(place)) return fail(400, '사진 정보를 읽지 못했습니다. 다시 골라 주세요');
    const takenAt = taken ? new Date(taken) : null;
    if (takenAt && (isNaN(takenAt) || takenAt.getTime() > Date.now() + 24 * 3600 * 1000)) return fail(400, '사진을 찍은 시각을 읽지 못했습니다. 다시 골라 주세요');
    const report = await store.get(id);
    // 제보를 넣은 그곳에서, 넣은 지 얼마 안 됐을 때, 아직 사진이 없을 때만 붙인다.
    if (!report || !await ownsFresh(report)) return fail(404, '사진을 붙일 제보를 찾지 못했습니다');
    if (report.media_path) return json(publicView(report), 200);
    if (Date.now() - new Date(report.requested_datetime).getTime() > PHOTO_WINDOW_MS) return fail(409, '제보를 보낸 지 15분이 지나 사진을 붙일 수 없습니다. 새로 제보해 주세요');
    const media_path = await store.putPhoto(id, bytes);
    const saved = await store.update(id, { media_path, photo_source: source, photo_place: place, photo_taken_at: takenAt ? takenAt.toISOString() : null, updated_datetime: new Date().toISOString() });
    return json(publicView(saved), 201);
  }
  if (photoPath && request.method === 'GET') {
    const report = await store.get(photoPath[1].toLowerCase());
    if (!report || !report.media_path || report.status !== 'open' || report.hidden_at || !isApproved(report) || !PUBLIC_KINDS.includes(report.service_code)) return fail(404, '사진을 찾지 못했습니다');
    const photo = await store.photo(report.media_path);
    if (photo.url) return new Response(null, { status: 302, headers: { location: photo.url, 'cache-control': 'private, max-age=600' } });
    return new Response(photo.bytes, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } });
  }
  if (url.pathname === '/api/reports' && request.method === 'GET') {
    const all = await store.list(2000);
    const list = all.filter(r => isApproved(r) && r.status === 'open'), closed = all.filter(r => isApproved(r) && r.status === 'closed');
    const names = await store.nicknames([...new Set(list.filter(r => r.show_name && r.author_id).map(r => r.author_id))]);
    return json(groupForMap(list).map(({ r, kids }) => {
      const v = publicView(r, names[r.author_id] ?? null);
      if (r.hidden_at) return v;
      // 다시 생긴 곳(1년 안에 이 자리에서 치워진 횟수)과 마지막으로 알려진 날(8주가 지나면 화면이 "오래된 제보"로 보인다). 날짜와 횟수만 내준다(2026-12-03 저녁)
      const seen = lastSeen(r, kids), recur = recurOf(r, closed).length;
      return { ...v, ...(kids.length ? { same_count: kids.length + 1, last_reported: [r, ...kids].map(k => k.requested_datetime).sort().at(-1) } : {}),
        ...(RECUR_KINDS.includes(r.service_code) ? { last_seen: seen, old: Date.now() - new Date(seen).getTime() > OLD_REPORT_MS, ...(recur ? { recur_count: recur } : {}) } : {}) };
    }));
  }
  if (url.pathname === '/api/reports' && request.method === 'POST') {
    // 제보는 로그인하고 닉네임을 정한 사람만 넣는다 (2026-12-02 사용자 결정: 보기는 누구나, 제보는 로그인).
    const { user, bad } = await needUser();
    if (bad) return bad.status === 401 && !request.headers.get('authorization') ? fail(401, '제보하려면 로그인해 주세요') : bad;
    const profile = await store.profile(user.id);
    if (!profile) return fail(403, '닉네임을 먼저 정해 주세요');
    let body;
    try { body = await request.json(); } catch { return fail(400, '보낸 내용을 읽지 못했습니다. 다시 보내 주세요'); }
    const problem = validate(body);
    if (problem) return fail(400, problem);
    const sender = await senderHash(request, env);
    const id = body.service_request_id ? String(body.service_request_id).toLowerCase() : crypto.randomUUID();
    // 같은 번호의 제보가 이미 있으면 다시 넣지 않고 있던 것을 돌려준다. 다만 남의 제보 번호를 대면 있던 것을 내주지 않는다.
    const old = body.service_request_id ? await store.get(id) : null;
    if (old) return old.author_id === user.id ? json(ownView(old, profile.nickname), 200) : fail(409, '이미 받은 제보입니다');
    const since = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
    if (await store.countSince(sender, since) >= DAILY_LIMIT) return fail(429, `제보는 한 곳에서 하루 ${DAILY_LIMIT}건까지 보낼 수 있습니다. 내일 다시 보내 주세요`);
    if (body.service_code === 'litter_bin') {
      const here = { lat: Number(body.lat), long: Number(body.long) };
      const near = (await store.list()).some(r => r.service_code === 'litter_bin' && r.status === 'open' && r.review !== 'rejected' && metersBetween(here, r) < BIN_GAP_M);
      if (near) return fail(409, `이 자리 ${BIN_GAP_M}m 안에 이미 쓰레기통 제보가 있습니다. 지도에서 그 표시를 눌러 보시고, 없어졌다면 "없어졌어요"로 알려 주세요`);
    }
    const row = {
      service_request_id: id,
      service_code: body.service_code,
      lat: Number(body.lat),
      long: Number(body.long),
      description: (body.description || '').trim() || null,
      sender_hash: sender,
      author_id: user.id,
      show_name: body.show_name === true,
      review: 'pending',   // 검사 대기. AI 두 단계를 거쳐 운영자가 승인해야 다른 사람에게 보인다
    };
    if (body.service_code === 'place_fix') row.place_id = String(body.place_id);
    // 치워졌다는 제보: 그 제보가 지도에 열려 있어야 받는다(승인된 무단투기·비공식 배출 장소)
    if (body.service_code === 'cleanup') {
      const t = await store.get(String(body.target_id).toLowerCase());
      if (!t || t.status !== 'open' || !isApproved(t) || t.hidden_at || !['dumping', 'unofficial_spot'].includes(t.service_code)) return fail(404, '치워졌다는 곳이 지도에 없습니다. 이미 내려갔을 수 있습니다');
      row.target_id = t.service_request_id;
    }
    // 쓰레기통 제보에만 있는 칸은 그 제보에만 넣는다(표에 칸을 더하기 전에도 다른 종류의 제보는 그대로 들어가게)
    if (body.service_code === 'litter_bin' && body.bin_kind) row.bin_kind = body.bin_kind;
    const { row: saved, created } = await store.add(row);
    // 인터넷에 올린 서버에서는 검사 일감(Cloudflare Workflows)을 건다. 이 PC에는 env.REVIEW_WORKFLOW가 없어 운영자의 "AI 검사 돌리기"가 한다.
    // 일감의 번호를 제보 번호로 정해 같은 제보에 두 번 걸리지 않게 한다(같은 번호가 있으면 create가 오류를 낸다). 걸지 못해도 제보는 받는다.
    if (created && env.REVIEW_WORKFLOW && row.service_code !== 'place_fix') {   // cleanup도 검사 일감으로 간다
      try { await env.REVIEW_WORKFLOW.create({ id: `review-${id}`, params: { reportId: id } }); }
      catch (e) { console.error('검사 일감을 걸지 못함', e && e.message); }
    }
    return json(ownView(saved, profile.nickname), created ? 201 : 200);
  }
  return fail(404, '찾는 주소가 없습니다');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const https = url.protocol === 'https:';
    // 설정이 빠진 채 올라가면 시험용 임시 저장(가짜 입장권 memory:이름을 받는다)으로 넘어가지 않게 막는다.
    // 임시 저장은 내 PC의 dev.mjs가 ALLOW_MEMORY_STORE=on을 넣어 줄 때만 쓴다.
    if (!(env.SUPABASE_URL && env.SUPABASE_SECRET_KEY) && env.ALLOW_MEMORY_STORE !== 'on') {
      console.error('설정 빠짐: SUPABASE_URL 또는 SUPABASE_SECRET_KEY');
      if (url.pathname.startsWith('/api/')) return withHeaders(fail(503, '지금은 서비스를 이용할 수 없습니다. 잠시 뒤 다시 시도해 주세요'), https);
    }
    if (url.pathname.startsWith('/api/')) {
      try { return withHeaders(await handleApi(request, env, url), https); }
      catch (e) {
        // 저장소의 오류 글(표 이름, 내부 주소 등)은 화면에 내주지 않고 서버 기록에만 남긴다 (OWASP Error Handling)
        console.error('서버 오류', request.method, url.pathname, e && e.message);
        return withHeaders(fail(502, '일시적인 문제로 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요'), https);
      }
    }
    return withHeaders(await env.ASSETS.fetch(request), https);
  },
};

// 모든 응답에 붙이는 보안 머리말. 값과 근거는 문서/보안_점검.html
function withHeaders(res, https = false) {
  const out = new Response(res.body, res);
  // https 주소로 열렸을 때만: 다음부터는 브라우저가 처음부터 https로 오게 한다(문서/보안_점검.html 3절). 이 PC(http://localhost)에는 붙이지 않는다
  if (https && !out.headers.has('Strict-Transport-Security')) out.headers.set('Strict-Transport-Security', 'max-age=15552000');
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!out.headers.has(k)) out.headers.set(k, v);
  return out;
}
