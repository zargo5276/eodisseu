// bin-sources.html의 화면 코드. 보안 설정(_headers의 script-src)이 HTML 안에 적은 코드를 막으므로 이 파일로 옮겼다(2026-12-07). HTML 안에 <script>…</script>나 onclick= 같은 코드를 다시 쓰지 않는다.
(async () => {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // 공공누리 제1유형은 출처 표시가 조건이다(공공누리 안내: 기관, 연도, 유형, 저작물명, 링크)
  const kogl = s => /제1유형/.test(s.license || '') ? `<span>출처: ${esc(s.org)}, ${esc(String(s.date || '').slice(0, 4) || '연도 표기 없음')}, 공공누리 제1유형, 「${esc(s.name)}」, ${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a>` : ''}</span>` : '';
  const row = (s, extra) => `<li><b>${esc(s.name)}</b> · ${esc(s.org)}${extra ? ' · ' + extra : ''}<span>이용 허락: ${esc(s.license || '이용허락범위 제한 없음')}${s.date ? ' · 기준일 ' + esc(s.date) : ''}</span>${kogl(s)}<span>원문: ${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a>` : '없음'}</span></li>`;
  try {
    const d = await (await fetch('bins/public-bins.json')).json();
    const n = d.sources.map(() => 0); d.bins.forEach(b => { n[b[3]]++; (b[7] || []).forEach(m => n[m[1]]++); });
    const total = n.reduce((a, x) => a + x, 0);
    document.getElementById('sumBins').textContent = `${d.made}에 만든 자료입니다. 쓰레기통 ${total.toLocaleString('ko-KR')}개(${d.bins.length.toLocaleString('ko-KR')}자리), 자료 ${d.sources.length}개. 같은 자리에 적힌 여러 개는 표시 하나에 숫자로 보입니다.`;
    document.getElementById('listBins').innerHTML = d.sources.map((s, i) => n[i] ? row(s, `쓰레기통 ${n[i].toLocaleString('ko-KR')}개`) : '').join('');
  } catch { document.getElementById('sumBins').textContent = '자료 목록을 불러오지 못했습니다.'; }
  try {
    const p = await (await fetch('places/index.json')).json();
    document.getElementById('listPlaces').innerHTML = p.sets.map(s => row({ ...s, license: p.license.replace(/(.*)/, '').trim() }, `${s.kind} ${s.count.toLocaleString('ko-KR')}곳`)).join('');
  } catch {}
  try {
    const a = await (await fetch('addr/index.json')).json();
    document.getElementById('listAddr').innerHTML = a.sources.map(s => row(s)).join('');
  } catch {}
})();
