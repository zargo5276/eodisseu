// 인터넷에 올린 뒤에만 도는 것들을 이 PC에서 시험한다: 검사 일감 걸기, 일감의 걸음, 하루 일, 사람 확인.
// 서버 함수(worker.fetch)와 jobs.js를 바로 부른다. 임시 저장 + 가짜 AI + 가짜 메일 서버 + 가짜 사람 확인 서버: 돈·메일·바깥 요청 0.
//   node scripts/try-cloud.mjs
import http from 'node:http';
import worker from '../src/worker.js';
import { runReview, runDaily, PHOTO_WAIT } from '../src/jobs.js';
import { openStore } from '../src/store.js';

let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? '통과' : '실패'}  ${name}${ok ? '' : '  → ' + JSON.stringify(got ?? null).slice(0, 300)}`); };

// 가짜 바깥 서버: 메일(Resend 꼴)과 사람 확인(Turnstile siteverify 꼴)
const mails = [], verifies = [];
const outside = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const body = JSON.parse(raw || '{}');
  res.writeHead(200, { 'content-type': 'application/json' });
  if (req.url === '/emails') { mails.push({ headers: req.headers, body }); return res.end('{"id":"fake"}'); }
  if (req.url === '/siteverify') { verifies.push(body); return res.end(JSON.stringify(body.response === 'good-token' && body.secret === 'test-secret' ? { success: true } : { success: false, 'error-codes': ['invalid-input-response'] })); }
  res.end('{}');
}).listen(0, '127.0.0.1');
await new Promise(r => outside.once('listening', r));
const OUT = `http://127.0.0.1:${outside.address().port}`;

const created = [];
const flow = { fail: false, create: async x => { if (flow.fail) throw new Error('instance.already_exists'); created.push(x); return { id: x.id }; } };
const env = { ALLOW_MEMORY_STORE: 'on', ADMIN_USER_IDS: 'memory-admin', AI_FAKE: 'on', REVIEW_WORKFLOW: flow,
  RESEND_API_KEY: 'fake-key', NOTIFY_TO: 'operator@example.com', RESEND_URL: OUT + '/emails',
  ASSETS: { fetch: async () => new Response('화면') } };
const call = async (who, method, p, body, raw, e = env) => {
  const r = await worker.fetch(new Request('http://localhost' + p, { method, headers: { ...(who ? { authorization: `Bearer memory:${who}` } : {}), 'content-type': raw ? 'image/jpeg' : 'application/json' }, body: raw || (body ? JSON.stringify(body) : undefined) }), e);
  let j = null; try { j = await r.json(); } catch { /* 본문 없음 */ }
  return { status: r.status, j };
};
const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(400, 1), Buffer.from([0xFF, 0xD9])]);
const store = openStore(env);
await call('resident', 'PUT', '/api/me', { nickname: '시험주민', age14: true, terms: true });

// ---------- 1. 제보를 받으면 검사 일감을 건다 ----------
let r = await call('resident', 'POST', '/api/reports', { service_code: 'dumping', lat: 35.913, long: 128.82, description: '일감 시험 가' });
const a = r.j.service_request_id;
check('제보를 받으면 일감을 한 번 건다(번호 review-제보번호, 넘기는 것은 제보 번호뿐)', r.status === 201 && created.length === 1 && created[0].id === `review-${a}` && JSON.stringify(created[0].params) === JSON.stringify({ reportId: a }), created);
r = await call('resident', 'POST', '/api/reports', { service_request_id: a, service_code: 'dumping', lat: 35.913, long: 128.82 });
check('같은 제보가 다시 와도 일감을 또 걸지 않는다', r.status === 200 && created.length === 1, created.length);
flow.fail = true;
r = await call('resident', 'POST', '/api/reports', { service_code: 'unofficial_spot', lat: 35.914, long: 128.821, description: '일감 시험 나' });
const b = r.j.service_request_id;
check('일감을 걸지 못해도 제보는 받는다 (201)', r.status === 201 && created.length === 1, r);
flow.fail = false;
r = await call('resident', 'POST', '/api/reports', { service_code: 'place_fix', lat: 35.9135, long: 128.8201, place_id: 'p1' });
check('공개하지 않는 위치 바로잡기에는 일감을 걸지 않는다', r.status === 201 && created.length === 1, [r.status, created.length]);

// ---------- 2. 일감의 걸음 ----------
const steps = [];
const step = { sleep: async (name, d) => { steps.push(['sleep', name, d]); }, do: async (name, config, fn) => { steps.push(['do', name, config]); return fn(); } };
await call('resident', 'PUT', `/api/reports/${a}/photo?source=camera&place=near`, null, jpeg);
let out = await runReview(env, a, step);
check('걸음: 먼저 사진을 기다리고(60초), 검사 걸음은 다시 하지 않게 건다', steps[0][0] === 'sleep' && steps[0][2] === PHOTO_WAIT && steps[1][1] === 'review report' && steps[1][2].retries.limit === 0, steps);
check('사진이 있는 제보 → 가짜 AI 통과', out.state === 'ai_passed' && (await store.get(a)).review === 'ai_passed', out);
out = await runReview(env, b, step);
check('사진이 없는 제보 → 사람 확인 필요, 운영자에게 메일 1통', out.state === 'needs_human' && mails.length === 1 && mails[0].body.subject.includes('사람 확인 필요'), [out, mails.length]);
out = await runReview(env, a, step);
check('이미 검사한 제보를 다시 돌리면 건너뛴다(작업 기록이 두 번 쌓이지 않는다)', out.state === 'skipped', out);
out = await runReview(env, '00000000-0000-4000-8000-000000000000', step);
check('없는 제보 → 건너뛴다', out.state === 'skipped', out);

