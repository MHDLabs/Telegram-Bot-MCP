// Minimal browser UI: authorization waits here while the owner decides
// inside the Telegram bot. There is no web-based owner panel or login.
import { escapeHtml } from "./http.js";

export function errorPage(title, message) {
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#090b0d;color:#eef3f1;font:16px system-ui,sans-serif}
main{width:min(92vw,440px);padding:28px;border:1px solid #252b2e;border-radius:18px;background:#111619;box-sizing:border-box}
h1{font-size:20px;margin-top:0}p{color:#aab8b2;line-height:1.9}
</style>
</head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body>
</html>`;
}

export function authorizationWaitingPage(requestId) {
  const id = JSON.stringify(requestId);
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>تأیید اتصال</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#090b0d;color:#eef3f1;font:16px system-ui,sans-serif}
main{width:min(100%,440px);padding:32px 26px;text-align:center;border:1px solid #252b2e;border-radius:20px;background:#111619;box-shadow:0 18px 70px #0006}
.spinner{width:38px;height:38px;margin:0 auto 22px;border:3px solid #34413b;border-top-color:#49f58a;border-radius:50%;animation:spin 1s linear infinite}
h1{font-size:21px;margin:0 0 12px}p{margin:0;color:#aab8b2;line-height:1.9}
#state{margin-top:22px;color:#49f58a;font-size:14px}
@keyframes spin{to{transform:rotate(360deg)}}
</style>
</head>
<body>
<main data-request-id="${escapeHtml(requestId)}">
<div class="spinner" id="spinner"></div>
<h1>در انتظار تأیید تلگرام</h1>
<p>درخواست اتصال برای مدیر ارسال شد. این صفحه را نبندید؛ پس از تصمیم‌گیری، اتصال خودکار ادامه پیدا می‌کند.</p>
<div id="state" aria-live="polite">منتظر پاسخ هستیم…</div>
</main>
<script>
const requestId=${id};
const state=document.getElementById("state");
const spinner=document.getElementById("spinner");
let finished=false;
async function check(){
  if(finished)return;
  try{
    const response=await fetch("/oauth/poll/"+encodeURIComponent(requestId),{cache:"no-store"});
    const result=await response.json();
    if(result.status==="pending")return;
    if(result.status==="approved"){
      finished=true;state.textContent="✅ دسترسی تأیید شد؛ در حال بازگشت…";
      spinner.style.display="none";
      setTimeout(()=>location.replace(result.redirect_url),850);return;
    }
    if(result.status==="denied"){
      finished=true;state.textContent="❌ درخواست رد شد؛ در حال بازگشت…";
      spinner.style.display="none";
      setTimeout(()=>location.replace(result.redirect_url),850);return;
    }
    if(result.status==="expired"||result.status==="delivery_failed"){
      finished=true;spinner.style.display="none";
      state.textContent="درخواست منقضی شد. دوباره از برنامهٔ موردنظر تلاش کنید.";return;
    }
  }catch{}
}
check();
setInterval(check,1200);
</script>
</body>
</html>`;
}
