// AI 창구의 예비 Gemini 자리를 시험한다. 이 PC 안의 가짜 Claude 서버와 가짜 Gemini 서버로만 돈다. 진짜 AI 호출 0번, 0달러.
//   node scripts/try-fallback.mjs
import http from 'node:http';
import { ask } from '../src/ai.js';
import { INSPECTOR_SCHEMA } from '../src/agents.js';

let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? '통과' : '실패'}  ${name}${ok ? '' : '  → ' + JSON.stringify(got ?? null).slice(0, 300)}`); };
const answer = { trash_present: true, trash_kinds: ['bagged'], amount: 'small', matches_report_kind: true, visible_face: false, readable_plate: false, memo_personal_info: false, reason: '봉투 두 개가 보인다' };

const seen = { claude: [], gemini: [] };
let claudeMode = 'ok', geminiMode = 'ok';
const server = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : {};
  const send = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (req.url.startsWith('/v1/messages')) {   // 가짜 Claude
    seen.claude.push({ headers: req.headers, body });
    if (claudeMode === '429') return send(429, { type: 'error', error: { type: 'rate_limit_error', message: 'rate limited' } });
    if (claudeMode === '529') return send(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
    if (claudeMode === 'credit') return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } });
    if (claudeMode === '400') return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'bad schema' } });
    return send(200, { id: 'msg_fake', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: JSON.stringify(answer) }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 100 } });
  }
  if (req.url === '/gemini') {   // 가짜 Gemini (Interactions API의 꼴)
    seen.gemini.push({ headers: req.headers, body });
    if (geminiMode === '429') return send(429, { error: { code: 429, message: 'quota' } });
    const text = geminiMode === 'broken' ? '{"trash_present": tru' : JSON.stringify(answer);
    return send(200, { id: 'v1_fake', object: 'interaction', model: body.model, status: geminiMode === 'incomplete' ? 'incomplete' : 'completed',
      steps: [{ type: 'thought', signature: 'x' }, { type: 'model_output', content: [{ type: 'text', text }] }],
      usage: { total_input_tokens: 800, total_output_tokens: 90, total_thought_tokens: 30, total_tokens: 920 } });
  }
  send(404, {});
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const port = server.address().port;
const logged = [];
const base = { ANTHROPIC_API_KEY: 'fake-claude-key', ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, GEMINI_URL: `http://127.0.0.1:${port}/gemini`, AI_TIMEOUT_MS: '5000', onAiCall: x => logged.push(x) };
const call = { role: 'inspector', model: 'claude-sonnet-5-5', system: '지시문', text: '제보 종류: 무단투기\n메모: (없음)', imageBase64: Buffer.from([0xFF, 0xD8, 0xFF, 0xD9]).toString('base64'), schema: INSPECTOR_SCHEMA };
const reset = () => { seen.claude.length = 0; seen.gemini.length = 0; logged.length = 0; };
const tryAsk = async env => { try { return await ask(env, call); } catch (e) { return { threw: true, status: e.status, message: String(e.message).slice(0, 80) }; } };

// 1. 기본(예비 꺼짐): Claude만 부른다
let r = await tryAsk(base);
check('기본: Claude가 답하고 Gemini는 부르지 않는다', r.ok && r.model === 'claude-sonnet-5-5' && !r.fallback && seen.claude.length === 1 && seen.gemini.length === 0, r);
check('기본: 값 어림(입력 1000, 출력 100 → 0.003달러)', Math.abs(r.cost - 0.003) < 1e-9, r.cost);

// 2. 예비가 꺼져 있으면 Claude의 429는 그대로 오류다
reset(); claudeMode = '429';
r = await tryAsk(base);
check('예비 꺼짐 + Claude 429 → 오류 그대로(Gemini 안 부름)', r.threw && r.status === 429 && seen.gemini.length === 0, r);

// 3. 예비를 켰는데 열쇠가 없으면 넘기지 않는다
r = await tryAsk({ ...base, AI_FALLBACK: 'gemini' });
check('예비 켬 + Gemini 열쇠 없음 → 오류 그대로', r.threw && seen.gemini.length === 0, r);

