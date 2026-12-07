// 익명 번호 시험(2026-12-04): 닉네임을 숨긴 메모는 장소마다 "익명 1, 익명 2", 지워도 당겨지지 않음, 내 것 표시, 운영자는 실제 닉네임을 봄.
// "익명"으로 시작하는 닉네임은 막음.
// 서버 함수(worker.fetch)를 바로 부른다. 임시 저장 + 가짜 AI + 메일 없음: 돈·메일·바깥 요청 0.
//   node scripts/try-anon.mjs
import worker from '../src/worker.js';
import { openStore } from '../src/store.js';
import { nicknameProblem, textProblem } from '../src/words.js';

let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? '통과' : '실패'}  ${name}${ok ? '' : '  → ' + JSON.stringify(got ?? null).slice(0, 400)}`); };
const env = { ALLOW_MEMORY_STORE: 'on', ADMIN_USER_IDS: 'memory-admin', AI_FAKE: 'on', NOTIFY_LOG_FILE: '', ASSETS: { fetch: async () => new Response('화면') } };
const call = async (who, method, p, body, raw) => {
  const r = await worker.fetch(new Request('http://localhost' + p, { method, headers: { ...(who ? { authorization: `Bearer memory:${who}` } : {}), 'x-forwarded-for': 'anon-' + who, 'content-type': raw ? 'image/jpeg' : 'application/json' }, body: raw || (body ? JSON.stringify(body) : undefined) }), env, { waitUntil() {} });
  let j = null; try { j = await r.json(); } catch { /* 본문 없음 */ }
  return { status: r.status, j, location: r.headers.get('location') };
};
const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(400, 1), Buffer.from([0xFF, 0xD9])]);
const T = 'o:hayang-anon-test', T2 = 'o:hayang-anon-other';
for (const [who, nick] of [['n1', '하양하나'], ['n2', '하양둘'], ['n3', '하양셋'], ['n4', '하양넷']]) await call(who, 'PUT', '/api/me', { nickname: nick, age14: true, terms: true });
let r = await call('x9', 'PUT', '/api/me', { nickname: '익명3', age14: true, terms: true });
check('"익명"으로 시작하는 닉네임은 막는다', r.status === 400 && /익명/.test(r.j.error), r);
check('"익명"이 가운데 든 닉네임은 받는다', !nicknameProblem('나는익명아님'), nicknameProblem('나는익명아님'));
r = await call('n1', 'POST', '/api/memos', { target: T, body: '첫 번째 숨긴 메모', show_name: false });
check('숨긴 첫 메모는 익명 1', r.status === 201 && r.j.anon === 1 && r.j.nickname === null, r);
r = await call('n2', 'POST', '/api/memos', { target: T, body: '닉네임을 보인 메모', show_name: true });
check('닉네임을 보인 메모는 번호 없이 닉네임', r.status === 201 && r.j.anon === null && r.j.nickname === '하양둘', r);
r = await call('n3', 'POST', '/api/memos', { target: T, body: '두 번째 숨긴 메모', show_name: false });
check('숨긴 둘째 메모는 익명 2(보인 메모는 세지 않음)', r.status === 201 && r.j.anon === 2, r);
const third = r.j.id;
r = await call('n1', 'GET', `/api/memos?target=${T}`);
const by = Object.fromEntries(r.j.items.map(m => [m.body, m]));
check('목록: 익명 1은 n1에게 "내 것", 익명 2는 아님', by['첫 번째 숨긴 메모'].anon === 1 && by['첫 번째 숨긴 메모'].mine && !by['두 번째 숨긴 메모'].mine && by['두 번째 숨긴 메모'].anon === 2, r.j.items);
check('목록에 작성자 계정 번호가 없다', !JSON.stringify(r.j).includes('memory-n'), r.j);
const first = r.j.items.find(m => m.anon === 1).id;
r = await call('n1', 'DELETE', `/api/memos/${first}`);
r = await call(null, 'GET', `/api/memos?target=${T}`);
check('익명 1을 지워도 익명 2는 그대로 2', r.j.items.find(m => m.id === third)?.anon === 2, r.j.items);
r = await call('n4', 'POST', '/api/memos', { target: T, body: '세 번째 숨긴 메모', show_name: false });
check('그다음 숨긴 메모는 익명 3(가장 큰 번호 + 1)', r.j.anon === 3, r);
r = await call('n3', 'POST', '/api/memos', { target: T2, body: '다른 장소의 숨긴 메모', show_name: false });
check('다른 장소는 다시 익명 1부터', r.j.anon === 1, r);
r = await call('admin', 'GET', `/api/admin/memos/${third}`);
check('운영자는 숨긴 메모의 실제 닉네임과 번호를 본다', r.status === 200 && r.j.nickname === '하양셋' && r.j.anon === 2 && r.j.show_name === false, r);
r = await call('n2', 'GET', `/api/admin/memos/${third}`);
check('운영자가 아니면 못 본다(403)', r.status === 403, r);
console.log(`\n통과 ${pass}, 실패 ${fail}  (돈·메일·바깥 요청 0)`);
process.exit(fail ? 1 : 0);
