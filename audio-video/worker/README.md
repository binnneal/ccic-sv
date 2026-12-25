# CCIC-SV Comments Worker (Cloudflare Workers + D1)

This Worker powers **Comment & Comment-Viewing Mode** for the CCIC-SV Audio & Video Wiring Viewer.

- **Normal browsing** remains on GitHub Pages (<https://binnneal.github.io/ccic-sv/>).
- **Comment viewing & posting** runs on this Worker (<https://ccic-sv-comments.ccic-sv.workers.dev>), serving both the static viewer and `/api/comments/*` on the same origin so `HttpOnly; SameSite=Lax; Secure` session cookies work reliably across Chrome, Safari, iOS, and WeChat.
- **Viewing comments requires no passcode.**
- **Posting, replying, editing, and resolving** require unlocking once with the shared `TEAM_PASSCODE` secret (`DELETE` is disabled with `405` until dedicated admin auth is introduced).

## Static Asset Serving Modes

`src/worker.js` supports two ways of serving the frontend viewer:

1. **GitHub Pages edge-cached proxy (current production setup):** Deployed without an `ASSETS` binding (`worker.js` + `comments-api.js` only). Every `main` push deployed to GitHub Pages automatically streams through `GITHUB_PAGES_URL` with strict CSP and security headers, so GitHub Pages and the Comments host never drift.
2. **Bundled static `ASSETS` (via `wrangler.jsonc` / CI):** When deployed with `wrangler.jsonc`'s `assets` directory (`../app/dist`), `env.ASSETS` serves the Vite bundle built at deploy time (`VITE_HOST_ROLE=comments-worker`). Note that if `ASSETS` is bound, you must redeploy the Worker whenever frontend assets or config JSON change on `main` (e.g., via [.github/workflows/deploy-comments-worker.yml](../../.github/workflows/deploy-comments-worker.yml)).

## Local Development & Tests

You do **not** need Wrangler or Cloudflare credentials to develop or test the comments API locally (requires **Node.js 22.5+ / 24** for `node:sqlite`):

```bash
cd audio-video/app
npm test                                    # Runs Worker API + model unit tests (tests/comments-worker.test.js)
CCIC_DEV_PASSCODE=<dev-passcode> npm run dev  # Serves UI + /api/comments/* at http://127.0.0.1:4173 using .local-comments.sqlite
```

## Cloudflare Setup & Deployment (from repo root)

All commands below assume the repository root and pin `wrangler@4` with `--config audio-video/worker/wrangler.jsonc`:

1. Create the D1 database (already provisioned for CCIC-SV in `wrangler.jsonc` as `f0f09f43-8e88-4bb4-8783-7a66c2d68ab8`):
   ```bash
   npx --yes wrangler@4 d1 create ccic-sv-comments
   ```
2. Apply or migrate the schema remotely:
   ```bash
   npx --yes wrangler@4 d1 execute ccic-sv-comments --remote --config audio-video/worker/wrangler.jsonc --file=audio-video/worker/schema.sql
   ```
3. Set the two encrypted runtime secrets (never commit these to Git):
   ```bash
   npx --yes wrangler@4 secret put TEAM_PASSCODE --config audio-video/worker/wrangler.jsonc
   npx --yes wrangler@4 secret put SESSION_SECRET --config audio-video/worker/wrangler.jsonc
   ```
   *(Generate a 32-byte hex `SESSION_SECRET` with `node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))'`.)*
4. Deploy:
   - **Bundled-assets deploy (Wrangler):** Build the app with `VITE_HOST_ROLE=comments-worker`, then deploy:
     ```bash
     (cd audio-video/app && VITE_HOST_ROLE=comments-worker npm run build)
     npx --yes wrangler@4 deploy --config audio-video/worker/wrangler.jsonc
     ```
   - **CI auto-deploy:** Add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to GitHub repository secrets so [.github/workflows/deploy-comments-worker.yml](../../.github/workflows/deploy-comments-worker.yml) redeploys automatically on pushes to `main`.
   - Keep **Workers Preview URLs disabled** in Cloudflare production settings so unauthenticated preview hostnames are not exposed.
5. `audio-video/app/vite.config.js` defaults `VITE_COMMENTS_HOST_URL` to `https://ccic-sv-comments.ccic-sv.workers.dev`; override it via the GitHub repository variable `VITE_COMMENTS_HOST_URL` if moving to a custom domain or different account subdomain.

> **Observability pricing note:** Logs and 5% trace sampling are enabled in `wrangler.jsonc`. On paid plans, log/trace ingestion beyond included usage can incur charges (<https://developers.cloudflare.com/observability/pricing/>). On the Workers Free plan, free-tier limits cap usage automatically.
