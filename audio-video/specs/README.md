# CCIC-SV Audio & Video Wiring System — Product Overview

**Status:** Phase 1 live (on-site fact-checking in progress)  
**Hosted Viewer:** <https://binnneal.github.io/ccic-sv/> (static, read-only via GitHub Pages)  
**Collaborative Comments Host:** <https://ccic-sv-comments.ccic-sv.workers.dev> (Cloudflare Workers + D1, entered via the header **Comments** toggle)

## 1. Product Goals

Build a data-driven configuration model, interactive web application, and lightweight team review workflow to document, inspect, fact-check, and maintain the CCIC-SV church audio and video setup.

- **Single source of truth:** Keep structured wiring topology, logical layout, and physical floor-plan data in human-readable JSON files committed to Git so changes to gear or routing update the UI automatically without manually redrawing diagrams.
- **Zero-backend public viewing:** Host a static, client-side viewer on **GitHub Pages** so any team member can inspect signal paths, channel patches, and physical gear locations directly in a browser with a clean, pin-free canvas.
- **Zero-GitHub-account team fact-checking:** Provide an on-demand **Cloudflare Workers + D1** comments host where coworkers can read pinned review threads without signing in and post, reply, edit, or resolve comments using the shared CCIC-SV team passcode.
- **Safe local authoring:** Provide a local-only editing mode from a maintainer's Git checkout that validates and saves configuration files directly, emulates the comments API locally with SQLite, surfaces unsubmitted repository diffs, and supports an explicit, config-only GitHub pull request workflow.
- **Reviewable history:** Validate schema and cross-references before rendering, saving, or merging so every change to devices, ports, connections, notes, and layouts has a clean, reviewable Git history.

### Project Walkthrough Video (3 Minutes)

