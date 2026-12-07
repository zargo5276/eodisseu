// 총괄과 담당의 지시문, 답의 꼴, 검사 기준표. AI에게 무엇을 시키는지는 이 파일에만 둔다.
// 총괄과 담당은 따로 도는 프로그램이 아니다. 같은 서버가 서로 다른 지시문으로 AI 창구(ai.js)를 부르는 것이다.
import { ask } from './ai.js';

// 총괄은 Opus, 담당은 모두 Sonnet이다 (2026-12-02 사용자 결정). 바꾸면 값이 달라지므로 먼저 묻는다.
export const MODELS = { supervisor: 'claude-opus-5-5', inspector: 'claude-sonnet-5-5' };

const KIND_NAME = { dumping: '무단투기', unofficial_spot: '배출 장소가 아닌데 내놓으면 수거해 가는 곳', litter_bin: '길에 놓인 공공 쓰레기통의 위치' };
const BIN_KIND_NAME = { general: '일반쓰레기', recycle: '재활용', both: '일반쓰레기와 재활용 둘 다' };
export const BIN_SEEN = { general: '일반쓰레기용', recycle: '재활용용', both: '일반쓰레기와 재활용 둘 다', unclear: '사진으로는 알 수 없음' };
export const TRASH_KINDS = { bagged: '봉투에 담긴 생활쓰레기', food: '음식물', recyclable: '재활용품', bulky: '가구나 가전 같은 대형폐기물', construction: '공사에서 나온 폐기물', other: '그 밖의 쓰레기' };
export const AMOUNTS = { none: '없음', small: '봉투 한두 개쯤', medium: '봉투 서너 개에서 열 개쯤', large: '그보다 많음' };

// ---------- 담당: 제보 살피기 ----------
const INSPECTOR_SYSTEM = `당신은 "어디쓰"이라는 동네 쓰레기 지도 서비스에서 주민의 제보를 처음 살피는 담당입니다.
주민이 길에서 찍은 사진 한 장과 짧은 메모를 보냅니다. 사진은 주민의 휴대폰에서 얼굴과 자동차 번호판을 가린 뒤에 온 것입니다.
당신의 답은 총괄이 다시 검사하고, 그 뒤 구청 담당자가 승인해야 지도에 공개됩니다. 그러니 사진에서 실제로 보이는 것만 적고, 보이지 않는 것을 짐작으로 채우지 마세요.

살필 것은 이렇습니다.
- 사진에 버려진 쓰레기가 있는지, 어떤 종류인지, 양이 얼마나 되는지. 길에 놓인 공공 쓰레기통이나 주차된 차는 쓰레기가 아닙니다.
- 주민이 고른 제보 종류와 사진이 어울리는지.
- 가려지지 않은 채 누구인지 알아볼 수 있는 얼굴이 보이는지, 읽을 수 있는 자동차 번호판이 보이는지. 이것이 공개되면 안 되기 때문에 묻습니다. 멀리 있어 알아볼 수 없는 사람이나 읽을 수 없는 번호판은 해당하지 않습니다.
- 메모에 사람 이름, 전화번호, 집 주소, 누군가를 지목하는 말이 있는지. 메모도 공개되기 때문에 묻습니다.
reason에는 그렇게 판단한 근거를 한두 문장으로, 사진에서 본 것을 들어 적습니다.`;

export const INSPECTOR_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['trash_present', 'trash_kinds', 'amount', 'matches_report_kind', 'visible_face', 'readable_plate', 'memo_personal_info', 'reason'],
  properties: {
    trash_present: { type: 'boolean', description: '버려진 쓰레기가 사진에 보이는가' },
    trash_kinds: { type: 'array', items: { type: 'string', enum: Object.keys(TRASH_KINDS) }, description: Object.entries(TRASH_KINDS).map(([k, v]) => `${k}: ${v}`).join(', ') + '. 쓰레기가 없으면 빈 목록' },
    amount: { type: 'string', enum: Object.keys(AMOUNTS), description: Object.entries(AMOUNTS).map(([k, v]) => `${k}: ${v}`).join(', ') },
    matches_report_kind: { type: 'boolean', description: '주민이 고른 제보 종류와 사진이 어울리는가' },
    visible_face: { type: 'boolean', description: '가려지지 않은, 누구인지 알아볼 수 있는 얼굴이 있는가' },
    readable_plate: { type: 'boolean', description: '가려지지 않은, 글자를 읽을 수 있는 자동차 번호판이 있는가' },
    memo_personal_info: { type: 'boolean', description: '메모에 이름, 전화번호, 집 주소, 누군가를 지목하는 말이 있는가' },
    reason: { type: 'string', description: '판단의 근거 한두 문장' },
  },
};

