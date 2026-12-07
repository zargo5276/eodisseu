// herdr의 칸 하나에서 돌며, 담당 또는 총괄이 무엇을 받아 무엇이라고 답했는지를 실시간으로 보여 준다.
//   node scripts/watch-agent.mjs privacy_a    개인정보 검사 담당 A(개인정보 찾기)
//   node scripts/watch-agent.mjs privacy_b    개인정보 검사 담당 B(개인정보 찾기, 바깥부터)
//   node scripts/watch-agent.mjs scene        현장 담당(무엇이 얼마나)
//   node scripts/watch-agent.mjs judge        총괄(두 개인정보 검사 담당이 갈린 것만 판정)
//   node scripts/watch-agent.mjs matcher      같은 곳 확인 담당(50m 안의 두 제보가 같은 자리인지)
//   inspector, supervisor는 예전 흐름(담당 하나 → 총괄이 전부 재검사)의 것이다. 비교 시험을 돌릴 때만 움직인다.
// 이 프로그램은 AI가 아니다. AI를 부른 기록(logs/agents.jsonl)을 읽어 보여 주기만 한다. 여기에 글을 쳐도 AI에게 가지 않는다.
// herdr 안에서 돌면 herdr에 "일하는 중"과 "쉬는 중"을 알려, herdr 옆의 에이전트 목록에 뜨게 한다.
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { LOG_FILE } from './agent-log.mjs';

const ROLE = process.argv[2];
const NAME = { privacy_a: '어디쓰 개인정보 검사 담당 A (개인정보 찾기)', privacy_b: '어디쓰 개인정보 검사 담당 B (개인정보 찾기, 바깥부터)', scene: '어디쓰 현장 담당 (무엇이 얼마나)', judge: '어디쓰 총괄 (갈린 것만 판정)', matcher: '어디쓰 같은 곳 확인 담당 (같은 자리인지)', inspector: '어디쓰 담당 (예전 흐름)', supervisor: '어디쓰 총괄 (예전 흐름)' }[ROLE];
if (!NAME) { console.error('쓰는 법: node scripts/watch-agent.mjs privacy_a|privacy_b|scene|judge|matcher'); process.exit(1); }

const c = { dim: s => `\x1b[2m${s}\x1b[0m`, bold: s => `\x1b[1m${s}\x1b[0m`, green: s => `\x1b[32m${s}\x1b[0m`, red: s => `\x1b[31m${s}\x1b[0m`, cyan: s => `\x1b[36m${s}\x1b[0m`, yellow: s => `\x1b[33m${s}\x1b[0m` };
const time = iso => new Date(iso).toLocaleTimeString('ko-KR', { hour12: false });
const indent = s => String(s).split('\n').map(l => '    ' + l).join('\n');

// herdr에 이 칸의 상태를 알린다. herdr 밖에서 돌면 아무것도 하지 않는다.
let seq = Date.now();
function tell(state, message) {
  const pane = process.env.HERDR_PANE_ID, bin = process.env.HERDR_BIN_PATH;
  if (!pane || !bin) return;
  const args = ['pane', 'report-agent', '--source', 'eodisseu:' + ROLE, '--agent', NAME, '--state', state, '--seq', String(++seq)];
  if (message) args.push('--message', message);
  args.push(pane, '--', 'node', 'scripts/watch-agent.mjs', ROLE);   // herdr를 다시 켜면 이 명령으로 이 칸을 되살린다
  execFile(bin, args, () => {});
}

const KIND = { bagged: '봉투에 담긴 생활쓰레기', food: '음식물', recyclable: '재활용품', bulky: '대형폐기물', construction: '공사 폐기물', other: '그 밖의 쓰레기' };
const AMOUNT = { none: '없음', small: '적음', medium: '보통', large: '많음' };
const yes = v => (v ? c.red('예') : '아니오');

