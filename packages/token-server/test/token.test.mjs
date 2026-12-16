import assert from "node:assert/strict";
import { generateKeyPairSync, createSign, verify as nodeVerify } from "node:crypto";
import { beforeEach, test } from "node:test";
import { createAppJwt, handle, resetJwksCache, verifyOidcToken } from "../dist/token.js";

const NOW = Date.parse("2026-11-06T12:00:00Z");
const SECONDS = Math.floor(NOW / 1000);
const ISSUER = "https://token.actions.githubusercontent.com";

const oidc = generateKeyPairSync("rsa", { modulusLength: 2048 });
const attacker = generateKeyPairSync("rsa", { modulusLength: 2048 });
const app = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "test-kid";

const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

function makeToken(claims = {}, { header = {}, key = oidc.privateKey } = {}) {
  const head = b64({ alg: "RS256", kid: KID, ...header });
  const body = b64({
    iss: ISSUER,
    aud: "mergelight",
    exp: SECONDS + 300,
    nbf: SECONDS - 10,
    repository: "acme/widgets",
    event_name: "pull_request",
    ...claims,
  });
  const signer = createSign("RSA-SHA256");
  signer.update(`${head}.${body}`);
  return `${head}.${body}.${signer.sign(key).toString("base64url")}`;
}

function json(status, body) {
  return new Response(JSON.stringify(body), { status });
}

/** A fake GitHub. calls records what the server asked for. */
function fakeGitHub(overrides = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/.well-known/jwks")) {
      return json(200, { keys: [{ ...oidc.publicKey.export({ format: "jwk" }), kid: KID }] });
    }
    if (String(url).endsWith("/installation")) return overrides.installation ?? json(200, { id: 42 });
    if (String(url).endsWith("/access_tokens")) {
      return overrides.token ?? json(201, { token: "ghs_app_token", expires_at: "2026-11-06T13:00:00Z" });
    }
    throw new Error(`unexpected call to ${url}`);
  };
  return { calls, fetchImpl };
}

const env = (format = "pkcs1") => ({
  GITHUB_APP_CLIENT_ID: "Iv23-test",
  GITHUB_APP_PRIVATE_KEY: app.privateKey.export({ type: format, format: "pem" }).toString(),
});

