// 제보 검사의 "다음 한 걸음".
// 지금 흐름(advance, 2026-12-03 밤에 다시 세움): 프로그램 검사 → 개인정보 검사 담당 둘과 현장 담당을 함께 부름 → 두 개인정보 검사 담당의 답이 어긋날 때만 총괄이 판정
//   → 공개되면 안 되는 것이 있거나 현장 담당이 쓰레기 없음·종류 불일치를 찾으면 "사람 확인 필요", 아니면 "AI 통과". 되돌려 다시 시키는 고리는 없다.
// 예전 흐름(advanceOld): 담당 하나 → 총괄이 전부 다시 검사 → 불합격이면 다시(세 번까지). 비교 시험(scripts/score-ai.mjs)만 쓴다.
// AI가 60초 넘게 답하지 않거나 답을 읽지 못하면 "사람 확인 필요"로 넘기고 끝낸다.
// 걸음마다 작업 기록(work_log)에 한 줄을 쌓는다. 앞 줄은 지우지 않는다(설계 구조 5절).
// 이 PC에서는 운영자 화면의 "AI 검사 돌리기"가, 인터넷에 올린 뒤에는 Cloudflare Workflows가 이 함수를 부른다.
// 근거: 문서/설계_구조.html 4~9절, 2026-12-03 사용자 결정(세 번 불합격은 사람에게, 반려는 사람이).
import { inspect, review as supervise, checkPrivacy, readScene, judgePrivacy, PRIVACY_ITEMS, locate, cleanBoxes, compareSites, judgeCleanup } from './agents.js';
import { notify } from './notify.js';

export const MAX_ATTEMPTS = 3;
export const REPORT_DEADLINE_MS = 3 * 60 * 1000;
export const AI_DAILY_LIMIT_DEFAULT = 50;
// 반려 사유. 고치는 방법을 함께 보인다(국내 사례: 위협적이거나 기계적인 반려 문구를 피한다)
export const REJECT_REASONS = {
  // for: 그 사유를 고를 수 있는 종류(없으면 모든 종류). 운영자 화면은 이 목록에 맞는 사유만 보인다(2026-12-03 저녁: 치워졌다는 제보에 "쓰레기가 보이지 않아요"가 뜨던 것을 고침)
  no_trash: { name: '쓰레기가 보이지 않아요', fix: '쓰레기가 보이게 다시 찍어 보내 주세요.', for: ['dumping', 'unofficial_spot'] },
  not_cleaned: { name: '아직 치워지지 않았어요', fix: '사진에 쓰레기가 남아 있어 지도에 그대로 둡니다. 다 치워진 뒤 다시 알려 주세요.', for: ['cleanup'] },
  not_same: { name: '같은 자리인지 알 수 없어요', fix: '처음 제보와 같은 자리가 보이게, 주변의 담이나 기둥이 함께 나오도록 찍어 다시 알려 주세요.', for: ['cleanup'] },
  face_plate: { name: '얼굴이나 번호판이 보여요', fix: '사진에서 얼굴과 번호판을 가린 뒤 다시 보내 주세요.' },
  memo_personal: { name: '메모에 개인정보가 있어요', fix: '이름, 전화번호, 집 주소를 빼고 다시 보내 주세요.' },
  out_or_dup: { name: '지역 밖이거나 이미 있는 제보예요', fix: '경산시 하양읍 안의 새 장소만 보내 주세요.', for: ['dumping', 'unofficial_spot', 'litter_bin'] },
  no_bin: { name: '공공 쓰레기통이 보이지 않아요', fix: '길에 놓인 공공 쓰레기통이 보이게 다시 찍어 보내 주세요. 집이나 가게의 통은 올리지 않습니다.', for: ['litter_bin'] },
};

const todayStart = () => new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('시간 초과')), ms))]);

// 가짜 AI 답(돈 없이 흐름을 시험할 때, env.AI_FAKE === 'on'). 메모에 적힌 낱말로 결과를 고른다:
//   [가짜:불합격] 총괄이 매번 불합격 / [가짜:한번불합격] 첫 번째만 불합격 / [가짜:시간초과] 담당이 답하지 않음
function fakeInspect(report, attempt) {
  if (/\[가짜:시간초과\]/.test(report.description || '')) return new Promise(() => {});
  // 쓰레기통 제보의 가짜 답. 메모에 [가짜:통없음]이 있으면 쓰레기통이 안 보인다고 답한다
  if (report.service_code === 'litter_bin') return Promise.resolve({ ok: true, model: 'fake', cost: 0, usage: { input: 0, output: 0 }, value: {
    bin_present: !/\[가짜:통없음\]/.test(report.description || ''), bin_seen: 'general', visible_face: false, readable_plate: false, memo_personal_info: false, reason: `가짜 답 ${attempt}번째: 쓰레기통이 보인다` } });
  return Promise.resolve({ ok: true, model: 'fake', cost: 0, usage: { input: 0, output: 0 }, value: {
    trash_present: true, trash_kinds: ['bagged'], amount: 'medium', matches_report_kind: true, visible_face: false, readable_plate: false,
    memo_personal_info: false, reason: `가짜 답 ${attempt}번째: 봉투가 보인다` } });
}
function fakeSupervise(report, attempt) {
  const memo = report.description || '';
  const pass = !/\[가짜:불합격\]/.test(memo) && !(/\[가짜:한번불합격\]/.test(memo) && attempt === 1);
  return Promise.resolve({ ok: true, model: 'fake', cost: 0, usage: { input: 0, output: 0 }, value: {
    pass, failed_criteria: pass ? [] : ['privacy'], reason: pass ? '가짜 검사: 합격' : '가짜 검사: 얼굴 판단이 사진과 맞지 않는다', retry_note: pass ? '' : '사진 왼쪽 아래를 다시 보라' } });
}

