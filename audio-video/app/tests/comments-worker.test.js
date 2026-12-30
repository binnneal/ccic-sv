import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { handleCommentsApi } from "../../worker/src/comments-api.js";
import { resolvePhysicalLayout } from "../src/layouts.js";
import {
  buildCommentsHostUrl,
  buildGitHubPagesReturnUrl,
  buildRawHistoricalConfigUrls,
  computeConfigFingerprint,
  findDuplicateOpenThreads,
  formatOpenThreadsChecklist,
  fromStoredThread,
  isSafeHostUrl,
  resolveCommentAnchor,
  toStoredAnchor
} from "../src/comments-model.js";

const [schemaSql, setupText, logicalText, physicalText] = await Promise.all([
  readFile(new URL("../../worker/schema.sql", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/ccic-sv-setup.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/logical-layout.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/physical-layout.json", import.meta.url), "utf8")
]);
const setup = JSON.parse(setupText);
const logicalLayout = JSON.parse(logicalText);
const physicalLayout = JSON.parse(physicalText);

function createMemoryD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(schemaSql);
  return {
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...params) {
          bound = params;
          return stmt;
        },
        async first() {
          return sqlite.prepare(sql).get(...bound) ?? null;
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...bound) };
        },
        async run() {
          const info = sqlite.prepare(sql).run(...bound);
          return { success: true, meta: { changes: info.changes } };
        }
      };
      return stmt;
    }
  };
}

function createTestEnv() {
  return {
    DB: createMemoryD1(),
    TEAM_PASSCODE: `test-pass-${randomBytes(8).toString("hex")}`,
    SESSION_SECRET: randomBytes(32).toString("hex"),
    ALLOWED_READ_ORIGINS: "https://binnneal.github.io,http://127.0.0.1:4173"
  };
}

const HOST = "https://ccic-sv-comments.example.workers.dev";

function extractCookiePair(setCookieHeader) {
  return String(setCookieHeader ?? "").split(";")[0].trim();
}

