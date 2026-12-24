const VALID_VIEWS = new Set(["physical", "logical", "device", "general"]);
const VALID_TARGET_TYPES = new Set([
  "placement",
  "device",
  "software",
  "connection",
  "zone",
  "passive",
  "spot",
  "general"
]);
const VALID_STATUSES = new Set(["open", "resolved"]);
const SAFE_ID_RE = /^[a-zA-Z0-9._-]{1,80}$/;
const COMMIT_SHA_RE = /^[0-9a-f]{7,40}$/i;
const CONFIG_HASH_RE = /^[0-9a-f]{6,64}$/i;
const ALLOWED_METHODS = new Set(["GET", "POST", "PATCH", "DELETE", "OPTIONS"]);

const MAX_JSON_BYTES = 16 * 1024;
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days (finite session expiration)
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 8;
const WRITE_WINDOW_MS = 15 * 60 * 1000;
const WRITE_MAX_ATTEMPTS = 60;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function securityHeaders(extra = {}) {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cache-Control": "no-store",
    ...extra
  };
}

function jsonResponse(status, payload, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: securityHeaders({
      "Content-Type": "application/json; charset=utf-8",
      ...headers
    })
  });
}

function parseAllowedReadOrigins(env) {
  const raw = String(env?.ALLOWED_READ_ORIGINS ?? "https://binnneal.github.io,http://127.0.0.1:4173");
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => {
        try {
          const u = new URL(s);
          return u.protocol === "https:" || u.hostname === "127.0.0.1" || u.hostname === "localhost";
        } catch {
          return false;
        }
      })
  );
}

function readCorsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return {};
  const allowed = parseAllowedReadOrigins(env);
  if (!allowed.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}

function isHttpsRequest(request) {
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return true;
  }
}

function sessionCookieName(request) {
  // Enforce __Host- prefix on HTTPS; allow plain name only on local 127.0.0.1 HTTP dev
  return isHttpsRequest(request) ? "__Host-ccic_session" : "ccic_session";
}

function isSameOriginMutation(request) {
  let reqOrigin;
  try {
    reqOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }
  const originHeader = request.headers.get("Origin");
  if (originHeader) {
    return originHeader === reqOrigin;
  }
  const secFetchSite = request.headers.get("Sec-Fetch-Site");
  if (secFetchSite === "same-origin") {
    return true;
  }
  const referer = request.headers.get("Referer");
  if (referer) {
    try {
      return new URL(referer).origin === reqOrigin;
    } catch {
      return false;
    }
  }
  return false;
}

function toBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]+$/.test(str)) return null;
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function constantTimeBytesEqual(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) {
    return false;
  }
  if (typeof crypto.subtle?.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function constantTimeStringEqual(provided, expected) {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(String(provided ?? ""))),
    crypto.subtle.digest("SHA-256", encoder.encode(String(expected ?? "")))
  ]);
  return constantTimeBytesEqual(new Uint8Array(hashA), new Uint8Array(hashB));
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(String(value)));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomHex(byteCount = 24) {
  const buf = new Uint8Array(byteCount);
  crypto.getRandomValues(buf);
  return Array.from(buf)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

async function signSessionToken(payload, secret) {
  const bodyB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(bodyB64)));
  return `${bodyB64}.${toBase64Url(sig)}`;
}

async function verifySessionToken(token, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof token !== "string" || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [bodyB64, sigB64] = parts;
  const providedSig = fromBase64Url(sigB64);
  const bodyBytes = fromBase64Url(bodyB64);
  if (!providedSig || !bodyBytes) return null;

  const key = await importHmacKey(secret);
  const expectedSig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(bodyB64)));
  if (!constantTimeBytesEqual(providedSig, expectedSig)) return null;

  try {
    const payload = JSON.parse(decoder.decode(bodyBytes));
    if (!payload || typeof payload !== "object") return null;
    if (typeof payload.exp !== "number" || payload.exp <= nowSeconds) return null;
    if (typeof payload.name !== "string" || !payload.name.trim()) return null;
    if (typeof payload.csrf !== "string" || payload.csrf.length < 32) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(request) {
  const header = request.headers.get("Cookie") ?? "";
  const out = new Map();
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (name) out.set(name, val);
  }
  return out;
}