// 오늘 AI를 몇 번 불렀나 (작업 기록에서 담당·총괄 줄을 센다)
export async function aiCallsToday(store) { return store.countWork({ since: todayStart(), ai: true }); }

// 예전 흐름. 제보 하나를 끝까지 검사한다. 돌려주는 것: { state: 'ai_passed' | 'needs_human' | 'skipped' | 'limit', note }
export async function advanceOld(env, store, report, { loadPhotoBase64 } = {}) {
  if (!['pending'].includes(report.review)) return { state: 'skipped', note: '검사 대기가 아니다' };
  const limit = Number(env.AI_DAILY_LIMIT || AI_DAILY_LIMIT_DEFAULT);
  const fake = env.AI_FAKE === 'on';
  const id = report.service_request_id;
  const log = (row) => store.addWork({ report_id: id, ...row });
  const started = Date.now();
  const toHuman = async (why) => {
    await store.update(id, { review: 'needs_human', updated_datetime: new Date().toISOString() });
    await log({ step: 'handoff', actor: 'program', result: { why } });
    await notify(env, { kind: 'needs_human', ref: id, title: '사람 확인 필요 제보 1건', lines: [`제보 종류: ${{ unofficial_spot: '비공식 배출 장소', litter_bin: '쓰레기통 장소' }[report.service_code] || '무단투기 장소'}`, `까닭: ${why}`] });
    return { state: 'needs_human', note: why };
  };
  // 프로그램 검사: 돈이 들지 않는다
  await log({ step: 'program_check', actor: 'program', result: { has_photo: Boolean(report.media_path) } });
  const image = report.media_path && loadPhotoBase64 ? await loadPhotoBase64(report.media_path) : null;
  // 사진이 없으면 AI를 부르지 않는다. 담당은 쓰레기·얼굴·번호판을 볼 수 없어 '없음'으로 채우고, 총괄은 그것을 매번 불합격시킨다.
  // (2026-12-03 진짜 AI 시험: 사진 없는 제보 3건이 세 번씩 불합격해 18번, 0.21달러를 쓰고 모두 사람에게 넘어갔다)
  if (!image) return toHuman(report.media_path ? '사진을 불러오지 못해 AI가 보지 않았습니다' : '사진이 없는 제보라 AI가 볼 것이 없습니다. 메모만 보고 판단해 주세요');
  let feedback = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (!fake && await aiCallsToday(store) + 2 > limit) return { state: 'limit', note: `오늘 AI 호출이 ${limit}번에 닿아 멈췄습니다` };
    if (Date.now() - started > REPORT_DEADLINE_MS) return toHuman('검사가 3분을 넘었습니다');
    const left = Math.min(Number(env.AI_TIMEOUT_MS || 60000), REPORT_DEADLINE_MS - (Date.now() - started));
    let a;
    try { a = await withTimeout(fake ? fakeInspect(report, attempt) : inspect(env, report, image, feedback), left); }
    catch (e) { await log({ step: 'inspect', actor: 'inspector', attempt, result: { error: String(e.message || e) } }); return toHuman(/시간 초과|timed? ?out/i.test(String(e.message)) ? `담당 AI가 ${Math.round(Number(env.AI_TIMEOUT_MS || 60000) / 1000)}초 넘게 답하지 않았습니다(시간 초과)` : '담당 AI를 부르지 못했습니다'); }
    const inspectRow = await log({ step: 'inspect', actor: 'inspector', attempt, model: a.model, cost: a.cost, result: a.ok ? a.value : { why: a.why } });
    if (!a.ok) return toHuman(`담당 AI의 답을 읽지 못했습니다(${a.why})`);
    let s;
    try { s = await withTimeout(fake ? fakeSupervise(report, attempt) : supervise(env, report, image, a.value), Math.max(1000, REPORT_DEADLINE_MS - (Date.now() - started))); }
    catch (e) { await log({ step: 'supervise', actor: 'supervisor', attempt, result: { error: String(e.message || e) } }); return toHuman('총괄 AI가 답하지 않았습니다(시간 초과)'); }
    await log({ step: 'supervise', actor: 'supervisor', attempt, model: s.model, cost: s.cost, result: s.ok ? s.value : { why: s.why } });
    if (!s.ok) return toHuman(`총괄 AI의 답을 읽지 못했습니다(${s.why})`);
    if (s.value.pass) {
      // 총괄의 합격은 "담당이 사진을 맞게 읽었다"는 뜻이다. 담당이 반려 사유를 찾았으면 'AI 통과'가 아니라 사람에게 넘긴다.
      // (2026-12-03 진짜 AI 시험: 메모의 전화번호를 담당이 찾고 총괄이 맞다고 했는데 'AI 통과'로 표시됐다)
      const found = problemsOf(a.value, report);
      if (found.length) return toHuman(`AI가 반려 사유가 될 만한 것을 찾았습니다: ${found.join(', ')}`);
      await store.update(id, { review: 'ai_passed', updated_datetime: new Date().toISOString() });
      await log({ step: 'ai_passed', actor: 'program', result: { attempt } });
      return { state: 'ai_passed', note: s.value.reason };
    }
    await store.voidWork(inspectRow.id);   // 불합격: 담당의 답을 무효로 표시한다(지우지 않는다)
    feedback = `${s.value.reason} ${s.value.retry_note || ''}`.trim();
  }
  return toHuman(`총괄 AI가 세 번 불합격을 주었습니다: ${feedback}`);
}

