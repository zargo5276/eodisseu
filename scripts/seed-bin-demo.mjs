// 화면 확인용 견본을 임시 저장 서버(8792)에 넣는다. Supabase 서버에는 쓰지 않는다(임시 저장이 아니면 멈춘다).
//   EODISSEU_STORE=memory ADMIN_USER_IDS=memory-admin NOTIFY_MAIL=off node dev.mjs  로 켠 뒤  node scripts/seed-bin-demo.mjs
const base = process.env.SEED_BASE || 'http://localhost:8792';
const call = async (who, method, p, body) => {
  const r = await fetch(base + p, { method, headers: { ...(who ? { authorization: `Bearer memory:${who}` } : {}), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => null) };
};
const who = await call('admin', 'GET', '/api/admin/me');
if (who.status !== 200 || !who.j.admin) { console.log('멈춤: 임시 저장 서버가 아니거나 꺼져 있습니다', who.status); process.exit(1); }
for (const w of ['resident', 'neighbor']) await call(w, 'PUT', '/api/me', { nickname: w === 'resident' ? '하양주민' : '이웃', age14: true, terms: true });
const add = async (w, body, approve = true) => { const r = await call(w, 'POST', '/api/reports', body); if (approve && r.j?.service_request_id) await call('admin', 'POST', `/api/admin/reviews/${r.j.service_request_id}/approve`); return r.j?.service_request_id; };
const b1 = await add('resident', { service_code: 'litter_bin', lat: 35.9136, long: 128.8203, bin_kind: 'both', description: '버스 정류장 옆', show_name: true });
const b2 = await add('resident', { service_code: 'litter_bin', lat: 35.9128, long: 128.8222, bin_kind: 'general', description: '편의점 앞' });
const b3 = await add('neighbor', { service_code: 'litter_bin', lat: 35.9146, long: 128.8188, description: '공원 입구' });
await add('resident', { service_code: 'dumping', lat: 35.9141, long: 128.8215, description: '견본 무단투기 (지워도 됨)' });
await add('neighbor', { service_code: 'unofficial_spot', lat: 35.9124, long: 128.8195, description: '견본 비공식 배출 장소 (지워도 됨)' });
await add('resident', { service_code: 'litter_bin', lat: 35.9151, long: 128.8212, bin_kind: 'recycle', description: '확인 중인 쓰레기통' }, false);
await call('neighbor', 'POST', `/api/reports/${b2}/gone`);
console.log(JSON.stringify({ b1, b2, b3 }));
