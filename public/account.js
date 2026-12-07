// 로그인과 내 계정을 다루는 코드. Supabase 로그인 기능(supabase-js)을 부르는 곳은 이 파일뿐이다.
// 화면(index.html)은 EodisseuAccount만 부른다.
//   - 카카오는 Supabase의 사용자 정의 제공자 'custom:kakao'다(OpenID Connect, 닉네임만 받는다).
//     Supabase에 들어 있는 기본 'kakao'는 이메일까지 꼭 요청해서 쓰지 않는다.
//   - 서버를 부를 때 입장권(액세스 토큰)을 Authorization 머리말에 붙인다. 서버가 Supabase에 물어 누구인지 확인한다.
//   - 시험용: 서버를 임시 저장(EODISSEU_STORE=memory)으로 켜고 localStorage의 'eodisseu.testToken'에 'memory:이름'을 넣으면
//     그 이름의 시험 계정으로 동작한다. Supabase에 쓰는 서버는 이 입장권을 받지 않는다.
window.EodisseuAccount = (function () {
  const C = window.EODISSEU;
  let sb = null, session = null, profile = null, testToken = null, ready = false;
  const listeners = [];
  const emit = () => listeners.forEach(fn => fn({ signedIn: Boolean(token()), profile }));
  const token = () => testToken || session?.access_token || null;
  try { testToken = localStorage.getItem('eodisseu.testToken'); } catch {}

  // 서버를 부른다. 로그인했으면 입장권을 붙인다. 답은 { status, body }.
  async function api(path, { method = 'GET', body } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token()) headers.authorization = 'Bearer ' + token();
    const res = await fetch(C.apiBase + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    let data = null;
    try { data = await res.json(); } catch {}
    return { status: res.status, ok: res.ok, body: data };
  }

  async function loadProfile() {
    if (!token()) { profile = null; return; }
    const r = await api('/api/me');
    if (r.status === 401) { profile = null; if (sb && !testToken) await sb.auth.signOut(); return; }   // 입장권이 풀렸으면 로그아웃 상태로 돌린다
    profile = r.ok ? r.body.profile : null;
  }

  return {
    // 화면을 열 때 한 번 부른다. 카카오에서 돌아온 직후라면 supabase-js가 주소에 붙은 값을 읽어 로그인을 마친다.
    async init() {
      if (!testToken) {
        if (!window.supabase || !C.supabaseUrl || !C.supabasePublishableKey) throw new Error('로그인 기능을 불러오지 못했습니다');
        sb = window.supabase.createClient(C.supabaseUrl, C.supabasePublishableKey);
        session = (await sb.auth.getSession()).data.session;
        sb.auth.onAuthStateChange((_event, s) => {
          const was = session?.user?.id;
          session = s;
          if (!ready) return;   // 처음 닉네임을 읽기 전에는 알리지 않는다. 알리면 닉네임이 있는 사람에게도 "닉네임 정하기" 창이 뜬다(2026-12-03, 진짜 저장소에서 찾음)
          if ((s?.user?.id) !== was) loadProfile().then(emit); else emit();   // 입장권만 새로 받은 것이면 닉네임은 다시 읽지 않는다
        });
      }
      await loadProfile();
      ready = true;
      emit();
    },
    onChange(fn) { listeners.push(fn); },
    signedIn: () => Boolean(token()),
    profile: () => profile,
    token,
    api,
    // 로그인 회사의 화면으로 간다. 로그인이 끝나면 지금 화면으로 돌아온다.
    // provider: 'custom:kakao'(카카오, 닉네임만) 또는 'custom:naver'(네이버, 회원 번호만). 둘 다 Supabase의 사용자 정의 제공자(OpenID Connect)다.
    async signIn(provider = 'custom:kakao') {
      if (!['custom:kakao', 'custom:naver'].includes(provider)) throw new Error('모르는 로그인 방법');
      if (testToken) return;
      // 로그인할 때마다 카카오·네이버의 로그인 화면을 다시 거친다(2026-12-04 사용자 결정. 근거: 참고자료/사용후_개선_조사/매번_인증_로그인.md).
      //   카카오 prompt=login, 네이버 auth_type=reauthenticate(개발가이드)와 prompt=login(OIDC 메타 정보). Supabase가 그대로 붙여 보낸다(curl로 확인).
      //   이미 로그인된 채로 다시 여는 것은 그대로 쓴다(Supabase 세션). 카카오톡 안의 브라우저에서는 prompt=login이 통하지 않는다고 카카오 문서에 적혀 있다
      const queryParams = provider === 'custom:naver' ? { auth_type: 'reauthenticate', prompt: 'login' } : { prompt: 'login' };
      const { error } = await sb.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin + location.pathname, queryParams } });
      if (error) throw error;
    },
    async signOut() {
      if (testToken) { testToken = null; try { localStorage.removeItem('eodisseu.testToken'); } catch {} }
      else await sb.auth.signOut();
      session = null; profile = null; emit();
    },
    // 닉네임을 정하거나 바꾼다. agrees는 처음 정할 때만 쓴다: { age14, terms } (개인정보는 동의가 아니라 안내다)
    async saveProfile(nickname, agrees = {}) {
      const r = await api('/api/me', { method: 'PUT', body: { nickname, ...agrees } });
      if (r.ok) { profile = r.body.profile; emit(); }
      return r;
    },
    // 탈퇴. 서버가 계정과 닉네임을 지운다. 그다음 이 기기의 로그인도 지운다.
    async leave() {
      const r = await api('/api/me', { method: 'DELETE' });
      if (r.ok) await this.signOut();
      return r;
    },
  };
})();