// ---------- 지금 흐름 (2026-12-03 밤) ----------
// 메모에서 전화번호 꼴을 프로그램이 찾는다(AI가 놓쳐도 잡히게). 휴대폰 010-1234-5678, 01012345678, 지역번호 053-123-4567 꼴.
const PHONE = /01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}|0\d{1,2}[-.\s]\d{3,4}[-.\s]\d{4}/;
// 2026-12-04 더함: 아파트 동·호수(101동 202호)와 차량 번호(12가 3456, 123가4567, 서울12가3456). 길 이름과 번지(하양로 12)는 넣지 않는다:
// 무단투기 자리를 알리는 흔한 말이고 사는 사람을 가리키지 않는다. 찾으면 사람 확인으로 넘길 뿐이라 조금 넓게 잡는다.
export const MEMO_PATTERNS = [
  { name: '전화번호', re: PHONE },
  { name: '동·호수', re: /\d{1,4}\s?동\s?\d{1,4}\s?호/ },
  { name: '차량 번호', re: /\d{2,3}\s?[가-힣]\s?\d{4}(?!\d)/ },
];
export const memoFindings = memo => MEMO_PATTERNS.filter(p => p.re.test(memo || '')).map(p => p.name);
const PRIVACY_KEYS = Object.keys(PRIVACY_ITEMS);
const fakeOk = value => Promise.resolve({ ok: true, model: 'fake', cost: 0, usage: { input: 0, output: 0 }, value });
// 가짜 AI(env.AI_FAKE === 'on'). 메모의 낱말로 결과를 고른다:
//   [가짜:불합격] 두 개인정보 검사 담당이 모두 얼굴을 찾음 → 사람 확인 / [가짜:한번불합격]·[가짜:갈림] 둘이 어긋나고 총괄이 "없다" → AI 통과
//   [가짜:갈림있음] 둘이 어긋나고 총괄이 "있다" → 사람 확인 / [가짜:시간초과] 현장 담당이 답하지 않음 / [가짜:통없음] 쓰레기통이 안 보임
function fakePrivacy(report, which) {
  const memo = report.description || '';
  const face = /\[가짜:불합격\]/.test(memo) || (which === 'b' && /\[가짜:(한번불합격|갈림|갈림있음)\]/.test(memo));
  return fakeOk({ seen: face ? '오른쪽에 사람 1명' : '없음', visible_face: face, readable_plate: false, other_identifier: false, memo_personal_info: false, reason: `가짜 개인정보 검사 담당 ${which.toUpperCase()}: ${face ? '얼굴이 보인다' : '개인정보가 보이지 않는다'}` });
}
function fakeScene(report) {
  const memo = report.description || '';
  if (/\[가짜:시간초과\]/.test(memo)) return new Promise(() => {});
  if (report.service_code === 'litter_bin') return fakeOk({ bin_present: !/\[가짜:통없음\]/.test(memo), bin_seen: 'general', reason: '가짜 현장 담당: 쓰레기통이 보인다' });
  // [가짜:음식물] 음식물과 봉투가 많이, [가짜:적음] 봉투 한두 개(오늘 할 일의 점수 시험용)
  if (/\[가짜:음식물\]/.test(memo)) return fakeOk({ trash_present: true, trash_kinds: ['food', 'bagged'], amount: 'large', matches_report_kind: true, reason: '가짜 현장 담당: 음식물 봉투가 많다' });
  if (/\[가짜:적음\]/.test(memo)) return fakeOk({ trash_present: true, trash_kinds: ['bagged'], amount: 'small', matches_report_kind: true, reason: '가짜 현장 담당: 봉투 한두 개' });
  return fakeOk({ trash_present: true, trash_kinds: ['bagged'], amount: 'medium', matches_report_kind: true, reason: '가짜 현장 담당: 봉투가 보인다' });
}
// 가짜 가릴 곳 표시: 사진 오른쪽 위에 얼굴 네모 하나와, 버려져야 하는 넓이 없는 네모 하나
function fakeLocate() { return fakeOk({ boxes: [{ kind: 'face', label: '가짜: 오른쪽에 선 사람', x1: 620, y1: 180, x2: 720, y2: 330 }, { kind: 'face', label: '가짜: 넓이 없음', x1: 0, y1: 0, x2: 0, y2: 0 }] }); }
function fakeJudge(report) {
  const face = /\[가짜:갈림있음\]/.test(report.description || '');
  return fakeOk({ seen: '오른쪽에 사람 1명, 뒷모습', visible_face: face, readable_plate: false, other_identifier: false, memo_personal_info: false, reason: `가짜 총괄: ${face ? '옆얼굴이 또렷하다' : '뒷모습이라 알아볼 수 없다'}` });
}

