import { handleCommentsApi } from "./comments-api.js";

const DEFAULT_UPSTREAM_PAGES = "https://binnneal.github.io/ccic-sv/";
const SAFE_ASSET_PATH_RE = /^\/(?:index\.html|assets\/[A-Za-z0-9._-]{1,120})?$/;

const STRICT_APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https://raw.githubusercontent.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join("; ");

function withAppSecurityHeaders(response, extraHeaders = {}) {
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", STRICT_APP_CSP);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  for (const [k, v] of Object.entries(extraHeaders)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function fetchUpstreamStaticAsset(request, env) {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "GET, HEAD", "X-Content-Type-Options": "nosniff" }
    });
  }

  const reqUrl = new URL(request.url);
  if (!SAFE_ASSET_PATH_RE.test(reqUrl.pathname)) {
    return new Response("Not Found", {
      status: 404,
      headers: { "X-Content-Type-Options": "nosniff" }
    });
  }

  const base = String(env.GITHUB_PAGES_URL || DEFAULT_UPSTREAM_PAGES).replace(/\/+$/, "");
  const assetPath = reqUrl.pathname === "/" ? "/index.html" : reqUrl.pathname;
  const upstreamUrl = `${base}${assetPath}`;
  const isImmutableAsset = assetPath.startsWith("/assets/");

  const upstream = await fetch(upstreamUrl, {
    method,
    cf: {
      cacheEverything: true,
      cacheTtl: isImmutableAsset ? 86400 : 60
    }
  });

  if (!upstream.ok) {
    return new Response("Upstream asset unavailable", {
      status: upstream.status === 404 ? 404 : 502,
      headers: { "X-Content-Type-Options": "nosniff" }
    });
  }

  const contentType = upstream.headers.get("Content-Type") || (
    assetPath.endsWith(".js")
      ? "application/javascript; charset=utf-8"
      : assetPath.endsWith(".css")
        ? "text/css; charset=utf-8"
        : "text/html; charset=utf-8"
  );

  return withAppSecurityHeaders(upstream, {
    "Content-Type": contentType,
    "Cache-Control": isImmutableAsset ? "public, max-age=86400, immutable" : "public, max-age=60"
  });
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname.startsWith("/api/comments/")) {
        return await handleCommentsApi(request, env);
      }

      if (env.ASSETS) {
        const assetResponse = await env.ASSETS.fetch(request);
        return withAppSecurityHeaders(assetResponse);
      }

      return await fetchUpstreamStaticAsset(request, env);
    } catch (error) {
      console.error(JSON.stringify({
        event: "worker_unhandled_error",
        path: new URL(request.url).pathname,
        error: error instanceof Error ? error.message : String(error)
      }));
      return new Response(JSON.stringify({ error: "Internal server error." }), {
        status: 500,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Content-Type-Options": "nosniff"
        }
      });
    }
  }
};