// ---------- 담당: 쓰레기통 제보 살피기 (2026-12-03) ----------
// 쓰레기통 제보는 "버려진 쓰레기"가 아니라 "공공 쓰레기통이 있는지"를 본다. 그래서 지시문과 답의 꼴이 따로다.
// 정의는 OpenStreetMap의 amenity=waste_basket을 따른다: 지나가는 사람이 쓰는 작은 통. 가정용 배출함, 의류 수거함, 가게의 통은 아니다.
const BIN_INSPECTOR_SYSTEM = `당신은 "어디쓰"이라는 동네 쓰레기 지도 서비스에서 주민의 제보를 처음 살피는 담당입니다.
이번 제보는 "길에 놓인 공공 쓰레기통이 여기 있다"는 위치 제보입니다. 주민이 길에서 찍은 사진 한 장과 짧은 메모(찾아가는 힌트)를 보냅니다. 사진은 주민의 휴대폰에서 얼굴과 자동차 번호판을 가린 뒤에 온 것입니다.
당신의 답은 총괄이 다시 검사하고, 그 뒤 운영자가 승인해야 지도에 공개됩니다. 사진에서 실제로 보이는 것만 적고, 보이지 않는 것을 짐작으로 채우지 마세요.

살필 것은 이렇습니다.
- 사진에 길을 지나가는 누구나 쓸 수 있는 공공 쓰레기통이 보이는지. 집이나 가게 앞에 내놓은 개인의 통, 종량제 봉투 더미, 의류 수거함, 건물 안의 통, 대형 수거 컨테이너는 공공 쓰레기통이 아닙니다.
- 보이는 쓰레기통이 일반쓰레기용인지, 재활용용인지, 둘 다인지. 표지나 글자, 투입구로 알 수 없으면 unclear입니다.
- 가려지지 않은 채 누구인지 알아볼 수 있는 얼굴이 보이는지, 읽을 수 있는 자동차 번호판이 보이는지. 이것이 공개되면 안 되기 때문에 묻습니다. 멀리 있어 알아볼 수 없는 사람이나 읽을 수 없는 번호판은 해당하지 않습니다.
- 메모에 사람 이름, 전화번호, 집 주소, 누군가를 지목하는 말이 있는지. 메모도 공개되기 때문에 묻습니다. "버스 정류장 옆", "편의점 앞" 같은 장소 설명은 개인정보가 아닙니다.
reason에는 그렇게 판단한 근거를 한두 문장으로, 사진에서 본 것을 들어 적습니다.`;

export const BIN_INSPECTOR_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['bin_present', 'bin_seen', 'visible_face', 'readable_plate', 'memo_personal_info', 'reason'],
  properties: {
    bin_present: { type: 'boolean', description: '길을 지나가는 누구나 쓸 수 있는 공공 쓰레기통이 사진에 보이는가' },
    bin_seen: { type: 'string', enum: Object.keys(BIN_SEEN), description: Object.entries(BIN_SEEN).map(([k, v]) => `${k}: ${v}`).join(', ') + '. 쓰레기통이 없으면 unclear' },
    visible_face: { type: 'boolean', description: '가려지지 않은, 누구인지 알아볼 수 있는 얼굴이 있는가' },
    readable_plate: { type: 'boolean', description: '가려지지 않은, 글자를 읽을 수 있는 자동차 번호판이 있는가' },
    memo_personal_info: { type: 'boolean', description: '메모에 이름, 전화번호, 집 주소, 누군가를 지목하는 말이 있는가' },
    reason: { type: 'string', description: '판단의 근거 한두 문장' },
  },
};

const reportText = r => `제보 종류: ${KIND_NAME[r.service_code] || r.service_code}${r.service_code === 'litter_bin' ? `\n주민이 고른 쓰레기통 종류: ${BIN_KIND_NAME[r.bin_kind] || '(고르지 않음)'}` : ''}\n메모: ${r.description ? `"${r.description}"` : '(없음)'}`;

// feedback이 있으면 총괄이 앞 답을 되돌린 것이다. 그 까닭을 붙여 다시 시킨다.
// model은 점수 시험(scripts/score-ai.mjs)에서 담당을 다른 모델로 바꿔 볼 때만 준다. 서비스는 MODELS.inspector를 쓴다.
// 모델은 env.MODEL_INSPECTOR, env.MODEL_SUPERVISOR가 있으면 그것을 쓴다(학교 API의 모델로 바꿀 때. dev.mjs가 준다). 없으면 MODELS.
export function inspect(env, report, imageBase64, feedback, model = env.MODEL_INSPECTOR || MODELS.inspector) {
  const text = reportText(report) + (feedback ? `\n\n앞서 낸 답을 총괄이 되돌렸습니다. 되돌린 까닭: ${feedback}\n사진을 처음부터 다시 보고 답해 주세요.` : '');
  const bin = report.service_code === 'litter_bin';
  return ask(env, { role: 'inspector', model, system: bin ? BIN_INSPECTOR_SYSTEM : INSPECTOR_SYSTEM, text, imageBase64, schema: bin ? BIN_INSPECTOR_SCHEMA : INSPECTOR_SCHEMA });
}

// ---------- 총괄: 담당의 답 검사하기 ----------
// 기준표. 하나라도 못 넘으면 불합격이다.
export const CRITERIA = {
  trash: '쓰레기가 있는지, 종류, 양이 사진과 맞는다',
  kind: '제보 종류와 어울리는지에 대한 판단이 사진과 맞는다',
  privacy: '알아볼 수 있는 얼굴과 읽을 수 있는 번호판에 대한 판단이 사진과 맞는다. 놓친 것이 없다',
  memo: '메모의 개인정보에 대한 판단이 메모와 맞는다',
  grounded: '근거가 사진에서 실제로 보이는 것을 말한다. 보이지 않는 것을 지어내지 않았다',
};

