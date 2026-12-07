// Cloudflare의 로컬 흉내 서버(wrangler dev)에서 올릴 때의 들머리(src/cloud.js)가 실제로 도는지 본다. 올리지 않는다.
// 먼저 다른 창에서 켠다(임시 저장, 가짜 AI, 열쇠 없음):
//   npx wrangler@4.168.0 dev --port 8796 --var ALLOW_MEMORY_STORE:on --var AI_FAKE:on --var ADMIN_USER_IDS:memory-admin
// 그다음:  node scripts/try-wrangler.mjs     (사진을 기다리는 60초 때문에 1분 반쯤 걸린다)
const base = 'http://localhost:8796';
const call = async (who, method, p, body) => {
  const r = await fetch(base + p, { method, headers: { ...(who ? { authorization: `Bearer memory:${who}` } : {}), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, type: r.headers.get('content-type') || '', j: await r.clone().json().catch(() => null), text: await r.text().catch(() => '') };
};
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? '통과' : '실패'}  ${name}${ok ? '' : '  → ' + JSON.stringify(got ?? null).slice(0, 300)}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));

let r = await call(null, 'GET', '/');
check('화면을 내준다(보안 머리말 포함)', r.status === 200 && r.text.includes('어디쓰'), r.status);
r = await call(null, 'GET', '/manifest.webmanifest');
check('manifest를 내준다', r.status === 200 && r.j?.short_name === '어디쓰', [r.status, r.type]);
console.log('  manifest의 종류:', r.type);
r = await call('wr', 'PUT', '/api/me', { nickname: '흉내주민', age14: true, terms: true });
check('임시 저장으로 /api가 돈다', r.status === 201 || r.status === 200, r);
r = await call('wr', 'POST', '/api/reports', { service_code: 'litter_bin', lat: 35.9131, long: 128.8211, bin_kind: 'general', description: '흉내 서버 시험 (지워도 됨)' });
check('제보를 받는다 (201)', r.status === 201 && r.j.review === 'pending', r);
const id = r.j.service_request_id;
console.log('  검사 일감이 사진을 60초 기다립니다…');
let review = 'pending';
for (let i = 0; i < 24 && review === 'pending'; i++) { await wait(5000); const m = await call('wr', 'GET', '/api/me/reports'); review = m.j?.find(x => x.service_request_id === id)?.review; }
check('사람이 누르지 않아도 일감이 제보를 검사한다(사진 없음 → 사람 확인 필요)', review === 'needs_human', review);
r = await call('admin', 'GET', `/api/admin/reviews/${id}`);
check('작업 기록에 형식 검사와 "사람에게 넘김"이 한 번씩 남는다', r.j?.log?.filter(w => w.step === 'handoff').length === 1 && r.j.log.filter(w => w.step === 'program_check').length === 1, r.j?.log?.map(w => w.step));
// 하루 일을 손으로 한 번 부른다(Cloudflare 문서: 로컬에서는 /cdn-cgi/local/scheduled)
r = await call(null, 'GET', '/cdn-cgi/local/scheduled?cron=0+18+*+*+*');
check('하루 일을 부를 수 있다', r.status === 200, [r.status, r.text.slice(0, 120)]);
console.log(`\n통과 ${pass}, 실패 ${fail}`);
process.exitCode = fail ? 1 : 0;
