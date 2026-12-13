import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { testEnv } from "./helpers.js";
import { csrfFailureReason, validateCsrf } from "../src/auth.js";

const ORIGIN = "https://example.workers.dev";

function form(body) {
  return new URLSearchParams(body).toString();
}

async function setup(env) {
  return worker.fetch(
    new Request(ORIGIN + "/setup", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({
        bootstrap_secret: "test-bootstrap-secret",
        password: "a-strong-password-123",
        password_confirm: "a-strong-password-123",
      }),
    }),
    env,
    {},
  );
}

async function login(env, password = "a-strong-password-123") {
  return worker.fetch(
    new Request(ORIGIN + "/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({ password, next: "/dashboard" }),
    }),
    env,
    {},
  );
}

test("setup succeeds once with the bootstrap secret and then closes", async () => {
  const env = await testEnv();
  const first = await setup(env);
  assert.equal(first.status, 302);
  const replay = await setup(env);
  assert.equal(replay.status, 409);
  const text = await replay.text();
  assert.match(text, /already complete/u);
});

test("setup rejects a wrong bootstrap secret and a short password", async () => {
  const env = await testEnv();
  const wrong = await worker.fetch(
    new Request(ORIGIN + "/setup", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({
        bootstrap_secret: "wrong",
        password: "a-strong-password-123",
        password_confirm: "a-strong-password-123",
      }),
    }),
    env,
    {},
  );
  assert.equal(wrong.status, 403);

  const weak = await worker.fetch(
    new Request(ORIGIN + "/setup", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({
        bootstrap_secret: "test-bootstrap-secret",
        password: "short",
        password_confirm: "short",
      }),
    }),
    env,
    {},
  );
  assert.equal(weak.status, 400);
});

test("setup is unavailable without a configured bootstrap secret", async () => {
  const env = await testEnv({ OWNER_BOOTSTRAP_SECRET: "" });
  const response = await setup(env);
  assert.equal(response.status, 503);
});

test("login sets a secure session cookie and the dashboard requires it", async () => {
  const env = await testEnv();
  await setup(env);
  const denied = await worker.fetch(new Request(ORIGIN + "/dashboard"), env, {});
  assert.equal(denied.status, 302);

  const loggedIn = await login(env);
  assert.equal(loggedIn.status, 302);
  const cookie = loggedIn.headers.get("set-cookie") ?? "";
  assert.match(cookie, /session=/u);
  assert.match(cookie, /HttpOnly/u);
  assert.match(cookie, /Secure/u);
  assert.match(cookie, /SameSite=Lax/u);

  const dashboard = await worker.fetch(
    new Request(ORIGIN + "/dashboard", { headers: { cookie: cookie.split(";")[0] } }),
    env,
    {},
  );
  assert.equal(dashboard.status, 200);
});

test("login with a wrong password fails generically", async () => {
  const env = await testEnv();
  await setup(env);
  const response = await login(env, "wrong-password-123");
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("set-cookie"), null);
});

test("CSRF accepts same-origin, same-site, and user-initiated metadata only with a valid session token", () => {
  const session = { csrf_token: "session-bound-csrf-token" };
  const formData = { csrf_token: session.csrf_token };

  for (const fetchSite of ["same-origin", "same-site", "none"]) {
    const request = new Request(ORIGIN + "/oauth/authorize", {
      method: "POST",
      headers: { "sec-fetch-site": fetchSite },
    });
    assert.equal(csrfFailureReason(request, session, formData), null, fetchSite);
    assert.equal(validateCsrf(request, session, formData), true, fetchSite);
  }

  const crossSite = new Request(ORIGIN + "/oauth/authorize", {
    method: "POST",
    headers: { "sec-fetch-site": "cross-site" },
  });
  assert.equal(csrfFailureReason(crossSite, session, formData), "cross_site_request");

  const badOrigin = new Request(ORIGIN + "/oauth/authorize", {
    method: "POST",
    headers: { origin: "https://evil.example" },
  });
  assert.equal(csrfFailureReason(badOrigin, session, formData), "origin_mismatch");

  const missingToken = new Request(ORIGIN + "/oauth/authorize", { method: "POST" });
  assert.equal(csrfFailureReason(missingToken, session, {}), "missing_token");
  assert.equal(csrfFailureReason(missingToken, session, { csrf_token: "wrong" }), "token_mismatch");
});