function show(r) {
  console.log('\n' + c.bold(`── ${time(r.at)}  일 ${r.job}  ──────────────────────────`));
  console.log(c.cyan('  받은 것') + c.dim(r.sent.photo ? '  (사진 한 장과 아래 글)' : '  (글만)'));
  console.log(indent(r.sent.text));
  if (!r.ok) console.log(c.red('  답하지 못함: ') + r.why);
  else if (['privacy_a', 'privacy_b', 'judge'].includes(ROLE)) {
    const a = r.answer;
    const any = a.visible_face || a.readable_plate || a.other_identifier || a.memo_personal_info;
    console.log(c.cyan(ROLE === 'judge' ? '  판정  ' : '  낸 답  ') + (any ? c.red('공개되면 안 되는 것이 있다') : c.green('없다')));
    console.log(indent([
      `사진에서 본 것: ${a.seen}`,
      `알아볼 수 있는 얼굴: ${yes(a.visible_face)}   읽히는 번호판: ${yes(a.readable_plate)}   문패·우편물: ${yes(a.other_identifier)}   메모의 개인정보: ${yes(a.memo_personal_info)}`,
      `근거: ${a.reason}`,
    ].join('\n')));
  } else if (ROLE === 'matcher') {
    const a = r.answer, P = { same: c.green('같은 자리'), different: '다른 자리', unsure: c.yellow('모르겠다') };
    console.log(c.cyan('  판정  ') + (P[a.same_place] || a.same_place) + (a.same_place === 'same' ? (a.pile_changed ? '  (더미가 달라짐)' : '  (더미도 같아 보임)') : ''));
    console.log(indent([`같은 것: ${a.same_points}`, `다른 것: ${a.diff_points}`, `근거: ${a.reason}`].join('\n')));
  } else if (ROLE === 'scene') {
    const a = r.answer;
    console.log(c.cyan('  읽은 것'));
    console.log(indent(('bin_present' in a ? [
      `공공 쓰레기통: ${a.bin_present ? '보임' : c.red('안 보임')}   쓰임: ${{ general: '일반쓰레기', recycle: '재활용', both: '둘 다', unclear: '알 수 없음' }[a.bin_seen] || a.bin_seen}`,
    ] : [
      `쓰레기: ${a.trash_present ? '있음' : c.red('없음')}  종류: ${a.trash_kinds.map(k => KIND[k] || k).join(', ') || '-'}  양: ${AMOUNT[a.amount] || a.amount}`,
      `제보 종류와 맞나: ${a.matches_report_kind ? '예' : c.red('아니오')}`,
    ]).concat(`근거: ${a.reason}`).join('\n')));
  } else if (ROLE === 'inspector') {
    const a = r.answer;
    console.log(c.cyan('  낸 답'));
    console.log(indent([
      `쓰레기: ${a.trash_present ? '있음' : '없음'}  종류: ${a.trash_kinds.map(k => KIND[k] || k).join(', ') || '-'}  양: ${AMOUNT[a.amount] || a.amount}`,
      `제보 종류와 맞나: ${a.matches_report_kind ? '예' : c.red('아니오')}`,
      `알아볼 수 있는 얼굴: ${yes(a.visible_face)}   읽히는 번호판: ${yes(a.readable_plate)}   메모의 개인정보: ${yes(a.memo_personal_info)}`,
      `근거: ${a.reason}`,
    ].join('\n')));
  } else {
    const a = r.answer;
    console.log(c.cyan('  판정  ') + (a.pass ? c.green('합격') : c.red('불합격') + c.dim(`  (못 넘은 기준: ${a.failed_criteria.join(', ')})`)));
    console.log(indent(`까닭: ${a.reason}`));
    if (!a.pass) console.log(indent(c.yellow(`담당에게 되돌리는 말: ${a.retry_note}`)));
  }
  console.log(c.dim(`  ${r.model}, ${(r.ms / 1000).toFixed(1)}초, 입력 ${r.usage.input}토큰, 출력 ${r.usage.output}토큰, 약 ${r.cost.toFixed(4)}달러`));
}

console.log(c.bold(NAME));
console.log(c.dim('AI를 부른 기록을 읽어 보여 주는 칸입니다. 새 일이 생기면 아래에 이어서 나옵니다. 끄려면 Ctrl+C.'));
tell('idle', '기다리는 중');

// 기록 파일의 끝부터 지켜본다. 이미 있던 마지막 세 건은 먼저 보여 준다.
let offset = 0, rest = '', idleTimer = null;
function read(showAll) {
  let size = 0;
  try { size = fs.statSync(LOG_FILE).size; } catch { return; }
  if (size < offset) offset = 0;
  if (size === offset) return;
  const fd = fs.openSync(LOG_FILE, 'r'); const buf = Buffer.alloc(size - offset);
  fs.readSync(fd, buf, 0, buf.length, offset); fs.closeSync(fd); offset = size;
  const lines = (rest + buf.toString('utf8')).split('\n'); rest = lines.pop();
  let rows = lines.filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(r => r && r.role === ROLE);
  if (showAll) rows = rows.slice(-3);
  for (const r of rows) show(r);
  if (rows.length && !showAll) {
    tell('working', `일 ${rows.at(-1).job}`);
    clearTimeout(idleTimer); idleTimer = setTimeout(() => tell('idle', '기다리는 중'), 8000);
  }
}
read(true);
setInterval(() => read(false), 700);