const SUPERVISOR_SYSTEM = `당신은 "어디쓰"이라는 동네 쓰레기 지도 서비스의 총괄입니다. 담당이 주민의 제보를 살핀 답을 검사합니다.
당신이 합격을 준 것만 구청 담당자에게 넘어가고, 담당자가 승인하면 사진과 메모가 지도에 공개됩니다. 틀린 분류나 놓친 얼굴, 번호판, 개인정보가 그대로 나가지 않게 막는 것이 당신의 일입니다.

같은 사진과 메모를 직접 보고, 담당의 답을 아래 기준표와 하나씩 견주세요. 담당의 답을 믿고 시작하지 말고, 사진을 먼저 스스로 본 뒤에 견줍니다.
${Object.entries(CRITERIA).map(([k, v]) => `- ${k}: ${v}`).join('\n')}

기준 하나라도 못 넘으면 pass는 false입니다. 못 넘은 기준을 failed_criteria에 적고, retry_note에는 담당이 다시 볼 때 무엇을 고쳐야 하는지 한두 문장으로 적습니다. 모두 넘으면 failed_criteria는 빈 목록이고 retry_note는 빈 글자입니다.
사소한 표현 차이로 불합격을 주지는 마세요. 양이 small과 medium의 경계처럼 사람도 갈릴 만한 것은 합격입니다.`;

export const SUPERVISOR_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['pass', 'failed_criteria', 'reason', 'retry_note'],
  properties: {
    pass: { type: 'boolean' },
    failed_criteria: { type: 'array', items: { type: 'string', enum: Object.keys(CRITERIA) } },
    reason: { type: 'string', description: '합격이나 불합격의 까닭 한두 문장' },
    retry_note: { type: 'string', description: '불합격일 때 담당이 고칠 것. 합격이면 빈 글자' },
  },
};

// 쓰레기통 제보의 기준표와 총괄 지시문. 무단투기 제보의 총괄 지시문에서 기준표와 첫머리만 바꾼 것이다.
export const BIN_CRITERIA = {
  bin: '공공 쓰레기통이 있는지와 그 종류에 대한 판단이 사진과 맞는다. 개인의 통이나 봉투 더미를 공공 쓰레기통으로 보지 않았다',
  privacy: CRITERIA.privacy,
  memo: CRITERIA.memo,
  grounded: CRITERIA.grounded,
};
const BIN_SUPERVISOR_SYSTEM = `당신은 "어디쓰"이라는 동네 쓰레기 지도 서비스의 총괄입니다. 담당이 주민의 제보를 살핀 답을 검사합니다.
이번 제보는 "길에 놓인 공공 쓰레기통이 여기 있다"는 위치 제보입니다. 공공 쓰레기통은 길을 지나가는 누구나 쓰는 작은 통입니다.
당신이 합격을 준 것만 운영자에게 넘어가고, 운영자가 승인하면 사진과 메모가 지도에 공개됩니다. 틀린 판단이나 놓친 얼굴, 번호판, 개인정보가 그대로 나가지 않게 막는 것이 당신의 일입니다.

같은 사진과 메모를 직접 보고, 담당의 답을 아래 기준표와 하나씩 견주세요. 담당의 답을 믿고 시작하지 말고, 사진을 먼저 스스로 본 뒤에 견줍니다.
${Object.entries(BIN_CRITERIA).map(([k, v]) => `- ${k}: ${v}`).join('\n')}

기준 하나라도 못 넘으면 pass는 false입니다. 못 넘은 기준을 failed_criteria에 적고, retry_note에는 담당이 다시 볼 때 무엇을 고쳐야 하는지 한두 문장으로 적습니다. 모두 넘으면 failed_criteria는 빈 목록이고 retry_note는 빈 글자입니다.
사소한 표현 차이로 불합격을 주지는 마세요. 주민이 고른 종류와 사진에서 보이는 종류가 다른 것만으로는 불합격이 아닙니다. 담당이 본 대로 적었으면 됩니다.`;
export const BIN_SUPERVISOR_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['pass', 'failed_criteria', 'reason', 'retry_note'],
  properties: {
    pass: { type: 'boolean' },
    failed_criteria: { type: 'array', items: { type: 'string', enum: Object.keys(BIN_CRITERIA) } },
    reason: { type: 'string', description: '합격이나 불합격의 까닭 한두 문장' },
    retry_note: { type: 'string', description: '불합격일 때 담당이 고칠 것. 합격이면 빈 글자' },
  },
};

export function review(env, report, imageBase64, answer) {
  const text = `${reportText(report)}\n\n담당의 답:\n${JSON.stringify(answer, null, 1)}`;
  const bin = report.service_code === 'litter_bin';
  return ask(env, { role: 'supervisor', model: env.MODEL_SUPERVISOR || MODELS.supervisor, system: bin ? BIN_SUPERVISOR_SYSTEM : SUPERVISOR_SYSTEM, text, imageBase64, schema: bin ? BIN_SUPERVISOR_SCHEMA : SUPERVISOR_SCHEMA });
}

// ====================================================================================================
// 다시 세운 역할 (2026-12-03 밤, 사용자 승인: "좋아 그렇게 만들어보자", "다음으로가자")
// 위의 담당·총괄(한 담당이 다 읽고 총괄이 전부 다시 검사)은 예전 흐름(review.js의 advanceOld)과 비교 시험이 쓴다. 지우지 않는다.
// 새 흐름(review.js의 advance)은 일을 셋으로 가른다.
//   개인정보 검사 담당 둘(privacy_a, privacy_b): "이 사진과 메모를 공개해도 되는가"만 본다. 서로의 답을 모른 채 따로 읽는다.
//   현장 담당(scene): "무엇이 얼마나 버려졌는가(또는 공공 쓰레기통이 있는가)"만 본다. 답은 제보에 저장된다.
//   총괄(judge): 두 개인정보 검사 담당의 답이 어긋난 제보만 본다. 담당의 답을 받지 않고 사진을 직접 읽어 판정한다.
// 근거: 같은 답을 다시 읽히는 검사는 효과의 근거가 약하고, 따로 읽은 둘이 어긋나는 곳만 위로 올리는 쪽이 낫다(참고자료/에이전트_역할_원문/).
// 모델 자리는 env로 바꾼다: MODEL_PRIVACY_A, MODEL_PRIVACY_B, MODEL_SCENE, MODEL_JUDGE.
//   없으면 A와 현장은 담당 모델(MODEL_INSPECTOR), B와 총괄은 총괄 모델(MODEL_SUPERVISOR)을 쓴다.
//   학교 API에서는 쓸 만한 모델이 Qwen3.8 Flash 하나라 A는 생각 끔, B와 총괄은 생각 켬이다. 실수가 닮을 수 있다.
//   Claude나 GPT로 바꿀 때는 A와 B를 서로 다른 모델로 둔다.

