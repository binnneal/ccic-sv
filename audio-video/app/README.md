# CCIC-SV Wiring Viewer

Web UI for browsing and locally editing the device inventory, logical signal-flow diagram, and provisional physical layout.

## Run locally

Requires **Node.js 22.5+ (Node 24 recommended)** for built-in `node:sqlite` used by the local comments dev server and Worker unit tests.

```sh
npm install
npm test
npm run validate
npm run dev
```

`npm run dev` starts the local editor and comments emulator at <http://127.0.0.1:4173> (loopback only, strict port). `npm run validate` checks the setup against the JSON Schema, validates IDs, zones, and connection endpoints, and checks logical and physical layout references and containment. `npm run build` creates a static site in `dist/`.

## Editing and publishing

Run `npm run dev` from this directory and keep it running while using the local editor. It binds exclusively to `127.0.0.1:4173`: device groups and ports can be created, duplicated, edited, batch-edited, renamed, or removed; physical placements, passive objects, and zones can be edited via the inspector, double-clicking zone labels, the right-click context menu, or dragging/nudging with **🔓 Move: Unlocked**; and logical node positions persist automatically. Changes are validated and saved atomically to the local JSON configuration files. The repository-status pill in the header shows configuration changes that have not been committed or submitted. The app never commits or pushes automatically; an explicit **Review config-only PR** action can submit only the approved configuration files to GitHub. If you opened the page in read-only mode before starting the server, reload it once the server is available.

To enable pull-request submission, create a fine-grained personal access token limited to this repository with **Contents: Read and write** and **Pull requests: Read and write** permissions. Keep the token out of source files and configuration. In the terminal where the local editor will run, enter it without echoing and start the editor:

```sh
printf 'Fine-grained PAT: '
read -s CCIC_GITHUB_TOKEN
printf '\n'
export CCIC_GITHUB_TOKEN
npm run dev
```

The local server reads the token from its environment; the browser never receives it. The PR preview shows the exact changed contents of the three approved configuration files and checks that neither the local files nor GitHub's base branch changed after preview.

The local Vite editor API is development-only. A built or hosted static site is read-only; it can display the committed configuration but cannot save edits.

## GitHub Pages & Collaborative Comments Host

The workflow in [.github/workflows/deploy-pages.yml](../../.github/workflows/deploy-pages.yml) runs tests and configuration validation, builds the static viewer, and deploys it when changes reach `main` (pull requests run checks and build without deploying). In the repository's **Settings → Pages**, set **Build and deployment → Source** to **GitHub Actions**. The live project site is <https://binnneal.github.io/ccic-sv/> (read-only; configuration edits and PR submission require the local editor).

For asynchronous team fact-checking, clicking **💬 Comments ↗** in the header hands off to the **Cloudflare Workers + D1** comments host (<https://ccic-sv-comments.ccic-sv.workers.dev>; see [worker/README.md](../worker/README.md) and [.github/workflows/deploy-comments-worker.yml](../../.github/workflows/deploy-comments-worker.yml)). The Worker proxies the latest GitHub Pages static bundle with strict CSP alongside `/api/comments/*` on the same origin. Viewing threads and pins requires no passcode; posting, replying, editing, and resolving require unlocking once with the shared `TEAM_PASSCODE` secret (`DELETE` is disabled with `405`). Clicking **Comments** or **×** returns directly to GitHub Pages.

In local development (`npm run dev`), the Vite server also exposes `/api/comments/*` over loopback backed by a gitignored local SQLite database (`.local-comments.sqlite` via `node:sqlite`). Set `CCIC_DEV_PASSCODE` in your shell before running `npm run dev` to test posting locally with a chosen passcode (otherwise an ephemeral dev passcode is printed to the terminal).

The setup, logical positions, and physical zones/passive objects/placements are kept separately in [ccic-sv-setup.json](../configuration/ccic-sv-setup.json), [logical-layout.json](../configuration/logical-layout.json), and [physical-layout.json](../configuration/physical-layout.json).

The physical floor plan uses a `51 ft × 82 ft` canvas built around the approximate `45 ft × 82 ft` sanctuary (`18 ft` Stage, `55 ft` Seating, and `9 ft` **Rear Foyer**) plus a `6 ft × 30 ft` exterior **Entrance Hall** zone on the audience-right side. The AV bench and device placements are provisional, not an as-built survey or code-compliance drawing. Unlock movement (`🔓 Move: Unlocked`) to rearrange devices, passive objects, or zones, or click **Reset layout** to restore the committed defaults.

The Physical view opens by default; tabs are ordered Physical, Logical, Device. All three views share consistent signal-domain checkboxes (`Audio`, `Video`). Physical and Device views also share search and Zone filters (selecting a Zone on the Physical floor plan automatically zooms in while leaving ~1/3 surrounding context). Clicking a single physical marker while Move is locked reveals its immediate upstream and downstream physical wiring, and both Physical and Logical canvases support one-hand mouse scroll-wheel zoom toward the cursor. The Device tab offers a viewport-fitted scrollable table with sticky headers, an independently scrollable inspector, and opt-in **Batch edit** selection. The Logical wiring view provides a flow-direction toggle (`Left to right` / `Top to bottom`), domain checkboxes, outer-header swimlanes (`Video`, `Stream`, `Audio`), signal-first cards, inline wire converter medallions, and signal tracing. Switching direction transposes the current node positions, and non-loop signal connections are validated to prevent backward flow. Device edits do not directly change connection topology; renaming an ID updates its connection endpoints and layout references.

Raw device/software configuration import is not included in this Phase 1 implementation. For full product goals, CUJs, and UI/data specifications, see [audio-video/specs](../specs/README.md).
