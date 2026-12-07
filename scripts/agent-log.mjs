// 내 PC에서 AI를 부를 때마다 한 줄씩 적는 기록 파일. herdr의 칸에서 도는 scripts/watch-agent.mjs가 이 파일을 읽어 보여 준다.
// 파일은 logs/agents.jsonl 이다 (한 줄에 한 번의 부름). 사진의 내용과 열쇠는 적지 않는다.
// 인터넷에 올린 서버(Cloudflare Worker)는 파일을 쓸 수 없다. 거기서는 Supabase의 작업 기록 표가 이 일을 한다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOG_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'logs', 'agents.jsonl');

// job은 이 부름이 어느 일에 딸린 것인지 알아보는 이름이다 (예: 제보 번호의 앞 여덟 글자, "실험").
export function fileLogger(job) {
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  return record => fs.promises.appendFile(LOG_FILE, JSON.stringify({ job, ...record }) + '\n');
}