function post(token, path = "/token") {
  return new Request(`https://token.test${path}`, {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

beforeEach(() => resetJwksCache());

test("a valid run gets a token for its own repository, with only the review permissions", async () => {
  const { calls, fetchImpl } = fakeGitHub();
  const res = await handle(post(makeToken()), env(), fetchImpl, NOW);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { token: "ghs_app_token", expires_at: "2026-11-06T13:00:00Z", repository: "acme/widgets" });

  const lookup = calls.find((c) => c.url.endsWith("/installation"));
  assert.equal(lookup.url, "https://api.github.com/repos/acme/widgets/installation");
  const minted = calls.find((c) => c.url.endsWith("/access_tokens"));
  assert.equal(minted.url, "https://api.github.com/app/installations/42/access_tokens");
  assert.deepEqual(JSON.parse(minted.init.body), {
    repositories: ["widgets"],
    permissions: { checks: "write", pull_requests: "write", contents: "read" },
  });
});

test("rejects tokens that aren't GitHub's", async (t) => {
  const cases = {
    "signed with another key": makeToken({}, { key: attacker.privateKey }),
    "alg none": `${b64({ alg: "none", kid: KID })}.${b64({ iss: ISSUER, aud: "mergelight", exp: SECONDS + 300 })}.`,
    "HS256": makeToken({}, { header: { alg: "HS256" } }),
    "unknown key id": makeToken({}, { header: { kid: "other" } }),
    "wrong issuer": makeToken({ iss: "https://evil.example" }),
    "wrong audience": makeToken({ aud: "sts.amazonaws.com" }),
    "expired": makeToken({ exp: SECONDS - 120 }),
    "not valid yet": makeToken({ nbf: SECONDS + 120 }),
    "tampered claims": (() => {
      const [h, , s] = makeToken().split(".");
      return `${h}.${b64({ iss: ISSUER, aud: "mergelight", exp: SECONDS + 300, repository: "victim/secret", event_name: "pull_request" })}.${s}`;
    })(),
    "garbage": "not-a-jwt",
  };
  for (const [name, token] of Object.entries(cases)) {
    await t.test(name, async () => {
      resetJwksCache();
      const { calls, fetchImpl } = fakeGitHub();
      const res = await handle(post(token), env(), fetchImpl, NOW);
      assert.equal(res.status, 401);
      assert.equal((await res.json()).error, "invalid_token");
      assert.ok(!calls.some((c) => c.url.includes("api.github.com")), "must not call GitHub with the app's key");
    });
  }
});

test("a login token can only write secrets", async () => {
  const { calls, fetchImpl } = fakeGitHub();
  const res = await handle(post(makeToken({ event_name: "schedule" }), "/token?scope=login"), env(), fetchImpl, NOW);
  assert.equal(res.status, 200);
  const minted = calls.find((c) => c.url.endsWith("/access_tokens"));
  assert.deepEqual(JSON.parse(minted.init.body), { repositories: ["widgets"], permissions: { secrets: "write" } });
});

test("a scheduled run gets a login token but no review token", async () => {
  const { fetchImpl } = fakeGitHub();
  assert.equal((await handle(post(makeToken({ event_name: "schedule" })), env(), fetchImpl, NOW)).status, 403);
});

test("a comment that mentions Mergelight gets a review token, and a login token to save a refreshed login", async () => {
  for (const scope of ["review", "login"]) {
    const { fetchImpl } = fakeGitHub();
    const res = await handle(post(makeToken({ event_name: "issue_comment" }), `/token?scope=${scope}`), env(), fetchImpl, NOW);
    assert.equal(res.status, 200, scope);
  }
});

test("an approval can't ask for a login token", async () => {
  const { fetchImpl } = fakeGitHub();
  const res = await handle(post(makeToken({ event_name: "pull_request_review" }), "/token?scope=login"), env(), fetchImpl, NOW);
  assert.equal(res.status, 403);
});

test("unknown scopes are refused before any check, including inherited names", async () => {
  for (const scope of ["admin", "constructor", "__proto__"]) {
    const { calls, fetchImpl } = fakeGitHub();
    const res = await handle(post(makeToken(), `/token?scope=${scope}`), env(), fetchImpl, NOW);
    assert.equal(res.status, 400, scope);
    assert.equal(calls.length, 0, scope);
  }
});

test("a missing token gets a 401", async () => {
  const { fetchImpl } = fakeGitHub();
  assert.equal((await handle(post(null), env(), fetchImpl, NOW)).status, 401);
});

test("runs from other events get no token", async () => {
  const { calls, fetchImpl } = fakeGitHub();
  const res = await handle(post(makeToken({ event_name: "push" })), env(), fetchImpl, NOW);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "event_not_allowed");
  assert.ok(!calls.some((c) => c.url.includes("api.github.com")));
});

test("says how to fix it when the app isn't installed", async () => {
  const { fetchImpl } = fakeGitHub({ installation: json(404, {}) });
  const res = await handle(post(makeToken()), env(), fetchImpl, NOW);
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.error, "not_installed");
  assert.match(body.message, /installations\/new/);
});

test("says so when an install hasn't approved new permissions", async () => {
  const { fetchImpl } = fakeGitHub({ token: json(422, {}) });
  const res = await handle(post(makeToken()), env(), fetchImpl, NOW);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "needs_approval");
});

test("GitHub errors become a 502, and no details leak", async () => {
  const { fetchImpl } = fakeGitHub({ installation: json(500, { secret: "nope" }) });
  const res = await handle(post(makeToken()), env(), fetchImpl, NOW);
  assert.equal(res.status, 502);
  assert.doesNotMatch(JSON.stringify(await res.json()), /nope/);
});

test("unexpected errors don't echo details", async () => {
  const { fetchImpl } = fakeGitHub();
  const broken = { GITHUB_APP_CLIENT_ID: "x", GITHUB_APP_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\n!!!\n-----END PRIVATE KEY-----" };
  const res = await handle(post(makeToken()), broken, fetchImpl, NOW);
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error, "server_error");
});

test("only POST /token mints", async () => {
  const { fetchImpl } = fakeGitHub();
  assert.equal((await handle(new Request("https://token.test/"), env(), fetchImpl, NOW)).status, 200);
  assert.equal((await handle(new Request("https://token.test/token"), env(), fetchImpl, NOW)).status, 405);
  assert.equal((await handle(post(makeToken(), "/other"), env(), fetchImpl, NOW)).status, 404);
});

test("signs a valid app JWT from both key formats GitHub may issue", async () => {
  for (const format of ["pkcs1", "pkcs8"]) {
    const jwt = await createAppJwt(env(format), NOW);
    const [head, body, signature] = jwt.split(".");
    const claims = JSON.parse(Buffer.from(body, "base64url"));
    assert.equal(claims.iss, "Iv23-test");
    assert.ok(claims.exp - claims.iat <= 600, "GitHub allows 10 minutes at most");
    assert.ok(
      nodeVerify("RSA-SHA256", Buffer.from(`${head}.${body}`), app.publicKey, Buffer.from(signature, "base64url")),
      `${format} signature`,
    );
  }
});

