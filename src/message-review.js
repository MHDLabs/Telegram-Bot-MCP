import { randomToken, sha256Hex } from "./crypto.js";
import { escapeHtml } from "./http.js";
import { telegramRequest, telegramUpload } from "./telegram.js";
import {
  claimMessageReviewRequest,
  createMessageReviewRequest,
  finishMessageReviewRequest,
  getGrant,
  getMessageReviewRequest,
  getTelegramMessage,
  recordTelegramMessageVersion,
  upsertTelegramMessage,
} from "./store.js";
import { nowSeconds } from "./db.js";

const REVIEW_TTL_SECONDS = 20 * 60;

export async function createMessageReview(env, auth, origin, action, requiredScope, telegram, preview, edit = null) {
  if (!env?.DB || !auth?.grantId || !Array.isArray(auth.scopes) || !auth.scopes.includes(requiredScope)) {
    throw new Error("A valid OAuth grant with the required scope is needed to create a review.");
  }
  const token = randomToken(32);
  const createdAt = nowSeconds();
  await createMessageReviewRequest(env.DB, {
    tokenHash: await sha256Hex(token),
    grantId: auth.grantId,
    requiredScope,
    action,
    payload: { telegram, preview, edit },
    createdAt,
    expiresAt: createdAt + REVIEW_TTL_SECONDS,
  });
  return {
    review_url: new URL("/review/" + token, origin).toString(),
    expires_at: createdAt + REVIEW_TTL_SECONDS,
    action,
    status: "pending_approval",
  };
}

function allowedRichHtml(input) {
  let html = escapeHtml(input);
  html = html.replace(/&lt;(\/?)(b|strong|i|em|u|s|del|code|pre|blockquote|tg-spoiler|p|h[1-6]|ul|ol|li|hr|br)&gt;/giu, (_m, close, tag) => "<" + close + tag.toLowerCase() + ">");
  html = html.replace(/&lt;a href=&quot;(https:\/\/[^&quot;]+|tg:\/\/[A-Za-z0-9_/?=&.-]+|mailto:[^&quot;]+)&quot;&gt;/giu,
    (_m, href) => '<a href="' + href + '" target="_blank" rel="noopener noreferrer">');
  html = html.replace(/&lt;\/a&gt;/giu, "</a>");
  return html.replace(/\n/gu, "<br>");
}

function previewContent(payload) {
  const preview = payload.preview ?? {};
  if (preview.kind === "rich") return allowedRichHtml(preview.html ?? "");
  return escapeHtml(preview.text ?? "").replace(/\n/gu, "<br>");
}

function mediaSummary(preview) {
  const media = Array.isArray(preview.media) ? preview.media : [];
  if (!media.length) return "";
  return '<div class="media-list">' + media.map((item) =>
    '<div class="media">🎞️ <b>' + escapeHtml(item.type ?? "media") +
    '</b><span>' + escapeHtml(item.label ?? item.file_id ?? "") + '</span></div>'
  ).join("") + "</div>";
}