// 제보 하나를 끝까지 검사한다. 돌려주는 것: { state: 'ai_passed' | 'needs_human' | 'skipped' | 'limit', note }
export async function advance(env, store, report, { loadPhotoBase64 } = {}) {
  if (!['pending'].includes(report.review)) return { state: 'skipped', note: '검사 대기가 아니다' };
  if (report.status === 'closed') return { state: 'skipped', note: '제보한 분이 취소했다' };
  if (report.service_code === 'cleanup') return advanceCleanup(env, store, report, { loadPhotoBase64 });
  const limit = Number(env.AI_DAILY_LIMIT || AI_DAILY_LIMIT_DEFAULT);
  const fake = env.AI_FAKE === 'on';
  const id = report.service_request_id;
  const log = (row) => store.addWork({ report_id: id, ...row });
  const started = Date.now();
  const timeoutMs = Number(env.AI_TIMEOUT_MS || 60000);
  const toHuman = async (why, extra = {}) => {
    await setReview(store, id, { review: 'needs_human', ...extra });
    await log({ step: 'handoff', actor: 'program', result: { why } });
    await notify(env, { kind: 'needs_human', ref: id, title: '사람 확인 필요 제보 1건', lines: [`제보 종류: ${{ unofficial_spot: '비공식 배출 장소', litter_bin: '쓰레기통 장소' }[report.service_code] || '무단투기 장소'}`, `까닭: ${why}`] });
    return { state: 'needs_human', note: why };
  };
  // 1. 프로그램 검사: 돈이 들지 않는다
  const memoFound = memoFindings(report.description);
  const memoPhone = memoFound.length > 0;   // 칸 이름은 예전 기록과 맞추려고 그대로 둔다(전화번호뿐 아니라 동·호수, 차량 번호도 참)
  await log({ step: 'program_check', actor: 'program', result: { has_photo: Boolean(report.media_path), memo_phone: memoPhone, memo_found: memoFound } });
  const image = report.media_path && loadPhotoBase64 ? await loadPhotoBase64(report.media_path) : null;
  if (!image) return toHuman(report.media_path ? '사진을 불러오지 못해 AI가 보지 않았습니다' : '사진이 없는 제보라 AI가 볼 것이 없습니다. 메모만 보고 판단해 주세요');
  // 둘째 개인정보 검사 담당과 총괄은 PRIVACY_SECOND=on일 때만 부른다(2026-12-04 사용자 결정으로 기본은 끔. 근거는 ../문서/AI_에이전트.html "다시 검토" 절:
  //   정답 사진 42번에서 둘째 담당(Opus)과 총괄(Opus)은 놓침을 막은 것이 없고 괜한 넘김 2건을 더했고 값의 약 60%였다. 같은 회사 모델은 함께 틀린다는 연구도 있다).
  const second = env.PRIVACY_SECOND === 'on';
  if (!fake && await aiCallsToday(store) + (second ? 4 : 3) > limit) return { state: 'limit', note: `오늘 AI 호출이 ${limit}번에 닿아 멈췄습니다` };

  // 2. 개인정보 검사 담당(둘째를 켰으면 둘)과 현장 담당을 함께 부른다. 셋은 서로의 답을 모른다.
  const one = async (name, step, actor, start) => {
    try {
      const r = await withTimeout(start(), timeoutMs);
      await log({ step, actor, model: r.model, cost: r.cost, result: r.ok ? r.value : { why: r.why } });
      return r.ok ? { value: r.value } : { fail: `${name}의 답을 읽지 못했습니다(${r.why})` };
    } catch (e) {
      await log({ step, actor, result: { error: String(e.message || e) } });
      return { fail: /시간 초과|timed? ?out/i.test(String(e.message)) ? `${name}가 ${Math.round(timeoutMs / 1000)}초 넘게 답하지 않았습니다(시간 초과)` : `${name}를 부르지 못했습니다` };
    }
  };
  const [a, b, scene] = await Promise.all([
    one('개인정보 검사 담당 AI', 'privacy', 'privacy_a', () => fake ? fakePrivacy(report, 'a') : checkPrivacy(env, report, image, 'a')),
    second ? one('개인정보 검사 담당 AI(둘째)', 'privacy', 'privacy_b', () => fake ? fakePrivacy(report, 'b') : checkPrivacy(env, report, image, 'b')) : null,
    one('현장 담당 AI', 'scene', 'scene', () => fake ? fakeScene(report) : readScene(env, report, image)),
  ]);
  const failed = [scene, a, b].find(x => x?.fail);
  if (failed) return toHuman(failed.fail, scene.value ? { ai_scene: scene.value } : {});

  // 3. 두 개인정보 검사 담당의 답을 프로그램이 견준다. 메모가 없으면 메모 항목은 보지 않는다.
  const keys = PRIVACY_KEYS.filter(k => k !== 'memo_personal_info' || report.description);
  const disputed = second ? keys.filter(k => Boolean(a.value[k]) !== Boolean(b.value[k])) : [];
  let judge = null;
  if (disputed.length) {
    // 4. 어긋난 제보만 총괄이 본다. 총괄은 두 담당의 답을 받지 않는다.
    if (Date.now() - started > REPORT_DEADLINE_MS) return toHuman('검사가 3분을 넘었습니다', { ai_scene: scene.value });
    const j = await one('총괄 AI', 'judge', 'supervisor', () => fake ? fakeJudge(report) : judgePrivacy(env, report, image, disputed));
    if (j.fail) return toHuman(`두 개인정보 검사 담당의 판단이 갈렸는데(${disputed.map(k => PRIVACY_ITEMS[k]).join(', ')}) ${j.fail}`, { ai_scene: scene.value });
    judge = j.value;
  }
  // 5. 마지막 판정. 둘이 같으면 그 답, 갈렸으면 총괄의 답. 총괄이 갈리지 않은 항목에서 새로 찾은 것도 "있다"로 친다(놓치는 쪽이 더 무겁다).
  const final = Object.fromEntries(PRIVACY_KEYS.map(k => [k, keys.includes(k) && (disputed.includes(k) ? Boolean(judge[k]) : Boolean(a.value[k]) || Boolean(judge?.[k]))]));
  if (memoPhone) final.memo_personal_info = true;
  // 총괄이 "없다"고 한 항목 가운데 한 담당이 "있다"고 본 것. 운영자 화면에 표시한다.
  const overruled = disputed.filter(k => !final[k]);
  const merged = { ...scene.value, ...final, reason: scene.value.reason };
  const found = problemsOf(merged, report);
  await log({ step: 'decide', actor: 'program', result: { disputed, overruled, by: disputed.length ? 'judge' : 'agree', memo_phone: memoPhone, memo_found: memoFound, merged, found } });
  // 6. 사진 속에 공개되면 안 되는 것이 있으면 가릴 곳 표시 담당을 한 번 부른다. 운영자 화면이 그 네모를 사진 위에 그린다.
  //    가릴 곳 표시가 실패해도 판정은 그대로다(사람 확인). 네모가 없으면 운영자가 손으로 그린다.
  if (final.visible_face || final.readable_plate || final.other_identifier) {
    const hint = [a.value.seen, b?.value.seen, judge?.seen].filter(Boolean).join(' / ').slice(0, 500);
    const l = await one('가릴 곳 표시 AI', 'locate', 'locator', () => fake ? fakeLocate(report) : locate(env, image, hint));
    if (l.value) await log({ step: 'boxes', actor: 'program', result: cleanBoxes(l.value.boxes) });
  }
  // 7. 50m 안에 먼저 들어온 같은 종류의 제보가 있으면 같은 곳 확인 담당이 두 사진을 함께 본다. 답은 묶자는 제안이고, 묶는 것은 운영자가 승인할 때 한다.
  //    같은 곳 확인이 실패해도 판정은 그대로다. 운영자 화면은 AI의 답과 상관없이 후보를 보인다.
  await matchNearby(env, store, report, { fake, log, timeoutMs, limit });
  if (found.length) return toHuman(`AI가 반려 사유가 될 만한 것을 찾았습니다: ${found.join(', ')}`, { ai_scene: scene.value });
  await setReview(store, id, { review: 'ai_passed', ai_scene: scene.value });
  await log({ step: 'ai_passed', actor: 'program', result: { judge: Boolean(judge) } });
  return { state: 'ai_passed', note: overruled.length ? `개인정보 검사 담당 하나가 ${overruled.map(k => PRIVACY_ITEMS[k]).join(', ')}이(가) 있다고 했지만 총괄이 없다고 판정했습니다` : second ? '개인정보 검사 담당 둘이 모두 개인정보가 없다고 했습니다' : '개인정보 검사 담당이 개인정보가 없다고 했습니다' };
}