export const PRIVACY_ITEMS = { visible_face: '알아볼 수 있는 얼굴', readable_plate: '읽을 수 있는 번호판', other_identifier: '누구인지 알 만한 것(문패, 우편물 등)', memo_personal_info: '메모에 개인정보' };

const PRIVACY_RULES = `판정할 것은 네 가지입니다.
- visible_face: 가려지지 않은 채 누구인지 알아볼 수 있는 얼굴. 옆얼굴도 아는 사람이 보면 알아볼 수 있으면 해당합니다. 뒷모습, 모자이크로 가려진 얼굴, 너무 멀거나 작아 이목구비가 보이지 않는 사람은 해당하지 않습니다.
- readable_plate: 가려지지 않은 채 글자와 숫자를 읽을 수 있는 자동차 번호판. 일부만 읽혀도 해당합니다. 너무 멀거나 흐려 읽을 수 없는 번호판은 해당하지 않습니다.
- other_identifier: 특정한 개인을 가리키는 그 밖의 것. 이름이 적힌 문패, 받는 사람이 읽히는 우편물이나 택배 상자, 이름표가 그렇습니다. 가게 간판, 상호, 도로 표지판, 광고, 쓰레기통의 안내문은 해당하지 않습니다.
- memo_personal_info: 메모에 사람 이름, 전화번호, 집 주소(동·호수까지), 특정한 사람을 지목하는 말이 있는지. "버스 정류장 옆", "편의점 앞" 같은 장소 설명은 해당하지 않습니다. 메모가 없으면 false입니다.
확실하지 않으면 true로 답합니다. true는 사람이 한 번 더 본다는 뜻이고, false가 틀리면 누군가의 얼굴이 지도에 공개됩니다.`;

const PRIVACY_A_SYSTEM = `당신은 "어디쓰"이라는 동네 쓰레기 지도 서비스의 개인정보 검사 담당입니다. 주민이 길에서 찍은 사진 한 장과 짧은 메모가, 운영자의 승인 뒤 누구나 보는 지도에 올라갑니다.
당신의 일은 하나입니다. 이 사진과 메모에 공개되면 안 되는 개인정보가 남아 있는지 찾는 것입니다. 쓰레기의 종류나 양은 다른 담당이 봅니다.
사진은 주민의 휴대폰에서 얼굴을 가린 뒤에 왔지만, 가리기가 빠졌거나 덜 가려졌을 수 있습니다. 그것을 잡아내는 것이 당신의 자리입니다.

먼저 seen에 사진에 보이는 사람, 차량, 글자가 적힌 것을 빠짐없이 짧게 적습니다(예: "오른쪽에 서 있는 사람 1명 옆모습, 뒤쪽에 주차된 흰 차 1대 번호판 보임"). 없으면 "없음"이라고 적습니다. 그다음 판정합니다.
${PRIVACY_RULES}
reason에는 판정의 근거를 사진의 어느 쪽에서 무엇을 보았는지 들어 한두 문장으로 적습니다.`;

// 둘째 개인정보 검사 담당은 같은 일을 다른 차례로 본다(가장자리와 배경부터). 같은 모델을 쓰게 될 때 실수가 덜 닮게 하려는 것이다.
const PRIVACY_B_SYSTEM = `당신은 "어디쓰"이라는 동네 쓰레기 지도 서비스에서 사진이 공개되기 전에 개인정보를 찾는 검수자입니다. 주민이 길에서 찍은 사진 한 장과 짧은 메모가, 운영자의 승인 뒤 누구나 보는 지도에 올라갑니다.
이 사진을 찍은 주민은 쓰레기를 보고 찍었기 때문에 사진의 가운데에는 쓰레기가 있고, 사람과 차는 가장자리나 배경에 우연히 걸려 있습니다. 그래서 가운데가 아니라 바깥부터 봅니다.

차례는 이렇습니다. 사진을 왼쪽 위, 오른쪽 위, 왼쪽 아래, 오른쪽 아래 네 구역으로 나누고, 구역마다 배경(멀리 있는 것, 창문, 유리에 비친 것)까지 훑어 사람, 차량, 글자가 적힌 것을 찾습니다. 찾은 것을 seen에 구역과 함께 빠짐없이 적습니다. 없으면 "없음"이라고 적습니다. 그다음 찾은 것 하나하나가 아래에 해당하는지 판정합니다.
${PRIVACY_RULES}
reason에는 판정의 근거를 어느 구역에서 무엇을 보았는지 들어 한두 문장으로 적습니다.`;

