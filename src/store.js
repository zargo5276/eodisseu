// 저장소를 부르는 코드는 이 파일에만 둔다. 저장소를 다른 것으로 바꿀 때 이 파일만 고친다.
// 화면은 저장소를 직접 부르지 않는다. 서버(worker.js)만 이 파일을 통해 읽고 쓴다.
// 열쇠가 없으면(내 PC에서 Supabase 없이 시험할 때) 서버가 켜져 있는 동안만 남는 임시 저장을 쓴다.

// 공개 지도에 찍는 종류. 배출 장소 바로잡기(place_fix)는 담당자만 본다.
const PUBLIC_KINDS = ['dumping', 'unofficial_spot', 'litter_bin'];

// Supabase의 사진 보관함 둘. 둘 다 비공개, 2MB까지, image/jpeg만 (2026-12-02에 만듦)
const BUCKET = 'report-photos';         // 가린 사진. 공개 지도에 내준다
const ORIGINALS = 'report-originals';   // 가리기 전 사진. 담당자 화면에서만 내준다 (공개로 내주는 길을 만들지 않는다)

function supabaseStore(url, secret) {
  // 주소 끝에 /rest/v1/ 이 붙어 있어도 되게 떼어 낸다 (대시보드가 그 꼴로 보여 주기도 한다).
  const root = url.replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  const rest = `${root}/rest/v1`, storage = `${root}/storage/v1`;
  // 비밀 열쇠는 줄 단위 보안을 건너뛴다. 서버에서만 쓴다. Supabase 문서: 새 열쇠는 apikey 머리말에만 넣고 Authorization: Bearer에는 넣지 않는다.
  // 이 열쇠가 든 요청을 기록(로그)에 남기지 않는다.
  const headers = { apikey: secret, 'content-type': 'application/json' };
  const call = async (path, init = {}) => {
    const res = await fetch(rest + path, { ...init, headers: { ...headers, ...(init.headers || {}) } });
    if (!res.ok) throw new Error(`저장소가 ${res.status}로 답했다: ${(await res.text()).slice(0, 200)}`);
    return res;
  };
  return {
    kind: 'supabase',
    // 제보 한 줄을 넣는다. 같은 번호(service_request_id)가 이미 있으면 새로 넣지 않고 있던 줄을 돌려준다.
    // (연결이 끊겨 화면이 같은 제보를 다시 보내도 한 건으로 남는다.) 돌려주는 값의 created가 false면 있던 줄이다.
    async add(row) {
      const res = await call('/reports?on_conflict=service_request_id&select=*', { method: 'POST', headers: { prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify(row) });
      const saved = (await res.json())[0];
      if (saved) return { row: saved, created: true };
      return { row: await this.get(row.service_request_id), created: false };
    },
    async get(id) {
      const res = await call(`/reports?select=*&service_request_id=eq.${encodeURIComponent(id)}`);
      return (await res.json())[0] || null;
    },
    // 공개 지도에 내줄 제보.
    async list(limit = 200) {
      const res = await call(`/reports?select=*&service_code=in.(${PUBLIC_KINDS.join(',')})&order=requested_datetime.desc&limit=${limit}`);
      return res.json();
    },
    async countSince(senderHash, sinceIso) {
      const res = await call(`/reports?select=service_request_id&sender_hash=eq.${encodeURIComponent(senderHash)}&requested_datetime=gte.${encodeURIComponent(sinceIso)}`, { headers: { prefer: 'count=exact', range: '0-0' } });
      const range = res.headers.get('content-range') || '';   // 예: 0-0/7
      return Number(range.split('/')[1] || 0);
    },
    // 제보 한 줄의 칸 몇 개를 고친다.
    async update(id, fields) {
      const res = await call(`/reports?select=*&service_request_id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify(fields) });
      return (await res.json())[0] || null;
    },
    // 사진을 보관함에 넣고 보관함 안의 경로를 돌려준다. 경로는 서버가 제보 번호로 정한다.
    // original이 참이면 가리기 전 사진의 보관함에 넣는다.
    async putPhoto(id, bytes, original = false) {
      const path = `reports/${id}.jpg`;
      const res = await fetch(`${storage}/object/${original ? ORIGINALS : BUCKET}/${path}`, { method: 'POST', headers: { apikey: secret, 'content-type': 'image/jpeg', 'x-upsert': 'true' }, body: bytes });
      if (!res.ok) throw new Error(`보관함이 ${res.status}로 답했다: ${(await res.text()).slice(0, 200)}`);
      return path;
    },
    // ---------- 공개 자료 쓰레기통의 알림 (2026-12-03) ----------
    // 한 줄에 한 일: kind는 gone(주민이 "없어졌어요"), hidden(운영자가 지도에서 내림), cleared(운영자가 "그대로 두기"로 알림을 비움). 지우지 않고 쌓는다.
    async addBinFlag(row) { const res = await call('/public_bin_flags?select=*', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify(row) }); return (await res.json())[0]; },
    async binFlags() { return (await call('/public_bin_flags?select=*&order=created_at.asc&limit=5000')).json(); },
    // 사진을 볼 수 있는 주소를 만든다. 한 시간 동안만 열린다.
    async photo(path) {
      const res = await fetch(`${storage}/object/sign/${BUCKET}/${path}`, { method: 'POST', headers, body: JSON.stringify({ expiresIn: 3600 }) });
      if (!res.ok) throw new Error(`보관함이 ${res.status}로 답했다: ${(await res.text()).slice(0, 200)}`);
      return { url: storage + (await res.json()).signedURL };
    },
    // ---------- 계정 ----------
    // 별명 표의 한 줄. 없으면 null.
    async profile(userId) {
      const res = await call(`/profiles?select=*&user_id=eq.${encodeURIComponent(userId)}`);
      return (await res.json())[0] || null;
    },
    // 별명 표에 넣거나 고친다. 별명이 겹치면 { taken: true }를 돌려준다.
    async saveProfile(row) {
      const res = await fetch(`${rest}/profiles?on_conflict=user_id&select=*`, { method: 'POST', headers: { ...headers, prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify(row) });
      if (res.status === 409) return { taken: true };
      if (!res.ok) throw new Error(`저장소가 ${res.status}로 답했다: ${(await res.text()).slice(0, 200)}`);
      return { row: (await res.json())[0] };
    },
    // 여러 계정의 별명을 한 번에 읽는다. { 계정 번호: 별명 }
    async nicknames(userIds) {
      if (!userIds.length) return {};
      const res = await call(`/profiles?select=user_id,nickname&user_id=in.(${userIds.map(encodeURIComponent).join(',')})`);
      return Object.fromEntries((await res.json()).map(p => [p.user_id, p.nickname]));
    },
    // 한 사람이 보낸 제보 전부 (공개하지 않는 종류까지).
    // 치워졌다는 제보 전부(공개하지 않는 종류). 제보 내역과 사진 기한에 쓴다
    async listCleanups() { return (await call('/reports?select=*&service_code=eq.cleanup&order=requested_datetime.desc&limit=1000')).json(); },
    // 지운 사실(2026-12-03 저녁): 무엇을, 왜, 누가, 언제. 내용과 사진은 없다. 덧붙이기만 한다
    async addDeletion(row) { await call('/deletion_log', { method: 'POST', body: JSON.stringify(row) }); },
    async listDeletions(limit = 200) { return (await call(`/deletion_log?select=*&order=deleted_at.desc&limit=${limit}`)).json(); },
    // ---------- 장소 메모와 좋아요 (2026-12-04) ----------
    // target: 'r:제보번호'(무단투기·비공식 배출·쓰레기통 장소), 'o:배출 장소 번호'(공식 배출 장소), 'p:공공 쓰레기통 번호'
    async listMemos(target) { return (await call(`/place_memos?select=*&target=eq.${encodeURIComponent(target)}&hidden_at=is.null&order=created_at.desc&limit=200`)).json(); },
    async getMemo(id) { return (await (await call(`/place_memos?select=*&id=eq.${id}`)).json())[0] || null; },
    // 이 장소에서 가장 큰 익명 번호(가려 둔 메모 포함). anon_no 칸이 없으면(reports.sql 끝을 실행하기 전) 던진다
    async maxAnon(target) { const r = await (await call(`/place_memos?select=anon_no&target=eq.${encodeURIComponent(target)}&anon_no=not.is.null&order=anon_no.desc&limit=1`)).json(); return r[0]?.anon_no || 0; },
    async addMemo(row) { const res = await call('/place_memos?select=*', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify(row) }); return (await res.json())[0]; },
    async updateMemo(id, fields) { const res = await call(`/place_memos?id=eq.${id}&select=*`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify(fields) }); return (await res.json())[0] || null; },
    async removeMemo(id) { await call(`/place_memos?id=eq.${id}`, { method: 'DELETE' }); },
    // 마이페이지의 "내 장소 메모"(2026-12-04): 내가 쓴 메모 전부(가려진 것 포함), 새 순
    // 신고로 가려 둔 메모(30일 규칙, 하루 일)
    async hiddenMemos() { return (await call('/place_memos?select=*&hidden_at=not.is.null&limit=500')).json(); },
    async memosBy(userId) { return (await call(`/place_memos?select=*&author_id=eq.${userId}&order=created_at.desc&limit=200`)).json(); },
    async memosSince(userId, since) { return (await call(`/place_memos?select=id&author_id=eq.${userId}&created_at=gte.${encodeURIComponent(since)}`)).json(); },
    async likesFor(memoIds) { if (!memoIds.length) return []; return (await call(`/memo_likes?select=memo_id,user_id&memo_id=in.(${memoIds.join(',')})`)).json(); },
    // 한 사람이 하루에 누른 좋아요 수(2026-12-04 점검: 횟수 한도)
    async likesSince(userId, since) { return (await call(`/memo_likes?select=memo_id&user_id=eq.${userId}&created_at=gte.${encodeURIComponent(since)}`)).json(); },
    async like(memoId, userId, on) {
      if (on) { await call('/memo_likes', { method: 'POST', headers: { prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify({ memo_id: memoId, user_id: userId }) }); return; }
      await call(`/memo_likes?memo_id=eq.${memoId}&user_id=eq.${userId}`, { method: 'DELETE' });
    },
    async listByAuthor(userId) {
      const res = await call(`/reports?select=*&author_id=eq.${encodeURIComponent(userId)}&order=requested_datetime.desc&limit=500`);
      return res.json();
    },
    // 제보 한 줄을 지운다.
    async remove(id) {
      await call(`/reports?service_request_id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    // 보관함의 사진 하나를 지운다. 이미 없으면 그대로 둔다.
    async removePhoto(path, original = false) {
      const res = await fetch(`${storage}/object/${original ? ORIGINALS : BUCKET}/${path}`, { method: 'DELETE', headers: { apikey: secret } });
      if (!res.ok && res.status !== 404 && res.status !== 400) throw new Error(`보관함이 ${res.status}로 답했다: ${(await res.text()).slice(0, 200)}`);
    },
    // 계정을 지운다(탈퇴). 표의 연결 규칙에 따라 별명 줄은 함께 지워지고, 제보의 작성자 칸은 비워진다.
    async removeUser(userId) {
      const res = await fetch(`${root}/auth/v1/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE', headers: { apikey: secret, authorization: `Bearer ${secret}` } });
      if (!res.ok && res.status !== 404) throw new Error(`로그인 기능이 ${res.status}로 답했다: ${(await res.text()).slice(0, 200)}`);
    },
    // 화면이 보낸 입장권(로그인한 사람의 액세스 토큰)을 Supabase 로그인 기능에 보내 누구인지 묻는다.
    // 맞으면 { id, nickname }, 틀리거나 기한이 지났으면 null. Supabase 문서(JWTs): /auth/v1/user가 200이면 맞는 입장권이다.
    async whoIs(token) {
      const res = await fetch(`${root}/auth/v1/user`, { headers: { apikey: secret, authorization: `Bearer ${token}` } });
      if (res.status === 401 || res.status === 403) return null;
      if (!res.ok) throw new Error(`로그인 기능이 ${res.status}로 답했다: ${(await res.text()).slice(0, 200)}`);
      const user = await res.json();
      // provider: 로그인한 회사(custom:kakao → kakao). 마이페이지의 '로그인' 칸에 쓴다
      const prov = String(user?.app_metadata?.provider || '').replace(/^custom:/, '') || null;
      return user?.id ? { id: user.id, nickname: user.user_metadata?.name || user.user_metadata?.full_name || null, provider: prov } : null;
    },
    // ---------- 문의와 삭제 요청 (inquiries, inquiry_messages) ----------
    async addInquiry(row) {
      const res = await call('/inquiries?select=*', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify(row) });
      return (await res.json())[0];
    },
    async getInquiry(id) {
      const res = await call(`/inquiries?select=*&id=eq.${encodeURIComponent(id)}`);
      return (await res.json())[0] || null;
    },
    async updateInquiry(id, fields) {
      const res = await call(`/inquiries?select=*&id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify(fields) });
      return (await res.json())[0] || null;
    },
    // 칸의 값이 같은 줄을 찾는다. where는 { 칸: 값 }이고 값이 null이면 "비어 있음"으로 찾는다. 받은 순서의 거꾸로.
    async findInquiries(where, limit = 300) {
      const q = Object.entries(where).map(([k, v]) => `${k}=${v === null ? 'is.null' : 'eq.' + encodeURIComponent(v)}`).join('&');
      const res = await call(`/inquiries?select=*&${q}&order=created_at.desc&limit=${limit}`);
      return res.json();
    },
    // 칸의 값이 같은 줄 가운데 sinceIso 뒤에 받은 것의 수 (하루 한도를 셀 때 쓴다).
    async countInquiries(where, sinceIso) {
      const q = Object.entries(where).map(([k, v]) => `${k}=eq.${encodeURIComponent(v)}`).join('&');
      const res = await call(`/inquiries?select=id&${q}&created_at=gte.${encodeURIComponent(sinceIso)}`, { headers: { prefer: 'count=exact', range: '0-0' } });
      return Number((res.headers.get('content-range') || '').split('/')[1] || 0);
    },
    async addMessage(row) {
      const res = await call('/inquiry_messages?select=*', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify(row) });
      return (await res.json())[0];
    },
    async messages(inquiryId) {
      const res = await call(`/inquiry_messages?select=*&inquiry_id=eq.${encodeURIComponent(inquiryId)}&order=created_at.asc`);
      return res.json();
    },
    // 답하거나 판단한 지 beforeIso보다 오래된 문의를 센다(dry=true) 또는 글과 함께 지운다.
    async purgeInquiries(beforeIso, dry = false) {
      const q = `status=in.(answered,decided)&answered_at=lt.${encodeURIComponent(beforeIso)}`;
      if (dry) {
        const res = await call(`/inquiries?select=id&${q}`, { headers: { prefer: 'count=exact', range: '0-0' } });
        return Number((res.headers.get('content-range') || '').split('/')[1] || 0);
      }
      const res = await call(`/inquiries?${q}`, { method: 'DELETE', headers: { prefer: 'return=representation' } });
      return (await res.json()).length;
    },
    // ---------- 제보 검사 (work_log, reports.review) ----------
    async addWork(row) {
      const res = await call('/work_log?select=*', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify(row) });
      return (await res.json())[0];
    },
    async voidWork(id) { await call(`/work_log?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ void: true }) }); },
    async workFor(reportId) { return (await call(`/work_log?select=*&report_id=eq.${encodeURIComponent(reportId)}&order=created_at.asc`)).json(); },
    async countWork({ since, ai }) {
      const q = `/work_log?select=id&created_at=gte.${encodeURIComponent(since)}${ai ? '&actor=in.(inspector,supervisor,privacy_a,privacy_b,scene,locator,matcher)' : ''}`;
      const res = await call(q, { headers: { prefer: 'count=exact', range: '0-0' } });
      return Number((res.headers.get('content-range') || '').split('/')[1] || 0);
    },
    // since 뒤에 예비 AI(Gemini)가 대신 답한 횟수. 작업 기록의 모델 이름으로 센다
    async fallbackSince(since) {
      const res = await call(`/work_log?select=id&created_at=gte.${encodeURIComponent(since)}&model=like.gemini*`, { headers: { prefer: 'count=exact', range: '0-0' } });
      return Number((res.headers.get('content-range') || '').split('/')[1] || 0);
    },
    async workCostSince(since) {
      const rows = await (await call(`/work_log?select=cost&created_at=gte.${encodeURIComponent(since)}&cost=not.is.null`)).json();
      return rows.reduce((s, r) => s + Number(r.cost || 0), 0);
    },
    // 없어졌다는 알림이 하나라도 있는, 아직 지도에 있는 쓰레기통
    async listGone() { return (await call('/reports?select=*&service_code=eq.litter_bin&status=eq.open&gone_count=gt.0&order=gone_last_at.desc&limit=200')).json(); },
    async listByReview(states, limit = 200) {
      // 제보한 분이 취소한 것(status closed)은 검사·확인 대기에서 뺀다(2026-12-04)
      return (await call(`/reports?select=*&review=in.(${states.join(',')})&status=eq.open&order=requested_datetime.asc&limit=${limit}`)).json();
    },
    // 보관함의 사진을 AI에 보낼 꼴(base64)로 읽는다
    async photoBase64(path) {
      const res = await fetch(`${storage}/object/${BUCKET}/${path}`, { headers: { apikey: secret } });
      if (!res.ok) return null;
      const buf = new Uint8Array(await res.arrayBuffer());
      let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(s);
    },
    // 담당자가 고쳐 놓은 배출 장소의 좌표. 표가 아직 없으면 빈 목록이다.
    async overrides() {
      const res = await fetch(`${rest}/place_overrides?select=place_id,lat,long`, { headers });
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`저장소가 ${res.status}로 답했다: ${(await res.text()).slice(0, 200)}`);
      return res.json();
    },
  };
}

const memory = [];
const memoryPhotos = new Map();
const memoryProfiles = new Map();
function memoryStore() {
  return {
    kind: 'memory',
    async add(row) {
      const old = memory.find(r => r.service_request_id === row.service_request_id);
      if (old) return { row: old, created: false };
      const saved = { status: 'open', requested_datetime: new Date().toISOString(), ...row };
      memory.unshift(saved);
      return { row: saved, created: true };
    },
    async get(id) { return memory.find(r => r.service_request_id === id) || null; },
    async list(limit = 200) { return memory.filter(r => PUBLIC_KINDS.includes(r.service_code)).slice(0, limit); },
    async countSince(senderHash, sinceIso) { return memory.filter(r => r.sender_hash === senderHash && r.requested_datetime >= sinceIso).length; },
    async update(id, fields) { const r = memory.find(x => x.service_request_id === id); if (r) Object.assign(r, fields); return r || null; },
    async putPhoto(id, bytes, original = false) { const path = `reports/${id}.jpg`; memoryPhotos.set((original ? 'original:' : '') + path, bytes); return path; },
    async photo(path) { return { bytes: memoryPhotos.get(path) }; },
    async addBinFlag(row) { const r = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row }; memoryBinFlags.push(r); return r; },
    async binFlags() { return memoryBinFlags.slice(); },
    async overrides() { return []; },
    // 임시 저장에는 진짜 로그인 기능이 없다. 시험할 수 있게 "memory:이름" 꼴의 입장권만 그 이름의 계정으로 받아 준다.
    // 이 길은 임시 저장에만 있다. Supabase에 쓰는 서버(올릴 때 쓰는 서버 포함)에서는 열리지 않는다.
    async whoIs(token) { const m = /^memory:([a-z0-9-]{1,40})$/.exec(token || ''); return m ? { id: 'memory-' + m[1], nickname: null, provider: 'kakao' } : null; },
    async profile(userId) { return memoryProfiles.get(userId) || null; },
    async saveProfile(row) {
      for (const p of memoryProfiles.values()) if (p.user_id !== row.user_id && p.nickname.toLowerCase() === row.nickname.toLowerCase()) return { taken: true };
      const saved = { ...(memoryProfiles.get(row.user_id) || {}), ...row };
      memoryProfiles.set(row.user_id, saved); return { row: saved };
    },
    async nicknames(ids) { return Object.fromEntries(ids.filter(id => memoryProfiles.has(id)).map(id => [id, memoryProfiles.get(id).nickname])); },
    async listByAuthor(userId) { return memory.filter(r => r.author_id === userId); },
    async listCleanups() { return memory.filter(r => r.service_code === 'cleanup'); },
    async addDeletion(row) { memoryDeletions.unshift({ id: crypto.randomUUID(), deleted_at: new Date().toISOString(), ...row }); },
    async listDeletions(limit = 200) { return memoryDeletions.slice(0, limit); },
    async listMemos(target) { return memoryMemos.filter(m => m.target === target && !m.hidden_at).slice().sort((x, y) => y.created_at.localeCompare(x.created_at)); },
    async getMemo(id) { return memoryMemos.find(m => m.id === id) || null; },
    async maxAnon(target) { return memoryMemos.filter(m => m.target === target && m.anon_no).reduce((n, m) => Math.max(n, m.anon_no), 0); },
    async addMemo(row) { const m = { id: crypto.randomUUID(), created_at: new Date().toISOString(), hidden_at: null, ...row }; memoryMemos.push(m); return { ...m }; },
    async updateMemo(id, fields) { const m = memoryMemos.find(x => x.id === id); if (m) Object.assign(m, fields); return m ? { ...m } : null; },
    async removeMemo(id) { const i = memoryMemos.findIndex(m => m.id === id); if (i >= 0) memoryMemos.splice(i, 1); for (let j = memoryLikes.length - 1; j >= 0; j--) if (memoryLikes[j].memo_id === id) memoryLikes.splice(j, 1); },
    async hiddenMemos() { return memoryMemos.filter(m => m.hidden_at).map(m => ({ ...m })); },
    async memosBy(userId) { return memoryMemos.filter(m => m.author_id === userId).slice().sort((x, y) => y.created_at.localeCompare(x.created_at)); },
    async memosSince(userId, since) { return memoryMemos.filter(m => m.author_id === userId && m.created_at >= since); },
    async likesFor(ids) { return memoryLikes.filter(l => ids.includes(l.memo_id)); },
    async likesSince(userId, since) { return memoryLikes.filter(l => l.user_id === userId && (l.created_at || '') >= since); },
    async like(memoId, userId, on) { const i = memoryLikes.findIndex(l => l.memo_id === memoId && l.user_id === userId); if (on && i < 0) memoryLikes.push({ memo_id: memoId, user_id: userId, created_at: new Date().toISOString() }); if (!on && i >= 0) memoryLikes.splice(i, 1); },
    // 표의 연결 규칙(on delete set null / cascade)을 흉내 낸다.
    async remove(id) { const i = memory.findIndex(r => r.service_request_id === id); if (i >= 0) memory.splice(i, 1); memoryInq.forEach(q => { if (q.report_id === id) q.report_id = null; }); },
    async removePhoto(path, original = false) { memoryPhotos.delete((original ? 'original:' : '') + path); },
    async removeUser(userId) {
      memoryProfiles.delete(userId); memory.forEach(r => { if (r.author_id === userId) r.author_id = null; });
      for (let i = memoryInq.length - 1; i >= 0; i--) if (memoryInq[i].author_id === userId) { dropMessages(memoryInq[i].id); memoryInq.splice(i, 1); }
      memoryInq.forEach(q => { if (q.report_author_id === userId) q.report_author_id = null; });
    },
    async addInquiry(row) { const now = new Date().toISOString(); const saved = { id: crypto.randomUUID(), status: 'waiting', created_at: now, updated_at: now, user_unread: false, author_unread: false, answered_at: null, decision: null, ...row }; memoryInq.unshift(saved); return { ...saved }; },
    async getInquiry(id) { const q = memoryInq.find(x => x.id === id); return q ? { ...q } : null; },
    async updateInquiry(id, fields) { const q = memoryInq.find(x => x.id === id); if (q) Object.assign(q, fields); return q ? { ...q } : null; },
    async findInquiries(where, limit = 300) { return memoryInq.filter(q => Object.entries(where).every(([k, v]) => (q[k] ?? null) === v)).slice(0, limit).map(q => ({ ...q })); },
    async countInquiries(where, sinceIso) { return memoryInq.filter(q => Object.entries(where).every(([k, v]) => q[k] === v) && q.created_at >= sinceIso).length; },
    async addMessage(row) { const saved = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row }; memoryMsg.push(saved); return saved; },
    async messages(inquiryId) { return memoryMsg.filter(m => m.inquiry_id === inquiryId); },
    async addWork(row) { const saved = { id: crypto.randomUUID(), created_at: new Date().toISOString(), void: false, ...row }; memoryWork.push(saved); return saved; },
    async voidWork(id) { const w = memoryWork.find(x => x.id === id); if (w) w.void = true; },
    async workFor(reportId) { return memoryWork.filter(w => w.report_id === reportId); },
    async countWork({ since, ai }) { return memoryWork.filter(w => w.created_at >= since && (!ai || ['inspector', 'supervisor', 'privacy_a', 'privacy_b', 'scene', 'locator', 'matcher'].includes(w.actor))).length; },
    async fallbackSince(since) { return memoryWork.filter(w => w.created_at >= since && String(w.model || '').startsWith('gemini')).length; },
    async workCostSince(since) { return memoryWork.filter(w => w.created_at >= since).reduce((s, w) => s + Number(w.cost || 0), 0); },
    async listByReview(states) { return memory.filter(r => states.includes(r.review) && r.status === 'open').slice().reverse(); },
    async listGone() { return memory.filter(r => r.service_code === 'litter_bin' && r.status === 'open' && (r.gone_count ?? 0) > 0); },
    async photoBase64(path) { const b = memoryPhotos.get(path); return b ? Buffer.from(b).toString('base64') : null; },
    async purgeInquiries(beforeIso, dry = false) {
      const old = memoryInq.filter(q => ['answered', 'decided'].includes(q.status) && q.answered_at && q.answered_at < beforeIso);
      if (!dry) old.forEach(q => { dropMessages(q.id); memoryInq.splice(memoryInq.indexOf(q), 1); });
      return old.length;
    },
  };
}
const memoryInq = [], memoryMsg = [], memoryWork = [], memoryDeletions = [], memoryMemos = [], memoryLikes = [];
const memoryBinFlags = [];   // 임시 저장의 공개 자료 쓰레기통 알림
function dropMessages(inquiryId) { for (let i = memoryMsg.length - 1; i >= 0; i--) if (memoryMsg[i].inquiry_id === inquiryId) memoryMsg.splice(i, 1); }

export function openStore(env) {
  if (env.SUPABASE_URL && env.SUPABASE_SECRET_KEY) return supabaseStore(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY);
  // 임시 저장은 가짜 입장권(memory:이름)을 받으므로, 내 PC의 dev.mjs가 허락할 때만 쓴다. 인터넷에 올린 서버에서 설정이 빠져도 여기로 넘어오지 않는다.
  if (env.ALLOW_MEMORY_STORE === 'on') return memoryStore();
  throw new Error('저장소 설정이 없다');
}