function buildSetCookieHeader(request, token, maxAgeSeconds) {
  const name = sessionCookieName(request);
  const parts = [
    `${name}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`
  ];
  if (isHttpsRequest(request)) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

async function readSession(request, env, nowSeconds) {
  const cookies = parseCookies(request);
  const token = cookies.get(sessionCookieName(request));
  if (!token || !env.SESSION_SECRET) return null;
  return verifySessionToken(token, env.SESSION_SECRET, nowSeconds);
}

async function requireAuthenticatedWrite(request, env, nowMs) {
  if (!env.SESSION_SECRET || !env.TEAM_PASSCODE) {
    return { errorResponse: jsonResponse(503, { error: "Comments posting is not configured yet." }) };
  }
  if (!isSameOriginMutation(request)) {
    return { errorResponse: jsonResponse(403, { error: "Cross-origin write requests are not permitted." }) };
  }
  const session = await readSession(request, env, Math.floor(nowMs / 1000));
  if (!session) {
    return { errorResponse: jsonResponse(401, { error: "Enter the team passcode to post or update comments." }) };
  }
  const providedCsrf = request.headers.get("X-CSRF-Token") ?? "";
  const csrfOk = await constantTimeStringEqual(providedCsrf, session.csrf);
  if (!csrfOk) {
    return { errorResponse: jsonResponse(403, { error: "Invalid or missing CSRF token. Reload and try again." }) };
  }
  const rl = await checkRateLimit(env.DB, request, "write", WRITE_MAX_ATTEMPTS, WRITE_WINDOW_MS, nowMs);
  if (!rl.allowed) {
    return {
      errorResponse: jsonResponse(
        429,
        { error: "Too many comment updates. Please wait a few minutes and try again." },
        { "Retry-After": String(rl.retryAfterSeconds) }
      )
    };
  }
  return { session };
}

async function readBoundedJson(request) {
  const contentLength = Number(request.headers.get("Content-Length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_JSON_BYTES) {
    return { error: jsonResponse(413, { error: "Request body is too large." }) };
  }
  const text = await request.text();
  if (encoder.encode(text).byteLength > MAX_JSON_BYTES) {
    return { error: jsonResponse(413, { error: "Request body is too large." }) };
  }
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { error: jsonResponse(400, { error: "Request body must be a JSON object." }) };
    }
    return { data };
  } catch {
    return { error: jsonResponse(400, { error: "Request body is not valid JSON." }) };
  }
}

async function checkRateLimit(db, request, scope, limit, windowMs, nowMs, { increment = true } = {}) {
  if (!db) return { allowed: true, retryAfterSeconds: 0 };
  const rawIp =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "loopback";
  const key = await sha256Hex(`${scope}:${rawIp}`);
  const row = await db
    .prepare("SELECT count, reset_at FROM rate_limits WHERE key = ?")
    .bind(key)
    .first();

  const expired = !row || Number(row.reset_at) <= nowMs;
  const currentCount = expired ? 0 : Number(row.count);
  const resetAt = expired ? nowMs + windowMs : Number(row.reset_at);

  if (currentCount >= limit) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((resetAt - nowMs) / 1000))
    };
  }

  if (increment) {
    await db
      .prepare(
        "INSERT INTO rate_limits (key, count, reset_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = excluded.count, reset_at = excluded.reset_at"
      )
      .bind(key, currentCount + 1, resetAt)
      .run();
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

async function clearRateLimit(db, request, scope) {
  if (!db) return;
  const rawIp =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "loopback";
  const key = await sha256Hex(`${scope}:${rawIp}`);
  await db.prepare("DELETE FROM rate_limits WHERE key = ?").bind(key).run();
}

function cleanText(value, maxLen) {
  return String(value ?? "")
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, maxLen);
}