Covers the project goals and approach. Recorded December 2026, so some screens look different in the current app; for the latest features, see the [1-Minute Tour](../README.md#1-minute-tour).

https://github.com/user-attachments/assets/61a7fc4a-a81d-48f9-96b4-56c8ef9ddacd

## 2. Hosting & Operating Modes

The application runs in three distinct operating modes from the same frontend codebase (`audio-video/app/`) plus the comments backend (`audio-video/worker/`):

| Mode | Where it runs | Capabilities | Data access |
| --- | --- | --- | --- |
| **Public Static Viewer** | **GitHub Pages** (<https://binnneal.github.io/ccic-sv/>) | Default host for normal browsing of Physical, Logical, Network, and Device views; filter, search, trace signals, reset layout defaults, show live open-comment count badge (`GET /api/comments/summary`), and hand off via a single-click **Comments** toggle when needed. | Read-only static bundle built from `main` via `.github/workflows/deploy-pages.yml` (runs tests, config validation, Vite build, and Pages deploy). |
| **Collaborative Comments Host** | **Cloudflare Workers + D1** (<https://ccic-sv-comments.ccic-sv.workers.dev>) *(used only in comment / comment-viewing mode)* | Serves the edge-cached GitHub Pages static bundle with strict CSP alongside `/api/comments/*` on the same origin for reliable cookies across Safari, iOS, Chrome, and WeChat. Viewing pins, threads, `?thread=<id>` links, and historical snapshots requires **no passcode**; posting, replying, editing, and resolving require the shared CCIC-SV team passcode (`DELETE` is disabled with `405`). Clicking **Comments** or **×** returns directly to GitHub Pages. | Public read-only `GET /api/comments/summary` & `GET /api/comments/threads`; passcode-gated `POST` / `PATCH` writes via `HttpOnly; Secure; SameSite=Lax` HMAC-signed session cookie + Synchronizer CSRF token + D1 rate limits, backed by D1 SQLite (`threads`, `replies`, `rate_limits`). |
| **Local Editor** | Maintainer's local machine (`127.0.0.1:4173` via `npm run dev`) | All viewer features plus CRUD for devices/ports, batch inventory edits, physical zone, passive-object & placement editing, logical DAG persistence, local diff inspection, explicit config-only PR creation, and local comment preview/testing. | Reads and writes only the repository's three configuration JSON files over loopback (`/api/config`, `/api/status`, `/api/config-pr*`) and runs the same comments handler locally against gitignored `.local-comments.sqlite` (`node:sqlite`). Never commits, pushes, or discards changes automatically. |

### System Architecture & Three-Mode Data Flow

```mermaid
flowchart TD
  repo["Git Repo (JSON Configs · App · Worker)"]

  subgraph publicPath["Public Static Viewer"]
    ci["GitHub Actions (test · validate · build)"]
    pages["GitHub Pages (Clean Browsing)"]
    ci --> pages
  end

  subgraph commentsPath["Collaborative Comments Host (Cloudflare)"]
    worker["Cloudflare Worker (Static Proxy + /api/comments/*)"]
    d1[("Cloudflare D1 (threads · replies · rate_limits)")]
    worker <--> d1
  end

  subgraph localPath["Local Editor (127.0.0.1)"]
    editor["Vite Dev Server (Config API + Local Comments API)"]
    localDb[("Local SQLite (.local-comments.sqlite)")]
    pr["Config-Only PR Helper"]
    editor <--> localDb
    editor -->|"submit"| pr
  end

  repo -->|"push main"| ci
  repo -->|"Worker API deploy"| worker
  pages -.->|"edge-cached static bundle"| worker
  pages <-->|"Comments toggle + count"| worker
  repo <--> editor
  pr -->|"config-only PR"| repo
```

## 3. Personas & Core Use Cases

| Persona | Primary Mode | Core Use Cases | Related CUJs |
| --- | --- | --- | --- |
| **AV Volunteer / Operator** | Public Viewer (GitHub Pages) | Trace audio and video signal paths during service setup or troubleshooting; locate equipment on the sanctuary floor plan (with on-demand immediate wiring); inspect channel patches and notes; follow Sunday service runbooks, scene transitions, and setup/shutdown/troubleshooting SOPs (Phase 2). | [CUJ-1](cujs.md#cuj-1-trace-and-inspect-signal-paths), [CUJ-2](cujs.md#cuj-2-locate-equipment-on-the-floor-plan), [CUJ-8](cujs.md#cuj-8-execute-a-sunday-service-runbook-and-scene-transitions), [CUJ-9](cujs.md#cuj-9-run-a-setup-shutdown-or-troubleshooting-sop) |
| **Technical Coworker / Reviewer** | Collaborative Comments Host (Cloudflare Workers + D1) | Review pinned fact-checking questions directly on Physical, Logical, Network, and Device views without a GitHub account or login; unlock once with the team passcode to pin new comments (including zone-relative floor spots), reply on existing threads, edit text, or resolve verified items. | [CUJ-7B](cujs.md#cuj-7b-view-pin-reply-and-resolve-collaborative-map-comments) |
| **AV System Maintainer** | Local Editor | Maintain physical inventory and ports (individually or in opt-in batch edit); update physical zones (including exterior zones), passive room/stage objects (e.g., Piano, Drum Set), and device placements; adjust logical DAG layout; author validated Roles, Scenes, Transitions, SOPs, and Runbooks (Phase 2); preview comments locally; save locally and submit validated config-only PRs. | [CUJ-3](cujs.md#cuj-3-browse-filter-and-batch-edit-device-inventory), [CUJ-4](cujs.md#cuj-4-create-duplicate-edit-rename-or-remove-devices-and-ports), [CUJ-5](cujs.md#cuj-5-maintain-physical-zones-passive-objects-and-placements), [CUJ-6](cujs.md#cuj-6-arrange-and-persist-logical-signal-flow-layout), [CUJ-7](cujs.md#cuj-7-save-locally-review-diff-and-submit-a-config-only-pr), [CUJ-10](cujs.md#cuj-10-author-validate-and-submit-sops-scenes-and-runbooks) |
| **PR Reviewer / CI** | GitHub Actions & PRs | Automatically validate JSON Schema, cross-references, layout containment, and DAG flow on every pull request; review clean, config-only JSON diffs before merging to `main` and deploying to GitHub Pages. | [Data Model & Validation](data-model.md#6-validation-atomicity-and-ci-contract), [CUJ-7](cujs.md#cuj-7-save-locally-review-diff-and-submit-a-config-only-pr) |

## 4. Design & Security Principles

- **Separation of topology, presentation, and review comments:** Equipment/routing (`ccic-sv-setup.json`), logical diagram layout (`logical-layout.json`), and physical floor plan (`physical-layout.json`) live in separate Git files, while collaborative review threads live in Cloudflare D1 decoupled from Git wiring JSON files.
- **Grouped inventory, not per-unit tracking:** Interchangeable units (e.g., multiple sanctuary TVs or adapters) are modeled as one physical device group with an optional positive `quantity`, not individual records.
- **Data is authoritative for installed gear:** The JSON configuration files are the source of truth for concrete equipment, ports, channels, routes, and notes; venue baseline assumptions live in [Site Baseline](../configuration/site-baseline.md), and active on-site fact-checking questions are tracked as live pinned comments in D1.
- **Comments Host & Cloudflare backend security boundaries:**
  - Viewing comments requires no authentication; every state-changing write (`POST` / `PATCH`) verifies an `HttpOnly; Secure; SameSite=Lax` HMAC-SHA256 `__Host-` session cookie (7-day expiration), a Synchronizer CSRF token (`X-CSRF-Token`), same-origin headers, parameterized D1 SQL, and D1-backed IP-hash rate limiting.
  - Permanent deletion (`DELETE`) is disabled in both the UI and Worker API (`405 Method Not Allowed`) until dedicated admin authentication is introduced; teams use **Resolve / Reopen** instead.
  - Runtime secrets (`TEAM_PASSCODE`, `SESSION_SECRET`) exist solely as encrypted Cloudflare Worker secrets (never in Git, client bundles, or `localStorage`).
  - The Worker serves proxied static assets with strict CSP (`frame-ancestors 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and an explicit CORS read allowlist (`https://binnneal.github.io`), with Workers Preview URLs disabled.
- **Strict local-editor and secret boundaries:**
  - The local editing API binds exclusively to `127.0.0.1` and may write only to the repository's allowlisted configuration files.
  - No passwords, stream keys, or GitHub tokens may appear in configuration files, browser-visible source, logs, or PR diffs.
  - Config-only PR submission uses a repository-scoped fine-grained Personal Access Token (**Contents: Read and write**, **Pull requests: Read and write**) read solely from the local server's environment (`CCIC_GITHUB_TOKEN`).
  - Only the three configuration JSON files may be included in an automated PR branch; application code and unrelated working-tree edits must never be staged, modified, or pushed.

## 5. Scope & Phase Boundaries

| Capability | Phase | Notes |
| --- | --- | --- |
| Static GitHub Pages viewer (Physical, Logical, Network, Device views) | Phase 1 | Live at <https://binnneal.github.io/ccic-sv/>; deployed automatically from `main` via GitHub Actions. |
| Schema, cross-reference, containment, and DAG validation (CLI + CI + UI) | Phase 1 | Blocks rendering and saving on invalid configuration. |
| Local editing (devices, ports, batch edits, zones, passive objects, placements, DAG layout) | Phase 1 | Loopback dev server only; atomic multi-file local saves. |
| Persistent local-diff banner & explicit config-only GitHub PR submission | Phase 1 | User-triggered only; excludes app code and unrelated changes. |
| Collaborative live map comments (Cloudflare Workers + D1 + dual-host toggle) | Phase 1 | Live at <https://ccic-sv-comments.ccic-sv.workers.dev>; open read, team-passcode writes (`POST`/`PATCH`), local SQLite dev parity. |
| Operational SOPs, Sunday Service Scenarios, Scene Transitions & Runbooks (`operations.json`) | Phase 2 | Domain requirements specified in [Operations Specification](operations-spec.md); zero-backend static viewer + local authoring & config-only PRs. |
| Read-only live equipment/software audit & GitHub PR sync | Phase 3A | Queries local gear/software (TF1, OBS, ProPresenter, Blackmagic) read-only to detect drift against committed JSON and propose validated config-only PRs; never writes to live hardware. |
| Optional live show control / cue recall | Phase 3B | Future opt-in local control built on audited Phase 3A bindings; never exposed on GitHub Pages. |

### Overall Program Plan

```mermaid
flowchart TD
  p1["Phase 1 (Live · Fact-Checking): Viewer, Local Editor & Cloudflare Comments"]
  p2["Phase 2 (Next): SOPs, Scenes, Transitions & Runbooks"]
  p3a["Phase 3A (Future): Read-Only Gear Audit & Drift PRs"]
  p3b["Phase 3B (Future): Opt-In Local Cue Control"]

  p1 --> p2 --> p3a --> p3b
```

## 6. Specification Index

- **[Critical User Journeys (CUJs)](cujs.md)** — End-to-end user workflows, guardrails, and acceptance criteria.
- **[Operations, SOPs & Scene Transitions](operations-spec.md)** — Phase 2 domain requirements for Roles, Scenes, Transitions, SOPs, Runbooks, and Phase 3A/3B roadmap.
- **[Detailed UI Specification](ui-spec.md)** — Layout, navigation, canvas gestures, view behaviors, inspector, and editing flows.
- **[Data Model & Validation Contract](data-model.md)** — Canonical file split, entity schemas, layout coordinate systems, validation rules, D1 comments schema, and CI gates.
- **[Comments Worker Architecture & Setup](../worker/README.md)** — Cloudflare Workers + D1 backend, static-asset proxy mode, secrets, and local SQLite dev parity.
- **[CCIC-SV Site Baseline](../configuration/site-baseline.md)** — Venue-specific starter inventory, provisional room dimensions, baseline signal routes, starter operational scenarios, and pending on-site confirmations.
