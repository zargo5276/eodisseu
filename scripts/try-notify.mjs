// 알림 메일 시험.
//   node scripts/try-notify.mjs          가짜 메일 서버로만 돈다. 진짜 메일은 한 통도 나가지 않는다.
//   node scripts/try-notify.mjs --real   진짜 Resend로 시험 메일 1통을 보낸다(무료 하루 100통 가운데 1통).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const readConfig = name => { try { return fs.readFileSync(path.join(os.homedir(), '.config', 'eodisseu', name), 'utf8').trim(); } catch { return ''; } };
const load = async () => (await import(`../src/notify.js?${Math.random()}`)).notify;   // 부를 때마다 "오늘 보낸 수"가 0인 새 사본

if (process.argv.includes('--real')) {
  const key = readConfig('resend-key.txt'), to = readConfig('notify-to.txt');
  if (!key || !to) { console.log('멈춤: resend-key.txt 또는 notify-to.txt 가 비어 있습니다'); process.exit(1); }
  const notify = await load();
  const written = [];
  const r = await notify({ RESEND_API_KEY: key, NOTIFY_TO: to, NOTIFY_LOG_FILE: 'x', appendFile: async (f, t) => written.push(JSON.parse(t).not_mailed) },
    { kind: 'test', title: '알림 메일 시험 1통', lines: ['이 메일이 보이면 알림이 실제로 나가는 것입니다'] });
  console.log('진짜 발송 결과:', JSON.stringify(r), written.length ? `파일로 돌린 까닭: ${written}` : '');
  process.exitCode = r.ok && r.via === 'resend' ? 0 : 1;
} else {
  await fakeRun();
}

async function fakeRun() {

let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? '통과' : '실패'}  ${name}${ok ? '' : '  → ' + JSON.stringify(got)}`); };

const got = [];   // 가짜 메일 서버가 받은 요청
let answer = 200;
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  got.push({ headers: req.headers, body: JSON.parse(body) });
  res.writeHead(answer, { 'content-type': 'application/json' }); res.end(answer === 200 ? '{"id":"fake"}' : '{"name":"validation_error"}');
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const RESEND_URL = `http://127.0.0.1:${server.address().port}/emails`;
const files = [];
const envBase = { RESEND_URL, NOTIFY_LOG_FILE: 'x', appendFile: async (f, t) => files.push(JSON.parse(t)) };
const msg = { kind: 'takedown', title: '새 삭제 요청 1건', lines: ['판단할 기한: 2027-01-02 (30일)'], ref: 'abc-123' };

// 1. 열쇠가 없으면 메일 서버를 부르지 않고 파일에 쓴다
let notify = await load();
let r = await notify({ ...envBase, NOTIFY_TO: 'operator@example.com' }, msg);
check('열쇠 없음 → 파일에 한 줄, 메일 서버는 부르지 않음', r.via === 'file' && got.length === 0 && files.length === 1, r);

// 2. 받는 주소가 없으면 메일 서버를 부르지 않는다
r = await notify({ ...envBase, RESEND_API_KEY: 'fake-key' }, msg);
check('받는 주소 없음 → 파일에 까닭과 함께', r.via === 'file' && got.length === 0 && files.at(-1).not_mailed === '받는 주소 없음', r);

// 3. 열쇠와 주소가 있으면 보낸다. 머리말과 본문을 본다
const env = { ...envBase, RESEND_API_KEY: 'fake-key', NOTIFY_TO: 'operator@example.com' };
r = await notify(env, msg);
const q = got.at(-1) || { headers: {}, body: {} };
check('보냄: 결과가 resend·ok', r.via === 'resend' && r.ok === true, r);
check('보냄: 프로그램 이름표(User-Agent)가 붙음', q.headers['user-agent'] === 'eodisseu-notify/1.0', q.headers['user-agent']);
check('보냄: 열쇠가 Authorization 머리말에', q.headers.authorization === 'Bearer fake-key', '(값은 적지 않음)');
check('보냄: 두 번 막기 번호가 종류/번호', q.headers['idempotency-key'] === 'takedown/abc-123', q.headers['idempotency-key']);
check('보냄: 보내는 주소가 onboarding@resend.dev', /onboarding@resend\.dev>$/.test(q.body.from), q.body.from);
check('보냄: 받는 주소가 설정 값 하나', JSON.stringify(q.body.to) === '["operator@example.com"]', q.body.to);
check('보냄: 제목에 [어디쓰], 본문에 운영자 화면 링크', q.body.subject.startsWith('[어디쓰] ') && q.body.text.includes('/admin.html'), q.body);
check('보냄: html 없이 글만', q.body.html === undefined && typeof q.body.text === 'string', Object.keys(q.body));

// 4. 번호(ref)가 없으면 두 번 막기 머리말을 붙이지 않는다
await notify(env, { kind: 'test', title: '번호 없는 알림' });
check('번호 없음 → 두 번 막기 머리말 없음', got.at(-1).headers['idempotency-key'] === undefined, got.at(-1).headers);

// 5. 메일 서버가 거절하면(403) 파일에 남기고 ok:false, 예외를 던지지 않는다
answer = 403; const before = files.length;
r = await notify(env, msg);
check('거절 403 → ok:false, 파일에 "메일 실패 403"', r.ok === false && r.status === 403 && files.length === before + 1 && files.at(-1).not_mailed === '메일 실패 403', r);
answer = 200;

// 6. 메일 서버에 닿지 못해도 예외를 던지지 않고 파일에 남긴다
r = await notify({ ...env, RESEND_URL: 'http://127.0.0.1:1/emails' }, msg);
check('연결 실패 → via:error, 파일에 "메일 실패"', r.via === 'error' && files.at(-1).not_mailed === '메일 실패', r);

// 7. 하루 상한: 3통으로 낮추면 넷째부터 메일 서버를 부르지 않고 파일에 쓴다
notify = await load(); got.length = 0; files.length = 0;
const vias = [];
for (let i = 0; i < 5; i++) vias.push((await notify({ ...env, NOTIFY_DAILY_LIMIT: '3' }, { ...msg, ref: `n${i}` })).via);
check('상한 3 → 메일 3통, 파일 2줄(까닭 "하루 상한")', got.length === 3 && files.length === 2 && files.every(f => f.not_mailed === '하루 상한'), { vias, mails: got.length, files: files.length });

// 8. 파일에 받는 주소를 적지 않는다
check('파일 기록에 받는 주소가 없음', files.every(f => !JSON.stringify(f).includes('operator@example.com')), files[0]);

server.close();
console.log(`\n통과 ${pass}, 실패 ${fail}  (진짜 메일 0통)`);
process.exitCode = fail ? 1 : 0;   // process.exit는 윈도우에서 닫는 중인 연결과 부딪쳐 오류를 낸다
}
