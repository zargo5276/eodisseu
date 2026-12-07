// 사진에서 가릴 곳을 주민이 확인하고 손으로 더 가리는 화면. 휴대폰 안에서만 돈다.
//   - 자동으로 찾은 얼굴은 굵은 모자이크로 가려져 나온다. 그 자리를 누르면 벗겨지고 다시 누르면 가려진다.
//   - 손가락으로 문지르면 그 자리가 굵은 모자이크로 가려진다 (놓친 얼굴, 자동차 번호판).
//   - 흐리기가 아니라 굵은 모자이크다. 흐린 사진은 되돌려질 수 있고, 아이폰은 캔버스의 흐리기를 기본으로 지원하지 않는다.
//     처음에는 검은 네모로 덮었으나 보기에 어색하다는 사용자의 말로 바꿨다 (2026-12-02). 칸을 굵게 잡는 것이 조건이다.
// 서버로 가는 것은 덮어 그린 뒤의 사진뿐이다. 원본은 이 화면을 닫으면 버린다.
(function () {
  const INK = '#1B2233';
  const $ = id => document.getElementById(id);

  window.EodisseuCover = {
    // source: 줄여서 다시 그린 사진(canvas). 돌려주는 것: { result, setFaces, failFaces, close }
    //   result는 주민이 "이 사진 쓰기"를 누르면 { canvas, auto, off, strokes }, 그만두면 null로 끝나는 약속(Promise)이다.
    //   firstLoad가 참이면 얼굴 찾는 프로그램을 처음 받는 중이라 몇 초 더 걸린다고 알린다.
    open(source, { firstLoad = false } = {}) {
      const view = $('coverCanvas'), ctx = view.getContext('2d');
      view.width = source.width; view.height = source.height;
      const brush = Math.max(24, Math.round(Math.max(source.width, source.height) * 0.045));   // 붓의 굵기(사진 픽셀)
      let faces = null;          // 자동으로 찾은 얼굴 [{ x, y, w, h, on }]. 아직 찾는 중이면 null
      const strokes = [];        // 손으로 문지른 줄 [[{x, y}, ...]]
      const actions = [];        // 되돌리기에 쓰는 차례 ['stroke' | { toggle: 얼굴 번호 }]
      let current = null, start = null, finish;

      // 굵은 모자이크: 그 자리를 큰 칸으로 나누고 칸마다 한 가지 색으로 칠한다.
      // 칸이 굵어서 얼굴의 생김새나 번호판의 글자가 남지 않는다. 흐리기(ctx.filter)를 쓰지 않으므로 아이폰에서도 된다.
      const tiny = document.createElement('canvas'), tctx = tiny.getContext('2d');
      function mosaic(target, x, y, w, h, cell) {
        const cols = Math.max(1, Math.round(w / cell)), rows = Math.max(1, Math.round(h / cell));
        tiny.width = cols; tiny.height = rows;
        tctx.imageSmoothingEnabled = true; tctx.imageSmoothingQuality = 'high';
        tctx.drawImage(source, x, y, w, h, 0, 0, cols, rows);            // 줄여서 칸마다 색 하나로
        target.save(); target.imageSmoothingEnabled = false;
        target.drawImage(tiny, 0, 0, cols, rows, x, y, w, h);            // 부드럽게 하지 않고 도로 키운다
        target.restore();
      }
      const FACE_CELLS = 7;      // 덮는 네모의 가로를 나누는 칸 수. 네모는 얼굴보다 넓으므로 얼굴은 가로로 네다섯 칸이 된다
      // 손으로 문지른 자리에 쓸, 사진 전체를 붓 굵기의 칸으로 나눈 그림. 문지른 줄은 한 칸 높이라 글자가 남지 않는다
      const coarse = document.createElement('canvas'); coarse.width = source.width; coarse.height = source.height;
      mosaic(coarse.getContext('2d'), 0, 0, source.width, source.height, brush);
      const mask = document.createElement('canvas'); mask.width = source.width; mask.height = source.height;
      const mctx = mask.getContext('2d');

      function draw(target = ctx, final = false) {
        target.drawImage(source, 0, 0);
        for (const f of faces || []) {
          if (f.on) mosaic(target, f.x, f.y, f.w, f.h, Math.max(10, f.w / FACE_CELLS));
          else if (!final) { target.save(); target.lineWidth = Math.max(3, brush / 8); target.setLineDash([brush / 3, brush / 4]); target.strokeStyle = '#fff'; target.strokeRect(f.x, f.y, f.w, f.h); target.restore(); }
        }
        const all = current ? [...strokes, current] : strokes;
        if (!all.length) return;
        // 문지른 줄의 모양을 따로 그리고, 그 모양 안에만 굵은 모자이크를 채워 사진 위에 얹는다
        mctx.globalCompositeOperation = 'source-over'; mctx.clearRect(0, 0, mask.width, mask.height);
        mctx.strokeStyle = INK; mctx.lineCap = 'round'; mctx.lineJoin = 'round'; mctx.lineWidth = brush;
        for (const s of all) {
          mctx.beginPath(); mctx.moveTo(s[0].x, s[0].y);
          for (const p of s) mctx.lineTo(p.x, p.y);
          if (s.length === 1) mctx.lineTo(s[0].x + 0.1, s[0].y);   // 한 번 누른 점도 그려지게
          mctx.stroke();
        }
        mctx.globalCompositeOperation = 'source-in'; mctx.drawImage(coarse, 0, 0);
        target.drawImage(mask, 0, 0);
      }
      function info() {
        const on = (faces || []).filter(f => f.on).length;
        // 찾는 동안의 문구는 하는 일을 넓게만 말한다("얼굴"을 넣지 않는다. 2026-12-04 사용자: 안내가 악용될 수 있다). 끝난 뒤의 결과 문구는 남긴다
        // (주민이 모자이크를 화면에서 직접 보고 있어 숨겨지는 것이 없고, 몇 곳을 확인할지 알려 준다. 2026-12-04 사용자: "네 추천대로").
        // 도는 표시는 0.6초 뒤에 나타난다(KRDS: 1초 미만이면 스피너를 쓰지 않는다. 빨리 끝나는 휴대폰에서 깜빡이지 않게). 근거: 참고자료/사용후_개선_조사/사진_진행표시/
        if (faces === null) $('coverInfo').innerHTML = '<span class="spin" aria-hidden="true"></span>사진을 살펴보는 중입니다.' + (firstLoad ? ' 처음 한 번은 준비하느라 몇 초 더 걸립니다.' : '');
        else $('coverInfo').textContent = faces === false ? '자동으로 찾지 못했습니다. 놓친 얼굴과 번호판을 손가락으로 문질러 가려 주세요.'
          : faces.length ? `얼굴 ${faces.length}곳을 찾아 ${on}곳을 가렸습니다.` : '찾은 얼굴이 없습니다.';
        $('btnCoverUndo').disabled = !actions.length;
        // 찾기가 끝나기 전에는 "이 사진 쓰기"를 막는다. 전에는 눌렸고, 그러면 자동으로 찾은 얼굴이 덮이지 않은 사진이 만들어졌다(2026-12-04 코드에서 찾음)
        $('btnCoverOk').disabled = faces === null;
        $('btnCoverOk').textContent = faces === null ? '살펴보는 중' : '이 사진 쓰기';
      }
      const at = e => { const r = view.getBoundingClientRect(); return { x: (e.clientX - r.left) * view.width / r.width, y: (e.clientY - r.top) * view.height / r.height }; };

      const down = e => { e.preventDefault(); view.setPointerCapture(e.pointerId); start = { cx: e.clientX, cy: e.clientY }; current = [at(e)]; draw(); };
      const move = e => { if (!current) return; current.push(at(e)); draw(); };
      const up = e => {
        if (!current) return;
        const moved = Math.hypot(e.clientX - start.cx, e.clientY - start.cy);
        const p = current[0], hit = moved < 8 && Array.isArray(faces) ? faces.findIndex(f => p.x >= f.x && p.x <= f.x + f.w && p.y >= f.y && p.y <= f.y + f.h) : -1;
        if (hit >= 0) { faces[hit].on = !faces[hit].on; actions.push({ toggle: hit }); }   // 네모를 눌렀다: 벗기거나 다시 덮는다
        else { strokes.push(current); actions.push('stroke'); }
        current = null; draw(); info();
      };
      const cancelStroke = () => { current = null; draw(); };
      const undo = () => {
        const a = actions.pop(); if (!a) return;
        if (a === 'stroke') strokes.pop(); else faces[a.toggle].on = !faces[a.toggle].on;
        draw(); info();
      };
      view.addEventListener('pointerdown', down); view.addEventListener('pointermove', move);
      view.addEventListener('pointerup', up); view.addEventListener('pointercancel', cancelStroke);
      $('btnCoverUndo').addEventListener('click', undo);

      $('cover').hidden = false; draw(); info();

      const result = new Promise(resolve => { finish = resolve; });
      return {
        result,
        // 얼굴 찾기가 끝나면 부른다. 찾은 얼굴은 모두 덮인 채로 시작한다.
        setFaces(found) { faces = found.map(f => ({ ...f, on: true })); draw(); info(); },
        failFaces() { faces = false; draw(); info(); },
        // ok가 참이면 덮어 그린 사진을 돌려주고, 아니면 그만둔다.
        close(ok) {
          view.removeEventListener('pointerdown', down); view.removeEventListener('pointermove', move);
          view.removeEventListener('pointerup', up); view.removeEventListener('pointercancel', cancelStroke);
          $('btnCoverUndo').removeEventListener('click', undo);
          $('cover').hidden = true;
          if (!ok) return finish(null);
          if (faces === null) { finish(null); return; }   // 단추가 막혀 있어 오지 않지만, 찾기 전의 사진이 덮이지 않은 채 나가는 길을 코드로도 막는다
          const out = document.createElement('canvas'); out.width = source.width; out.height = source.height;
          current = null; draw(out.getContext('2d'), true);
          const list = Array.isArray(faces) ? faces : [];
          finish({ canvas: out, auto: list.length, off: list.filter(f => !f.on).length, strokes: strokes.length });
        },
      };
    },
  };
})();
