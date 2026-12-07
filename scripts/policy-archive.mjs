// 처리방침·약관의 지금 판을 지난 판 파일로 남긴다(2026-12-07). 판을 올리기 "전에" 돌린다.
//   node scripts/policy-archive.mjs privacy --until 2026-12-20     (그 판이 마지막으로 적용된 날)
//   node scripts/policy-archive.mjs terms --until 2026-12-20
//   --dir <폴더>  시험용: public 대신 그 폴더의 파일을 다룬다
// 하는 일:
//   1. public/<이름>.html 맨 위의 "판: 제N판 · 시행일: YYYY년 M월 D일"을 읽는다.
//   2. 그 파일을 public/policy/<이름>-vN.html로 복사하고, 맨 위에 "지난 판입니다 · 적용 기간 · 지금 판 보기" 띠,
//      <base href="../">(글꼴과 링크가 지금 판과 같은 곳을 가리키게), 검색에 나오지 않게 하는 표시를 붙인다.
//   3. 지금 판의 "지난 판 전문" 목록(<!-- 지난 판 목록 --> 표시 아래)에 그 파일로 가는 줄을 맨 위에 더한다.
// 근거: 개인정보 처리방침 작성지침(2025-04) 78쪽 "이전 버전 개인정보 처리방침의 적용기간 등을 게재하고, 클릭할 경우 해당 버전으로 연결".
// 판 번호를 올리고 본문을 고치는 것은 사람이 한다. 이 프로그램은 복사와 목록만 한다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const name = args[0];
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const until = opt('--until');
const dir = opt('--dir') || path.join(root, 'public');
const fail = msg => { console.error('멈춤: ' + msg); process.exit(1); };
if (!['privacy', 'terms'].includes(name)) fail('privacy 또는 terms를 적어 주세요');
if (!/^\d{4}-\d{2}-\d{2}$/.test(until || '')) fail('--until 2026-12-20 꼴로 마지막 적용일을 적어 주세요');

const file = path.join(dir, name + '.html');
let s = fs.readFileSync(file, 'utf8');
const m = s.match(/판: 제(\d+)판 · 시행일: (\d{4})년 (\d{1,2})월 (\d{1,2})일/);
if (!m) fail(name + '.html 맨 위에서 "판: 제N판 · 시행일: YYYY년 M월 D일"을 찾지 못했습니다');
const n = Number(m[1]);
const start = `${m[2]}-${m[3].padStart(2, '0')}-${m[4].padStart(2, '0')}`;
if (until < start) fail(`마지막 적용일(${until})이 시행일(${start})보다 앞입니다`);
const MARK = '<!-- 지난 판 목록 -->';
if (!s.includes(MARK)) fail(name + '.html에 "' + MARK + '" 표시가 없습니다');

const outDir = path.join(dir, 'policy');
const out = path.join(outDir, `${name}-v${n}.html`);
if (fs.existsSync(out)) fail(`policy/${name}-v${n}.html이 이미 있습니다. 판 번호를 올린 뒤에 다시 돌렸는지 확인해 주세요`);
const title = name === 'privacy' ? '개인정보 처리방침' : '이용약관';
let old = s
  .replace('<head>', '<head>\n<base href="../">\n<meta name="robots" content="noindex">')
  .replace(/<main>/, `<main>\n<p class="past-note" style="margin:0 0 24px;padding:12px 16px;background:#F3F4F7;border-left:3px solid #1B2233;border-radius:0 6px 6px 0">지난 판입니다 · 제${n}판 · ${start} ~ ${until} 적용 · <a href="${name}.html">지금 ${title} 보기</a></p>`);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(out, old);
s = s.replace(MARK, `${MARK}\n  <li><a href="policy/${name}-v${n}.html">제${n}판 · ${start} ~ ${until} 적용</a></li>`);
fs.writeFileSync(file, s);
console.log(`남김: policy/${name}-v${n}.html (${start} ~ ${until}). 이제 ${name}.html의 판 번호를 제${n + 1}판으로 올리고 시행일과 "바뀐 내용"을 고쳐 주세요.`);