test("logout revokes the session and requires CSRF + Origin", async () => {
  const env = await testEnv();
  await setup(env);
  const loggedIn = await login(env);
  const cookie = (loggedIn.headers.get("set-cookie") ?? "").split(";")[0];

  // No CSRF token and no Origin: rejected.
  const noCsrf = await worker.fetch(
    new Request(ORIGIN + "/logout", {
      method: "POST",
      headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      body: form({}),
    }),
    env,
    {},
  );
  assert.equal(noCsrf.status, 403);

  // Valid CSRF but wrong Origin: rejected.
  const dashboard = await worker.fetch(
    new Request(ORIGIN + "/dashboard", { headers: { cookie } }),
    env,
    {},
  );
  const dashboardHtml = await dashboard.text();
  const csrf = dashboardHtml.match(/name="csrf_token" value="([^"]+)"/u)[1];
  const wrongOrigin = await worker.fetch(
    new Request(ORIGIN + "/logout", {
      method: "POST",
      headers: {
        cookie,
        origin: "https://evil.example",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: form({ csrf_token: csrf }),
    }),
    env,
    {},
  );
  assert.equal(wrongOrigin.status, 403);

  // A valid session-bound token is accepted when an embedded user agent
  // omits Origin, but explicit cross-site Fetch Metadata remains rejected.
  const noOrigin = await worker.fetch(
    new Request(ORIGIN + "/logout", {
      method: "POST",
      headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      body: form({ csrf_token: csrf }),
    }),
    env,
    {},
  );
  assert.equal(noOrigin.status, 302);

  const loggedInAgain = await login(env);
  const cookieAgain = (loggedInAgain.headers.get("set-cookie") ?? "").split(";")[0];
  const dashboardAgain = await worker.fetch(
    new Request(ORIGIN + "/dashboard", { headers: { cookie: cookieAgain } }),
    env,
    {},
  );
  const htmlAgain = await dashboardAgain.text();
  const csrfAgain = htmlAgain.match(/name="csrf_token" value="([^"]+)"/u)[1];
  const crossSite = await worker.fetch(
    new Request(ORIGIN + "/logout", {
      method: "POST",
      headers: {
        cookie: cookieAgain,
        "sec-fetch-site": "cross-site",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: form({ csrf_token: csrfAgain }),
    }),
    env,
    {},
  );
  assert.equal(crossSite.status, 403);

  // Valid CSRF + Origin: logged out, session no longer works.
  const ok = await worker.fetch(
    new Request(ORIGIN + "/logout", {
      method: "POST",
      headers: {
        cookie: cookieAgain,
        origin: ORIGIN,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: form({ csrf_token: csrfAgain }),
    }),
    env,
    {},
  );
  assert.equal(ok.status, 302);
  const after = await worker.fetch(
    new Request(ORIGIN + "/dashboard", { headers: { cookie: cookieAgain } }),
    env,
    {},
  );
  assert.equal(after.status, 302);
});

test("five failed logins throttle further attempts from the same client", async () => {
  const env = await testEnv();
  await setup(env);
  for (let i = 0; i < 5; i += 1) {
    const failed = await login(env, "wrong-password-123");
    assert.equal(failed.status, 401);
  }
  const throttled = await login(env, "a-strong-password-123");
  assert.equal(throttled.status, 429);
});

test("recovery with the recovery secret reopens setup and revokes sessions", async () => {
  const env = await testEnv();
  await setup(env);
  const loggedIn = await login(env);
  const cookie = (loggedIn.headers.get("set-cookie") ?? "").split(";")[0];

  const wrong = await worker.fetch(
    new Request(ORIGIN + "/recover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ recovery_secret: "nope" }),
    }),
    env,
    {},
  );
  assert.equal(wrong.status, 403);

  const recovered = await worker.fetch(
    new Request(ORIGIN + "/recover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ recovery_secret: "test-recovery-secret" }),
    }),
    env,
    {},
  );
  assert.equal(recovered.status, 200);
  const body = await recovered.json();
  assert.equal(body.setup_complete, false);

  // Old session no longer works and setup is open again.
  const after = await worker.fetch(
    new Request(ORIGIN + "/dashboard", { headers: { cookie } }),
    env,
    {},
  );
  assert.equal(after.status, 302);
  const setupPage = await worker.fetch(new Request(ORIGIN + "/setup"), env, {});
  assert.equal(setupPage.status, 200);
});
