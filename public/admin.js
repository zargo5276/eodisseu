// admin.html의 화면 코드. 보안 설정(_headers의 script-src)이 HTML 안에 적은 코드를 막으므로 이 파일로 옮겼다(2026-12-07). HTML 안에 <script>…</script>나 onclick= 같은 코드를 다시 쓰지 않는다.
(async function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const A = window.EodisseuAccount;
  const day = iso => new Date(iso).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
  const KIND = { dumping: '무단투기 장소', unofficial_spot: '비공식 배출 장소', litter_bin: '쓰레기통 장소', cleanup: '치워졌다는 제보' };   // 주민 화면의 이름과 같다
  const BIN_KIND = { general: '일반쓰레기', recycle: '재활용', both: '일반쓰레기와 재활용', unclear: '알 수 없음' };
  const WHO = { user: '문의한 분', operator: '운영자', requester: '삭제를 요청한 분', author: '제보한 분의 이유' };
  const result = window.__result = { ready: false };
  let selected = null;

  function dueText(iso) {
    const left = Math.ceil((new Date(iso) - Date.now()) / 864e5);
    if (left < 0) return { text: `기한 ${-left}일 넘김`, cls: 'over' };
    return { text: left === 0 ? '오늘까지' : `${left}일 남음`, cls: left <= 2 ? 'near' : '' };
  }
  // 고쳐 적기 시작하면 앞의 오류 글을 지운다
  $('detail').addEventListener('input', () => document.querySelectorAll('#detail .err').forEach(e => { e.hidden = true; }));
  // 두 번 눌러야 되는 단추. 되돌릴 수 없는 일(지우기)에 쓴다. 브라우저의 확인 창은 쓰지 않는다.
  function twoStep(btn, label, run) {
    let armed = false, timer = 0;
    btn.addEventListener('click', async () => {
      if (!armed) { armed = true; btn.textContent = '한 번 더 누르면 ' + label; timer = setTimeout(() => { armed = false; btn.textContent = btn.dataset.label; }, 4000); return; }
      clearTimeout(timer); armed = false; btn.textContent = btn.dataset.label; await run();
    });
  }

  async function showGate() {
    $('app').hidden = true; $('gate').hidden = false;
    if (!A.signedIn()) { $('gateTitle').textContent = '운영자 로그인'; $('gateText').textContent = '운영자로 등록한 카카오 계정으로 로그인하세요.'; $('btnLogin').hidden = false; $('btnLogout').hidden = true; $('who').textContent = ''; return; }
    const r = await A.api('/api/admin/me');
    if (r.ok && r.body.admin) return showApp();
    $('btnLogin').hidden = true; $('btnLogout').hidden = false;
    $('gateTitle').textContent = '운영자로 등록되지 않은 계정입니다';
    // 운영자를 처음 등록할 때 쓰는 안내. 로그인한 본인의 계정 번호만 보인다.
    $('gateText').innerHTML = r.ok
      ? `이 계정을 운영자로 쓰려면 아래 계정 번호를 서버 설정에 적고 서버를 다시 켜세요. 이 PC에서는 <span class="mono">~/.config/eodisseu/admin-ids.txt</span>, 인터넷에 올린 뒤에는 Cloudflare의 <span class="mono">ADMIN_USER_IDS</span>입니다.<br><br>계정 번호: <span class="mono" id="myId">${esc(r.body.id)}</span>`
      : '확인하지 못했습니다. 잠시 뒤 다시 열어 주세요.';
    result.gate = r.ok ? 'not-admin' : 'error';
  }

  async function showApp() {
    $('gate').hidden = true; $('app').hidden = false;
    $('who').textContent = A.profile() ? `${A.profile().nickname}(운영자)` : '운영자';
    await loadQueue();
  }

  // ---------- 제보 확인 ----------
  const TAG = { needs_human: '<span class="tag need">사람 확인 필요</span>', ai_passed: '<span class="tag pass">AI 통과</span>', pending: '<span class="tag wait">검사 대기</span>' };
  const AMOUNT = { none: '없음', small: '적음', medium: '보통', large: '많음' };
  const yn = (v, y, n) => v ? y : n;
  // 쓰레기통 제보는 담당 AI의 답이 다른 꼴이다(공공 쓰레기통이 보이는가, 보이는 종류)
  const aiLine = s => s && 'bin_present' in s ? `공공 쓰레기통 ${yn(s.bin_present, '보임', '안 보임')} · 보이는 종류 ${esc(BIN_KIND[s.bin_seen] || s.bin_seen)} · 얼굴 ${yn(s.visible_face, '보임', '없음')} · 번호판 ${yn(s.readable_plate, '보임', '없음')} · 메모 개인정보 ${yn(s.memo_personal_info, '있음', '없음')}` : s ? `쓰레기 ${yn(s.trash_present, '있음', '없음')} · 양 ${esc(AMOUNT[s.amount] || s.amount)} · 종류와 ${yn(s.matches_report_kind, '맞음', '안 맞음')} · 얼굴 ${yn(s.visible_face, '보임', '없음')} · 번호판 ${yn(s.readable_plate, '보임', '없음')} · 메모 개인정보 ${yn(s.memo_personal_info, '있음', '없음')}` : '아직 없음';
  async function loadReviews() {
    const r = await A.api('/api/admin/reviews');
    if (!r.ok) { $('reviews').innerHTML = '<p class="err">불러오지 못했습니다.</p>'; return; }
    const { items, aiToday, aiLimit, costToday, fake, fallbackToday } = r.body;
    // Claude가 한도나 과부하로 거절해 예비 AI(Gemini)가 대신 답한 날에는 위에 알린다. 검사하는 모델이 하나라 검사가 약해진 날이다
    $('runMsg').textContent = fallbackToday ? `오늘 Claude가 거절해 예비 AI(Gemini)가 ${fallbackToday}번 대신 답했습니다. 그 제보는 더 꼼꼼히 봐 주세요.` : $('runMsg').textContent;
    $('rvTitle').textContent = `제보 확인 ${items.length}건`;
    $('aiInfo').textContent = `오늘 AI 호출 ${aiToday} / ${aiLimit}번 · 약 ${Number(costToday || 0).toFixed(3)}달러${fake ? ' · 가짜 AI(시험)' : ''}`;
    const waitN = items.filter(x => x.review === 'pending').length;
    $('btnRun').textContent = `AI 검사 돌리기 (검사 대기 ${waitN}건)`;
    $('btnRun').disabled = waitN === 0;
    $('reviews').innerHTML = items.length ? '' : '<p class="meta">확인할 제보가 없습니다.</p>';
    for (const x of items) {
      const d = dueText(x.due);
      const el = document.createElement('button'); el.type = 'button'; el.className = 'row'; el.dataset.rid = x.id;
      const why = x.review === 'needs_human' ? (x.appeal ? '제보한 분이 다시 봐 달라고 했습니다' : (x.handoff || '')) : x.review === 'ai_passed' ? aiLine(x.inspector) : '아직 AI가 보지 않았습니다';
      el.innerHTML = `<div class="l1"><b>${TAG[x.review]}${esc(KIND[x.code] || x.code)}</b><span class="due ${d.cls}">${esc(d.text)}</span></div><div class="meta">${esc(x.nickname || '닉네임 없음')} · ${esc(day(x.requested))} 받음${x.memo ? ' · "' + esc(x.memo.slice(0, 30)) + '"' : ''}</div><div class="first">${esc(why)}</div>`;
      el.addEventListener('click', () => openReview(x.id));
      $('reviews').append(el);
    }
    result.reviews = items.length;
  }
  $('btnRun').addEventListener('click', async () => {
    $('btnRun').disabled = true; $('runMsg').textContent = 'AI가 검사하는 중입니다. 한 건에 10초에서 1분쯤 걸립니다.';
    const r = await A.api('/api/admin/reviews/run', { method: 'POST' }).catch(() => null);
    if (!r || !r.ok) { $('runMsg').textContent = '검사를 돌리지 못했습니다. 잠시 뒤 다시 눌러 주세요.'; $('btnRun').disabled = false; return; }
    const c = st => r.body.results.filter(x => x.state === st).length;
    $('runMsg').textContent = r.body.results.length ? `검사한 제보 ${r.body.results.length}건: AI 통과 ${c('ai_passed')}건, 사람 확인 필요 ${c('needs_human')}건${c('limit') ? ', 오늘 호출 한도에 닿아 멈췄습니다' : ''}` : '검사 대기 제보가 없습니다.';
    result.run = r.body.results;
    await loadReviews();
  });
  const STEP = { op_view: '운영자가 열어 봄', judge_cleanup: '치워짐 판정', cleanup_decide: '세 답 견주기', cleaned: '치워짐', hide_op: '운영자가 숨김', unhide_op: '운영자가 다시 보이게', close_op: '운영자가 지도에서 내림', match: '같은 곳 견주기', group_head: '대표 제보가 됨', ungroup: '묶기 풀기', locate: '가릴 곳 표시', boxes: '네모 거르기', redact: '사진 일부 가림', program_check: '형식 검사', privacy: '개인정보 찾기', scene: '현장 읽기', judge: '갈린 것 판정', decide: '답 견주기', inspect: '살피기', supervise: '검사', ai_passed: 'AI 통과', handoff: '사람에게 넘김', approve: '승인', reject: '반려', appeal: '다시 봐 달라는 요청', photo_dropped: '사진 지움', still: '제보한 분이 아직 그대로라고 알림' };
  // 새 흐름(2026-12-03 밤)의 표시. 개인정보 검사 담당 둘과 총괄이 답한 개인정보 네 항목을 한 줄로
  const PV = { visible_face: '얼굴', readable_plate: '번호판', other_identifier: '문패·우편물', memo_personal_info: '메모 개인정보' };
  const pvLine = v => v ? Object.entries(PV).map(([k, n]) => `${n} ${v[k] ? '있음' : '없음'}`).join(' · ') : '답 없음';
  const sceneLine = v => !v ? '답 없음' : 'bin_present' in v ? `공공 쓰레기통 ${yn(v.bin_present, '보임', '안 보임')} · 보이는 종류 ${esc(BIN_KIND[v.bin_seen] || v.bin_seen)}` : `쓰레기 ${yn(v.trash_present, '있음', '없음')} · 양 ${esc(AMOUNT[v.amount] || v.amount)} · 종류와 ${yn(v.matches_report_kind, '맞음', '안 맞음')}`;
  const splitBox = sm => {
    const row = (name, v, line) => `<b>${name}</b> ${line}${v && v.reason ? '<br><span class="meta">' + esc(v.reason) + '</span>' : ''}`;
    // 둘째 개인정보 검사 담당은 2026-12-04부터 기본으로 끔(PRIVACY_SECOND). 그 답이 없는 제보에는 둘째 줄과 "갈림" 줄을 그리지 않는다
    const two = Boolean(sm.privacyB);
    const gap = !two ? '' : sm.disputed.length ? `<b>갈린 항목</b> ${esc(sm.disputed.map(k => PV[k]).join(', '))}` : '<b>두 개인정보 검사 담당의 답이 같아 총괄을 부르지 않았습니다</b>';
    const warn = sm.overruled.length ? `<br><b style="color:#b3261e">확인해 주세요</b> 개인정보 검사 담당 하나가 ${esc(sm.overruled.map(k => PV[k]).join(', '))}이(가) 있다고 했고 총괄은 없다고 했습니다. 승인 전에 사진을 한 번 더 봐 주세요.` : '';
    return [row('개인정보 검사 담당', sm.privacyA, esc(pvLine(sm.privacyA))), two ? row('둘째 개인정보 검사 담당', sm.privacyB, esc(pvLine(sm.privacyB))) : '', gap + warn,
      sm.judge ? row('총괄 AI의 판정', sm.judge, esc(pvLine(sm.judge))) : '', row('현장 담당', sm.scene, sceneLine(sm.scene)),
      sm.memoPhone ? `<b>프로그램</b> 메모에서 ${esc((sm.memoFound && sm.memoFound.length ? sm.memoFound : ['전화번호']).join(', '))} 꼴을 찾았습니다` : '', sm.handoff ? '<b>사람에게 넘긴 이유</b> ' + esc(sm.handoff) : ''].filter(Boolean).join('<br>');
  };
  const ACTOR = { matcher: '같은 곳 확인 AI', locator: '가릴 곳 표시 AI', program: '프로그램', privacy_a: '개인정보 검사 담당', privacy_b: '둘째 개인정보 검사 담당', scene: '현장 담당', inspector: '담당 AI', supervisor: '총괄 AI', operator: '운영자', author: '제보한 분' };
  // ---------- 같은 곳 제보 (3번 조각) ----------
  // 검사 화면의 칸: 50m 안에 먼저 들어온 같은 종류의 제보를 사진과 함께 보이고, 같은 곳 확인 AI의 답을 붙인다.
  // AI가 "같은 자리"라고 한 후보가 있으면 그것을 미리 골라 둔다. 묶는 것은 운영자가 승인할 때다.
  const PLACE = { same: '같은 자리', different: '다른 자리', unsure: '모르겠다' };
  // 치워졌다는 제보: 처음 제보 사진(왼쪽)과 치운 뒤 사진(오른쪽), 현장 담당·같은 곳 확인 담당·총괄의 답. 승인하면 처음 제보가 지도에서 내려간다
  function cleanupBox(t, sm) {
    const yn = { yes: '치워졌다', no: '아직 남았다', unsure: '모르겠다' };
    return `<div class="ai"><b>치워졌다는 곳</b> ${t ? esc(KIND[t.code] || t.code) + ' · ' + esc(day(t.requested)) + ' 제보' + (t.memo ? ' · "' + esc(t.memo.slice(0, 40)) + '"' : '') + (t.status !== 'open' ? ' · 이미 지도에서 내려감' : '') : '찾지 못함'}
      <span style="display:flex;gap:6px;margin-top:6px">${t && t.has_photo ? `<img data-before="${esc(t.id)}" alt="처음 제보의 사진" style="width:48%;border-radius:6px;border:1px solid var(--line)">` : '<span class="meta" style="width:48%">처음 사진 없음</span>'}<img data-after alt="치운 뒤 사진" style="width:48%;border-radius:6px;border:1px solid var(--line)"></span>
      <br><b>현장 담당</b> ${sm.scene ? (sm.scene.trash_present ? '쓰레기가 남아 보임' : '쓰레기가 보이지 않음') + '<br><span class="meta">' + esc(sm.scene.reason || '') + '</span>' : '답 없음'}
      <br><b>같은 곳 확인 담당</b> ${sm.match ? PLACE[sm.match.same_place] + '<br><span class="meta">' + esc(sm.match.reason || '') + '</span>' : '답 없음'}
      <br><b>총괄</b> ${sm.judge ? PLACE[sm.judge.same_place] + ', ' + yn[sm.judge.cleaned] + '<br><span class="meta">' + esc(sm.judge.reason || '') + '</span>' : '답 없음'}
      ${sm.handoff ? '<br><b>사람에게 넘긴 이유</b> ' + esc(sm.handoff) : ''}<p class="meta" style="margin-top:6px">승인하면 처음 제보(같은 곳으로 묶인 제보까지)가 지도에서 내려갑니다. 반려하면 그대로 남습니다.</p></div>`;
  }
  function sameBox(nearby, matches) {
    if (!nearby.length) return '';
    const pick = (nearby.find(c => matches.some(m => m.candidate === c.id && m.same_place === 'same')) || {}).id;
    const one = c => {
      const m = matches.find(x => x.candidate === c.id);
      const ai = !m ? 'AI가 견주지 않았습니다' : m.skipped ? m.skipped : m.why || m.error ? 'AI가 답하지 못했습니다' : `AI: <b>${PLACE[m.same_place] || m.same_place}</b>${m.same_place === 'same' ? (m.pile_changed ? ' · 더미가 달라졌습니다' : ' · 더미도 같아 보입니다') : ''}<br><span class="meta">${esc(m.reason || '')}</span>`;
      return `<label class="opt" style="align-items:flex-start"><input type="radio" name="same" value="${esc(c.id)}" ${c.id === pick ? 'checked' : ''}><span>${esc(c.meters)}m 떨어진 제보 · ${esc(day(c.requested))} 받음${c.review !== 'approved' ? ' · 아직 승인 전' : ''}에 묶기<br>${ai}
        <span style="display:flex;gap:6px;margin-top:6px">${c.has_photo ? `<img data-cand="${esc(c.id)}" alt="먼저 들어온 제보의 사진" style="width:48%;border-radius:6px;border:1px solid var(--line)">` : '<span class="meta" style="width:48%">사진 없음</span>'}<img data-self alt="이 제보의 사진" style="width:48%;border-radius:6px;border:1px solid var(--line)"></span></span></label>`;
    };
    return `<h3>같은 곳일 수 있는 제보 ${nearby.length}건</h3><p class="meta">50m 안에 먼저 들어온 같은 종류의 제보입니다. 왼쪽이 먼저 들어온 제보, 오른쪽이 이 제보입니다. 같은 자리면 묶어서 승인하세요. 묶으면 지도에는 먼저 들어온 제보의 표시 하나에 "같은 곳 제보 N건"으로 보이고, 이 제보의 사진과 메모는 공개되지 않습니다.</p>`
      + nearby.map(one).join('') + `<label class="opt"><input type="radio" name="same" value="" ${pick ? '' : 'checked'}>묶지 않고 따로 올리기</label>`;
  }
  // ---------- 제보 내역 (2026-12-03 늦은 밤) ----------
  // 모든 제보를 일자별(받은 날, 한국 날짜) 또는 지역별(리·동)로 묶어 보인다. 리·동 이름은 지도 창구(map.js)가 카카오에 그때그때 물어 보이기만 한다.
  // 운영자 권한: 즉시 숨기기/다시 보이게, 지도에서 내리기(치워진 것으로 처리, 줄과 사진은 남음), 강제 삭제(줄과 사진을 지움, 되돌릴 수 없음)
  const STATUS = r => r.code === 'cleanup' ? ({ pending: '검사 대기', ai_passed: 'AI 통과', needs_human: '사람 확인 필요', approved: '승인함(지도에서 내림)', rejected: '반려함' }[r.review] || r.review) : r.status !== 'open' ? '지도에서 내림' : r.hidden ? '숨김' : r.review !== 'approved' ? ({ pending: '검사 대기', ai_passed: 'AI 통과', needs_human: '사람 확인 필요', rejected: '반려' }[r.review] || r.review) : '지도에 보임';
  const kday = iso => new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
  async function openHistory(by) {
    selected = null;
    $('detail').innerHTML = '<h2>제보 내역</h2><p class="meta">불러오는 중입니다.</p>';
    const r = await A.api('/api/admin/history');
    if (!r.ok) { $('detail').innerHTML = '<p class="err">불러오지 못했습니다.</p>'; return; }
    // 치워졌다는 제보는 원래 제보의 바로 아래 줄로 붙인다. 원래 제보가 없으면(예전에 지워짐) 받은 날대로 따로 보인다
    const all = r.body.items, kidsOf = new Map();
    for (const x of all) if (x.code === 'cleanup' && x.target_id) (kidsOf.get(x.target_id) || kidsOf.set(x.target_id, []).get(x.target_id)).push(x);
    const items = all.filter(x => !(x.code === 'cleanup' && x.target_id)).sort((a, b) => String(b.requested).localeCompare(String(a.requested)));
    let keys;
    if (by === 'area') { try { keys = await EodisseuMap.regions(items.map(x => ({ lat: x.lat, lng: x.long }))); } catch { keys = items.map(() => '알 수 없음'); } }
    else keys = items.map(x => kday(x.requested));
    const groups = new Map(); items.forEach((x, i) => (groups.get(keys[i]) || groups.set(keys[i], []).get(keys[i])).push(x));
    const order = [...groups.keys()].sort((a, b) => by === 'area' ? a.localeCompare(b, 'ko') : b.localeCompare(a));
    const dueTxt = x => x.photo_due ? `<div class="meta">사진은 ${esc(day(x.photo_due))}에 지워집니다</div>` : '';
    const sub = x => `<tr class="sub"><td>${esc(day(x.requested))}</td><td>└ 치워졌다는 제보</td><td>${esc(x.memo.slice(0, 30))}</td><td>${esc(STATUS(x))}${dueTxt(x)}</td><td><span style="display:flex;flex-wrap:wrap;gap:4px">${x.has_photo && ['approved', 'rejected'].includes(x.review) ? `<button class="btn small" type="button" data-op="dropphoto" data-id="${x.id}" data-label="사진 지금 지우기">사진 지금 지우기</button>` : ''} <button class="btn small danger" type="button" data-op="purge" data-id="${x.id}" data-label="강제 삭제">강제 삭제</button></span></td></tr>`;
    const row = x => x.code === 'cleanup' ? sub(x).replace('└ 치워졌다는 제보', '치워졌다는 제보 <span class="meta">(원래 제보는 지워짐)</span>') : rowMain(x) + (kidsOf.get(x.id) || []).map(sub).join('');
    const rowMain = x => `<tr><td>${esc(day(x.requested))}</td><td>${esc(KIND[x.code] || x.code)}${x.same_as ? ' <span class="meta">(같은 곳으로 묶임)</span>' : ''}${x.cleanup_waiting ? ' <b>· 치워졌다는 제보 ' + x.cleanup_waiting + '건</b>' : ''}</td><td>${esc(x.memo.slice(0, 30))}</td><td>${esc(STATUS(x))}${x.status_notes ? `<div class="meta">${esc(x.status_notes)}</div>` : ''}${dueTxt(x)}</td><td><span style="display:flex;flex-wrap:wrap;gap:4px">${x.status === 'open' ? (x.hidden ? `<button class="btn small" type="button" data-op="unhide" data-id="${x.id}">다시 보이게</button>` : `<button class="btn small" type="button" data-op="hide" data-id="${x.id}">즉시 숨기기</button>`) + ` <button class="btn small" type="button" data-op="close" data-id="${x.id}" data-label="지도에서 내리기">지도에서 내리기</button>` : ''} <button class="btn small danger" type="button" data-op="purge" data-id="${x.id}" data-label="강제 삭제">강제 삭제</button></span></td></tr>`;
    $('detail').innerHTML = `<h2>제보 내역 · ${by === 'area' ? '지역별' : '일자별'}</h2><p class="meta">모두 ${items.length}건. 즉시 숨기기는 지도에 "가려 둔 장소"로만 보이게 하고 되돌릴 수 있습니다. 지도에서 내리기는 치워진 것으로 보고 지도에서 빼며 기록은 남습니다. 강제 삭제는 제보와 사진을 지우고 되돌릴 수 없습니다(딸린 치워졌다는 제보도 함께). 치운 뒤 사진은 판단한 날부터 7일, 지도에서 내린 제보의 사진은 내린 날부터 1년이 지나면 프로그램이 지웁니다(줄은 남음).${by === 'area' ? ' 리·동 이름은 카카오에 물어 보이기만 하고 저장하지 않습니다.' : ''}</p>`
      + order.map(k => `<h3>${esc(k)} <span class="meta">${groups.get(k).length}건</span></h3><div class="wrap"><table class="log"><tr><th>받은 날</th><th>종류</th><th>메모</th><th>상태</th><th>운영자</th></tr>${groups.get(k).map(row).join('')}</table></div>`).join('')
      + '<p class="err" id="hiErr" hidden></p><h3>지운 기록</h3><div id="delLog"><p class="meta">불러오는 중입니다.</p></div>';
    loadDeletions();
    const run = async (op, id) => {
      const res = await A.api(`/api/admin/reports/${id}/${op}`, { method: 'POST' });
      if (!res.ok) { $('hiErr').textContent = (res.body && res.body.error) || '저장하지 못했습니다.'; $('hiErr').hidden = false; return; }
      await openHistory(by); result.histOp = op;
    };
    document.querySelectorAll('[data-op]').forEach(b => {
      if (b.dataset.op === 'purge') twoStep(b, '지웁니다(되돌릴 수 없음)', () => run('purge', b.dataset.id));
      else if (b.dataset.op === 'close') twoStep(b, '내립니다', () => run('close', b.dataset.id));
      else if (b.dataset.op === 'dropphoto') twoStep(b, '사진을 지웁니다', () => run('dropphoto', b.dataset.id));
      else b.addEventListener('click', () => run(b.dataset.op, b.dataset.id));
    });
    result.history = { by, n: items.length, groups: order.length }; result.open = 'history';
  }
  // 지운 사실(무엇을, 왜, 누가, 언제)만 보인다. 내용과 사진은 남기지 않았다
  const DEL_WHY = { author: '제보한 분이 지움', op_purge: '운영자가 강제 삭제', takedown: '삭제 요청', target_removed: '원래 제보와 함께', cleanup_7d: '치운 뒤 사진 7일', closed_1y: '내린 제보 사진 1년', op_now: '운영자가 사진만 지움' };
  async function loadDeletions() {
    const r = await A.api('/api/admin/deletions');
    const el = $('delLog'); if (!el) return;
    if (!r.ok) { el.innerHTML = '<p class="err">불러오지 못했습니다.</p>'; return; }
    const xs = r.body.items || [];
    el.innerHTML = r.body.missing ? '<p class="meta">지운 기록 표가 저장소에 아직 없습니다. supabase/reports.sql 끝의 명령을 실행하면 남기 시작합니다.</p>'
      : xs.length ? `<p class="meta">무엇을, 왜, 누가, 언제 지웠는지만 남깁니다. 내용과 사진은 남지 않습니다.</p><div class="wrap"><table class="log"><tr><th>지운 날</th><th>종류</th><th>무엇을</th><th>이유</th></tr>${xs.slice(0, 50).map(d => `<tr><td>${esc(day(d.deleted_at))}</td><td>${esc(KIND[d.service_code] || d.service_code)}</td><td>${d.what === 'photo' ? '사진만' : '제보와 사진'}</td><td>${esc(DEL_WHY[d.why] || d.why)}</td></tr>`).join('')}</table></div>`
      : '<p class="meta">아직 지운 것이 없습니다.</p>';
    result.deletions = xs.length;
  }
  $('btnHistDay').addEventListener('click', () => openHistory('day'));
  $('btnHistArea').addEventListener('click', () => openHistory('area'));

  // ---------- 지자체 공개 자료의 쓰레기통 (2026-12-03) ----------
  async function loadPublicBins() {
    const r = await A.api('/api/admin/public-bins');
    if (!r.ok) { $('pbins').innerHTML = '<p class="err">불러오지 못했습니다.</p>'; return; }
    const items = r.body.items;
    $('pbTitle').textContent = `없어졌다는 공공 쓰레기통 ${items.length}곳`;
    $('pbins').innerHTML = items.length ? '' : '<p class="meta">없어졌다는 알림이 없습니다.</p>';
    for (const x of items) {
      const el = document.createElement('button'); el.type = 'button'; el.className = 'row'; el.dataset.pbid = x.id;
      el.innerHTML = `<div class="l1"><b>공공 쓰레기통 (지자체 자료)</b><span class="due near">없어졌다는 알림 ${x.gone_count}건</span></div><div class="meta">마지막 알림 ${esc(day(x.gone_last_at))}${x.place ? ' · ' + esc(x.place) : ''}</div>`;
      el.addEventListener('click', () => openPublicBin(x));
      $('pbins').append(el);
    }
    result.pbins = items.length;
  }
  function openPublicBin(x) {
    selected = null;
    document.querySelectorAll('.row').forEach(el => { if (el.dataset.pbid === x.id) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current'); });
    $('detail').innerHTML = `<h2>없어졌다는 공공 쓰레기통</h2><p class="meta">지자체가 공개한 자료의 쓰레기통입니다. 없어졌다는 알림 ${x.gone_count}건 (마지막 ${esc(day(x.gone_last_at))})</p>`
      + `<dl class="kv" style="margin-top:8px"><dt>설치 장소</dt><dd>${esc(x.place || '적힌 것 없음')}</dd><dt>자리</dt><dd><a href="https://map.kakao.com/link/map/${encodeURIComponent('공공 쓰레기통')},${x.lat},${x.long}" target="_blank" rel="noopener">지도에서 보기</a> (${Number(x.lat).toFixed(5)}, ${Number(x.long).toFixed(5)})</dd></dl>`
      + '<p class="meta" style="margin-top:8px">원래 자료는 지자체 것이라 고치지 않습니다. 내리면 어디쓰 지도에서만 보이지 않게 되고, 자료를 새로 받아도 다시 뜨지 않습니다.</p>'
      + '<div class="btns"><button class="btn danger" id="pbHide" type="button" data-label="지도에서 내리기">지도에서 내리기</button><button class="btn" id="pbKeep" type="button">그대로 두기 (알림을 비움)</button></div><p class="err" id="pbErr" hidden></p>';
    const done = async what => {
      const res = await A.api(`/api/admin/public-bins/${x.id}/${what}`, { method: 'POST' });
      if (!res.ok) { $('pbErr').textContent = (res.body && res.body.error) || '저장하지 못했습니다.'; $('pbErr').hidden = false; return; }
      $('detail').innerHTML = `<p class="ok">${what === 'hide' ? '어디쓰 지도에서 내렸습니다.' : '그대로 두었습니다. 알림을 비웠습니다.'}</p>`;
      result.pbDecided = what; await loadPublicBins();
    };
    twoStep($('pbHide'), '지도에서 내립니다', () => done('hide'));
    $('pbKeep').addEventListener('click', () => done('keep'));
    result.open = 'pbin';
  }
  async function loadGroups() {
    const r = await A.api('/api/admin/groups');
    if (!r.ok) { $('groups').innerHTML = '<p class="err">불러오지 못했습니다.</p>'; return; }
    const gs = r.body.groups;
    $('grpTitle').textContent = `같은 곳 제보 ${gs.length}곳`;
    $('groups').innerHTML = gs.length ? '' : '<p class="meta">묶인 제보가 없습니다.</p>';
    for (const g of gs) {
      const el = document.createElement('button'); el.type = 'button'; el.className = 'row'; el.dataset.gid = g.id;
      el.innerHTML = `<div class="l1"><b>${esc(KIND[g.code] || g.code)}</b><span class="due">제보 ${g.kids.length + 1}건</span></div><div class="meta">${esc(day(g.requested))} 처음 받음${g.memo ? ' · "' + esc(g.memo.slice(0, 30)) + '"' : ''}</div>`;
      el.addEventListener('click', () => openGroup(g));
      $('groups').append(el);
    }
    result.groups = gs.length;
  }
  function openGroup(g) {
    selected = null;
    document.querySelectorAll('.row').forEach(el => { if (el.dataset.gid === g.id) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current'); });
    $('detail').innerHTML = `<h2>같은 곳 제보</h2><p class="meta">처음 받은 제보가 지도에 보이고, 아래 제보들은 그 표시의 "같은 곳 제보" 수로만 보입니다. 다른 자리였다면 묶기를 풀어 주세요. 풀면 그 제보가 따로 지도에 나옵니다.</p>`
      + `<dl class="kv"><dt>처음 받은 제보</dt><dd>${esc(day(g.requested))} · ${esc(g.memo || '메모 없음')}</dd></dl>`
      + g.kids.map(k => `<div class="row" style="cursor:default"><div class="l1"><b>${esc(day(k.requested))} 받음</b><button class="btn small" type="button" data-ungroup="${esc(k.id)}" data-label="묶기 풀기">묶기 풀기</button></div><div class="meta">${esc(k.memo || '메모 없음')}</div></div>`).join('')
      + '<p class="err" id="grpErr" hidden></p>';
    document.querySelectorAll('[data-ungroup]').forEach(b => twoStep(b, '풉니다', async () => {
      const res = await A.api(`/api/admin/reports/${b.dataset.ungroup}/ungroup`, { method: 'POST' });
      if (!res.ok) { $('grpErr').textContent = (res.body && res.body.error) || '풀지 못했습니다.'; $('grpErr').hidden = false; return; }
      result.ungrouped = b.dataset.ungroup; $('detail').innerHTML = '<p class="ok">묶기를 풀었습니다. 그 제보가 따로 지도에 나옵니다.</p>'; await loadGroups();
    }));
    result.open = 'group';
  }
  async function openReview(id) {
    selected = null; result.masked = null; result.maskPreview = false; result.sameAs = undefined;
    document.querySelectorAll('.row').forEach(el => { if (el.dataset.rid === id) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current'); });
    const r = await A.api('/api/admin/reviews/' + id);
    if (!r.ok) { $('detail').innerHTML = '<p class="err">불러오지 못했습니다.</p>'; return; }
    const { report: rp, nickname, summary: sm, log, reasons: allReasons, nearby = [], recur = [] } = r.body;
    // 이 종류에 맞는 반려 사유만(치워졌다는 제보에는 "아직 치워지지 않았어요", "같은 자리인지 알 수 없어요" 등)
    const reasons = Object.fromEntries(Object.entries(allReasons).filter(([, v]) => !v.for || v.for.includes(rp.service_code)));
    const resText = w => {
      const v = w.result || {};
      if (v.error) return v.error;
      if (v.why) return v.why;
      if (w.step === 'match') return v.skipped || (v.same_place ? (v.meters != null ? `${v.meters}m 떨어진 제보와 ` : '처음 제보와 ') + (PLACE[v.same_place] || v.same_place) : '');
      if (w.step === 'judge_cleanup') return `${PLACE[v.same_place] || ''}, ${{ yes: '치워졌다', no: '아직 남았다', unsure: '모르겠다' }[v.cleaned] || ''}`;
      if (w.step === 'cleanup_decide') return v.ok ? '셋 모두 치워졌다' : (v.why || []).join(', ');
      if (w.step === 'approve' && v.same_as) return '같은 곳 제보로 묶음';
      if (w.step === 'locate') return `네모 ${(v.boxes || []).length}개`;
      if (w.step === 'boxes') return `쓸 네모 ${(v.kept || []).length}개, 버린 네모 ${(v.dropped || []).length}개`;
      if (w.step === 'redact') return `${v.total}군데 가림 (AI가 찾은 자리 ${v.ai}, 손으로 그린 자리 ${v.hand})`;
      if (w.step === 'privacy' || w.step === 'judge') return pvLine(v);
      if (w.step === 'scene') return sceneLine(v).replace(/<[^>]+>/g, '');
      if (w.step === 'decide') return v.disputed && v.disputed.length ? '갈림: ' + v.disputed.map(k => PV[k]).join(', ') : '두 답이 같음';
      if (w.step === 'inspect') return aiLine(v);
      if (w.step === 'supervise') return v.pass ? '합격' : '불합격: ' + (v.reason || '');
      if (w.step === 'reject') return (reasons[v.reason] || {}).name || '';
      return '';
    };
    $('detail').innerHTML = `<h2>${TAG[rp.review] || ''}제보 확인</h2><p class="meta">${esc(KIND[rp.service_code])} · ${esc(nickname || '닉네임 없음')} · ${esc(day(rp.requested_datetime))} 받음${rp.appeal ? ' · 제보한 분이 다시 봐 달라고 했습니다' : ''}</p>`
      + (rp.has_photo ? '<div id="rvPhotoBox"><p class="meta">사진을 불러오는 중입니다.</p></div>' : '<p class="meta" style="margin-top:8px">사진 없음</p>')
      + `<dl class="kv" style="margin-top:8px"><dt>메모</dt><dd>${esc(rp.description || '없음')}</dd></dl>`
      + (sm.flow === 'cleanup' ? cleanupBox(r.body.target, sm) : sm.flow === 'split' ? `<div class="ai">${splitBox(sm)}</div>` : `<div class="ai"><b>담당 AI</b> ${sm.inspectorVoid ? "(총괄이 받아들이지 않은 마지막 답) " : ""}${aiLine(sm.inspector)}${sm.inspector && sm.inspector.reason ? '<br>' + esc(sm.inspector.reason) : ''}<br><b>총괄 AI</b> ${sm.supervisor ? esc((sm.supervisor.pass ? '합격' : '불합격') + ` · 불합격 ${sm.fails}번 · ` + (sm.supervisor.reason || '')) : '아직 없음'}${sm.handoff ? '<br><b>사람에게 넘긴 이유</b> ' + esc(sm.handoff) : ''}</div>`)
      + sameBox(nearby, sm.matches || [])
      + (recur.length ? `<div class="ai"><b>다시 생긴 곳</b> 이 자리(50m 안)에서 지난 1년 동안 ${recur.length}번 치워지거나 내려갔습니다: ${recur.map(c => esc(day(c.requested)) + ' 제보 → ' + esc(day(c.closed)) + ' 내림').join(', ')}. 승인하면 지도 카드에 "이 자리에서 전에 ${recur.length}번 치워졌습니다"가 보입니다.</div>` : '')
      + `<h3>반려한다면 그 이유</h3>` + Object.entries(reasons).map(([k, v]) => `<label class="opt"><input type="radio" name="rj" value="${esc(k)}">${esc(v.name)}</label>`).join('')
      + `<label class="lab" for="rjNote">덧붙이는 말<span>반려할 때 제보한 분에게 보입니다 (선택)</span></label><textarea id="rjNote" maxlength="300" style="height:64px"></textarea>`
      + `<div class="btns"><button class="btn main" id="rvOk" type="button">${rp.service_code === 'cleanup' ? '승인 (치워진 곳을 지도에서 내림)' : '승인 (지도에 올림)'}</button>${rp.has_photo && rp.service_code !== 'cleanup' ? '<button class="btn" id="rvMask" type="button">가리고 승인</button><button class="btn" id="rvMaskBack" type="button" hidden>다시 고치기</button>' : ''}<button class="btn danger" id="rvNo" type="button">반려</button></div><p class="err" id="rvErr" hidden></p>`
      + `<h3>작업 기록</h3><div class="wrap"><table class="log"><tr><th>시각</th><th>단계</th><th>누가</th><th>결과</th></tr>${log.map(w => `<tr class="${w.void ? 'void' : ''}"><td>${esc(new Date(w.at).toLocaleTimeString('ko-KR'))}</td><td>${esc(STEP[w.step] || w.step)}${w.attempt ? ' ' + w.attempt + '번째' : ''}</td><td>${esc(ACTOR[w.actor] || w.actor)}</td><td>${esc(resText(w))}${w.void ? ' (무효)' : ''}</td></tr>`).join('')}</table></div>`;
    // 사진 위에 가릴 곳 표시 AI의 네모를 그린다. 운영자가 네모를 빼거나 새로 그려 그 부분만 가리고 승인할 수 있다(redact.js)
    let redact = null;
    if (rp.has_photo) {
      const pr = await fetch('/api/admin/reports/' + id + '/photo?raw=1', { headers: { authorization: 'Bearer ' + A.token() } });
      if (pr.ok) { redact = await Redact.mount($('rvPhotoBox'), await pr.blob(), sm.boxes || []); window.__redact = redact; }
      else $('rvPhotoBox').innerHTML = '<p class="err">사진을 불러오지 못했습니다.</p>';
    }
    // 치워짐: 처음 제보 사진과 치운 뒤 사진
    if (r.body.target && r.body.target.has_photo) fetch(`/api/admin/reports/${r.body.target.id}/photo?raw=1`, { headers: { authorization: 'Bearer ' + A.token() } }).then(async p => { const el = document.querySelector('img[data-before]'); if (p.ok && el) el.src = URL.createObjectURL(await p.blob()); });
    if (r.body.target && rp.has_photo) fetch(`/api/admin/reports/${id}/photo?raw=1`, { headers: { authorization: 'Bearer ' + A.token() } }).then(async p => { const el = document.querySelector('img[data-after]'); if (p.ok && el) el.src = URL.createObjectURL(await p.blob()); });
    // 같은 곳 제보 칸: 후보 사진을 이 제보의 사진과 나란히 그린다
    for (const c of nearby) if (c.has_photo) fetch(`/api/admin/reports/${c.via}/photo?raw=1`, { headers: { authorization: 'Bearer ' + A.token() } }).then(async p => { const el = document.querySelector(`img[data-cand="${c.id}"]`); if (p.ok && el) el.src = URL.createObjectURL(await p.blob()); });
    if (nearby.length && rp.has_photo) fetch(`/api/admin/reports/${id}/photo?raw=1`, { headers: { authorization: 'Bearer ' + A.token() } }).then(async p => { const u = p.ok ? URL.createObjectURL(await p.blob()) : ''; document.querySelectorAll('img[data-self]').forEach(el => { el.src = u; }); });
    const done = async (path, body) => {
      if (path === 'approve') { const g = (document.querySelector('input[name=same]:checked') || {}).value; if (g) body = { ...(body || {}), same_as: g }; result.sameAs = g || null; }
      const res = await A.api(`/api/admin/reviews/${id}/${path}`, { method: 'POST', body });
      if (!res.ok) { $('rvErr').textContent = (res.body && res.body.error) || '저장하지 못했습니다.'; $('rvErr').hidden = false; return; }
      $('detail').innerHTML = `<p class="ok">${path === 'approve' ? (rp.service_code === 'cleanup' ? '승인했습니다. 치워졌다는 곳이 지도에서 내려갔습니다.' : result.sameAs ? '승인하고 같은 곳 제보로 묶었습니다. 지도에는 먼저 들어온 제보의 표시 하나로 보입니다.' : result.masked ? '사진의 일부를 가리고 승인했습니다. 지도에 올라갔고 제보한 분의 "내 제보"에 가렸다는 안내가 보입니다.' : '승인했습니다. 지도에 올라갔고 제보한 분에게 소식이 갑니다.') : '반려했습니다. 제보한 분의 "내 제보"에 이유와 고치는 방법이 보입니다.'}</p>`;
      result.decided = path; await loadReviews(); if (result.sameAs) await loadGroups();
    };
    // 가릴 곳이 남아 있는데 그냥 승인하려 하면 한 번 더 누르게 한다
    let sure = false;
    $('rvOk').addEventListener('click', () => {
      if (redact && redact.count() && !sure) { sure = true; $('rvOk').textContent = '가리지 않고 승인 (한 번 더 누르기)'; $('rvErr').textContent = '사진에 가릴 곳으로 표시된 네모가 남아 있습니다. 가리지 않고 올리려면 한 번 더 눌러 주세요.'; $('rvErr').hidden = false; return; }
      done('approve');
    });
    // 가리고 승인: 처음 누르면 가린 모습을 보여 주고, 한 번 더 눌러야 올린다(올리면 가리기 전 사진이 남지 않아 되돌릴 수 없다)
    if ($('rvMask')) {
      let shown = false;
      $('rvMask').addEventListener('click', async () => {
        $('rvErr').hidden = true;
        if (!redact) return;
        if (!redact.count()) { $('rvErr').textContent = '가릴 곳이 없습니다. 사진의 빈 곳을 끌어 가릴 자리를 그려 주세요.'; $('rvErr').hidden = false; return; }
        if (!shown) { shown = true; redact.preview(true); $('rvMask').textContent = '가린 모습을 확인했습니다 · 이대로 올리고 승인'; $('rvMask').classList.add('main'); $('rvOk').hidden = true; $('rvMaskBack').hidden = false; result.maskPreview = true; return; }
        $('rvMask').disabled = true;
        const blob = await redact.blob(), c = redact.counts();
        if (!blob) { $('rvErr').textContent = '가린 사진을 만들지 못했습니다.'; $('rvErr').hidden = false; $('rvMask').disabled = false; return; }
        const up = await fetch(`/api/admin/reports/${id}/photo?total=${c.total}&ai=${c.ai}&hand=${c.hand}&why=review`, { method: 'PUT', headers: { authorization: 'Bearer ' + A.token(), 'content-type': 'image/jpeg' }, body: blob });
        if (!up.ok) { $('rvErr').textContent = '가린 사진을 올리지 못했습니다. 잠시 뒤 다시 눌러 주세요.'; $('rvErr').hidden = false; $('rvMask').disabled = false; return; }
        result.masked = c;
        await done('approve');
      });
      $('rvMaskBack').addEventListener('click', () => { shown = false; redact.preview(false); $('rvMask').textContent = '가리고 승인'; $('rvMask').classList.remove('main'); $('rvOk').hidden = false; $('rvMaskBack').hidden = true; });
    }
    $('rvNo').addEventListener('click', () => {
      const reason = (document.querySelector('input[name=rj]:checked') || {}).value;
      if (!reason) { $('rvErr').textContent = '반려하려면 이유를 하나 골라 주세요.'; $('rvErr').hidden = false; return; }
      done('reject', { reason, note: $('rjNote').value.trim() });
    });
    result.open = 'review';
  }

  // ---------- 없어졌다는 쓰레기통 ----------
  async function loadBins() {
    const r = await A.api('/api/admin/bins');
    if (!r.ok) { $('bins').innerHTML = '<p class="err">불러오지 못했습니다.</p>'; return; }
    const items = r.body.items;
    $('binTitle').textContent = `없어졌다는 쓰레기통 ${items.length}건`;
    $('bins').innerHTML = items.length ? '' : '<p class="meta">없어졌다는 알림이 없습니다.</p>';
    for (const x of items) {
      const el = document.createElement('button'); el.type = 'button'; el.className = 'row'; el.dataset.bid = x.id;
      el.innerHTML = `<div class="l1"><b>쓰레기통 장소${x.bin_kind ? ' · ' + esc(BIN_KIND[x.bin_kind]) : ''}</b><span class="due near">없어졌다는 알림 ${x.gone_count}건</span></div><div class="meta">${esc(day(x.requested))} 받음 · 마지막 알림 ${esc(day(x.gone_last_at))}${x.memo ? ' · "' + esc(x.memo.slice(0, 30)) + '"' : ''}</div>`;
      el.addEventListener('click', () => openBin(x));
      $('bins').append(el);
    }
    result.bins = items.length;
  }
  async function openBin(x) {
    selected = null;
    document.querySelectorAll('.row').forEach(el => { if (el.dataset.bid === x.id) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current'); });
    $('detail').innerHTML = `<h2>없어졌다는 쓰레기통</h2><p class="meta">${esc(day(x.requested))}에 받은 제보 · 없어졌다는 알림 ${x.gone_count}건 (마지막 ${esc(day(x.gone_last_at))})</p>`
      + (x.has_photo ? '<img class="photo" id="binPhoto" alt="제보 사진(가린 뒤)">' : '<p class="meta" style="margin-top:8px">사진 없음</p>')
      + `<dl class="kv" style="margin-top:8px"><dt>힌트</dt><dd>${esc(x.memo || '없음')}</dd><dt>자리</dt><dd><a href="https://map.kakao.com/link/map/${encodeURIComponent('쓰레기통 제보')},${x.lat},${x.long}" target="_blank" rel="noopener">지도에서 보기</a> (${x.lat.toFixed(5)}, ${x.long.toFixed(5)})</dd></dl>`
      + `<p class="meta" style="margin-top:8px">가 보거나 사진을 견주어 판단하세요. 내리면 지도에서 사라지고 제보한 분의 "내 제보"에 소식이 갑니다. 줄과 사진은 지우지 않습니다.</p>`
      + `<div class="btns"><button class="btn danger" id="binClose" type="button" data-label="지도에서 내리기">지도에서 내리기</button><button class="btn" id="binKeep" type="button">그대로 두기 (알림을 비움)</button></div><p class="err" id="binErr" hidden></p>`;
    if (x.has_photo) {
      const pr = await fetch('/api/admin/reports/' + x.id + '/photo', { headers: { authorization: 'Bearer ' + A.token() } });
      if (pr.ok) $('binPhoto').src = (pr.headers.get('content-type') || '').includes('json') ? (await pr.json()).url : URL.createObjectURL(await pr.blob());
    }
    const done = async what => {
      const res = await A.api(`/api/admin/bins/${x.id}/${what}`, { method: 'POST' });
      if (!res.ok) { $('binErr').textContent = (res.body && res.body.error) || '저장하지 못했습니다.'; $('binErr').hidden = false; return; }
      $('detail').innerHTML = `<p class="ok">${what === 'close' ? '지도에서 내렸습니다.' : '그대로 두었습니다. 알림 수를 0으로 되돌렸습니다.'}</p>`;
      result.binDecided = what; await loadBins();
    };
    twoStep($('binClose'), '지도에서 내립니다', () => done('close'));
    $('binKeep').addEventListener('click', () => done('keep'));
    result.open = 'bin';
  }

  async function loadQueue() {
    await loadReviews();
    await loadBins();
    await loadPublicBins();
    await loadGroups();
    const r = await A.api('/api/admin/queue');
    if (!r.ok) { $('queue').innerHTML = '<p class="err">불러오지 못했습니다.</p>'; return; }
    const { waiting, done, purgeable } = r.body;
    $('qTitle').textContent = `기다리는 일 ${waiting.length}건`;
    $('queue').innerHTML = waiting.length ? '' : '<p class="meta">기다리는 일이 없습니다.</p>';
    for (const x of waiting) {
      const d = dueText(x.due_at);
      const el = document.createElement('button'); el.type = 'button'; el.className = 'row'; el.dataset.id = x.id;
      const who = x.kind === 'takedown' ? `${KIND[x.report_code] || ''} 제보(${day(x.report_requested)}) · ${x.reason_name}${x.has_objection ? ' · 제보자 이유 있음' : ''}` : `${x.nickname} · ${day(x.created_at)} 받음`;
      el.innerHTML = `<div class="l1"><b>${esc(x.kind_name)}</b><span class="due ${d.cls}">${esc(d.text)}</span></div><div class="meta">${esc(who)}</div><div class="first">${esc(x.first)}</div>`;
      if (x.id === selected) el.setAttribute('aria-current', 'true');
      el.addEventListener('click', () => openItem(x.id));
      $('queue').append(el);
    }
    $('counts').textContent = `답한 일 ${done}건 · 지울 때가 된 기록 ${purgeable}건`;
    $('btnPurge').hidden = purgeable === 0;
    result.queue = waiting.length; result.ready = true;
  }
  $('btnPurge').dataset.label = $('btnPurge').textContent;
  twoStep($('btnPurge'), '지웁니다', async () => {
    const r = await A.api('/api/admin/purge', { method: 'POST' });
    if (r.ok) await loadQueue();
  });

  async function openItem(id) {
    selected = id;
    document.querySelectorAll('.row').forEach(el => { if (el.dataset.id === id) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current'); });
    const r = await A.api('/api/admin/inquiries/' + id);
    if (!r.ok) { $('detail').innerHTML = '<p class="err">불러오지 못했습니다.</p>'; return; }
    const x = r.body;
    const thread = x.messages.map(m => `<div class="bub ${m.who}"><small>${WHO[m.who]} · ${esc(day(m.created_at))}</small>${esc(m.body)}</div>`).join('');
    const d = dueText(x.due_at);
    if (x.kind === 'takedown') {
      const rp = x.report;
      $('detail').innerHTML = `<h2>삭제 요청 판단</h2><p class="meta">${esc(day(x.created_at))} 받음 · <span class="due ${d.cls}">${esc(day(x.due_at))}까지, ${esc(d.text)}</span></p>`
        + `<h3>가린 제보</h3>`
        + (rp ? `<dl class="kv"><dt>종류</dt><dd>${esc(KIND[rp.service_code])} <span class="state hid">${rp.hidden ? '가려 둠' : '보임'}</span></dd><dt>받은 날</dt><dd>${esc(day(rp.requested_datetime))}</dd><dt>메모</dt><dd>${esc(rp.description || '없음')}</dd><dt>사진</dt><dd>${rp.has_photo ? '<div id="tdPhotoBox"><p class="meta">사진을 불러오는 중입니다.</p></div><button class="btn small" id="dLocate" type="button" style="margin-top:6px">AI로 얼굴·번호판 가릴 곳 표시</button>' : '없음'}</dd></dl>`
          : '<p class="meta">제보가 이미 지워졌습니다(제보한 분이 지웠거나 탈퇴 전에 지움).</p>')
        + `<h3>요청과 이유</h3><p class="meta">나와의 관계: ${esc(x.reason_name)}</p>${thread}`
        + `<label class="lab" for="note">두 사람에게 보일 판단 이유<span>꼭 적습니다</span></label><textarea id="note" maxlength="1000"></textarea>`
        + `<div class="btns"><button class="btn danger" id="dRemove" type="button" data-label="제보를 지운다">제보를 지운다</button><button class="btn" id="dPhoto" type="button" ${rp && rp.has_photo ? '' : 'disabled'}>사진만 지우고 다시 보이게</button><button class="btn" id="dRedact" type="button" ${rp && rp.has_photo ? '' : 'disabled'}>그 부분만 가리고 다시 보이게</button><button class="btn" id="dRestore" type="button">그대로 다시 보이게</button></div>`
        + `<p class="meta" style="margin-top:8px">지우기, 사진 지우기, 가리기는 되돌릴 수 없습니다. 그대로 다시 보이게 한 제보에는 같은 요청을 다시 받지 않습니다. 가리고 다시 보이게 한 제보에는 요청한 분이 다시 요청할 수 있습니다. 요청한 분이 말한 부분과 사진의 네모를 견주는 것은 운영자가 합니다(요청한 분의 글은 AI에 보내지 않습니다).</p><p class="err" id="dErr" hidden></p>`;
      // 사진 위에 네모를 그려 그 부분만 가릴 수 있게 한다(redact.js). 네모는 운영자가 단추를 눌렀을 때만 AI에게 받는다
      let redact = null, photoBlob = null;
      if (rp && rp.has_photo) {
        const pr = await fetch('/api/admin/reports/' + rp.service_request_id + '/photo?raw=1', { headers: { authorization: 'Bearer ' + A.token() } });
        if (pr.ok) { photoBlob = await pr.blob(); redact = await Redact.mount($('tdPhotoBox'), photoBlob, []); window.__redact = redact; }
        else $('tdPhotoBox').innerHTML = '<p class="err">사진을 불러오지 못했습니다.</p>';
        $('dLocate').addEventListener('click', async () => {
          $('dLocate').disabled = true; $('dLocate').textContent = 'AI가 찾는 중입니다';
          const res = await A.api(`/api/admin/reports/${rp.service_request_id}/locate`, { method: 'POST' });
          if (!res.ok) { $('dErr').textContent = (res.body && res.body.error) || 'AI가 자리를 찾지 못했습니다.'; $('dErr').hidden = false; $('dLocate').disabled = false; $('dLocate').textContent = 'AI로 얼굴·번호판 가릴 곳 표시'; return; }
          redact = await Redact.mount($('tdPhotoBox'), photoBlob, res.body.boxes); window.__redact = redact;
          $('dLocate').textContent = `AI가 ${res.body.boxes.length}군데를 찾았습니다`; result.located = res.body.boxes.length;
        });
      }
      const decide = async decision => {
        const note = $('note').value.trim();
        if (note.length < 2) { $('dErr').textContent = '판단 이유를 적어 주세요. 요청한 분과 제보한 분이 이 글을 봅니다.'; $('dErr').hidden = false; $('note').focus(); return; }
        const res = await A.api(`/api/admin/inquiries/${id}/decide`, { method: 'POST', body: { decision, note } });
        if (!res.ok) { $('dErr').textContent = (res.body && res.body.error) || '저장하지 못했습니다.'; $('dErr').hidden = false; return; }
        result.decided = decision; selected = null;
        $('detail').innerHTML = '<p class="ok">판단을 저장했습니다. 요청한 분은 조회 번호로, 제보한 분은 "내 제보"에서 결과를 봅니다.</p>';
        await loadQueue();
      };
      twoStep($('dRemove'), '지웁니다', () => decide('remove'));
      $('dPhoto').dataset.label = $('dPhoto').textContent; twoStep($('dPhoto'), '사진을 지웁니다', () => decide('photo'));
      $('dRestore').addEventListener('click', () => decide('restore'));
      // 그 부분만 가리고 다시 보이게: 처음 누르면 가린 모습을 보여 주고, 한 번 더 눌러야 올리고 판단을 저장한다
      let shown = false;
      $('dRedact').addEventListener('click', async () => {
        $('dErr').hidden = true;
        if (!redact || !redact.count()) { $('dErr').textContent = '가릴 곳이 없습니다. "AI로 가릴 곳 찾기"를 누르거나 사진의 빈 곳을 끌어 가릴 자리를 그려 주세요.'; $('dErr').hidden = false; return; }
        if ($('note').value.trim().length < 2) { $('dErr').textContent = '판단 이유를 적어 주세요. 요청한 분과 제보한 분이 이 글을 봅니다.'; $('dErr').hidden = false; $('note').focus(); return; }
        if (!shown) { shown = true; redact.preview(true); $('dRedact').textContent = '가린 모습을 확인했습니다 · 이대로 올리고 다시 보이게'; $('dRedact').classList.add('main'); result.maskPreview = true; return; }
        $('dRedact').disabled = true;
        const blob = await redact.blob(), c = redact.counts();
        const up = blob && await fetch(`/api/admin/reports/${rp.service_request_id}/photo?total=${c.total}&ai=${c.ai}&hand=${c.hand}&why=takedown`, { method: 'PUT', headers: { authorization: 'Bearer ' + A.token(), 'content-type': 'image/jpeg' }, body: blob });
        if (!up || !up.ok) { $('dErr').textContent = '가린 사진을 올리지 못했습니다. 잠시 뒤 다시 눌러 주세요.'; $('dErr').hidden = false; $('dRedact').disabled = false; return; }
        result.masked = c;
        await decide('redact');
      });
    } else {
      const privacy = x.kind === 'privacy';
      $('detail').innerHTML = `<h2>${esc(x.kind_name)}</h2><p class="meta">${esc(x.nickname)} · ${esc(day(x.created_at))} 받음 · <span class="due ${d.cls}">${esc(day(x.due_at))}까지, ${esc(d.text)}</span></p>${thread}`
        + `<label class="lab" for="answer">답<span>문의한 분이 앱의 "내 문의"에서 봅니다</span></label><textarea id="answer" maxlength="1000"></textarea>`
        + (privacy ? `<label class="check"><input type="checkbox" id="refuse">요청을 들어드리지 못하거나 미룹니다</label><div class="refuse" id="refuseBox" hidden><label class="lab" for="why">이유<span>꼭 적습니다</span></label><textarea id="why" maxlength="300" style="height:64px"></textarea><label class="lab" for="appeal">이의를 내는 방법<span>꼭 적습니다</span></label><textarea id="appeal" maxlength="300" style="height:64px" placeholder="예: 이 문의에 이어 적어 주시거나 운영자 이메일로 보내 주세요. 개인정보보호위원회의 개인정보 분쟁조정(1833-6972)에 도움을 청하실 수도 있습니다."></textarea></div>` : '')
        + `<div class="btns"><button class="btn main" id="btnAnswer" type="button">답 보내기</button></div><p class="err" id="aErr" hidden></p>`;
      if (privacy) $('refuse').addEventListener('change', () => { $('refuseBox').hidden = !$('refuse').checked; });
      // 장소 메모 신고(2026-12-04): 신고가 들어오면 메모를 바로 가린다. 운영자가 다시 보이게 하거나 지운다. 판단한 뒤 답을 보내면 신고한 분의 문의함에 간다
      // 메모 지우기 단추는 장소 메모 신고로 생긴 문의에만 띄운다(2026-12-04 점검: 문의 글에 "메모 번호: …"만 적어도 단추가 떴다).
      //   서버가 report_code에 "memo:번호"를 적는다. 그 전에 생긴 메모 신고는 시스템이 쓴 첫 글의 머리로 알아본다
      const firstMsg = (x.messages || [])[0] || {};
      const memoNo = x.report_code && x.report_code.startsWith('memo:') ? x.report_code.slice(5) : x.kind === 'report' && (firstMsg.body || '').startsWith('[장소 메모 신고]') ? (/메모 번호: ([0-9a-f-]{36})/.exec(firstMsg.body) || [])[1] : null;
      if (memoNo) {
        $('btnAnswer').insertAdjacentHTML('beforebegin', '<button class="btn" id="memoRestore" type="button">메모 다시 보이게</button><button class="btn danger" id="memoRemove" type="button">메모 지우기</button>');
        const act = async action => { const res = await A.api(`/api/admin/memos/${memoNo}`, { method: 'POST', body: { action } }); if (!res.ok) { $('aErr').textContent = (res.body && res.body.error) || '처리하지 못했습니다'; $('aErr').hidden = false; return; } $('answer').value = action === 'remove' ? '신고하신 메모를 지웠습니다. 알려 주셔서 고맙습니다.' : '확인해 보니 이용 규칙에 어긋나지 않아 메모를 다시 보이게 했습니다.'; result.memoAction = action; $('memoRestore').disabled = $('memoRemove').disabled = true; };
        A.api(`/api/admin/memos/${memoNo}`).then(r => { if (!r.ok) return; const m = r.body; $('btnAnswer').insertAdjacentHTML('beforebegin', `<p class="meta">메모를 쓴 분: <b>${esc(m.nickname || '닉네임 없음')}</b> · 지도에는 ${m.show_name ? '닉네임으로' : `"익명${m.anon ? ' ' + m.anon : ''}"으로`} 보임${m.hidden ? ' · 지금 가려 둠' : ''}</p>`); });
        $('memoRestore').addEventListener('click', () => act('restore'));
        $('memoRemove').addEventListener('click', () => act('remove'));
      }
      $('btnAnswer').addEventListener('click', async () => {
        const body = { body: $('answer').value.trim() };
        if (!body.body) { $('aErr').textContent = '답을 적어 주세요.'; $('aErr').hidden = false; return; }
        if (privacy && $('refuse').checked) {
          Object.assign(body, { refuse: true, why: $('why').value.trim(), appeal: $('appeal').value.trim() });
          // 시행령 제43조 제3항: 따르지 않으면 그 이유와 이의제기 방법을 알린다
          if (!body.why || !body.appeal) { $('aErr').textContent = '들어드리지 못하거나 미룰 때는 이유와 이의를 내는 방법을 모두 적어야 합니다.'; $('aErr').hidden = false; return; }
        }
        const res = await A.api(`/api/admin/inquiries/${id}/answer`, { method: 'POST', body });
        if (!res.ok) { $('aErr').textContent = (res.body && res.body.error) || '보내지 못했습니다.'; $('aErr').hidden = false; return; }
        result.answered = id; selected = null;
        $('detail').innerHTML = '<p class="ok">답을 보냈습니다. 문의한 분의 앱에 빨간 점이 붙습니다.</p>';
        await loadQueue();
      });
    }
    result.open = x.kind;
  }

  $('btnLogin').addEventListener('click', () => A.signIn().catch(() => { $('gateText').textContent = '카카오 로그인을 시작하지 못했습니다. 잠시 뒤 다시 눌러 주세요.'; }));
  $('btnLogout').addEventListener('click', async () => { await A.signOut(); showGate(); });
  try { await A.init(); } catch (e) { $('gate').hidden = false; $('gateText').textContent = '로그인 기능을 불러오지 못했습니다. ' + e.message; return; }
  await showGate();
  result.ready = true;
})();
