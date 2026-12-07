// AI 창구. AI를 부르는 코드는 이 파일에만 둔다. 다른 엔진(예비 Gemini)으로 바꿀 때 이 파일만 고친다.
// 총괄과 담당은 "이 지시문으로, 이 사진과 글을 보내고, 이 꼴로 답을 받아 와"라고만 부르고 어느 회사의 AI인지 모른다.
// 열쇠는 코드에 없고 env.ANTHROPIC_API_KEY, env.GEMINI_API_KEY, env.OPENAI_API_KEY로만 받는다. 요청과 답을 기록(로그)에 남길 때 열쇠를 넣지 않는다.
//
// 예비 Gemini (2026-12-03, 근거: 문서/설계_구조.html 8절, Gemini API 문서 "Interactions", 추가 약관 2026-03-23 시행):
//   env.AI_PROVIDER === 'gemini'   모든 호출을 Gemini로 보낸다.
//   env.AI_FALLBACK === 'gemini'   Claude가 한도 초과·잔액 부족·과부하로 거절할 때만 같은 요청을 Gemini로 한 번 보낸다.
//   둘 다 env.GEMINI_API_KEY가 있어야 켜진다. 기본은 꺼짐이다.
//   Gemini 무료 등급은 보낸 내용을 제품 개선에 쓰고 사람이 읽을 수 있으며, 약관이 "개인정보를 보내지 말라"고 적는다.
//   그래서 주민의 진짜 사진이 있는 서버에서는 유료 열쇠로만 켠다(dev.mjs가 막는다). 켜면 처리방침 4절에 Google을 더한다.
//
// 학교 API (2026-12-03 저녁, 사용자 결정: 수업 프로젝트 동안 Claude 대신 쓴다. 실제 서비스 전에는 Claude나 GPT로 되돌린다):
//   대구가톨릭대가 주는 OpenAI 호환 주소(https://code.cu.ac.kr/llm/v1)에서 공개 모델(Qwen, MedGemma)을 부른다. 모델 이름에 "/"가 있으면 askSchool로 간다.
//   열쇠는 env.SCHOOL_LLM_KEY. 값은 0으로 센다(학교가 준 한도 안).
//
// OpenAI(GPT) (2026-12-03, 정답 사진 비교 시험용. 서비스는 쓰지 않는다): 모델 이름이 gpt-로 시작하면 askOpenAI로 간다.
//   서비스의 담당·총괄 모델(agents.js의 MODELS)은 Claude라 이 길로 오지 않는다. 시험 프로그램(scripts/score-ai.mjs)만 gpt- 모델을 준다.
import Anthropic from '@anthropic-ai/sdk';

// 100만 토큰의 값(달러). 값을 어림하는 데만 쓴다. 실제 청구는 각 회사의 화면이 기준이다.
// Claude는 2026-11-03, Gemini 3.5 Flash-Lite(유료 등급)와 OpenAI는 2026-12-03에 요금 페이지에서 확인한 값이다.
const PRICE = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'gpt-6.2-sol': { input: 2, output: 10 },
  'gpt-6-luna': { input: 0.1, output: 0.5 },
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5 },
};
const GEMINI_MODEL = 'gemini-3.5-flash-lite';   // 무료 한도가 가장 큰 모델(하루 500회). 총괄과 담당이 같은 모델이 되어 검사는 약해진다
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';

const geminiOn = env => Boolean(env.GEMINI_API_KEY);
// Claude가 이런 까닭으로 거절했을 때만 예비로 넘긴다: 한도 초과(429), 과부하(529, 503), 서버 오류(500), 잔액 부족(400이고 글에 credit balance)
const worthFallback = e => [429, 500, 503, 529].includes(e?.status) || /credit balance/i.test(String(e?.message || ''));