function validateThreadInput(data) {
  const view = String(data.view ?? "").trim();
  const targetType = String(data.targetType ?? "").trim();
  if (!VALID_VIEWS.has(view)) return { error: "Invalid comment view." };
  if (!VALID_TARGET_TYPES.has(targetType)) return { error: "Invalid comment target type." };

  const body = cleanText(data.body, 1500);
  if (!body) return { error: "Comment text is required." };

  const snapshot = cleanText(data.snapshot || data.targetLabel || "General", 140);
  const commitSha = typeof data.commitSha === "string" && COMMIT_SHA_RE.test(data.commitSha.trim())
    ? data.commitSha.trim().toLowerCase()
    : null;
  const configHash = typeof data.configHash === "string" && CONFIG_HASH_RE.test(data.configHash.trim())
    ? data.configHash.trim().toLowerCase()
    : null;

  if (targetType === "spot") {
    if (view !== "physical") {
      return { error: "Coordinate spot comments are allowed only on the Physical floor plan." };
    }
    const zoneId = String(data.zoneId ?? data.targetId ?? "").trim();
    const x = Number(data.x);
    const y = Number(data.y);
    if (!SAFE_ID_RE.test(zoneId) || !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 500 || Math.abs(y) > 500) {
      return { error: "Physical floor spot comments require a valid zone and finite (x, y) coordinates." };
    }
    return {
      value: {
        view,
        targetType,
        targetId: zoneId,
        fallbackDeviceId: null,
        zoneId,
        x: Math.round(x * 10) / 10,
        y: Math.round(y * 10) / 10,
        snapshot,
        body,
        commitSha,
        configHash
      }
    };
  }

  if (targetType === "general") {
    return {
      value: {
        view: "general",
        targetType: "general",
        targetId: "site",
        fallbackDeviceId: null,
        zoneId: null,
        x: null,
        y: null,
        snapshot,
        body,
        commitSha,
        configHash
      }
    };
  }

  const targetId = String(data.targetId ?? "").trim();
  if (!SAFE_ID_RE.test(targetId)) {
    return { error: "Invalid target ID." };
  }
  const fallbackDeviceId =
    typeof data.fallbackDeviceId === "string" && SAFE_ID_RE.test(data.fallbackDeviceId.trim())
      ? data.fallbackDeviceId.trim()
      : null;

  return {
    value: {
      view,
      targetType,
      targetId,
      fallbackDeviceId,
      zoneId: null,
      x: null,
      y: null,
      snapshot,
      body,
      commitSha,
      configHash
    }
  };
}

function mapThreadRow(row, replies = []) {
  return {
    id: Number(row.id),
    view: row.view,
    targetType: row.target_type,
    targetId: row.target_id ?? null,
    fallbackDeviceId: row.fallback_device_id ?? null,
    zoneId: row.zone_id ?? null,
    x: row.x === null || row.x === undefined ? null : Number(row.x),
    y: row.y === null || row.y === undefined ? null : Number(row.y),
    snapshot: row.snapshot,
    body: row.body,
    author: row.author,
    status: row.status,
    commitSha: row.commit_sha ?? null,
    configHash: row.config_hash ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at ?? null,
    resolvedBy: row.resolved_by ?? null,
    replies: replies.map((r) => ({
      id: Number(r.id),
      threadId: Number(r.thread_id),
      body: r.body,
      author: r.author,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }))
  };
}

async function fetchThreadsWithReplies(db, statusFilter = "all") {
  let threadRows;
  if (statusFilter === "open" || statusFilter === "resolved") {
    const res = await db
      .prepare("SELECT * FROM threads WHERE status = ? ORDER BY id ASC")
      .bind(statusFilter)
      .all();
    threadRows = res.results ?? [];
  } else {
    const res = await db
      .prepare("SELECT * FROM threads ORDER BY id ASC")
      .all();
    threadRows = res.results ?? [];
  }

  if (!threadRows.length) return [];

  const replyRes = await db
    .prepare("SELECT * FROM replies ORDER BY id ASC")
    .all();
  const byThread = new Map();
  for (const reply of replyRes.results ?? []) {
    const tid = Number(reply.thread_id);
    if (!byThread.has(tid)) byThread.set(tid, []);
    byThread.get(tid).push(reply);
  }
  return threadRows.map((row) => mapThreadRow(row, byThread.get(Number(row.id)) ?? []));
}

