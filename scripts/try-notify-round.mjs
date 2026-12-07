// 알림 네 가지를 서버에서 한 바퀴 돌린다. 진짜 메일이 최악 4통 나간다(무료 하루 100통 가운데).
//   node scripts/try-notify-round.mjs
// 서버는 임시 저장으로 켠다(Supabase에 줄을 늘리지 않는다). 가짜 AI라 AI 돈은 들지 않는다.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 8793;
const child = spawn(process.execPath, ['dev.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT), EODISSEU_STORE: 'memory', ADMIN_USER_IDS: 'memory-admin', NOTIFY_LOG_FILE: path.join(root, 'logs', 'notify-round.log') } });
let out = '';
child.stdout.on('data', d => out += d); child.stderr.on('data', d => out += d);
const base = `http://localhost:${PORT}`;
const call = async (who, method, p, body) => {
  const r = await fetch(base + p, { method, headers: { ...(who ? { authorization: `Bearer memory:${who}` } : {}), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch { /* 본문 없음 */ }
  return { status: r.status, j };
};
const step = (name, r, ok) => { console.log(`${ok ? '통과' : '실패'}  ${name}  (${r.status})${ok ? '' : ' ' + JSON.stringify(r.j)}`); if (!ok) throw new Error(name); };

try {
  for (let i = 0; i < 50 && !out.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  console.log(out.trim());
  if (!out.includes('임시 저장')) throw new Error('임시 저장으로 켜지지 않아 멈춥니다');

  let r = await call('resident', 'PUT', '/api/me', { nickname: '시험주민', age14: true, terms: true });
  step('닉네임 정하기', r, r.status === 201);
  const spot = { lat: 35.913, long: 128.82 };

  // 1. 사람 확인 필요: 사진 없는 제보 → 운영자가 "AI 검사 돌리기" → 사람에게 넘김
  r = await call('resident', 'POST', '/api/reports', { service_code: 'dumping', ...spot, description: '알림 시험 가 (지워도 됨)' });
  step('제보 가 넣기', r, r.status === 201);
  const a = r.j.service_request_id;
  r = await call('admin', 'POST', '/api/admin/reviews/run');
  step('① 검사 돌리기 → 사람 확인 필요 알림', r, r.status === 200 && r.j.results?.[0]?.state === 'needs_human');
  r = await call('admin', 'POST', `/api/admin/reviews/${a}/approve`);
  step('제보 가 승인', r, r.status === 200);

  // 2. 다시 봐 달라는 요청: 제보 나를 반려 → 주민이 다시 봐 달라고 함
  r = await call('resident', 'POST', '/api/reports', { service_code: 'dumping', lat: 35.914, long: 128.821, description: '알림 시험 나 (지워도 됨)' });
  step('제보 나 넣기', r, r.status === 201);
  const b = r.j.service_request_id;
  r = await call('admin', 'POST', `/api/admin/reviews/${b}/reject`, { reason: 'no_trash' });
  step('제보 나 반려', r, r.status === 200);
  r = await call('resident', 'POST', `/api/me/reports/${b}/appeal`);
  step('② 다시 봐 주세요 → 알림', r, r.status === 200);

  // 3. 개인정보 요청 문의
  r = await call('resident', 'POST', '/api/me/inquiries', { kind: 'privacy', body: '알림 시험입니다 (지워도 됨)' });
  step('③ 개인정보 요청 → 알림', r, r.status === 200 || r.status === 201);

  // 4. 삭제 요청 (로그인 없이)
  r = await call(null, 'POST', `/api/reports/${a}/takedown`, { reason: 'other', detail: '알림 시험입니다 (지워도 됨)' });
  step('④ 삭제 요청 → 알림', r, r.status === 201);
} catch (e) {
  console.log('멈춤:', e.message);
  process.exitCode = 1;
} finally {
  child.kill();
  const errs = out.split('\n').filter(l => l.includes('알림'));
  console.log(errs.length ? `서버 기록의 알림 줄:\n${errs.join('\n')}` : '서버 기록에 "알림 메일 실패"가 없음');
}