// 사진 여러 장(같은 곳 확인 담당): call.images = [{ label, base64 }]. 사진마다 앞에 이름표 글을 붙여 보낸다(Claude·Qwen 문서의 권고).
//   images가 없으면 imageBase64 한 장을 쓴다.
const photosOf = call => call.images?.length ? call.images : call.imageBase64 ? [{ label: '', base64: call.imageBase64 }] : [];
// 한 번 부른다. 돌려주는 것: { ok, value, why, model, usage, cost, ms, fallback }
//   ok가 참이면 value가 schema의 꼴에 맞는 답이다. 거짓이면 why에 까닭이 있다 (거절, 잘림, 꼴이 깨짐).
//   fallback이 참이면 Claude 대신 예비 엔진이 답한 것이다.
//   env.onAiCall이 있으면 부를 때마다 무엇을 보냈고 무엇이 왔는지를 그 함수에 넘긴다 (기록용. 사진의 내용과 열쇠는 넘기지 않는다).
export async function ask(env, call) {
  let out;
  if (String(call.model || '').includes('/')) out = await askSchool(env, call);
  else if (String(call.model || '').startsWith('gpt-')) out = await askOpenAI(env, call);
  else if (env.AI_PROVIDER === 'gemini' && geminiOn(env)) out = await askGemini(env, call);
  else {
    try { out = await askClaude(env, call); }
    catch (e) {
      if (!(env.AI_FALLBACK === 'gemini' && geminiOn(env) && worthFallback(e))) throw e;
      out = { ...await askGemini(env, call), fallback: true, fallbackWhy: `Claude가 ${e.status || '오류'}로 거절` };
    }
  }
  if (env.onAiCall) await env.onAiCall({ at: new Date().toISOString(), role: call.role, model: out.model, fallback: Boolean(out.fallback), sent: { text: call.text, photo: photosOf(call).length > 0, photos: photosOf(call).length }, ok: out.ok, answer: out.value, why: out.why, usage: out.usage, cost: out.cost, ms: out.ms });
  return out;
}