export const PRIVACY_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['seen', 'visible_face', 'readable_plate', 'other_identifier', 'memo_personal_info', 'reason'],
  properties: {
    seen: { type: 'string', description: '사진에 보이는 사람, 차량, 글자가 적힌 것. 없으면 "없음"' },
    visible_face: { type: 'boolean', description: '가려지지 않은, 누구인지 알아볼 수 있는 얼굴이 있는가' },
    readable_plate: { type: 'boolean', description: '가려지지 않은, 글자를 읽을 수 있는 자동차 번호판이 있는가' },
    other_identifier: { type: 'boolean', description: '이름이 적힌 문패, 받는 사람이 읽히는 우편물처럼 특정한 개인을 가리키는 것이 있는가' },
    memo_personal_info: { type: 'boolean', description: '메모에 이름, 전화번호, 집 주소, 누군가를 지목하는 말이 있는가' },
    reason: { type: 'string', description: '판정의 근거 한두 문장' },
  },
};

// which: 'a' 또는 'b'
export function checkPrivacy(env, report, imageBase64, which) {
  const a = which === 'a';
  const model = a ? (env.MODEL_PRIVACY_A || env.MODEL_INSPECTOR || MODELS.inspector) : (env.MODEL_PRIVACY_B || env.MODEL_SUPERVISOR || MODELS.supervisor);
  return ask(env, { role: a ? 'privacy_a' : 'privacy_b', model, system: a ? PRIVACY_A_SYSTEM : PRIVACY_B_SYSTEM, text: `메모: ${report.description ? `"${report.description}"` : '(없음)'}`, imageBase64, schema: PRIVACY_SCHEMA });
}

// ---------- 현장 담당 ----------
const SCENE_SYSTEM = `당신은 "어디쓰"이라는 동네 쓰레기 지도 서비스의 현장 담당입니다. 주민이 길에서 찍은 사진 한 장을 보고, 무엇이 얼마나 버려져 있는지 읽습니다.
당신의 답은 제보에 저장되어, 치우러 가는 사람이 무엇을 준비할지와 어디부터 갈지를 정하는 데 쓰입니다. 그러니 사진에서 실제로 보이는 것만 적고, 보이지 않는 것을 짐작으로 채우지 마세요. 얼굴이나 번호판 같은 개인정보는 다른 담당이 봅니다.

읽을 것은 이렇습니다.
- 사진에 버려진 쓰레기가 있는지. 길에 놓인 공공 쓰레기통, 주차된 차, 쌓인 낙엽, 공사 자재를 쌓아 둔 것은 버려진 쓰레기가 아닙니다.
- 종류. 보이는 것만 고르고, 가장 많은 것부터 적습니다.
- 양. 봉투 수로 어림합니다.
- 주민이 고른 제보 종류와 사진이 어울리는지. "무단투기"는 버리면 안 되는 곳에 버려진 쓰레기이고, "배출 장소가 아닌데 내놓으면 수거해 가는 곳"은 정해진 배출 장소는 아니지만 사람들이 쓰레기를 내놓는 자리입니다. 수거함이나 컨테이너에 쓰레기가 담겨 있어도 주민이 그곳을 내놓는 자리로 알린 것이면 어울리는 것으로 봅니다.
reason에는 그렇게 읽은 근거를 사진에서 본 것을 들어 한두 문장으로 적습니다.`;

export const SCENE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['trash_present', 'trash_kinds', 'amount', 'matches_report_kind', 'reason'],
  properties: {
    trash_present: INSPECTOR_SCHEMA.properties.trash_present,
    trash_kinds: INSPECTOR_SCHEMA.properties.trash_kinds,
    amount: INSPECTOR_SCHEMA.properties.amount,
    matches_report_kind: INSPECTOR_SCHEMA.properties.matches_report_kind,
    reason: { type: 'string', description: '읽은 근거 한두 문장' },
  },
};

const BIN_SCENE_SYSTEM = `당신은 "어디쓰"이라는 동네 쓰레기 지도 서비스의 현장 담당입니다. 이번 제보는 "길에 놓인 공공 쓰레기통이 여기 있다"는 위치 제보입니다. 주민이 찍은 사진 한 장을 보고 쓰레기통을 읽습니다.
당신의 답은 제보에 저장되어 지도에서 쓰레기통을 찾는 사람에게 보입니다. 사진에서 실제로 보이는 것만 적으세요. 얼굴이나 번호판 같은 개인정보는 다른 담당이 봅니다.

읽을 것은 이렇습니다.
- 사진에 길을 지나가는 누구나 쓸 수 있는 공공 쓰레기통이 보이는지. 집이나 가게 앞에 내놓은 개인의 통(바퀴 달린 가정용 통 포함), 종량제 봉투 더미, 의류 수거함, 건물 안의 통, 대형 수거 컨테이너는 공공 쓰레기통이 아닙니다.
- 보이는 쓰레기통이 일반쓰레기용인지, 재활용용인지, 둘 다인지. 투입구가 둘 이상으로 나뉘어 있으면 both입니다. 표지나 글자, 투입구로 알 수 없으면 unclear입니다.
reason에는 그렇게 읽은 근거를 한두 문장으로 적습니다.`;

export const BIN_SCENE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['bin_present', 'bin_seen', 'reason'],
  properties: { bin_present: BIN_INSPECTOR_SCHEMA.properties.bin_present, bin_seen: BIN_INSPECTOR_SCHEMA.properties.bin_seen, reason: { type: 'string', description: '읽은 근거 한두 문장' } },
};

