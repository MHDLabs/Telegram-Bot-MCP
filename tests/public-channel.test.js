import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchPublicChannelPosts,
  parsePublicChannelPreview,
} from "../src/public-channel.js";

const previewHtml = `
  <div class="tgme_widget_message" data-post="sample_channel/42">
    <div class="tgme_widget_message_text js-message_text">Hello &amp; welcome<br/>second line</div>
    <time datetime="2026-12-29T12:00:00+00:00"></time>
    <span class="tgme_widget_message_views">1.2K</span>
    <div class="tgme_widget_message_photo"></div>
  </div>
  <div class="tgme_widget_message" data-post="other_channel/7">
    <div class="tgme_widget_message_text">Not this channel</div>
  </div>
  <div class="tgme_widget_message" data-post="sample_channel/41">
    <div class="tgme_widget_message_text">Older &lt;post&gt;</div>
    <time datetime="2026-12-28T12:00:00+00:00"></time>
    <span class="tgme_widget_message_views">25</span>
  </div>`;

test("public preview parser extracts channel posts, text, dates, views and media metadata", () => {
  const posts = parsePublicChannelPreview(previewHtml, "SAMPLE_CHANNEL", 10);
  assert.deepEqual(posts.map((post) => post.message_id), [42, 41]);
  assert.equal(posts[0].text, "Hello & welcome\nsecond line");
  assert.equal(posts[0].date, "2026-12-29T12:00:00+00:00");
  assert.equal(posts[0].views, "1.2K");
  assert.equal(posts[0].has_media, true);
  assert.equal(posts[0].url, "https://t.me/SAMPLE_CHANNEL/42");
  assert.equal(posts[1].text, "Older <post>");
  assert.equal(posts[1].has_media, false);
  assert.equal(posts[1].views, "25");
});

test("public preview parser honors the requested post limit", () => {
  const posts = parsePublicChannelPreview(previewHtml, "sample_channel", 1);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].message_id, 42);
});

test("public preview fetch pins requests to t.me, rejects redirects and applies pagination", async () => {
  let request;
  const result = await fetchPublicChannelPosts(
    "sample_channel",
    { limit: 1, beforeMessageId: 43 },
    async (url, options) => {
      request = { url: String(url), options };
      return new Response(previewHtml, {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    },
  );

  assert.equal(request.url, "https://t.me/s/sample_channel?before=43");
  assert.equal(request.options.method, "GET");
  assert.equal(request.options.redirect, "error");
  assert.equal(request.options.headers.accept, "text/html");
  assert.ok(request.options.signal instanceof AbortSignal);
  assert.equal(result.channel_username, "sample_channel");
  assert.deepEqual(result.posts.map((post) => post.message_id), [42]);
  assert.equal(result.next_before_message_id, 42);
});

test("public preview fetch rejects invalid usernames and pagination IDs before network access", async () => {
  let calls = 0;
  const fetchStub = async () => {
    calls += 1;
    return new Response(previewHtml);
  };
  await assert.rejects(
    fetchPublicChannelPosts("bad/name", {}, fetchStub),
    /public channel username/u,
  );
  await assert.rejects(
    fetchPublicChannelPosts("sample_channel", { beforeMessageId: 0 }, fetchStub),
    /positive integer/u,
  );
  await assert.rejects(
    fetchPublicChannelPosts("sample_channel", { beforeMessageId: 1.5 }, fetchStub),
    /positive integer/u,
  );
  assert.equal(calls, 0);
});

test("public preview applies the 1 MiB limit while streaming and cancels oversized bodies", async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(512 * 1024));
      controller.enqueue(new Uint8Array(512 * 1024));
      controller.enqueue(new Uint8Array(1));
    },
    cancel() {
      cancelled = true;
    },
  });
  const response = new Response(body);
  assert.equal(response.headers.get("content-length"), null);

  await assert.rejects(
    fetchPublicChannelPosts("sample_channel", {}, async () => response),
    /exceeds the 1 MiB response limit/u,
  );
  assert.equal(cancelled, true);
});

test("public preview fetch reports network, HTTP, unavailable-preview and size failures", async () => {
  await assert.rejects(
    fetchPublicChannelPosts("sample_channel", {}, async () => {
      throw new Error("private network detail");
    }),
    /request failed or was blocked/u,
  );

  await assert.rejects(
    fetchPublicChannelPosts("sample_channel", {}, async () => new Response("unavailable", { status: 503 })),
    /HTTP 503/u,
  );

  await assert.rejects(
    fetchPublicChannelPosts("sample_channel", {}, async () => new Response("<html>no preview</html>")),
    /No public channel preview/u,
  );

  const tooLarge = new Response("", {
    headers: { "content-length": String(1024 * 1024 + 1) },
  });
  await assert.rejects(
    fetchPublicChannelPosts("sample_channel", {}, async () => tooLarge),
    /exceeds the 1 MiB response limit/u,
  );

  const oversizedBody = "x".repeat(1024 * 1024 + 1);
  await assert.rejects(
    fetchPublicChannelPosts("sample_channel", {}, async () => new Response(oversizedBody)),
    /exceeds the 1 MiB response limit/u,
  );
});
