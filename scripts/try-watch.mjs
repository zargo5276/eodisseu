// AI 검사 지켜보기(scripts/watch-review.mjs) 시험. 돈, 진짜 Supabase, 진짜 AI를 쓰지 않는다.
//   node scripts/try-watch.mjs
// 1. 진짜 검사 흐름(src/review.js의 advance)을 가짜 AI와 임시 저장으로 돌려 작업 기록 줄을 만든다(실제와 같은 꼴).
// 2. 그 줄을 내주는 가짜 Supabase를 이 PC에 띄우고, 지켜보기를 그 주소로 켠다.
// 3. 중간에 제보 한 건의 기록을 더하고, 임시 기록 파일에 한 줄을 붙여 둘 다 화면에 나오는지 본다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openStore } from '../src/store.js';
import { advance } from '../src/review.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = { ALLOW_MEMORY_STORE: 'on', AI_FAKE: 'on', NOTIFY_MAIL: 'off', PRIVACY_SECOND: 'on' };   // 갈림과 총괄의 표시까지 보려고 둘째 담당을 켠다
const store = openStore(env);
const photo = async () => 'ZmFrZQ==';   // 가짜 AI는 사진을 보지 않는다
async function makeReport(code, memo) {
  const id = crypto.randomUUID();
  await store.add({ service_request_id: id, service_code: code, lat: 35.9, long: 128.8, description: memo, review: 'pending', media_path: 'x.jpg' });
  const out = await advance(env, store, (await store.get?.(id)) || { service_request_id: id, service_code: code, description: memo, review: 'pending', media_path: 'x.jpg', status: 'open' }, { loadPhotoBase64: photo });
  return { id, out, rows: await store.workFor(id) };
}

const a = await makeReport('dumping', '봉투 더미');                 // 둘이 같음 → AI 통과
const b = await makeReport('dumping', '[가짜:갈림있음] 사람이 지나감'); // A·B 갈림 → 총괄 "있다" → 사람 확인
const c = await makeReport('dumping', '[가짜:갈림] 뒷모습');           // 갈림 → 총괄 "없다"로 뒤집음
const served = [...a.rows, ...b.rows];   // 처음부터 있는 줄
const later = c.rows;                    // 지켜보기가 켜진 뒤 생기는 줄
const kinds = Object.fromEntries([a, b, c].map(x => [x.id, 'dumping']));

// 가짜 Supabase: work_log와 reports 두 표만, 지켜보기가 쓰는 꼴의 묻기만 받는다
let requests = 0;
const server = http.createServer((req, res) => {
  requests++;
  const u = new URL(req.url, 'http://x');
  res.setHeader('content-type', 'application/json');
  if (u.pathname === '/rest/v1/work_log') {
    const gt = u.searchParams.get('created_at')?.replace(/^gt\./, '');
    let rows = served.slice().sort((x, y) => x.created_at.localeCompare(y.created_at));
    if (gt) rows = rows.filter(r => r.created_at > gt);
    if (u.searchParams.get('order') === 'created_at.desc') rows.reverse();
    return res.end(JSON.stringify(rows.slice(0, Number(u.searchParams.get('limit') || 1000))));
  }
  if (u.pathname === '/rest/v1/reports') return res.end(JSON.stringify(Object.entries(kinds).map(([k, v]) => ({ service_request_id: k, service_code: v }))));
  res.statusCode = 404; res.end('[]');
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-'));
const localFile = path.join(tmp, 'agents.jsonl');
fs.writeFileSync(localFile, JSON.stringify({ job: '옛 시험', at: new Date().toISOString(), role: 'scene', ok: true, answer: {}, ms: 1 }) + '\n');   // 켜기 전 줄은 나오면 안 된다

const child = spawn(process.execPath, [path.join(here, 'watch-review.mjs')], {
  env: { ...process.env, WATCH_SUPA_URL: `http://127.0.0.1:${port}`, WATCH_SUPA_MS: '1000', WATCH_LOCAL_MS: '60000', WATCH_LOCAL_FILE: localFile, HERDR_PANE_ID: '', NO_COLOR: '1' },
});
let out = '';
child.stdout.on('data', d => { out += d; });
child.stderr.on('data', d => { out += d; });
const wait = ms => new Promise(r => setTimeout(r, ms));
await wait(2500);
served.push(...later.map(r => ({ ...r, created_at: new Date(Date.now() + 1000).toISOString() })));   // 켜진 뒤 새 제보의 기록
// 늦게 끝난 저장: 이미 본 줄보다 앞 시각으로 들어온 줄도 한 번만 나와야 한다
const lastSeen = served.slice(0, served.length - later.length).map(r => r.created_at).sort().at(-1);
served.push({ id: crypto.randomUUID(), report_id: a.id, step: 'approve', actor: 'operator', result: { reason: '늦게 들어온 줄' }, void: false, created_at: new Date(new Date(lastSeen).getTime() - 3000).toISOString() });
fs.appendFileSync(localFile, JSON.stringify({ job: '정답 사진 시험', at: new Date().toISOString(), role: 'privacy_a', model: 'claude-sonnet-5-5', ok: true, answer: { seen: '사람 1명', visible_face: true, readable_plate: false, other_identifier: false, memo_personal_info: false, reason: '옆얼굴' }, ms: 2100, cost: 0.004 }) + '\n');
await wait(3000);
child.kill(); server.close();
const plain = out.replace(/\x1b\[\d+m/g, '');
console.log(plain);
console.log('──── 판정 ────');
const checks = [
  ['처음에 제보 두 건의 덩어리가 나온다', plain.includes(`제보 ${a.id.slice(0, 8)}`) && plain.includes(`제보 ${b.id.slice(0, 8)}`)],
  ['둘이 같은 제보는 AI 통과로 끝난다', /AI 통과/.test(plain)],
  ['갈린 제보는 총괄 판정과 사람 확인이 나온다', /갈림/.test(plain) && /사람 확인 필요/.test(plain)],
  ['켜진 뒤 생긴 제보도 나온다', plain.includes(`제보 ${c.id.slice(0, 8)}`)],
  ['총괄이 뒤집은 것은 운영자 확인으로 표시된다', /뒤집음/.test(plain)],
  ['이 PC 기록의 새 줄이 파일 알림으로 나온다(확인 간격 60초로 막아 둠)', plain.includes('이 PC: 정답 사진 시험') && /얼굴 있음/.test(plain)],
  ['켜기 전의 이 PC 기록은 나오지 않는다', !plain.includes('옛 시험')],
  ['종류 이름이 붙는다', /무단투기 장소/.test(plain)],
  ['앞 시각으로 늦게 들어온 줄도 나온다', /늦게 들어온 줄/.test(plain)],
  ['같은 줄이 두 번 나오지 않는다', (plain.match(/늦게 들어온 줄/g) || []).length === 1 && (plain.match(/켜기 전|옛 시험/g) || []).length === 0 && plain.split('결론: AI 통과').length - 1 === 2],
];
for (const [name, ok] of checks) console.log(`${ok ? '통과' : '실패'}  ${name}`);
console.log(`가짜 Supabase에 온 요청: ${requests}번 (약 5.5초 동안, 1초 간격으로 줄여 시험)`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(checks.every(x => x[1]) ? 0 : 1);
