// 쓰레기통 제보를 서버에서 한 바퀴 돌린다. 임시 저장 서버 + 가짜 AI + 메일 끔: 돈도 메일도 Supabase 줄도 들지 않는다.
//   node scripts/try-bin.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 8794;
const child = spawn(process.execPath, ['dev.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT), EODISSEU_STORE: 'memory', PRIVACY_SECOND: 'on', ADMIN_USER_IDS: 'memory-admin', NOTIFY_MAIL: 'off', NOTIFY_LOG_FILE: path.join(root, 'logs', 'notify-bin-test.log') } });
let out = '';
child.stdout.on('data', d => out += d); child.stderr.on('data', d => out += d);
const base = `http://localhost:${PORT}`;
const call = async (who, method, p, body, raw) => {
  const r = await fetch(base + p, { method, headers: { ...(who ? { authorization: `Bearer memory:${who}` } : {}), 'content-type': raw ? 'image/jpeg' : 'application/json' }, body: raw || (body ? JSON.stringify(body) : undefined) });
  let j = null; try { j = await r.json(); } catch { /* 본문 없음 */ }
  return { status: r.status, j };
};
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? '통과' : '실패'}  ${name}${ok ? '' : '  → ' + JSON.stringify(got).slice(0, 300)}`); };
const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(400, 1), Buffer.from([0xFF, 0xD9])]);
const pub = async () => (await call(null, 'GET', '/api/reports')).j;

try {
  for (let i = 0; i < 50 && !out.includes('http://localhost'); i++) await new Promise(r => setTimeout(r, 100));
  if (!out.includes('임시 저장')) throw new Error('임시 저장으로 켜지지 않아 멈춥니다: ' + out);
  for (const who of ['resident', 'neighbor', 'third']) await call(who, 'PUT', '/api/me', { nickname: '시험' + who, age14: true, terms: true });
  const A = { lat: 35.913012, long: 128.820034 };

  let r = await call('resident', 'POST', '/api/reports', { service_code: 'litter_bin', ...A, bin_kind: 'paper', description: '버스 정류장 옆' });
  check('없는 종류(bin_kind=paper)는 받지 않는다 (400)', r.status === 400, r);
  r = await call('resident', 'POST', '/api/reports', { service_code: 'dumping', ...A, bin_kind: 'general' });
  check('무단투기 제보에 쓰레기통 종류를 붙이면 받지 않는다 (400)', r.status === 400, r);
  r = await call(null, 'POST', '/api/reports', { service_code: 'litter_bin', ...A });
  check('로그인 없이는 받지 않는다 (401)', r.status === 401, r);

  r = await call('resident', 'POST', '/api/reports', { service_code: 'litter_bin', ...A, bin_kind: 'general', description: '버스 정류장 옆' });
  check('쓰레기통 제보를 받는다 (201, 확인 중)', r.status === 201 && r.j.review === 'pending' && r.j.bin_kind === 'general', r);
  const bin1 = r.j.service_request_id;
  check('승인 전에는 공개 목록에 없다', !(await pub()).some(x => x.service_request_id === bin1));
  r = await call('neighbor', 'POST', `/api/reports/${bin1}/seen`);
  check('"아직 있어요" 주소는 없다 (404)', r.status === 404, r);

  r = await call('admin', 'POST', '/api/admin/reviews/run');
  check('사진 없는 쓰레기통 제보는 AI 없이 사람에게 넘긴다', r.j.results?.[0]?.state === 'needs_human', r);
  r = await call('admin', 'POST', `/api/admin/reviews/${bin1}/approve`);
  check('운영자 승인 (200)', r.status === 200, r);
  let p = (await pub()).find(x => x.service_request_id === bin1);
  check('공개 목록: 쓰레기통은 정한 자리 그대로(약 1m 단위)', p && p.exact === true && p.lat === 35.91301 && p.long === 128.82003, p);
  check('공개 목록: 종류와 확인·알림 수가 나간다', p && p.bin_kind === 'general' && p.gone_count === 0, p);

  r = await call('resident', 'POST', '/api/reports', { service_code: 'dumping', lat: 35.913012, long: 128.820034, description: '견줄 무단투기 (지워도 됨)' });
  const dump = r.j.service_request_id;
  await call('admin', 'POST', `/api/admin/reviews/${dump}/approve`);
  p = (await pub()).find(x => x.service_request_id === dump);
  check('공개 목록: 무단투기도 정한 자리 그대로(2026-12-04부터, 약 1m 단위)', p && p.exact === true && Math.abs(p.lat - 35.913012) < 0.00002 && Math.abs(p.long - 128.820034) < 0.00002, p);

  r = await call('neighbor', 'POST', '/api/reports', { service_code: 'litter_bin', lat: A.lat + 0.00005, long: A.long });   // 약 5.6m
  check('10m 안의 두 번째 쓰레기통 제보는 받지 않는다 (409)', r.status === 409, r);
  r = await call('neighbor', 'POST', '/api/reports', { service_code: 'litter_bin', lat: A.lat + 0.0003, long: A.long, description: '[가짜:통없음] 가게 앞' });   // 약 33m
  check('33m 떨어진 쓰레기통 제보는 받는다 (201)', r.status === 201, r);
  const bin2 = r.j.service_request_id;

  // "아직 있어요"는 뺐다(2026-12-03 늦은 밤 사용자 결정)
  r = await call('neighbor', 'POST', `/api/reports/${bin1}/seen`);
  check('승인된 쓰레기통에도 "아직 있어요"는 받지 않는다 (404)', r.status === 404, r);


  // 없어졌어요
  r = await call('neighbor', 'POST', `/api/reports/${bin1}/gone`);
  check('"없어졌어요" 한 번 → 알림 1건', r.status === 200 && r.j.gone_count === 1, r);
  r = await call('neighbor', 'POST', `/api/reports/${bin1}/gone`);
  check('같은 사람이 또 누르면 받지 않는다 (409)', r.status === 409, r);
  check('없어졌다는 알림이 있어도 지도에는 그대로 있다', (await pub()).some(x => x.service_request_id === bin1 && x.gone_count === 1));
  r = await call('resident', 'GET', '/api/admin/bins');
  check('운영자가 아니면 목록을 못 본다 (403)', r.status === 403, r);
  r = await call('admin', 'GET', '/api/admin/bins');
  check('운영자 목록에 1건', r.status === 200 && r.j.items.length === 1 && r.j.items[0].gone_count === 1, r);
  r = await call('admin', 'POST', `/api/admin/bins/${bin1}/keep`);
  check('"그대로 두기" → 알림 0으로', r.status === 200 && (await pub()).find(x => x.service_request_id === bin1).gone_count === 0, r);
  r = await call('neighbor', 'POST', `/api/reports/${bin1}/gone`);
  check('비운 뒤에는 같은 사람이 다시 알릴 수 있다', r.status === 200 && r.j.gone_count === 1, r);
  r = await call('admin', 'POST', `/api/admin/bins/${bin1}/close`);
  check('"지도에서 내리기" (200)', r.status === 200, r);
  check('내린 쓰레기통은 공개 목록에 없다', !(await pub()).some(x => x.service_request_id === bin1));
  r = await call('third', 'POST', `/api/reports/${bin1}/gone`);
  check('내린 쓰레기통에는 더 알릴 수 없다 (404)', r.status === 404, r);
  r = await call('admin', 'GET', '/api/admin/bins');
  check('운영자 목록이 비었다', r.j.items.length === 0, r);
  r = await call('neighbor', 'POST', '/api/reports', { service_code: 'litter_bin', lat: A.lat + 0.00002, long: A.long });
  check('내린 자리에는 새 쓰레기통 제보를 다시 받는다 (201)', r.status === 201, r);
  const bin3 = r.j.service_request_id;

  // 사진이 붙은 제보의 가짜 AI 검사
  r = await call('neighbor', 'PUT', `/api/reports/${bin2}/photo?source=camera&place=near`, null, jpeg);
  check('쓰레기통 제보에 사진을 붙인다 (201)', r.status === 201, r);
  r = await call('neighbor', 'PUT', `/api/reports/${bin3}/photo?source=camera&place=near`, null, jpeg);
  r = await call('admin', 'POST', '/api/admin/reviews/run');
  const st = id => r.j.results.find(x => x.id === id);
  check('가짜 AI: 쓰레기통이 안 보이면 사람에게 넘긴다(까닭에 "공공 쓰레기통이 보이지 않음")', st(bin2)?.state === 'needs_human' && /공공 쓰레기통이 보이지 않음/.test(st(bin2).note), r.j);
  check('가짜 AI: 쓰레기통이 보이면 AI 통과', st(bin3)?.state === 'ai_passed', r.j);
  r = await call('admin', 'GET', `/api/admin/reviews/${bin2}`);
  check('운영자 화면용 요약에 쓰레기통 답(bin_present)이 들어 있다', r.j.summary?.inspector && 'bin_present' in r.j.summary.inspector && 'no_bin' in r.j.reasons, r.j.summary);
  r = await call('admin', 'POST', `/api/admin/reviews/${bin2}/reject`, { reason: 'no_bin' });
  check('반려 사유 "공공 쓰레기통이 보이지 않아요"로 반려 (200)', r.status === 200, r);
  r = await call('neighbor', 'GET', '/api/me/reports');
  const mine = r.j.find(x => x.service_request_id === bin2);
  check('제보한 분의 "내 제보"에 반려 까닭과 고치는 방법이 보인다', mine && mine.reject_name === '공공 쓰레기통이 보이지 않아요' && /다시 찍어/.test(mine.reject_fix), mine);

  // 앞서 있던 검사 흐름이 그대로인지(무단투기 제보 + 사진 + 가짜 AI)
  const d1 = (await call('third', 'POST', '/api/reports', { service_code: 'dumping', lat: 35.9160, long: 128.8230, description: '되돌이 시험 (지워도 됨)' })).j.service_request_id;
  const d2 = (await call('third', 'POST', '/api/reports', { service_code: 'unofficial_spot', lat: 35.9170, long: 128.8240, description: '[가짜:불합격] 되돌이 시험' })).j.service_request_id;
  await call('third', 'PUT', `/api/reports/${d1}/photo?source=camera&place=near`, null, jpeg);
  await call('third', 'PUT', `/api/reports/${d2}/photo?source=gallery&place=unknown`, null, jpeg);
  r = await call('admin', 'POST', '/api/admin/reviews/run');
  check('되돌이: 무단투기 제보는 전처럼 가짜 AI를 통과한다', r.j.results.find(x => x.id === d1)?.state === 'ai_passed', r.j);
  check('새 흐름: 두 개인정보 검사 담당이 모두 얼굴을 찾으면 사람에게 넘긴다(총괄은 부르지 않는다)', r.j.results.find(x => x.id === d2)?.state === 'needs_human' && /알아볼 수 있는 얼굴/.test(r.j.results.find(x => x.id === d2).note), r.j);
  r = await call('admin', 'GET', `/api/admin/reviews/${d2}`);
  check('새 흐름: 둘이 같은 답이면 작업 기록에 총괄 줄이 없다', r.j.log.filter(w => w.step === 'privacy').length === 2 && r.j.log.filter(w => w.step === 'scene').length === 1 && r.j.log.filter(w => w.step === 'judge').length === 0, r.j.log.map(w => w.step));
  // 두 개인정보 검사 담당이 어긋나는 제보: 총괄이 "없다" → AI 통과, 총괄이 "있다" → 사람 확인
  const d3 = (await call('third', 'POST', '/api/reports', { service_code: 'dumping', lat: 35.9180, long: 128.8250, description: '[가짜:갈림] 시험 (지워도 됨)' })).j.service_request_id;
  const d4 = (await call('third', 'POST', '/api/reports', { service_code: 'dumping', lat: 35.9190, long: 128.8260, description: '[가짜:갈림있음] 시험 (지워도 됨)' })).j.service_request_id;
  const d5 = (await call('third', 'POST', '/api/reports', { service_code: 'dumping', lat: 35.9200, long: 128.8270, description: '연락 주세요 010-1234-5678' })).j.service_request_id;
  for (const d of [d3, d4, d5]) await call('third', 'PUT', `/api/reports/${d}/photo?source=camera&place=near`, null, jpeg);
  r = await call('admin', 'POST', '/api/admin/reviews/run');
  check('새 흐름: 둘이 어긋나고 총괄이 "없다"면 AI 통과, 까닭에 갈린 항목이 남는다', r.j.results.find(x => x.id === d3)?.state === 'ai_passed' && /총괄이 없다고 판정/.test(r.j.results.find(x => x.id === d3).note), r.j);
  check('새 흐름: 둘이 어긋나고 총괄이 "있다"면 사람에게 넘긴다', r.j.results.find(x => x.id === d4)?.state === 'needs_human', r.j);
  check('새 흐름: 메모의 전화번호는 AI가 놓쳐도 프로그램이 찾아 사람에게 넘긴다', r.j.results.find(x => x.id === d5)?.state === 'needs_human' && /메모에 개인정보/.test(r.j.results.find(x => x.id === d5).note), r.j);
  r = await call('admin', 'GET', `/api/admin/reviews/${d3}`);
  check('새 흐름: 요약에 두 개인정보 검사 담당·현장 담당·총괄의 답과 갈린 항목이 있다', r.j.summary?.flow === 'split' && r.j.summary.privacyA && r.j.summary.privacyB?.visible_face === true && r.j.summary.scene && r.j.summary.judge && r.j.summary.disputed.join() === 'visible_face' && r.j.summary.overruled.join() === 'visible_face', r.j.summary);
  // 부분 가리기(2번 조각): 가릴 곳 표시 담당의 네모, 운영자가 가린 사진으로 덮어쓰기
  r = await call('admin', 'GET', `/api/admin/reviews/${d4}`);
  check('가리기: 얼굴이 있다고 판정된 제보에 가릴 곳 표시 네모가 붙고, 넓이 없는 네모는 버려진다', r.j.summary?.boxes?.length === 1 && r.j.summary.boxes[0].kind === 'face' && r.j.log.find(w => w.step === 'boxes')?.result?.dropped?.length === 1, r.j.summary?.boxes);
  r = await call('admin', 'GET', `/api/admin/reviews/${d3}`);
  check('가리기: 개인정보가 없다고 판정된 제보에는 가릴 곳 표시를 부르지 않는다', r.j.summary?.boxes?.length === 0 && !r.j.log.some(w => w.step === 'locate'), r.j.log.map(w => w.step));
  const masked = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 7), Buffer.from([0xFF, 0xD9])]);
  r = await call('third', 'PUT', `/api/admin/reports/${d4}/photo?total=1&ai=1&hand=0&why=review`, null, masked);
  check('가리기: 운영자가 아니면 가린 사진을 올리지 못한다 (403)', r.status === 403, r);
  r = await call('admin', 'PUT', `/api/admin/reports/${d4}/photo?total=1&ai=1&hand=0&why=review`, null, Buffer.from('not a jpeg at all, just some text that is long enough to pass the size check ............................................'));
  check('가리기: JPEG가 아니면 받지 않는다 (400)', r.status === 400, r);
  r = await call('admin', 'PUT', `/api/admin/reports/${d4}/photo?total=0`, null, masked);
  check('가리기: 가린 곳이 0이면 받지 않는다 (400)', r.status === 400, r);
  r = await call('admin', 'PUT', `/api/admin/reports/${d4}/photo?total=2&ai=1&hand=1&why=review`, null, masked);
  check('가리기: 운영자가 가린 사진을 올린다 (200)', r.status === 200, r);
  const raw = await fetch(base + `/api/admin/reports/${d4}/photo?raw=1`, { headers: { authorization: 'Bearer memory:admin' } });
  const got = Buffer.from(await raw.arrayBuffer());
  check('가리기: 보관함의 사진이 가린 사진으로 바뀌었다(가리기 전 사진은 남지 않는다)', got.equals(masked), got.length);
  r = await call('admin', 'GET', `/api/admin/reviews/${d4}`);
  check('가리기: 작업 기록에 누가 몇 군데를 가렸는지 남는다', r.j.log.find(w => w.step === 'redact')?.result?.total === 2 && r.j.log.find(w => w.step === 'redact').actor === 'operator' && r.j.summary.redacted?.hand === 1, r.j.log.map(w => w.step));
  await call('admin', 'POST', `/api/admin/reviews/${d4}/approve`);
  r = await call('third', 'GET', '/api/me/reports');
  check('가리기: 제보한 분의 "내 제보"에 가렸다는 표시가 간다', r.j.find(x => x.service_request_id === d4)?.photo_redacted === true && r.j.find(x => x.service_request_id === d3)?.photo_redacted === false, r.j.find(x => x.service_request_id === d4));
  r = await call('admin', 'GET', `/api/admin/reviews/${d3}`);
  check('새 흐름: 어긋난 제보의 작업 기록에 총괄 줄이 하나 있다', r.j.log.filter(w => w.step === 'judge').length === 1, r.j.log.map(w => w.step));
  r = await call('admin', 'GET', `/api/admin/reviews/${d1}`);
  check('되돌이: 무단투기 제보의 담당 답은 전과 같은 꼴(trash_present)', r.j.summary?.inspector && 'trash_present' in r.j.summary.inspector, r.j.summary);

  // 삭제 요청
  await call('admin', 'POST', `/api/admin/reviews/${bin3}/approve`);
  r = await call('reporter1', 'POST', `/api/reports/${bin3}/takedown`, { reason: 'face', detail: '사진에 제 모습이 나왔습니다 (시험)' });
  check('쓰레기통 제보에도 삭제 요청을 받는다 (201)', r.status === 201, r);
  p = (await pub()).find(x => x.service_request_id === bin3);
  check('가려진 쓰레기통은 위치와 "가려 둠"만 나간다', p && p.hidden === true && p.description === undefined && p.bin_kind === undefined, p);

  // 삭제 요청을 "그 부분만 가리고 다시 보이게"로 판단하기 (d4: 위에서 가리고 승인한 무단투기 제보)
  r = await call('reporter2', 'POST', `/api/reports/${d4}/takedown`, { reason: 'face', detail: '사진 오른쪽에 제 차가 나왔습니다 (시험)' });
  const code = r.j?.code || r.j?.lookup_code || r.j?.lookup;
  check('가리고 다시 보이게: 삭제 요청을 받으면 바로 가린다 (201)', r.status === 201 && (await pub()).find(x => x.service_request_id === d4)?.hidden === true, r);
  const tdId = (await call('admin', 'GET', '/api/admin/queue')).j.waiting.find(x => x.kind === 'takedown' && x.first.includes('제 차가 나왔습니다'))?.id;
  r = await call('admin', 'POST', `/api/admin/reports/${d4}/locate`);
  check('가리고 다시 보이게: 운영자가 부르면 가릴 곳 표시 네모가 온다', r.status === 200 && r.j.boxes.length === 1, r);
  r = await call('third', 'POST', `/api/admin/reports/${d4}/locate`);
  check('가리고 다시 보이게: 운영자가 아니면 가릴 곳 표시를 부르지 못한다 (403)', r.status === 403, r);
  r = await call('admin', 'POST', `/api/admin/inquiries/${tdId}/decide`, { decision: 'redact', note: '차 번호판을 가렸습니다 (시험)' });
  check('가리고 다시 보이게: 이 요청 뒤에 가린 사진을 올리지 않았으면 받지 않는다 (409)', r.status === 409 && (await pub()).find(x => x.service_request_id === d4)?.hidden === true, r);
  const masked2 = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 9), Buffer.from([0xFF, 0xD9])]);
  await call('admin', 'PUT', `/api/admin/reports/${d4}/photo?total=1&ai=1&hand=0&why=takedown`, null, masked2);
  r = await call('admin', 'POST', `/api/admin/inquiries/${tdId}/decide`, { decision: 'redact', note: '차 번호판을 가렸습니다 (시험)' });
  p = (await pub()).find(x => x.service_request_id === d4);
  check('가리고 다시 보이게: 가린 사진을 올린 뒤에는 판단이 저장되고 제보가 다시 보인다', r.status === 200 && p && !p.hidden, { r, p });
  check('가리고 다시 보이게: 다시 보이게 된 뒤에도 삭제 요청을 다시 받을 수 있다', p && p.takedown_closed === false, p);
  r = await call('reporter3', 'POST', `/api/reports/${d4}/takedown`, { reason: 'face', detail: '아직 덜 가려졌습니다 (시험)' });
  check('가리고 다시 보이게: 덜 가려졌다는 두 번째 요청을 받는다 (201)', r.status === 201, r);

  // ---------- 같은 곳 제보 묶기 (3번 조각) ----------
  // 제보 수 한도(한 곳에서 하루 20건)를 피하려고 다른 접속 주소로 보낸다
  const gcall = async (who, method, p, body, raw) => {
    const res = await fetch(base + p, { method, headers: { ...(who ? { authorization: `Bearer memory:${who}` } : {}), 'x-forwarded-for': 'group-test', 'content-type': raw ? 'image/jpeg' : 'application/json' }, body: raw || (body ? JSON.stringify(body) : undefined) });
    let j = null; try { j = await res.json(); } catch {} return { status: res.status, j };
  };
  const G = { lat: 35.9300, long: 128.8300 };
  const mk = async (who, memo, dLat = 0, code = 'dumping') => {
    const id = (await gcall(who, 'POST', '/api/reports', { service_code: code, lat: G.lat + dLat, long: G.long, description: memo })).j.service_request_id;
    await gcall(who, 'PUT', `/api/reports/${id}/photo?source=camera&place=near`, null, jpeg);
    return id;
  };
  const gA = await mk('neighbor', '골목 안쪽 봉투 더미 (묶기 시험)');
  r = await gcall('neighbor', 'PUT', `/api/reports/${gA}/small`, null, jpeg);
  check('묶기: 견주기용 작은 사진을 받던 주소는 없어졌다 (404)', r.status === 404, r);
  await call('admin', 'POST', '/api/admin/reviews/run');
  await call('admin', 'POST', `/api/admin/reviews/${gA}/approve`);
  const gB = await mk('third', '[가짜:같은곳] 또 쌓였어요', 0.00018);       // 약 20m
  const gFar = await mk('third', '먼 곳 (묶기 시험)', 0.0025);              // 약 280m
  await call('admin', 'POST', '/api/admin/reviews/run');
  r = await call('admin', 'GET', `/api/admin/reviews/${gB}`);
  const mB = r.j.summary?.matches?.[0];
  check('묶기: 50m 안에 먼저 들어온 같은 종류 제보가 후보로 잡힌다', r.j.nearby?.length === 1 && r.j.nearby[0].id === gA && r.j.nearby[0].meters >= 15 && r.j.nearby[0].meters <= 25, r.j.nearby);
  check('묶기: 견주기 담당이 두 사진을 보고 "같은 자리"라고 답한 것이 기록된다', mB && mB.candidate === gA && mB.same_place === 'same' && r.j.log.some(w => w.step === 'match' && w.actor === 'matcher'), r.j.summary?.matches);
  r = await call('admin', 'GET', `/api/admin/reviews/${gFar}`);
  check('묶기: 280m 떨어진 제보는 후보가 없고 견주기를 부르지 않는다', r.j.nearby?.length === 0 && !r.j.log.some(w => w.step === 'match'), r.j.nearby);
  r = await call('admin', 'POST', `/api/admin/reviews/${gB}/approve`, { same_as: gFar });
  check('묶기: 후보가 아닌 제보에는 묶지 못한다 (400)', r.status === 400, r);
  r = await call('admin', 'POST', `/api/admin/reviews/${gB}/approve`, { same_as: gA });
  check('묶기: 운영자가 승인하며 묶는다 (200)', r.status === 200, r);
  let list = await pub();
  let pa = list.find(x => x.service_request_id === gA);
  check('묶기: 지도에는 대표 제보 하나만 나오고 "같은 곳 제보 2건"이 붙는다', pa && pa.same_count === 2 && !list.some(x => x.service_request_id === gB) && pa.last_reported, pa);
  check('묶기: 묶인 제보의 메모는 공개 목록 어디에도 없다', !JSON.stringify(list).includes('또 쌓였어요'));
  r = await call('third', 'GET', '/api/me/reports');
  check('묶기: 묶인 제보를 낸 분의 "내 제보"에 묶였다는 표시', r.j.find(x => x.service_request_id === gB)?.grouped === true, r.j.find(x => x.service_request_id === gB));
  r = await call('admin', 'GET', '/api/admin/groups');
  check('묶기: 운영자의 묶인 제보 목록에 대표와 묶인 제보가 있다', r.j.groups?.some(g => g.id === gA && g.kids.some(k => k.id === gB)), r.j);
  r = await call('third', 'POST', `/api/admin/reports/${gB}/ungroup`);
  check('묶기: 운영자가 아니면 풀지 못한다 (403)', r.status === 403, r);
  r = await call('admin', 'POST', `/api/admin/reports/${gB}/ungroup`);
  list = await pub();
  check('묶기: 풀면 따로 지도에 나온다', r.status === 200 && list.some(x => x.service_request_id === gB) && !list.find(x => x.service_request_id === gA)?.same_count, r);
  // 대표가 지워지면 남은 것 가운데 먼저 들어온 것이 대표가 된다
  const gC = await mk('neighbor', '[가짜:같은곳] 세 번째 (묶기 시험)', -0.0001);
  const gD = await mk('third', '[가짜:같은곳] 네 번째 (묶기 시험)', 0.0001);
  await call('admin', 'POST', '/api/admin/reviews/run');
  // gB는 풀린 채 따로 있으므로 gC·gD의 후보에는 gA와 gB가 함께 있다. 둘 다 gA에 묶는다
  await call('admin', 'POST', `/api/admin/reviews/${gC}/approve`, { same_as: gA });
  await call('admin', 'POST', `/api/admin/reviews/${gD}/approve`, { same_as: gA });
  check('묶기: 셋이 묶이면 "같은 곳 제보 3건"', (await pub()).find(x => x.service_request_id === gA)?.same_count === 3);
  r = await call('neighbor', 'DELETE', `/api/me/reports/${gA}`);
  list = await pub();
  const pc = list.find(x => x.service_request_id === gC);
  check('묶기: 대표를 지우면 먼저 들어온 제보가 새 대표가 되고 나머지가 그 아래로 간다', r.status === 200 && pc && pc.same_count === 2 && !list.some(x => x.service_request_id === gD), { status: r.status, pc });
  // 대표가 반려되면 묶인 제보가 풀린다
  const gE = await mk('neighbor', '반려될 대표 (묶기 시험)', 0.0003);
  const gF = await mk('third', '[가짜:같은곳] 반려 시험의 짝', 0.0003);
  await call('admin', 'POST', '/api/admin/reviews/run');
  r = await call('admin', 'GET', `/api/admin/reviews/${gF}`);
  check('묶기: 아직 승인 전인 제보도 후보가 된다', r.j.nearby?.some(n => n.id === gE && n.review !== 'approved'), r.j.nearby);
  await call('admin', 'POST', `/api/admin/reviews/${gF}/approve`, { same_as: gE });
  check('묶기: 대표가 아직 승인 전이면 묶인 제보는 따로 보인다', (await pub()).some(x => x.service_request_id === gF));
  await call('admin', 'POST', `/api/admin/reviews/${gE}/reject`, { reason: 'no_trash' });
  r = await call('admin', 'GET', `/api/admin/reviews/${gF}`);
  check('묶기: 대표가 반려되면 묶인 제보가 풀린다', r.j.report?.same_as === null, r.j.report?.same_as);

  // ---------- 지자체 공개 자료의 쓰레기통 ----------
  const pb = { id: 'p3585385_12859980', lat: 35.85385, long: 128.5998, place: '클린하우스' };
  r = await call(null, 'POST', '/api/public-bins/gone', pb);
  check('공공 쓰레기통 "없어졌어요"는 로그인해야 한다 (401)', r.status === 401, r);
  r = await call('neighbor', 'POST', '/api/public-bins/gone', { ...pb, id: 'p3585385_12859981' });
  check('번호와 좌표가 맞지 않으면 받지 않는다 (400)', r.status === 400, r);
  r = await call('neighbor', 'POST', '/api/public-bins/gone', pb);
  check('공공 쓰레기통에 "없어졌어요" (200, 1건)', r.status === 200 && r.j.gone_count === 1, r);
  r = await call('neighbor', 'POST', '/api/public-bins/gone', pb);
  check('같은 사람이 또 누르면 409', r.status === 409, r);
  r = await call('admin', 'GET', '/api/admin/public-bins');
  check('운영자의 목록에 그 쓰레기통이 1건으로 뜬다', r.j.items.length === 1 && r.j.items[0].gone_count === 1, r.j);
  r = await call('neighbor', 'POST', '/api/admin/public-bins/' + pb.id + '/hide');
  check('운영자가 아니면 내리지 못한다 (403)', r.status === 403, r);
  await call('admin', 'POST', '/api/admin/public-bins/' + pb.id + '/hide');
  r = await call(null, 'GET', '/api/public-bins/hidden');
  check('내린 쓰레기통 번호가 누구에게나 내려간다(지도에서 숨김)', r.j.hidden.includes(pb.id), r.j);
  r = await call('third', 'POST', '/api/public-bins/gone', pb);
  check('내린 쓰레기통에는 더 받지 않는다 (404)', r.status === 404, r);

  // ---------- 치워졌어요 제보와 제보 내역 ----------
  const C0 = { lat: 35.9450, long: 128.8450 };
  const cTarget = (await gcall('neighbor', 'POST', '/api/reports', { service_code: 'dumping', lat: C0.lat, long: C0.long, description: '치워짐 시험의 처음 제보' })).j.service_request_id;
  await gcall('neighbor', 'PUT', '/api/reports/' + cTarget + '/photo?source=camera&place=near', null, jpeg);
  await call('admin', 'POST', '/api/admin/reviews/run');
  await call('admin', 'POST', '/api/admin/reviews/' + cTarget + '/approve');
  r = await gcall('third', 'POST', '/api/reports', { service_code: 'cleanup', lat: C0.lat, long: C0.long, description: '치웠어요' });
  check('치워졌어요: 어느 제보인지(target_id) 없으면 받지 않는다 (400)', r.status === 400, r);
  r = await gcall('third', 'POST', '/api/reports', { service_code: 'cleanup', target_id: '00000000-0000-4000-8000-000000000000', lat: C0.lat, long: C0.long });
  check('치워졌어요: 지도에 없는 제보에는 받지 않는다 (404)', r.status === 404, r);
  const cOk = (await gcall('third', 'POST', '/api/reports', { service_code: 'cleanup', target_id: cTarget, lat: C0.lat, long: C0.long, description: '오늘 아침에 보니 치워졌어요' })).j.service_request_id;
  await gcall('third', 'PUT', '/api/reports/' + cOk + '/photo?source=camera&place=near', null, jpeg);
  const cNo = (await gcall('third', 'POST', '/api/reports', { service_code: 'cleanup', target_id: cTarget, lat: C0.lat, long: C0.long, description: '[가짜:안치움] 치운 것 같아요' })).j.service_request_id;
  await gcall('third', 'PUT', '/api/reports/' + cNo + '/photo?source=camera&place=near', null, jpeg);
  check('치워졌어요: 치워졌다는 제보는 공개 목록에 나오지 않는다', !(await pub()).some(x => x.service_request_id === cOk));
  r = await call('admin', 'POST', '/api/admin/reviews/run');
  check('치워졌어요: 현장·견주기·총괄이 모두 치워졌다고 보면 AI 통과', r.j.results.find(x => x.id === cOk)?.state === 'ai_passed', r.j.results);
  check('치워졌어요: 쓰레기가 남았다고 보면 사람 확인 필요', r.j.results.find(x => x.id === cNo)?.state === 'needs_human' && /남아/.test(r.j.results.find(x => x.id === cNo).note), r.j.results.find(x => x.id === cNo));
  r = await call('admin', 'GET', '/api/admin/reviews/' + cOk);
  check('치워졌어요: 운영자 화면에 대상 제보와 세 AI의 답이 있다', r.j.target?.id === cTarget && r.j.summary.flow === 'cleanup' && r.j.summary.scene && r.j.summary.match && r.j.summary.judge && r.j.log.some(w => w.step === 'judge_cleanup' && w.actor === 'supervisor'), r.j.summary);
  check('치워졌어요: 승인 전에는 대상 제보가 지도에 그대로 있다', (await pub()).some(x => x.service_request_id === cTarget));
  await call('admin', 'POST', '/api/admin/reviews/' + cOk + '/approve');
  check('치워졌어요: 운영자가 승인하면 대상 제보가 지도에서 내려간다', !(await pub()).some(x => x.service_request_id === cTarget));
  // 제보 내역
  r = await call('admin', 'GET', '/api/admin/history');
  const hT = r.j.items.find(x => x.id === cTarget);
  check('제보 내역: 내려간 제보도 상태와 함께 나온다', hT && hT.status === 'closed', hT);
  r = await call('third', 'GET', '/api/admin/history');
  check('제보 내역: 운영자가 아니면 볼 수 없다 (403)', r.status === 403, r.status);
  const hId = (await gcall('neighbor', 'POST', '/api/reports', { service_code: 'dumping', lat: C0.lat + 0.01, long: C0.long, description: '내역 시험' })).j.service_request_id;
  await call('admin', 'POST', '/api/admin/reviews/' + hId + '/approve');
  await call('admin', 'POST', '/api/admin/reports/' + hId + '/hide');
  check('제보 내역: 즉시 숨기면 지도에 가려진 표시로만 나온다', (await pub()).find(x => x.service_request_id === hId)?.hidden === true);
  await call('admin', 'POST', '/api/admin/reports/' + hId + '/unhide');
  check('제보 내역: 다시 보이게 하면 원래대로', (await pub()).find(x => x.service_request_id === hId)?.hidden !== true);
  await call('admin', 'POST', '/api/admin/reports/' + hId + '/close');
  check('제보 내역: 지도에서 내리면 공개 목록에서 빠지고 내역에는 남는다', !(await pub()).some(x => x.service_request_id === hId) && (await call('admin', 'GET', '/api/admin/history')).j.items.some(x => x.id === hId && x.status === 'closed'));
  await call('admin', 'POST', '/api/admin/reports/' + hId + '/purge');
  check('제보 내역: 강제 삭제하면 내역에서도 사라진다', !(await call('admin', 'GET', '/api/admin/history')).j.items.some(x => x.id === hId));
} catch (e) {
  console.log('멈춤:', e.message); fail++;
} finally {
  child.kill();
  console.log(`\n통과 ${pass}, 실패 ${fail}`);
  process.exitCode = fail ? 1 : 0;
}
