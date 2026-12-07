// 사진을 언제까지 두는지, 지운 사실을 어떻게 남기는지, 한 자리의 지난 기록(다시 생긴 곳, 오래된 제보)을 어떻게 세는지 (2026-12-03 저녁).
// 근거: 참고자료/치워짐과_서비스비교_원문/정리.md
//   개인정보 보호법 제21조 제1항(목적을 달성하면 지체 없이 파기), 개인정보 처리 통합 안내서(2025-07) 105·108쪽(보유기간은 필요 최소한, 파기 기록),
//   처리방침 작성지침(2025-04) 27쪽(기간을 구체적으로), SeeClickFix(닫힌 제보를 7일 동안 다시 열 수 있음), Signalen(기한 뒤 프로그램이 사진까지 지우고 지운 사실만 남김),
//   FixMyStreet(지도 기본 6개월, 4주 뒤 제보자에게 고쳐졌는지 물음, 닫힌 제보도 같은 곳 후보로 봄).
// 이 숫자를 바꾸면 public/privacy.html 3절과 terms.html 제6조, trash-map/CLAUDE.md도 함께 고친다.
const DAY = 24 * 3600 * 1000;
export const CLEANUP_PHOTO_KEEP_MS = 7 * DAY;     // 치운 뒤 사진: 운영자가 승인하거나 반려한 날부터 7일
export const CLOSED_PHOTO_KEEP_MS = 365 * DAY;    // 지도에서 내린 제보의 사진: 내린 날부터 1년. 줄(자리, 종류, 날짜)은 남겨 "다시 생긴 곳"을 센다
export const RECUR_RADIUS_M = 50;                 // 같은 곳 묶기와 같은 거리
export const RECUR_WINDOW_MS = 365 * DAY;         // 내린 지 1년 안의 것만 "다시 생긴 곳"으로 센다
export const ASK_STILL_MS = 28 * DAY;             // 접수(또는 마지막 확인) 4주 뒤 제보한 분에게 "아직 그대로인가요?"
export const OLD_REPORT_MS = 56 * DAY;            // 8주 동안 새 제보나 확인이 없으면 지도 카드에 "오래된 제보"
export const RECUR_KINDS = ['dumping', 'unofficial_spot'];

const iso = t => new Date(t).toISOString();
const metersBetween = (a, b) => { const dy = (a.lat - b.lat) * 111320, dx = (a.long - b.long) * 111320 * Math.cos(a.lat * Math.PI / 180); return Math.hypot(dx, dy); };
export const closedAt = r => r.closed_at || r.updated_datetime || r.requested_datetime;

// 사진을 지울 날. 지울 사진이 없거나 아직 정해지지 않았으면 null.
export function photoDue(r) {
  if (!r.media_path) return null;
  if (r.service_code === 'cleanup') return ['approved', 'rejected'].includes(r.review) && r.reviewed_at ? iso(new Date(r.reviewed_at).getTime() + CLEANUP_PHOTO_KEEP_MS) : null;
  if (r.status === 'closed') return iso(new Date(closedAt(r)).getTime() + CLOSED_PHOTO_KEEP_MS);
  return null;
}

// 지운 사실만 남긴다(무엇을, 왜, 누가, 언제). 내용·사진·계정 번호는 남기지 않는다. 표가 아직 없으면 서버 기록에만 한 줄.
export async function logDeletion(store, r, what, why, by) {
  try { await store.addDeletion({ report_id: r.service_request_id, service_code: r.service_code, what, why, by, requested_datetime: r.requested_datetime }); }
  catch (e) { console.error('지운 기록을 남기지 못했습니다(supabase/reports.sql 끝의 deletion_log를 실행했는지 확인)', e && e.message); }
}

// 사진만 지운다. 줄은 남긴다.
export async function dropPhoto(store, r, why, by) {
  if (r.media_path) await store.removePhoto(r.media_path);
  if (r.original_path) await store.removePhoto(r.original_path, true);
  const now = iso(Date.now());
  await store.update(r.service_request_id, { media_path: null, original_path: null, photo_source: null, photo_place: null, photo_taken_at: null, updated_datetime: now });
  await store.addWork({ report_id: r.service_request_id, step: 'photo_dropped', actor: by === 'program' ? 'program' : by === 'author' ? 'author' : 'operator', result: { why } });
  await logDeletion(store, r, 'photo', why, by);
}

// 기한이 지난 사진을 센다(dry) 또는 지운다. 하루 일(jobs.js)과 운영자의 "지울 때가 된 기록 지우기"가 부른다.
export async function expirePhotos(store, now = new Date(), dry = false) {
  const cand = [...await store.listCleanups(), ...(await store.list(2000)).filter(r => r.status === 'closed')];
  const due = cand.filter(r => { const d = photoDue(r); return d && d <= now.toISOString(); });
  if (dry) return due.length;
  let n = 0;
  for (const r of due) {
    try { await dropPhoto(store, r, r.service_code === 'cleanup' ? 'cleanup_7d' : 'closed_1y', 'program'); n++; }
    catch (e) { console.error('사진 기한 지우기 실패', r.service_request_id, e && e.message); }
  }
  return n;
}

// "다시 생긴 곳": 같은 종류, 50m 안, 지도에서 내린 지 1년 안의 지난 제보(묶인 것은 대표 하나로 센다)
export function recurOf(r, closedList, now = Date.now()) {
  if (!RECUR_KINDS.includes(r.service_code)) return [];
  return closedList.filter(c => c.service_request_id !== r.service_request_id && c.service_code === r.service_code && !c.same_as
    && new Date(c.requested_datetime) < new Date(r.requested_datetime) && now - new Date(closedAt(c)).getTime() <= RECUR_WINDOW_MS
    && metersBetween(r, c) <= RECUR_RADIUS_M);
}

// 마지막으로 알려진 날: 대표와 묶인 제보의 접수일, 제보한 분의 "아직 그대로예요" 가운데 가장 늦은 것
export const lastSeen = (r, kids = []) => [r, ...kids].flatMap(x => [x.requested_datetime, x.confirmed_at]).filter(Boolean).sort().at(-1);