test("random key ids don't refetch GitHub's keys every time", async () => {
  const { calls, fetchImpl } = fakeGitHub();
  for (let i = 0; i < 5; i++) {
    await verifyOidcToken(makeToken({}, { header: { kid: `random-${i}` } }), fetchImpl, NOW).catch(() => {});
  }
  assert.equal(calls.filter((c) => c.url.endsWith("/jwks")).length, 1);
});

test("requests that arrive together share one fetch of GitHub's keys, and it has a deadline", async () => {
  let fetches = 0;
  let signal;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const slow = async (url, init) => {
    fetches++;
    signal = init?.signal;
    await gate;
    return json(200, { keys: [{ ...oidc.publicKey.export({ format: "jwk" }), kid: KID }] });
  };
  const all = Promise.all(Array.from({ length: 20 }, () => verifyOidcToken(makeToken(), slow, NOW)));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetches, 1);
  assert.ok(signal instanceof AbortSignal, "the fetch can be given up on");
  release();
  assert.equal((await all).length, 20);
  assert.equal(fetches, 1);
});

test("after GitHub's keys can't be read, nobody asks again for a while", async () => {
  let fetches = 0;
  const down = async () => {
    fetches++;
    return json(503, {});
  };
  for (let i = 0; i < 5; i++) {
    await assert.rejects(verifyOidcToken(makeToken(), down, NOW + i), (err) => err.status === 502 && err.code === "jwks_unavailable");
  }
  assert.equal(fetches, 1);

  // Later it tries again, and a working answer is used.
  const { calls, fetchImpl } = fakeGitHub();
  assert.equal((await verifyOidcToken(makeToken(), fetchImpl, NOW + 11_000)).repository, "acme/widgets");
  assert.equal(calls.length, 1);
});

test("the pause after a failed fetch counts from when it failed, not from when it started", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  let fetches = 0;
  const silent = async () => {
    fetches++;
    // GitHub doesn't answer, and the fetch runs into its 10 second deadline.
    t.mock.timers.tick(10_000);
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  };
  await assert.rejects(verifyOidcToken(makeToken(), silent, NOW), (err) => err.status === 502 && err.code === "jwks_unavailable");
  // 5 seconds after the fetch gave up, nobody asks GitHub again.
  await assert.rejects(verifyOidcToken(makeToken(), silent, NOW + 15_000), (err) => err.status === 502 && err.code === "jwks_unavailable");
  assert.equal(fetches, 1);
});

test("a key the server already holds is used while GitHub can't be asked, for a day at most", async () => {
  const HOUR = 60 * 60_000;
  const { fetchImpl } = fakeGitHub();
  await verifyOidcToken(makeToken(), fetchImpl, NOW);

  let fetches = 0;
  const down = async () => {
    fetches++;
    return json(503, {});
  };
  // The list is over an hour old, so the server asks again. GitHub is down, and the token still passes.
  const later = NOW + HOUR + 1000;
  const fresh = (at) => makeToken({ exp: Math.floor(at / 1000) + 300, nbf: Math.floor(at / 1000) - 10 });
  assert.equal((await verifyOidcToken(fresh(later), down, later)).repository, "acme/widgets");
  assert.equal(fetches, 1);
  // Straight after, nobody asks GitHub again, and callers aren't turned away.
  assert.equal((await verifyOidcToken(fresh(later + 2000), down, later + 2000)).repository, "acme/widgets");
  assert.equal(fetches, 1);
  // A key the server has never seen gets no such pass, and a forged token is still refused.
  await assert.rejects(verifyOidcToken(makeToken({ exp: Math.floor(later / 1000) + 300 }, { header: { kid: "unknown" } }), down, later + 3000), (err) => err.status === 502);
  await assert.rejects(verifyOidcToken(makeToken({ exp: Math.floor(later / 1000) + 300 }, { key: attacker.privateKey }), down, later + 4000), (err) => err.status === 401);
  // After a day without GitHub, the held key isn't trusted any more.
  const dayLater = NOW + 25 * HOUR;
  await assert.rejects(verifyOidcToken(fresh(dayLater), down, dayLater), (err) => err.status === 502 && err.code === "jwks_unavailable");
});

