// 2026-12-04 사용자가 써 본 뒤 고친 서버 쪽을 시험한다: 닉네임 규칙(사칭·욕설·전화번호 꼴)과 180일, 로그인 수단, 내 제보 사진,
// 제보 취소, 장소 메모(쓰기·한 장소 하나·하루 5개·좋아요·BEST·삭제), 메모 신고, 낱말 판정.
// 서버 함수(worker.fetch)를 바로 부른다. 임시 저장 + 가짜 AI + 메일 없음: 돈·메일·바깥 요청 0.
//   node scripts/try-after-use.mjs
import worker from '../src/worker.js';
import { openStore } from '../src/store.js';
import { nicknameProblem, textProblem } from '../src/words.js';

let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? '통과' : '실패'}  ${name}${ok ? '' : '  → ' + JSON.stringify(got ?? null).slice(0, 400)}`); };
const env = { ALLOW_MEMORY_STORE: 'on', ADMIN_USER_IDS: 'memory-admin', AI_FAKE: 'on', NOTIFY_LOG_FILE: '', ASSETS: { fetch: async () => new Response('화면') } };
const call = async (who, method, p, body, raw) => {
  const r = await worker.fetch(new Request('http://localhost' + p, { method, headers: { ...(who ? { authorization: `Bearer memory:${who}` } : {}), 'x-forwarded-for': 'after-' + who, 'content-type': raw ? 'image/jpeg' : 'application/json' }, body: raw || (body ? JSON.stringify(body) : undefined) }), env, { waitUntil() {} });
  let j = null; try { j = await r.json(); } catch { /* 본문 없음 */ }
  return { status: r.status, j, location: r.headers.get('location') };
};
const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(400, 1), Buffer.from([0xFF, 0xD9])]);
const store = openStore(env);

// ---------- 1. 낱말 판정 ----------
for (const [nick, bad] of [['동네주민', false], ['쓰레기줍기', false], ['Walker7', false], ['시발점', false], ['새끼손가락', false],
  ['운영자', true], ['관리자님', true], ['Adm1n', true], ['어디쓰지기', true], ['경산시청', true], ['12345', true], ['abc0101234567', true], ['씨발', true], ['병1신', true], ['시발점청소', false], ['ㅋㅋ', true], ['나 쁜', true]]) {
  check(`닉네임 "${nick}"은 ${bad ? '막는다' : '받는다'}`, Boolean(nicknameProblem(nick)) === bad, nicknameProblem(nick));
}
check('메모: 전화번호는 막는다', Boolean(textProblem('연락 010-1234-5678')));
check('메모: 링크는 막는다', Boolean(textProblem('https://example.com 보세요')));
check('메모: 평범한 글은 받는다', !textProblem('저녁 7시 이후에 내놓으면 아침에 가져가요'));

// ---------- 2. 닉네임 정하기와 바꾸기 ----------
let r = await call('aa', 'PUT', '/api/me', { nickname: '관리자', age14: true, terms: true });
check('서버: 사칭 닉네임은 400', r.status === 400 && /운영자나 기관/.test(r.j.error), r);
r = await call('aa', 'PUT', '/api/me', { nickname: '동네청소', age14: true, terms: true });
check('처음 정한 닉네임은 받는다 (201)', r.status === 201, r);
r = await call('aa', 'PUT', '/api/me', { nickname: '동네청소2' });
check('한 번은 바꿀 수 있다 (200)', r.status === 200 && r.j.profile.nickname === '동네청소2' && Boolean(r.j.profile.nickname_changed_at), r);
r = await call('aa', 'PUT', '/api/me', { nickname: '동네청소3' });
check('바꾼 뒤 180일 안에는 다시 못 바꾼다 (409, 다시 바꿀 날을 알려 줌)', r.status === 409 && /180일/.test(r.j.error) && /년 \d+월 \d+일/.test(r.j.error), r);
await store.saveProfile({ ...(await store.profile('memory-aa')), nickname_changed_at: new Date(Date.now() - 181 * 864e5).toISOString() });
r = await call('aa', 'PUT', '/api/me', { nickname: '동네청소3' });
check('180일이 지나면 다시 바꿀 수 있다', r.status === 200, r);
r = await call('aa', 'GET', '/api/me');
check('내 정보에 로그인 수단과 계정 번호가 있다', r.j.provider === 'kakao' && r.j.user_id === 'memory-aa', r.j);

// ---------- 3. 제보, 내 사진, 취소 ----------
for (const w of ['bb', 'cc', 'dd']) await call(w, 'PUT', '/api/me', { nickname: '이웃' + w, age14: true, terms: true });
const mk = async (who, memo) => { const id = (await call(who, 'POST', '/api/reports', { service_code: 'dumping', lat: 35.9201, long: 128.8201, description: memo })).j.service_request_id; await call(who, 'PUT', `/api/reports/${id}/photo?source=camera&place=near`, null, jpeg); return id; };
const R1 = await mk('aa', '[시험] 사진 깨짐 확인');
r = await call(null, 'GET', `/api/reports/${R1}/photo`);
check('승인 전 제보의 공개 사진 주소는 404(캡처의 깨진 그림의 원인)', r.status === 404, r);
r = await call('aa', 'GET', `/api/me/reports/${R1}/photo`);
check('본인은 승인 전에도 자기 사진을 받는다 (200)', r.status === 200, r.status);
r = await call('bb', 'GET', `/api/me/reports/${R1}/photo`);
check('남은 그 사진을 받지 못한다 (404)', r.status === 404, r);
r = await call('aa', 'DELETE', `/api/me/reports/${R1}`);
const c1 = await store.get(R1);
check('제보 취소: 줄은 남고 상태는 닫힘·"취소", 메모와 사진은 지워진다', r.status === 200 && c1 && c1.status === 'closed' && /취소/.test(c1.status_notes) && !c1.description && !c1.media_path, c1);
r = await call('admin', 'GET', '/api/admin/reviews');
check('취소한 제보는 운영자 확인 대기에 없다', !(r.j.items || []).some(x => x.id === R1), (r.j.items || []).map(x => x.id));
r = await call('aa', 'GET', '/api/me/reports');
check('마이페이지에는 취소한 제보가 남아 있다', r.j.some(x => x.service_request_id === R1 && x.status === 'closed'), r.j.map(x => [x.service_request_id.slice(0, 4), x.status]));

// ---------- 4. 장소 메모 ----------
const R2 = await mk('bb', '[시험] 메모 달 곳');
await call('admin', 'POST', '/api/admin/reviews/run'); await call('admin', 'POST', `/api/admin/reviews/${R2}/approve`);
const T = 'r:' + R2;
r = await call(null, 'GET', `/api/memos?target=${T}`);
check('메모가 없을 때 수 0, BEST 없음', r.status === 200 && r.j.count === 0 && r.j.best === null, r.j);
r = await call(null, 'POST', '/api/memos', { target: T, body: '로그인 없이' });
check('로그인하지 않으면 메모를 남기지 못한다 (401)', r.status === 401, r);
r = await call('cc', 'POST', '/api/memos', { target: T, body: '연락 주세요 010-1111-2222' });
check('전화번호가 든 메모는 받지 않는다 (400)', r.status === 400, r);
r = await call('cc', 'POST', '/api/memos', { target: T, body: '가'.repeat(81) });
check('80자를 넘는 메모는 받지 않는다 (400)', r.status === 400, r);
r = await call('cc', 'POST', '/api/memos', { target: T, body: '여기 매주 화요일에 치워 주세요' });
const M1 = r.j && r.j.id;
check('메모를 남긴다 (201, 닉네임 끄면 익명)', r.status === 201 && r.j.nickname === null, r);
r = await call('cc', 'POST', '/api/memos', { target: T, body: '한 번 더' });
check('한 장소에는 한 사람이 하나만 (409)', r.status === 409, r);
r = await call('dd', 'POST', '/api/memos', { target: T, body: '저녁에는 더 쌓여요', show_name: true });
const M2 = r.j && r.j.id;
check('닉네임을 켜면 닉네임이 보인다', r.status === 201 && r.j.nickname === '이웃dd', r);
r = await call('cc', 'POST', `/api/memos/${M1}/like`, { on: true });
check('내 메모에는 좋아요를 못 누른다 (409)', r.status === 409, r);
r = await call('dd', 'POST', `/api/memos/${M1}/like`, { on: true });
check('좋아요 1', r.status === 200 && r.j.likes === 1, r);
r = await call('dd', 'POST', `/api/memos/${M1}/like`, { on: true });
check('같은 사람이 두 번 눌러도 1', r.j.likes === 1, r);
r = await call(null, 'GET', `/api/memos?target=${T}`);
check('좋아요 1개로는 BEST가 아니다(2개부터)', r.j.count === 2 && r.j.best === null, r.j);
r = await call('aa', 'POST', `/api/memos/${M1}/like`, { on: true });
r = await call('dd', 'GET', `/api/memos?target=${T}`);
check('좋아요 2개면 BEST, 목록은 좋아요 많은 순, 내가 누른 것 표시', r.j.best && r.j.best.id === M1 && r.j.best.likes === 2 && r.j.items[0].id === M1 && r.j.items[0].liked === true, r.j);
r = await call('dd', 'POST', `/api/memos/${M1}/like`, { on: false });
check('좋아요를 끄면 줄어든다', r.j.likes === 1 && r.j.liked === false, r);
r = await call('bb', 'DELETE', `/api/memos/${M2}`);
check('남의 메모는 지우지 못한다 (404)', r.status === 404, r);
r = await call('dd', 'DELETE', `/api/memos/${M2}`);
check('내 메모는 지운다', r.status === 200 && (await call(null, 'GET', `/api/memos?target=${T}`)).j.count === 1, r);
r = await call(null, 'GET', '/api/memos?target=o:hayang-01');
check('공식 배출 장소 메모 자리도 읽힌다', r.status === 200 && r.j.count === 0, r);
r = await call(null, 'GET', '/api/memos?target=x:bad');
check('모르는 자리 꼴은 400', r.status === 400, r);
let n = 0; for (const t of ['o:a1', 'o:a2', 'o:a3', 'o:a4', 'o:a5', 'o:a6']) { const x = await call('bb', 'POST', '/api/memos', { target: t, body: '하루 한도 시험 ' + t }); if (x.status === 201) n++; else r = x; }
check('한 사람이 하루 5개까지', n === 5 && r.status === 429, { n, r });

// ---------- 5. 메모 신고 ----------
r = await call('cc', 'POST', `/api/memos/${M1}/report`, { reason: 'abuse' });
check('내 메모는 신고하지 못한다 (409)', r.status === 409, r);
r = await call('bb', 'POST', `/api/memos/${M1}/report`, { reason: 'private', detail: '시험' });
check('개인정보 메모 신고는 받는 즉시 가린다(욕설·상관없음은 두 사람, try-security)', r.status === 201 && r.j.hidden && (await call(null, 'GET', `/api/memos?target=${T}`)).j.count === 0, r);
r = await call('admin', 'GET', '/api/admin/queue');
check('운영자 대기열에 메모 신고가 문의로 올라간다', JSON.stringify(r.j).includes('장소 메모 신고'), Object.keys(r.j || {}));
r = await call('bb', 'POST', `/api/admin/memos/${M1}`, { action: 'restore' });
check('운영자가 아니면 메모를 되돌리지 못한다 (403)', r.status === 403, r);
r = await call('admin', 'POST', `/api/admin/memos/${M1}`, { action: 'restore' });
check('운영자가 "다시 보이게"를 누르면 메모가 돌아온다', r.status === 200 && (await call(null, 'GET', `/api/memos?target=${T}`)).j.count === 1, r);
r = await call('admin', 'POST', `/api/admin/memos/${M1}`, { action: 'remove' });
check('운영자가 "지우기"를 누르면 메모가 지워진다', r.status === 200 && (await call(null, 'GET', `/api/memos?target=${T}`)).j.count === 0, r);

console.log(`\n통과 ${pass}, 실패 ${fail}  (진짜 AI·메일·바깥 요청 0)`);
process.exit(fail ? 1 : 0);