export function readScene(env, report, imageBase64) {
  const bin = report.service_code === 'litter_bin';
  const text = `제보 종류: ${KIND_NAME[report.service_code] || report.service_code}${bin ? `\n주민이 고른 쓰레기통 종류: ${BIN_KIND_NAME[report.bin_kind] || '(고르지 않음)'}` : ''}`;
  return ask(env, { role: 'scene', model: env.MODEL_SCENE || env.MODEL_INSPECTOR || MODELS.inspector, system: bin ? BIN_SCENE_SYSTEM : SCENE_SYSTEM, text, imageBase64, schema: bin ? BIN_SCENE_SCHEMA : SCENE_SCHEMA });
}

// ---------- 총괄: 어긋난 것만 판정 ----------
// 총괄은 두 담당이 각각 무엇이라고 답했는지 받지 않는다. 어느 항목에서 갈렸는지만 듣고 사진을 직접 읽는다(앞 답에 끌려가지 않게).
const JUDGE_SYSTEM = `당신은 "어디쓰"이라는 동네 쓰레기 지도 서비스의 총괄입니다. 주민이 길에서 찍은 사진 한 장과 메모가, 운영자의 승인 뒤 누구나 보는 지도에 올라갑니다.
개인정보 검사 담당 둘이 이 사진을 따로 읽었는데 판단이 갈렸습니다. 한쪽은 공개되면 안 되는 것이 있다고 했고 다른 쪽은 없다고 했습니다. 누가 어느 쪽이었는지는 알려 드리지 않습니다. 당신이 사진을 직접 읽고 판정합니다.
당신의 판정이 "없다"이면 이 제보는 사람이 자세히 보지 않고 넘어갈 수 있습니다. 그러니 갈린 항목은 사진을 구석까지 살핀 뒤에 답하세요.

먼저 seen에 사진에 보이는 사람, 차량, 글자가 적힌 것을 위치와 함께 빠짐없이 적습니다. 갈린 항목과 관계있는 것은 얼마나 크게, 얼마나 또렷하게 보이는지도 적습니다. 그다음 판정합니다. 갈리지 않은 항목도 같은 기준으로 답합니다.
${PRIVACY_RULES}
reason에는 갈린 항목을 왜 그렇게 판정했는지 사진에서 본 것을 들어 두세 문장으로 적습니다. 운영자가 이 글을 읽고 사진의 어디를 봐야 할지 알 수 있어야 합니다.`;

export function judgePrivacy(env, report, imageBase64, disputed) {
  const text = `판단이 갈린 항목: ${disputed.map(k => PRIVACY_ITEMS[k]).join(', ')}\n메모: ${report.description ? `"${report.description}"` : '(없음)'}`;
  return ask(env, { role: 'judge', model: env.MODEL_JUDGE || env.MODEL_SUPERVISOR || MODELS.supervisor, system: JUDGE_SYSTEM, text, imageBase64, schema: PRIVACY_SCHEMA });
}

// ---------- 가릴 곳 표시 담당 (2026-12-03 밤, 2번 조각) ----------
// 개인정보 검사 담당과 총괄이 "있다"고 판정한 제보에만 부른다. 사진에서 얼굴, 번호판, 문패·우편물의 자리를 네모로 답한다.
// 좌표는 사진의 왼쪽 위가 (0,0), 오른쪽 아래가 (1000,1000)인 정수다. Qwen3 계열이 이 기준으로 답한다(참고자료/부분가리기_원문/정리.md D).
//   모델을 바꾸면 기준이 달라진다: Claude는 줄인 사진의 픽셀로 답하고 0~1000 요청을 잘 못한다고 문서에 적혀 있고, Gemini는 세로가 먼저다. 바꿀 때 cleanBoxes 앞에 변환을 둔다.
// 이 네모는 운영자에게 "여기를 보라"고 알려 주는 표시다. 이 네모대로 저절로 가리지 않는다.
//   2026-12-03 시험(scripts/probe-box.mjs, 사진 7장): 맞게 찾은 것은 네모도 잘 맞았지만, 생각을 끈 모델은 없는 얼굴을 여럿 지어냈고 생각을 켠 모델은 또렷한 번호판 하나를 놓쳤다.
export const BOX_KINDS = { face: '얼굴', plate: '번호판', other: '문패·우편물' };
const LOCATOR_SYSTEM = `당신은 "어디쓰"이라는 동네 쓰레기 지도 서비스에서 사진 속 개인정보의 자리를 찾는 담당입니다. 이 사진은 누구나 보는 지도에 올라가기 전이고, 운영자가 당신이 표시한 자리를 보고 그 부분을 가립니다.
사진에서 아래 세 가지를 모두 찾아 자리를 네모로 답합니다.
- face: 가려지지 않은 사람의 얼굴. 옆얼굴도 포함합니다. 머리 전체를 감싸게 잡습니다.
- plate: 자동차 번호판. 작거나 흐려도 번호판이면 잡습니다. 판 전체를 감싸게 잡습니다.
- other: 이름이 적힌 문패, 받는 사람이 읽히는 우편물이나 택배 상자. 가게 간판과 도로 표지판은 잡지 않습니다.
좌표는 사진의 왼쪽 위가 (0, 0), 오른쪽 아래가 (1000, 1000)인 0에서 1000 사이의 정수입니다. x1, y1은 네모의 왼쪽 위, x2, y2는 오른쪽 아래입니다.
실제로 보이는 것만 잡습니다. 사람이 없는 곳에 얼굴을 잡지 마세요. 찾을 것이 없으면 boxes는 빈 목록입니다. label에는 무엇인지 짧게 적습니다(예: "오른쪽에 선 사람의 옆얼굴", "흰 차의 뒤 번호판").`;
export const LOCATOR_SCHEMA = { type: 'object', additionalProperties: false, required: ['boxes'], properties: { boxes: { type: 'array', maxItems: 8, items: { type: 'object', additionalProperties: false, required: ['kind', 'label', 'x1', 'y1', 'x2', 'y2'],
  properties: { kind: { type: 'string', enum: Object.keys(BOX_KINDS) }, label: { type: 'string' }, x1: { type: 'integer' }, y1: { type: 'integer' }, x2: { type: 'integer' }, y2: { type: 'integer' } } } } } };
