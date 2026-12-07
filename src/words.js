// 닉네임과 장소 메모에서 막는 말(2026-12-04, 사용자: "일반적으로 타 서비스에서도 불가능하게 하는 이름을 제한해 줘").
// 근거: 넥슨·메이플스토리·카카오 운영정책·디시인사이드가 공통으로 막는 범주(운영자 사칭, 욕설·음란, 개인정보, 광고)와
//   Unicode TR39의 헷갈리는 글자 접기. 조사는 ../../참고자료/사용후_개선_조사/위치_권한_닉네임.md 3절.
// 큰 공개 목록을 그대로 쓰지 않는다: "시발점", "자지러지다" 같은 정상 낱말이 막힌다. 짧은 목록과 허용 목록을 함께 둔다.
// 화면(public/account.js가 아니라 서버)에서만 판정한다. 목록을 늘리면 scripts/try-words.mjs에 예를 더한다.

export const NICKNAME = /^[가-힣A-Za-z0-9]{2,12}$/;   // 표(supabase/reports.sql)의 check와 같다
export const NICK_CHANGE_DAYS = 180;                   // 닉네임을 바꾸면 이 기간 동안 다시 못 바꾼다(사용자 요청)

// 헷갈리는 글자를 접는다: 대문자→소문자, 0→o, 1·i·|→l, 5→s, 띄어쓰기·기호 빼기
const fold = s => String(s || '').toLowerCase().replace(/[0]/g, 'o').replace(/[1i|!]/g, 'l').replace(/5/g, 's').replace(/[\s._\-~*·,]/g, '');

// 운영자·기관 사칭(닉네임에만)
const IMPERSONATE = ['운영자', '관리자', '운영진', '관리인', '어디쓰', 'eodisseu', 'admln', 'admlnlstrator', 'offlclal', '공식', '구청', '시청', '군청', '공무원', '경산시', 'staff', 'manager', '매니저', 'moderator', '모더레이터'];
// 욕설·음란·혐오(닉네임과 메모). 접은 글자 안에 들어 있으면 막는다
const ABUSE = ['시발', '씨발', '씨빨', '씨팔', '시팔', 'ㅅㅂ', 'ㅆㅂ', '병신', '븅신', 'ㅂㅅ', '좆', '존나', 'ㅈㄴ', '개새끼', '새끼', '지랄', 'ㅈㄹ', '미친놈', '미친년', '썅', '니미', '느금', '엠창', '애미', '애비', '꺼져', '닥쳐', '섹스', '보지', '자지', 'fuck', 'shlt', 'bltch', 'sex', 'porn', '야동', '창녀', '걸레', '한남충', '김치녀', '틀딱', '급식충'];
// 위 낱말이 들어 있어도 막지 않는 정상 낱말
const ALLOW = ['시발점', '시발역', '새끼손가락', '새끼발가락', '자지러', '애비뉴', '보지마', '보지않', '보지도', '보지못'];

function hasBad(text, list) {
  let t = fold(text);
  for (const a of ALLOW) t = t.split(fold(a)).join('');
  // 한글 낱말은 한글만 남긴 글에서도 찾는다("병1신", "시.발"처럼 사이에 숫자·기호를 끼운 것)
  const ko = t.replace(/[^가-힣ㄱ-ㅎㅏ-ㅣ]/g, '');
  return list.find(w => { const f = fold(w); return t.includes(f) || (/^[가-힣ㄱ-ㅎ]+$/.test(f) && ko.includes(f)); }) || null;
}

// 닉네임 판정. 문제가 없으면 null, 있으면 사람에게 보여 줄 문장
export function nicknameProblem(nick) {
  if (/^\s*익명/.test(String(nick || ''))) return '"익명"으로 시작하는 닉네임은 쓸 수 없습니다. 다른 닉네임을 정해 주세요';   // 2026-12-04: 메모의 "익명 1, 익명 2"와 헷갈리지 않게
  const n = String(nick || '').trim();
  if (!NICKNAME.test(n)) return '닉네임은 2~12자의 한글, 영문, 숫자로 적어 주세요. 띄어쓰기와 기호는 쓸 수 없습니다';
  if (/^[0-9]+$/.test(n)) return '숫자만으로 된 닉네임은 쓸 수 없습니다';
  if (/[0-9]{6,}/.test(n)) return '전화번호처럼 보이는 숫자(6자리 넘게 이어진 숫자)는 닉네임에 쓸 수 없습니다';
  if (hasBad(n, IMPERSONATE)) return '운영자나 기관으로 오해할 수 있는 닉네임은 쓸 수 없습니다';
  if (hasBad(n, ABUSE)) return '욕설이나 불쾌한 말이 든 닉네임은 쓸 수 없습니다';
  return null;
}

// 메모·짧은 글 판정(욕설과 연락처). 문제가 없으면 null
export function textProblem(text) {
  const s = String(text || '');
  if (hasBad(s, ABUSE)) return '욕설이나 불쾌한 말이 들어 있습니다. 고쳐서 다시 적어 주세요';
  if (/01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/.test(s)) return '전화번호는 적을 수 없습니다';
  if (/https?:\/\/|www\./i.test(s)) return '인터넷 주소(링크)는 적을 수 없습니다';
  return null;
}
