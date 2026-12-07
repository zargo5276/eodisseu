// 사람이 누르지 않아도 도는 일 두 가지. 인터넷에 올린 뒤 Cloudflare가 부른다(src/cloud.js). 이 PC에서는 시험(scripts/try-cloud.mjs)만 부른다.
//   runReview: 새 제보 하나의 AI 검사. Cloudflare Workflows(여러 걸음짜리 일을 끊기지 않게 이어 돌려 주는 기능)가 걸음마다 부른다.
//   runDaily:  하루 한 번. 기한이 지난 기록을 지우고, 검사 대기로 남은 제보를 마저 검사하고, 운영자에게 요약 메일을 보낸다.
// 이 파일은 Cloudflare 전용 부품을 불러오지 않는다(그래야 이 PC의 node로 시험할 수 있다).
// 근거: Cloudflare Workflows 문서(2026-12-03에 연 것) "Rules of Workflows", "Sleeping and retrying", "Limits".
import { openStore } from './store.js';
import { advance, aiCallsToday } from './review.js';
import { notify } from './notify.js';
import { expirePhotos } from './retention.js';

export const PHOTO_WAIT = '60 seconds';   // 제보를 받고 사진이 붙기를 기다리는 시간. 화면은 제보 바로 뒤에 사진을 올린다
const KEEP_MS = 365 * 24 * 3600 * 1000;   // worker.js의 KEEP_MS와 같다: 답하거나 판단한 뒤 1년
const SWEEP_AFTER_MS = 10 * 60 * 1000;    // 이보다 오래 "검사 대기"로 남은 제보는 일감이 놓친 것으로 보고 하루 일에서 마저 검사한다
const SWEEP_MAX = 5;

// 제보 하나를 검사한다. step은 Workflows가 주는 것(step.sleep, step.do)이고, 시험에서는 같은 꼴의 가짜를 준다.
//   걸음 이름은 늘 같은 글자여야 한다(문서: "Steps should be named deterministically").
//   검사 걸음은 다시 하지 않는다(retries.limit 0). 다시 하면 작업 기록이 두 번 쌓이고 AI를 또 부른다.
//   실패하면 제보는 "검사 대기"로 남고, 하루 일(runDaily)이나 운영자의 "AI 검사 돌리기"가 마저 한다.
export async function runReview(env, reportId, step) {
  await step.sleep('wait for photo', PHOTO_WAIT);
  return step.do('review report', { retries: { limit: 0, delay: 1000 }, timeout: '5 minutes' }, async () => {
    const store = openStore(env);
    const report = await store.get(reportId);
    if (!report) return { state: 'skipped', note: '제보가 없다(지워졌다)' };
    const r = await advance(env, store, report, { loadPhotoBase64: p => store.photoBase64(p) });
    return { state: r.state, note: String(r.note || '').slice(0, 300) };   // 걸음의 결과는 1MiB까지라 짧게 돌려준다
  });
}