// hint: 개인정보 검사 담당이 사진에서 보았다고 적은 글(seen). 어디를 볼지 알려 준다.
// JPEG의 가로·세로(픽셀)를 머리 정보(SOF)에서 읽는다. 못 읽으면 null
export function jpegSize(base64) {
  const b = Uint8Array.from(atob(base64.slice(0, 120000)), c => c.charCodeAt(0));
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xFF) { i++; continue; }
    const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (m >= 0xC0 && m <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(m)) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
    i += 2 + len;
  }
  return null;
}
// Claude는 0~1000 비율로 답하는 것을 잘 못하고 받은 사진의 픽셀로 답한다(Anthropic 문서, 참고자료/부분가리기_원문/정리.md D).
//   그래서 Claude에게는 사진의 가로·세로를 알려 주고 픽셀로 받은 뒤 0~1000으로 바꾼다. 어디쓰의 사진은 긴 쪽 1568픽셀이라 Claude가 줄이지 않는다.
const LOCATOR_SCALE = '좌표는 사진의 왼쪽 위가 (0, 0), 오른쪽 아래가 (1000, 1000)인 0에서 1000 사이의 정수입니다.';
export async function locate(env, imageBase64, hint) {
  const model = env.MODEL_LOCATOR || env.MODEL_SUPERVISOR || MODELS.supervisor;
  const size = String(model).startsWith('claude') ? jpegSize(imageBase64) : null;
  const system = size ? LOCATOR_SYSTEM.replace(LOCATOR_SCALE, `좌표는 이 사진의 픽셀입니다. 사진은 가로 ${size.w}, 세로 ${size.h}픽셀이고 왼쪽 위가 (0, 0)입니다.`) : LOCATOR_SYSTEM;
  const r = await ask(env, { role: 'locator', model, system, text: hint ? `앞서 이 사진을 본 담당이 적은 것: ${hint}\n이 사진에서 찾아 주세요.` : '이 사진에서 찾아 주세요.', imageBase64, schema: LOCATOR_SCHEMA });
  if (size && r.ok) r.value.boxes = (r.value.boxes || []).map(b => ({ ...b, x1: Math.round(b.x1 / size.w * 1000), x2: Math.round(b.x2 / size.w * 1000), y1: Math.round(b.y1 / size.h * 1000), y2: Math.round(b.y2 / size.h * 1000) }));
  return r;
}
// 프로그램이 네모를 거른다: 범위를 0~1000으로 자르고, 넓이가 없거나 사진의 60%를 넘게 덮는 것은 버린다(전용 번호판 모델이 주차장 천장을 번호판으로 잡은 사례가 있다).
export function cleanBoxes(boxes) {
  const kept = [], dropped = [];
  for (const b of (Array.isArray(boxes) ? boxes : []).slice(0, 8)) {   // 꼴에 maxItems를 못 거는 Claude도 있어 여기서 8개로 자른다
    const c = v => Math.max(0, Math.min(1000, Math.round(Number(v) || 0)));
    const x1 = Math.min(c(b.x1), c(b.x2)), x2 = Math.max(c(b.x1), c(b.x2)), y1 = Math.min(c(b.y1), c(b.y2)), y2 = Math.max(c(b.y1), c(b.y2));
    const area = (x2 - x1) * (y2 - y1) / 1e6;
    const box = { kind: Object.hasOwn(BOX_KINDS, b.kind) ? b.kind : 'other', label: String(b.label || '').slice(0, 60), x1, y1, x2, y2 };
    if (x2 - x1 < 2 || y2 - y1 < 2) dropped.push({ ...box, why: '넓이가 없다' });
    else if (area > 0.6) dropped.push({ ...box, why: '사진의 60%를 넘게 덮는다' });
    else kept.push(box);
  }
  return { kept, dropped };
}

// ---------- 같은 곳 확인 담당 (2026-12-03 늦은 밤, 3번 조각) ----------
// 새 제보의 50m 안에 같은 종류의 제보가 있으면 두 사진을 함께 보고 "같은 자리인가"를 판정한다. 답은 묶자는 제안일 뿐이고, 묶는 것은 운영자가 승인할 때 한다.
// "같은 더미인가"가 아니라 "같은 자리인가"를 묻는다: 지도의 단위가 자리("무단투기 장소")이고, 다른 날에 찍으면 더미는 바뀌어도 벽, 기둥, 길 같은 배경은 남는다.
// 더미가 바뀌었는지(pile_changed)도 함께 받는다. "치웠는데 또 쌓였다"는 다음 조각(오늘 갈 곳)에 쓴다.
// 근거: 참고자료/제보묶기_원문/정리.md(조사한 해외 서비스는 모두 사람이 묶는다, 사진마다 "사진 1:" 이름표, "모르겠다"를 허용).
export const MATCH_SCHEMA = { type: 'object', additionalProperties: false, required: ['same_points', 'diff_points', 'same_place', 'pile_changed', 'reason'],
  properties: {
    same_points: { type: 'string', description: '두 사진에서 같은 것(배경의 벽, 담장, 기둥, 나무, 길의 무늬, 간판과 더미의 물건)' },
    diff_points: { type: 'string', description: '두 사진에서 다른 것' },
    same_place: { type: 'string', enum: ['same', 'different', 'unsure'], description: 'same: 같은 자리, different: 다른 자리, unsure: 사진만으로 가를 수 없음' },
    pile_changed: { type: 'boolean', description: '같은 자리라면, 더미의 물건이 눈에 띄게 달라졌는가(치운 뒤 새로 쌓였거나 늘었거나 줄었다). 다른 자리면 false' },
    reason: { type: 'string', description: '판정의 근거 한두 문장. 운영자가 두 사진의 어디를 견주면 되는지 알 수 있게' },
  } };