// Claude의 답의 꼴 검사는 배열의 maxItems를 받지 않는다(2026-12-03 400 거절로 확인). Claude로 보낼 때만 뺀다. 개수는 받는 쪽이 자른다
const noMaxItems = sc => Array.isArray(sc) ? sc.map(noMaxItems) : sc && typeof sc === 'object' ? Object.fromEntries(Object.entries(sc).filter(([k]) => k !== 'maxItems').map(([k, v]) => [k, noMaxItems(v)])) : sc;
async function askClaude(env, call) {
  const { model, system, text, effort = 'low' } = call, schema = noMaxItems(call.schema);
  // 한 번 부르고 60초 안에 답이 없으면 끊는다(시간 초과). SDK가 저절로 다시 보내는 것은 끈다. 다시 할지는 검사 흐름(review.js)이 정한다.
  // baseURL은 시험에서만 준다(가짜 서버).
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: Number(env.AI_TIMEOUT_MS || 60000), maxRetries: 0, ...(env.ANTHROPIC_BASE_URL ? { baseURL: env.ANTHROPIC_BASE_URL } : {}) });
  const content = [];
  for (const p of photosOf(call)) { if (p.label) content.push({ type: 'text', text: p.label }); content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.base64 } }); }
  content.push({ type: 'text', text });
  const started = Date.now();
  const response = await client.beta.messages.create({
    model,
    max_tokens: 16000,
    system,
    messages: [{ role: 'user', content }],
    // 생각의 깊이와 답의 꼴. 이 모델은 생각하기를 끌 수 없고 깊이(effort)만 고른다.
    output_config: { effort, format: { type: 'json_schema', schema } },
    // 안전 장치가 이 요청을 거절하면 Anthropic이 정한 다른 모델로 같은 요청을 한 번 더 돌린다.
    // Haiku에는 이 장치가 없어(Anthropic 안내: Haiku 5.5의 거절에는 서버 쪽 대체가 없다) 붙이지 않는다.
    ...(model.startsWith('claude-haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
  });
  const usage = response.usage || {};
  const price = PRICE[response.model] || PRICE[model] || { input: 0, output: 0 };
  const out = {
    ok: false, value: null, why: '', model: response.model, ms: Date.now() - started,
    usage: { input: usage.input_tokens || 0, output: usage.output_tokens || 0 },
    cost: ((usage.input_tokens || 0) * price.input + (usage.output_tokens || 0) * price.output) / 1e6,
  };
  // 답을 읽기 전에 왜 멈췄는지부터 본다.
  if (response.stop_reason === 'refusal') out.why = `AI가 거절했다 (${response.stop_details?.category || '까닭 없음'})`;
  else if (response.stop_reason === 'max_tokens') out.why = '답이 길어 잘렸다';
  else {
    const block = response.content.find(b => b.type === 'text');
    try { out.value = JSON.parse(block.text); out.ok = true; } catch { out.why = '답이 정한 꼴이 아니다'; }
  }
  return out;
}

// Gemini의 답의 꼴 검사는 JSON Schema의 일부만 받는다. 문서의 예에 나오지 않는 additionalProperties는 빼고 보낸다.
function forGemini(schema) {
  if (Array.isArray(schema)) return schema.map(forGemini);
  if (!schema || typeof schema !== 'object') return schema;
  return Object.fromEntries(Object.entries(schema).filter(([k]) => k !== 'additionalProperties').map(([k, v]) => [k, forGemini(v)]));
}

// Gemini Interactions API를 한 번 부른다. 꼴은 2026-12-03에 연 공식 문서(Interactions API reference, image understanding, structured output)를 따랐다.
//   store: false 로 보내 구글이 이 요청과 답을 보관하지 않게 한다(기본은 보관이고 무료 1일, 유료 55일).
//   담당·총괄이 준 모델 이름은 Claude의 것이라 쓰지 않고 env.GEMINI_MODEL(없으면 3.5 Flash-Lite)로 보낸다.
async function askGemini(env, call) {
  const { system, text, schema } = call;
  const model = env.GEMINI_MODEL || GEMINI_MODEL;
  const input = [];
  for (const p of photosOf(call)) { if (p.label) input.push({ type: 'text', text: p.label }); input.push({ type: 'image', data: p.base64, mime_type: 'image/jpeg' }); }
  input.push({ type: 'text', text });
  const started = Date.now();
  const res = await fetch(env.GEMINI_URL || GEMINI_URL, {
    method: 'POST',
    headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'content-type': 'application/json', 'Api-Revision': '2026-05-20' },
    body: JSON.stringify({ model, system_instruction: system, input, response_format: { type: 'text', mime_type: 'application/json', schema: forGemini(schema) }, generation_config: { max_output_tokens: 16000 }, store: false }),
    signal: AbortSignal.timeout(Number(env.AI_TIMEOUT_MS || 60000)),
  });
  const out = { ok: false, value: null, why: '', model, ms: 0, usage: { input: 0, output: 0 }, cost: 0 };
  if (!res.ok) { out.ms = Date.now() - started; out.why = `예비 AI가 ${res.status}로 거절했다`; return out; }
  const body = await res.json();
  out.ms = Date.now() - started;
  const usage = body.usage || {};
  // 생각에 쓴 토큰도 값을 치르므로 나온 토큰에 더해 어림한다
  out.usage = { input: usage.total_input_tokens || 0, output: (usage.total_output_tokens || 0) + (usage.total_thought_tokens || 0) };
  const price = PRICE[model] || { input: 0, output: 0 };
  out.cost = (out.usage.input * price.input + out.usage.output * price.output) / 1e6;
  if (body.status === 'incomplete') out.why = '답이 길어 잘렸다';
  else if (body.status !== 'completed') out.why = `예비 AI가 답을 끝내지 못했다 (${body.status || '상태 없음'})`;
  else {
    const textOut = (body.steps || []).filter(s => s.type === 'model_output').flatMap(s => s.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
    try { out.value = JSON.parse(textOut); out.ok = true; } catch { out.why = '답이 정한 꼴이 아니다'; }
  }
  return out;
}

// OpenAI Responses API를 한 번 부른다. 꼴은 2026-12-03에 연 공식 문서(images-vision, structured-outputs, reasoning, your-data)를 따랐다.
//   store: false 로 보내 OpenAI가 이 요청과 답을 대화 기록으로 보관하지 않게 한다(남용 감시 기록은 30일까지 남는다고 문서에 적혀 있다).
//   답의 꼴은 strict로 보낸다(모든 칸이 required이고 additionalProperties가 false여야 한다. 담당의 답의 꼴이 그렇다).
async function askOpenAI(env, call) {
  const { model, system, text, schema, effort = 'low' } = call;
  const content = [];
  for (const p of photosOf(call)) { if (p.label) content.push({ type: 'input_text', text: p.label }); content.push({ type: 'input_image', image_url: `data:image/jpeg;base64,${p.base64}` }); }
  content.push({ type: 'input_text', text });
  const started = Date.now();
  const res = await fetch(env.OPENAI_URL || 'https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model, instructions: system, input: [{ role: 'user', content }], reasoning: { effort }, text: { format: { type: 'json_schema', name: 'answer', schema, strict: true } }, max_output_tokens: 16000, store: false }),
    signal: AbortSignal.timeout(Number(env.AI_TIMEOUT_MS || 60000)),
  });
  const out = { ok: false, value: null, why: '', model, ms: 0, usage: { input: 0, output: 0 }, cost: 0 };
  if (!res.ok) { out.ms = Date.now() - started; let code = ''; try { code = (await res.json()).error?.code || ''; } catch {} out.why = `OpenAI가 ${res.status}${code ? ' ' + code : ''}로 거절했다`; out.status = res.status; return out; }
  const body = await res.json();
  out.ms = Date.now() - started;
  out.usage = { input: body.usage?.input_tokens || 0, output: body.usage?.output_tokens || 0 };
  const price = PRICE[model] || { input: 0, output: 0 };
  out.cost = (out.usage.input * price.input + out.usage.output * price.output) / 1e6;
  const parts = (body.output || []).filter(o => o.type === 'message').flatMap(o => o.content || []);
  if (parts.some(p => p.type === 'refusal')) out.why = 'AI가 거절했다';
  else if (body.status === 'incomplete') out.why = '답이 길어 잘렸다';
  else { try { out.value = JSON.parse(parts.filter(p => p.type === 'output_text').map(p => p.text).join('')); out.ok = true; } catch { out.why = '답이 정한 꼴이 아니다'; } }
  return out;
}