function signInRequest(body, { origin = "https://mergelight.dev", method = "POST" } = {}) {
  return new Request("https://token.test/sign-in", {
    method,
    headers: { ...(origin ? { origin } : {}), "content-type": "application/json" },
    ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
}

const signInEnv = () => ({ ...env(), GITHUB_SETUP_APP_CLIENT_SECRET: "client-secret" });

function fakeSignIn(answer) {
  const calls = [];
  return { calls, fetchImpl: async (url, init) => (calls.push({ url: String(url), init }), answer) };
}

test("sign-in swaps a code for the person's token, and only tells the setup page", async () => {
  const { calls, fetchImpl } = fakeSignIn(json(200, { access_token: "ghu_person", expires_in: 28800 }));
  const res = await handle(signInRequest({ code: "abc123" }), signInEnv(), fetchImpl, NOW);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { token: "ghu_person", expires_in: 28800 });
  assert.equal(res.headers.get("access-control-allow-origin"), "https://mergelight.dev");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(calls[0].url, "https://github.com/login/oauth/access_token");
  assert.deepEqual(JSON.parse(calls[0].init.body), { client_id: "Iv23liSVH2xajWoG53R0", client_secret: "client-secret", code: "abc123" });
});

test("the dashboard signs in to Mergelight AI, with that app's own client id and secret", async () => {
  const reviewEnv = { ...signInEnv(), GITHUB_APP_CLIENT_SECRET: "review-secret" };
  const { calls, fetchImpl } = fakeSignIn(json(200, { access_token: "ghu_person", expires_in: 28800 }));
  const res = await handle(signInRequest({ code: "abc123", app: "review" }), reviewEnv, fetchImpl, NOW);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { token: "ghu_person", expires_in: 28800 });
  assert.deepEqual(JSON.parse(calls[0].init.body), { client_id: reviewEnv.GITHUB_APP_CLIENT_ID, client_secret: "review-secret", code: "abc123" });
  // The setup page is unchanged: no app, or "setup", is Mergelight Setup.
  const setup = fakeSignIn(json(200, { access_token: "ghu_person" }));
  assert.equal((await handle(signInRequest({ code: "abc", app: "setup" }), reviewEnv, setup.fetchImpl, NOW)).status, 200);
  assert.equal(JSON.parse(setup.calls[0].init.body).client_id, "Iv23liSVH2xajWoG53R0");
});

test("a sign-in to an app this server has no secret for is off, and an unknown app is refused", async () => {
  // Without Mergelight AI's secret, the dashboard's sign-in is off and the setup page's still works.
  const off = fakeSignIn(json(200, { access_token: "x" }));
  const res = await handle(signInRequest({ code: "abc", app: "review" }), signInEnv(), off.fetchImpl, NOW);
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: "sign_in_not_set_up" });
  assert.equal(off.calls.length, 0);
  assert.equal((await handle(signInRequest({ code: "abc" }), signInEnv(), off.fetchImpl, NOW)).status, 200);
  for (const app of ["other", "", 7, null, ["review"]]) {
    const { calls, fetchImpl } = fakeSignIn(json(200, { access_token: "x" }));
    assert.equal((await handle(signInRequest({ code: "abc", app }), { ...signInEnv(), GITHUB_APP_CLIENT_SECRET: "s" }, fetchImpl, NOW)).status, 400, JSON.stringify(app));
    assert.equal(calls.length, 0);
  }
});

test("sign-in refuses other sites, and requests with no origin", async () => {
  for (const origin of ["https://evil.example", "https://mergelight.dev.evil.example", null]) {
    const { calls, fetchImpl } = fakeSignIn(json(200, { access_token: "x" }));
    const res = await handle(signInRequest({ code: "abc" }, { origin }), signInEnv(), fetchImpl, NOW);
    assert.equal(res.status, 403, String(origin));
    assert.equal(res.headers.get("access-control-allow-origin"), null);
    assert.equal(calls.length, 0);
  }
});

test("sign-in answers the browser's preflight", async () => {
  const { calls, fetchImpl } = fakeSignIn(json(200, {}));
  const res = await handle(signInRequest(null, { method: "OPTIONS" }), signInEnv(), fetchImpl, NOW);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://mergelight.dev");
  assert.match(res.headers.get("access-control-allow-headers"), /content-type/);
  assert.equal(calls.length, 0);
});

test("sign-in rejects bad codes without asking GitHub", async () => {
  for (const body of ["not json", {}, { code: 5 }, { code: "" }, { code: "a b" }, { code: "x".repeat(201) }]) {
    const { calls, fetchImpl } = fakeSignIn(json(200, {}));
    const res = await handle(signInRequest(body), signInEnv(), fetchImpl, NOW);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 30));
    assert.equal(calls.length, 0);
  }
});