test("comments API allows public read without passcode and enforces strict CORS allowlist", async () => {
  const env = createTestEnv();

  const summaryAllowed = await handleCommentsApi(
    new Request(`${HOST}/api/comments/summary`, {
      headers: { Origin: "https://binnneal.github.io" }
    }),
    env
  );
  assert.equal(summaryAllowed.status, 200);
  assert.equal(summaryAllowed.headers.get("Access-Control-Allow-Origin"), "https://binnneal.github.io");
  assert.equal(summaryAllowed.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(summaryAllowed.headers.get("X-Frame-Options"), "DENY");
  assert.equal(summaryAllowed.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await summaryAllowed.json(), { openCount: 0, totalCount: 0 });

  const summaryDisallowed = await handleCommentsApi(
    new Request(`${HOST}/api/comments/summary`, {
      headers: { Origin: "https://untrusted.example" }
    }),
    env
  );
  assert.equal(summaryDisallowed.status, 200);
  assert.equal(summaryDisallowed.headers.get("Access-Control-Allow-Origin"), null);

  const threadsRes = await handleCommentsApi(new Request(`${HOST}/api/comments/threads`), env);
  assert.equal(threadsRes.status, 200);
  assert.deepEqual(await threadsRes.json(), { threads: [] });

  const sessionRes = await handleCommentsApi(new Request(`${HOST}/api/comments/auth/session`), env);
  assert.equal(sessionRes.status, 200);
  assert.deepEqual(await sessionRes.json(), { unlocked: false, authorName: null, csrfToken: null });
});

test("comments API enforces passcode, HttpOnly __Host- cookie, CSRF token, rate limiting, and expiration", async () => {
  const env = createTestEnv();
  const baseNow = Date.UTC(2026, 11, 24, 12, 0, 0);

  // Disallowed HTTP method rejected
  const traceRes = await handleCommentsApi(new Request(`${HOST}/api/comments/threads`, { method: "PUT" }), env);
  assert.equal(traceRes.status, 405);

  // Unauthenticated POST rejected
  const unauthPost = await handleCommentsApi(
    new Request(`${HOST}/api/comments/threads`, {
      method: "POST",
      headers: { Origin: HOST, "Content-Type": "application/json" },
      body: JSON.stringify({ view: "general", targetType: "general", snapshot: "General", body: "Hello" })
    }),
    env,
    { nowMs: baseNow }
  );
  assert.equal(unauthPost.status, 401);

  // Cross-origin unlock rejected
  const crossUnlock = await handleCommentsApi(
    new Request(`${HOST}/api/comments/auth/unlock`, {
      method: "POST",
      headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
      body: JSON.stringify({ authorName: "Danny", passcode: env.TEAM_PASSCODE })
    }),
    env,
    { nowMs: baseNow }
  );
  assert.equal(crossUnlock.status, 403);

  // Wrong passcode triggers rate limit after 8 attempts
  for (let i = 0; i < 8; i += 1) {
    const bad = await handleCommentsApi(
      new Request(`${HOST}/api/comments/auth/unlock`, {
        method: "POST",
        headers: { Origin: HOST, "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.7" },
        body: JSON.stringify({ authorName: "Attacker", passcode: "wrong-code" })
      }),
      env,
      { nowMs: baseNow + i * 1000 }
    );
    assert.equal(bad.status, 401);
  }
  const blocked = await handleCommentsApi(
    new Request(`${HOST}/api/comments/auth/unlock`, {
      method: "POST",
      headers: { Origin: HOST, "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.7" },
      body: JSON.stringify({ authorName: "Attacker", passcode: env.TEAM_PASSCODE })
    }),
    env,
    { nowMs: baseNow + 9000 }
  );
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("Retry-After")) > 0);

  // Legitimate unlock from another IP succeeds and sets hardened __Host- cookie
  const unlock = await handleCommentsApi(
    new Request(`${HOST}/api/comments/auth/unlock`, {
      method: "POST",
      headers: { Origin: HOST, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.5" },
      body: JSON.stringify({ authorName: "Danny", passcode: env.TEAM_PASSCODE })
    }),
    env,
    { nowMs: baseNow }
  );
  assert.equal(unlock.status, 200);
  const setCookie = unlock.headers.get("Set-Cookie") ?? "";
  assert.ok(setCookie.startsWith("__Host-ccic_session="));
  assert.ok(setCookie.includes("HttpOnly"));
  assert.ok(setCookie.includes("Secure"));
  assert.ok(setCookie.includes("SameSite=Lax"));
  assert.ok(setCookie.includes("Path=/"));
  const unlockBody = await unlock.json();
  assert.equal(unlockBody.unlocked, true);
  assert.equal(unlockBody.authorName, "Danny");
  assert.ok(unlockBody.csrfToken.length >= 32);

  const cookieHeader = extractCookiePair(setCookie);

  // Session endpoint re-hydrates authorName + csrfToken from HttpOnly cookie
  const sessionCheck = await handleCommentsApi(
    new Request(`${HOST}/api/comments/auth/session`, { headers: { Cookie: cookieHeader } }),
    env,
    { nowMs: baseNow + 5000 }
  );
  assert.equal(sessionCheck.status, 200);
  const sessionData = await sessionCheck.json();
  assert.equal(sessionData.unlocked, true);
  assert.equal(sessionData.csrfToken, unlockBody.csrfToken);

  // Missing CSRF header rejected (403)
  const noCsrf = await handleCommentsApi(
    new Request(`${HOST}/api/comments/threads`, {
      method: "POST",
      headers: { Origin: HOST, Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ view: "general", targetType: "general", snapshot: "General", body: "Missing CSRF" })
    }),
    env,
    { nowMs: baseNow + 6000 }
  );
  assert.equal(noCsrf.status, 403);

  // Tampered cookie signature rejected (401)
  const tamperedCookie = `${cookieHeader.slice(0, -4)}AAAA`;
  const tamperedRes = await handleCommentsApi(
    new Request(`${HOST}/api/comments/threads`, {
      method: "POST",
      headers: {
        Origin: HOST,
        Cookie: tamperedCookie,
        "X-CSRF-Token": unlockBody.csrfToken,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ view: "general", targetType: "general", snapshot: "General", body: "Tampered" })
    }),
    env,
    { nowMs: baseNow + 7000 }
  );
  assert.equal(tamperedRes.status, 401);

  // Expired session (> 7 days) rejected (401)
  const expiredRes = await handleCommentsApi(
    new Request(`${HOST}/api/comments/threads`, {
      method: "POST",
      headers: {
        Origin: HOST,
        Cookie: cookieHeader,
        "X-CSRF-Token": unlockBody.csrfToken,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ view: "general", targetType: "general", snapshot: "General", body: "Expired" })
    }),
    env,
    { nowMs: baseNow + 8 * 24 * 60 * 60 * 1000 }
  );
  assert.equal(expiredRes.status, 401);
});

