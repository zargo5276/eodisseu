// 사진을 휴대폰 안에서 다루는 코드는 이 파일에 둔다. 서버로 보내기 전에 하는 일이다.
//   1) 사진에 적혀 있는 찍은 시각과 찍은 자리를 읽는다 (EXIF. 사진기가 사진 파일 앞머리에 적어 두는 정보)
//   2) 사진을 줄여서 다시 그린다. 다시 그린 사진에는 픽셀만 남고 앞머리의 정보(찍은 자리, 기기 이름)는 빠진다
// 읽은 찍은 자리는 화면 안에서 정한 자리와의 거리를 견주는 데만 쓰고 서버로 보내지 않는다.
(function () {
  const MAX_SIDE = 1568;            // 긴 쪽의 길이(픽셀)
  // 보관함은 2MB까지 받지만, 학교 API가 요청 본문 1MB쯤에서 413으로 거절한다(사진 파일로 700KB쯤. 2026-12-03에 재어 봄).
  // 실제 서비스에서 Claude나 GPT로 바꾸면 1900 * 1024로 되돌려도 된다.
  const MAX_BYTES = 650 * 1024;

  // JPEG 파일의 앞머리에서 찍은 시각과 찍은 자리를 읽는다. 없거나 읽지 못하면 null.
  function readExif(buffer) {
    const out = { takenAt: null, gps: null };
    try {
      const v = new DataView(buffer);
      if (v.getUint16(0) !== 0xFFD8) return out;                 // JPEG가 아니다 (PNG 등)
      let p = 2;
      while (p + 4 <= v.byteLength) {
        const marker = v.getUint16(p), size = v.getUint16(p + 2);
        if ((marker & 0xFF00) !== 0xFF00) break;
        if (marker === 0xFFE1 && v.getUint32(p + 4) === 0x45786966) { parseTiff(v, p + 10, out); break; }   // "Exif"
        if (marker === 0xFFDA) break;                            // 여기부터 사진의 본문이다
        p += 2 + size;
      }
    } catch { /* 깨진 앞머리는 없는 것으로 본다 */ }
    return out;
  }

  function parseTiff(v, base, out) {
    const little = v.getUint16(base) === 0x4949;
    const u16 = o => v.getUint16(base + o, little), u32 = o => v.getUint32(base + o, little);
    const entries = (ifd, fn) => { const n = u16(ifd); for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; fn(u16(e), e); } };
    const ascii = (e) => { const n = u32(e + 4), o = n > 4 ? u32(e + 8) : e + 8; let s = ''; for (let i = 0; i < n - 1; i++) s += String.fromCharCode(v.getUint8(base + o + i)); return s; };
    const rationals = (e) => { const o = u32(e + 8); return [0, 1, 2].map(i => u32(o + i * 8) / (u32(o + i * 8 + 4) || 1)); };
    const toDate = s => { const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(s); if (!m) return null; const d = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]); return isNaN(d) ? null : d; };
    let exifIfd = 0, gpsIfd = 0, fallback = null;
    entries(u32(4), (tag, e) => { if (tag === 0x8769) exifIfd = u32(e + 8); if (tag === 0x8825) gpsIfd = u32(e + 8); if (tag === 0x0132) fallback = toDate(ascii(e)); });
    if (exifIfd) entries(exifIfd, (tag, e) => { if (tag === 0x9003) out.takenAt = toDate(ascii(e)); });   // 찍은 시각
    if (!out.takenAt) out.takenAt = fallback;
    if (gpsIfd) {
      const g = {};
      entries(gpsIfd, (tag, e) => { if (tag === 1 || tag === 3) g[tag] = String.fromCharCode(v.getUint8(base + e + 8)); if (tag === 2 || tag === 4) g[tag] = rationals(e); });
      if (g[2] && g[4]) {
        const deg = a => a[0] + a[1] / 60 + a[2] / 3600;
        const lat = deg(g[2]) * (g[1] === 'S' ? -1 : 1), lng = deg(g[4]) * (g[3] === 'W' ? -1 : 1);
        if (Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng)) out.gps = { lat, lng };
      }
    }
  }

  // 파일을 그림으로 읽는다. 사진에 적힌 방향(세로로 찍은 사진)을 따라 바로 세운다.
  async function decode(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* 아래 방법으로 다시 */ }
    }
    return new Promise((resolve, reject) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('이 사진은 열 수 없습니다. 다른 사진을 골라 주세요.')); };
      img.src = url;
    });
  }

  // ---------- 얼굴 찾기 ----------
  // 구글이 공개한 MediaPipe의 얼굴 찾는 프로그램을 쓴다 (Apache 2.0). 사진을 처음 넣을 때만 받는다 (본체 약 15MB, 모델 1MB).
  // 모델은 먼 거리용(full range)이다. 가까운 거리용은 2m 안의 큰 얼굴만 찾아 길에서 찍은 사진에 맞지 않는다.
  // 사진은 이 프로그램이 휴대폰 안에서 훑는다. 받아 오는 곳으로 사진이 가지 않는다.
  const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3';
  const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_full_range/float16/1/blaze_face_full_range.tflite';
  const GRIDS = [1, 2, 3];   // 사진 전체를 한 번 훑고, 가로세로 둘로, 셋으로 나눈 조각도 훑는다. 조각 안에서는 작은 얼굴이 크게 보인다
  const OVERLAP = 0.25;      // 조각끼리 겹치는 폭. 조각의 경계에 걸린 얼굴을 놓치지 않게 한다
  const MARGIN = 0.3;        // 찾은 얼굴 상자를 이만큼 넓혀 덮는다 (머리카락과 턱)
  let detector = null, loaded = false;   // loaded: 얼굴 찾는 프로그램을 이미 받아 둠(이 화면을 연 뒤 한 번)
  function loadDetector() {
    if (!detector) detector = (async () => {
      const { FilesetResolver, FaceDetector } = await import(VISION + '/vision_bundle.mjs');
      const files = await FilesetResolver.forVisionTasks(VISION + '/wasm');
      const d = await FaceDetector.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL }, runningMode: 'IMAGE', minDetectionConfidence: 0.5 });
      loaded = true;
      return d;
    })().catch(e => { detector = null; throw e; });
    return detector;
  }
  const overlapRatio = (a, b) => {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? (w * h) / Math.min(a.w * a.h, b.w * b.h) : 0;
  };
  async function findFaces(canvas) {
    const d = await loadDetector(), W = canvas.width, H = canvas.height, found = [];
    for (const n of GRIDS) {
      const tw = n === 1 ? W : Math.ceil(W / n * (1 + OVERLAP)), th = n === 1 ? H : Math.ceil(H / n * (1 + OVERLAP));
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const x0 = n === 1 ? 0 : Math.round((W - tw) * i / (n - 1)), y0 = n === 1 ? 0 : Math.round((H - th) * j / (n - 1));
        let piece = canvas;
        if (n > 1) { piece = document.createElement('canvas'); piece.width = tw; piece.height = th; piece.getContext('2d').drawImage(canvas, x0, y0, tw, th, 0, 0, tw, th); }
        for (const det of d.detect(piece).detections) {
          const b = det.boundingBox;
          found.push({ x: x0 + b.originX, y: y0 + b.originY, w: b.width, h: b.height, score: det.categories[0].score });
        }
      }
    }
    // 같은 얼굴을 여러 번 찾은 것은 점수가 높은 하나만 남긴다
    found.sort((a, b) => b.score - a.score);
    const kept = [];
    for (const f of found) if (!kept.some(k => overlapRatio(k, f) > 0.4)) kept.push(f);
    // 넓혀서 사진 안으로 자른다
    return kept.map(f => {
      const x = Math.max(0, f.x - f.w * MARGIN), y = Math.max(0, f.y - f.h * MARGIN * 1.3);
      return { x: Math.round(x), y: Math.round(y), w: Math.round(Math.min(W, f.x + f.w * (1 + MARGIN)) - x), h: Math.round(Math.min(H, f.y + f.h * (1 + MARGIN)) - y) };
    });
  }

  const toBlob = (canvas, quality) => new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));

  window.EodisseuPhoto = {
    // 사진 파일 하나를 받아 { canvas, takenAt, gps, width, height }를 돌려준다. canvas는 줄여서 다시 그린 그림이다.
    async prepare(file) {
      const info = readExif(await file.arrayBuffer());
      const img = await decode(file);
      const w0 = img.width, h0 = img.height, scale = Math.min(1, MAX_SIDE / Math.max(w0, h0));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(w0 * scale); canvas.height = Math.round(h0 * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);   // 투명한 PNG는 흰 바탕으로
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      if (img.close) img.close();
      return { canvas, takenAt: info.takenAt, gps: info.gps, width: canvas.width, height: canvas.height };
    },
    // 사진에서 얼굴을 찾아 덮을 네모 [{ x, y, w, h }]를 돌려준다. 프로그램을 받지 못하면 실패한다.
    findFaces,
    // 얼굴 찾는 프로그램을 이미 받아 두었는지. 처음이면 확인 화면이 "몇 초 더 걸립니다"를 덧붙인다
    ready: () => loaded,
    // 그림을 올릴 JPEG 파일로 만든다. 2MB를 넘으면 화질을 낮춰 다시 만든다.
    async encode(canvas) {
      for (const q of [0.8, 0.65, 0.5]) {
        const blob = await toBlob(canvas, q);
        if (blob && blob.size <= MAX_BYTES) return blob;
      }
      throw new Error('사진이 너무 큽니다. 다른 사진을 골라 주세요.');
    },
  };
})();