// 4. 예비 켬 + 열쇠 있음 + Claude 429 → Gemini가 답한다
reset();
const on = { ...base, AI_FALLBACK: 'gemini', GEMINI_API_KEY: 'fake-gemini-key' };
r = await tryAsk(on);
const g = seen.gemini[0] || { headers: {}, body: {} };
check('Claude 429 → Gemini가 답한다(fallback 표시)', r.ok && r.fallback === true && r.model === 'gemini-3.5-flash-lite' && r.value.trash_present === true, r);
check('Gemini 요청: 열쇠는 x-goog-api-key 머리말, Api-Revision 2026-05-20', g.headers['x-goog-api-key'] === 'fake-gemini-key' && g.headers['api-revision'] === '2026-05-20', '(값은 적지 않음)');
check('Gemini 요청: 보관하지 않게 store: false', g.body.store === false, g.body.store);
check('Gemini 요청: 사진(type image, mime_type image/jpeg)과 글이 input에', g.body.input?.[0]?.type === 'image' && g.body.input[0].mime_type === 'image/jpeg' && g.body.input[1]?.type === 'text', g.body.input?.map(x => x.type));
check('Gemini 요청: 지시문은 system_instruction', g.body.system_instruction === '지시문', g.body.system_instruction);
check('Gemini 요청: 답의 꼴은 response_format(application/json), additionalProperties는 뺌', g.body.response_format?.mime_type === 'application/json' && !JSON.stringify(g.body.response_format.schema).includes('additionalProperties') && g.body.response_format.schema.required.includes('trash_present'), g.body.response_format);
check('Gemini 요청: 모델은 Claude 이름이 아니라 gemini-3.5-flash-lite', g.body.model === 'gemini-3.5-flash-lite', g.body.model);
check('값 어림: 생각 토큰을 나온 토큰에 더한다(800×0.3 + 120×2.5)', Math.abs(r.cost - (800 * 0.3 + 120 * 2.5) / 1e6) < 1e-9, r.cost);
check('기록: 예비로 답했다는 표시가 남고 열쇠는 없다', logged.length === 1 && logged[0].fallback === true && !JSON.stringify(logged).includes('fake-'), logged);

// 5. 과부하(529)와 잔액 부족도 넘긴다. 다른 400은 넘기지 않는다
reset(); claudeMode = '529'; r = await tryAsk(on);
check('Claude 529(과부하) → Gemini', r.ok && r.fallback === true, r);
reset(); claudeMode = 'credit'; r = await tryAsk(on);
check('Claude 잔액 부족(400, credit balance) → Gemini', r.ok && r.fallback === true, r);
reset(); claudeMode = '400'; r = await tryAsk(on);
check('Claude의 다른 400(요청이 잘못됨) → 넘기지 않고 오류', r.threw && r.status === 400 && seen.gemini.length === 0, r);

// 6. Gemini도 실패하면 ok:false와 까닭(검사 흐름이 사람에게 넘긴다)
reset(); claudeMode = '429'; geminiMode = '429'; r = await tryAsk(on);
check('Gemini도 429 → ok:false, 까닭에 429', r.ok === false && /429/.test(r.why) && r.fallback === true, r);
geminiMode = 'incomplete'; r = await tryAsk(on);
check('Gemini가 잘린 답(incomplete) → ok:false "답이 길어 잘렸다"', r.ok === false && r.why === '답이 길어 잘렸다', r);
geminiMode = 'broken'; r = await tryAsk(on);
check('Gemini의 답이 JSON이 아니면 ok:false', r.ok === false && r.why === '답이 정한 꼴이 아니다', r);

// 7. AI_PROVIDER=gemini: Claude를 부르지 않고 전부 Gemini로
reset(); claudeMode = 'ok'; geminiMode = 'ok';
r = await tryAsk({ ...base, AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'fake-gemini-key' });
check('AI_PROVIDER=gemini → Claude를 부르지 않는다', r.ok && !r.fallback && seen.claude.length === 0 && seen.gemini.length === 1, r);
r = await tryAsk({ ...base, AI_PROVIDER: 'gemini' });
check('AI_PROVIDER=gemini인데 열쇠가 없으면 Claude로 간다', r.ok && r.model === 'claude-sonnet-5-5', r);

console.log(`\n통과 ${pass}, 실패 ${fail}  (진짜 AI 호출 0번)`);
process.exitCode = fail ? 1 : 0;
server.close(); server.closeAllConnections?.();
