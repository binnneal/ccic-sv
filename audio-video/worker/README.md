# CCIC-SV Comments Worker (Cloudflare Workers + D1)

This Worker powers **Comment & Comment-Viewing Mode** for the CCIC-SV Audio & Video Wiring Viewer.

- **Normal browsing** remains on GitHub Pages (`https://binnneal.github.io/ccic-sv/`).
- **Comment viewing & posting** runs on this Worker (`https://ccic-sv-comments.ccic-sv.workers.dev`), serving both the built Vite bundle (from `ASSETS` when deployed with Wrangler, or streamed with edge caching from `GITHUB_PAGES_URL` so GitHub Pages and the Comments host never drift) and `/api/comments/*` on the same origin so `HttpOnly; SameSite=Lax; Secure` session cookies work reliably across Chrome, Safari, iOS, and WeChat.
- **Viewing comments requires no passcode.**
- **Posting, replying, editing, and resolving** require unlocking once with the shared `TEAM_PASSCODE` secret (`DELETE` is disabled until dedicated admin auth is introduced).

## One-Time Cloudflare Setup

1. Create the D1 database and paste the returned UUID into `audio-video/worker/wrangler.jsonc` (`d1_databases[0].database_id`):
   ```bash
   npx wrangler d1 create ccic-sv-comments
   ```
2. Apply the schema remotely:
   ```bash
   npx wrangler d1 execute ccic-sv-comments --remote --file=audio-video/worker/schema.sql
   ```
3. Set the two runtime secrets (never commit these to Git):
   ```bash
   npx wrangler secret put TEAM_PASSCODE --config audio-video/worker/wrangler.jsonc
   npx wrangler secret put SESSION_SECRET --config audio-video/worker/wrangler.jsonc
   ```
   *(Generate a 32-byte hex `SESSION_SECRET` with `node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))'`.)*
4. Build the app and deploy:
   ```bash
   cd audio-video/app && npm run build
   cd ../worker && npx wrangler deploy
   ```
5. Record the deployed `https://ccic-sv-comments.<subdomain>.workers.dev` URL as the GitHub repository variable `VITE_COMMENTS_HOST_URL` so GitHub Pages hands off smoothly when users click **Comments**.
   *(For CI auto-deploy, also add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to GitHub repository secrets.)*

> **Observability pricing note:** Logs and 5% trace sampling are enabled in `wrangler.jsonc`. On paid plans, log/trace ingestion beyond included usage can incur charges (https://developers.cloudflare.com/observability/pricing/). On the Workers Free plan, free-tier limits cap usage automatically.