export async function handleCommentsApi(request, env, options = {}) {
  const nowMs = typeof options.nowMs === "number" ? options.nowMs : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const nowSec = Math.floor(nowMs / 1000);
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  if (!ALLOWED_METHODS.has(method)) {
    return jsonResponse(405, { error: "Method not allowed." }, { Allow: "GET, POST, PATCH, DELETE, OPTIONS" });
  }

  if (method === "OPTIONS") {
    const cors = readCorsHeaders(request, env);
    return new Response(null, { status: 204, headers: securityHeaders(cors) });
  }

  if (!env?.DB) {
    return jsonResponse(503, { error: "Comments database binding is unavailable." });
  }

  try {
    // 1. Public Read-Only Summary (used by GitHub Pages badge & comments host)
    if (method === "GET" && pathname === "/api/comments/summary") {
      const row = await env.DB.prepare(
        "SELECT SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_count, COUNT(*) AS total_count FROM threads"
      ).first();
      return jsonResponse(
        200,
        {
          openCount: Number(row?.open_count ?? 0),
          totalCount: Number(row?.total_count ?? 0)
        },
        readCorsHeaders(request, env)
      );
    }

    // 2. Public Read-Only Threads List (viewing requires NO passcode)
    if (method === "GET" && pathname === "/api/comments/threads") {
      const statusParam = url.searchParams.get("status") ?? "all";
      const filter = VALID_STATUSES.has(statusParam) ? statusParam : "all";
      const threads = await fetchThreadsWithReplies(env.DB, filter);
      return jsonResponse(200, { threads }, readCorsHeaders(request, env));
    }

    // 3. Session Status Check (re-hydrates authorName + in-memory CSRF token from HttpOnly cookie)
    if (method === "GET" && pathname === "/api/comments/auth/session") {
      const session = await readSession(request, env, nowSec);
      if (!session) {
        return jsonResponse(200, { unlocked: false, authorName: null, csrfToken: null });
      }
      return jsonResponse(200, {
        unlocked: true,
        authorName: session.name,
        csrfToken: session.csrf,
        expiresAt: new Date(session.exp * 1000).toISOString()
      });
    }

    // 4. Passcode Unlock -> Issues HttpOnly Signed Session Cookie + CSRF Token
    if (method === "POST" && pathname === "/api/comments/auth/unlock") {
      if (!env.TEAM_PASSCODE || !env.SESSION_SECRET) {
        return jsonResponse(503, { error: "Comments posting is not configured yet." });
      }
      if (!isSameOriginMutation(request)) {
        return jsonResponse(403, { error: "Passcode unlock must come from the comments host." });
      }
      const rl = await checkRateLimit(env.DB, request, "unlock", AUTH_MAX_ATTEMPTS, AUTH_WINDOW_MS, nowMs, {
        increment: false
      });
      if (!rl.allowed) {
        return jsonResponse(
          429,
          { error: "Too many failed passcode attempts. Try again in a few minutes." },
          { "Retry-After": String(rl.retryAfterSeconds) }
        );
      }

      const parsed = await readBoundedJson(request);
      if (parsed.error) return parsed.error;
      const authorName = cleanText(parsed.data.authorName, 60);
      const passcode = String(parsed.data.passcode ?? "");
      if (!authorName) {
        return jsonResponse(400, { error: "Please enter your name (e.g., Danny or Enoch)." });
      }
      if (!passcode) {
        return jsonResponse(400, { error: "Please enter the CCIC-SV team passcode." });
      }

      const match = await constantTimeStringEqual(passcode, env.TEAM_PASSCODE);
      if (!match) {
        await checkRateLimit(env.DB, request, "unlock", AUTH_MAX_ATTEMPTS, AUTH_WINDOW_MS, nowMs, {
          increment: true
        });
        console.log(JSON.stringify({ event: "comments_unlock_failed", path: pathname }));
        return jsonResponse(401, { error: "Incorrect team passcode." });
      }

      await clearRateLimit(env.DB, request, "unlock");
      const csrfToken = randomHex(24);
      const exp = nowSec + SESSION_TTL_SECONDS;
      const token = await signSessionToken({ name: authorName, csrf: csrfToken, iat: nowSec, exp }, env.SESSION_SECRET);
      console.log(JSON.stringify({ event: "comments_unlock_ok", path: pathname }));
      return jsonResponse(
        200,
        {
          unlocked: true,
          authorName,
          csrfToken,
          expiresAt: new Date(exp * 1000).toISOString()
        },
        { "Set-Cookie": buildSetCookieHeader(request, token, SESSION_TTL_SECONDS) }
      );
    }

    // 5. Logout / Lock Posting
    if (method === "POST" && pathname === "/api/comments/auth/logout") {
      if (!isSameOriginMutation(request)) {
        return jsonResponse(403, { error: "Cross-origin logout requests are not permitted." });
      }
      return jsonResponse(
        200,
        { unlocked: false },
        { "Set-Cookie": buildSetCookieHeader(request, "", 0) }
      );
    }

    // 6. Create Thread (Passcode Session + CSRF Required)
    if (method === "POST" && pathname === "/api/comments/threads") {
      const auth = await requireAuthenticatedWrite(request, env, nowMs);
      if (auth.errorResponse) return auth.errorResponse;
      const parsed = await readBoundedJson(request);
      if (parsed.error) return parsed.error;

      const validated = validateThreadInput(parsed.data);
      if (validated.error) return jsonResponse(400, { error: validated.error });
      const v = validated.value;

      const inserted = await env.DB.prepare(
        `INSERT INTO threads (
          view, target_type, target_id, fallback_device_id, zone_id, x, y,
          snapshot, body, author, status, commit_sha, config_hash, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)
        RETURNING *`
      )
        .bind(
          v.view,
          v.targetType,
          v.targetId,
          v.fallbackDeviceId,
          v.zoneId,
          v.x,
          v.y,
          v.snapshot,
          v.body,
          auth.session.name,
          v.commitSha,
          v.configHash,
          nowIso,
          nowIso
        )
        .first();

      console.log(JSON.stringify({ event: "comment_thread_created", threadId: inserted?.id, view: v.view, targetType: v.targetType }));
      return jsonResponse(201, { thread: mapThreadRow(inserted, []) });
    }

    // 7. Thread Detail / Update / Delete / Replies
    const threadMatch = pathname.match(/^\/api\/comments\/threads\/([1-9][0-9]{0,8})(?:\/(replies))?$/);
    if (threadMatch) {
      const threadId = Number(threadMatch[1]);
      const isRepliesSub = threadMatch[2] === "replies";

      if (isRepliesSub && method === "POST") {
        const auth = await requireAuthenticatedWrite(request, env, nowMs);
        if (auth.errorResponse) return auth.errorResponse;
        const parsed = await readBoundedJson(request);
        if (parsed.error) return parsed.error;

        const body = cleanText(parsed.data.body, 1500);
        if (!body) return jsonResponse(400, { error: "Reply text is required." });

        const existing = await env.DB.prepare("SELECT id FROM threads WHERE id = ?").bind(threadId).first();
        if (!existing) return jsonResponse(404, { error: "Comment thread not found." });

        const reply = await env.DB.prepare(
          "INSERT INTO replies (thread_id, body, author, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING *"
        )
          .bind(threadId, body, auth.session.name, nowIso, nowIso)
          .first();

        await env.DB.prepare("UPDATE threads SET updated_at = ? WHERE id = ?")
          .bind(nowIso, threadId)
          .run();

        console.log(JSON.stringify({ event: "comment_reply_created", threadId, replyId: reply?.id }));
        return jsonResponse(201, {
          reply: {
            id: Number(reply.id),
            threadId: Number(reply.thread_id),
            body: reply.body,
            author: reply.author,
            createdAt: reply.created_at,
            updatedAt: reply.updated_at
          }
        });
      }

      if (!isRepliesSub && method === "PATCH") {
        const auth = await requireAuthenticatedWrite(request, env, nowMs);
        if (auth.errorResponse) return auth.errorResponse;
        const parsed = await readBoundedJson(request);
        if (parsed.error) return parsed.error;

        const existing = await env.DB.prepare("SELECT * FROM threads WHERE id = ?").bind(threadId).first();
        if (!existing) return jsonResponse(404, { error: "Comment thread not found." });

        const nextBody = parsed.data.body !== undefined ? cleanText(parsed.data.body, 1500) : existing.body;
        if (!nextBody) return jsonResponse(400, { error: "Comment text cannot be empty." });

        let nextStatus = existing.status;
        let nextResolvedAt = existing.resolved_at;
        let nextResolvedBy = existing.resolved_by;
        if (parsed.data.status !== undefined) {
          const candidateStatus = String(parsed.data.status).trim();
          if (!VALID_STATUSES.has(candidateStatus)) {
            return jsonResponse(400, { error: "Status must be 'open' or 'resolved'." });
          }
          nextStatus = candidateStatus;
          if (nextStatus === "resolved") {
            nextResolvedAt = nowIso;
            nextResolvedBy = auth.session.name;
          } else {
            nextResolvedAt = null;
            nextResolvedBy = null;
          }
        }

        const updated = await env.DB.prepare(
          "UPDATE threads SET body = ?, status = ?, resolved_at = ?, resolved_by = ?, updated_at = ? WHERE id = ? RETURNING *"
        )
          .bind(nextBody, nextStatus, nextResolvedAt, nextResolvedBy, nowIso, threadId)
          .first();
        const replyRows = (
          await env.DB.prepare("SELECT * FROM replies WHERE thread_id = ? ORDER BY id ASC").bind(threadId).all()
        ).results ?? [];

        console.log(JSON.stringify({ event: "comment_thread_updated", threadId, status: nextStatus }));
        return jsonResponse(200, { thread: mapThreadRow(updated, replyRows) });
      }

      if (!isRepliesSub && method === "DELETE") {
        const auth = await requireAuthenticatedWrite(request, env, nowMs);
        if (auth.errorResponse) return auth.errorResponse;
        const existing = await env.DB.prepare("SELECT id FROM threads WHERE id = ?").bind(threadId).first();
        if (!existing) return jsonResponse(404, { error: "Comment thread not found." });
        await env.DB.prepare("DELETE FROM replies WHERE thread_id = ?").bind(threadId).run();
        await env.DB.prepare("DELETE FROM threads WHERE id = ?").bind(threadId).run();
        console.log(JSON.stringify({ event: "comment_thread_deleted", threadId }));
        return jsonResponse(200, { deleted: true, id: threadId });
      }
    }

    // 8. Reply Update / Delete
    const replyMatch = pathname.match(/^\/api\/comments\/replies\/([1-9][0-9]{0,8})$/);
    if (replyMatch) {
      const replyId = Number(replyMatch[1]);
      if (method === "PATCH") {
        const auth = await requireAuthenticatedWrite(request, env, nowMs);
        if (auth.errorResponse) return auth.errorResponse;
        const parsed = await readBoundedJson(request);
        if (parsed.error) return parsed.error;
        const body = cleanText(parsed.data.body, 1500);
        if (!body) return jsonResponse(400, { error: "Reply text cannot be empty." });

        const updated = await env.DB.prepare(
          "UPDATE replies SET body = ?, updated_at = ? WHERE id = ? RETURNING *"
        )
          .bind(body, nowIso, replyId)
          .first();
        if (!updated) return jsonResponse(404, { error: "Reply not found." });
        return jsonResponse(200, {
          reply: {
            id: Number(updated.id),
            threadId: Number(updated.thread_id),
            body: updated.body,
            author: updated.author,
            createdAt: updated.created_at,
            updatedAt: updated.updated_at
          }
        });
      }
      if (method === "DELETE") {
        const auth = await requireAuthenticatedWrite(request, env, nowMs);
        if (auth.errorResponse) return auth.errorResponse;
        const existing = await env.DB.prepare("SELECT id FROM replies WHERE id = ?").bind(replyId).first();
        if (!existing) return jsonResponse(404, { error: "Reply not found." });
        await env.DB.prepare("DELETE FROM replies WHERE id = ?").bind(replyId).run();
        return jsonResponse(200, { deleted: true, id: replyId });
      }
    }

    return jsonResponse(404, { error: "Endpoint not found." });
  } catch (error) {
    console.error(JSON.stringify({
      event: "comments_api_error",
      path: pathname,
      method,
      error: error instanceof Error ? error.message : String(error)
    }));
    return jsonResponse(500, { error: "Internal server error." });
  }
}
