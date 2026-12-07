// 2026-12-04 바꾼 검사 흐름의 시험: 개인정보 검사 담당 하나(기본)와 둘(PRIVACY_SECOND=on), 메모의 동·호수·차량 번호 꼴, 하루 상한.
//   node scripts/try-single.mjs
// 가짜 AI와 임시 저장만 쓴다. 돈, 진짜 Supabase, 진짜 AI 0.
import { openStore } from '../src/store.js';
import { advance, memoFindings, aiCallsToday } from '../src/review.js';

const results = [];
const check = (name, ok, got) => { results.push(ok); console.log(`${ok ? '통과' : '실패'}  ${name}${ok ? '' : `  (받은 것: ${JSON.stringify(got)})`}`); };
const photo = async () => 'ZmFrZQ==';
async function run(env, memo) {
  const store = openStore({ ALLOW_MEMORY_STORE: 'on', ...env });
  const id = crypto.randomUUID();
  const row = { service_request_id: id, service_code: 'dumping', lat: 35.9, long: 128.8, description: memo, review: 'pending', media_path: 'x.jpg', status: 'open' };
  await store.add(row);
  const out = await advance({ ALLOW_MEMORY_STORE: 'on', AI_FAKE: 'on', NOTIFY_MAIL: 'off', ...env }, store, row, { loadPhotoBase64: photo });
  const rows = await store.workFor(id);
  return { out, rows, actors: rows.map(r => r.actor) };
}

console.log('── 하루 상한 12번 (진짜 AI 흐름의 셈. 열쇠를 주지 않고 AI 주소를 닫힌 곳으로 돌려, 상한을 넘어도 바깥 요청은 0)');
{
  const store = openStore({ ALLOW_MEMORY_STORE: 'on' });   // 임시 저장은 한 프로그램 안에서 하나를 같이 쓴다. 그래서 이 시험을 맨 먼저 돌린다
  const now = await aiCallsToday(store);
  for (let i = now; i < 9; i++) await store.addWork({ report_id: 'x', step: 'privacy', actor: 'privacy_a' });
  const base = { ALLOW_MEMORY_STORE: 'on', AI_FAKE: 'off', AI_DAILY_LIMIT: '12', NOTIFY_MAIL: 'off', ANTHROPIC_API_KEY: '', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' };
  const mk = async () => { const row = { service_request_id: crypto.randomUUID(), service_code: 'dumping', description: '', review: 'pending', media_path: 'x.jpg', status: 'open' }; await store.add(row); return row; };
  check('오늘 9번 쓴 상태에서 시작', (await aiCallsToday(store)) === 9, await aiCallsToday(store));
  const two = await advance({ ...base, PRIVACY_SECOND: 'on' }, store, await mk(), { loadPhotoBase64: photo });
  check('담당 둘이면 9+4>12라 멈춘다(예전)', two.state === 'limit', two);
  const one = await advance(base, store, await mk(), { loadPhotoBase64: photo });
  check('담당 하나면 9+3=12라 멈추지 않는다(지금)', one.state !== 'limit', one);
}

console.log('── 메모 꼴');
for (const [memo, want] of [
  ['하양로 12 앞 전봇대에 봉투', []], ['3동 앞 화단', []], ['봉투 3개, 5시쯤', []], ['2024년 12월 4일 아침', []],
  ['101동 202호 사람이 버림', ['동·호수']], ['12가 3456 트럭이 버리고 감', ['차량 번호']], ['서울123가4567', ['차량 번호']], ['010-1234-5678로 연락', ['전화번호']],
]) check(`"${memo}" → ${want.join(', ') || '없음'}`, JSON.stringify(memoFindings(memo)) === JSON.stringify(want), memoFindings(memo));

console.log('── 담당 하나(기본)');
let r = await run({}, '봉투 더미');
check('둘째 담당과 총괄을 부르지 않는다', !r.actors.includes('privacy_b') && !r.actors.includes('supervisor'), r.actors);
check('개인정보 검사 담당과 현장 담당은 부른다', r.actors.includes('privacy_a') && r.actors.includes('scene'), r.actors);
check('문제가 없으면 AI 통과', r.out.state === 'ai_passed', r.out);
r = await run({}, '[가짜:갈림] 뒷모습');   // 둘째 담당만 얼굴을 찾게 만든 가짜 낱말
check('둘째 담당이 없으니 갈림도 총괄도 없다', !r.actors.includes('supervisor') && r.out.state === 'ai_passed', r.out);
r = await run({}, '[가짜:불합격] 사람');
check('담당이 얼굴을 찾으면 사람 확인', r.out.state === 'needs_human', r.out);
check('그때 가릴 곳 표시 담당을 부른다', r.actors.includes('locator'), r.actors);
r = await run({}, '101동 202호 앞');
check('메모에 동·호수가 있으면 사람 확인', r.out.state === 'needs_human', r.out);
check('작업 기록에 찾은 꼴이 남는다', JSON.stringify(r.rows.find(x => x.step === 'program_check')?.result.memo_found) === '["동·호수"]', r.rows.find(x => x.step === 'program_check')?.result);

console.log('── 담당 둘(PRIVACY_SECOND=on, 예전 흐름 그대로)');
r = await run({ PRIVACY_SECOND: 'on' }, '[가짜:갈림있음] 사람이 지나감');
check('둘째 담당과 총괄을 부른다', r.actors.includes('privacy_b') && r.actors.includes('supervisor'), r.actors);
check('총괄이 "있다"면 사람 확인', r.out.state === 'needs_human', r.out);

const bad = results.filter(x => !x).length;
console.log(`\n${results.length - bad}/${results.length} 통과`);
process.exit(bad ? 1 : 0);