test("comments API supports create, reply, edit, resolve/reopen, anchor rules, and disables DELETE", async () => {
  const env = createTestEnv();
  const unlock = await handleCommentsApi(
    new Request(`${HOST}/api/comments/auth/unlock`, {
      method: "POST",
      headers: { Origin: HOST, "Content-Type": "application/json" },
      body: JSON.stringify({ authorName: "Enoch", passcode: env.TEAM_PASSCODE })
    }),
    env
  );
  const cookie = extractCookiePair(unlock.headers.get("Set-Cookie"));
  const { csrfToken } = await unlock.json();
  const authHeaders = {
    Origin: HOST,
    Cookie: cookie,
    "X-CSRF-Token": csrfToken,
    "Content-Type": "application/json"
  };

  // Disallow arbitrary (x, y) spot coordinates in Logical view
  const badLogicalSpot = await handleCommentsApi(
    new Request(`${HOST}/api/comments/threads`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        view: "logical",
        targetType: "spot",
        zoneId: "stage",
        x: 10,
        y: 20,
        snapshot: "Logical spot",
        body: "Should be rejected"
      })
    }),
    env
  );
  assert.equal(badLogicalSpot.status, 400);

  // Create Physical placement thread
  const create1 = await handleCommentsApi(
    new Request(`${HOST}/api/comments/threads`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        view: "physical",
        targetType: "placement",
        targetId: "sanctuary_cameras_1",
        fallbackDeviceId: "sanctuary_cameras",
        snapshot: "Sanctuary Cameras · Camera 1",
        body: "Mounted on rear-left pillar.",
        commitSha: "fb5fa54",
        configHash: computeConfigFingerprint(setup, logicalLayout, physicalLayout)
      })
    }),
    env
  );
  assert.equal(create1.status, 201);
  const { thread: t1 } = await create1.json();
  assert.equal(t1.id, 1);
  assert.equal(t1.author, "Enoch");
  assert.equal(t1.status, "open");

  // Create Physical zone-relative floor spot thread
  const create2 = await handleCommentsApi(
    new Request(`${HOST}/api/comments/threads`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        view: "physical",
        targetType: "spot",
        zoneId: "stage",
        x: -8.24,
        y: 2.56,
        snapshot: "Stage (-8.2, 2.6 ft)",
        body: "Floor box with 2 spare XLR jacks sits right here."
      })
    }),
    env
  );
  assert.equal(create2.status, 201);
  const { thread: t2 } = await create2.json();
  assert.equal(t2.x, -8.2);
  assert.equal(t2.y, 2.6);

  // Post reply on thread #1
  const replyRes = await handleCommentsApi(
    new Request(`${HOST}/api/comments/threads/1/replies`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ body: "Confirmed on Sunday morning." })
    }),
    env
  );
  assert.equal(replyRes.status, 201);
  const { reply } = await replyRes.json();
  assert.equal(reply.threadId, 1);

  // Edit & resolve thread #1
  const resolveRes = await handleCommentsApi(
    new Request(`${HOST}/api/comments/threads/1`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ status: "resolved", body: "Mounted on rear-left pillar (verified)." })
    }),
    env
  );
  assert.equal(resolveRes.status, 200);
  const { thread: resolved1 } = await resolveRes.json();
  assert.equal(resolved1.status, "resolved");
  assert.equal(resolved1.resolvedBy, "Enoch");
  assert.equal(resolved1.replies.length, 1);

  // Public summary reflects 1 open, 2 total without needing any cookie
  const sumRes = await handleCommentsApi(new Request(`${HOST}/api/comments/summary`), env);
  assert.deepEqual(await sumRes.json(), { openCount: 1, totalCount: 2 });

  // DELETE is disabled on both replies and threads (returns 405 and preserves data)
  const delReply = await handleCommentsApi(
    new Request(`${HOST}/api/comments/replies/${reply.id}`, { method: "DELETE", headers: authHeaders }),
    env
  );
  assert.equal(delReply.status, 405);

  const delThread = await handleCommentsApi(
    new Request(`${HOST}/api/comments/threads/1`, { method: "DELETE", headers: authHeaders }),
    env
  );
  assert.equal(delThread.status, 405);

  const afterDelCheck = await handleCommentsApi(new Request(`${HOST}/api/comments/threads`), env);
  const { threads: remaining } = await afterDelCheck.json();
  assert.equal(remaining.length, 2);
  assert.equal(remaining[0].replies.length, 1);

  // Logout clears cookie
  const logoutRes = await handleCommentsApi(
    new Request(`${HOST}/api/comments/auth/logout`, { method: "POST", headers: { Origin: HOST } }),
    env
  );
  assert.equal(logoutRes.status, 200);
  assert.ok((logoutRes.headers.get("Set-Cookie") ?? "").includes("Max-Age=0"));
});

