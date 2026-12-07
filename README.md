# 어디쓰: 우리 동네 쓰레기 지도

주민이 무단투기 장소, 비공식 배출 장소, 쓰레기통 장소를 사진과 함께 지도에 제보하고, AI 검사와 운영자 승인을 거친 제보만 공개하는 웹 서비스입니다.
SK AX 중급과정 프로젝트로 만들었습니다(2026-12-02 ~ 2026-12-07).

## 주요 기능
- 지도 가운데 핀에 자리를 맞춰 제보, 휴대폰 안에서 얼굴을 찾아 모자이크한 뒤 가린 사진만 전송
- 개인정보 검사 AI(Claude Sonnet)와 현장 확인 AI(Claude Haiku)의 검사, 운영자 승인 뒤 공개
- 공식 배출 장소의 요일·시간, 공공 쓰레기통, 같은 곳 제보 묶기, 장소 메모, 마이페이지, 신고와 30일 판단
- 휴대폰 화면과 PC 화면(1024px 이상) 따로 구성

## 기술 구성
- 서버: Cloudflare Workers, Workflows, Cron
- 저장: Supabase(PostgreSQL, Auth, Storage). 표 구조는 `supabase/reports.sql`
- 화면: HTML, CSS, JavaScript(빌드 과정 없음), Kakao Maps JavaScript SDK, supabase-js, MediaPipe Tasks Vision
- AI: Anthropic Claude API
- 로그인: 카카오, 네이버(OpenID Connect)

## 폴더
- `public/`: 화면과 지도 자료
- `src/`: 서버 코드(`worker.js` 요청 처리, `review.js` AI 검사 흐름, `store.js` 저장소)
- `scripts/`: 시험(`try-*.mjs`, 가짜 AI와 임시 저장으로 돌아 비용이 들지 않음)과 도구

## 이 PC에서 돌리기
1. `npm install`
2. `public/config.example.js`를 `public/config.js`로 복사하고 카카오 JavaScript 키 등을 채웁니다. 카카오 개발자 콘솔에서 JavaScript SDK 도메인에 `http://localhost:8792`를 등록합니다.
3. `node dev.mjs` 뒤 http://localhost:8792 . 열쇠 파일이 없으면 임시 저장과 가짜 AI로 돕니다.
4. 서버의 비밀 값(Supabase secret, Claude, Resend 등)은 코드에 넣지 않고 `~/.config/eodisseu/`의 파일이나 Cloudflare 비밀 값으로 넣습니다.

## 시험
`node scripts/try-security.mjs`처럼 하나씩 돌립니다. 바깥 요청과 비용이 들지 않습니다.

## 공공데이터
지도의 배출 장소·쓰레기통 자료는 행정안전부와 각 지자체가 공공데이터포털 등에 공개한 자료(이용허락범위 제한 없음, 공공누리 제1유형)를 가공한 것입니다. 기관별 출처는 `public/bin-sources.html`에 있습니다.

## 저작권
라이선스를 붙이지 않았습니다. 코드를 보는 것은 자유롭지만 복제·배포·수정은 허락받아야 합니다.
처리방침·약관의 운영자 이름과 연락처는 이 저장소에서만 견본 값으로 바꿔 두었습니다.
