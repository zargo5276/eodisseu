// index.html의 화면 코드. 보안 설정(_headers의 script-src)이 HTML 안에 적은 코드를 막으므로 이 파일로 옮겼다(2026-12-07). HTML 안에 <script>…</script>나 onclick= 같은 코드를 다시 쓰지 않는다.
(async function () {
  const C = window.EODISSEU;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // 지도 표시의 이름은 "○○ 장소"로 맞춘다: 공식 배출 장소, 무단투기 장소, 비공식 배출 장소, 가려 둔 장소
  const KIND = { dumping: { name: '무단투기 장소', image: 'dumping' }, unofficial_spot: { name: '비공식 배출 장소', image: 'spot' }, litter_bin: { name: '쓰레기통 장소', image: 'bin' } };
  const BIN_KIND = { general: '일반쓰레기', recycle: '재활용', both: '일반쓰레기와 재활용' };
  const HELP_PAGES = 4;
  const MEMO_MAX = 200;
  $('areaName').textContent = C.area.name;

  // 화면을 확인하는 프로그램이 읽는 값. 사람에게는 쓰이지 않는다.
  const result = window.__result = { ready: false, places: 0, reports: 0, mode: 'browse', error: '' };
  const notice = text => { $('notice').textContent = text; $('notice').hidden = !text; };

  // 자판이 올라오면 가려지는 높이를 --kb에 넣는다. 판(.sheet)이 그만큼 위에 앉는다. (dvh는 자판을 셈하지 않는다)
  if (window.visualViewport) {
    const fit = () => document.documentElement.style.setProperty('--kb', Math.max(0, window.innerHeight - visualViewport.height - visualViewport.offsetTop) + 'px');
    visualViewport.addEventListener('resize', fit); visualViewport.addEventListener('scroll', fit);
  }

  let map;
  try { map = await EodisseuMap.create($('map'), { zoomControl: false }); }
  catch (e) { notice('지도를 불러오지 못했습니다. ' + e.message); result.error = e.message; result.ready = true; return; }
  window.__map = map;   // 시험 프로그램이 지도를 옮길 때 쓴다(shot-allmap)

  window.__mapLevel = () => map.level();   // 시험 프로그램이 지도의 단계를 읽을 때 쓴다

  // ---------- 상태 ----------
  // 확대·축소 단추는 2026-12-04 사용자 요청으로 뺐다(두 손가락으로 한다). "내 위치로"는 오른쪽 아래, 보이는 아래 띠 바로 위에 둔다
  const placeLoc = () => { const bar = [$('barBrowse'), $('barAim'), $('acct')].find(el => el && !el.hidden && el.getClientRects().length > 0); document.documentElement.style.setProperty('--barh', (bar ? bar.offsetHeight : 0) + 'px'); };
  if (window.ResizeObserver) { const ro = new ResizeObserver(placeLoc); ['barBrowse', 'barAim', 'acct'].forEach(id => $(id) && ro.observe($(id))); }
  let lastSent = null;
  const placeMarkers = new Map();   // 배출 장소의 번호 → 지도의 표시
  // 바로잡기를 끝내거나 그만둘 때 부른다. 원래 자리의 봉투를 초록으로 되돌린다.
  function clearFix() { if (fix && placeMarkers.has(fix.id)) placeMarkers.get(fix.id).setKind('official'); fix = null; cleanupOf = null; }
  let cleanupOf = null;
  const placePos = []; let dayText = d => (d || '').replaceAll('+', ', ');
  const nearestPlace = pos => { let best = null; for (const x of placePos) { const d = meters(pos, x.pos); if (d <= 500 && (!best || d < best.d)) best = { p: x.p, d }; } return best; };   // 치워졌다고 알리는 중이면 { id, name } (그 무단투기·비공식 배출 장소 제보)
  let fix = null;         // 배출 장소의 위치를 바로잡는 중이면 { id, name, from }. from은 지금 지도에 찍힌 자리(카카오가 준 좌표, 저장하지 않는다)
  let requestId = null;   // 이 제보의 번호. 같은 제보를 다시 보내도 서버가 한 건으로 알아본다
  const TEXT = {
    report: { guide: '지도를 움직여 표시를 맞추세요', guideSub: '지도를 누르면 그 자리가 가운데로 옵니다', title: '무엇을 알리나요', memo: '메모 (선택)',
      // 줄마다 가운뎃점(2026-12-04 사용자가 적어 준 문구 그대로). #noteText가 줄바꿈을 살린다(white-space: pre-line)
      note: '· 메모는 지도에서 누구나 볼 수 있습니다.\n· 이름, 전화번호, 집 주소는 적지 마세요.\n· 보내기 이후 수정은 불가합니다.\n· 사진에 포함된 얼굴은 가려집니다.',
      done: '확인을 거쳐 지도에 올라갑니다. 그 전까지는 나에게만 보입니다. 보통 3일 안에 확인합니다.' },
    // 쓰레기통 장소를 골랐을 때 바뀌는 글. 메모는 "찾아가는 힌트"로 받는다(국내 앱 쓰담: "길찾기 힌트가 될 수 있는 쓰레기통 이름")
    bin: { memo: '찾아가는 힌트 (선택)', hint: '예: 버스 정류장 옆, 편의점 앞',
      note: '· 힌트는 지도에서 누구나 볼 수 있습니다.\n· 이름, 전화번호, 집 주소는 적지 마세요.\n· 집이나 가게의 통은 올리지 않습니다.\n· 보내기 이후 수정은 불가합니다.\n· 사진에 포함된 얼굴은 가려집니다.',
      done: '확인을 거쳐 지도에 올라갑니다. 그 전까지는 나에게만 보입니다. 보통 3일 안에 확인합니다.' },
    // 치워졌어요(2026-12-03 늦은 밤): 지도의 무단투기·비공식 배출 장소 제보가 치워졌다고 알린다. 자리는 그 제보의 자리라 고르지 않는다
    cleanup: { guide: '', guideSub: '', title: '치워졌다고 알리기', memo: '보신 것 (선택)',
      note: '· 치운 뒤의 모습을 같은 자리에서 찍어 주세요.\n· 확인되면 지도에서 내려갑니다.\n· 이 사진과 메모는 다른 분들에게 보이지 않습니다.',
      done: '고맙습니다. 확인되면 지도에서 내려갑니다.' },
    fix: { guide: '맞는 자리에 표시를 맞추세요', guideSub: '', title: '배출 장소 위치 바로잡기', memo: '무엇이 틀렸나요 (선택)',
      note: '· 이 알림은 다른 분들에게 보이지 않습니다.\n· 보내기 이후 수정은 불가합니다.',
      done: '고맙습니다. 확인되면 지도의 자리를 고칩니다.' },
  };
  function applyText() {
    const t = cleanupOf ? TEXT.cleanup : fix ? TEXT.fix : TEXT.report;
    $('guideMain').textContent = t.guide; $('guideSub').textContent = fix ? `${fix.name}의 위치를 바로잡습니다` : t.guideSub;
    $('sheetTitle').textContent = t.title; $('memoLabel').textContent = t.memo; $('noteText').textContent = t.note;
    $('kinds').hidden = Boolean(fix || cleanupOf); $('fixName').hidden = !(fix || cleanupOf); $('fixName').textContent = fix ? fix.name : cleanupOf ? cleanupOf.name : '';
    if (fix || cleanupOf) { $('errKind').hidden = true; $('near').hidden = true; }
    $('showNameRow').hidden = Boolean(fix || cleanupOf);   // 바로잡기는 공개 지도에 찍히지 않으므로 닉네임 공개를 묻지 않는다
    applyKindText();
  }
  // 고른 종류에 따라 메모 칸의 이름과 안내 글을 바꾸고, 쓰레기통일 때만 "버릴 수 있는 것"을 보인다
  function applyKindText() {
    const bin = !fix && !cleanupOf && (document.querySelector('input[name="kind"]:checked') || {}).value === 'litter_bin';
    const t = cleanupOf ? TEXT.cleanup : fix ? TEXT.fix : bin ? TEXT.bin : TEXT.report;
    $('binKinds').hidden = !bin;
    $('memoLabel').textContent = t.memo; $('noteText').textContent = t.note; $('memo').placeholder = bin ? TEXT.bin.hint : '';
    if (!bin) document.querySelectorAll('input[name="binKind"]').forEach(el => { el.checked = false; });
  }
  applyText(); $('doneText').textContent = TEXT.report.done;
  // 가리기 전 사진을 어떻게 하는지 알린다. 설정(config.js의 keepOriginal)을 따른다.
  $('coverKeepNote').textContent = C.keepOriginal ? '지도에는 가린 사진만 보입니다. 가리기 전 사진은 구청 담당자만 볼 수 있게 따로 보관합니다.' : '가린 사진만 보냅니다. 가리기 전 사진은 이 휴대폰을 떠나지 않습니다.';
  let mode = 'browse', chosen = null, sending = false, doneNext = false, addrTimer = 0, addrSeq = 0;
  const reports = [];   // 서버가 내준 열린 제보. 위치는 정한 자리 그대로(2026-12-04부터, 약 1m 단위).
  const inside = p => p.lat >= C.area.latMin && p.lat <= C.area.latMax && p.lng >= C.area.longMin && p.lng <= C.area.longMax;
  const meters = (a, b) => { const R = 6371000, r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r; return Math.sqrt(x * x + y * y) * R; };

  // 표시를 누르면 아래 칸에 그 내용을 보여 준다. 묻는 칸이 떠 있으면 그것은 접는다.
  // action을 주면 칸 아래에 단추 하나를 붙인다: { label, run }
  let cardRun = null;
  function showCard(html, action) {
    closePanels();
    $('cardBody').innerHTML = html; $('card').hidden = false; $('barBrowse').classList.add('carding');
    if (window.EodisseuMemo && html.includes('data-memo-count')) EodisseuMemo.fill();
    $('btnCardAction').hidden = !action; cardRun = action ? action.run : null;
    if (action) $('btnCardAction').textContent = action.label;
    placeLoc(); result.card = true;
  }
  function hideCard() { $('card').hidden = true; $('barBrowse').classList.remove('carding'); placeLoc(); result.card = false; }
  $('btnCardAction').addEventListener('click', () => { if (cardRun) cardRun(); });

  // ---------- 필터와 아이콘 설명 (2026-12-04 사용자 요청) ----------
  // 한 번에 하나만 열린다. 여는 동안 검색창과 두 단추는 숨고, 칸은 검색창이 있던 자리에 붙는다. 지도를 누르거나 끌면 닫힌다.
  let openPanel = null;
  function setPanel(name) {
    openPanel = name;
    $('filterPanel').hidden = !isPC() && name !== 'filter'; $('legendPanel').hidden = name !== 'legend';   // PC에서는 필터가 패널에 늘 펼쳐져 있다
    document.body.classList.toggle('panel-open', Boolean(name));
    if (name) { if (!$('card').hidden) hideCard(); $(name === 'filter' ? 'filterTitle' : 'legendTitle').focus(); }
    result.panel = name;
  }
  function closePanels() { if (openPanel) { const was = openPanel; setPanel(null); $(was === 'filter' ? 'btnFilter' : 'btnLegend').focus({ preventScroll: true }); } }
  // PC 화면(창 너비 1024px 이상): 필터 목록을 왼쪽 패널 안으로 옮겨 늘 펼쳐 두고, 좁아지면 원래 자리(지도 위에 열리는 칸)로 되돌린다.
  //   지도 칸의 크기가 바뀌므로 카카오 지도에 다시 그리라고 알린다(map.relayout). 근거: sketch/pc-layout.html, 참고자료/사용후_개선_조사/PC_화면/
  const pcQuery = matchMedia('(min-width: 1024px)');
  function isPC() { return pcQuery.matches; }
  const filterHome = $('filterPanel').parentNode, filterNext = $('filterPanel').nextSibling;
  function placeForWidth() {
    const fp = $('filterPanel');
    if (isPC()) { $('barBrowse').querySelector('.inner').appendChild(fp); fp.hidden = false; }
    else { filterHome.insertBefore(fp, filterNext); fp.hidden = openPanel !== 'filter'; }
    try { map.relayout(); } catch {}
    result.pc = isPC();
  }
  pcQuery.addEventListener('change', placeForWidth);
  placeForWidth();
  $('btnZoomPlus').addEventListener('click', () => map.zoom(1));
  $('btnZoomMinus').addEventListener('click', () => map.zoom(-1));
  $('btnFilter').addEventListener('click', () => setPanel('filter'));
  $('btnLegend').addEventListener('click', () => setPanel('legend'));
  $('btnFilterClose').addEventListener('click', closePanels);
  $('btnLegendClose').addEventListener('click', closePanels);
  map.onTap(() => { closePanels(); if (mode === 'browse' && !$('card').hidden) hideCard(); });
  // 종류별로 숨기기. 체크를 풀면 그 종류의 표시를 지도에서 뺀다(자료는 그대로). 일부를 숨기면 필터 단추에 빨간 점
  const PLACE_NEAR_LEVEL = 5;   // 다른 지역 배출 장소와 공공 쓰레기통이 보이는 단계(map.js publicLayer의 maxLevel)와 같게
  map.onMove(() => applyLayers());
  const layerOn = { official: true, dumping: true, spot: true, bin: true, binPublic: true };
  const layerOf = kind => ({ official: 'official', moving: 'official', dumping: 'dumping', spot: 'spot', bin: 'bin', hidden: null })[kind];
  function applyLayers() {
    for (const { handle, r } of markerById.values()) { const l = layerOf(r.hidden ? 'hidden' : (KIND[r.service_code] || {}).image); handle.setVisible(l ? layerOn[l] : true); }
    // 하양읍의 공식 배출 장소도 다른 지역처럼 지도를 가까이(단계 5 이하) 했을 때만 보인다(2026-12-04 사용자: "경산시 하양읍은 축소해도 봉투가 보이니 확대해야만 보이게").
    //   자리를 바로잡는 중인 봉투는 단계와 상관없이 보인다
    const nearEnough = map.level() <= PLACE_NEAR_LEVEL;
    for (const [id, h] of placeMarkers) h.setVisible(layerOn.official && (nearEnough || (fix && fix.id === id)));
    try { for (const l of placeLayers.values()) if (l) l.setOff(!layerOn.official); } catch {}   // 지역 자료가 아직 읽히기 전이면 건너뛴다
    if (pbLayer) pbLayer.setOff(!layerOn.binPublic);
    try { for (const m of addrMarkers.values()) if (m.handle) m.handle.setVisible(layerOn[m.kind]); } catch {}   // 주소만 공개된 곳의 표시(아래 autoAddr가 찍는다)
    $('filterDot').hidden = Object.values(layerOn).every(Boolean);
    result.layers = { ...layerOn };
  }
  document.querySelectorAll('#filterPanel input[data-layer]').forEach(cb => cb.addEventListener('change', () => { layerOn[cb.dataset.layer] = cb.checked; applyLayers(); }));

  // ---------- 머리 줄의 지역 이름과 지역 찾기 ----------
  // 지도가 멈추고 0.4초 뒤, 가운데가 200m 넘게 움직였거나 확대 단계가 바뀌었을 때만 카카오에 묻는다. 이름은 화면에 보이기만 한다(저장하지 않음)
  let regionTimer = 0, regionAt = null, regionLevel = 0;
  const SIDO_SHORT = n => n.replace(/특별자치도$|특별자치시$|특별시$|광역시$|통합특별시$/, '').replace(/^(경상|전라|충청)(남|북)도$/, (m, a, b) => ({ 경상: '경', 전라: '전', 충청: '충' }[a] + b)).replace(/도$/, '');
  function refreshRegion() {
    clearTimeout(regionTimer);
    regionTimer = setTimeout(async () => {
      if (mode !== 'browse') return;
      const c = map.center(), lv = map.level();
      if (regionAt && meters(c, regionAt) < 200 && lv === regionLevel) return;
      regionAt = c; regionLevel = lv;
      const g = await map.regionAt(c).catch(() => null);
      if (!g) return;
      $('areaName').textContent = lv <= 7 ? [g.sigungu || SIDO_SHORT(g.sido), g.dong].filter(Boolean).join(' ') : [SIDO_SHORT(g.sido), g.sigungu].filter(Boolean).join(' ');
      result.areaName = $('areaName').textContent;
    }, 400);
  }
  map.onMove(refreshRegion);
  let regions = [], regionSido = null;
  function drawRegions() {
    const q = $('regionInput').value.trim().replace(/\s+/g, '');
    const list = $('regionList');
    let items;
    if (q) items = regions.flatMap(s => s.list.filter(n => n.replace(/\s+/g, '').includes(q) || (s.sido + n).replace(/\s+/g, '').includes(q)).map(n => ({ sido: s.sido, name: n })));
    else if (regionSido) items = (regions.find(s => s.sido === regionSido) || { list: [] }).list.map(n => ({ sido: regionSido, name: n }));
    else items = null;
    $('regionSidoName').textContent = !q && regionSido ? `${regionSido} ›` : q ? '찾은 곳' : '';
    if (!items) list.innerHTML = regions.map(s => `<button type="button" data-sido="${esc(s.sido)}">${esc(s.sido)}</button>`).join('');
    else list.innerHTML = items.length ? items.map(x => `<button type="button" data-go="${esc(x.sido + ' ' + x.name)}">${esc(x.name)}${q ? `<small>${esc(x.sido)}</small>` : ''}</button>`).join('') : '<p class="none">찾는 시·군·구가 없습니다. 이름을 다시 확인해 주세요.</p>';
  }
  $('regionList').addEventListener('click', async e => {
    const s = e.target.closest('[data-sido]'); if (s) { regionSido = s.dataset.sido; drawRegions(); return; }
    const g = e.target.closest('[data-go]'); if (!g) return;
    g.disabled = true;
    const ok = await map.goRegion(g.dataset.go.split(' ').filter((w, i, a) => !(i === 1 && a[0] === w)).join(' '));
    g.disabled = false;
    if (!ok) { notice('그 지역을 찾지 못했습니다. 지도를 움직여 찾아 주세요.'); }
    closeRegion(); result.region = g.dataset.go;
  });
  $('regionInput').addEventListener('input', drawRegions);
  $('btnRegionSido').addEventListener('click', () => { regionSido = null; $('regionInput').value = ''; drawRegions(); });
  async function openRegion() {
    if (!regions.length) { try { regions = await (await fetch('data/regions.json')).json(); } catch { notice('지역 목록을 불러오지 못했습니다.'); return; } }
    regionSido = null; $('regionInput').value = ''; drawRegions();
    setModal($('regionPanel'), true); $('regionInput').focus(); result.regionOpen = true;
  }
  function closeRegion() { setModal($('regionPanel'), false); $('btnRegion').focus({ preventScroll: true }); result.regionOpen = false; }
  $('btnRegion').addEventListener('click', openRegion);
  $('btnRegionClose').addEventListener('click', closeRegion);
  // 쓰레기통 카드의 "없어졌어요"("아직 있어요"는 2026-12-03 사용자 결정으로 뺐다). 로그인하고 닉네임을 정한 사람만 누를 수 있다(장난을 줄이려고)
  // 치워졌어요·없어졌어요를 누르면 한 번 묻는다(2026-12-04 사용자 요청: 화면이 어두워지고 위에 작은 글씨로 "제보하시겠습니까?", 아래에 [취소] [치워졌어요(빨강)])
  $('cardBody').addEventListener('click', e => {
    const b = e.target.closest('button[data-ask]'); if (!b) return;
    if (!A.token()) { const m = $('binMsg'); notice('로그인한 분만 알릴 수 있습니다. 오른쪽 위 메뉴에서 로그인해 주세요.'); if (m) m.textContent = ''; return; }
    const kind = b.dataset.ask, id = b.dataset.id;
    confirmAsk({ title: '제보하시겠습니까?', small: true, body: '', yes: kind === 'cleanup' ? '치워졌어요' : '없어졌어요',
      run: async () => {
        if (kind === 'cleanup') { const it = markerById.get(id); if (it) setTimeout(() => startCleanup(it.r), 0); return; }
        if (kind === 'pbgone') return pbGone(id, b);
        return binGone(id, b);
      } });
  });
  async function binGone(id, btn) {
    const say = text => { const m = $('binMsg'); if (m) m.textContent = text; };
    if (!A.token()) { say('로그인한 분만 알릴 수 있습니다. 오른쪽 위 메뉴에서 로그인해 주세요.'); return; }
    btn.disabled = true; btn.dataset.bin = 'gone'; btn.dataset.id = id;
    try {
      const res = await fetch(`${C.apiBase}/api/reports/${btn.dataset.id}/${btn.dataset.bin}`, { method: 'POST', headers: { authorization: 'Bearer ' + A.token() } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { say(res.status === 401 ? '로그인이 풀렸습니다. 다시 로그인해 주세요.' : res.status === 403 ? '닉네임을 먼저 정해 주세요.' : (body.error || '알리지 못했습니다. 잠시 뒤 다시 눌러 주세요') + '.'); btn.disabled = false; return; }
      const item = markerById.get(btn.dataset.id);
      if (item) { Object.assign(item.r, body); delete item.r.ok; showCard(reportCard(item.r)); }
      say(btn.dataset.bin === 'seen' ? '고맙습니다. 확인한 날을 오늘로 적었습니다.' : '고맙습니다. 확인되면 지도에서 내립니다.');
      result.bin = btn.dataset.bin;
    } catch { say('알리지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); btn.disabled = false; }
  }
  $('btnCardClose').addEventListener('click', hideCard);

  function setMode(next) {
    const prev = mode; mode = next; document.body.dataset.mode = next; result.mode = next;
    hideCard(); setPanel(null); closePane(); closeDrawer(false);
    requestAnimationFrame(placeLoc);
    if (next === 'pick') { map.lock(false); map.hidePin(); map.hideRing(); notice(''); map.setTapToCenter(false); $('btnPickCancel').focus(); return; }
    if (next === 'choose') { map.lock(true); map.hidePin(); map.setTapToCenter(false); notice(''); requestAnimationFrame(() => $('chooseTitle').focus()); return; }
    if (next === 'browse') clearFix();
    applyText();
    notice('');
    map.setTapToCenter(next === 'aim');
    if (next === 'aim') {
      map.lock(false); map.hidePin(); map.hideRing(); setAimPin();
      if (prev !== 'form') clearFound();
      if (chosen && prev === 'form') map.moveTo(chosen);       // 판 때문에 밀어 둔 지도를 정한 자리로 되돌린다
      else if (map.level() > 3) map.moveTo(map.center(), 3);   // 자리를 맞추기 좋게 가까이 당긴다
      refreshAddr();
      $('btnAimOk').focus();
    }
    if (next === 'form') {
      map.showPin(chosen, fix ? 'official' : cleanupOf ? 'dumping' : (KIND[kindOf()] || {}).image || 'pin'); map.lock(true);
      // 판이 지도의 아래쪽을 가리므로, 정한 자리가 남은 지도의 가운데에 오게 지도를 민다
      requestAnimationFrame(() => { map.shift(0, Math.round($('sheet').offsetHeight / 2)); $('sheetTitle').focus(); });
      refreshNear();
    }
    if (next === 'browse' || next === 'done') { map.lock(false); map.hidePin(); clearFound(); }
    if (next === 'browse') { map.hideRing(); if (prev !== 'browse') $('btnReport').focus(); }
    if (next === 'done') { if (lastSent) map.panTo(lastSent); $('doneTitle').focus(); }
  }
  // 휴대폰의 뒤로 가기가 한 걸음씩 되돌아가게 걸음마다 기록을 쌓는다
  const go = next => { history.pushState({ mode: next }, ''); setMode(next); };
  let cover = null, coverOk = false;   // 가리는 화면이 떠 있는 동안의 값
  addEventListener('popstate', e => {
    if (cover) { const c = cover; cover = null; c.close(coverOk); coverOk = false; return; }
    if (doneNext) { doneNext = false; setMode('done'); return; }
    setMode((e.state && e.state.mode) || 'browse');
    // 삭제할 제보를 고른 뒤 지도 보기로 돌아왔으면 그 제보의 삭제 요청 양식을 연다
    if (afterPick && mode === 'browse') { const r = afterPick; afterPick = null; openTakedownFor(r); }
  });
  let afterPick = null;
  if (history.state && history.state.mode) history.replaceState(null, '');

  // ---------- 계정 ----------
  // 지도 보기는 누구나 한다. 제보는 로그인하고 닉네임을 정한 사람만 한다 (2026-12-02 사용자 결정).
  const A = window.EodisseuAccount;
  const markerById = new Map();   // 제보 번호 → { handle, r }. 내 제보를 지우거나 닉네임 공개를 바꿀 때 지도의 표시도 고친다
  let pane = null;                // 계정 판에 보이는 칸: login, profile, menu, mine
  let afterLogin = null;          // 로그인과 닉네임 정하기를 마치면 이어서 할 일. 'report'면 자리 맞추기로 간다
  try { afterLogin = sessionStorage.getItem('eodisseu.after'); } catch {}   // 카카오에 다녀오는 동안 화면이 새로 열리므로 기기에 잠깐 둔다
  const remember = v => { afterLogin = v; try { v ? sessionStorage.setItem('eodisseu.after', v) : sessionStorage.removeItem('eodisseu.after'); } catch {} };
  const NICK = /^[가-힣A-Za-z0-9]{2,12}$/;   // 서버(src/worker.js)와 표(supabase/reports.sql)의 규칙과 같다

  // 계정 판 안의 칸(id가 pane으로 시작) 가운데 하나만 보인다. 문의함과 삭제 요청의 칸도 여기서 연다(inquiry.js가 title을 넘긴다).
  function openPane(name, title) {
    closeDrawer(false);
    pane = name; hideCard();
    const want = 'pane' + name[0].toUpperCase() + name.slice(1);
    for (const el of $('acct').querySelectorAll('.inner > [id^="pane"]')) el.hidden = el.id !== want;
    const me = A.profile();
    $('acctTitle').textContent = title || { login: '로그인', profile: me ? '닉네임 바꾸기' : '어디쓰에서 쓸 닉네임', mine: '마이페이지' }[name] || '';
    if (name === 'profile') {
      $('nickname').value = me ? me.nickname : '';   // 처음에는 빈 칸. 카카오 닉네임은 실명일 수 있어 채우지 않는다
      $('agrees').hidden = Boolean(me); $('errNick').hidden = true; $('errAgree').hidden = true;
      $('btnProfileSave').textContent = me ? '바꾸기' : '시작하기';
    }
    if (name === 'mine') loadMine();
    $('acct').hidden = false; $('barBrowse').hidden = true;
    result.pane = name;
    $('acctTitle').focus();
  }
  function closePane() {
    if (!pane) return;
    pane = null; result.pane = null;
    $('acct').hidden = true; $('barBrowse').hidden = false;
  }
  // 아직 읽지 않은 문의 답과 내 제보에 온 삭제 요청 소식. 있으면 계정 단추와 메뉴에 빨간 점을 붙인다.
  let unreadNow = { inquiries: 0, takedowns: 0 };
  function refreshChip() {
    const me = A.profile();
    $('chipText').textContent = !A.signedIn() ? '로그인' : me ? me.nickname : '닉네임 정하기';
    // 새 소식 수(문의 답, 내 제보의 승인·반려·신고 판단)를 이름 옆 빨간 동그라미에 숫자로. 마이페이지를 열면 서버가 읽은 것으로 적어 사라진다
    const n = A.signedIn() && me ? unreadNow.inquiries + unreadNow.takedowns + (unreadNow.reviews || 0) : 0;
    $('badge').hidden = !n; $('badge').textContent = n > 99 ? '99+' : String(n); $('badge').setAttribute('aria-label', `새 소식 ${n}건`);
    result.signedIn = A.signedIn(); result.nickname = me ? me.nickname : null;
    drawerState();
  }

  // ---------- 오른쪽 메뉴 ----------
  // 로그인 전(out), 닉네임 전(new), 닉네임까지 정함(in)에 따라 보이는 줄이 다르다. 삭제 요청과 처리방침은 언제나 보인다.
  function drawerState() {
    const st = !A.signedIn() ? 'out' : A.profile() ? 'in' : 'new';
    for (const el of $('drawer').querySelectorAll('[data-show]')) el.hidden = !el.dataset.show.split(' ').includes(st);
    const me = A.profile();
    $('drawerTitle').textContent = me ? me.nickname : '어디쓰';
    $('nickNow').textContent = me ? `지금 닉네임: ${me.nickname}` : '';
  }
  let drawerOpen = false;
  function openDrawer() {
    remember(null); closePane(); hideCard(); setPanel(null);
    drawerState(); menuNotes();
    $('drawer').hidden = false; $('drawerScrim').hidden = false; drawerOpen = true;
    $('btnAccount').setAttribute('aria-expanded', 'true');
    for (const c of document.body.children) if (!['drawer', 'drawerScrim'].includes(c.id) && c.tagName !== 'SCRIPT') c.inert = true;
    $('drawerTitle').focus(); result.drawer = true;
  }
  function closeDrawer(focusBack = true) {
    if (!drawerOpen) return;
    drawerOpen = false; $('drawer').hidden = true; $('drawerScrim').hidden = true;
    $('btnAccount').setAttribute('aria-expanded', 'false');
    for (const c of document.body.children) c.inert = false;
    if (focusBack) $('btnAccount').focus();
    result.drawer = false;
  }
  $('btnDrawerClose').addEventListener('click', () => closeDrawer());
  $('drawerScrim').addEventListener('click', () => closeDrawer());
  // 로그인 단추 넷(아래 판의 카카오·네이버, 메뉴의 카카오·네이버). provider는 Supabase의 사용자 정의 제공자 이름이다
  const LOGIN = { kakao: { provider: 'custom:kakao', name: '카카오' }, naver: { provider: 'custom:naver', name: '네이버' } };
  async function startLogin(which) {
    result.loginStart = LOGIN[which].provider;
    try { await A.signIn(LOGIN[which].provider); }
    catch (e) { closeDrawer(); notice(`${LOGIN[which].name} 로그인을 시작하지 못했습니다. 잠시 뒤 다시 눌러 주세요.`); result.error = 'signin ' + e.message; }
  }
  $('btnDrawerKakao').addEventListener('click', () => startLogin('kakao'));
  $('btnDrawerNaver').addEventListener('click', () => startLogin('naver'));
  $('btnNaver').addEventListener('click', () => startLogin('naver'));
  $('btnDrawerNick').addEventListener('click', () => openPane('profile'));

  // ---------- 삭제할 제보 고르기 ----------
  // 메뉴의 "삭제 요청" → 지도가 고르기 모드가 된다 → 빨강·노랑 봉투를 누르면 그 제보의 삭제 요청 양식이 열린다.
  $('btnTakedown').addEventListener('click', () => { closeDrawer(false); go('pick'); });
  $('btnPickCancel').addEventListener('click', () => history.back());
  // 고르기 모드에서 제보 표시를 눌렀을 때
  function pickReport(r) {
    if (r.hidden) { notice('이미 신고가 들어와 가려 둔 제보입니다. 다른 제보를 눌러 주세요.'); return; }
    if (r.takedown_closed) { notice('운영자가 신고를 판단해 다시 보이게 한 제보라 다시 신고할 수 없습니다. 문의함으로 알려 주세요.'); return; }
    afterPick = r; history.back();   // 고르기 모드를 닫고(뒤로 가기 기록도 하나 줄인다) 지도 보기로 돌아온 뒤 양식을 연다
  }
  function openTakedownFor(r) {
    const memo = r.description ? `<div>${esc(r.description.length > 60 ? r.description.slice(0, 60) + '…' : r.description)}</div>` : '';
    EodisseuInquiry.openTakedown({ type: 'report', id: r.service_request_id }, `<b>${esc(KIND[r.service_code].name)}</b><span class="meta">${esc(dayOf(r.requested_datetime))} 접수${r.has_photo ? ' · 사진 1장' : ''}</span>${memo}`);
    result.picked = r.service_request_id;
  }
  // 신고하기: 지도 카드의 "신고하기"와 장소 메모의 "신고하기". 로그인한 분만(2026-12-04 사용자 결정)
  function openReport(t) {
    if (!readyToReport(null)) return;
    if (t.type === 'memo') { EodisseuInquiry.openTakedown({ type: 'memo', id: t.id }, `<b>장소 메모</b><div>${esc(t.text.length > 60 ? t.text.slice(0, 60) + '…' : t.text)}</div>`); return; }
    const it = markerById.get(t.id); if (it) openTakedownFor(it.r);
  }
  $('cardBody').addEventListener('click', e => { const b = e.target.closest('button[data-report]'); if (b) openReport({ type: 'report', id: b.dataset.report }); });

  // ---------- 지도 표시의 뜻 (도움말) ----------
  let helpPage = 1;
  function showHelpPage(n) {
    helpPage = n; $('helpPage1').hidden = n !== 1; $('helpPage2').hidden = n !== 2; $('helpPage3').hidden = n !== 3; $('helpPage4').hidden = n !== 4;
    $('helpPg').textContent = `${n} / ${HELP_PAGES}`; $('btnHelpPrev').disabled = n === 1; $('btnHelpNext').textContent = n === HELP_PAGES ? '닫기' : '다음';
    result.helpPage = n;
  }
  $('btnHelp').addEventListener('click', () => { showHelpPage(1); setModal($('help'), true); $('helpTitle').focus(); });
  const closeHelp = () => { setModal($('help'), false); $('btnHelp').focus(); result.helpPage = 0; };
  $('btnHelpClose').addEventListener('click', closeHelp);
  $('btnHelpPrev').addEventListener('click', () => showHelpPage(Math.max(1, helpPage - 1)));
  $('btnHelpNext').addEventListener('click', () => { if (helpPage < HELP_PAGES) showHelpPage(helpPage + 1); else closeHelp(); });
  $('help').addEventListener('click', e => { if (e.target === $('help')) closeHelp(); });   // 창 바깥의 어두운 곳을 눌러도 닫힌다
  function menuNotes() {
    $('inqNote').innerHTML = unreadNow.inquiries ? `새 답 ${unreadNow.inquiries}개<i class="dot"></i>` : '문의를 보내고 답을 봅니다. 개인정보 요청도 여기서 합니다';
    const news = unreadNow.takedowns + (unreadNow.reviews || 0);
    $('mineCount').innerHTML = news ? `내 제보에 새 소식 ${news}건<i class="dot"></i>` : '로그인 정보, 닉네임, 보낸 제보';
  }
  EodisseuInquiry.setup({
    $, esc, api: A.api, notice, openPane, closePane, result,
    onUnread: u => { unreadNow = u; refreshChip(); menuNotes(); result.unread = u; },
    // 삭제 요청을 보내자마자 지도의 표시를 회색으로 바꾼다. 누르면 "가려 둔 제보"가 보인다.
    onHidden: (id, at) => { const m = markerById.get(id); if (m) { m.r.hidden = true; m.r.hidden_at = at; m.handle.setKind('hidden'); } },
  });
  $('btnInq').addEventListener('click', () => EodisseuInquiry.openList());
  // 로그인하지 않아도 쓰는 칸. 로그인 상태가 바뀌어도 닫지 않는다.
  const OPEN_PANES = ['login', 'td', 'tdDone', 'lookup'];
  A.onChange(({ signedIn, profile }) => {
    setTimeout(myFromHash, 0);
    if (!signedIn) { unreadNow = { inquiries: 0, takedowns: 0 }; refreshChip(); if (pane && !OPEN_PANES.includes(pane)) closePane(); return; }
    refreshChip();
    if (!profile) { if (mode === 'browse' && pane !== 'profile') openPane('profile'); return; }   // 처음 로그인한 사람
    EodisseuInquiry.refreshUnread();
    A.api('/api/me/reports').then(r => { if (r.ok) r.body.filter(x => x.review && !['approved', 'rejected'].includes(x.review)).forEach(addReport); }).catch(() => {});
    if (afterLogin === 'report' && mode === 'browse') { remember(null); closePane(); clearFix(); go('aim'); }
    else if (pane === 'login') closePane();
  });
  // 제보하기와 "위치가 틀려요" 앞에서 부른다. 로그인과 닉네임이 다 되어 있으면 참.
  function readyToReport(next) {
    if (!A.signedIn()) { remember(next); openPane('login'); return false; }
    if (!A.profile()) { remember(next); openPane('profile'); return false; }
    return true;
  }
  // 위쪽 띠의 메뉴 단추(로그인 / 닉네임): 누구에게나 오른쪽 메뉴를 연다
  $('btnAccount').addEventListener('click', () => { if (drawerOpen) closeDrawer(); else openDrawer(); });
  $('btnAcctClose').addEventListener('click', () => { remember(null); closePane(); $('btnAccount').focus(); });
  $('btnKakao').addEventListener('click', () => startLogin('kakao'));
  const showErr = (box, textEl, text) => { if (textEl) textEl.textContent = text; box.hidden = false; };
  $('paneProfile').addEventListener('submit', async e => {
    e.preventDefault();
    const nick = $('nickname').value.trim(), first = !A.profile();
    $('errNick').hidden = true; $('errAgree').hidden = true;
    if (!NICK.test(nick)) { showErr($('errNick'), $('errNickText'), '닉네임은 2~12자의 한글, 영문, 숫자로 적어 주세요. 띄어쓰기와 기호는 쓸 수 없습니다.'); $('nickname').focus(); return; }
    // 빠진 칸에 맞춰 무엇을 하면 되는지 알린다 (KRDS 오류 패턴: 문제를 분명히, 고치는 방법을 함께)
    if (first && !($('agAge').checked && $('agTerms').checked)) {
      const age = $('agAge').checked, terms = $('agTerms').checked;
      $('errAgreeText').textContent = !age && !terms ? '만 14세 이상 확인과 이용약관 동의에 체크해 주세요.' : !age ? '만 14세 이상인지 확인하고 체크해 주세요.' : '이용약관을 확인하고 동의에 체크해 주세요.';
      $('errAgree').hidden = false; (age ? $('agTerms') : $('agAge')).focus(); return;
    }
    $('btnProfileSave').disabled = true;
    try {
      const r = await A.saveProfile(nick, first ? { age14: true, terms: true } : {});
      if (r.status === 409) { showErr($('errNick'), $('errNickText'), '이미 쓰는 닉네임입니다. 다른 닉네임을 적어 주세요.'); $('nickname').focus(); return; }
      if (!r.ok) { showErr($('errNick'), $('errNickText'), (r.body && r.body.error ? r.body.error + '.' : '저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요.')); return; }
      // 닉네임이 바뀌었으면 지도에 이미 찍힌 내 공개 제보의 닉네임도 바꾼다
      if (!first) { const mineNow = await A.api('/api/me/reports'); if (mineNow.ok) mineNow.body.forEach(x => { const m = markerById.get(x.service_request_id); if (m) m.r.nickname = x.nickname; }); }
      if (pane === 'profile') closePane();
    } catch { showErr($('errNick'), $('errNickText'), '인터넷 연결을 확인하고 다시 눌러 주세요.'); }
    finally { $('btnProfileSave').disabled = false; }
  });
  $('btnMine').addEventListener('click', () => myGo('home'));
  $('btnRename').addEventListener('click', () => openPane('profile'));
  $('btnLogout').addEventListener('click', async () => { closeDrawer(); await A.signOut(); });
  $('btnLeave').addEventListener('click', () => confirmAsk({
    title: '어디쓰에서 탈퇴할까요?',
    body: '<p>계정과 닉네임, 동의 기록이 지워집니다.</p><ul><li>보낸 제보는 지도에 남고, 닉네임 대신 "닉네임 비공개"로 보입니다.</li><li>제보까지 지우려면 탈퇴 전에 내 제보에서 지워 주세요.</li><li>카카오나 네이버 쪽의 연결 기록은 그 회사의 계정 설정에서 끊을 수 있습니다.</li></ul>',
    yes: '탈퇴하기',
    run: async () => {
      const mineNow = await A.api('/api/me/reports');
      const r = await A.leave();
      if (!r.ok) { notice('탈퇴하지 못했습니다. 잠시 뒤 다시 해 주세요.'); return; }
      if (mineNow.ok) mineNow.body.forEach(x => { const m = markerById.get(x.service_request_id); if (m) m.r.nickname = null; });
      closePane(); notice('탈퇴했습니다. 그동안 써 주셔서 고맙습니다.'); result.left = true;
    },
  }));

  // ---------- 마이페이지 (2026-12-04, 사용자: "마이페이지를 누르면 지도 아래 튀어나오는 칸이 아니라 별도 화면으로". 스케치 sketch/mypage.html) ----------
  // 휴대폰은 화면 전체, PC는 왼쪽 패널이 마이페이지가 된다. 주소 끝에 #my, #my/reports, #my/reports/번호, #my/memos가 붙고
  // 왼쪽 위 ←와 휴대폰의 뒤로 가기가 한 걸음씩 돌아온다(KRDS 뒤로가기: 상단바 좌측, 기기 뒤로 가기와 같게). 근거: 참고자료/사용후_개선_조사/마이페이지/
  let myView = null, myReports = null, myMemos = null, myFilter = 'all';
  let myPushed = 0;   // 마이페이지 안에서 쌓은 뒤로 가기 기록 수. 0이면 ←가 사이트 밖으로 나가지 않고 한 단계 위로 바꾼다
  const MY_TITLE = { home: '마이페이지', reports: '내 제보', memos: '내 장소 메모' };
  // 제보 하나의 상태: 배지 하나(글, 색)와 고르기 칸(check 확인 중, on 지도에 보임, end 끝남), 단계 표시
  function myState(x) {
    const canceled = x.status === 'closed' && /취소/.test(x.status_notes || '');
    if (canceled) return { text: '취소함', cls: 'b-end', group: 'end', steps: ['보냄', '취소함'], at: 1 };
    if (x.service_code === 'place_fix') return { text: '운영자만 봄', cls: 'b-wait', group: x.status === 'closed' ? 'end' : 'check', steps: ['보냄', '확인'], at: x.status === 'closed' ? 1 : 0 };
    if (x.review === 'rejected') return { text: '반려됨', cls: 'b-rej', group: 'end', steps: ['보냄', '반려됨'], at: 1 };
    if (x.status === 'closed') return { text: '지도에서 내림', cls: 'b-end', group: 'end', steps: ['보냄', '확인 중', '지도에 보임', '지도에서 내림'], at: 3 };
    if (x.hidden) return { text: '가려짐', cls: 'b-hid', group: 'check', steps: ['보냄', '확인 중', '지도에 보임', '지도에서 내림'], at: 2 };
    if (x.review && x.review !== 'approved') return { text: '확인 중', cls: 'b-wait', group: 'check', steps: ['보냄', '확인 중', '지도에 보임', '지도에서 내림'], at: 1 };
    return { text: '지도에 보임', cls: 'b-on', group: 'on', steps: ['보냄', '확인 중', '지도에 보임', '지도에서 내림'], at: 2 };
  }
  const kindName = x => x.service_code === 'place_fix' ? '배출 장소 위치 바로잡기' : x.service_code === 'cleanup' ? '치워졌다는 제보' : KIND[x.service_code] ? KIND[x.service_code].name.replace(/ 제보$/, '') : x.service_code;
  const shortDay = iso => new Date(iso).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
  // 장소 메모가 달린 곳의 이름과 자리: 지도에 이미 읽힌 자료에서 찾는다(서버에 묻지 않는다)
  function memoPlace(target) {
    const [t, id] = [target.slice(0, 1), target.slice(2)];
    if (t === 'r') { const m = markerById.get(id); return m ? { name: KIND[m.r.service_code] ? KIND[m.r.service_code].name : '제보한 곳', pos: { lat: m.r.lat, lng: m.r.long } } : { name: '제보한 곳' }; }
    if (t === 'o') { const x = placePos.find(p => p.p.id === id); return x ? { name: x.p.place, pos: x.pos } : { name: '공식 배출 장소' }; }
    const b = publicBins.find(b => b.id === id); return b ? { name: '공공 쓰레기통' + (b.place ? ' · ' + b.place : ''), pos: b } : { name: '공공 쓰레기통' };
  }
  function myGo(view, push = true) {
    if (!A.signedIn() || !A.profile()) { openPane('login'); return; }
    const was = myView; myView = view;
    closeDrawer(false); hideCard();
    if (push === 'replace') history.replaceState({ mode: 'browse', my: view }, '', '#my' + (view === 'home' ? '' : '/' + view));
    else if (push) { history.pushState({ mode: 'browse', my: view }, '', '#my' + (view === 'home' ? '' : '/' + view)); myPushed++; }
    $('myPage').hidden = false; document.body.classList.add('my-open');
    const [base] = view.split('/');
    $('myTitle').textContent = base === 'reports' && view.includes('/') ? '내 제보' : MY_TITLE[base] || '마이페이지';
    $('btnMyBack').setAttribute('aria-label', view === 'home' ? '지도로 돌아가기' : '뒤로');
    $('btnMyBack').lastChild.textContent = isPC() && view === 'home' ? '지도로' : '';
    $('myBody').scrollTop = 0;
    if (base === 'home') myHome(); else if (base === 'reports') view.includes('/') ? myReport(view.split('/')[1]) : myReportList(); else if (base === 'memos') myMemoList();
    if (!was) $('myTitle').focus();
    result.my = view;
  }
  function myClose(push = true) {
    if (!myView) return;
    myView = null; myPushed = 0; $('myPage').hidden = true; document.body.classList.remove('my-open');
    if (push && location.hash.startsWith('#my')) history.replaceState(null, '', location.pathname + location.search);
    try { map.relayout(); } catch {}
    result.my = null;
  }
  // ←: 휴대폰의 뒤로 가기와 똑같이 한 걸음. 마이페이지를 주소로 바로 열어 앞 기록이 없으면 지도로 닫는다
  const myParent = v => v === 'home' ? null : v.includes('/') ? v.split('/')[0] : 'home';
  $('btnMyBack').addEventListener('click', () => {
    if (myPushed > 0) { history.back(); return; }
    const up = myView && myParent(myView);
    if (up) myGo(up, 'replace'); else myClose();
  });
  addEventListener('popstate', e => { const v = e.state && e.state.my; if (myPushed > 0) myPushed--; if (v) myGo(v, false); else myClose(false); });
  // 주소에 #my가 붙은 채 열면(새로고침, 공유한 주소) 로그인을 확인한 뒤 그 화면을 연다
  addEventListener('hashchange', () => { if (location.hash.startsWith('#my')) myFromHash(); });   // 주소창에서 #my를 붙였을 때
  function myFromHash() { const m = /^#my(?:\/(.+))?$/.exec(location.hash); if (m && !myView && A.signedIn() && A.profile()) myGo(m[1] || 'home', 'replace'); }
  async function myLoadReports() { const r = await A.api('/api/me/reports').catch(() => null); myReports = r && r.ok ? r.body : null; return myReports; }
  async function myHome() {
    const me = A.profile();
    $('myBody').innerHTML = `<div class="myprof"><b>${esc(me.nickname)}</b><span id="myProv">&nbsp;</span><div id="myNickRow"></div></div>`
      + `<div class="mysec">내 활동</div>`
      + `<button type="button" class="myrow" data-my="reports"><span>내 제보</span><span id="myRepBadge"></span><i aria-hidden="true">›</i></button>`
      + `<button type="button" class="myrow" data-my="memos"><span>내 장소 메모</span><small id="myMemoN"></small><i aria-hidden="true">›</i></button>`
      + `<button type="button" class="myrow" data-myact="inq"><span>문의함</span><span id="myInqBadge"></span><i aria-hidden="true">›</i></button>`
      + `<div class="mysec">안내</div>`
      + `<a class="myrow" href="terms.html"><span>이용약관</span><i aria-hidden="true">›</i></a><a class="myrow" href="privacy.html"><span><b>개인정보 처리방침</b></span><i aria-hidden="true">›</i></a><a class="myrow" href="bin-sources.html"><span>공공 자료 출처</span><i aria-hidden="true">›</i></a>`
      + `<div class="mysec">계정</div>`
      + `<button type="button" class="myrow dim" data-myact="logout"><span>로그아웃</span></button><button type="button" class="myrow dim" data-myact="leave"><span>탈퇴하기</span></button>`
      + `<p class="myid" id="myId"></p>`;
    // 로그인 수단, 계정 번호(문의할 때만 필요해 맨 아래 작게), 닉네임 바꾸기(바꾸면 180일 동안 다시 못 바꾼다)
    A.api('/api/me').then(r => {
      if (myView !== 'home' || !r || !r.ok) return;
      const prov = r.body.provider, uid = String(r.body.user_id || '');
      const changed = me.nickname_changed_at || (r.body.profile ? r.body.profile.nickname_changed_at : null);
      const next = changed ? new Date(new Date(changed).getTime() + 180 * 864e5) : null;
      $('myProv').textContent = `${prov === 'naver' ? '네이버' : prov === 'kakao' ? '카카오' : ''}로 로그인`;
      $('myNickRow').innerHTML = next && next > new Date() ? `<span class="meta">${esc(fullDay(next.toISOString()))}부터 닉네임을 다시 바꿀 수 있습니다</span>` : '<button type="button" class="btn small" data-myact="rename">닉네임 바꾸기</button>';
      if (uid) $('myId').textContent = `계정 번호 ${uid.slice(0, 8)}…${uid.slice(-4)} (문의할 때 알려 주세요)`;
    }).catch(() => {});
    const reps = await myLoadReports();
    if (myView !== 'home') return;
    const checking = (reps || []).filter(x => myState(x).group === 'check').length;
    $('myRepBadge').outerHTML = reps ? (checking ? `<span class="mybadge b-wait">확인 중 ${checking}</span>` : `<small>${reps.length}건</small>`) : '<small></small>';
    const inqNew = unreadNow.inquiries || 0;
    $('myInqBadge').outerHTML = inqNew ? `<span class="mybadge b-on">새 답변 ${inqNew}</span>` : '<small></small>';
    A.api('/api/me/memos').then(r => { myMemos = r && r.ok ? r.body : null; const el = $('myMemoN'); if (!el || !myMemos) return; const hid = myMemos.filter(m => m.hidden).length; el.outerHTML = hid ? `<span class="mybadge b-hid">가려짐 ${hid}</span>` : `<small id="myMemoN">${myMemos.length}개</small>`; }).catch(() => {});
  }
  async function myReportList() {
    $('myBody').innerHTML = '<p class="note mypad">불러오는 중</p>';
    const reps = myReports || await myLoadReports();
    if (!myView || !myView.startsWith('reports')) return;
    if (!reps) { $('myBody').innerHTML = '<p class="note mypad">내 제보를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</p>'; return; }
    const n = g => reps.filter(x => g === 'all' || myState(x).group === g).length;
    const tab = (g, name) => `<button type="button" class="mytab${myFilter === g ? ' on' : ''}" data-myfilter="${g}" aria-pressed="${myFilter === g}">${name} ${n(g)}</button>`;
    const rows = reps.filter(x => myFilter === 'all' || myState(x).group === myFilter);
    $('myBody').innerHTML = `<div class="mytabs">${tab('all', '전체')}${tab('check', '확인 중')}${tab('on', '지도에 보임')}${tab('end', '끝남')}</div>`
      + (rows.length ? rows.map(x => { const s = myState(x); return `<button type="button" class="myitem" data-my="reports/${esc(x.service_request_id)}"><span class="t"><b>${esc(kindName(x))}${x.news ? ' <i class="dot" aria-label="새 소식"></i>' : ''}</b><span class="mybadge ${s.cls}">${s.text}</span></span><span class="s">${esc(shortDay(x.requested_datetime))} 보냄${x.has_photo ? ' · 사진 1장' : ''}</span>${x.description ? `<span class="m">${esc(x.description)}</span>` : ''}</button>`; }).join('')
        : `<p class="note mypad">${reps.length ? '이 상태의 제보가 없습니다.' : '아직 보낸 제보가 없습니다.'}</p>`);
    result.mine = reps.length;
  }
  async function myReport(id) {
    const reps = myReports || await myLoadReports();
    const x = (reps || []).find(r => r.service_request_id === id);
    if (!x) { $('myBody').innerHTML = '<p class="note mypad">이 제보를 찾지 못했습니다.</p>'; return; }
    const s = myState(x);
    $('myTitle').textContent = kindName(x);
    const steps = s.steps.map((t, i) => `<li class="${i < s.at ? 'done' : i === s.at ? 'now' : ''}"${i === s.at ? ' aria-current="step"' : ''}>${t}</li>`).join('');
    $('myBody').innerHTML = `<div class="mypad"><span class="mybadge ${s.cls}">${s.text}</span><ol class="mysteps">${steps}</ol>`
      + (x.has_photo ? '<div id="myPhoto" class="myphoto"><span class="sub">사진을 불러오는 중</span></div>' : '')
      + (Number.isFinite(x.lat) && Number.isFinite(x.long) ? `<button type="button" class="btn small" data-myact="showmap">지도에서 보기</button>` : '') + '<div id="myDetail"></div></div>';
    // 내 제보의 사진은 로그인한 본인에게만 내준다. 그림 칸은 로그인 증명을 보낼 수 없어 직접 받아 그린다(받은 것은 이 화면에만)
    if (x.has_photo) fetch(`${C.apiBase}/api/me/reports/${encodeURIComponent(id)}/photo`, { headers: { authorization: 'Bearer ' + A.token() } })
      .then(r => r.ok ? r.blob() : null).then(b => { const box = $('myPhoto'); if (!box) return; box.innerHTML = b ? `<img class="photo" alt="보낸 사진(가린 사진)" src="${URL.createObjectURL(b)}">` : '<span class="sub">사진을 불러오지 못했습니다.</span>'; }).catch(() => {});
    // 예전 마이페이지의 한 줄(반려 이유, 신고 결과, 4주 물음, 제보 취소)을 그대로 쓴다. 제보 취소는 맨 아래
    const el = mineItem(x); el.classList.add('mydetail'); $('myDetail').append(el);
    await EodisseuInquiry.decorateMine($('myDetail'));
    result.myReport = id;
  }
  async function myMemoList() {
    $('myBody').innerHTML = '<p class="note mypad">불러오는 중</p>';
    const r = await A.api('/api/me/memos').catch(() => null);
    if (myView !== 'memos') return;
    if (!r || !r.ok) { $('myBody').innerHTML = '<p class="note mypad">내 메모를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</p>'; return; }
    myMemos = r.body;
    $('myBody').innerHTML = myMemos.length ? myMemos.map(m => { const p = memoPlace(m.target); return `<div class="myitem memo"><span class="t"><b>${esc(p.name)}</b>${m.hidden ? '<span class="mybadge b-hid">가려짐</span>' : ''}</span><span class="m">${esc(m.body)}</span>`
      + `<span class="s">${esc(shortDay(m.created_at))} · ${m.show_name ? '닉네임으로 보임' : `익명${m.anon ? ' ' + m.anon : ''}으로 보임`} · 좋아요 ${m.likes}</span>`
      // 신고로 가린 메모: 쓴 분에게 이유와 기한, 이의 방법을 알린다(정보통신망법 제44조의2 제2항, 약관 제7조. 2026-12-04 점검)
      + (m.hidden ? `<span class="m" style="color:var(--muted)">신고가 들어와 가려 두었습니다. 늦어도 ${esc(fullDay(m.hidden_until))}까지 확인하고, 그때까지 판단하지 못하면 다시 보이게 합니다. 이의가 있으면 문의함으로 알려 주세요.</span>` : '')
      + `<span class="acts2">${p.pos ? `<button type="button" class="linkbtn" data-mymap="${esc(m.target)}">지도에서 보기</button>` : ''}<button type="button" class="linkbtn danger" data-mymdel="${esc(m.id)}">삭제</button></span></div>`; }).join('')
      : '<p class="note mypad">아직 남긴 장소 메모가 없습니다. 지도에서 표시를 누르고 "메모 작성"으로 남길 수 있습니다.</p>';
    result.myMemos = myMemos.length;
  }
  // 지도에서 보기: 마이페이지를 닫고(기록을 한 걸음씩 되돌려) 그 자리로 지도를 옮긴다
  function myShowOnMap(pos) {
    if (myPushed > 0) history.go(-myPushed); else myClose();
    setTimeout(() => { myClose(false); map.moveTo({ lat: pos.lat, lng: pos.lng }, 3); }, 150);
  }
  $('myBody').addEventListener('click', e => {
    const t = e.target.closest('[data-my],[data-myact],[data-myfilter],[data-mymap],[data-mymdel]'); if (!t) return;
    if (t.dataset.my) { myGo(t.dataset.my); return; }
    if (t.dataset.myfilter) { myFilter = t.dataset.myfilter; myReportList(); return; }
    if (t.dataset.mymap) { const p = memoPlace(t.dataset.mymap); if (p.pos) myShowOnMap(p.pos); return; }
    if (t.dataset.mymdel) { confirmAsk({ title: '이 메모를 삭제할까요?', body: '', yes: '삭제', small: true, run: async () => { const r = await A.api(`/api/memos/${t.dataset.mymdel}`, { method: 'DELETE' }).catch(() => null); if (!r || !r.ok) { notice('삭제하지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); return; } myMemoList(); } }); return; }
    const act = t.dataset.myact;
    if (act === 'rename') openPane('profile');
    else if (act === 'inq') $('btnInq').click();
    else if (act === 'logout') { myClose(); $('btnLogout').click(); }
    else if (act === 'leave') $('btnLeave').click();
    else if (act === 'showmap') { const x = (myReports || []).find(r => r.service_request_id === myView.split('/')[1]); if (x) myShowOnMap({ lat: x.lat, lng: x.long }); }
  });
  window.__myGo = v => myGo(v);   // 시험용

  // 내 제보
  async function loadMine() {
    $('mineList').innerHTML = '<p class="note">불러오는 중</p>'; $('mineEmpty').hidden = true;
    const r = await A.api('/api/me/reports').catch(() => null);
    if (pane !== 'mine') return;
    if (!r || !r.ok) { $('mineList').innerHTML = '<p class="note">내 제보를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</p>'; return; }
    $('mineN').textContent = `${r.body.length}건`; drawMineInfo();
    $('mineList').innerHTML = ''; $('mineEmpty').hidden = r.body.length > 0;
    r.body.forEach(x => $('mineList').append(mineItem(x)));
    result.mine = r.body.length;
    // 삭제 요청이 들어온 제보에 사유·기한·이유 칸을, 판단이 끝난 것에 결과를 붙인다
    await EodisseuInquiry.decorateMine($('mineList'));
    if ($('mineList').children.length) $('mineEmpty').hidden = true;
  }
  // 마이페이지 맨 위: 무엇으로 로그인했는지, 계정 번호, 닉네임과 바꾸기(바꾸면 180일 동안 다시 못 바꾼다)
  async function drawMineInfo() {
    const me = A.profile(); if (!me) return;
    const r = await A.api('/api/me').catch(() => null);
    const prov = r && r.ok ? r.body.provider : null, uid = r && r.ok ? String(r.body.user_id || '') : '';
    const changed = me.nickname_changed_at || (r && r.ok && r.body.profile ? r.body.profile.nickname_changed_at : null);
    const next = changed ? new Date(new Date(changed).getTime() + 180 * 864e5) : null;
    const locked = next && next > new Date();
    $('mineInfo').innerHTML = `<dt>로그인</dt><dd>${prov === 'naver' ? '네이버' : prov === 'kakao' ? '카카오' : '확인 안 됨'}</dd>`
      + `<dt>계정 번호</dt><dd>${uid ? esc(uid.slice(0, 8) + '…' + uid.slice(-4)) : '확인 안 됨'}</dd>`
      + `<dt>닉네임</dt><dd>${esc(me.nickname)} ${locked ? `<span class="meta" style="display:block">${esc(fullDay(next.toISOString()))}부터 다시 바꿀 수 있습니다</span>` : '<button type="button" class="btn small" id="btnMineRename" style="margin:0 0 0 6px;min-height:32px">바꾸기</button><span class="meta" style="display:block">바꾸면 180일 동안 다시 바꿀 수 없습니다</span>'}</dd>`;
    const rb = $('btnMineRename'); if (rb) rb.addEventListener('click', () => openPane('profile'));
    result.mineInfo = { prov, locked: Boolean(locked) };
  }
  function mineItem(x) {
    const el = document.createElement('div'); el.className = 'item'; el.dataset.id = x.service_request_id;
    const isFix = x.service_code === 'place_fix';
    const name = isFix ? '배출 장소 위치 바로잡기' : x.service_code === 'cleanup' ? '치워졌다는 제보' : KIND[x.service_code] ? KIND[x.service_code].name.replace(/ 제보$/, '') : x.service_code;
    const canceled = x.status === 'closed' && /취소/.test(x.status_notes || '');
    const checking = !canceled && x.review && !['approved', 'rejected'].includes(x.review);
    const state = canceled ? '<span class="state">취소함</span>' : isFix ? '<span class="state">담당자만 봄</span>' : x.review === 'rejected' ? '<span class="state no">반려됨</span>' : checking ? '<span class="state">확인 중</span>' : x.hidden ? '<span class="state no">가려짐</span>' : x.status === 'open' ? '<span class="state ok">지도에 보임</span>' : x.service_code === 'litter_bin' ? '<span class="state">없어져서 지도에서 내림</span>' : /치워졌다/.test(x.status_notes || '') ? '<span class="state ok">치워져서 지도에서 내림</span>' : '<span class="state">지도에서 내림</span>';
    const day = new Date(x.requested_datetime).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
    const dueText = checking && x.review_due ? ` · ${new Date(x.review_due).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}까지 확인` : '';
    // 반려: 정해 둔 사유와 고치는 방법, 운영자가 덧붙인 말("다시 봐 주세요"는 2026-12-04 사용자 요청으로 뺐다)
    const rejected = !canceled && x.review === 'rejected' ? `<div class="bub op"><small>운영자 · 반려된 이유</small><b>${esc(x.reject_name || '')}</b> ${esc(x.reject_note || '')}\n${esc(x.reject_fix || '')}</div>` : '';
    el.innerHTML = `<div class="line1"><b>${esc(name)}${x.news ? ' <i class="dot" aria-label="새 소식"></i>' : ''}</b>${state}</div><div class="meta">${esc(day)} 접수${x.has_photo ? ' · 사진 1장' : ''}${dueText}</div>`
      + (x.description ? `<div class="memo">${esc(x.description)}</div>` : '') + (x.grouped ? '<p class="note">같은 곳을 먼저 제보한 분이 있어 함께 세었습니다. 지도에는 하나의 표시에 "같은 곳 제보" 수로 보이고, 보내신 사진과 메모는 운영자만 봅니다.</p>' : '') + (x.photo_redacted ? '<p class="note">사진에 다른 사람의 얼굴이나 차 번호판 같은 것이 남아 있어, 운영자가 그 부분을 가려 올렸습니다.</p>' : '') + rejected
      + (canceled ? '<p class="note">취소한 제보입니다. 사진과 메모는 지웠고 종류와 날짜만 남았습니다.</p>' : '')
      // 지도에서 내려간 이유(2026-12-03 저녁). 누가 치워졌다고 알렸는지는 보이지 않는다
      + (!canceled && x.status === 'closed' && /치워졌다/.test(x.status_notes || '') ? '<p class="note">알리신 곳이 치워졌다는 알림을 운영자가 확인해 지도에서 내렸습니다. 고맙습니다.</p>' : !canceled && x.status === 'closed' && x.service_code !== 'litter_bin' && x.service_code !== 'cleanup' ? '<p class="note">운영자가 지도에서 내렸습니다.</p>' : '')
      // 4주가 지난 제보: 아직 그대로인지 물어 지도의 "마지막으로 알려진 날"을 새로 적는다(FixMyStreet의 4주 뒤 물음)
      + (x.ask_still ? '<div class="bub op"><small>어디쓰 · 4주가 지났어요</small><b>그곳은 아직 그대로인가요?</b>\n아직 그대로면 아래 단추를 눌러 주세요. 치워졌으면 지도에서 그 표시를 눌러 "치워졌어요"로 알려 주세요.</div><button type="button" class="btn small still">아직 그대로예요</button>' : '')
      // 취소만 둔다(2026-12-04 사용자: 취소는 되고 내역 지우기는 없어도 된다). 지도에서 내린 제보는 취소할 것이 없다
      + `<div class="acts"><span></span>${x.status === 'closed' ? '' : '<button type="button" class="del">제보 취소</button>'}</div>`;
    const st = el.querySelector('.still');
    if (st) st.addEventListener('click', async () => {
      st.disabled = true;
      const r = await A.api(`/api/me/reports/${x.service_request_id}/still`, { method: 'POST' }).catch(() => null);
      if (!r || !r.ok) { st.disabled = false; notice((r && r.body && r.body.error ? r.body.error + '.' : '보내지 못했습니다. 잠시 뒤 다시 눌러 주세요.')); return; }
      st.previousElementSibling.remove(); st.outerHTML = '<p class="note">고맙습니다. 지도에 오늘 다시 확인했다고 적었습니다.</p>';
      result.still = x.service_request_id;
    });
    const del = el.querySelector('.del');
    if (del) del.addEventListener('click', () => confirmAsk({
      title: '이 제보를 취소할까요?',
      body: `<p>${esc(day)}에 보낸 ${esc(name)} 제보가 지도와 운영자 확인에서 빠지고, ${x.has_photo ? '사진과 ' : ''}메모가 지워집니다.</p>`,
      yes: '삭제',
      run: async () => {
        const r = await A.api(`/api/me/reports/${x.service_request_id}`, { method: 'DELETE' }).catch(() => null);
        if (!r || !r.ok) { notice('취소하지 못했습니다. 잠시 뒤 다시 해 주세요.'); return; }
        const m = markerById.get(x.service_request_id);
        if (m) { m.handle.remove(); markerById.delete(x.service_request_id); const i = reports.indexOf(m.r); if (i >= 0) reports.splice(i, 1); result.reports = reports.length; }
        el.replaceWith(mineItem({ ...x, status: 'closed', status_notes: '제보한 분이 취소함', description: null, has_photo: false, ask_still: false }));
        if (myView && myView.startsWith('reports/')) { myReports = null; myReport(x.service_request_id); }
        result.deleted = x.service_request_id;
      },
    }));
    return el;
  }

  // 한 번 더 묻는 창. 떠 있는 동안 뒤의 것은 눌리지 않는다.
  let confirmRun = null;
  function setModal(el, open) { el.hidden = !open; for (const c of document.body.children) if (c !== el && c.tagName !== 'SCRIPT') c.inert = open; }
  // small: 묻는 말을 작은 글씨로(치워졌어요·없어졌어요). no: 왼쪽 단추 이름(기본 "취소")
  function confirmAsk({ title, body, yes, run, small = false, no = '취소', tone = 'danger' }) {
    $('btnConfirmYes').className = 'btn ' + tone;
    $('confirmTitle').textContent = title; $('confirmTitle').classList.toggle('small', small); $('confirmBody').innerHTML = body; $('confirmBody').hidden = !body;
    $('btnConfirmYes').textContent = yes; $('btnConfirmNo').textContent = no;
    confirmRun = run; setModal($('confirm'), true); $('btnConfirmNo').focus();
  }
  function closeConfirm() { confirmRun = null; setModal($('confirm'), false); if (pane) $('acctTitle').focus(); }
  $('btnConfirmNo').addEventListener('click', closeConfirm);
  $('btnConfirmYes').addEventListener('click', async () => {
    const run = confirmRun; if (!run) return;
    // 서버가 로그인을 확인하고 지우는 데 1~2초 걸린다. 그동안 단추에 진행 중임을 보인다.
    const label = $('btnConfirmYes').textContent;
    $('btnConfirmYes').disabled = true; $('btnConfirmNo').disabled = true; $('btnConfirmYes').textContent = '처리하는 중';
    try { await run(); } finally { $('btnConfirmYes').disabled = false; $('btnConfirmNo').disabled = false; $('btnConfirmYes').textContent = label; closeConfirm(); }
  });
  addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('confirm').hidden) closeConfirm();
    else if (!$('help').hidden) closeHelp();
    else if (drawerOpen) closeDrawer();
    else if (mode === 'pick') history.back();
    else if (pane && mode === 'browse') { remember(null); closePane(); }
  });
  A.init().catch(e => { notice('로그인 기능을 불러오지 못했습니다. 지도 보기는 됩니다.'); result.error = 'account ' + e.message; refreshChip(); });

  // ---------- 내 위치 ----------
  // 기기가 알려 준 위치는 지도를 옮기고 파란 점을 찍는 데와, 제보할 자리가 가까운지 이 기기 안에서 견주는 데만 쓴다. 서버로 보내지 않고 저장하지 않는다.
  function locate() {
    if (!navigator.geolocation) { notice('이 브라우저는 위치를 알려 주지 않습니다. 지도를 움직여 찾아 주세요.'); return; }
    navigator.geolocation.getCurrentPosition(p => {
      const here = { lat: p.coords.latitude, lng: p.coords.longitude };
      result.located = inside(here) ? 'inside' : 'outside';
      // 지도는 어디든 본다(2026-12-04 지역 찾기와 함께). 제보는 여전히 하양읍 근처만 받는다
      map.showMe(here); map.moveTo(here, 3);
    }, err => {
      result.located = 'error ' + err.code;
      notice(err.code === 1 ? '위치 사용이 꺼져 있습니다. 브라우저 설정에서 켜거나 지도를 움직여 찾아 주세요.' : err.code === 3 ? '위치를 찾는 데 시간이 너무 걸립니다. 지도를 움직여 찾아 주세요.' : '위치를 찾지 못했습니다. 지도를 움직여 찾아 주세요.');
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  }
  $('btnMe').addEventListener('click', locate);
  // 처음 들어올 때 묻는 창("내 주변 보기/하양읍 전체 보기")은 2026-12-04 사용자 요청으로 없앴다.
  // 전에 위치를 허락한 기기만 바로 주변을 보여 주고, 그 밖에는 하양읍을 보인다. 위치는 "내 위치로"를 눌렀을 때만 묻는다(web.dev: 누른 뒤에 묻기)
  (async () => {
    let state = 'prompt';
    try { state = (await navigator.permissions.query({ name: 'geolocation' })).state; } catch {}
    result.permission = state;
    if (state === 'granted') locate();
  })();

  // ---------- 자리 맞추기 ----------
  function refreshAddr() {
    if (mode !== 'aim') return;
    const c = map.center(), box = $('addr');
    if (!inside(c)) { box.textContent = `지금은 ${C.area.name} 근처만 받습니다`; box.classList.add('warn'); return; }
    box.classList.remove('warn'); box.textContent = ''; $('addrInput').placeholder = '자리를 확인하는 중';
    clearTimeout(addrTimer);
    const seq = ++addrSeq;
    // 지도가 멈추고 0.3초 뒤에 한 번만 묻는다. 받은 주소는 보여 주기만 하고 저장하지 않는다.
    addrTimer = setTimeout(async () => {
      const text = await map.addressOf(c);
      if (seq === addrSeq && mode === 'aim') { $('addrInput').placeholder = text ? `${text} 근처` : '주소가 없는 자리'; result.addrShown = $('addrInput').placeholder; }
    }, 300);
  }
  map.onMove(refreshAddr);
  // 주소나 장소 이름으로 그 근처로 가기(① 승인). 찾은 자리는 동그라미로만 보이고, 그 자리에서 5m 넘게 지도를 움직여야 정할 수 있다.
  let foundPos = null, searchTimer = 0, searchSeq = 0;
  const addrList = $('addrList'), addrInput = $('addrInput');
  async function runSearch() {
    const q = addrInput.value.trim();
    if (q.length < 2) { addrList.hidden = true; return; }
    const seq = ++searchSeq;
    const items = await map.search(q, map.center()).catch(() => []);
    if (seq !== searchSeq || mode !== 'aim') return;
    addrList.innerHTML = items.length ? items.map((x, i) => `<li><button type="button" data-found="${i}"><b>${esc(x.name)}</b>${x.sub && x.sub !== x.name ? `<small>${esc(x.sub)}</small>` : ''}</button></li>`).join('') : '<li class="none">찾지 못했습니다. 동네 이름이나 가까운 건물 이름으로 적어 보세요.</li>';
    addrList.hidden = false; result.found = items.length;
    addrList.querySelectorAll('[data-found]').forEach(b => b.addEventListener('click', () => {
      const x = items[Number(b.dataset.found)];
      foundPos = { lat: x.lat, lng: x.lng };   // 화면 안에서 견주는 데만 쓰고 저장하지 않는다
      map.moveTo(foundPos, 2); map.showFound(foundPos);
      addrList.hidden = true; addrInput.value = ''; addrInput.blur();
      $('guideMain').textContent = '찾은 곳 근처입니다'; $('guideSub').textContent = '지도를 움직여 정확한 자리에 표시를 맞춰 주세요';
      result.foundPicked = x.name;
    }));
  }
  addrInput.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 500); });
  addrInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(searchTimer); runSearch(); } if (e.key === 'Escape') { addrList.hidden = true; } });
  function clearFound() { foundPos = null; map.hideFound(); addrList.hidden = true; addrInput.value = ''; }

  // 제보하기: 먼저 무엇을 제보할지 고르고(choose), 고른 종류의 그림이 반투명하게 가운데 뜬 채 지도를 움직여 자리를 맞춘다(aim)
  $('btnReport').addEventListener('click', () => { if (!readyToReport('report')) return; clearFix(); go('choose'); });
  document.querySelectorAll('#choose .pick').forEach(b => b.addEventListener('click', () => {
    const r = document.querySelector(`input[name="kind"][value="${b.dataset.kind}"]`); if (r) r.checked = true;
    $('errKind').hidden = true; applyKindText(); result.chosenKind = b.dataset.kind;
    history.replaceState({ mode: 'aim' }, ''); setMode('aim');   // 고르기 창의 기록 자리를 자리 맞추기로 바꾼다(뒤로 가기는 지도 보기로, 판에서 닫기는 두 걸음 그대로)
  }));
  $('btnChooseCancel').addEventListener('click', () => history.back());
  // 자리 맞추기의 가운데 그림: 고른 종류의 그림을 반투명하게. 위치 바로잡기는 초록 봉투
  function setAimPin() {
    const k = fix ? 'official' : (KIND[kindOf()] || {}).image, el = $('aimPin');
    el.src = k ? `markers/${{ official: 'bag-official', dumping: 'bag-dumping', spot: 'bag-spot', bin: 'bin' }[k]}.svg` : 'markers/pin.svg';
    el.classList.toggle('kindpin', Boolean(k));
  }
  // 배출 장소의 아래 칸에서 "위치가 틀려요"를 눌렀을 때
  // 바로잡는 동안 원래 자리의 봉투는 어두운 색에 "이동 중"이라고 적힌 그림으로 바뀐다.
  // 치워졌어요: 그 제보 가까이(제보 거리 한도 안)에 있을 때만. 자리는 그 제보의 자리를 쓰고 판을 바로 연다
  async function startCleanup(r) {
    if (!readyToReport(null)) return;
    const target = { lat: r.lat, lng: r.long };
    if (C.reportMaxMeters > 0) {
      const me = await whereAmI();
      if (me.error !== undefined) { notice(me.error === 1 ? '위치 사용이 꺼져 있어 알릴 수 없습니다. 브라우저 설정에서 위치 사용을 켠 뒤 다시 눌러 주세요.' : '계신 곳을 확인하지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); return; }
      if (meters(me, target) - Math.min(me.accuracy, C.reportMaxMeters) > C.reportMaxMeters) { notice(`그 자리에서 ${C.reportMaxMeters}m 안에 계실 때만 알릴 수 있습니다.`); return; }
    }
    clearFix();
    cleanupOf = { id: r.service_request_id, name: `${KIND[r.service_code].name} (${dayOf(r.requested_datetime)} 제보)` };
    chosen = target; requestId = crypto.randomUUID();
    go('form'); result.cleanupStarted = r.service_request_id;
  }
  window.__startCleanup = id => { const it = markerById.get(id); if (it) startCleanup(it.r); return Boolean(it); };
  function startFix(place, pos) {
    if (!readyToReport(null)) return;   // 바로잡기도 제보라 로그인을 받는다. 로그인 뒤에는 그 장소를 다시 눌러 시작한다
    clearFix();
    fix = { id: place.id, name: place.place, from: pos };
    if (placeMarkers.has(place.id)) placeMarkers.get(place.id).setKind('moving');
    go('aim'); map.moveTo(pos, 2);
  }
  $('btnAimCancel').addEventListener('click', () => history.back());
  // 지금 기기가 있는 곳을 한 번 묻는다. 제보할 자리와의 거리를 이 기기 안에서 견주는 데만 쓰고, 서버로 보내지 않고 저장하지 않는다.
  const whereAmI = () => new Promise(done => {
    if (!navigator.geolocation) return done({ error: 0 });
    navigator.geolocation.getCurrentPosition(p => done({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy || 0 }), e => done({ error: e.code }), { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  });
  $('btnAimOk').addEventListener('click', async () => {
    const c = map.center();
    if (!inside(c)) { refreshAddr(); return; }
    // 주소로 찾은 자리에서 그대로 정하면 카카오가 찾아 준 좌표를 저장하는 셈이 된다. 지도를 조금이라도 움직여 사람이 맞춘 자리여야 한다
    if (foundPos && meters(c, foundPos) < 5) { $('addr').textContent = '찾은 자리와 같습니다. 쓰레기가 있는 자리로 지도를 조금 움직여 주세요'; $('addr').classList.add('warn'); result.foundBlocked = true; return; }
    // 제보는 그 자리 가까이에 있을 때만 받는다. 지도는 어디든 볼 수 있다. 기기가 잰 위치의 오차만큼은 봐준다(거리 한도까지만).
    if (C.reportMaxMeters > 0) {
      const box = $('addr'), btn = $('btnAimOk');
      btn.disabled = true; clearTimeout(addrTimer); addrSeq++; box.classList.remove('warn'); box.textContent = '계신 곳을 확인하는 중';
      const me = await whereAmI();
      btn.disabled = false;
      if (mode !== 'aim') return;
      result.near = me.error !== undefined ? 'error ' + me.error : Math.round(meters(me, c));
      if (me.error !== undefined) { box.textContent = me.error === 1 ? '위치 사용이 꺼져 있어 제보를 받을 수 없습니다. 브라우저 설정에서 위치 사용을 켠 뒤 다시 눌러 주세요' : '계신 곳을 확인하지 못해 제보를 받을 수 없습니다. 잠시 뒤 다시 눌러 주세요'; box.classList.add('warn'); return; }
      const far = meters(me, c) - Math.min(me.accuracy, C.reportMaxMeters);
      if (far > C.reportMaxMeters) { box.textContent = `계신 곳에서 약 ${far >= 1000 ? (far / 1000).toFixed(1) + 'km' : Math.round(far / 10) * 10 + 'm'} 떨어진 자리입니다. ${C.reportMaxMeters}m 안의 자리만 제보할 수 있습니다`; box.classList.add('warn'); return; }
    }
    // 바로잡기에서 지도를 움직이지 않고 그대로 정하면 카카오가 준 좌표를 저장하는 셈이 된다. 받지 않는다.
    if (fix && meters(c, fix.from) < 5) { $('addr').textContent = '지금 표시된 자리와 같습니다. 맞는 자리로 지도를 움직여 주세요'; $('addr').classList.add('warn'); return; }
    chosen = c;   // 사람이 지도에서 스스로 맞춘 자리다. 카카오가 찾아 준 좌표가 아니다.
    requestId = crypto.randomUUID();   // 자리를 새로 정하면 새 제보다
    go('form');
  });

  // ---------- 종류와 메모 ----------
  const kindOf = () => (document.querySelector('input[name="kind"]:checked') || {}).value || '';
  function refreshNear() {
    const kind = kindOf(), box = $('near');
    const n = kind && chosen ? reports.filter(r => r.service_code === kind && meters(chosen, { lat: r.lat, lng: r.long }) <= C.nearMeters).length : 0;
    box.hidden = !n;
    if (n) box.textContent = `${C.nearMeters}m 안에 같은 종류의 제보가 ${n}건 있습니다. 같은 곳이 아니면 그대로 보내 주세요.`;
  }
  function refreshCount() {
    const n = $('memo').value.length, box = $('count');
    box.textContent = `${n} / ${MEMO_MAX}`; box.classList.toggle('over', n > MEMO_MAX);
    if (n <= MEMO_MAX) $('errMemo').hidden = true;
  }
  document.querySelectorAll('input[name="kind"]').forEach(el => el.addEventListener('change', () => { $('errKind').hidden = true; applyKindText(); refreshNear(); if (mode === 'form' && chosen) map.showPin(chosen, (KIND[kindOf()] || {}).image || 'pin'); }));
  $('memo').addEventListener('input', refreshCount);
  $('btnReaim').addEventListener('click', () => history.back());
  $('btnClose').addEventListener('click', () => history.go(cleanupOf ? -1 : -2));
  addEventListener('keydown', e => { if (e.key === 'Escape' && cover) { coverOk = false; history.back(); return; }
    if (e.key === 'Escape' && mode === 'form') history.go(cleanupOf ? -1 : -2); if (e.key === 'Escape' && mode === 'aim') history.back(); });

  // ---------- 사진 ----------
  const PHOTO_NEAR_METERS = 300;   // 사진을 찍은 자리가 정한 자리에서 이 안이면 가깝다고 본다
  let photo = null;                // { blob, source, takenAt, place }
  const ago = d => { const days = Math.floor((Date.now() - d.getTime()) / 86400000); return days <= 0 ? '오늘' : days === 1 ? '어제' : days + '일 전에'; };
  const takenText = (source, takenAt) => source === 'camera' ? '지금 찍은 사진' : takenAt ? `${ago(takenAt)} 찍은 사진 (${takenAt.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })})` : '찍은 때를 알 수 없는 사진';
  function dropPhoto() {
    if (photo) URL.revokeObjectURL($('photoPrev').src);
    photo = null; $('photoBox').hidden = true; $('photoPick').hidden = false; $('errPhoto').hidden = true;
    $('fileShoot').value = ''; $('filePick').value = '';
  }
  async function takePhoto(file, source) {
    $('errPhoto').hidden = true;
    if (!file) return;
    // 진행 문구(2026-12-04): 사진 칸 아래 한 줄. 화면 읽기 프로그램에도 시작과 끝을 알린다(role=status). 근거: 참고자료/사용후_개선_조사/사진_진행표시/
    const busy = text => { $('photoBusy').innerHTML = text ? `<span class="spin" aria-hidden="true"></span>${text}` : ''; };
    try {
      busy('사진을 불러오는 중입니다');
      const made = await EodisseuPhoto.prepare(file);
      busy('');
      // 가릴 곳을 확인하는 화면을 띄우고, 그동안 얼굴을 찾는다. 휴대폰의 뒤로 가기로도 닫히게 기록을 하나 쌓는다.
      history.pushState({ mode: 'form', cover: true }, '');
      cover = EodisseuCover.open(made.canvas, { firstLoad: !EodisseuPhoto.ready() });
      $('coverTitle').focus();
      const session = cover;
      // 30초 안에 끝나지 않으면(얼굴 찾는 프로그램을 받지 못하는 등) "자동으로 찾지 못했다"로 바꿔 손으로 가리게 한다. "이 사진 쓰기"가 막힌 채 남지 않게
      const late = setTimeout(() => session.failFaces(), C.faceTimeoutMs || 30000);   // 시험만 C.faceTimeoutMs로 줄인다
      EodisseuPhoto.findFaces(made.canvas).then(f => { clearTimeout(late); session.setFaces(f); }, () => { clearTimeout(late); session.failFaces(); });
      const covered = await session.result;
      clearTimeout(late);
      if (!covered) { $('fileShoot').value = ''; $('filePick').value = ''; return; }   // 그만둠
      result.cover = { auto: covered.auto, off: covered.off, strokes: covered.strokes };
      busy('사진을 준비하는 중입니다');
      const blob = await EodisseuPhoto.encode(covered.canvas);
      // 가린 곳이 하나라도 있으면 가리기 전 사진도 만든다. 담당자만 보는 보관함으로 간다. 가린 곳이 없으면 두 사진이 같으므로 만들지 않는다.
      const hidden = (covered.auto - covered.off) + covered.strokes;
      const original = C.keepOriginal && hidden > 0 ? await EodisseuPhoto.encode(made.canvas) : null;
      // 사진의 찍은 자리는 여기서 거리만 견주고 버린다. 서버로 보내지 않는다.
      const place = made.gps && chosen ? (meters(chosen, made.gps) <= PHOTO_NEAR_METERS ? 'near' : 'far') : 'unknown';
      const takenAt = made.takenAt || (source === 'camera' ? new Date() : null);
      dropPhoto();
      photo = { blob, original, source, takenAt, place };
      $('photoPrev').src = URL.createObjectURL(blob);
      $('photoInfo').textContent = takenText(source, takenAt);
      $('photoWarn').hidden = place !== 'far';
      $('photoBox').hidden = false; $('photoPick').hidden = true;
      result.photo = { bytes: blob.size, width: made.width, height: made.height, source, place, takenAt: takenAt ? takenAt.toISOString() : null };
      busy('');
    } catch (e) { busy(''); $('errPhotoText').textContent = e.message || '이 사진은 열 수 없습니다. 다른 사진을 골라 주세요.'; $('errPhoto').hidden = false; }
  }
  // 단추를 누르면 바로 휴대폰의 카메라·사진첩 화면을 연다. 어디쓰가 띄우던 "넣으신 사진 한 장만 받습니다" 창은 뺐다
  //   (2026-12-04 사용자: "그런기능은 필요없어. ... 권한허용만 받고 진행하도록 해줘"). 권한을 묻는 창은 휴대폰(운영체제)이 필요할 때 스스로 띄운다:
  //   이 단추들은 file input이라 페이지가 카메라·사진첩 권한을 갖지 않고 사람이 고른 한 장만 받는다(참고자료/사용후_개선_조사/위치_권한_닉네임.md 2절).
  $('btnShoot').addEventListener('click', () => $('fileShoot').click());
  $('btnPick').addEventListener('click', () => $('filePick').click());
  $('fileShoot').addEventListener('change', e => takePhoto(e.target.files[0], 'camera'));
  $('filePick').addEventListener('change', e => takePhoto(e.target.files[0], 'gallery'));
  $('btnPhotoDrop').addEventListener('click', dropPhoto);
  $('btnCoverOk').addEventListener('click', () => { coverOk = true; history.back(); });
  $('btnCoverCancel').addEventListener('click', () => { coverOk = false; history.back(); });

  function setSending(on) {
    sending = on;
    $('btnSend').textContent = on ? '보내는 중' : '보내기';
    $('btnSend').setAttribute('aria-disabled', on ? 'true' : 'false');
  }
  $('sheet').addEventListener('submit', async e => {
    e.preventDefault();
    if (sending) return;   // 두 번 눌려도 한 번만 나간다
    const kind = cleanupOf ? 'cleanup' : fix ? 'place_fix' : kindOf(), memo = $('memo').value.trim();
    const wasCleanup = Boolean(cleanupOf);
    $('errSend').hidden = true;
    // 검사는 보낼 때 한다
    if (!kind) { $('errKind').hidden = false; document.querySelector('input[name="kind"]').focus(); return; }
    const binKind = (document.querySelector('input[name="binKind"]:checked') || {}).value || '';
    const sentBin = kind === 'litter_bin';
    if (sentBin && publicBins.length) {
      const near = publicBins.find(b => !pbHidden.has(b.id) && meters(chosen, b) < 10);
      if (near) { $('errSendText').textContent = '이 자리 10m 안에 공공 쓰레기통이 이미 표시되어 있습니다. 지도를 확대하면 보입니다.'; $('errSend').hidden = false; result.publicNear = near.id; return; }
    }
    if (memo.length > MEMO_MAX) { $('errMemoText').textContent = `메모는 ${MEMO_MAX}자까지입니다. ${memo.length - MEMO_MAX}자를 줄여 주세요.`; $('errMemo').hidden = false; $('memo').focus(); return; }
    setSending(true);
    try {
      const auth = A.token() ? { authorization: 'Bearer ' + A.token() } : {};   // 로그인 증명. 서버가 누구인지 확인하고 작성자를 적는다
      const res = await fetch(C.apiBase + '/api/reports', { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify({ service_request_id: requestId, service_code: kind, lat: chosen.lat, long: chosen.lng, description: memo, show_name: !fix && !cleanupOf && !$('hideName').checked, ...(fix ? { place_id: fix.id } : {}), ...(cleanupOf ? { target_id: cleanupOf.id } : {}), ...(kind === 'litter_bin' && binKind ? { bin_kind: binKind } : {}) }) });
      let body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 401 ? '로그인이 풀렸습니다. 지도로 돌아가 다시 로그인해 주세요.' : res.status === 403 ? '닉네임을 먼저 정해 주세요.' : [400, 409, 429].includes(res.status) ? (body.error || '보낼 수 없는 내용입니다') + '.' : '보내지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
      // 제보가 들어갔으면 사진을 그 제보에 붙인다. 사진이 실패해도 제보는 남는다.
      let photoFailed = false;
      if (photo) {
        $('btnSend').innerHTML = '<span class="spin" aria-hidden="true"></span>사진 보내는 중';
        try {
          const q = new URLSearchParams({ source: photo.source, place: photo.place, ...(photo.takenAt ? { taken_at: photo.takenAt.toISOString() } : {}) });
          const up = await fetch(`${C.apiBase}/api/reports/${requestId}/photo?${q}`, { method: 'PUT', headers: { 'content-type': 'image/jpeg', ...auth }, body: photo.blob });
          if (up.ok) body = await up.json(); else photoFailed = true;
          // 가린 사진이 붙었으면 가리기 전 사진을 담당자용 보관함으로 보낸다. 실패해도 제보와 가린 사진은 남는다.
          if (up.ok && photo.original) {
            const o = await fetch(`${C.apiBase}/api/reports/${requestId}/original`, { method: 'PUT', headers: { 'content-type': 'image/jpeg', ...auth }, body: photo.original }).catch(() => null);
            result.original = o ? o.status : 'failed';
          } else result.original = null;
        } catch { photoFailed = true; }
      }
      $('doneText').textContent = (wasCleanup ? TEXT.cleanup : fix ? TEXT.fix : sentBin ? TEXT.bin : TEXT.report).done + (photoFailed ? ' 사진은 올리지 못했습니다.' : '');
      result.photoFailed = photoFailed;
      if (fix) { lastSent = null; map.hideRing(); result.fixed = fix.id; }
      else {
        if (!reports.some(r => r.service_request_id === body.service_request_id)) addReport(body);
        lastSent = { lat: body.lat, lng: body.long };
        map.showRing(lastSent);
      }
      clearFix(); requestId = null;
      // 적은 것을 비우고, 쌓아 둔 두 걸음(자리 맞추기, 판)을 되돌린 뒤 접수 화면을 보인다
      $('sheet').reset(); applyKindText(); refreshCount(); $('near').hidden = true; chosen = null; dropPhoto();
      doneNext = true; history.go(wasCleanup ? -1 : -2);   // 치워졌어요는 자리 맞추기 없이 판만 열었다
      result.sent = body.service_request_id;
    } catch (err) {
      // 실패하면 적은 내용을 그대로 둔다
      $('errSendText').textContent = err instanceof TypeError ? '인터넷 연결을 확인하고 다시 눌러 주세요. 적은 내용은 그대로 있습니다.' : err.message + ' 적은 내용은 그대로 있습니다.';
      $('errSend').hidden = false;
    } finally { setSending(false); }
  });
  $('btnBack').addEventListener('click', () => setMode('browse'));

  // ---------- 지도에 찍기 ----------
  const dayOf = iso => new Date(iso).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
  // 표시를 눌렀을 때의 내용. 누를 때마다 r에서 다시 만든다. 작성자가 닉네임 공개를 바꾸거나 탈퇴하거나, 누가 삭제 요청을 보내면 r이 바뀐다.
  // 정보 칸의 모양(2026-12-04 사용자 요청): 제목 → 메모 → "제보: 닉네임(또는 익명) · YYYY년 M월 D일 접수"(사진 바로 위, 왼쪽) → 사진 → "n일 전에 찍은 사진"
  //   → 같은 곳·다시 생긴 곳·오래된 제보 → 이 근처 배출 시간 → BEST 메모 → [치워졌어요(없어졌어요)] [메모 작성 n]
  const fullDay = iso => { const d = new Date(iso); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`; };
  // 메모의 이름: 닉네임을 보인 메모는 닉네임, 숨긴 메모는 장소마다 "익명 1, 익명 2", 내 메모에는 "(나)"(내 화면에서만)
  const memoWho = m => `${m.nickname ? esc(m.nickname) : '익명' + (m.anon ? ' ' + m.anon : '')}${m.mine ? ' (나)' : ''}`;
  const whoLine = r => `<div class="byline">제보: ${r.nickname ? esc(r.nickname) : '익명'} · ${esc(fullDay(r.requested_datetime))} 접수</div>`;
  const photoOf = (r, mine) => r.has_photo ? `<img class="photo" src="${C.apiBase}/api/${mine ? 'me/' : ''}reports/${esc(r.service_request_id)}/photo" data-pid="${esc(r.service_request_id)}" alt="제보에 붙은 사진" loading="lazy"><div class="sub">${esc(takenText(r.photo_source, r.photo_taken_at ? new Date(r.photo_taken_at) : null))}</div>` : '';
  // 장소 메모의 자리: 카드를 그린 뒤 EodisseuMemo가 BEST 메모와 개수를 채운다
  const memoSlot = target => `<div class="best" data-memo-best="${esc(target)}" hidden></div>`;
  const memoBtn = target => `<button class="btn memo-btn" type="button" data-memo="${esc(target)}">메모 작성<span class="mcount" data-memo-count="${esc(target)}">…</span></button>`;
  function reportCard(r) {
    // 내 제보인데 아직 공개되지 않았거나(확인 중) 반려된 것: 나에게만 보인다. 사진은 본인만 받는 길로 부른다(공개 주소는 404)
    if (r.review && r.review !== 'approved') {
      const rej = r.review === 'rejected';
      return `<b>${esc(KIND[r.service_code].name)} <span class="state${rej ? ' no' : ''}">${rej ? '반려됨' : '확인 중'}</span></b>${r.description ? `<div class="memo">${esc(r.description)}</div>` : ''}${whoLine(r)}${photoOf(r, true)}<div class="sub">${rej ? `반려된 이유: ${esc(r.reject_name || '마이페이지에서 볼 수 있습니다')}. 다른 분들에게는 보이지 않습니다.` : '운영자가 확인하면 다른 분들에게도 보입니다.'}</div>`;
    }
    // 신고로 가린 제보: 가렸다는 사실만 보인다(정보통신망법 제44조의2 제2항 뒷부분). 메모, 사진, 닉네임은 서버도 내주지 않는다.
    if (r.hidden) return `<b>가려 둔 장소</b><div class="sub">신고가 들어와 ${esc(dayOf(r.hidden_at))}부터 가려 두었습니다. 운영자가 판단하면 지워지거나 다시 보입니다.</div>`;
    // 메모는 지도에서 누구나 본다 (2026-12-02 사용자 결정). 글자는 esc로 바꿔 넣어 화면의 코드로 읽히지 않게 한다.
    const memo = r.description ? `<div class="memo">${esc(r.description)}</div>` : '';
    const pic = photoOf(r, false), target = 'r:' + r.service_request_id;
    const report = A.signedIn() ? `<button class="linkbtn rpt" type="button" data-report="${esc(r.service_request_id)}">신고하기</button>` : '';
    // 쓰레기통: 버릴 수 있는 것, 찾아가는 힌트, 제보된 날, 없어졌다는 알림을 보이고 "없어졌어요" 단추를 둔다
    if (r.service_code === 'litter_bin') {
      const gone = r.gone_count ? `<div class="sub gone"><b>없어졌다는 알림 ${r.gone_count}건</b> (${esc(dayOf(r.gone_last_at))}). 운영자가 확인하고 있습니다.</div>` : '';
      const acts = `<div class="acts"><button class="btn" type="button" data-ask="gone" data-id="${esc(r.service_request_id)}">없어졌어요</button>${memoBtn(target)}</div><p class="sub" id="binMsg" role="status"></p>`;
      return `<b>쓰레기통 장소${r.bin_kind && BIN_KIND[r.bin_kind] ? ' · ' + esc(BIN_KIND[r.bin_kind]) : ''}</b>${memo}${whoLine(r)}${pic}${gone}${memoSlot(target)}${acts}${report}`;
    }
    // 가까운 공식 배출 장소의 배출 요일·시간(행정안전부 생활쓰레기배출정보. 수거 시각 자체는 공공데이터에 없다)
    const np = nearestPlace({ lat: r.lat, lng: r.long });
    const sched = np ? `<div class="sub sched"><b>이 근처 배출 시간</b>${esc(np.p.place)}(약 ${Math.round(np.d / 10) * 10}m) 기준<br>생활쓰레기·재활용 ${esc(dayText(np.p.general.days))} ${esc(np.p.general.from)}~다음 날 ${esc(np.p.general.to)} · 음식물 ${esc(dayText(np.p.food.days))}<br>수거하지 않는 날: ${esc(np.p.noPickup)}</div>` : '';
    const cleanBtn = `<div class="acts"><button class="btn" type="button" data-ask="cleanup" data-id="${esc(r.service_request_id)}">치워졌어요</button>${memoBtn(target)}</div>`;
    // 같은 곳 제보(3번 조각): 묶인 제보의 수와 마지막으로 제보된 날만 보인다. 묶인 제보의 사진·메모·닉네임은 내주지 않는다
    const same = r.same_count > 1 ? `<div class="sub same"><b>같은 곳 제보 ${r.same_count}건</b> · 마지막 제보 ${esc(dayOf(r.last_reported))}</div>` : '';
    // 다시 생긴 곳(1년 안에 이 자리에서 치워진 횟수)과 오래된 제보(8주 동안 새 제보나 확인이 없음). 2026-12-03 저녁
    const recur = r.recur_count ? `<div class="sub recur"><b>다시 생긴 곳</b> · 이 자리에서 지난 1년 동안 ${r.recur_count}번 치워졌습니다</div>` : '';
    const old = r.old ? `<div class="sub old"><b>오래된 제보</b> · 마지막으로 알려진 날 ${esc(dayOf(r.last_seen))}. 지금은 치워졌을 수 있습니다</div>` : '';
    const td = r.takedown_closed ? '<div class="sub tdclosed">운영자가 신고를 판단해 다시 보이게 한 제보입니다. 더 알리실 것은 문의함이나 <a href="privacy.html#a9">운영자 이메일</a>로 보내 주세요.</div>' : '';
    return `<b>${esc(KIND[r.service_code].name)}</b>${memo}${whoLine(r)}${pic}${same}${recur}${old}${td}${sched}${memoSlot(target)}${cleanBtn}${report}`;
  }
  // ---------- 장소 메모 (2026-12-04 사용자 요청) ----------
  // 카드가 그려지면 메모 수와 BEST(좋아요가 가장 많은 메모)를 채운다. "메모 작성"을 누르면 아래 판에 목록과 쓰기 칸이 열린다.
  const memoApi = (path, init = {}) => A.token() ? A.api(path, init) : fetch(C.apiBase + path).then(async r => ({ ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) }));
  window.EodisseuMemo = {
    async fill() {
      for (const box of $('cardBody').querySelectorAll('[data-memo-count]')) {
        const target = box.dataset.memoCount;
        const r = await memoApi(`/api/memos?target=${encodeURIComponent(target)}`).catch(() => null);
        if (!r || !r.ok) { box.textContent = '아직없음'; box.classList.add('none'); continue; }
        box.textContent = r.body.count ? String(r.body.count) : '아직없음'; box.classList.toggle('none', !r.body.count);
        box.setAttribute('aria-label', r.body.count ? `메모 ${r.body.count}개` : '메모 아직 없음');
        const best = $('cardBody').querySelector(`[data-memo-best="${CSS.escape(target)}"]`);
        if (best && r.body.best) { best.innerHTML = `<span class="tag">BEST</span>${esc(r.body.best.body)}<small>${memoWho(r.body.best)} · 좋아요 ${r.body.best.likes}</small>`; best.hidden = false; }
        result.memoCount = r.body.count;
      }
    },
  };
  let memoTarget = null;
  $('cardBody').addEventListener('click', e => {
    const b = e.target.closest('button[data-memo]'); if (!b) return;
    memoTarget = b.dataset.memo; const title = ($('cardBody').querySelector('b') || {}).textContent || '이 장소';
    openPane('memo', '장소 메모'); $('memoPlace').textContent = `${title.trim()}에 대해 이웃이 남긴 메모입니다. 좋아요를 가장 많이 받은 메모가 지도 카드에 BEST로 보입니다.`;
    $('memoForm').hidden = !(A.signedIn() && A.profile()); $('memoBody').value = ''; $('memoCount').textContent = '0 / 80'; $('errMemoNew').hidden = true;
    loadMemos();
  });
  async function loadMemos() {
    const list = $('memoList'); list.innerHTML = '<p class="note">불러오는 중</p>';
    const r = await memoApi(`/api/memos?target=${encodeURIComponent(memoTarget)}`).catch(() => null);
    if (pane !== 'memo') return;
    if (!r || !r.ok) { list.innerHTML = '<p class="note">메모를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</p>'; return; }
    const login = A.signedIn() && A.profile() ? '' : '<p class="note">메모를 남기거나 좋아요를 누르려면 오른쪽 위 메뉴에서 로그인해 주세요.</p>';
    list.innerHTML = login + (r.body.items.length ? r.body.items.map(m => `<div class="mitem" data-mid="${esc(m.id)}"><p>${esc(m.body)}</p><div class="meta">${memoWho(m)} · ${esc(dayOf(m.created_at))}${m.mine ? `<span>좋아요 ${m.likes}</span>` : `<button type="button" class="like" aria-pressed="${m.liked}" data-like="${esc(m.id)}">좋아요 <span>${m.likes}</span></button>`}${m.mine ? `<button type="button" class="linkbtn" data-mdel="${esc(m.id)}">삭제</button>` : A.signedIn() ? `<button type="button" class="linkbtn" data-mreport="${esc(m.id)}">신고하기</button>` : ''}</div></div>`).join('') : '<p class="note">아직 남긴 메모가 없습니다.</p>');
    result.memos = r.body.items.length;
  }
  $('memoBody').addEventListener('input', () => { $('memoCount').textContent = `${$('memoBody').value.length} / 80`; });
  $('memoForm').addEventListener('submit', async e => {
    e.preventDefault();
    const text = $('memoBody').value.trim();
    if (text.length < 2) { $('errMemoNew').textContent = '메모는 2자 이상 적어 주세요.'; $('errMemoNew').hidden = false; return; }
    $('btnMemoSend').disabled = true;
    const r = await A.api('/api/memos', { method: 'POST', body: { target: memoTarget, body: text, show_name: !$('memoHideName').checked } }).catch(() => null);
    $('btnMemoSend').disabled = false;
    if (!r || !r.ok) { $('errMemoNew').textContent = (r && r.body && r.body.error ? r.body.error : '남기지 못했습니다. 잠시 뒤 다시 눌러 주세요') + '.'; $('errMemoNew').hidden = false; return; }
    $('memoBody').value = ''; $('memoCount').textContent = '0 / 80'; $('errMemoNew').hidden = true; result.memoSent = r.body.id;
    loadMemos();
  });
  $('memoList').addEventListener('click', async e => {
    const like = e.target.closest('[data-like]'), del = e.target.closest('[data-mdel]'), rep = e.target.closest('[data-mreport]');
    if (like) {
      if (!(A.signedIn() && A.profile())) { notice('좋아요는 로그인하고 닉네임을 정한 분만 누를 수 있습니다.'); return; }
      const on = like.getAttribute('aria-pressed') !== 'true'; like.disabled = true;
      const r = await A.api(`/api/memos/${like.dataset.like}/like`, { method: 'POST', body: { on } }).catch(() => null);
      like.disabled = false;
      if (r && r.ok) { like.setAttribute('aria-pressed', String(r.body.liked)); like.querySelector('span').textContent = r.body.likes; result.liked = r.body.likes; }
      return;
    }
    if (del) { confirmAsk({ title: '이 메모를 삭제할까요?', body: '', yes: '삭제', run: async () => { const r = await A.api(`/api/memos/${del.dataset.mdel}`, { method: 'DELETE' }).catch(() => null); if (r && r.ok) loadMemos(); else notice('삭제하지 못했습니다. 잠시 뒤 다시 해 주세요.'); } }); return; }
    if (rep) openReport({ type: 'memo', id: rep.dataset.mreport, title: '장소 메모', text: rep.closest('.mitem').querySelector('p').textContent });
  });
  // 사진을 못 불러오면(지도에서 내려갔거나 막 바뀐 경우) 깨진 그림 대신 한 줄로 알린다
  $('cardBody').addEventListener('error', e => { const img = e.target; if (img.tagName !== 'IMG' || !img.classList.contains('photo')) return; img.replaceWith(Object.assign(document.createElement('div'), { className: 'sub', textContent: '사진을 불러오지 못했습니다.' })); }, true);
  function addReport(r) {
    if (r.status !== 'open' || !KIND[r.service_code] || r.review === 'rejected') return;
    if (markerById.has(r.service_request_id)) return;
    reports.push(r);
    // 누르면: 고르기 모드에서는 삭제 요청으로, 그 밖에는 아래 칸에 내용을 보인다
    const handle = map.addMarker({ lat: r.lat, lng: r.long }, r.hidden ? '가려 둔 장소' : KIND[r.service_code].name, () => mode === 'pick' ? pickReport(r) : showCard(reportCard(r)), r.hidden ? 'hidden' : KIND[r.service_code].image);
    markerById.set(r.service_request_id, { handle, r });
    if (r.review && r.review !== 'approved') handle.setOpacity(0.5);
    // 시험 프로그램이 사진이나 메모가 있는 제보, 가린 제보 하나를 열어 볼 때 쓴다
    if (r.has_photo) window.__openPhotoReport = () => handle.show();
    if (r.description) window.__openMemoReport = () => handle.show();
    if (r.hidden) window.__openHiddenReport = () => handle.show();
    window.__openReport = id => { const it = markerById.get(id); if (it) it.handle.show(); return Boolean(it); };
    (window.__openReport = window.__openReport || {})[r.service_request_id] = () => handle.show();
    result.reports = reports.length;
  }

  // ---------- 지자체 공개 자료의 쓰레기통 (2026-12-03 늦은 밤) ----------
  // public/bins/public-bins.json(scripts/import-bins.mjs가 지자체 공개 자료로 만듦)을 읽어, 지도가 가까울 때 보이는 범위의 것만 찍는다.
  // 카드에는 출처(기관, 자료 이름, 기준일, 원문)를 단다. 운영자가 지도에서 내린 것은 서버에 물어 뺀다.
  let publicBins = [], pbSources = [], pbOrgs = [], pbHidden = new Set(), pbLayer = null;
  const PB_KIND = ['', '일반쓰레기', '재활용', '일반쓰레기와 재활용'];
  function publicCard(b) {
    const src = pbSources[b.src] || {}, org = pbOrgs[b.org] || src.org || '';
    // 같은 자리에 여럿이면(2026-12-04) 몇 개인지와 하나씩의 설치 장소·종류를 목록으로. 자료가 거리 하나를 한 좌표로 적은 곳(80개)도 있어 길면 접는다
    const all = [b, ...(b.more || [])];
    const row = x => `<li>${esc(x.place || '설치 장소 정보 없음')}${PB_KIND[x.kind] ? ` <span class="sub">· ${esc(PB_KIND[x.kind])}</span>` : ''}</li>`;
    // 10개가 넘으면 "더 보기"(작은 글씨, 오른쪽)로 접는다. 2026-12-04 사용자: "70개 더 보기"가 아니라 그냥 "더 보기"로, 글자는 조금 작게, 오른쪽으로
    const list = all.length > 1 ? `<ul class="pblist">${all.slice(0, 10).map(row).join('')}</ul>${all.length > 10 ? `<details class="more"><summary></summary><ul class="pblist">${all.slice(10).map(row).join('')}</ul></details>` : ''}` : (b.place ? `<div class="memo">${esc(b.place)}</div>` : '');
    return `<b>공공 쓰레기통${all.length > 1 ? ` ${all.length}개` : PB_KIND[b.kind] ? ' · ' + esc(PB_KIND[b.kind]) : ''}</b>${list}<div class="sub">${esc(org)}가 공개한 자료${b.date ? ' · ' + esc(b.date) + ' 기준' : ''}. 현장과 다를 수 있습니다.</div>`
      + `<div class="sub">출처: ${src.url ? `<a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.name || '공공데이터')}</a>` : esc(src.name || '')} (${esc(src.license || '')}) · <a href="bin-sources.html">자료 출처 모두 보기</a></div>`
      + memoSlot('p:' + b.id) + `<div class="acts"><button class="btn" type="button" data-ask="pbgone" data-id="${esc(b.id)}">없어졌어요</button>${memoBtn('p:' + b.id)}</div><p class="sub" id="binMsg" role="status"></p>`;
  }
  const openPublic = b => { result.openPublic = b.id; showCard(publicCard(b)); EodisseuMemo.fill(); };
  async function pbGone(id, btn) {
    const say = t => { const m = $('binMsg'); if (m) m.textContent = t; };
    if (!A.token()) { say('로그인한 분만 알릴 수 있습니다. 오른쪽 위 메뉴에서 로그인해 주세요.'); return; }
    const b = publicBins.find(x => x.id === id); if (!b) return;
    btn.disabled = true;
    try {
      const res = await fetch(C.apiBase + '/api/public-bins/gone', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + A.token() }, body: JSON.stringify({ id: b.id, lat: b.lat, long: b.lng, place: b.place }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { say(res.status === 403 ? '닉네임을 먼저 정해 주세요.' : (body.error || '알리지 못했습니다. 잠시 뒤 다시 눌러 주세요') + '.'); if (res.status !== 409) btn.disabled = false; return; }
      say('고맙습니다. 확인되면 지도에서 내립니다.'); result.pbGone = b.id;
    } catch { say('알리지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); btn.disabled = false; }
  }
  try {
    const data = await (await fetch('bins/public-bins.json')).json();
    pbSources = data.sources; pbOrgs = data.orgs;
    publicBins = data.bins.map(([lat, lng, kind, src, org, place, date, more]) => ({ id: `p${Math.round(lat * 1e5)}_${Math.round(lng * 1e5)}`, lat, lng, kind, src, org, place, date,
      more: (more || []).map(([k, s, o, p, d]) => ({ kind: k, src: s, org: o, place: p, date: d })), count: 1 + (more ? more.length : 0) }));
    pbLayer = map.publicLayer(publicBins, openPublic);
    fetch(C.apiBase + '/api/public-bins/hidden').then(r => r.ok ? r.json() : { hidden: [] }).then(j => { pbHidden = new Set(j.hidden); pbLayer.setHidden(j.hidden); }).catch(() => {});
    result.publicBins = publicBins.length;
    window.__openPublic = id => pbLayer.show(id);
    window.__publicVisible = () => pbLayer.visibleCount();
  } catch (e) { result.error = 'public bins ' + e.message; }

  // ---------- 다른 지역의 배출 장소 (2026-12-04, 전국 배출 장소 3번 조각) ----------
  // 1) 지자체가 좌표를 공개한 배출 장소: public/places/index.json의 자료 가운데 지금 보이는 범위에 걸친 파일만 받아 초록 봉투로 찍는다(카카오 호출 없음).
  // 2) 점으로 찍을 자료가 없는 동네: 행정안전부 전국 파일의 요약(public/data/area-guide.json)으로 화면 아래 "이 동네 배출 안내" 띠를 보인다.
  // 근거: 참고자료/사용후_개선_조사/전국_배출장소_데이터.md. 하양읍 24곳은 지금처럼 주소를 화면에서 카카오에 묻는다(위 공식 배출 장소).
  let placeSets = [], areaGuide = null;
  const placeLayers = new Map();   // 자료 key → 지도 층
  function placeCard(set, p, i) {
    const [lat, lng, name, addr, general, food, recycle, noPickup] = p, target = `o:${set.key}_${i}`;
    const line = (k, v) => v ? `<div>${k}: ${esc(v)}</div>` : '';
    return `<b>${esc(name || set.kind)}</b><div class="sub">공식 배출 장소 · ${esc(set.kind)}</div>${addr ? `<div class="sub">${esc(addr)}</div>` : ''}`
      + line('생활쓰레기', general) + line('음식물', food) + line('재활용품', recycle) + line('수거하지 않는 날', noPickup)
      + `<div class="sub">${esc(set.org)}가 공개한 자료 · ${esc(set.date || '')} 받음. 현장과 다를 수 있습니다.</div>`
      + `<div class="sub">출처: <a href="${esc(set.url)}" target="_blank" rel="noopener">${esc(set.name)}</a> (이용허락범위 제한 없음)</div>`
      + memoSlot(target) + `<div class="acts"><span></span>${memoBtn(target)}</div>`;
  }
  async function loadPlaceSet(set) {
    if (placeLayers.has(set.key)) return;
    placeLayers.set(set.key, null);   // 받는 중
    try {
      const rows = await (await fetch(`places/${set.key}.json`)).json();
      const items = rows.map((p, i) => ({ id: `${set.key}_${i}`, lat: p[0], lng: p[1], p, i }));
      const layer = map.publicLayer(items, it => { result.openPlaceSet = set.key; showCard(placeCard(set, it.p, it.i)); }, { maxLevel: set.count > 3000 ? 3 : 5, limit: set.count > 3000 ? 150 : 400, imageKind: 'officialSmall', title: '공식 배출 장소(지자체 자료)', z: 0 });
      layer.setOff(!layerOn.official);
      placeLayers.set(set.key, layer);
      result.placeSets = [...placeLayers.keys()];
    } catch (e) { placeLayers.delete(set.key); result.error = 'place set ' + e.message; }
  }
  // 지도가 멈추면: 보이는 범위에 걸친 자료를 받고, 동네 배출 안내 띠를 고친다
  async function refreshPlaces() {
    if (mode !== 'browse') return;
    const v = map.view();
    if (v.level <= 6) for (const s of placeSets) if (!(s.box[2] < v.s || s.box[0] > v.n || s.box[3] < v.w || s.box[1] > v.e)) loadPlaceSet(s);
    refreshAreaStrip();
  }
  // 동네 배출 안내 띠: 하양읍 근처이거나 지자체 좌표 자료가 있는 곳에서는 보이지 않는다(봉투가 그 일을 한다)
  let stripKey = null;
  // 시·도 이름은 행정 개편으로 다를 수 있어(강원도 → 강원특별자치도) 앞 두 글자와 시·군·구 이름으로 찾는다
  const sameArea = (k, g) => { const [sd, ...sg] = k.split(' '); const sgg = sg.join(' '); return sd.slice(0, 2) === g.sido.slice(0, 2) && (sgg === g.sigungu || (sgg && g.sigungu.startsWith(sgg)) || (g.sigungu && sgg.startsWith(g.sigungu)) || (!sgg && !g.sigungu)); };
  // 지도 가운데가 어느 시·군·구인지: 카카오에 묻되, 앞에서 물은 자리와 1km 안이면 다시 묻지 않는다(이 페이지를 연 동안만 기억, 카카오: 같은 이용 세션 안의 메모리 유지는 가능)
  let lastRegion = null;
  async function regionHere(c) {
    if (lastRegion && meters(lastRegion.at, c) < 1000) return lastRegion.g;
    const g = await map.regionAt(c).catch(() => null);
    if (g) lastRegion = { at: c, g };
    return g;
  }
  async function refreshAreaStrip() {
    const strip = $('areaStrip');
    if (!areaGuide) { try { areaGuide = await (await fetch('data/area-guide.json')).json(); } catch { return; } }
    const c = map.center(), v = map.view();
    const covered = inside(c) || placeSets.some(s => c.lat >= s.box[0] && c.lat <= s.box[2] && c.lng >= s.box[1] && c.lng <= s.box[3]);
    if (v.level > 9) { strip.hidden = true; stripKey = null; addrRun++; return; }
    const g = await regionHere(c);
    autoAddr(g, v);   // 기다리지 않는다: 표시는 찍히는 대로 하나씩 나타난다
    if (covered) { strip.hidden = true; stripKey = null; return; }
    if (!g) { strip.hidden = true; return; }
    const key = Object.keys(areaGuide).find(k => sameArea(k, g));
    if (!key) { strip.hidden = true; stripKey = null; return; }
    const a = areaGuide[key]; stripKey = key;
    strip.innerHTML = `<b>이 동네 배출 안내 · ${esc(key)}</b><span>${a.type === '문전수거' ? '집 앞에 내놓는 동네' : a.type === '거점수거' ? '정해진 곳에 내놓는 동네' : '배출 방식 안내'} · 생활쓰레기 ${esc(a.general || '정보 없음')}</span>`;
    strip.hidden = false;   // 정보 칸이 떠 있는 동안은 CSS가 숨긴다
    result.areaStrip = key;
  }
  $('areaStrip').addEventListener('click', () => {
    const a = areaGuide && areaGuide[stripKey]; if (!a) return;
    const line = (k, v) => v ? `<div>${k}: ${esc(v)}</div>` : '';
    showCard(`<b>${esc(stripKey)} 배출 안내</b><div class="sub">${esc(a.type)}${a.place && a.place !== a.type ? ' · ' + esc(a.place) : ''}${a.areas > 1 ? ` · 관리구역 ${a.areas}곳 가운데 가장 흔한 방식` : ''}</div>`
      + line('생활쓰레기', a.general) + line('음식물', a.food) + line('재활용품', a.recycle) + line('수거하지 않는 날', a.noPickup)
      + `<div class="sub">문의: ${esc(a.dept)} ${esc(a.phone)}</div><div class="sub">행정안전부 생활쓰레기배출정보(${esc(a.date)} 기준). 동네마다 다를 수 있으니 구청 안내를 함께 확인해 주세요. 어디쓰의 제보는 경산시 하양읍만 받습니다.</div>`);
    result.areaCard = stripKey;
  });
  // ---------- 주소만 공개된 쓰레기통·배출 장소 (2026-12-04, 지도에 모두 표시 조각) ----------
  // 좌표 없이 주소(또는 이름)만 공개된 자료는 public/addr/의 시·군·구별 목록(scripts/import-addr.mjs)이다. 주민이 지도를 그 시·군·구로 가까이(단계 5 이하) 옮기면
  // (위치로 이동, 지역 검색, 손으로 옮기기 모두) 그 시·군·구의 줄을 차례로 카카오에 물어 표시를 찍는다. 받은 좌표는 이 페이지를 연 동안만 쓰고 저장하지 않는다.
  // 2026-12-04 사용자: 띠·목록을 누르게 하지 말고 "해당하는 위치의 쓰레기통(혹은 배출장소)를 알아서 찍어주면" → 띠와 목록을 없앴다.
  // 카카오 조건: "실시간 호출만 허용", 운영진 "같은 세션 안의 메모리 유지는 가능", "대량 batch 작업을 위해 설계되지 않았다"(참고자료/사용후_개선_조사/지도_전부표시/).
  //   그래서 한 번에 몰아 묻지 않고 한 줄씩 쉬어 가며 묻고(map.findOne), 그 시·군·구를 떠나거나 멀리 축소하면 멈춘다. 다시 오면 남은 줄부터 잇는다.
  //   이 앱은 카카오맵 무료 쿼터를 받는 앱이다(개발자 콘솔에서 2026-12-04 확인. 주소 변환·키워드 검색 하루 각 10만 건).
  const ADDR_LEVEL = 5;
  let addrIndex = null;
  const addrFiles = new Map();     // 파일 이름 → { area, bins, places, next: { bins, places } } 이 페이지를 연 동안만
  const addrMarkers = new Map();   // "파일|목록|번호" → { handle, kind } 이 페이지를 연 동안만
  const addrBusy = new Set();      // 지금 카카오에 묻고 있는 줄
  let addrRun = 0;                 // 지금 찍고 있는 시·군·구의 차례 번호. 지도를 옮기면 바뀌어 앞의 차례가 멈춘다
  async function autoAddr(g, v) {
    const run = ++addrRun;
    if (!g || v.level > ADDR_LEVEL || mode !== 'browse') return;
    if (!addrIndex) { try { addrIndex = await (await fetch('addr/index.json')).json(); } catch { return; } }
    const e = addrIndex.areas.find(a => sameArea(a.area, g));
    if (!e) return;
    let d = addrFiles.get(e.file);
    if (!d) { try { d = await (await fetch('addr/' + e.file)).json(); } catch { return; } addrFiles.set(e.file, d); }
    result.addrArea = e.area;
    // 아직 찍지 않은 줄을 차례로. 지금 보는 읍·면·동 이름(상봉2동 → "상봉")이 든 줄을 먼저 묻고, 쓰레기통과 배출 장소를 번갈아 묻는다.
    // 지도가 옮겨져 차례가 바뀌면(다른 곳을 보거나 멀리 축소) 멈춘다. 다시 오면 남은 줄부터
    const base = String(g.dong || '').replace(/(제)?\d*(동|읍|면|가)$/, '');
    const near = r => base.length >= 2 && (r[0].includes(base) || r[1].includes(base));
    const queue = [];
    for (const list of ['bins', 'places']) d[list].forEach((r, i) => { if (!addrMarkers.has(`${e.file}|${list}|${i}`)) queue.push({ list, i, first: near(r) ? 0 : 1, n: queue.length }); });
    queue.sort((x, y) => x.first - y.first || (x.i - y.i) || (x.list < y.list ? -1 : 1));
    for (const q of queue) {
      if (run !== addrRun) return;
      await addrPlot(e.file, d, q.list, q.i);
      result.addrPlotted = addrMarkers.size;
    }
    result.addrDone = e.area;
  }
  async function addrPlot(file, d, list, i) {
    const k = `${file}|${list}|${i}`; if (addrMarkers.has(k) || addrBusy.has(k)) return;
    const r = d[list][i];
    addrBusy.add(k);   // 지도를 옮겨 새 차례가 시작돼도 묻는 중인 줄을 또 묻지 않게
    const pos = r[4] === 'c' && r[5] ? { lat: r[5], lng: r[6] } : await map.findOne(r[0], r[4]).catch(() => null);
    addrBusy.delete(k);
    const kind = list === 'bins' ? 'binPublic' : 'official';
    const m = { kind };
    if (pos) m.handle = map.addMarker(pos, r[1], () => { showCard(addrCard(list, r)); result.addrItem = r[1]; }, kind);
    if (m.handle) m.handle.setVisible(layerOn[kind]);
    if (m.handle && !window.__addrOpenFirst) window.__addrOpenFirst = () => showCard(addrCard(list, r));   // 시험용
    addrMarkers.set(k, m);
  }
  function addrCard(list, r) {
    const src = (addrIndex.sources || [])[r[3]] || {};
    const title = list === 'bins' ? `공공 쓰레기통${r[7] > 1 ? ` ${r[7]}개` : ''}` : '배출 장소';
    return `<b>${title}</b><div class="memo">${esc(r[1])}</div>${r[2] ? `<div>${esc(r[2])}</div>` : ''}`
      + `<div class="sub">${esc(src.org || '')} 공개 자료${src.date ? ' · ' + esc(src.date) + ' 기준' : ''}. 실제 위치와 조금 다를 수 있습니다.</div>`
      + `<div class="sub">출처: ${src.url ? `<a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.name || '공공데이터')}</a>` : esc(src.name || '')}${src.license ? ` (${esc(src.license)})` : ''}</div>`;
  }
  window.__hayangShown = () => [...placeMarkers.values()].filter(h => h.visible()).length;   // 시험용
  window.__addrShown = () => [...addrMarkers.values()].filter(m => m.handle && m.handle.visible()).length;


  try {
    placeSets = (await (await fetch('places/index.json')).json()).sets;
    map.onMove(refreshPlaces);
    result.placeIndex = placeSets.length;
    window.__goPlaces = key => { const s = placeSets.find(x => x.key === key); if (s) map.moveTo({ lat: (s.box[0] + s.box[2]) / 2, lng: (s.box[1] + s.box[3]) / 2 }, s.count > 3000 ? 3 : 4); return Boolean(s); };
    window.__openPlaceIn = key => { const l = placeLayers.get(key); return l ? l.show(`${key}_0`) : false; };
  } catch (e) { result.error = 'place index ' + e.message; }

  // 쓰레기통 찾기: 주민이 제보한 쓰레기통과 지자체 자료의 쓰레기통 가운데 가까운 세 곳을 거리순으로 보인다.
  // 거리는 이 기기 안에서만 잰다. 위치를 허락했으면 계신 곳에서, 아니면 지도 가운데에서. 위치는 서버로 보내지 않는다.
  const OLD_MS = 365 * 864e5;
  $('btnFind').addEventListener('click', async () => {
    $('btnFind').disabled = true;
    let from = map.center(), fromMe = false;
    try { if (navigator.permissions && (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted') { const me = await whereAmI(); if (me.error === undefined) { from = me; fromMe = true; map.showMe(me); } } } catch {}
    $('btnFind').disabled = false;
    const mine = reports.filter(r => r.service_code === 'litter_bin' && !r.hidden && (!r.review || r.review === 'approved')).map(r => ({ type: 'report', r, lat: r.lat, lng: r.long, when: r.requested_datetime, kind: r.bin_kind ? { general: 1, recycle: 2, both: 3 }[r.bin_kind] : 0, place: r.description || '' }));
    const pub = publicBins.filter(b => !pbHidden.has(b.id)).map(b => ({ type: 'public', b, lat: b.lat, lng: b.lng, when: b.date, kind: b.kind, place: b.place }));
    const all = [...mine, ...pub].map(x => ({ ...x, d: meters(from, x) })).sort((a, b) => a.d - b.d).slice(0, 3);
    result.finder = all.map(x => ({ type: x.type, d: Math.round(x.d) }));
    if (!all.length) { showCard('<b>쓰레기통 찾기</b><div class="sub">아직 지도에 쓰레기통이 없습니다. 보이는 쓰레기통을 제보해 주세요.</div>'); return; }
    const dist = d => d >= 1000 ? (d / 1000).toFixed(1) + 'km' : Math.round(d / 10) * 10 + 'm';
    const li = (x, i) => { const old = x.when && Date.now() - new Date(x.when).getTime() > OLD_MS; return `<li><button type="button" data-find="${i}"><b>${dist(x.d)}</b> · ${esc(PB_KIND[x.kind] || '버릴 수 있는 것 모름')}<small>${esc(x.place || (x.type === 'public' ? '지자체 자료' : '주민 제보'))} · ${x.type === 'public' ? '지자체 자료' : '주민 제보'}${old ? ' · <span class="old">오래된 정보</span>' : ''}</small></button></li>`; };
    showCard(`<div class="finder"><b>가까운 쓰레기통 ${all.length}곳</b><div class="sub">${fromMe ? '계신 곳에서' : '지도 가운데에서'} 잰 거리입니다. 누르면 그 자리로 갑니다.</div><ol>${all.map(li).join('')}</ol></div>`);
    $('cardBody').querySelectorAll('[data-find]').forEach(btn => btn.addEventListener('click', () => {
      const x = all[Number(btn.dataset.find)];
      map.moveTo({ lat: x.lat, lng: x.lng }, 3);
      if (x.type === 'public') { pbLayer.refresh(); openPublic(x.b); } else { const it = markerById.get(x.r.service_request_id); if (it) it.handle.show(); }
    }));
  });

  // 이미 들어온 제보
  try {
    const res = await fetch(C.apiBase + '/api/reports');
    if (!res.ok) throw new Error(String(res.status));
    (await res.json()).forEach(addReport);
  } catch (e) { notice('이미 들어온 제보를 불러오지 못했습니다. 제보는 보낼 수 있습니다.'); result.error = 'reports ' + e.message; }
  result.ready = true;

  // 공식 배출 장소 카드의 "위치가 틀려요"(2026-12-04부터 카드 안 단추. 옆에 "메모 작성")
  const placeFix = new Map();
  $('cardBody').addEventListener('click', e => { const b = e.target.closest('button[data-fix]'); if (b && placeFix.has(b.dataset.fix)) placeFix.get(b.dataset.fix)(); });
  // 공식 배출 장소. 주소를 화면을 열 때마다 카카오에 물어 좌표를 받고, 받은 좌표는 저장하지 않는다.
  try {
    const data = await (await fetch(C.data)).json();
    dayText = d => (d || '').replaceAll('+', ', ');
    const line = (k, v) => `<div>${k}: ${esc(dayText(v.days))} ${esc(v.from)}~${esc(v.to)}</div>`;
    // 담당자가 고쳐 놓은 자리(사람이 정한 좌표라 저장해 둔 것)
    const fixed = new Map();
    try { (await (await fetch(C.apiBase + '/api/places/overrides')).json()).forEach(o => fixed.set(o.place_id, { lat: o.lat, lng: o.long })); } catch {}
    result.overrides = fixed.size;
    for (const p of data.places) {
      const pos = fixed.get(p.id) || await map.locate(p.address, false);
      if (!pos) continue;
      const placeHandle = map.addMarker(pos, p.place, () => mode === 'pick' ? notice('공식 배출 장소는 고를 수 없습니다. 빨강, 노랑 봉투나 남색 쓰레기통을 눌러 주세요.') : (placeFix.set(p.id, () => startFix(p, pos)), showCard(`<b>${esc(p.place)}</b><div class="sub">공식 배출 장소 · ${esc(p.type)}</div>${line('생활쓰레기', p.general)}${line('음식물', p.food)}${line('재활용품', p.recycle)}<div>수거하지 않는 날: ${esc(p.noPickup)}</div><div class="sub">${esc(p.dept)} ${esc(p.phone)}</div>${memoSlot('o:' + p.id)}<div class="acts"><button class="btn" type="button" data-fix="${esc(p.id)}">위치가 틀려요</button>${memoBtn('o:' + p.id)}</div>`)), 'official');
      if (!window.__openPlace) window.__openPlace = () => startFix(p, pos);   // 시험 프로그램이 바로잡기를 시작할 때 쓴다
      placeMarkers.set(p.id, placeHandle);
      placePos.push({ p, pos });   // 화면 안에서만 쓴다(카카오가 준 좌표라 저장하지 않는다)
      result.places++;
    }
  } catch (e) { result.error = 'places ' + e.message; }
  applyLayers();   // 처음 연 단계(6)에서는 하양읍 봉투를 숨긴다
  result.placesDone = true;
})();
