// 보안·약관 점검 뒤 고친 것의 시험(2026-12-04): 사진 부가 정보 지우기, 메모 신고 규칙과 한도, 신고로 가린 것의 30일, 이어 쓰기 한도,
// 공개 메모·사진의 시각은 날짜만, 내 메모의 가림 안내, 운영자 열람 기록, 화면 파일의 보안 머리말 설정.
//   node scripts/try-security.mjs
// 서버 함수(worker.fetch)를 바로 부른다. 임시 저장 + 가짜 AI + 메일 없음: 돈·메일·바깥 요청 0.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker, { stripJpegMeta } from '../src/worker.js';
import { openStore } from '../src/store.js';
import { expireHolds } from '../src/jobs.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? '통과' : '실패'}  ${name}${ok ? '' : '  → ' + JSON.stringify(got ?? null).slice(0, 300)}`); };
const env = { ALLOW_MEMORY_STORE: 'on', ADMIN_USER_IDS: 'memory-admin', AI_FAKE: 'on', NOTIFY_LOG_FILE: '', ASSETS: { fetch: async () => new Response('화면') } };
const call = async (who, method, p, body, raw) => {
  const r = await worker.fetch(new Request('http://localhost' + p, { method, headers: { ...(who ? { authorization: `Bearer memory:${who}` } : {}), 'x-forwarded-for': 'sec-' + who, 'content-type': raw ? 'image/jpeg' : 'application/json' }, body: raw || (body ? JSON.stringify(body) : undefined) }), env, { waitUntil() {} });
  let j = null; try { j = await r.json(); } catch { /* 본문 없음 */ }
  return { status: r.status, j };
};
const store = openStore(env);

// ---------- 1. 사진의 부가 정보 ----------
{
  // SOI + APP1(Exif, 위치 글자 포함) + APP2(ICC) + COM + DQT 흉내 + SOS + 데이터 + EOI
  const seg = (m, payload) => { const p = Buffer.from(payload); return Buffer.concat([Buffer.from([0xFF, m, (p.length + 2) >> 8, (p.length + 2) & 255]), p]); };
  const jpg = Buffer.concat([Buffer.from([0xFF, 0xD8]), seg(0xE1, 'Exif\0\0GPS 35.9135 128.8205'), seg(0xE2, 'ICC_PROFILE'), seg(0xFE, '주석'), seg(0xDB, 'quant'), Buffer.from([0xFF, 0xDA, 0, 4, 1, 2]), Buffer.alloc(50, 7), Buffer.from([0xFF, 0xD9])]);
  const out = Buffer.from(stripJpegMeta(new Uint8Array(jpg)));
  check('사진: EXIF(위치)와 주석 칸을 지운다', !out.includes(Buffer.from('GPS')) && !out.includes(Buffer.from('주석')), out.length);
  check('사진: 색 정보(ICC)와 그림 데이터는 남긴다', out.includes(Buffer.from('ICC_PROFILE')) && out.includes(Buffer.alloc(50, 7)) && out[0] === 0xFF && out[1] === 0xD8);
  const broken = new Uint8Array([0xFF, 0xD8, 0x00, 0x01]);
  check('사진: 모양이 이상하면 손대지 않는다', stripJpegMeta(broken) === broken);
  // 주민 화면을 거치지 않고 올려도 지워지는지
  for (const w of ['s1', 's2', 's3', 's4', 's5', 's6', 's7']) await call(w, 'PUT', '/api/me', { nickname: '보안' + w, age14: true, terms: true });
  const id = (await call('s1', 'POST', '/api/reports', { service_code: 'dumping', lat: 35.9136, long: 128.8206, description: '시험 제보' })).j.service_request_id;
  const up = await call('s1', 'PUT', `/api/reports/${id}/photo?source=camera&place=near&taken_at=2026-12-04T09:31:00.000Z`, null, jpg);
  const saved = await store.photo((await store.get(id)).media_path).catch(() => null);
  const bytes = saved && saved.bytes ? Buffer.from(saved.bytes) : null;
  check('사진: 서버가 보관하는 파일에 위치 글자가 없다', up.status < 300 && bytes && !bytes.includes(Buffer.from('GPS')), { status: up.status, len: bytes && bytes.length });
  await call('admin', 'POST', '/api/admin/reviews/run'); await call('admin', 'POST', `/api/admin/reviews/${id}/approve`);
  const pub = (await call(null, 'GET', '/api/reports')).j.find(x => x.service_request_id === id);
  check('공개 목록: 사진 찍은 때는 날짜만', pub && pub.photo_taken_at === '2026-12-04', pub && pub.photo_taken_at);
  // 운영자 열람 기록
  await call('admin', 'GET', `/api/admin/reviews/${id}`);
  check('운영자가 제보를 열면 작업 기록에 "op_view"', (await store.workFor(id)).some(w => w.step === 'op_view' && w.actor === 'operator'));

  // ---------- 2. 메모 신고 ----------
  const T = 'r:' + id;
  const memo = (await call('s2', 'POST', '/api/memos', { target: T, body: '여기 매일 쌓여요', show_name: false })).j;
  check('공개 메모 목록: 시각은 날짜만', /^\d{4}-\d{2}-\d{2}$/.test((await call(null, 'GET', `/api/memos?target=${T}`)).j.items[0].created_at));
  let r = await call('s3', 'POST', `/api/memos/${memo.id}/report`, { reason: 'abuse' });
  check('욕설 신고 한 사람: 가리지 않는다', r.status === 201 && r.j.hidden === false && !(await store.getMemo(memo.id)).hidden_at, r);
  r = await call('s3', 'POST', `/api/memos/${memo.id}/report`, { reason: 'abuse' });
  check('같은 사람이 같은 메모를 두 번 신고하면 409', r.status === 409, r);
  r = await call('s4', 'POST', `/api/memos/${memo.id}/report`, { reason: 'spam' });
  check('다른 사람이 한 번 더 신고하면 가린다', r.status === 201 && r.j.hidden === true && Boolean((await store.getMemo(memo.id)).hidden_at), r);
  const mine = (await call('s2', 'GET', '/api/me/memos')).j[0];
  check('내 메모: 가려졌다는 것과 확인 기한(30일 뒤)', mine.hidden === true && Boolean(mine.hidden_until) && Math.round((new Date(mine.hidden_until) - new Date((await store.getMemo(memo.id)).hidden_at)) / 864e5) === 30, mine);
  const m2 = (await call('s5', 'POST', '/api/memos', { target: T, body: '얼굴이 보이는 메모라 가정', show_name: true })).j;
  r = await call('s6', 'POST', `/api/memos/${m2.id}/report`, { reason: 'face' });
  check('얼굴·개인정보 신고는 한 사람이어도 바로 가린다', r.j.hidden === true, r);
  // 하루 5건 한도(제보 신고와 합쳐)
  const memos = [];
  const writers = ['s1', 's2', 's3', 's4', 's5', 's6'];   // 메모 쓰기도 한 사람 하루 5개라 쓰는 사람을 나눈다
  for (let i = 0; i < 6; i++) { const t = 'o:sec-limit-' + i; memos.push((await call(writers[i], 'POST', '/api/memos', { target: t, body: '한도 시험 메모 ' + i, show_name: true })).j); }
  const codes = []; for (const m of memos) codes.push((await call('s7', 'POST', `/api/memos/${m.id}/report`, { reason: 'abuse' })).status);
  check('메모 신고는 하루 5건까지(여섯째는 429)', codes.slice(0, 5).every(c => c === 201) && codes[5] === 429, codes);

  // ---------- 3. 30일 ----------
  const day = 864e5, now = new Date();
  await store.updateMemo(memo.id, { hidden_at: new Date(now - 31 * day).toISOString() });
  await store.updateMemo(m2.id, { hidden_at: new Date(now - 26 * day).toISOString() });
  const res = await expireHolds(store, now);
  check('30일이 지난 가림은 다시 보이게 한다', !(await store.getMemo(memo.id)).hidden_at && res.restored >= 1, res);
  check('25일이 지난 것은 "곧"으로 센다(아직 가림)', Boolean((await store.getMemo(m2.id)).hidden_at) && res.soon >= 1, res);
  const q = (await store.findInquiries({ kind: 'report', report_code: 'memo:' + memo.id }, 10));
  check('다시 보이게 하면 신고한 분의 문의함에 판단 결과가 간다', q.length && q.every(x => x.status === 'decided' && x.decision === 'restore' && x.user_unread), q.map(x => x.status));
}

