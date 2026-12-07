// 진짜 저장소에서 메모에 "지워도 됨"이 든 시험 제보만 지운다(2026-12-04, 인터넷에 올린 뒤 사용자: "지워주고").
//   node scripts/purge-test-rows.mjs          지울 것만 보여 준다
//   node scripts/purge-test-rows.mjs --go     지운다. 운영자 강제 삭제와 같은 removeReport를 써서 사진·딸린 제보를 함께 지우고 deletion_log에 남긴다
// 그다음 어느 제보에도 붙지 않은 사진 파일(보관함에만 남은 시험 사진)을 찾아 지운다. 열쇠는 화면에 찍지 않는다.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { openStore } from '../src/store.js';
import { removeReport } from '../src/worker.js';
import { logDeletion } from '../src/retention.js';

const dir = path.join(os.homedir(), '.config', 'eodisseu');
const read = n => fs.readFileSync(path.join(dir, n), 'utf8').trim();
const env = { SUPABASE_URL: read('supabase-url.txt'), SUPABASE_SECRET_KEY: read('supabase-secret.txt') };
const store = openStore(env);
const go = process.argv.includes('--go');

// store.list는 공개하지 않는 종류(place_fix 등)를 빼므로 표를 직접 읽는다
const rows = await (await fetch(env.SUPABASE_URL.replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '') + '/rest/v1/reports?select=*', { headers: { apikey: env.SUPABASE_SECRET_KEY } })).json();
const all = rows;
const test = all.filter(r => /지워도 됨/.test(r.description || ''));
const keep = all.filter(r => !test.includes(r));
console.log(`제보 ${all.length}건 가운데 시험 줄 ${test.length}건, 남는 것 ${keep.length}건`);
for (const r of test) console.log(' -', r.service_code, r.status, r.description);
if (keep.length) console.log('남는 줄:', keep.map(r => r.description));

const base = env.SUPABASE_URL.replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '');
const listBucket = async bucket => {
  const r = await fetch(`${base}/storage/v1/object/list/${bucket}`, { method: 'POST', headers: { apikey: env.SUPABASE_SECRET_KEY, authorization: 'Bearer ' + env.SUPABASE_SECRET_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ prefix: '', limit: 1000 }) });
  if (!r.ok) return { error: r.status };
  const top = await r.json(), files = [];
  for (const f of top) {
    if (f.id) { files.push(f.name); continue; }
    const s = await fetch(`${base}/storage/v1/object/list/${bucket}`, { method: 'POST', headers: { apikey: env.SUPABASE_SECRET_KEY, authorization: 'Bearer ' + env.SUPABASE_SECRET_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ prefix: f.name + '/', limit: 1000 }) });
    for (const g of (s.ok ? await s.json() : [])) if (g.id) files.push(f.name + '/' + g.name);
  }
  return { files };
};

if (!go) { console.log('\n--go 를 붙이면 지웁니다'); process.exit(0); }
for (const r of test) { await removeReport(store, r, 'op_purge', 'operator'); console.log('지움:', r.description); }

const used = new Set(keep.flatMap(r => [r.media_path, r.original_path]).filter(Boolean));
for (const [bucket, original] of [['report-photos', false], ['report-originals', true]]) {
  const { files, error } = await listBucket(bucket);
  if (error) { console.log(bucket, '목록을 읽지 못함', error); continue; }
  const orphans = files.filter(f => !used.has(f));
  console.log(`${bucket}: 파일 ${files.length}개, 어느 제보에도 붙지 않은 것 ${orphans.length}개`);
  for (const f of orphans) {
    await store.removePhoto(f, original);
    await logDeletion(store, { service_request_id: null, service_code: null, requested_datetime: null }, 'photo', 'op_purge', 'operator');
    console.log('  사진 지움:', f);
  }
}
console.log('남은 제보:', (await store.list(2000)).length, '건 / 지운 기록:', (await store.listDeletions(50)).length, '줄');