// ---------- 같은 곳 제보 (2026-12-03 늦은 밤, 3번 조각) ----------
// 후보는 프로그램이 찾는다: 같은 종류(무단투기, 비공식 배출 장소), 50m 안, 최근 12주, 열려 있고 반려되지 않았고 가려지지 않은, 이 제보보다 먼저 들어온 제보.
//   이미 다른 제보에 묶인 것은 그 대표 제보로 바꿔 센다. 가까운 것부터.
// 근거: Signalen(암스테르담)의 "같은 분류, 50m, 최근 12주" 설정, FixMyStreet의 duplicate_of. 조사한 서비스는 모두 사람이 묶는다(참고자료/제보묶기_원문/정리.md).
export const SAME_RADIUS_M = 50, SAME_WEEKS = 12, SAME_MAX = 2;
export const GROUP_KINDS = ['dumping', 'unofficial_spot'];
// 견줄 사진은 보관함의 가린 사진 그대로다(2026-12-03 저녁). 같은 곳 확인용 작은 사진(640픽셀)을 따로 두던 것은 없앴다: 사본이 둘이면 가리기 전 모습이 남을 길이 생긴다.
//   호출이 아주 많아져 값을 줄여야 하면 이 함수 한 곳에서 줄인다(근거: 참고자료/가림방식과_작은사진_조사/정리.md).
const photoForMatch = (store, row) => row && row.media_path ? store.photoBase64(row.media_path).catch(() => null) : Promise.resolve(null);
const metersBetween = (a, b) => { const dy = (a.lat - b.lat) * 111320, dx = (a.long - b.long) * 111320 * Math.cos(a.lat * Math.PI / 180); return Math.hypot(dx, dy); };
export async function nearbyCandidates(store, report) {
  if (!GROUP_KINDS.includes(report.service_code)) return [];
  const all = await store.list(500), byId = new Map(all.map(r => [r.service_request_id, r]));
  const since = new Date(report.requested_datetime).getTime() - SAME_WEEKS * 7 * 864e5, mine = new Date(report.requested_datetime).getTime();
  const out = new Map();
  for (const r of all) {
    if (r.service_request_id === report.service_request_id || r.service_code !== report.service_code || r.status !== 'open' || r.review === 'rejected' || r.hidden_at) continue;
    const t = new Date(r.requested_datetime).getTime();
    if (t > mine || t < since) continue;
    const m = metersBetween(report, r);
    if (m > SAME_RADIUS_M) continue;
    const head = r.same_as && byId.get(r.same_as) ? byId.get(r.same_as) : r;
    if (head.service_request_id === report.service_request_id) continue;
    const prev = out.get(head.service_request_id);
    if (prev && prev.meters <= m) continue;
    out.set(head.service_request_id, { id: head.service_request_id, via: r.service_request_id, meters: Math.round(m), requested: head.requested_datetime, review: head.review ?? 'approved', has_photo: Boolean(r.media_path) });
  }
  return [...out.values()].sort((a, b) => a.meters - b.meters);
}
const fakeMatch = report => Promise.resolve({ ok: true, model: 'fake', cost: 0, usage: { input: 0, output: 0 }, value: /\[가짜:같은곳\]/.test(report.description || '')
  ? { same_points: '가짜: 왼쪽의 빨간 벽돌 담과 전봇대가 같다', diff_points: '가짜: 봉투 수가 늘었다', same_place: 'same', pile_changed: true, reason: '가짜 같은 곳 확인: 배경이 같다' }
  : { same_points: '가짜: 없음', diff_points: '가짜: 배경이 다르다', same_place: 'different', pile_changed: false, reason: '가짜 같은 곳 확인: 배경이 다르다' } });