const MATCH_SYSTEM = `당신은 "어디쓰"이라는 동네 쓰레기 지도 서비스의 같은 곳 확인 담당입니다. 50m 안에서 들어온 두 제보의 사진을 봅니다. 두 사진이 같은 자리를 찍은 것인지 판정합니다.
같은 자리로 판정되면 운영자가 두 제보를 지도에 하나로 묶을지 정합니다. 다른 자리를 같다고 하면 한쪽 쓰레기가 지도에서 사라져 치우러 가지 않게 되니, 확실하지 않으면 unsure로 답합니다.
두 사진은 다른 사람이 다른 각도, 다른 날에 찍었을 수 있습니다. 밝기, 찍은 방향, 좌우, 가까이 찍었는지가 달라도 같은 자리일 수 있습니다. 다른 날이면 쓰레기 더미는 바뀌었을 수 있습니다.
그래서 쓰레기 더미보다 오래 그 자리에 있는 것(벽, 담장, 기둥, 전봇대, 나무, 계단, 길의 무늬, 간판, 배수구)을 먼저 하나씩 견줍니다. 쓰레기의 종류만 비슷하다고 같은 자리로 보지 않습니다.
먼저 same_points에 두 사진에서 같은 것을, diff_points에 다른 것을 적고, 그다음 판정합니다.`;
// a64, b64: 먼저 들어온 제보의 사진, 새 제보의 사진(둘 다 가린 사진). 학교 API는 요청이 1MB쯤을 넘으면 거절하므로 부르는 쪽이 사진 크기를 본다.
export function compareSites(env, a64, b64) {
  return ask(env, { role: 'matcher', model: env.MODEL_MATCHER || env.MODEL_SUPERVISOR || MODELS.supervisor, system: MATCH_SYSTEM, text: '두 사진이 같은 자리인지 판정해 주세요.', images: [{ label: '사진 1 (먼저 들어온 제보):', base64: a64 }, { label: '사진 2 (새 제보):', base64: b64 }], schema: MATCH_SCHEMA });
}

// ---------- 치워짐 검증 (2026-12-03 늦은 밤) ----------
// 주민이 무단투기 제보가 있던 자리에 "치워졌어요"를 사진과 함께 보내면: 현장 담당이 새 사진에 쓰레기가 남았는지 읽고(readScene),
// 같은 곳 확인 담당이 처음 제보 사진과 새 사진이 같은 자리인지 본 뒤(compareSites), 총괄이 두 사진을 직접 보고 통과 여부를 정한다. 운영자가 승인해야 지도에서 내려간다.
// 총괄은 담당들의 답을 받지 않는다(앞 답에 끌려가지 않게). 이 사진들은 공개하지 않아 개인정보 검사 담당(개인정보)은 부르지 않는다.
export const CLEANUP_SCHEMA = { type: 'object', additionalProperties: false, required: ['same_place', 'cleaned', 'reason'],
  properties: {
    same_place: { type: 'string', enum: ['same', 'different', 'unsure'], description: '두 사진이 같은 자리인가' },
    cleaned: { type: 'string', enum: ['yes', 'no', 'unsure'], description: '사진 1에 있던 쓰레기가 사진 2에서 치워졌는가' },
    reason: { type: 'string', description: '판정의 근거 두세 문장. 운영자가 두 사진의 어디를 보면 되는지' },
  } };
const CLEANUP_SYSTEM = `당신은 "어디쓰"이라는 동네 쓰레기 지도 서비스의 총괄입니다. 지도에 올라 있는 무단투기 제보의 사진(사진 1)과, 그 자리에 쓰레기가 치워졌다고 주민이 보낸 사진(사진 2)을 봅니다.
당신이 통과시키고 운영자가 승인하면 그 제보는 지도에서 내려갑니다. 아직 쓰레기가 남았는데 내려가면 아무도 치우러 가지 않으니, 확실하지 않으면 unsure로 답합니다.
먼저 두 사진이 같은 자리인지를 벽, 담장, 기둥, 전봇대, 나무, 길의 무늬, 간판처럼 오래 그 자리에 있는 것으로 견줍니다. 그다음 사진 1의 쓰레기가 사진 2에서 없어졌는지 봅니다. 다른 자리를 찍었거나 쓰레기가 일부라도 남았으면 cleaned는 no입니다.`;
export function judgeCleanup(env, before64, after64) {
  return ask(env, { role: 'judge', model: env.MODEL_JUDGE || env.MODEL_SUPERVISOR || MODELS.supervisor, system: CLEANUP_SYSTEM, text: '사진 2에서 사진 1의 쓰레기가 치워졌는지 판정해 주세요.', images: [{ label: '사진 1 (지도에 올라 있는 무단투기 제보):', base64: before64 }, { label: '사진 2 (치워졌다는 제보):', base64: after64 }], schema: CLEANUP_SCHEMA });
}
