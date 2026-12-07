// 문의함과 삭제 요청의 화면 코드. index.html의 계정 판(#acct) 안의 칸을 채우고 서버를 부른다.
// 화면 모양은 sketch/inquiry-screens.html, 근거는 문서/계정·동의·요청_법령과_국내사례.html(법4·법5, 사10~사14).
//   - 문의: 로그인한 사람만. 상태는 "답변 대기 중"과 "답변 완료" 둘. 답이 오면 계정 단추에 빨간 점.
//   - 삭제 요청: 로그인하지 않아도. 이름, 연락처, 신분증을 받지 않고 조회 번호를 한 번 보여 준다.
// index.html이 setup(ctx)을 한 번 부른다. ctx: { $, esc, api, notice, openPane, result, onUnread, onHidden }
window.EodisseuInquiry = (function () {
  const KINDS = { use: '이용 문의', bug: '오류 신고', report: '제보에 대한 신고', privacy: '개인정보 요청' };
  const KIND_NOTE = { privacy: '열람, 정정, 삭제, 처리정지. 10일 안에 답합니다' };
  const DECISION = { remove: '제보를 지웠습니다.', photo: '사진만 지우고 제보는 다시 보이게 했습니다.', redact: '사진에서 그 부분을 가리고 제보를 다시 보이게 했습니다. 덜 가려졌다면 다시 요청해 주세요.', restore: '제보를 그대로 다시 보이게 했습니다.' };
  const MAX = 500, DETAIL_MAX = 300;
  let ctx = null, unread = { inquiries: 0, takedowns: 0 }, current = null, tdReport = null;
  const day = iso => new Date(iso).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
  const errIcon = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 L15 14 H1Z" fill="#C8323A"/><path d="M8 6 V10" stroke="#fff" stroke-width="1.6"/><circle cx="8" cy="12" r=".9" fill="#fff"/></svg>';
  const showErr = (el, text) => { el.innerHTML = errIcon + '<span></span>'; el.lastChild.textContent = text; el.hidden = false; };
  // 서버의 오류 글은 "무엇이 잘못됐는지. 어떻게 하면 되는지" 꼴의 존댓말이다. 있으면 그것만, 없으면 화면의 기본 문구를 보인다
  const failText = (r, fallback) => (r && r.body && r.body.error ? r.body.error + '.' : fallback);
  const counter = (ta, out, max) => { const f = () => { out.textContent = `${ta.value.length} / ${max}`; out.classList.toggle('over', ta.value.length > max); }; ta.addEventListener('input', f); f(); return f; };
  const stateBadge = s => s === 'waiting' ? '<span class="state">답변 대기 중</span>' : '<span class="state ok">답변 완료</span>';
  const WHO = { user: '나', operator: '운영자' };

  function setup(c) {
    ctx = c;
    const { $ } = ctx;
    // 새 문의 쓰기
    const kinds = $('inqKinds');
    kinds.innerHTML = Object.entries(KINDS).map(([k, v]) => `<label class="opt"><input type="radio" name="inqKind" value="${k}"><span><b>${v}</b>${KIND_NOTE[k] ? `<span>${KIND_NOTE[k]}</span>` : ''}</span></label>`).join('');
    const refreshNew = counter($('inqBody'), $('inqCount'), MAX);
    $('btnInqNew').addEventListener('click', () => { $('paneInqNew').reset(); refreshNew(); $('errInq').hidden = true; ctx.openPane('inqNew', '운영자에게 문의'); });
    $('paneInqNew').addEventListener('submit', async e => {
      e.preventDefault();
      const kind = ($('paneInqNew').querySelector('input[name=inqKind]:checked') || {}).value, body = $('inqBody').value.trim();
      if (!kind) { showErr($('errInq'), '문의 유형을 하나 골라 주세요.'); return; }
      if (!body) { showErr($('errInq'), '내용을 적어 주세요.'); $('inqBody').focus(); return; }
      if (body.length > MAX) { showErr($('errInq'), `${MAX}자까지 적을 수 있습니다.`); return; }
      $('btnInqSend').disabled = true;
      try {
        const r = await ctx.api('/api/me/inquiries', { method: 'POST', body: { kind, body } });
        if (!r.ok) { showErr($('errInq'), failText(r, '보내지 못했습니다. 잠시 뒤 다시 눌러 주세요.')); return; }
        ctx.result.inquirySent = r.body.id;
        showThread(r.body);
      } catch { showErr($('errInq'), '인터넷 연결을 확인하고 다시 눌러 주세요. 적은 내용은 그대로 있습니다.'); }
      finally { $('btnInqSend').disabled = false; }
    });
    // 같은 문의 안에서 이어 묻기
    const refreshMore = counter($('inqMoreBody'), $('inqMoreCount'), MAX);
    $('paneInqView').addEventListener('submit', async e => {
      e.preventDefault();
      const body = $('inqMoreBody').value.trim();
      if (!body || !current) return;
      if (body.length > MAX) { showErr($('errInqMore'), `${MAX}자까지 적을 수 있습니다.`); return; }
      $('btnInqMore').disabled = true;
      try {
        const r = await ctx.api(`/api/me/inquiries/${current}/messages`, { method: 'POST', body: { body } });
        if (!r.ok) { showErr($('errInqMore'), failText(r, '보내지 못했습니다. 잠시 뒤 다시 눌러 주세요.')); return; }
        $('inqMoreBody').value = ''; refreshMore(); showThread(r.body);
      } catch { showErr($('errInqMore'), '인터넷 연결을 확인하고 다시 눌러 주세요.'); }
      finally { $('btnInqMore').disabled = false; }
    });
    $('btnInqBack').addEventListener('click', () => openList());

    // 삭제 요청
    const refreshTd = counter($('tdDetail'), $('tdCount'), DETAIL_MAX);
    $('paneTd').addEventListener('submit', async e => {
      e.preventDefault();
      const reason = ($('paneTd').querySelector('input[name=tdReason]:checked') || {}).value, detail = $('tdDetail').value.trim();
      if (!reason) { showErr($('errTd'), '신고하는 이유를 하나 골라 주세요.'); return; }
      if (detail.length > DETAIL_MAX) { showErr($('errTd'), `${DETAIL_MAX}자까지 적을 수 있습니다.`); return; }
      $('btnTdSend').disabled = true;
      try {
        // 신고하기(2026-12-04): 로그인한 사람만. 제보와 장소 메모 둘 다 이 칸을 쓴다
        const path = tdReport.type === 'memo' ? `/api/memos/${tdReport.id}/report` : `/api/reports/${tdReport.id}/takedown`;
        const r = await ctx.api(path, { method: 'POST', body: { reason, ...(detail ? { detail } : {}) } });
        if (!r.ok) { showErr($('errTd'), failText(r, '보내지 못했습니다. 잠시 뒤 다시 눌러 주세요.')); return; }
        if (r.body.hidden && tdReport.type !== 'memo') ctx.onHidden(tdReport.id, new Date().toISOString());
        ctx.result.reported = { type: tdReport.type, hidden: r.body.hidden };
        ctx.closePane();
        ctx.notice(r.body.hidden ? '신고를 받았습니다. 지금은 가려 두었고, 결과는 문의함으로 알려 드립니다.' : '신고를 받았습니다. 확인한 결과는 문의함으로 알려 드립니다.');
        if (tdReport.type === 'memo' && ctx.onMemoReported) ctx.onMemoReported();
      } catch { showErr($('errTd'), '인터넷 연결을 확인하고 다시 눌러 주세요. 적은 내용은 그대로 있습니다.'); }
      finally { $('btnTdSend').disabled = false; }
    });
    $('btnTdCopy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($('tdCode').textContent); $('btnTdCopy').textContent = '복사했습니다'; }
      catch { $('btnTdCopy').textContent = '복사하지 못했습니다. 적어 두세요'; }
    });
    $('btnTdOk').addEventListener('click', () => ctx.closePane());
    // 조회 번호로 결과 보기
    $('paneLookup').addEventListener('submit', async e => {
      e.preventDefault();
      const code = $('lookupCode').value.trim();
      $('lookupResult').innerHTML = ''; $('errLookup').hidden = true;
      if (code.replace(/[^0-9A-Za-z]/g, '').length !== 12) { showErr($('errLookup'), '조회 번호 12글자를 적어 주세요. 줄표(-)는 없어도 됩니다.'); return; }
      $('btnLookup').disabled = true;
      try {
        const r = await ctx.api('/api/takedowns/lookup', { method: 'POST', body: { code } });
        if (r.status === 404) { showErr($('errLookup'), '그런 조회 번호가 없습니다. 글자를 다시 확인해 주세요. 답변한 지 1년이 지난 요청은 지워집니다.'); return; }
        if (!r.ok) { showErr($('errLookup'), '불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); return; }
        const x = r.body, esc = ctx.esc;
        $('lookupResult').innerHTML = `<div class="item"><div class="line1"><b>${esc(day(x.created_at))} 요청</b>${x.status === 'decided' ? '<span class="state ok">답변 완료</span>' : '<span class="state">확인 중</span>'}</div>`
          + `<div class="meta">${esc(x.reason_name)} · 제보 접수 ${esc(day(x.report_requested))}</div>`
          + (x.detail ? `<div class="memo">${esc(x.detail)}</div>` : '')
          + (x.status === 'decided'
            ? `<div class="bub op"><small>운영자 · ${esc(day(x.answered_at))}</small><b>${esc(DECISION[x.decision] || '')}</b><br>${esc(x.note || '')}</div><p class="note">받아들이기 어려우시면 이 조회 번호와 함께 <a href="privacy.html#a9">운영자 이메일</a>로 알려 주세요.</p>`
            : `<p class="note">제보는 가려 둔 채로 있습니다. ${esc(day(x.due_at))}까지 결과를 알려 드립니다.</p>`)
          + '</div>';
        ctx.result.lookup = x.status;
      } catch { showErr($('errLookup'), '인터넷 연결을 확인하고 다시 눌러 주세요.'); }
      finally { $('btnLookup').disabled = false; }
    });
    ctx.refreshTd = refreshTd;
    // 이 기기에 적어 둔 번호의 "결과 보기"
    $('lookupSaved').addEventListener('click', e => {
      const b = e.target.closest('[data-code]'); if (!b) return;
      $('lookupCode').value = b.dataset.code; $('paneLookup').requestSubmit();
    });
    // 고르거나 적기 시작하면 앞의 오류 글을 지운다
    for (const [form, err] of [['paneTd', 'errTd'], ['paneInqNew', 'errInq'], ['paneInqView', 'errInqMore'], ['paneLookup', 'errLookup']]) {
      $(form).addEventListener('input', () => { $(err).hidden = true; });
      $(form).addEventListener('change', () => { $(err).hidden = true; });
    }
  }

  async function refreshUnread() {
    try {
      const r = await ctx.api('/api/me/unread');
      unread = r.ok ? r.body : { inquiries: 0, takedowns: 0 };
    } catch { unread = { inquiries: 0, takedowns: 0 }; }
    ctx.onUnread(unread);
  }

  // 내 문의 목록
  async function openList() {
    const { $, esc } = ctx;
    ctx.openPane('inq', '내 문의');
    $('inqList').innerHTML = '<p class="note">불러오는 중</p>';
    const r = await ctx.api('/api/me/inquiries').catch(() => null);
    if (!r || !r.ok) { $('inqList').innerHTML = '<p class="note">문의를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</p>'; return; }
    $('acctTitle').textContent = `내 문의 ${r.body.length}건`;
    if (!r.body.length) { $('inqList').innerHTML = '<p class="note">아직 보낸 문의가 없습니다. 답은 이 화면에서 보시게 됩니다.</p>'; return; }
    $('inqList').innerHTML = '';
    for (const x of r.body) {
      const el = document.createElement('button'); el.type = 'button'; el.className = 'item inq-row';
      el.innerHTML = `<div class="line1"><b>${esc(x.kind_name)}${x.unread ? ' <i class="dot" aria-label="새 답"></i>' : ''}</b>${stateBadge(x.status)}</div>`
        + `<div class="meta">${esc(day(x.created_at))} 보냄 · ${x.status === 'waiting' ? `${esc(day(x.due_at))}까지 답합니다` : `${esc(day(x.answered_at))} 답함`}</div>`
        + `<div class="memo">${esc(x.first)}</div>`;
      el.addEventListener('click', () => openThread(x.id));
      $('inqList').append(el);
    }
    ctx.result.inquiries = r.body.length;
  }
  async function openThread(id) {
    const r = await ctx.api('/api/me/inquiries/' + id).catch(() => null);
    if (!r || !r.ok) { ctx.notice('문의를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.'); return; }
    showThread(r.body);
    refreshUnread();
  }
  function showThread(x) {
    const { $, esc } = ctx;
    current = x.id;
    ctx.openPane('inqView', x.kind_name);
    $('inqThread').innerHTML = `<p class="meta">${stateBadge(x.status)} ${x.status === 'waiting' ? `${esc(day(x.due_at))}까지 답합니다` : ''}</p>`
      + x.messages.map(m => `<div class="bub ${m.who === 'operator' ? 'op' : 'me'}"><small>${WHO[m.who] || ''} · ${esc(day(m.created_at))}</small>${esc(m.body)}</div>`).join('');
    $('errInqMore').hidden = true;
    ctx.result.thread = x.messages.length;
  }

  // summary: 고른 제보를 알아보게 양식 위에 보이는 짧은 글(HTML, 부르는 쪽이 esc로 바꿔 넣는다)
  // 사람인지 확인하는 칸(Cloudflare Turnstile). config.js의 turnstileSiteKey가 있을 때만 켜진다(인터넷에 올린 뒤).
  // 삭제 요청 양식을 처음 열 때 Cloudflare의 스크립트를 받아 칸을 그리고, 확인이 끝나면 확인표(token)를 받아 둔다.
  const human = {
    on: Boolean(window.EODISSEU.turnstileSiteKey), token: '', widget: null, loading: null,
    show() {
      if (!this.on) return;
      const box = ctx.$('tdHuman'); box.hidden = false;
      if (this.widget !== null) return;
      this.loading ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
      this.loading.then(() => {
        if (this.widget !== null) return;
        this.widget = window.turnstile.render(box, { sitekey: window.EODISSEU.turnstileSiteKey, size: 'flexible', theme: 'light',
          callback: t => { this.token = t; ctx.result.human = 'ok'; }, 'error-callback': () => { this.token = ''; ctx.result.human = 'error'; } });
      }).catch(() => { ctx.result.human = 'blocked'; });
    },
    reset() { this.token = ''; if (this.on && this.widget !== null && window.turnstile) window.turnstile.reset(this.widget); },
  };
  // target: { type: 'report' | 'memo', id }. summary: 무엇을 신고하는지 양식 위에 보이는 짧은 글(부르는 쪽이 esc로 바꿔 넣는다)
  function openTakedown(target, summary = '') {
    tdReport = typeof target === 'string' ? { type: 'report', id: target } : target;
    ctx.$('paneTd').reset(); ctx.refreshTd(); ctx.$('errTd').hidden = true;
    ctx.$('tdTarget').innerHTML = summary; ctx.$('tdTarget').hidden = !summary;
    ctx.openPane('td', tdReport.type === 'memo' ? '장소 메모 신고하기' : '제보 신고하기');
  }

  // 조회 번호를 이 기기(브라우저의 저장 공간)에 적어 둔다. 서버에는 번호를 바꾼 값만 있어 서버는 번호를 다시 보여 줄 수 없다.
  // 같은 기기에서는 "삭제 요청 결과 보기"에 목록으로 보인다. 다른 기기에서는 번호를 넣어야 한다. 브라우저 기록을 지우면 사라진다.
  const SAVE_KEY = 'eodisseu.takedownCodes', SAVE_MAX = 20;
  const loadCodes = () => { try { const v = JSON.parse(localStorage.getItem(SAVE_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  function saveCode(code, at) {
    const list = [{ code, at }, ...loadCodes().filter(x => x.code !== code)].slice(0, SAVE_MAX);
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(list)); } catch {}
  }
  function renderSaved() {
    const { $, esc } = ctx, list = loadCodes();
    $('lookupSaved').hidden = !list.length;
    if (!list.length) return;
    $('lookupSaved').innerHTML = '<div class="lab">이 기기에서 보낸 요청</div>'
      + list.map(x => `<div class="row1"><div><span>${esc(x.code)}</span><div class="meta">${esc(day(x.at))} 보냄</div></div><button type="button" class="btn small" data-code="${esc(x.code)}">결과 보기</button></div>`).join('')
      + '<p class="note">이 브라우저에만 적어 둔 것입니다. 브라우저 기록을 지우면 사라집니다.</p>';
  }
  function openLookup() {
    ctx.$('paneLookup').reset(); ctx.$('lookupResult').innerHTML = ''; ctx.$('errLookup').hidden = true;
    renderSaved();
    ctx.openPane('lookup', '삭제 요청 결과 보기');
  }

  // "내 제보"에 삭제 요청 소식을 붙인다. 가려진 제보에는 사유와 기한, 이유 적는 칸. 판단이 끝난 것은 결과.
  // 운영자가 지운 제보는 목록에 없으므로 맨 위에 따로 적는다.
  async function decorateMine(listEl) {
    const { esc } = ctx;
    const r = await ctx.api('/api/me/takedowns').catch(() => null);
    if (!r || !r.ok) return;
    for (const t of r.body) {
      const item = t.report_id ? listEl.querySelector(`[data-id="${t.report_id}"]`) : null;
      if (t.status === 'waiting' && item) {
        const box = document.createElement('div'); box.className = 'tdbox';
        box.innerHTML = `<p class="note">신고가 들어왔습니다. 이유: ${esc(t.reason_name.replace(/^내 /, ''))}. ${esc(day(t.due_at))}까지 결과를 알려 드립니다.</p>`
          + (t.objection ? `<div class="bub me"><small>내가 적은 이유</small>${esc(t.objection)}</div>`
            : `<label class="lab">남아야 하는 이유<span>적지 않아도 됩니다</span></label><textarea maxlength="${MAX}" aria-label="남아야 하는 이유"></textarea><button type="button" class="btn small">이유 보내기</button><p class="err" hidden></p>`);
        const btn = box.querySelector('button');
        if (btn) btn.addEventListener('click', async () => {
          const body = box.querySelector('textarea').value.trim(), err = box.querySelector('.err');
          if (!body) { showErr(err, '이유를 적어 주세요.'); return; }
          btn.disabled = true;
          const res = await ctx.api(`/api/me/takedowns/${t.id}/objection`, { method: 'POST', body: { body } }).catch(() => null);
          btn.disabled = false;
          if (!res || !res.ok) { showErr(err, failText(res, '보내지 못했습니다. 잠시 뒤 다시 눌러 주세요.')); return; }
          box.querySelector('label').remove(); box.querySelector('textarea').remove(); btn.remove(); err.remove();
          box.insertAdjacentHTML('beforeend', `<div class="bub me"><small>내가 적은 이유</small>${esc(body)}</div>`);
          ctx.result.objection = true;
        });
        item.querySelector('.acts').before(box);
      } else if (t.status === 'decided') {
        const html = `<div class="bub op"><small>운영자 · ${esc(day(t.answered_at))} · 신고 결과</small><b>${esc(DECISION[t.decision] || '')}</b><br>${esc(t.note || '')}</div>`;
        if (item) item.querySelector('.acts').insertAdjacentHTML('beforebegin', html);
        else {
          const el = document.createElement('div'); el.className = 'item';
          el.innerHTML = `<div class="line1"><b>${esc({ unofficial_spot: '비공식 배출 장소', litter_bin: '쓰레기통 장소' }[t.report_code] || '무단투기 장소')}</b><span class="state no">운영자가 지움</span></div><div class="meta">${esc(day(t.report_requested))} 접수</div>` + html;
          listEl.prepend(el);
        }
      }
    }
    refreshUnread();
  }

  return { setup, refreshUnread, openList, openTakedown, openLookup, decorateMine, unread: () => unread };
})();