async function matchNearby(env, store, report, { fake, log, timeoutMs, limit }) {
  const id = report.service_request_id;
  let cands;
  try { cands = (await nearbyCandidates(store, report)).slice(0, SAME_MAX); } catch { return; }
  if (!cands.length) return;
  const mine = fake ? 'fake' : await photoForMatch(store, report);
  for (const c of cands) {
    const base = { candidate: c.id, via: c.via, meters: c.meters };
    const theirs = !c.has_photo ? null : fake ? 'fake' : await photoForMatch(store, await store.get(c.via).catch(() => null));
    if (!mine || !theirs) { await log({ step: 'match', actor: 'program', result: { ...base, skipped: !c.has_photo ? '먼저 들어온 제보에 사진이 없습니다' : '사진을 불러오지 못해 AI가 견주지 않았습니다' } }); continue; }
    if (!fake && await aiCallsToday(store) + 1 > limit) { await log({ step: 'match', actor: 'program', result: { ...base, skipped: '오늘 AI 호출 한도에 닿아 견주지 않았습니다' } }); continue; }
    try {
      const r = await withTimeout(fake ? fakeMatch(report) : compareSites(env, theirs, mine), timeoutMs);
      await log({ step: 'match', actor: 'matcher', model: r.model, cost: r.cost, result: r.ok ? { ...base, ...r.value } : { ...base, why: r.why } });
    } catch (e) { await log({ step: 'match', actor: 'matcher', result: { ...base, error: String(e.message || e) } }); }
  }
}

