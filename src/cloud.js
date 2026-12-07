// Cloudflare에 올릴 때의 들머리(wrangler.jsonc의 main). 이 PC의 dev.mjs는 이 파일이 아니라 worker.js를 바로 부른다.
// "cloudflare:workers"는 Cloudflare 안에서만 불러올 수 있어서, 그것을 쓰는 코드는 이 파일에만 둔다. 하는 일은 jobs.js에 있다.
//   fetch      화면과 /api 요청 (worker.js 그대로)
//   scheduled  하루 한 번 (wrangler.jsonc의 triggers.crons, 시각은 UTC다)
//   ReviewWorkflow  새 제보 하나의 AI 검사 (wrangler.jsonc의 workflows, 서버는 env.REVIEW_WORKFLOW.create로 부른다)
import { WorkflowEntrypoint } from 'cloudflare:workers';
import worker from './worker.js';
import { runReview, runDaily } from './jobs.js';

export class ReviewWorkflow extends WorkflowEntrypoint {
  async run(event, step) {
    return runReview(this.env, event.payload.reportId, step);
  }
}

export default {
  fetch: worker.fetch,
  async scheduled(controller, env, ctx) {
    // 끝날 때까지 기다리게 한다. 실패해도 다음 날 다시 돈다. 내용은 서버 기록에 건수만 남긴다
    ctx.waitUntil(runDaily(env, new Date(controller.scheduledTime)).then(
      r => console.log('하루 일', JSON.stringify({ purged: r.purged, swept: r.swept.length, mailed: r.mailed && r.mailed.via })),
      e => console.error('하루 일 실패', e && e.message)));
  },
};