// ---------- 3. 하루 일 ----------
mails.length = 0;
const now = new Date();
// 1년 넘은 답한 문의 하나, 어제 답한 문의 하나, 기다리는 문의 하나
const old = await store.addInquiry({ kind: 'use', author_id: 'memory-resident', due_at: now.toISOString() });
await store.updateInquiry(old.id, { status: 'answered', answered_at: new Date(now - 400 * 864e5).toISOString() });
const recent = await store.addInquiry({ kind: 'use', author_id: 'memory-resident', due_at: now.toISOString() });
await store.updateInquiry(recent.id, { status: 'answered', answered_at: new Date(now - 864e5).toISOString() });
await call('resident', 'POST', '/api/me/inquiries', { kind: 'bug', body: '하루 일 시험' });
// 20분 전에 받은 검사 대기 제보(일감이 놓친 것)와 방금 받은 제보
r = await call('resident', 'POST', '/api/reports', { service_code: 'dumping', lat: 35.915, long: 128.822, description: '놓친 제보' });
const stale = r.j.service_request_id;
await store.update(stale, { requested_datetime: new Date(now - 20 * 60000).toISOString() });
r = await call('resident', 'POST', '/api/reports', { service_code: 'dumping', lat: 35.916, long: 128.823, description: '방금 받은 제보' });
const fresh = r.j.service_request_id;
mails.length = 0;
out = await runDaily(env, now);
check('하루 일: 1년 넘은 기록 1건만 지운다', out.purged === 1 && !(await store.getInquiry(old.id)) && Boolean(await store.getInquiry(recent.id)), out);
check('하루 일: 10분 넘게 검사 대기인 제보만 마저 검사한다', out.swept.length === 1 && out.swept[0].id === stale && (await store.get(fresh)).review === 'pending', out.swept);
const daily = mails.find(m => m.body.subject.includes('오늘의 요약'));
check('하루 일: 요약 메일 1통(건수만)', Boolean(daily) && /확인할 제보 \d+건/.test(daily.body.text) && daily.body.text.includes('기다리는 문의·요청 1건') && daily.body.text.includes('지운 기록 1건'), daily && daily.body.text);
check('요약 메일에 제보와 문의의 내용이 없다', daily && !/놓친 제보|하루 일 시험|일감 시험/.test(daily.body.text), daily && daily.body.text);
check('요약 메일의 두 번 막기 번호는 daily/날짜', daily && daily.headers['idempotency-key'] === `daily/${now.toISOString().slice(0, 10)}`, daily && daily.headers['idempotency-key']);

// ---------- 4. 신고하기 (2026-12-04, 삭제 요청을 합침. 로그인 없는 창구와 사람 확인 칸은 없앴다) ----------
await call('admin', 'POST', `/api/admin/reviews/${a}/approve`);
const td = { reason: 'face', detail: '사진에 제 모습이 나왔습니다 (시험)' };
r = await call(null, 'POST', `/api/reports/${a}/takedown`, td);
check('로그인하지 않으면 신고를 받지 않는다 (401)', r.status === 401 && !(await store.get(a)).hidden_at, r);
r = await call('reporter1', 'POST', `/api/reports/${a}/takedown`, { reason: 'remove_all' });
check('정해진 이유가 아니면 받지 않는다 (400)', r.status === 400, r);
r = await call('reporter1', 'POST', `/api/reports/${a}/takedown`, td);
check('얼굴 신고는 1건에 바로 가린다 (201)', r.status === 201 && r.j.hidden === true && Boolean((await store.get(a)).hidden_at), r);
await call('admin', 'POST', `/api/admin/reviews/${stale}/approve`);
r = await call('reporter1', 'POST', `/api/reports/${stale}/takedown`, { reason: 'abuse' });
check('욕설 신고는 한 명이면 가리지 않는다', r.status === 201 && r.j.hidden === false && !(await store.get(stale)).hidden_at, r);
r = await call('reporter1', 'POST', `/api/reports/${stale}/takedown`, { reason: 'abuse' });
check('같은 사람이 같은 제보를 두 번 신고하지 못한다 (409)', r.status === 409, r);
r = await call('reporter2', 'POST', `/api/reports/${stale}/takedown`, { reason: 'spam' });
check('서로 다른 두 사람이 신고하면 가린다', r.status === 201 && r.j.hidden === true && Boolean((await store.get(stale)).hidden_at), r);

console.log(`\n통과 ${pass}, 실패 ${fail}  (진짜 AI·메일·바깥 요청 0)`);
// 서버 함수가 연 연결이 남아 프로그램이 끝나지 않으므로, 가짜 서버를 닫은 뒤 스스로 끝낸다
outside.closeAllConnections?.();
outside.close(() => setTimeout(() => process.exit(fail ? 1 : 0), 50));