// ---------- 치워짐 검증 (2026-12-03 늦은 밤) ----------
// 현장 담당(새 사진에 쓰레기가 남았나) → 같은 곳 확인 담당(처음 제보와 같은 자리인가) → 총괄(두 사진을 직접 보고 통과 여부) → 운영자 승인.
// 셋이 모두 "치워졌다, 같은 자리"면 AI 통과, 하나라도 아니거나 모르겠으면 사람 확인 필요. 어느 쪽이든 지도에서 내리는 것은 운영자의 승인이다.
const fakeCleanScene = memo => Promise.resolve({ ok: true, model: 'fake', cost: 0, usage: { input: 0, output: 0 }, value: /\[가짜:안치움\]/.test(memo) ? { trash_present: true, trash_kinds: ['bagged'], amount: 'small', matches_report_kind: true, reason: '가짜 현장 담당: 봉투가 남았다' } : { trash_present: false, trash_kinds: [], amount: 'none', matches_report_kind: true, reason: '가짜 현장 담당: 쓰레기가 보이지 않는다' } });
const fakeCleanMatch = () => Promise.resolve({ ok: true, model: 'fake', cost: 0, usage: { input: 0, output: 0 }, value: { same_points: '가짜: 담장과 전봇대가 같다', diff_points: '가짜: 봉투가 없어졌다', same_place: 'same', pile_changed: true, reason: '가짜 같은 곳 확인: 같은 자리' } });
const fakeCleanJudge = memo => Promise.resolve({ ok: true, model: 'fake', cost: 0, usage: { input: 0, output: 0 }, value: /\[가짜:안치움\]/.test(memo) ? { same_place: 'same', cleaned: 'no', reason: '가짜 총괄: 봉투가 남았다' } : { same_place: 'same', cleaned: 'yes', reason: '가짜 총괄: 같은 자리이고 쓰레기가 없다' } });
async function advanceCleanup(env, store, report, { loadPhotoBase64 }) {
  const fake = env.AI_FAKE === 'on', id = report.service_request_id, memo = report.description || '';
  const timeoutMs = Number(env.AI_TIMEOUT_MS || 60000), limit = Number(env.AI_DAILY_LIMIT || AI_DAILY_LIMIT_DEFAULT);
  const log = row => store.addWork({ report_id: id, ...row });
  const finish = async (state, why) => {
    await store.update(id, { review: state, updated_datetime: new Date().toISOString() });
    await log({ step: state === 'ai_passed' ? 'ai_passed' : 'handoff', actor: 'program', result: { why } });
    if (state === 'needs_human') await notify(env, { kind: 'needs_human', ref: id, title: '치워졌다는 제보 1건 (사람 확인 필요)', lines: [`까닭: ${why}`] });
    return { state, note: why };
  };
  await log({ step: 'program_check', actor: 'program', result: { has_photo: Boolean(report.media_path), target: report.target_id } });
  const target = report.target_id ? await store.get(report.target_id) : null;
  if (!target || target.status !== 'open') return finish('needs_human', '치웠다는 그 제보가 이미 지도에 없습니다');
  if (!report.media_path) return finish('needs_human', '사진이 없는 "치워졌어요" 제보라 AI가 볼 것이 없습니다. 가 보거나 다른 제보를 기다려 주세요');
  const after = fake ? 'fake' : await store.photoBase64(report.media_path).catch(() => null);
  const before = fake ? 'fake' : await photoForMatch(store, target);
  if (!after) return finish('needs_human', '사진을 불러오지 못해 AI가 보지 않았습니다');
  if (!fake && await aiCallsToday(store) + 3 > limit) return { state: 'limit', note: `오늘 AI 호출이 ${limit}번에 닿아 멈췄습니다` };
  const call = async (step, actor, start) => {
    try { const r = await withTimeout(start(), timeoutMs); await log({ step, actor, model: r.model, cost: r.cost, result: r.ok ? r.value : { why: r.why } }); return r.ok ? r.value : null; }
    catch (e) { await log({ step, actor, result: { error: String(e.message || e) } }); return null; }
  };
  const scene = await call('scene', 'scene', () => fake ? fakeCleanScene(memo) : readScene(env, { ...report, service_code: target.service_code }, after));
  const match = before ? await call('match', 'matcher', () => fake ? fakeCleanMatch() : compareSites(env, before, after)) : null;
  const judge = before ? await call('judge_cleanup', 'supervisor', () => fake ? fakeCleanJudge(memo) : judgeCleanup(env, before, after)) : null;
  const ok = scene && scene.trash_present === false && match?.same_place === 'same' && judge?.same_place !== 'different' && judge?.cleaned === 'yes';
  const why = [!scene ? '현장 담당이 답하지 못함' : scene.trash_present ? '현장 담당: 쓰레기가 남아 보임' : '', !before ? '처음 제보의 사진이 없어 견주지 못함' : !match ? '같은 곳 확인 담당이 답하지 못함' : match.same_place !== 'same' ? `같은 곳 확인 담당: ${{ different: '다른 자리', unsure: '같은 자리인지 모르겠음' }[match.same_place]}` : '', judge && judge.cleaned !== 'yes' ? `총괄: ${judge.cleaned === 'no' ? '아직 치워지지 않음' : '치워졌는지 모르겠음'}` : ''].filter(Boolean);
  await log({ step: 'cleanup_decide', actor: 'program', result: { ok, why, target: target.service_request_id } });
  return ok ? finish('ai_passed', '세 AI가 모두 치워졌다고 봤습니다. 승인하면 그 제보가 지도에서 내려갑니다') : finish('needs_human', why.join(', ') || 'AI가 치워졌다고 확인하지 못했습니다');
}

// 운영자가 단추로 부르는 가릴 곳 표시(삭제 요청을 볼 때). 이미 공개됐던 사진에서 얼굴, 번호판, 문패의 네모를 찾아 돌려준다.
// 삭제를 요청한 사람의 글은 AI에 보내지 않는다(사진만 보낸다). 글과 네모를 견주는 것은 운영자가 한다.
// 돌려주는 것: { boxes } 또는 { error }
export async function findBoxes(env, store, report, imageBase64) {
  const fake = env.AI_FAKE === 'on', id = report.service_request_id;
  if (!fake && await aiCallsToday(store) + 1 > Number(env.AI_DAILY_LIMIT || AI_DAILY_LIMIT_DEFAULT)) return { error: '오늘 AI 호출 한도에 닿았습니다. 사진의 빈 곳을 끌어 손으로 그려 주세요' };
  let r;
  try { r = await withTimeout(fake ? fakeLocate(report) : locate(env, imageBase64, ''), Number(env.AI_TIMEOUT_MS || 60000)); }
  catch (e) { await store.addWork({ report_id: id, step: 'locate', actor: 'locator', result: { error: String(e.message || e) } }); return { error: 'AI가 자리를 찾지 못했습니다. 사진의 빈 곳을 끌어 손으로 그려 주세요' }; }
  await store.addWork({ report_id: id, step: 'locate', actor: 'locator', model: r.model, cost: r.cost, result: r.ok ? r.value : { why: r.why } });
  if (!r.ok) return { error: 'AI가 자리를 찾지 못했습니다. 사진의 빈 곳을 끌어 손으로 그려 주세요' };
  const cleaned = cleanBoxes(r.value.boxes);
  await store.addWork({ report_id: id, step: 'boxes', actor: 'program', result: cleaned });
  return { boxes: cleaned.kept };
}

