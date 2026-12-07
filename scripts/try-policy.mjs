// 처리방침·약관의 지난 판 보관 시험(2026-12-07).
//   node scripts/try-policy.mjs
// 1. 지금 판이 제N판이면 제2판~제(N-1)판 파일이 public/policy/에 있고 목록에 링크가 있어야 한다(제1판은 남기지 못했다고 적어 둠).
//    판을 올리면서 scripts/policy-archive.mjs를 잊으면 여기서 실패한다.
// 2. policy-archive.mjs를 임시 폴더의 사본에 돌려 지난 판 파일과 목록 줄이 제대로 생기는지 본다. 바깥 요청 0.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pub = path.join(root, 'public');
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? '통과' : '실패'}  ${name}${ok ? '' : '  → ' + JSON.stringify(got ?? null).slice(0, 300)}`); };

for (const name of ['privacy', 'terms']) {
  const s = fs.readFileSync(path.join(pub, name + '.html'), 'utf8');
  const n = Number((s.match(/판: 제(\d+)판 · 시행일:/) || [])[1]);
  check(`${name}: 맨 위에 판 번호와 시행일이 있다`, n > 0, n);
  check(`${name}: "지난 판 목록" 표시가 있다`, s.includes('<!-- 지난 판 목록 -->'));
  check(`${name}: 제1판을 남기지 못했다는 줄이 있다`, s.includes('제1판 · 2026-12-04 하루 적용'));
  const missing = [];
  for (let v = 2; v < n; v++) {
    const f = `policy/${name}-v${v}.html`;
    if (!fs.existsSync(path.join(pub, f)) || !s.includes(`href="${f}"`)) missing.push(f);
  }
  check(n > 2 ? `${name}: 지난 판(제2판~제${n - 1}판) 파일과 링크가 모두 있다` : `${name}: 지금 제${n}판이라 남길 지난 판 파일은 아직 없다`, missing.length === 0, missing);
}

// policy-archive.mjs를 사본에 돌려 본다
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'policy-'));
fs.copyFileSync(path.join(pub, 'privacy.html'), path.join(tmp, 'privacy.html'));
const n = Number(fs.readFileSync(path.join(tmp, 'privacy.html'), 'utf8').match(/판: 제(\d+)판/)[1]);
const run = extra => { try { return { ok: true, out: execFileSync(process.execPath, [path.join(root, 'scripts', 'policy-archive.mjs'), 'privacy', ...extra, '--dir', tmp], { encoding: 'utf8', stdio: 'pipe' }) }; } catch (e) { return { ok: false, out: String(e.stderr || e.message) }; } };
check('날짜 없이 돌리면 멈춘다', !run([]).ok);
check('시행일보다 앞선 날을 주면 멈춘다', !run(['--until', '2026-01-01']).ok);
const r = run(['--until', '2026-12-20']);
const outFile = path.join(tmp, 'policy', `privacy-v${n}.html`);
check('돌리면 policy/privacy-vN.html이 생긴다', r.ok && fs.existsSync(outFile), r.out);
if (fs.existsSync(outFile)) {
  const o = fs.readFileSync(outFile, 'utf8');
  check('지난 판에 "지난 판입니다 · 적용 기간 · 지금 판 보기" 띠가 있다', /지난 판입니다 · 제\d+판 · 2026-12-04 ~ 2026-12-20 적용 · <a href="privacy.html">/.test(o));
  check('지난 판은 글꼴·링크가 지금 판과 같은 곳을 가리키고(base) 검색에 나오지 않는다(noindex)', o.includes('<base href="../">') && o.includes('noindex'));
  check('지난 판의 본문은 지금 판과 같다', o.includes('<h2 id="a10">'));
}
const cur = fs.readFileSync(path.join(tmp, 'privacy.html'), 'utf8');
check('지금 판의 목록 맨 위에 그 판으로 가는 줄이 생긴다', cur.includes(`<!-- 지난 판 목록 -->\n  <li><a href="policy/privacy-v${n}.html">제${n}판 · 2026-12-04 ~ 2026-12-20 적용</a></li>`));
check('같은 판을 두 번 남기려 하면 멈춘다', !run(['--until', '2026-12-21']).ok);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n통과 ${pass}, 실패 ${fail}  (바깥 요청 0)`);
process.exit(fail ? 1 : 0);
