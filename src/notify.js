// 운영자에게 보내는 알림 메일. 메일을 보내는 코드는 이 파일에만 둔다(도메인을 사면 Cloudflare 메일 보내기로 이 파일만 바꾼다).
// 2026-12-03 사용자 결정: 메일에는 신고 내용을 담지 않고 종류·건수·기한과 운영자 화면 링크만(①).
//   그래서 메일 회사(Resend)가 주민의 글을 받지 않는다.
// 받는 주소는 코드에 적지 않고 env.NOTIFY_TO로 받는다(이 PC는 ~/.config/eodisseu/notify-to.txt, 사용자가 직접 적는다).
//   Resend에 가입한 계정의 주소여야 한다. 도메인 없이 onboarding@resend.dev 로 보내면 가입한 주소로만 가고,
//   다른 주소는 403으로 거절된다(Resend 문서 "403 error resend.dev domain"). 처리방침·약관의 주민용 연락처와는 따로다.
// 보내는 길: env.RESEND_API_KEY와 env.NOTIFY_TO가 있으면 Resend. 없거나, 실패하거나, 하루 상한을 넘으면
//            env.NOTIFY_LOG_FILE이 있을 때 그 파일에 한 줄로 쓴다(이 PC). 그것도 없으면 서버 기록에만 남긴다.
// 메일이 실패해도 제보 처리는 멈추지 않는다.
const DAILY_LIMIT_DEFAULT = 50;   // Resend 무료는 하루 100통(UTC 자정에 초기화). 절반에서 멈춘다
const CLIENT_NAME = 'eodisseu-notify/1.0';   // Resend는 보내는 프로그램의 이름표(User-Agent)가 없는 요청을 403으로 거절한다(API 문서 첫 장)
// 오늘 보낸 수. 서버가 켜져 있는 동안만 기억한다. 서버를 껐다 켜면 0부터 다시 세고, 그때의 마지막 막이는 Resend의 하루 100통이다.
const sentToday = { day: '', count: 0 };

export async function notify(env, { kind, title, lines = [], link = '/admin.html', ref = '' }) {
  const to = env.NOTIFY_TO || '';
  const base = env.PUBLIC_URL || 'http://localhost:8792';
  const text = [title, '', ...lines, '', `운영자 화면에서 보기: ${base}${link}`, '', '어디쓰 운영자 알림 (이 메일에는 신고 내용을 담지 않습니다)'].join('\n');
  const sent = { at: new Date().toISOString(), kind, subject: `[어디쓰] ${title}`, text };
  const toFile = async (why) => {
    if (env.NOTIFY_LOG_FILE && env.appendFile) { await env.appendFile(env.NOTIFY_LOG_FILE, JSON.stringify(why ? { ...sent, not_mailed: why } : sent) + '\n'); return { via: 'file', ok: true, why }; }
    console.log('알림(보낼 길 없음)', kind, title, why || '');
    return { via: 'none', ok: true, why };
  };
  try {
    if (!env.RESEND_API_KEY) return await toFile('');
    if (!to) return await toFile('받는 주소 없음');
    const day = sent.at.slice(0, 10);
    if (sentToday.day !== day) { sentToday.day = day; sentToday.count = 0; }
    if (sentToday.count >= Number(env.NOTIFY_DAILY_LIMIT || DAILY_LIMIT_DEFAULT)) return await toFile('하루 상한');
    sentToday.count += 1;
    const headers = { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json', 'user-agent': CLIENT_NAME };
    // 같은 일(같은 종류, 같은 제보·문의 번호)의 알림이 다시 나가면 Resend가 24시간 동안 또 보내지 않는다
    if (ref) headers['idempotency-key'] = `${kind}/${ref}`;
    const r = await fetch(env.RESEND_URL || 'https://api.resend.com/emails', {
      method: 'POST', headers,
      body: JSON.stringify({ from: '어디쓰 알림 <onboarding@resend.dev>', to: [to], subject: sent.subject, text }),
    });
    if (r.ok) return { via: 'resend', ok: true };
    console.error('알림 메일 실패', r.status);
    await toFile(`메일 실패 ${r.status}`);
    return { via: 'resend', ok: false, status: r.status };
  } catch (e) {
    console.error('알림 메일 실패', e && e.message);
    try { await toFile('메일 실패'); } catch { /* 파일도 못 쓰면 서버 기록만 남는다 */ }
    return { via: 'error', ok: false };
  }
}
