// 2026-12-03 저녁에 더한 것들을 시험한다: 치워짐 승인 뒤 내린 때·소식, 제보 내역의 치워졌다는 제보, 사진 기한(7일·1년), 사진만 지우기,
// 원래 제보와 함께 지우기, 지운 기록, 종류별 반려 사유, 다시 생긴 곳, 오래된 제보, "아직 그대로예요".
// 서버 함수(worker.fetch)와 하루 일(runDaily)을 바로 부른다. 임시 저장 + 가짜 AI + 메일 없음: 돈·메일·바깥 요청 0.
//   node scripts/try-retention.mjs
import worker from '../src/worker.js';
import { runDaily } from '../src/jobs.js';
import { openStore } from '../src/store.js';

let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? '통과' : '실패'}  ${name}${ok ? '' : '  → ' + JSON.stringify(got ?? null).slice(0, 400)}`); };
const env = { ALLOW_MEMORY_STORE: 'on', ADMIN_USER_IDS: 'memory-admin', AI_FAKE: 'on', NOTIFY_LOG_FILE: '', ASSETS: { fetch: async () => new Response('화면') } };
const call = async (who, method, p, body, raw) => {
  const r = await worker.fetch(new Request('http://localhost' + p, { method, headers: { ...(who ? { authorization: `Bearer memory:${who}` } : {}), 'x-forwarded-for': 'ret-' + who, 'content-type': raw ? 'image/jpeg' : 'application/json' }, body: raw || (body ? JSON.stringify(body) : undefined) }), env, { waitUntil() {} });
  let j = null; try { j = await r.json(); } catch { /* 본문 없음 */ }
  return { status: r.status, j };
};
const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(400, 1), Buffer.from([0xFF, 0xD9])]);
const store = openStore(env);
const DAY = 864e5, ago = d => new Date(Date.now() - d * DAY).toISOString();
for (const who of ['first', 'second', 'cleaner']) await call(who, 'PUT', '/api/me', { nickname: '시험' + who.slice(0, 4), age14: true, terms: true });
const make = async (who, memo, lat = 35.9200, long = 128.8200, code = 'dumping') => {
  const id = (await call(who, 'POST', '/api/reports', { service_code: code, lat, long, description: memo })).j.service_request_id;
  await call(who, 'PUT', `/api/reports/${id}/photo?source=camera&place=near`, null, jpeg);
  return id;
};
const run = () => call('admin', 'POST', '/api/admin/reviews/run');
const approve = (id, body) => call('admin', 'POST', `/api/admin/reviews/${id}/approve`, body);

// ---------- 1. 치워짐 승인: 원래 제보와 묶인 제보가 내려가고, 제보한 분들에게 소식 ----------
const A = await make('first', '[시험] 치워질 곳');
await run(); await approve(A);
const B = await make('second', '[가짜:같은곳] [시험] 같은 곳', 35.92005);
await run(); await approve(B, { same_as: A });
const C = (await call('cleaner', 'POST', '/api/reports', { service_code: 'cleanup', target_id: A, lat: 35.92, long: 128.82, description: '[시험] 치웠어요' })).j.service_request_id;
await call('cleaner', 'PUT', `/api/reports/${C}/photo?source=camera&place=near`, null, jpeg);
await run();
let r = await call('admin', 'GET', `/api/admin/reviews/${C}`);
const reasonKeys = Object.keys(r.j.reasons || {});
check('반려 사유 목록에 치워졌다는 제보용 둘이 있다', reasonKeys.includes('not_cleaned') && reasonKeys.includes('not_same'), reasonKeys);
r = await call('admin', 'POST', `/api/admin/reviews/${C}/reject`, { reason: 'no_trash' });
check('치워졌다는 제보에 "쓰레기가 보이지 않아요"로 반려하면 받지 않는다 (400)', r.status === 400, r);
r = await approve(C);
check('치워졌다는 제보를 승인한다', r.status === 200, r);
const a1 = await store.get(A), b1 = await store.get(B);
check('승인하면 원래 제보와 묶인 제보가 모두 내려가고 내린 때가 적힌다', a1.status === 'closed' && b1.status === 'closed' && a1.closed_at && b1.closed_at, { a: a1.status, b: b1.status, at: a1.closed_at });
check('원래 제보한 분과 묶인 제보를 낸 분 모두 새 소식이 켜진다', a1.author_news === true && b1.author_news === true);
let mine = (await call('first', 'GET', '/api/me/reports')).j.find(x => x.service_request_id === A);
check('처음 제보한 분의 내 제보: 치워져서 내렸다는 까닭이 보인다', mine && mine.status === 'closed' && /치워졌다/.test(mine.status_notes || ''), mine);

// ---------- 2. 제보 내역에 치워졌다는 제보와 사진을 지울 날 ----------
r = await call('admin', 'GET', '/api/admin/history');
const hc = r.j.items.find(x => x.id === C);
check('제보 내역에 치워졌다는 제보가 원래 제보에 붙어 나온다', hc && hc.code === 'cleanup' && hc.target_id === A && !hc.orphan, hc);
const due = hc && new Date(hc.photo_due).getTime() - Date.now();
check('치운 뒤 사진을 지울 날이 판단한 날부터 7일 뒤다', due > 6.9 * DAY && due < 7.1 * DAY, hc && hc.photo_due);
const ha = r.j.items.find(x => x.id === A);
check('내린 원래 제보의 사진을 지울 날이 1년 뒤다', ha && new Date(ha.photo_due).getTime() - Date.now() > 364 * DAY, ha && ha.photo_due);

// ---------- 3. 하루 일: 기한이 지난 사진만 지운다 ----------
let out = await runDaily(env, new Date(Date.now() + 6 * DAY));
check('6일 뒤의 하루 일은 치운 뒤 사진을 지우지 않는다', out.photos === 0 && (await store.get(C)).media_path, out);
r = await call('admin', 'GET', '/api/admin/queue');
check('운영자 화면의 "지울 때가 된 기록"은 아직 0건', r.j.purgeable === 0, r.j.purgeable);
out = await runDaily(env, new Date(Date.now() + 8 * DAY));
const c2 = await store.get(C);
check('8일 뒤의 하루 일은 치운 뒤 사진을 지우고 줄은 남긴다', out.photos === 1 && c2 && !c2.media_path, { out, c2: c2 && c2.media_path });
check('원래 제보의 사진은 1년이 안 돼 남아 있다', Boolean((await store.get(A)).media_path));
await store.update(A, { closed_at: ago(366) });
r = await call('admin', 'GET', '/api/admin/queue');
check('내린 지 1년이 지나면 "지울 때가 된 기록"에 사진이 잡힌다', r.j.purgeable >= 1, r.j.purgeable);
r = await call('admin', 'POST', '/api/admin/purge');
check('"지울 때가 된 기록 지우기"가 그 사진을 지운다 (줄은 남음)', r.j.photos >= 1 && !(await store.get(A)).media_path && (await store.get(A)).status === 'closed', r.j);
let dels = (await call('admin', 'GET', '/api/admin/deletions')).j.items;
check('지운 기록에 사진 두 장(7일, 1년)이 무엇·왜·누가로 남고 내용은 없다', dels.some(d => d.report_id === C && d.what === 'photo' && d.why === 'cleanup_7d' && d.by === 'program') && dels.some(d => d.report_id === A && d.why === 'closed_1y') && dels.every(d => !('description' in d) && !('media_path' in d)), dels);

// ---------- 4. 사진만 지금 지우기, 원래 제보와 함께 지우기 ----------
const D = await make('first', '[시험] 둘째 곳', 35.9300, 128.8300);
await run(); await approve(D);
const E = (await call('cleaner', 'POST', '/api/reports', { service_code: 'cleanup', target_id: D, lat: 35.93, long: 128.83, description: '[시험] 또 치웠어요' })).j.service_request_id;
await call('cleaner', 'PUT', `/api/reports/${E}/photo?source=camera&place=near`, null, jpeg);
await run();
r = await call('admin', 'POST', `/api/admin/reviews/${E}/reject`, { reason: 'not_cleaned' });
check('치워졌다는 제보를 "아직 치워지지 않았어요"로 반려한다', r.status === 200 && (await store.get(D)).status === 'open', r);
r = await call('admin', 'POST', `/api/admin/reports/${E}/dropphoto`);
check('"사진 지금 지우기": 7일을 기다리지 않고 사진만 지운다', r.status === 200 && !(await store.get(E)).media_path && (await store.get(E)), r);
r = await call('admin', 'POST', `/api/admin/reports/${E}/dropphoto`);
check('지울 사진이 없으면 409', r.status === 409, r);
r = await call('admin', 'POST', `/api/admin/reports/${D}/close`);
check('치워졌다는 제보는 "지도에서 내리기"를 받지 않는다 (원래 제보는 내려감)', r.status === 200 && (await call('admin', 'POST', `/api/admin/reports/${E}/close`)).status === 409);
const F = (await call('cleaner', 'POST', '/api/reports', { service_code: 'cleanup', target_id: (await make('second', '[시험] 셋째 곳', 35.94, 128.84).then(async id => { await run(); await approve(id); return id; })), lat: 35.94, long: 128.84, description: '[시험] 셋째 치움' })).j;
const G = F.target_id || (await store.get(F.service_request_id)).target_id;
await call('cleaner', 'PUT', `/api/reports/${F.service_request_id}/photo?source=camera&place=near`, null, jpeg);
r = await call('second', 'DELETE', `/api/me/reports/${G}`);
// 2026-12-04: 본인 "지우기"가 "제보 취소"로 바뀌었다. 줄은 취소한 제보로 남고(종류·날짜), 사진·메모와 딸린 치워졌다는 제보는 지운다
const gRow = await store.get(G);
check('제보한 분이 원래 제보를 취소하면 줄은 "취소함"으로 남고 메모·사진과 딸린 치워졌다는 제보는 지워진다', r.status === 200 && gRow && gRow.status === 'closed' && /취소/.test(gRow.status_notes) && !gRow.description && !gRow.media_path && !(await store.get(F.service_request_id)), { r, gRow });
dels = (await call('admin', 'GET', '/api/admin/deletions')).j.items;
check('지운 기록: 취소한 제보의 사진(author_cancel)과 함께 지운 치워졌다는 제보', dels.some(d => d.report_id === G && d.what === 'photo' && d.why === 'author_cancel' && d.by === 'author') && dels.some(d => d.report_id === F.service_request_id && d.why === 'target_removed'), dels.slice(0, 4));
check('취소한 제보는 공개 목록과 운영자 확인 대기에 없다', !(await call(null, 'GET', '/api/reports')).j.some(x => x.service_request_id === G));
r = await call('admin', 'POST', `/api/admin/reports/${D}/purge`);
check('운영자가 원래 제보를 강제 삭제하면 딸린 치워졌다는 제보도 지워진다', r.status === 200 && !(await store.get(E)), r);

// ---------- 5. 다시 생긴 곳 ----------
await store.update(A, { closed_at: ago(30) });   // 앞에서 1년 전으로 돌려 둔 것을 한 달 전으로
const H = await make('second', '[시험] 또 버려짐', 35.92002);
await run();
r = await call('admin', 'GET', `/api/admin/reviews/${H}`);
check('운영자 화면: 같은 자리에서 1년 안에 내려간 제보가 "다시 생긴 곳"으로 보인다 (묶인 것은 하나로)', r.j.recur && r.j.recur.length === 1, r.j.recur);
await approve(H);
let pub = (await call(null, 'GET', '/api/reports')).j;
let hp = pub.find(x => x.service_request_id === H);
check('지도 카드: 다시 생긴 곳 1번', hp && hp.recur_count === 1, hp);
check('지도 카드: 내린 제보의 메모·날짜·사진은 공개 목록에 나오지 않는다', !pub.some(x => x.service_request_id === A) && !JSON.stringify(hp).includes('치워질 곳'));
await store.update(A, { closed_at: ago(400) });
hp = (await call(null, 'GET', '/api/reports')).j.find(x => x.service_request_id === H);
check('1년이 넘게 지난 것은 세지 않는다', hp && !hp.recur_count, hp);
const I = await make('first', '[시험] 먼 곳', 35.9600, 128.8600);
await run(); await approve(I);
hp = (await call(null, 'GET', '/api/reports')).j.find(x => x.service_request_id === I);
check('지난 제보가 없는 곳은 다시 생긴 곳이 아니다', hp && !hp.recur_count, hp);

// ---------- 6. 오래된 제보와 "아직 그대로예요" ----------
await store.update(I, { requested_datetime: ago(60) });
hp = (await call(null, 'GET', '/api/reports')).j.find(x => x.service_request_id === I);
check('8주가 넘게 새 제보나 확인이 없으면 "오래된 제보"', hp && hp.old === true, hp);
mine = (await call('first', 'GET', '/api/me/reports')).j.find(x => x.service_request_id === I);
check('4주가 지난 내 제보에 "아직 그대로인가요?"를 묻는다', mine && mine.ask_still === true, mine);
mine = (await call('second', 'GET', '/api/me/reports')).j.find(x => x.service_request_id === H);
check('4주가 안 된 제보에는 묻지 않는다', mine && mine.ask_still === false, mine);
r = await call('second', 'POST', `/api/me/reports/${I}/still`);
check('남의 제보에는 "아직 그대로예요"를 누를 수 없다 (404)', r.status === 404, r);
r = await call('first', 'POST', `/api/me/reports/${I}/still`);
check('"아직 그대로예요"를 누르면 확인한 날이 오늘이 된다', r.status === 200 && (await store.get(I)).confirmed_at, r);
hp = (await call(null, 'GET', '/api/reports')).j.find(x => x.service_request_id === I);
mine = (await call('first', 'GET', '/api/me/reports')).j.find(x => x.service_request_id === I);
check('누른 뒤에는 오래된 제보가 아니고, 다시 묻지 않는다', hp && hp.old === false && mine.ask_still === false, { old: hp && hp.old, ask: mine && mine.ask_still });
r = await call('first', 'POST', `/api/me/reports/${A}/still`);
check('지도에서 내린 제보에는 누를 수 없다 (409)', r.status === 409, r);

console.log(`\n통과 ${pass}, 실패 ${fail}`);
process.exit(fail ? 1 : 0);
