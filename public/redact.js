// 운영자 화면에서 사진의 일부를 가린다(2026-12-03 밤). 운영자가 사진 위의 네모를 보고, 빼거나 새로 그린 뒤, 그 자리만 굵은 모자이크로 덮은 사진을 만든다.
// 네모는 가릴 곳 표시 AI가 제안한 것이고 틀릴 수 있다(없는 얼굴을 잡거나 있는 번호판을 놓친다). 그래서 가리는 것은 운영자가 누를 때만 한다.
// 근거: FixMyStreet의 직원용 부분 가림, 개인정보보호위원회 가명정보 처리 가이드라인의 "미검출이나 오검출은 수작업으로 추가 보정"(../문서/부분가리기_근거.html).
// 모자이크는 주민 화면(cover.js)과 같은 방식이다: 그 자리를 큰 칸으로 나눠 칸마다 한 가지 색. 흐리기(ctx.filter)는 쓰지 않는다.
// 서버에는 가린 사진만 보내고, 서버는 그 사진으로 보관함의 사진을 덮어쓴다. 가리기 전 사진은 남지 않는다.
(function () {
  const GROW = 0.15;        // 가릴 때 네모를 사방으로 15% 넓힌다(네모가 조금 어긋나도 덮이게)
  const CELLS = 7;          // 네모의 짧은 쪽을 나누는 칸 수의 기준
  const MAX_BYTES = 1900 * 1024;   // 보관함이 2MB까지 받는다
  const KIND = { face: '얼굴', plate: '번호판', other: '문패·우편물', hand: '손으로 그림' };

  // boxes: [{ kind, label, x1, y1, x2, y2 }] 좌표는 사진의 왼쪽 위 (0,0), 오른쪽 아래 (1000,1000)
  async function mount(host, blob, boxes) {
    const img = new Image(); img.src = URL.createObjectURL(blob); await img.decode();
    const W = img.naturalWidth, H = img.naturalHeight;
    host.innerHTML = '<canvas class="redact" style="max-width:100%;max-height:520px;border-radius:6px;border:1.5px solid var(--line);touch-action:none;cursor:crosshair;display:block"></canvas><p class="meta" id="redactInfo" style="margin-top:6px"></p>';
    const canvas = host.querySelector('canvas'), ctx = canvas.getContext('2d'), info = host.querySelector('#redactInfo');
    canvas.width = W; canvas.height = H;
    const list = (boxes || []).map(b => ({ kind: b.kind, label: b.label || '', ai: true, on: true, x: b.x1 / 1000 * W, y: b.y1 / 1000 * H, w: (b.x2 - b.x1) / 1000 * W, h: (b.y2 - b.y1) / 1000 * H }));
    let preview = false, drag = null;
    const tiny = document.createElement('canvas'), tctx = tiny.getContext('2d');
    const grown = b => { const gx = b.w * GROW, gy = b.h * GROW, x = Math.max(0, b.x - gx), y = Math.max(0, b.y - gy); return { x, y, w: Math.min(W - x, b.w + gx * 2), h: Math.min(H - y, b.h + gy * 2) }; };
    function mosaic(target, b) {
      const g = grown(b), cell = Math.max(10, Math.min(g.w, g.h) / CELLS * 1.6);
      const cols = Math.max(1, Math.round(g.w / cell)), rows = Math.max(1, Math.round(g.h / cell));
      tiny.width = cols; tiny.height = rows; tctx.imageSmoothingEnabled = true; tctx.imageSmoothingQuality = 'high';
      tctx.drawImage(img, g.x, g.y, g.w, g.h, 0, 0, cols, rows);
      target.save(); target.imageSmoothingEnabled = false; target.drawImage(tiny, 0, 0, cols, rows, g.x, g.y, g.w, g.h); target.restore();
    }
    function draw(target = ctx, final = false) {
      target.drawImage(img, 0, 0);
      if (final || preview) for (const b of list) if (b.on) mosaic(target, b);
      if (final) return;
      const line = Math.max(2, W / 400);
      for (const b of list) {
        target.save(); target.lineWidth = line; target.strokeStyle = b.on ? (b.ai ? '#e11d48' : '#2563eb') : '#9ca3af'; if (!b.on) target.setLineDash([line * 3, line * 3]);
        target.strokeRect(b.x, b.y, b.w, b.h); target.restore();
      }
      if (drag && drag.w) { target.save(); target.lineWidth = line; target.strokeStyle = '#2563eb'; target.strokeRect(drag.x, drag.y, drag.w, drag.h); target.restore(); }
      const on = list.filter(b => b.on);
      info.textContent = `가릴 곳 ${on.length}군데${on.length ? ' (' + on.map(b => KIND[b.kind] || b.kind).join(', ') + ')' : ''}. 네모를 누르면 빼거나 다시 넣고, 끌면 새로 그립니다(네모 위에서 끌어 겹쳐 그려도 됩니다). 빨간 네모는 AI가 찾은 자리라 틀릴 수 있습니다.`;
    }
    const at = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height }; };
    // 누르기와 끌기는 손을 뗄 때 가른다(2026-12-03 저녁). 누르는 순간에 가르면, 네모에 손이 스치기만 해도 그 네모가 빠져 덜 가린 사진이 올라갈 수 있다.
    //   8 CSS 픽셀보다 덜 움직였으면 누르기(네모를 빼거나 다시 넣기), 더 움직였으면 끌기(새 네모. 네모 안에서 시작해도 된다). 주민 화면(cover.js)과 같은 기준이다.
    //   화면에서 작은 네모는 누르는 범위를 44 CSS 픽셀까지 넓혀 잡는다(WCAG 2.5.8은 최소 24, 더 엄한 기준 44). 근거: ../참고자료/가림방식과_작은사진_조사/정리.md
    const TAP_PX = 8, HIT_PX = 44;
    const perCss = () => W / canvas.getBoundingClientRect().width;   // 화면의 1 CSS 픽셀이 사진의 몇 픽셀인가
    function hitAt(p) {
      const k = perCss(), min = HIT_PX * k;
      let best = null, bestD = Infinity;
      for (const b of list) {
        const px = Math.max(0, (min - b.w) / 2), py = Math.max(0, (min - b.h) / 2);
        if (p.x < b.x - px || p.x > b.x + b.w + px || p.y < b.y - py || p.y > b.y + b.h + py) continue;
        const d = Math.hypot(p.x - (b.x + b.w / 2), p.y - (b.y + b.h / 2));
        if (d <= bestD) { best = b; bestD = d; }   // 겹치면 가운데가 가까운 것, 같으면 나중에 그린 것
      }
      return best;
    }
    canvas.addEventListener('pointerdown', e => {
      if (preview) return;
      const p = at(e);
      drag = { sx: p.x, sy: p.y, x: p.x, y: p.y, w: 0, h: 0, cx: e.clientX, cy: e.clientY, moved: false, hit: hitAt(p) }; canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.cx, e.clientY - drag.cy) >= TAP_PX) drag.moved = true;
      if (!drag.moved) return;
      const p = at(e); drag.x = Math.min(drag.sx, p.x); drag.y = Math.min(drag.sy, p.y); drag.w = Math.abs(p.x - drag.sx); drag.h = Math.abs(p.y - drag.sy); draw();
    });
    const end = e => {
      if (!drag) return;
      const d = drag; drag = null;
      if (e && e.type === 'pointercancel') { draw(); return; }   // 화면이 끌기를 가로챘으면 아무것도 바꾸지 않는다
      if (!d.moved) { const hit = d.hit; if (hit) { if (hit.ai) hit.on = !hit.on; else list.splice(list.indexOf(hit), 1); } }
      else if (d.w > W / 100 && d.h > H / 100) list.push({ kind: 'hand', label: '', ai: false, on: true, x: Math.max(0, d.x), y: Math.max(0, d.y), w: Math.min(W - d.x, d.w), h: Math.min(H - d.y, d.h) });
      draw();
    };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    draw();
    return {
      count: () => list.filter(b => b.on).length,
      counts: () => ({ total: list.filter(b => b.on).length, ai: list.filter(b => b.on && b.ai).length, hand: list.filter(b => b.on && !b.ai).length, dropped: list.filter(b => !b.on).length }),
      // 가린 모습을 확인하는 동안에는 휴대폰에서 두 손가락으로 키워 볼 수 있게 사진 위의 손가락 동작을 화면에 돌려준다.
      //   AI가 찾은 자리를 뺀 것이 있으면 몇 곳인지 다시 알린다(실수로 뺀 것을 올리기 전에 알아채게).
      preview(on) {
        preview = on; canvas.style.touchAction = on ? 'auto' : 'none'; canvas.style.cursor = on ? 'zoom-in' : 'crosshair'; draw();
        const dropped = list.filter(b => b.ai && !b.on).length;
        if (on) info.textContent = '가린 모습입니다. 덜 가려진 곳이 없는지 확인해 주세요' + (dropped ? `. AI가 찾은 자리 ${dropped}곳을 빼셨습니다` : '') + '. 올리면 가리기 전 사진은 남지 않고 되돌릴 수 없습니다.';
      },
      // 시험용: 네모들의 자리(사진에 대한 비율)
      boxes: () => list.map(b => ({ ai: b.ai, on: b.on, x: b.x / W, y: b.y / H, w: b.w / W, h: b.h / H })),
      // 시험용: 사진의 비율 좌표로 네모 하나를 그린다
      addBox(x1, y1, x2, y2) { list.push({ kind: 'hand', label: '', ai: false, on: true, x: x1 * W, y: y1 * H, w: (x2 - x1) * W, h: (y2 - y1) * H }); draw(); },
      // 가린 사진(JPEG). 크기는 그대로 두고 품질을 낮춰 가며 보관함의 한도에 맞춘다
      async blob() {
        const out = document.createElement('canvas'); out.width = W; out.height = H; draw(out.getContext('2d'), true);
        for (let q = 0.9; q >= 0.5; q -= 0.1) { const b = await new Promise(r => out.toBlob(r, 'image/jpeg', q)); if (b && b.size <= MAX_BYTES) return b; }
        return null;
      },
    };
  }
  window.Redact = { mount };
})();