// 하루 한 번 도는 일. 돌려주는 값은 시험과 서버 기록에 쓴다.
export async function runDaily(env, now = new Date()) {
  const store = openStore(env);
  const out = { purged: 0, photos: 0, swept: [], mailed: null };
  // 1. 답하거나 판단한 지 1년이 지난 문의·삭제 요청 기록을 지운다(처리방침 3절). 지금까지는 운영자가 단추로 지웠다
  out.purged = await store.purgeInquiries(new Date(now.getTime() - KEEP_MS).toISOString());
  // 1-2. 기한이 지난 사진을 지운다: 치운 뒤 사진은 판단한 날부터 7일, 지도에서 내린 제보의 사진은 내린 날부터 1년(처리방침 3절, src/retention.js)
  try { out.photos = await expirePhotos(store, now); } catch (e) { console.error('하루 일: 사진 기한 지우기 실패', e && e.message); }
  // 1-3. 신고로 가린 제보·메모를 30일 안에 판단하지 못했으면 다시 보이게 한다(2026-12-04 사용자: "신고로 가린제보, 네 제안대로 하자".
  //   정보통신망법 제44조의2 제4항: 임시조치는 30일 이내). 25일째부터는 아래 요약 메일에 "곧 다시 보이게 될 것"으로 알린다
  try { Object.assign(out, await expireHolds(store, now)); } catch (e) { console.error('하루 일: 30일 가림 정리 실패', e && e.message); }
  // 2. 검사 대기로 오래 남은 제보를 마저 검사한다(일감이 실패했거나 한도에 걸렸던 것)
  const stale = (await store.listByReview(['pending'])).filter(r => now.getTime() - new Date(r.requested_datetime).getTime() > SWEEP_AFTER_MS).slice(0, SWEEP_MAX);
  for (const r of stale) {
    try { const res = await advance(env, store, r, { loadPhotoBase64: p => store.photoBase64(p) }); out.swept.push({ id: r.service_request_id, state: res.state }); if (res.state === 'limit') break; }
    catch (e) { console.error('하루 일: 검사 실패', e && e.message); out.swept.push({ id: r.service_request_id, state: 'error' }); }
  }
  // 3. 운영자에게 요약 메일. 건수만 싣고 제보·문의의 내용은 싣지 않는다(사용자가 고른 ①). 할 일이 하나도 없으면 보내지 않는다
  const list = await store.listByReview(['needs_human', 'ai_passed', 'pending']);
  const count = s => list.filter(r => r.review === s).length;
  const waiting = await store.findInquiries({ status: 'waiting' }, 300);
  const gone = await store.listGone();
  const since = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
  const aiCalls = await store.countWork({ since, ai: true }), aiCost = await store.workCostSince(since);
  const todo = list.length + waiting.length + gone.length;
  if (todo || out.purged || out.photos || aiCalls || out.soon || out.restored) {
    const due = waiting.map(q => q.due_at).filter(Boolean).sort()[0];
    out.mailed = await notify(env, { kind: 'daily', ref: now.toISOString().slice(0, 10), title: `오늘의 요약: 할 일 ${todo}건`, lines: [
      `확인할 제보 ${list.length}건 (사람 확인 필요 ${count('needs_human')}, AI 통과 ${count('ai_passed')}, 검사 대기 ${count('pending')})`,
      `기다리는 문의·요청 ${waiting.length}건${due ? ` (가장 가까운 기한 ${due.slice(0, 10)})` : ''}`,
      `없어졌다는 쓰레기통 ${gone.length}건`,
      `지난 하루 AI 호출 ${aiCalls}번, 약 ${aiCost.toFixed(3)}달러`,
      ...(out.purged ? [`기한이 지나 지운 기록 ${out.purged}건`] : []),
      ...(out.soon ? [`신고로 가린 것 가운데 곧(5일 안) 저절로 다시 보이게 될 것 ${out.soon}건: 그 전에 판단해 주세요`] : []),
      ...(out.restored ? [`30일 안에 판단하지 못해 다시 보이게 한 것 ${out.restored}건`] : []),
      ...(out.photos ? [`기한이 지나 지운 사진 ${out.photos}장`] : []),
    ] });
  }
  return out;
}

// 오늘 AI를 몇 번 불렀는지(운영자 화면과 같은 셈). cloud.js가 서버 기록에 남길 때 쓴다
export { aiCallsToday };

// 신고로 가린 것의 30일 규칙. 돌려주는 것: { restored: 다시 보이게 한 수, soon: 25일이 지나 곧 다시 보일 수 }
export const HOLD_DAYS = 30, HOLD_WARN_DAYS = 25;
export async function expireHolds(store, now = new Date()) {
  const day = 864e5, t = now.getTime(), at = now.toISOString();
  let restored = 0, soon = 0;
  const closeWaiting = async (list, note) => { for (const q of list.filter(q => q.status === 'waiting')) { await store.updateInquiry(q.id, { status: 'decided', decision: 'restore', answered_at: at, updated_at: at, user_unread: true }); await store.addMessage({ inquiry_id: q.id, who: 'operator', body: note }); } };
  const NOTE = '신고하신 내용을 30일 안에 판단하지 못해, 법에서 정한 기간에 따라 다시 보이게 했습니다. 문제가 남아 있으면 다시 알려 주세요';
  // 제보: 신고(takedown)로 가린 것
  const tds = await store.findInquiries({ kind: 'takedown', status: 'waiting' }, 500);
  for (const id of [...new Set(tds.map(q => q.report_id).filter(Boolean))]) {
    const r = await store.get(id); if (!r || !r.hidden_at) continue;
    const age = (t - new Date(r.hidden_at).getTime()) / day;
    if (age >= HOLD_DAYS) { await store.update(id, { hidden_at: null, hidden_reason: null, updated_datetime: at }); await closeWaiting(tds.filter(q => q.report_id === id), NOTE); restored++; }
    else if (age >= HOLD_WARN_DAYS) soon++;
  }
  // 장소 메모
  for (const m of await store.hiddenMemos()) {
    const age = (t - new Date(m.hidden_at).getTime()) / day;
    if (age >= HOLD_DAYS) { await store.updateMemo(m.id, { hidden_at: null }); await closeWaiting(await store.findInquiries({ kind: 'report', report_code: 'memo:' + m.id }, 50), NOTE); restored++; }
    else if (age >= HOLD_WARN_DAYS) soon++;
  }
  return { restored, soon };
}