// ---------- 4. 문의 이어 쓰기 한도 ----------
{
  const q = (await call('s1', 'POST', '/api/me/inquiries', { kind: 'use', body: '처음 문의' })).j;
  const codes = []; for (let i = 0; i < 30; i++) codes.push((await call('s1', 'POST', `/api/me/inquiries/${q.id}/messages`, { body: '이어 쓰기 ' + i })).status);
  check('한 문의의 이어 쓰기는 하루 30번까지(처음 글 포함 31번째부터 429)', codes.slice(0, 29).every(c => c < 300) && codes[29] === 429, codes.slice(-3));
}

// ---------- 5. 화면 파일의 보안 머리말 설정 ----------
{
  const h = fs.readFileSync(path.join(root, 'public', '_headers'), 'utf8');
  check('public/_headers: 모든 화면 파일에 틀 막기·CSP·HSTS·nosniff', /^\/\*$/m.test(h) && /X-Frame-Options: DENY/.test(h) && /frame-ancestors 'none'/.test(h) && /script-src 'self'/.test(h) && /Strict-Transport-Security/.test(h) && /nosniff/.test(h));
  // 2026-12-07: 'unsafe-inline'을 뺐다. HTML 안에 코드를 다시 적으면 브라우저가 돌리지 않으므로 여기서 먼저 잡는다
  check("public/_headers: script-src에 'unsafe-inline'이 없다", !/script-src[^;\n]*'unsafe-inline'/.test(h));
  const pub = path.join(root, 'public');
  const inline = [];
  for (const f of fs.readdirSync(pub).filter(f => /\.(html|js)$/.test(f))) {
    const s = fs.readFileSync(path.join(pub, f), 'utf8');
    if (f.endsWith('.html') && /<script(?![^>]*\bsrc=)[^>]*>/i.test(s)) inline.push(f + ': <script> 안에 코드');
    if (/\son[a-z]+\s*=\s*["'{`$]/i.test(s)) inline.push(f + ': on…= 속성');
    if (/javascript:/i.test(s)) inline.push(f + ': javascript: 주소');
  }
  check('화면 파일에 HTML 안 코드(<script>…</script>, onclick= 등)가 없다', inline.length === 0, inline);
}
console.log(`\n통과 ${pass}, 실패 ${fail}  (돈·메일·바깥 요청 0)`);
process.exit(fail ? 1 : 0);
