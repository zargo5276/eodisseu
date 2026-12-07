// 어디쓰 화면 설정의 견본. 이 파일을 config.js로 복사하고 값을 채운다(config.js는 깃허브에 올리지 않는다).
// 아래 값은 모두 브라우저에 보이는 공개 값이지만, 각자 발급받은 것을 쓴다.
window.EODISSEU = {
  kakaoKey: 'YOUR_KAKAO_JAVASCRIPT_KEY',          // 카카오 개발자 콘솔의 JavaScript 키. JavaScript SDK 도메인에 화면 주소를 등록해야 동작한다
  data: 'data/hayang.json',
  apiBase: '',
  area: { name: '경산시 하양읍', latMin: 35.86, latMax: 35.99, longMin: 128.74, longMax: 128.92 },
  keepOriginal: false,
  supabaseUrl: 'https://YOUR_PROJECT.supabase.co',
  supabasePublishableKey: 'sb_publishable_YOUR_KEY', // 공개 열쇠(publishable). 비밀 열쇠(secret)는 절대 넣지 않는다
  nearMeters: 100,
  reportMaxMeters: 500,
  turnstileSiteKey: '',
};
