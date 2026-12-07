// 지도를 부르는 코드는 이 파일에만 둔다. 지도를 다른 것으로 바꿀 때 이 파일만 고친다.
// (나중에 앱으로 낼 때 카카오 지도를 못 쓰게 되면 이 파일의 함수들만 다른 지도로 다시 쓴다.)
// 주소를 좌표로 바꾸는 일은 화면이 열릴 때마다 카카오에 묻는다. 받은 좌표는 변수에만 두고 파일이나 저장소에 쓰지 않는다 (카카오 조건).
// 좌표를 주소로 바꾼 글자(addressOf)도 화면에 보여 주기만 하고 저장하지 않는다.
(function () {
  const key = window.EODISSEU.kakaoKey;

  // 지도에 찍는 그림. 가리키는 자리는 봉투 바닥 가운데, 핀은 뾰족한 끝이다.
  const IMAGES = {
    official: { src: 'markers/bag-official.svg', w: 42, h: 44, x: 18, y: 42 },
    officialSmall: { src: 'markers/bag-official.svg', w: 26, h: 27, x: 11, y: 26 },   // 지자체 자료의 배출 장소(촘촘해서 작게)
    spot: { src: 'markers/bag-spot.svg', w: 42, h: 44, x: 18, y: 42 },
    dumping: { src: 'markers/bag-dumping.svg', w: 42, h: 44, x: 18, y: 42 },
    bin: { src: 'markers/bin.svg', w: 42, h: 44, x: 18, y: 42 },                // 길에 놓인 공공 쓰레기통(남색, 통 모양)
    binPublic: { src: 'markers/bin-public.svg', w: 38, h: 40, x: 16, y: 38 },  // 지자체 공개 자료의 쓰레기통(흰 속, 남색 테두리)
    hidden: { src: 'markers/bag-hidden.svg', w: 42, h: 44, x: 18, y: 42 },   // 삭제 요청으로 가려 둔 제보
    moving: { src: 'markers/bag-moving.svg', w: 72, h: 76, x: 30, y: 72 },   // 자리를 바로잡는 동안의 원래 자리. 글자가 읽히게 크게 그린다
    pin: { src: 'markers/pin.svg', w: 44, h: 56, x: 22, y: 54 },
  };

  function loadSdk() {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${key}&libraries=services&autoload=false`;
      s.onload = () => (window.kakao && kakao.maps ? kakao.maps.load(resolve) : reject(new Error('카카오 지도를 불러오지 못했다')));
      s.onerror = () => reject(new Error('카카오 지도 스크립트를 받지 못했다 (키, 등록한 주소, 카카오맵 사용 설정을 본다)'));
      document.head.appendChild(s);
    });
  }

  // 주소 하나를 카카오에 물어 좌표를 받는다. 못 찾으면 null.
  function geocode(geocoder, address) {
    return new Promise(resolve => {
      geocoder.addressSearch(address, (result, status) => {
        if (status === kakao.maps.services.Status.OK && result[0]) resolve({ lat: Number(result[0].y), lng: Number(result[0].x), matched: result[0].address_name });
        else resolve(null);
      });
    });
  }

  // 좌표 하나가 어느 읍·면·동인지 카카오에 되묻는다. 확인용이다.
  function regionOf(geocoder, pos) {
    return new Promise(resolve => {
      geocoder.coord2RegionCode(pos.lng, pos.lat, (result, status) => {
        if (status !== kakao.maps.services.Status.OK) return resolve('');
        const r = result.find(x => x.region_type === 'B') || result[0];
        resolve(r ? `${r.region_2depth_name} ${r.region_3depth_name}` : '');
      });
    });
  }

  const wait = ms => new Promise(r => setTimeout(r, ms));
  const image = kind => {
    const m = IMAGES[kind];
    return new kakao.maps.MarkerImage(m.src, new kakao.maps.Size(m.w, m.h), { offset: new kakao.maps.Point(m.x, m.y) });
  };

  window.EodisseuMap = {
    // 좌표 여러 개의 리·동 이름을 카카오에 묻는다(지도를 그리지 않는다). 받은 이름은 화면에 보이기만 하고 저장하지 않는다(카카오 조건).
    //   돌려주는 것: points와 같은 차례의 이름 목록. 못 찾으면 '알 수 없음'
    async regions(points) {
      await loadSdk();
      const g = new kakao.maps.services.Geocoder(), out = [];
      for (const p of points) {
        out.push(await new Promise(res => g.coord2RegionCode(p.lng, p.lat, (r, st) => {
          if (st !== kakao.maps.services.Status.OK) return res('알 수 없음');
          const b = r.find(x => x.region_type === 'B') || r[0];
          res(b ? [b.region_3depth_name, b.region_4depth_name].filter(Boolean).join(' ') : '알 수 없음');
        })));
        await wait(40);
      }
      return out;
    },
    // options.zoomControl이 false면 카카오의 확대 막대를 붙이지 않는다 (화면이 자기 단추를 쓸 때).
    async create(el, options = {}) {
      await loadSdk();
      const map = new kakao.maps.Map(el, { center: new kakao.maps.LatLng(35.9135, 128.8205), level: 6 });
      if (options.zoomControl !== false) map.addControl(new kakao.maps.ZoomControl(), kakao.maps.ControlPosition.RIGHT);
      const geocoder = new kakao.maps.services.Geocoder();
      const info = new kakao.maps.InfoWindow({ removable: true });
      const bounds = new kakao.maps.LatLngBounds();
      const ll = pos => new kakao.maps.LatLng(pos.lat, pos.lng);
      let count = 0, tapToCenter = false, pin = null, ring = null, me = null, found = null, lastMarkerTap = 0;
      const tapHandlers = [];

      // 지도를 누르면 그 자리가 가운데로 온다 (끌지 않고도 자리를 맞추는 길). 켜져 있을 때만.
      // 꺼져 있으면 지도의 빈 곳을 누른 것으로 보고 화면에 알린다(정보 칸·필터 칸 닫기). 표시를 누른 바로 뒤의 누름은 빈 곳으로 치지 않는다
      kakao.maps.event.addListener(map, 'click', e => {
        if (tapToCenter) { map.panTo(e.latLng); return; }
        if (Date.now() - lastMarkerTap < 400) return;
        tapHandlers.forEach(fn => fn());
      });
      // 끌기를 시작해도 열린 칸을 닫는다(지도에 손이 닿은 것)
      kakao.maps.event.addListener(map, 'dragstart', () => { if (!tapToCenter) tapHandlers.forEach(fn => fn()); });

      return {
        // 주소를 좌표로 바꾼다. 한 번에 몰아 보내지 않게 조금씩 쉰다. withRegion이 false면 읍·면·동을 되묻지 않는다.
        async locate(address, withRegion = true) {
          const pos = await geocode(geocoder, address);
          if (!pos) return null;
          if (withRegion) pos.region = await regionOf(geocoder, pos);
          await wait(60);
          return pos;
        },
        // kind가 있으면 그 그림으로, 없으면 카카오의 기본 표시로 찍는다.
        // html이 글자면 눌렀을 때 카카오의 말풍선에 보여 주고, 함수면 그 함수를 부른다 (화면이 자기 칸에 보여 줄 때).
        addMarker(pos, title, html, kind) {
          const marker = new kakao.maps.Marker({ map, position: ll(pos), title, ...(kind ? { image: image(kind) } : {}) });
          const open = () => { lastMarkerTap = Date.now(); if (!html || tapToCenter) return; if (typeof html === 'function') html(); else { info.setContent(html); info.open(map, marker); } };
          kakao.maps.event.addListener(marker, 'click', open);
          bounds.extend(marker.getPosition());
          count++;
          return {
            show() { map.panTo(marker.getPosition()); open(); },
            remove() { marker.setMap(null); },
            // 흐리게 (확인 중인 내 제보). 1이면 보통
            setOpacity(o) { marker.setOpacity(o); },
            // 그림을 바꾼다 (예: 자리를 바로잡는 동안 'moving', 끝나면 'official')
            setKind(k) { marker.setImage(image(k)); marker.setZIndex(k === 'moving' ? 5 : 0); },
            // 지도에서 잠깐 숨기거나 다시 보인다(쓰레기통 찾기에서 다른 표시를 숨길 때)
            setVisible(on) { marker.setMap(on ? map : null); },
            visible() { return Boolean(marker.getMap()); },
          };
        },
        fit() { if (count) map.setBounds(bounds); },
        // 주어진 점들이 모두 보이게 지도를 맞춘다(주소로 찍은 한 쪽 20곳을 보여 줄 때)
        fitPoints(list) { if (!list.length) return; const b = new kakao.maps.LatLngBounds(); list.forEach(p => b.extend(ll(p))); map.setBounds(b, 60, 30, 360, 30); },

        // 아래는 제보 화면이 쓰는 것
        center() { const c = map.getCenter(); return { lat: c.getLat(), lng: c.getLng() }; },
        onMove(fn) { kakao.maps.event.addListener(map, 'idle', fn); },
        // 지도의 빈 곳을 누르거나 끌기 시작했을 때(자리 맞추기 중이 아닐 때)
        onTap(fn) { tapHandlers.push(fn); },
        // 좌표가 어느 행정구역인지 카카오에 묻는다(2026-12-04, 머리 줄의 지역 이름). 화면에 보이기만 하고 저장하지 않는다(카카오 조건). 돌려주는 것: { sido, sigungu, dong } 또는 null
        regionAt(pos) {
          return new Promise(resolve => geocoder.coord2RegionCode(pos.lng, pos.lat, (r, st) => {
            if (st !== kakao.maps.services.Status.OK) return resolve(null);
            const h = r.find(x => x.region_type === 'H') || r[0];
            resolve(h ? { sido: h.region_1depth_name, sigungu: h.region_2depth_name, dong: h.region_3depth_name } : null);
          }));
        },
        // 지역 이름(예: "경상북도 경산시") 하나를 카카오에 물어 지도를 그 지역으로 옮긴다. 받은 좌표는 옮기는 데만 쓰고 저장하지 않는다. 못 찾으면 false
        async goRegion(name, level = 7) {
          const pos = await geocode(geocoder, name);
          if (!pos) return false;
          map.setLevel(level); map.setCenter(ll(pos));
          return true;
        },
        setTapToCenter(on) { tapToCenter = on; if (on) info.close(); },
        // 지도를 못 움직이게 잠그거나 푼다.
        lock(on) { map.setDraggable(!on); map.setZoomable(!on); },
        moveTo(pos, level) { if (level) map.setLevel(level); map.setCenter(ll(pos)); },
        panTo(pos) { map.panTo(ll(pos)); },
        level() { return map.getLevel(); },
        // 한 단계 가까이(+1) 또는 멀리(-1). 카카오는 숫자가 작을수록 가깝다.
        zoom(step) { map.setLevel(map.getLevel() - step, { animate: true }); },
        // 화면 픽셀만큼 지도를 민다. 아래에서 판이 올라올 때 정한 자리가 가려지지 않게 하는 데 쓴다.
        shift(dx, dy) { map.panBy(dx, dy); },
        relayout() { map.relayout(); },
        // 좌표 하나의 주소를 카카오에 묻는다. 보여 주기만 하고 저장하지 않는다. 못 찾으면 ''.
        addressOf(pos) {
          return new Promise(resolve => {
            geocoder.coord2Address(pos.lng, pos.lat, (result, status) => {
              if (status !== kakao.maps.services.Status.OK || !result[0]) return resolve('');
              const a = result[0].address;
              resolve(a ? [a.region_3depth_name, a.main_address_no ? a.main_address_no + (a.sub_address_no ? '-' + a.sub_address_no : '') : ''].filter(Boolean).join(' ') : '');
            });
          });
        },
        // 정한 자리에 표시 하나를 세운다. kind가 있으면 그 그림(고른 제보 종류의 그림)으로. 다시 부르면 옮긴다.
        showPin(pos, kind = 'pin') {
          if (!pin) pin = new kakao.maps.Marker({ image: image(kind), zIndex: 10 });
          pin.setImage(image(kind)); pin.setPosition(ll(pos)); pin.setMap(map);
        },
        hidePin() { if (pin) pin.setMap(null); },
        // 방금 보낸 제보 둘레에 고리를 그린다. 다시 부르면 옮긴다.
        showRing(pos) {
          if (!ring) {
            const el = document.createElement('div');
            el.className = 'map-ring';
            ring = new kakao.maps.CustomOverlay({ content: el, xAnchor: 0.5, yAnchor: 0.5, zIndex: 1 });
          }
          ring.setPosition(ll(pos)); ring.setMap(map);
        },
        hideRing() { if (ring) ring.setMap(null); },
        // 주소나 장소 이름으로 찾는다(2026-12-03 사용자 요청, ① 승인). 지도를 그 근처로 옮기는 데만 쓴다.
        // 찾은 주소와 좌표는 화면에 보이기만 하고 저장하지 않는다. 제보 위치는 사람이 지도를 움직여 맞춘 자리만 쓴다(카카오 운영진 답변:
        // "카카오 API 검색 결과의 좌표를 사용자가 단순히 확인·확정하여 저장하는 것과는 구분해야 합니다", 문서/카카오지도_좌표저장_조건_근거.html).
        // 한 번 찾을 때 카카오에 두 번 묻는다(주소 검색, 장소 검색). near에 가까운 것을 앞에 둔다. 돌려주는 것: [{ name, sub, lat, lng }] 최대 5개
        async search(query, near) {
          const OK = kakao.maps.services.Status.OK, places = new kakao.maps.services.Places();
          const [ad, kw] = await Promise.all([
            new Promise(r => geocoder.addressSearch(query, (x, st) => r(st === OK ? x : []))),
            new Promise(r => places.keywordSearch(query, (x, st) => r(st === OK ? x : []), near ? { location: ll(near), sort: kakao.maps.services.SortBy.DISTANCE } : {})),
          ]);
          const out = [...ad.map(a => ({ name: a.address_name, sub: a.road_address ? a.road_address.address_name : '', lat: Number(a.y), lng: Number(a.x) })),
            ...kw.map(p => ({ name: p.place_name, sub: p.road_address_name || p.address_name, lat: Number(p.y), lng: Number(p.x) }))];
          // 이름이 적은 글과 똑같은 것, 그 글로 시작하는 것, 그 글이 든 것 차례로 앞에 둔다(같은 차례 안에서는 가까운 순 그대로). 2026-12-03 사용자 요청
          const key = t => String(t || '').replace(/s+/g, ''), q = key(query);
          const rank = x => { const n = key(x.name); return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3; };
          return out.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).map(o => o.x).slice(0, 5);
        },
        // 주소만 공개된 쓰레기통·배출 장소 하나의 자리를 카카오에 묻는다(2026-12-04). how가 'a'면 주소 검색, 안 되거나 'n'이면 장소 이름 검색의 첫 결과.
        // 돌려주는 것: { lat, lng, by: 'address' | 'name' } 또는 null. 받은 좌표는 이 페이지를 연 동안 화면에만 쓰고 저장하지 않는다(카카오 조건).
        // 한 번에 몰아 보내지 않게 부를 때마다 조금 쉰다(카카오 운영진: 대량 일괄 작업용이 아니다).
        async findOne(query, how = 'a') {
          const OK = kakao.maps.services.Status.OK;
          let out = null;
          if (how === 'a') { const pos = await geocode(geocoder, query); if (pos) out = { ...pos, by: 'address' }; }
          if (!out) {
            const places = new kakao.maps.services.Places();
            const hit = await new Promise(r => places.keywordSearch(query, (x, st) => r(st === OK && x.length ? x[0] : null), { size: 1 }));
            if (hit) out = { lat: Number(hit.y), lng: Number(hit.x), by: 'name' };
          }
          await wait(80);
          return out;
        },
        // 찾은 곳에 옅은 동그라미를 그린다. 다시 부르면 옮긴다.
        showFound(pos) {
          if (!found) { const el = document.createElement('div'); el.className = 'map-found'; found = new kakao.maps.CustomOverlay({ content: el, xAnchor: 0.5, yAnchor: 0.5, zIndex: 1 }); }
          found.setPosition(ll(pos)); found.setMap(map);
        },
        hideFound() { if (found) found.setMap(null); },
        // 지자체 공개 자료의 쓰레기통(2026-12-03). 4천 곳이 넘어 한꺼번에 찍으면 휴대폰이 느려지므로,
        // 지도가 가까울 때(maxLevel 이하) 화면에 보이는 범위의 것만 찍고 범위를 벗어난 것은 지운다. 한 번에 limit개까지.
        // items: [{ id, lat, lng, ... }], onOpen(item): 눌렀을 때. 돌려주는 것: { refresh(), visibleCount(), setHidden(ids), show(id) }
        publicLayer(items, onOpen, { maxLevel = 5, limit = 400, imageKind = 'binPublic', title = '공공 쓰레기통(지자체 자료)', z = -1 } = {}) {
          const live = new Map(); let hidden = new Set(), off = false;
          const draw = () => {
            const b = map.getBounds(), sw = b.getSouthWest(), ne = b.getNorthEast(), near = map.getLevel() <= maxLevel && !off;
            const want = new Set();
            if (near) for (const it of items) {
              if (hidden.has(it.id) || it.lat < sw.getLat() || it.lat > ne.getLat() || it.lng < sw.getLng() || it.lng > ne.getLng()) continue;
              want.add(it.id); if (want.size >= limit) break;
            }
            for (const [id, m] of live) if (!want.has(id)) { m.setMap(null); if (m.badge) m.badge.setMap(null); live.delete(id); }
            for (const it of items) if (want.has(it.id) && !live.has(it.id)) {
              const m = new kakao.maps.Marker({ map, position: ll(it), title: it.count > 1 ? `${title} ${it.count}개` : title, image: image(imageKind), zIndex: z });
              kakao.maps.event.addListener(m, 'click', () => { lastMarkerTap = Date.now(); if (!tapToCenter) onOpen(it); });
              // 같은 자리에 여럿이면 표시 오른쪽 위에 숫자(2026-12-04). 숫자는 보이기만 하고 누르는 것은 표시가 받는다
              if (it.count > 1) {
                const el = document.createElement('div'); el.className = 'map-count'; el.textContent = it.count > 99 ? '99+' : String(it.count); el.setAttribute('aria-hidden', 'true');
                m.badge = new kakao.maps.CustomOverlay({ map, position: ll(it), content: el, xAnchor: -0.15, yAnchor: 2.4, zIndex: z + 1 });
              }
              live.set(it.id, m);
            }
          };
          kakao.maps.event.addListener(map, 'idle', draw);
          draw();
          return {
            refresh: draw, visibleCount: () => live.size, near: () => map.getLevel() <= maxLevel,
            setHidden(ids) { hidden = new Set(ids); draw(); },
            setOff(v) { off = v; draw(); },
            show(id) { const it = items.find(x => x.id === id); if (!it) return false; map.setLevel(Math.min(map.getLevel(), 3)); map.setCenter(ll(it)); draw(); onOpen(it); return true; },
          };
        },
        // 지금 지도에 보이는 범위(남서·북동 좌표)와 확대 단계. 지자체 배출 장소 파일 가운데 어느 것을 받을지 고를 때 쓴다
        view() { const b = map.getBounds(), sw = b.getSouthWest(), ne = b.getNorthEast(); return { s: sw.getLat(), w: sw.getLng(), n: ne.getLat(), e: ne.getLng(), level: map.getLevel() }; },
        // 기기의 현재 위치에 파란 점을 찍는다. 이 좌표는 기기가 준 것이고 화면 안에서만 쓴다 (서버로 보내지 않는다).
        showMe(pos) {
          if (!me) {
            const el = document.createElement('div');
            el.className = 'map-me';
            me = new kakao.maps.CustomOverlay({ content: el, xAnchor: 0.5, yAnchor: 0.5, zIndex: 2 });
          }
          me.setPosition(ll(pos)); me.setMap(map);
        },
      };
    },
  };
})();
