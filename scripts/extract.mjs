// 행정안전부 생활쓰레기배출정보 CSV에서 한 읍·면·동의 줄만 뽑아 public/data/ 에 JSON으로 쓴다.
//   node scripts/extract.mjs                (경산시 하양읍)
//   node scripts/extract.mjs 경산시 진량읍
// CSV는 사용자가 브라우저로 받은 것이다 (프로그램 내려받기는 서버가 막는다). 글자 방식은 EUC-KR이다.
// 좌표는 이 파일에 없다. 주소를 좌표로 바꾸는 일은 화면이 열릴 때마다 카카오에 묻고, 받은 좌표는 저장하지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CSV = path.join(HERE, '..', '..', '참고자료', '생활쓰레기배출정보.csv');
const [sgg = '경산시', area = '하양읍'] = process.argv.slice(2);

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const text = new TextDecoder('euc-kr').decode(fs.readFileSync(CSV));
const [head, ...body] = parseCsv(text);
const all = body.map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
const picked = all.filter(d => d['시군구명'] === sgg && d['관리구역대상지역명'] === area);

const places = picked.map(d => ({
  id: d['관리번호'],
  address: `${d['시도명']} ${d['시군구명']} ${d['배출장소']}`,
  place: d['배출장소'],
  type: d['배출장소유형'],
  general: { days: d['생활쓰레기배출요일'], from: d['생활쓰레기배출시작시각'], to: d['생활쓰레기배출종료시각'], how: d['생활쓰레기배출방법'] },
  food: { days: d['음식물쓰레기배출요일'], from: d['음식물쓰레기배출시작시각'], to: d['음식물쓰레기배출종료시각'], how: d['음식물쓰레기배출방법'] },
  recycle: { days: d['재활용품배출요일'], from: d['재활용품배출시작시각'], to: d['재활용품배출종료시각'], how: d['재활용품배출방법'] },
  noPickup: d['미수거일'],
  dept: d['관리부서명'],
  phone: d['관리부서전화번호'],
  asOf: d['데이터기준일자'],
}));

const out = {
  source: '행정안전부 생활쓰레기배출정보 표준데이터 (공공데이터포털, 2026-12-02 내려받음, 이용허락범위 제한 없음)',
  sido: picked[0]?.['시도명'] ?? '',
  sgg,
  area,
  places,
};
const file = path.join(HERE, '..', 'public', 'data', 'hayang.json');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(out, null, 1), 'utf8');
console.log(`전체 ${all.length}줄 가운데 ${sgg} ${area} ${places.length}곳 → ${path.relative(process.cwd(), file)}`);
console.log('첫 줄:', places[0]?.address, '|', places[0]?.general.days, places[0]?.general.from, '~', places[0]?.general.to);