export function messageReviewPage(row, token) {
  let payload = {};
  try { payload = JSON.parse(row.payload_json); } catch {}
  const title = row.action.startsWith("edit") ? "بازبینی ویرایش پیام" : "پیش‌نمایش پیام";
  const target = payload.telegram?.payload?.chat_id ?? payload.edit?.chat_id ?? "نامشخص";
  const before = payload.edit?.original_text ?? payload.edit?.original_caption;
  const after = payload.preview?.text ?? payload.preview?.html ?? "";
  const oldCard = before === undefined ? "" :
    '<section class="version"><h2>نسخهٔ فعلی</h2><div class="bubble">' +
    escapeHtml(before).replace(/\n/gu, "<br>") + '</div></section>';
  const content = previewContent(payload);
  const newCard = '<section class="version"><h2>' +
    (before === undefined ? "پیش‌نمایش در چت" : "نسخهٔ پیشنهادی") +
    '</h2><div class="bubble ' + (payload.preview?.kind === "rich" ? "rich" : "") + '">' +
    content + mediaSummary(payload.preview ?? {}) + '</div></section>';
  const safeToken = JSON.stringify(token);
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><title>${title}</title>
<style>
:root{color-scheme:dark;font-family:system-ui,-apple-system,sans-serif;background:#0e1621;color:#e8edf2}
*{box-sizing:border-box}body{margin:0;padding:24px;min-height:100vh}
main{width:min(100%,760px);margin:0 auto}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px}
h1{font-size:21px;margin:0}h2{font-size:14px;color:#9fb0c2;margin:0 0 10px}
.meta{color:#8f9daa;font-size:13px;line-height:1.9}
.chat{border:1px solid #293849;border-radius:20px;padding:18px;background:linear-gradient(150deg,#142334,#101a27)}
.version{margin:0 0 18px}.bubble{max-width:640px;margin-inline-start:auto;padding:14px 16px;border-radius:16px 16px 4px 16px;background:#1f3a50;line-height:1.75;overflow-wrap:anywhere;white-space:normal}
.bubble.rich{background:#1b3444}.bubble a{color:#6fc4ff}.bubble pre{white-space:pre-wrap;background:#101a25;padding:10px;border-radius:8px}
.media-list{display:grid;gap:8px;margin-top:12px}.media{display:flex;gap:10px;align-items:center;padding:10px;border-radius:10px;background:#0f2635}.media span{font-size:12px;color:#b9c9d6;overflow-wrap:anywhere}
.info{padding:12px 14px;border:1px solid #2b3b4a;border-radius:12px;color:#9eafbf;font-size:13px;margin:14px 0}
textarea{width:100%;min-height:92px;resize:vertical;border-radius:12px;border:1px solid #34495c;background:#101a25;color:#eff5fa;padding:12px;font:inherit}
.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
button{border:0;border-radius:10px;padding:12px 18px;font:600 14px system-ui;cursor:pointer}
#approve{background:#2ea86b;color:#041c11}#reject{background:#3a4652;color:white}#changes{background:#d59b38;color:#221500}
button:disabled{opacity:.55;cursor:wait}#status{margin-top:16px;padding:12px;border-radius:10px;display:none;background:#1e3040;color:#eaf1f7}
@media(max-width:520px){body{padding:14px}header{align-items:flex-start;flex-direction:column}.actions button{flex:1}}
</style></head>
<body><main>
<header><h1>${title}</h1><div class="meta">Telegram Bot MCP · بازبینی پیش از اجرا</div></header>
<div class="meta">مقصد: <bdi>${escapeHtml(String(target))}</bdi> · شناسهٔ درخواست: <code>${escapeHtml(token.slice(0,8))}…</code></div>
<div class="chat">${oldCard}${newCard}</div>
<div class="info">این پیش‌نمایش شبیه‌سازی مرورگری از محتوای پیام است؛ نتیجهٔ نهایی ممکن است به‌دلیل فونت، نسخهٔ کلاینت Telegram، مجوز چت یا محدودیت‌های API کمی متفاوت باشد. هیچ تغییری تا زمان تأیید انجام نمی‌شود.</div>
<label for="feedback" class="meta">توضیح برای رد یا درخواست تغییر (اختیاری)</label>
<textarea id="feedback" maxlength="1000" placeholder="تغییر موردنظرت را بنویس…"></textarea>
<div class="actions">
<button id="approve">✓ تأیید و اجرا</button><button id="changes">درخواست تغییر</button><button id="reject">رد کردن</button>
</div><div id="status" role="status" aria-live="polite"></div>
</main>
<script>
const token=${safeToken};
const statusNode=document.getElementById("status");
const buttons=[...document.querySelectorAll("button")];
async function decide(decision){
  buttons.forEach(button=>button.disabled=true);
  statusNode.style.display="block";statusNode.textContent="در حال ثبت تصمیم…";
  try{
    const response=await fetch("/review/"+encodeURIComponent(token)+"/decision",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({decision,feedback:document.getElementById("feedback").value})
    });
    const data=await response.json();
    if(!response.ok)throw new Error(data.error_description||"درخواست انجام نشد.");
    statusNode.textContent=data.message||"تصمیم ثبت شد.";
    buttons.forEach(button=>button.hidden=true);
    document.getElementById("feedback").disabled=true;
  }catch(error){
    statusNode.textContent=error.message||"ارتباط برقرار نشد.";
    buttons.forEach(button=>button.disabled=false);
  }
}
document.getElementById("approve").addEventListener("click",()=>decide("approve"));
document.getElementById("reject").addEventListener("click",()=>decide("reject"));
document.getElementById("changes").addEventListener("click",()=>decide("changes"));
</script></body></html>`;
}

function archiveMessage(message) {
  const mediaKeys = ["photo","video","animation","document","audio","voice","video_note","sticker"];
  let mediaType = null, media = null;
  if (Array.isArray(message.photo) && message.photo.length) {
    mediaType = "photo";
    media = [...message.photo].sort((a,b)=>(b.file_size??0)-(a.file_size??0))[0];
  } else {
    for (const key of mediaKeys) {
      if (message[key] && typeof message[key] === "object") { mediaType=key;media=message[key];break; }
    }
  }
  const content = {
    message_id: message.message_id,
    chat: message.chat,
    date: message.date ?? null,
    edit_date: message.edit_date ?? null,
    text: message.text ?? null,
    caption: message.caption ?? null,
    entities: message.entities ?? null,
    caption_entities: message.caption_entities ?? null,
    media_group_id: message.media_group_id ?? null,
    media_type: mediaType,
    media: media ? {
      file_id:media.file_id??null,file_unique_id:media.file_unique_id??null,
      file_size:media.file_size??null,width:media.width??null,height:media.height??null,
    } : null,
    from: message.from ? { id:message.from.id??null,username:message.from.username??null } : null,
  };
  return {
    chat_id:String(message.chat.id),message_id:message.message_id,
    chat_type:message.chat.type??null,message_date:message.date??null,
    edit_date:message.edit_date??null,from_user_id:message.from?.id!==undefined?String(message.from.id):null,
    text:message.text??null,caption:message.caption??null,content,
    file_id:media?.file_id??null,file_unique_id:media?.file_unique_id??null,
    media_type:mediaType,
  };
}

export async function handleMessageReview(request, env, token, decision = false) {
  const db = env?.DB;
  if (!db) return new Response("Database unavailable.", { status:503 });
  if (!/^[A-Za-z0-9_-]{40,60}$/u.test(token)) return new Response("Not found.", {status:404});
  const tokenHash = await sha256Hex(token);
  const row = await getMessageReviewRequest(db,tokenHash);
  if (!row) return new Response("Not found.",{status:404,headers:{"cache-control":"no-store"}});
  const now = nowSeconds();
  if (row.expires_at <= now && row.status === "pending") {
    await finishMessageReviewRequest(db,tokenHash,"expired",now);
  }
  if (!decision) {
    if (request.method !== "GET") return new Response("Method Not Allowed",{status:405,headers:{allow:"GET"}});
    if (row.status !== "pending" || row.expires_at <= now) {
      return new Response("<!doctype html><meta charset=utf-8><title>درخواست منقضی</title><p>این درخواست دیگر فعال نیست.</p>",{
        status:410,headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","content-security-policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'","x-content-type-options":"nosniff","referrer-policy":"no-referrer","x-frame-options":"DENY"}
      });
    }
    return new Response(messageReviewPage(row,token),{
      status:200,headers:{
        "content-type":"text/html; charset=utf-8","cache-control":"no-store",
        "content-security-policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        "x-content-type-options":"nosniff","referrer-policy":"no-referrer","x-frame-options":"DENY",
      }
    });
  }
  if (request.method !== "POST") return new Response("Method Not Allowed",{status:405,headers:{allow:"POST"}});
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return new Response(JSON.stringify({error:"forbidden",error_description:"Cross-origin review decisions are not allowed."}),{status:403,headers:{"content-type":"application/json"}});
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return new Response(JSON.stringify({error:"invalid_request",error_description:"JSON is required."}),{status:415,headers:{"content-type":"application/json"}});
  }
  let body;
  try { body = await request.json(); } catch { body=null; }
  if (!body || !["approve","reject","changes"].includes(body.decision) ||
      (body.feedback !== undefined && (typeof body.feedback !== "string" || body.feedback.length > 1000))) {
    return new Response(JSON.stringify({error:"invalid_request",error_description:"Invalid review decision."}),{status:400,headers:{"content-type":"application/json"}});
  }
  if (row.status !== "pending" || row.expires_at <= now) {
    return new Response(JSON.stringify({error:"conflict",error_description:"This review request has already expired or been used."}),{status:409,headers:{"content-type":"application/json"}});
  }
  const claimed = await claimMessageReviewRequest(db,tokenHash,now);
  if (!claimed) return new Response(JSON.stringify({error:"conflict",error_description:"This review request has already been used."}),{status:409,headers:{"content-type":"application/json"}});
  const feedback = String(body.feedback ?? "").trim();
  if (body.decision !== "approve") {
    const status = body.decision === "reject" ? "rejected" : "changes_requested";
    await finishMessageReviewRequest(db,tokenHash,status,now,{feedback});
    const message = status === "rejected" ? "درخواست رد شد؛ هیچ پیامی ارسال یا ویرایش نشد." : "درخواست تغییر ثبت شد؛ نسخهٔ جدید را از طریق ابزار MCP ارسال کن.";
    return new Response(JSON.stringify({status,message}),{headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
  }
  let payload;
  try { payload = JSON.parse(row.payload_json); } catch { payload=null; }
  const grant = await getGrant(db,row.grant_id);
  const scopes = String(grant?.scopes ?? "").split(/\s+/u);
  if (!payload || !grant || grant.revoked_at !== null && grant.revoked_at !== undefined || !scopes.includes(row.required_scope)) {
    await finishMessageReviewRequest(db,tokenHash,"failed",now,{feedback:"OAuth grant is no longer active."});
    return new Response(JSON.stringify({error:"unauthorized",error_description:"The OAuth grant has been revoked or no longer has the required scope."}),{status:403,headers:{"content-type":"application/json","cache-control":"no-store"}});
  }
  try {
    let oldRecord = null;
    if (payload.edit) {
      oldRecord = await getTelegramMessage(db,payload.edit.chat_id,payload.edit.message_id);
      if (!oldRecord || oldRecord.content_json !== payload.edit.original_content_json) {
        await finishMessageReviewRequest(db,tokenHash,"failed",now,{feedback:"The archived message changed after preview; create a new review."});
        return new Response(JSON.stringify({error:"conflict",error_description:"The original message changed after preview. Create a fresh edit preview."}),{status:409,headers:{"content-type":"application/json","cache-control":"no-store"}});
      }
      await recordTelegramMessageVersion(db,payload.edit.chat_id,payload.edit.message_id,now);
    }
    let result;
    if (payload.telegram.upload) {
      const upload = payload.telegram.upload;
      let binary;
      try { binary = atob(upload.content_base64); } catch { throw new Error("Stored upload payload is invalid."); }
      if (binary.length > 8 * 1024 * 1024) throw new Error("Stored upload exceeds the 8 MiB limit.");
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      result = await telegramUpload(env,payload.telegram.method,payload.telegram.payload,{
        bytes,filename:upload.filename,contentType:upload.content_type,
      },env.__telegramFetch??fetch);
    } else {
      result = await telegramRequest(env,payload.telegram.method,payload.telegram.payload,env.__telegramFetch??fetch);
    }
    if (result?.chat?.id !== undefined && Number.isInteger(result.message_id)) {
      await upsertTelegramMessage(db,archiveMessage(result),now,"mcp");
    } else if (oldRecord && payload.edit) {
      let content = {};
      try { content=JSON.parse(oldRecord.content_json); } catch {}
      const nextMessage = {
        chat:{id:Number(oldRecord.chat_id),type:oldRecord.chat_type},
        message_id:oldRecord.message_id,date:oldRecord.message_date,edit_date:now,
        text:payload.edit.field==="text"?payload.edit.new_value:oldRecord.text,
        caption:payload.edit.field==="caption"?payload.edit.new_value:oldRecord.caption,
        reply_markup:payload.edit.field==="markup"?payload.edit.new_value:content.reply_markup,
      };
      if (oldRecord.media_type && content.media) {
        nextMessage[oldRecord.media_type] = {
          file_id:content.media.file_id,file_unique_id:content.media.file_unique_id,
          file_size:content.media.file_size,width:content.media.width,height:content.media.height,
        };
      }
      await upsertTelegramMessage(db,archiveMessage(nextMessage),now,"mcp_edit");
    }
    const resultSummary = {message_id:result?.message_id??payload.edit?.message_id??null,chat_id:payload.telegram.payload.chat_id};
    await finishMessageReviewRequest(db,tokenHash,"approved",now,{result:resultSummary});
    return new Response(JSON.stringify({status:"approved",message:"✅ تأیید شد و عملیات با موفقیت به Telegram ارسال شد.",result:resultSummary}),{headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
  } catch (error) {
    await finishMessageReviewRequest(db,tokenHash,"failed",now,{feedback:"Telegram operation failed: "+String(error?.message??"unknown").slice(0,300)});
    return new Response(JSON.stringify({error:"telegram_error",error_description:"Telegram عملیات را نپذیرفت یا پاسخ آن نامشخص بود. برای جلوگیری از ارسال تکراری، این تأیید دوباره قابل استفاده نیست."}),{status:502,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
  }
}
