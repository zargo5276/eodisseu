// 내 PC에서만 도는 시험용 서버. 올릴 때 쓰는 src/worker.js의 함수를 그대로 부른다.
//   node dev.mjs   → http://localhost:8792
// 카카오 지도는 등록한 주소에서만 뜬다. 등록한 주소가 http://localhost:8792 라서 이 포트를 쓴다.
// 열쇠는 이 폴더에 두지 않는다. 아래 두 파일이 있으면 Supabase에 쓰고, 없으면 서버가 켜져 있는 동안만 남는 임시 저장을 쓴다.
//   ~/.config/eodisseu/supabase-url.txt      Project URL (공개 값)
//   ~/.config/eodisseu/supabase-secret.txt   secret key (비밀 값. 화면이나 대화, 이 폴더의 파일에 적지 않는다)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from './src/worker.js';
import { fileLogger } from './scripts/agent-log.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PORT = Number(process.env.PORT || 8792);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const readConfig = name => { try { return fs.readFileSync(path.join(os.homedir(), '.config', 'eodisseu', name), 'utf8').trim(); } catch { return ''; } };

const env = {
  // EODISSEU_STORE=memory 로 켜면 열쇠 파일이 있어도 임시 저장을 쓴다 (표에 줄을 늘리지 않고 시험할 때).
  SUPABASE_URL: process.env.EODISSEU_STORE === 'memory' ? '' : readConfig('supabase-url.txt'),
  SUPABASE_SECRET_KEY: readConfig('supabase-secret.txt'),
  // 운영자 화면(admin.html)에 들어올 수 있는 Supabase 계정 번호. 쉼표로 여럿. 비밀 값은 아니지만 사람마다 달라 코드에 적지 않는다.
  // 운영자 화면에 카카오로 로그인하면 자기 계정 번호가 보인다. 그 번호를 ~/.config/eodisseu/admin-ids.txt 에 적는다.
  // 임시 저장으로 시험할 때는 ADMIN_USER_IDS=memory-admin 처럼 시험 계정 이름 앞에 memory-를 붙여 준다.
  ADMIN_USER_IDS: process.env.ADMIN_USER_IDS || readConfig('admin-ids.txt'),
  // AI 검사: 이 PC에서는 기본으로 가짜 AI 답(돈이 들지 않음)으로 돈다. 진짜 AI는 AI_REAL=on node dev.mjs 로 켤 때만(강사 키, 사용자 한도 1달러)
  AI_FAKE: process.env.AI_REAL === 'on' ? 'off' : 'on',
  ANTHROPIC_API_KEY: process.env.AI_REAL === 'on' ? readConfig('anthropic-key.txt') : '',
  // Claude로 돌아갈 때의 자리(2026-12-03 늦은 밤 사용자: 강사님 Claude API로 바꾼다). 공개 담당 둘은 서로 다른 모델(Sonnet, Opus)이라 실수가 덜 닮는다.
  // 현장 담당은 틀려도 사고가 아니라 값싼 Haiku. 총괄·자리 찾기·견주기는 문서/AI_에이전트.html의 Claude 재기 결과로 확정한다(재기 전 기본값)
  ...(process.env.AI_REAL === 'on' && readConfig('anthropic-key.txt') && process.env.SCHOOL_LLM_ALLOW !== 'yes' ? { MODEL_PRIVACY_A: process.env.MODEL_PRIVACY_A || 'claude-sonnet-5-5', MODEL_PRIVACY_B: process.env.MODEL_PRIVACY_B || 'claude-opus-5-5', MODEL_SCENE: process.env.MODEL_SCENE || 'claude-haiku-5-5', MODEL_JUDGE: process.env.MODEL_JUDGE || 'claude-opus-5-5', MODEL_LOCATOR: process.env.MODEL_LOCATOR || 'claude-sonnet-5-5', MODEL_MATCHER: process.env.MODEL_MATCHER || 'claude-sonnet-5-5' } : {}),
  // 학교 API(2026-12-03 저녁부터. 수업 프로젝트 동안 Claude 대신 쓴다). 열쇠가 있으면 담당·총괄 모델을 학교 모델로 바꾼다. 모델은 문서/AI_검사_비교_학교API.html의 결과로 골랐다
  // 학교 API는 2026-12-03 늦은 밤 사용자 지시로 멈췄다. SCHOOL_LLM_ALLOW=yes 를 줄 때만 열쇠를 읽는다(먼저 사용자에게 묻는다)
  SCHOOL_LLM_KEY: process.env.AI_REAL === 'on' && process.env.SCHOOL_LLM_ALLOW === 'yes' ? readConfig('school-llm-key.txt') : '',
  SCHOOL_LLM_ALLOW: process.env.SCHOOL_LLM_ALLOW || '',
  ...(process.env.AI_REAL === 'on' && process.env.SCHOOL_LLM_ALLOW === 'yes' && readConfig('school-llm-key.txt') ? { MODEL_INSPECTOR: process.env.MODEL_INSPECTOR || 'Qwen/Qwen3.8-Flash-Next-FP8', MODEL_SUPERVISOR: process.env.MODEL_SUPERVISOR || 'Qwen/Qwen3.8-Flash-Next-FP8#think' } : {}),
  // 예비 Gemini: 기본은 꺼짐. AI_FALLBACK=gemini(Claude가 한도로 거절할 때만) 또는 AI_PROVIDER=gemini(전부)로 켠다.
  // 무료 등급은 보낸 내용을 구글이 제품 개선에 쓰고 사람이 읽을 수 있다(추가 약관). 그래서 Supabase 저장(주민의 진짜 사진)으로 켠 서버에서는
  // GEMINI_PAID=yes(유료 열쇠라고 밝힘)가 없으면 열쇠를 넘기지 않는다. 임시 저장 시험(지어낸 사진)에서는 그냥 켜진다.
  AI_FALLBACK: process.env.AI_FALLBACK || '',
  AI_PROVIDER: process.env.AI_PROVIDER || '',
  GEMINI_API_KEY: (process.env.AI_FALLBACK === 'gemini' || process.env.AI_PROVIDER === 'gemini') && process.env.AI_REAL === 'on' && (process.env.EODISSEU_STORE === 'memory' || process.env.GEMINI_PAID === 'yes')
    ? (() => { try { return fs.readFileSync(path.join(os.homedir(), '.config', 'gemini', 'api-key.txt'), 'utf8').trim(); } catch { return ''; } })() : '',
  AI_DAILY_LIMIT: process.env.AI_DAILY_LIMIT || (process.env.AI_REAL === 'on' && process.env.SCHOOL_LLM_ALLOW === 'yes' ? '400' : '50'),   // 학교 API는 값이 0이고 새 흐름은 한 제보에 3~4번 부른다
  AI_TIMEOUT_MS: process.env.AI_TIMEOUT_MS || '60000',   // AI 한 번을 기다리는 시간. 시험에서만 줄인다
  // 둘째 개인정보 검사 담당과 총괄(2026-12-04부터 기본 끔, 인터넷 서버도 같음). PRIVACY_SECOND=on node dev.mjs 로 켠다. 갈림을 보는 예전 시험(try-bin, shot-bin)이 켠다
  PRIVACY_SECOND: process.env.PRIVACY_SECOND || '',
  // AI를 부를 때마다 logs/agents.jsonl 에 한 줄(herdr "어디쓰 AI"의 watch-review가 읽어 보여 준다). 사진 내용과 열쇠는 적지 않는다
  onAiCall: fileLogger('제보 검사'),
  // 운영자 알림 메일: ~/.config/eodisseu/resend-key.txt 가 있으면 Resend로, 없으면 logs/notify.log 에 한 줄씩 쓴다
  // 받는 주소는 ~/.config/eodisseu/notify-to.txt (Resend에 가입한 계정의 주소. 코드에 적지 않는다). 없으면 메일을 보내지 않고 파일에 쓴다
  RESEND_API_KEY: process.env.NOTIFY_MAIL === 'off' ? '' : readConfig('resend-key.txt'),
  NOTIFY_TO: process.env.NOTIFY_TO || readConfig('notify-to.txt'),
  NOTIFY_DAILY_LIMIT: process.env.NOTIFY_DAILY_LIMIT || '50',
  RESEND_URL: process.env.RESEND_URL || '',   // 시험에서만: 가짜 메일 서버 주소
  NOTIFY_LOG_FILE: process.env.NOTIFY_LOG_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), 'logs', 'notify.log'),
  appendFile: async (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, text); },
  // 사람 확인(Cloudflare Turnstile)의 비밀 키. 없으면 확인하지 않는다. 시험에서는 Cloudflare가 공개한 시험용 키를 환경 값으로 준다
  TURNSTILE_SECRET: process.env.TURNSTILE_SECRET || readConfig('turnstile-secret.txt'),
  TURNSTILE_URL: process.env.TURNSTILE_URL || '',
  // 이 PC에서만 임시 저장을 허락한다. 인터넷에 올린 서버(wrangler)에는 이 값이 없어 임시 저장으로 넘어가지 않는다.
  ALLOW_MEMORY_STORE: 'on',
  // 접속 주소와 조회 번호를 바꿀 때 섞는 값. ~/.config/eodisseu/hash-salt.txt (무작위 값, 이 폴더에 두지 않는다)
  HASH_SALT: readConfig('hash-salt.txt'),
  KEEP_ORIGINALS: process.env.KEEP_ORIGINALS || 'off',   // 가리기 전 사진을 받을지. 켜려면 KEEP_ORIGINALS=on node dev.mjs
  ASSETS: {
    fetch: async request => {
      let p = decodeURIComponent(new URL(request.url).pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.join(PUBLIC, p);
      if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return new Response('없는 파일', { status: 404 });
      return new Response(fs.readFileSync(file), { headers: { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' } });
    },
  },
};

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const request = new Request(`http://localhost:${PORT}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
  const response = await worker.fetch(request, env);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}  저장소: ${env.SUPABASE_URL && env.SUPABASE_SECRET_KEY ? 'Supabase' : '임시 저장 (열쇠 파일 없음)'}`));