test("comments model resolves anchors, handles version drift fallback, and validates dual-host URLs", () => {
  const physicalResolved = resolvePhysicalLayout(physicalLayout);
  const ctx = {
    setup,
    physicalResolved,
    logicalPositions: logicalLayout.positions,
    edgeMidpoints: new Map([["c26", { x: 610, y: 420 }]])
  };

  // Placement match & fallback to device group
  const matched = resolveCommentAnchor(
    { view: "physical", targetType: "placement", targetId: "sanctuary_cameras_1", fallbackDeviceId: "sanctuary_cameras" },
    ctx
  );
  assert.equal(matched.resolved, true);
  assert.equal(matched.status, "matched");

  const fallback = resolveCommentAnchor(
    { view: "physical", targetType: "placement", targetId: "sanctuary_cameras_99", fallbackDeviceId: "sanctuary_cameras" },
    ctx
  );
  assert.equal(fallback.resolved, true);
  assert.equal(fallback.status, "fallback-device");

  // Clamped floor spot & outdated zone
  const clamped = resolveCommentAnchor({ view: "physical", targetType: "spot", zoneId: "stage", x: 999, y: -999 }, ctx);
  assert.equal(clamped.resolved, true);
  assert.equal(clamped.status, "clamped");
  const missing = resolveCommentAnchor({ view: "physical", targetType: "spot", zoneId: "deleted_zone", x: 0, y: 0 }, ctx);
  assert.equal(missing.resolved, false);
  assert.equal(missing.status, "outdated");

  // Duplicate open-thread detection ignores resolved threads and general notes
  const dups = findDuplicateOpenThreads(
    { view: "physical", targetType: "placement", targetId: "sanctuary_cameras_1" },
    [
      { id: 1, status: "resolved", view: "physical", targetType: "placement", targetId: "sanctuary_cameras_1" },
      { id: 2, status: "open", view: "physical", targetType: "placement", targetId: "sanctuary_cameras_1" }
    ]
  );
  assert.deepEqual(dups.map((d) => d.id), [2]);

  // Dual-host URL validation & checklist formatter
  assert.equal(isSafeHostUrl("https://ccic-sv-comments.example.workers.dev"), true);
  assert.equal(isSafeHostUrl("http://127.0.0.1:4173"), true);
  assert.equal(isSafeHostUrl("javascript:alert(1)"), false);
  assert.equal(
    buildCommentsHostUrl("https://ccic-sv-comments.example.workers.dev", { page: "logical", openComments: true }),
    "https://ccic-sv-comments.example.workers.dev/?comments=open&page=logical"
  );
  assert.equal(
    buildCommentsHostUrl("https://ccic-sv-comments.example.workers.dev", { threadId: 7 }),
    "https://ccic-sv-comments.example.workers.dev/?thread=7"
  );
  assert.equal(
    buildGitHubPagesReturnUrl("https://binnneal.github.io/ccic-sv/", { page: "physical" }),
    "https://binnneal.github.io/ccic-sv/?page=physical"
  );
  assert.throws(() => buildRawHistoricalConfigUrls("../main"), /Invalid Git commit SHA/);

  const checklist = formatOpenThreadsChecklist(
    [{ id: 3, status: "open", snapshot: "Camera 1", body: "Check mount", author: "Danny" }],
    "https://ccic-sv-comments.example.workers.dev"
  );
  assert.ok(checklist.includes("[#3](https://ccic-sv-comments.example.workers.dev/?thread=3)"));
});

test("network comments round-trip through the real API and database rules", async () => {
  const env = createTestEnv();
  const headers = { "Content-Type": "application/json", Origin: HOST };
  const unlock = await handleCommentsApi(new Request(`${HOST}/api/comments/auth/unlock`, {
    method: "POST", headers, body: JSON.stringify({ authorName: "Danny", passcode: env.TEAM_PASSCODE })
  }), env);
  const { csrfToken } = await unlock.json();
  const anchor = { view: "network", targetType: "connection", targetId: "n_tio_sw" };
  const created = await handleCommentsApi(new Request(`${HOST}/api/comments/threads`, {
    method: "POST",
    headers: { ...headers, Cookie: extractCookiePair(unlock.headers.get("Set-Cookie")), "X-CSRF-Token": csrfToken },
    body: JSON.stringify({ ...toStoredAnchor(anchor), targetType: anchor.targetType, snapshot: "Switch → StageBox", body: "Direct or through the switch?" })
  }), env);
  assert.equal(created.status, 201);
  const thread = fromStoredThread((await created.json()).thread);
  assert.deepEqual([thread.view, thread.targetType, thread.targetId], ["network", "connection", "n_tio_sw"]);

  const networkPoints = new Map([["connection:n_tio_sw", { x: 10, y: 20, label: "Switch to StageBox" }]]);
  assert.deepEqual(resolveCommentAnchor(thread, { setup, networkPoints }).point, { x: 10, y: 20 });
  assert.equal(resolveCommentAnchor({ ...thread, targetId: "gone" }, { setup, networkPoints }).status, "outdated");
  assert.equal(fromStoredThread({ view: "logical", targetId: "c1" }).view, "logical");
});
