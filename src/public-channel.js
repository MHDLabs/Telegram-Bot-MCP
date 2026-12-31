const MAX_PREVIEW_BYTES = 1024 * 1024;

function decodeEntities(value) {
  return String(value ?? "")
    .replace(/&nbsp;/giu, " ").replace(/&amp;/giu, "&")
    .replace(/&lt;/giu, "<").replace(/&gt;/giu, ">")
    .replace(/&quot;/giu, '"').replace(/&#39;|&apos;/giu, "'")
    .replace(/&#(\d+);/gu, (_match, raw) => {
      const code = Number(raw);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/giu, (_match, raw) => {
      const code = Number.parseInt(raw, 16);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

function extractText(html) {
  return decodeEntities(String(html ?? "")
    .replace(/<br\s*\/?>/giu, "\n")
    .replace(/<\/(?:p|div|li)>/giu, "\n")
    .replace(/<[^>]*>/gu, ""))
    .replace(/[\t\r]+/gu, " ")
    .replace(/ *\n */gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function firstMatch(text, regex) {
  return regex.exec(text)?.[1] ?? null;
}

async function readLimitedResponseText(response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_PREVIEW_BYTES) {
        throw new Error("Telegram public preview exceeds the 1 MiB response limit.");
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }
}

export function parsePublicChannelPreview(html, username, limit = 20) {
  const anchors = [...html.matchAll(/data-post=["']([A-Za-z0-9_]+)\/(\d+)["']/giu)];
  const posts = [];
  for (let index = 0; index < anchors.length && posts.length < limit; index += 1) {
    const match = anchors[index];
    if (match[1].toLowerCase() !== username.toLowerCase()) continue;
    const start = match.index ?? 0;
    const end = anchors[index + 1]?.index ?? html.length;
    const fragment = html.slice(start, end);
    const textHtml = firstMatch(fragment, /<div[^>]*class=["'][^"']*tgme_widget_message_text[^"']*["'][^>]*>([\s\S]*?)<\/div>/iu);
    const date = firstMatch(fragment, /<time[^>]*datetime=["']([^"']+)["']/iu);
    const views = firstMatch(fragment, /class=["'][^"']*tgme_widget_message_views[^"']*["'][^>]*>\s*([^<]+)/iu);
    const messageId = Number(match[2]);
    posts.push({
      message_id: messageId,
      date,
      text: textHtml ? extractText(textHtml) : null,
      views: views ? extractText(views) : null,
      has_media: /tgme_widget_message_(?:photo|video|document|voice|animation)/iu.test(fragment),
      url: "https://t.me/" + username + "/" + messageId,
    });
  }
  return posts;
}

export async function fetchPublicChannelPosts(username, options = {}, fetchFn = (...args) => fetch(...args)) {
  if (!/^[A-Za-z0-9_]{5,32}$/u.test(username)) throw new Error("A public channel username is required.");
  const limit = Math.max(1, Math.min(20, Number(options.limit) || 20));
  const url = new URL("/s/" + encodeURIComponent(username), "https://t.me");
  if (options.beforeMessageId !== undefined) {
    if (!Number.isSafeInteger(options.beforeMessageId) || options.beforeMessageId < 1) {
      throw new Error("before_message_id must be a positive integer.");
    }
    url.searchParams.set("before", String(options.beforeMessageId));
  }
  let response;
  try {
    response = await fetchFn(url.toString(), {
      method: "GET",
      headers: { accept: "text/html" },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new Error("Telegram public preview request failed or was blocked.");
  }
  if (!response.ok) throw new Error("Telegram public preview returned HTTP " + response.status + ".");
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_PREVIEW_BYTES) throw new Error("Telegram public preview exceeds the 1 MiB response limit.");
  const html = await readLimitedResponseText(response);
  if (!html.includes("tgme_widget_message")) {
    throw new Error("No public channel preview was found. The channel may be private or its web preview unavailable.");
  }
  const posts = parsePublicChannelPreview(html, username, limit);
  return {
    channel_username: username,
    posts,
    next_before_message_id: posts.length ? Math.min(...posts.map((post) => post.message_id)) : null,
  };
}