// 학교의 OpenAI 호환 API(chat completions)를 부른다. 꼴과 버릇은 2026-12-03에 세 모델에 직접 불러 확인했다(scripts/try-school.mjs).
//   사진은 image_url의 data URL, 답의 꼴은 response_format의 json_schema(strict). 세 모델 모두 받는다.
//   요청 본문이 1MB쯤을 넘으면 413으로 거절한다(사진 파일로 700KB쯤. 그래서 주민 화면이 그 아래로 줄여 보낸다).
//   답의 꼴 검사가 uniqueItems를 모른다(400). 빈칸을 끝없이 쓰다 잘리는 일이 있다(끝난 까닭이 length). 가끔 500을 낸다.
//   그래서 잘리거나 500대면 2초 쉬고 두 번까지 다시 부른다. 배열에는 길이 한도를 붙여 보낸다.
//   생각하기: Qwen3.8-Flash는 끄고 부르고(빠르고 답이 짧다), 모델 이름 끝에 "#think"를 붙이면 켠다. Qwen3.5-9B는 끄면 빈칸만 쓰다 잘려서 늘 켠다.
const capArrays = schema => {
  if (Array.isArray(schema)) return schema.map(capArrays);
  if (!schema || typeof schema !== 'object') return schema;
  const out = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, capArrays(v)]));
  if (out.type === 'array' && out.maxItems === undefined) out.maxItems = 6;
  return out;
};
async function askSchool(env, call) {
  const { model, system, text, schema } = call;
  const name = model.replace(/#think$/, '');
  const isQwen = name.startsWith('Qwen/'), think = model.endsWith('#think') || /Qwen3\.5-9B/.test(name);
  const content = [];
  for (const p of photosOf(call)) { if (p.label) content.push({ type: 'text', text: p.label }); content.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${p.base64}` } }); }
  content.push({ type: 'text', text });
  const started = Date.now();
  const out = { ok: false, value: null, why: '', model, ms: 0, usage: { input: 0, output: 0 }, cost: 0, tries: 0 };
  // 2026-12-03 늦은 밤 사용자 지시로 멈춤(한도가 거의 참). env.SCHOOL_LLM_ALLOW === 'yes'일 때만 보낸다. 다시 쓰려면 사용자에게 먼저 묻는다
  if (env.SCHOOL_LLM_ALLOW !== 'yes') { out.why = '학교 API는 사용자 지시로 멈췄습니다'; return out; }
  const body = JSON.stringify({ model: name, messages: [{ role: 'system', content: system }, { role: 'user', content }], response_format: { type: 'json_schema', json_schema: { name: 'answer', schema: capArrays(schema), strict: true } },
    max_tokens: think ? 3000 : 1500, ...(isQwen && !think ? { chat_template_kwargs: { enable_thinking: false } } : {}) });
  for (let attempt = 1; attempt <= 3; attempt++) {
    out.tries = attempt;
    const res = await fetch((env.SCHOOL_LLM_URL || 'https://code.cu.ac.kr/llm/v1') + '/chat/completions', {
      method: 'POST', headers: { authorization: `Bearer ${env.SCHOOL_LLM_KEY}`, 'content-type': 'application/json' }, body,
      signal: AbortSignal.timeout(Number(env.AI_TIMEOUT_MS || 60000)),
    });
    out.ms = Date.now() - started;
    if (!res.ok) {
      out.why = `학교 API가 ${res.status}로 거절했다`; out.status = res.status;
      if (res.status >= 500 && attempt < 3) { await new Promise(r => setTimeout(r, 2000)); continue; }
      return out;
    }
    const data = await res.json();
    out.ms = Date.now() - started; out.status = undefined;
    out.usage = { input: out.usage.input + (data.usage?.prompt_tokens || 0), output: out.usage.output + (data.usage?.completion_tokens || 0) };
    const choice = data.choices?.[0];
    if (choice?.finish_reason === 'length') { out.why = '답이 길어 잘렸다'; if (attempt < 3) continue; return out; }
    try { out.value = JSON.parse(choice.message.content); out.ok = true; out.why = ''; } catch { out.why = '답이 정한 꼴이 아니다'; }
    return out;
  }
  return out;
}