test("a used code fails plainly, without echoing GitHub's answer", async () => {
  const { fetchImpl } = fakeSignIn(json(200, { error: "bad_verification_code", error_description: "secret detail" }));
  const res = await handle(signInRequest({ code: "used" }), signInEnv(), fetchImpl, NOW);
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "sign_in_failed" });
});

test("without a client secret only sign-in is off", async () => {
  const { fetchImpl } = fakeSignIn(json(200, {}));
  const res = await handle(signInRequest({ code: "abc" }), env(), fetchImpl, NOW);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "sign_in_not_set_up");
});

test("sign-in doesn't take other methods", async () => {
  const { fetchImpl } = fakeSignIn(json(200, {}));
  const res = await handle(signInRequest(null, { method: "GET" }), signInEnv(), fetchImpl, NOW);
  assert.equal(res.status, 405);
});

function reviewAppRequest(repo, { origin = "https://mergelight.dev", method = "GET", token = "ghu_person" } = {}) {
  return new Request(`https://token.test/review-app?repo=${encodeURIComponent(repo)}`, {
    method,
    headers: { ...(origin ? { origin } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
}

function fakeReviewApp({ visible = 200, installation = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers?.authorization });
    return json(String(url).endsWith("/installation") ? installation : visible, {});
  };
  return { calls, fetchImpl };
}

test("review-app says the app is there, using the person's token first and the app's key second", async () => {
  const { calls, fetchImpl } = fakeReviewApp();
  const res = await handle(reviewAppRequest("acme/api"), env(), fetchImpl, NOW);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { installed: true });
  assert.equal(res.headers.get("access-control-allow-origin"), "https://mergelight.dev");
  assert.equal(calls[0].url, "https://api.github.com/repos/acme/api");
  assert.equal(calls[0].auth, "Bearer ghu_person");
  assert.equal(calls[1].url, "https://api.github.com/repos/acme/api/installation");
  assert.notEqual(calls[1].auth, "Bearer ghu_person");
});

test("review-app says when the app isn't on the repository", async () => {
  const res = await handle(reviewAppRequest("acme/api"), env(), fakeReviewApp({ installation: 404 }).fetchImpl, NOW);
  assert.deepEqual(await res.json(), { installed: false });
});

test("review-app tells nothing about a repository the person can't see", async () => {
  const { calls, fetchImpl } = fakeReviewApp({ visible: 404 });
  const res = await handle(reviewAppRequest("acme/secret"), env(), fetchImpl, NOW);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "no_access" });
  assert.equal(calls.length, 1);
});

test("review-app refuses other sites, bad names and missing tokens without asking GitHub", async () => {
  for (const [repo, options, status] of [
    ["acme/api", { origin: "https://evil.example" }, 403],
    ["acme/api", { origin: null }, 403],
    ["acme/api", { token: null }, 400],
    ["acme/../user", {}, 400],
    ["acme", {}, 400],
    ["acme/api/installation", {}, 400],
    ["acme/api", { method: "POST" }, 405],
  ]) {
    const { calls, fetchImpl } = fakeReviewApp();
    const res = await handle(reviewAppRequest(repo, options), env(), fetchImpl, NOW);
    assert.equal(res.status, status, `${repo} ${JSON.stringify(options)}`);
    assert.equal(calls.length, 0);
  }
});

test("review-app answers the browser's preflight, and reports GitHub's errors plainly", async () => {
  const preflight = await handle(reviewAppRequest("acme/api", { method: "OPTIONS", token: null }), env(), fakeReviewApp().fetchImpl, NOW);
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers"), /authorization/);
  const failed = await handle(reviewAppRequest("acme/api"), env(), fakeReviewApp({ installation: 500 }).fetchImpl, NOW);
  assert.equal(failed.status, 502);
});

test("verifyOidcToken accepts any audience from a list and rejects others", async () => {
  const { fetchImpl } = fakeGitHub();
  const allowed = ["https://cloud.mergelight.dev", "https://mergelight-server.onrender.com"];
  assert.equal((await verifyOidcToken(makeToken({ aud: "https://cloud.mergelight.dev" }), fetchImpl, NOW, allowed)).repository, "acme/widgets");
  assert.equal((await verifyOidcToken(makeToken({ aud: "https://mergelight-server.onrender.com" }), fetchImpl, NOW, allowed)).repository, "acme/widgets");
  await assert.rejects(
    verifyOidcToken(makeToken({ aud: "https://other.example" }), fetchImpl, NOW, allowed),
    (err) => err.status === 401 && err.code === "invalid_token",
  );
});