// 검사 상태와 현장 담당의 답(ai_scene)을 제보에 적는다. 진짜 표에 ai_scene 칸이 아직 없으면(supabase/reports.sql 끝의 명령을 실행하기 전) 상태만 적는다.
async function setReview(store, id, fields) {
  const now = { updated_datetime: new Date().toISOString() };
  try { await store.update(id, { ...fields, ...now }); }
  catch (e) { if (!('ai_scene' in fields)) throw e; const { ai_scene, ...rest } = fields; await store.update(id, { ...rest, ...now }); }
}

// 담당의 답에서 반려 사유가 될 만한 것을 고른다. 프로그램이 판정하고 돈이 들지 않는다.
export function problemsOf(v, report) {
  const out = [];
  if (report.service_code === 'litter_bin') {
    if (!v.bin_present) out.push('공공 쓰레기통이 보이지 않음');
    if (v.visible_face) out.push('알아볼 수 있는 얼굴');
    if (v.readable_plate) out.push('읽을 수 있는 번호판');
    if (v.other_identifier) out.push('누구인지 알 만한 것(문패, 우편물 등)');
    if (v.memo_personal_info && report.description) out.push('메모에 개인정보');
    return out;
  }
  if (!v.trash_present) out.push('쓰레기가 보이지 않음');
  if (v.visible_face) out.push('알아볼 수 있는 얼굴');
  if (v.readable_plate) out.push('읽을 수 있는 번호판');
  if (v.other_identifier) out.push('누구인지 알 만한 것(문패, 우편물 등)');
  if (v.memo_personal_info && report.description) out.push('메모에 개인정보');
  if (v.trash_present && !v.matches_report_kind) out.push('제보 종류와 사진이 맞지 않음');
  return out;
}

// 운영자 화면에 보일 AI 결과 요약.
// 지금 흐름의 기록(decide 줄이 있음)이면 두 개인정보 검사 담당, 현장 담당, 총괄의 답과 갈린 항목을 준다. inspector에는 합친 답을 넣어 예전 화면 코드와 맞춘다.
// 예전 흐름의 기록이면 무효가 아닌 마지막 담당 답과 마지막 총괄 답을 준다.
export function summarize(rows) {
  if (rows.some(r => r.step === 'cleanup_decide')) {
    const last = step => rows.filter(r => r.step === step && r.result && !r.result.why && !r.result.error).at(-1)?.result ?? null;
    return { flow: 'cleanup', scene: last('scene'), match: last('match'), judge: last('judge_cleanup'), decide: last('cleanup_decide'), handoff: rows.filter(r => r.step === 'handoff').at(-1)?.result?.why ?? null, inspector: null, fails: 0 };
  }
  const handoff = rows.filter(r => r.step === 'handoff').at(-1)?.result?.why ?? null;
  const last = (step, actor) => rows.filter(r => r.step === step && (!actor || r.actor === actor) && r.result && !r.result.why && !r.result.error).at(-1)?.result ?? null;
  if (rows.some(r => ['privacy', 'scene', 'decide'].includes(r.step))) {
    const decide = last('decide'), scene = last('scene');
    return { flow: 'split', inspector: decide?.merged ?? scene, inspectorVoid: false, supervisor: null, fails: 0, handoff,
      matches: rows.filter(r => r.step === 'match').map(r => r.result),
      boxes: last('boxes')?.kept ?? [], redacted: rows.filter(r => r.step === 'redact').at(-1)?.result ?? null,
      privacyA: last('privacy', 'privacy_a'), privacyB: last('privacy', 'privacy_b'), scene, judge: last('judge'), disputed: decide?.disputed ?? [], overruled: decide?.overruled ?? [], memoPhone: Boolean(decide?.memo_phone), memoFound: decide?.memo_found ?? (decide?.memo_phone ? ['전화번호'] : []) };
  }
  const answers = rows.filter(r => r.step === 'inspect' && r.result && ('trash_present' in r.result || 'bin_present' in r.result));
  const inspectOk = answers.filter(r => !r.void).at(-1) || answers.at(-1);
  const sup = rows.filter(r => r.step === 'supervise').at(-1);
  const fails = rows.filter(r => r.step === 'supervise' && r.result && r.result.pass === false).length;
  return { flow: 'old', inspector: inspectOk?.result ?? null, inspectorVoid: Boolean(inspectOk?.void), supervisor: sup?.result ?? null, fails, handoff };
}
