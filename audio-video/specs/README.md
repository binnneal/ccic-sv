# CCIC-SV Audio & Video Wiring System — Product Overview

**Status:** Phase 1 specification  
**Hosted Viewer:** <https://binnneal.github.io/ccic-sv/> (static, read-only via GitHub Pages)

## 1. Product Goals

Build a data-driven configuration model and interactive web application to document, inspect, filter, and maintain the CCIC-SV church audio and video setup.

- **Single source of truth:** Keep structured wiring topology, logical layout, and physical floor-plan data in human-readable JSON files committed to Git so changes to gear or routing update the UI automatically without manually redrawing diagrams.
- **Zero-backend public viewing:** Host a static, client-side viewer on **GitHub Pages** so any team member can inspect signal paths, channel patches, and physical gear locations directly in a browser.
- **Safe local authoring:** Provide a local-only editing mode from a maintainer's Git checkout that validates and saves configuration files directly, surfaces unsubmitted repository diffs, and supports an explicit, config-only GitHub pull request workflow.
- **Reviewable history:** Validate schema and cross-references before rendering, saving, or merging so every change to devices, ports, connections, notes, and layouts has a clean, reviewable Git history.

## 2. Hosting & Operating Modes

The application runs in two distinct modes from the same codebase (`audio-video/app/`):

| Mode | Where it runs | Capabilities | Data access |
| --- | --- | --- | --- |
| **Public Static Viewer** | **GitHub Pages** (<https://binnneal.github.io/ccic-sv/>) | Default host for normal browsing of Physical, Logical, and Device views; filter, search, trace signals, export layout JSON, reset defaults, and jump into Comment Mode on Cloudflare Workers when needed. | Read-only static bundle built from `main` via `.github/workflows/deploy-pages.yml` (runs tests, config validation, Vite build, and Pages deploy). |
| **Collaborative Comments Host** | **Cloudflare Workers + D1** *(used only when viewing or posting comments)* | Serves the same static viewer alongside `/api/comments/*` on the same origin for reliable cookies across Safari, iOS, Chrome, and WeChat. Viewing pins & threads requires **no passcode**; posting, replying, editing, deleting, or resolving requires the shared CCIC-SV team passcode. | Public read-only `GET /api/comments/threads`; passcode-gated writes via `HttpOnly` HMAC-signed session cookie + CSRF token backed by D1 SQLite. |
| **Local Editor** | Maintainer's local machine (`127.0.0.1` via `npm run dev`) | All viewer features plus CRUD for devices/ports, batch inventory edits, physical zone, passive-object & placement editing, logical DAG persistence, local diff inspection, and explicit config-only PR creation. | Reads and writes only the repository's three configuration JSON files over loopback. Never commits, pushes, or discards changes automatically. |

### System Architecture & Dual-Mode Data Flow

```mermaid
flowchart TD
  repo["Git Repo (JSON Configs + App)"]

  subgraph publicPath["Public Viewer (Read-Only)"]
    ci["GitHub Actions (test · validate · build)"]
    pages["GitHub Pages Viewer"]
    ci --> pages
  end

  subgraph localPath["Local Editor (127.0.0.1)"]
    editor["Local Editor + API"]
    pr["Config-Only PR Helper"]
    editor -- "submit" --> pr
  end

  repo -- "push main" --> ci
  repo <--> editor
  pr -- "PR" --> repo
```

## 3. Personas & Core Use Cases

| Persona | Primary Mode | Core Use Cases | Related CUJs |
| --- | --- | --- | --- |
| **AV Volunteer / Operator** | Public Viewer (GitHub Pages) | Trace audio and video signal paths during service setup or troubleshooting; locate equipment on the sanctuary floor plan (with on-demand immediate wiring); inspect channel patches and notes; follow Sunday service runbooks, scene transitions, and setup/shutdown/troubleshooting SOPs (Phase 2). | [CUJ-1](cujs.md#cuj-1-trace-and-inspect-signal-paths), [CUJ-2](cujs.md#cuj-2-locate-equipment-on-the-floor-plan), [CUJ-8](cujs.md#cuj-8-execute-a-sunday-service-runbook-and-scene-transitions), [CUJ-9](cujs.md#cuj-9-run-a-setup-shutdown-or-troubleshooting-sop) |
| **AV System Maintainer** | Local Editor | Maintain physical inventory and ports (individually or in opt-in batch edit); update physical zones (including exterior zones), passive room/stage objects (e.g., Piano, Drum Set), and device placements; adjust logical DAG layout; author validated Roles, Scenes, Transitions, SOPs, and Runbooks (Phase 2); save locally and submit validated config-only PRs. | [CUJ-3](cujs.md#cuj-3-browse-filter-and-batch-edit-device-inventory), [CUJ-4](cujs.md#cuj-4-create-duplicate-edit-rename-or-remove-devices-and-ports), [CUJ-5](cujs.md#cuj-5-maintain-physical-zones-passive-objects-and-placements), [CUJ-6](cujs.md#cuj-6-arrange-and-persist-logical-signal-flow-layout), [CUJ-7](cujs.md#cuj-7-save-locally-review-diff-and-submit-a-config-only-pr), [CUJ-10](cujs.md#cuj-10-author-validate-and-submit-sops-scenes-and-runbooks) |
| **PR Reviewer / CI** | GitHub Actions & PRs | Automatically validate JSON Schema, cross-references, layout containment, and DAG flow on every pull request; review clean, config-only JSON diffs before merging to `main` and deploying to GitHub Pages. | [Data Model & Validation](data-model.md#6-validation-atomicity-and-ci-contract), [CUJ-7](cujs.md#cuj-7-save-locally-review-diff-and-submit-a-config-only-pr) |

## 4. Design & Security Principles

- **Separation of topology and presentation:** Equipment/routing (`ccic-sv-setup.json`), logical diagram layout (`logical-layout.json`), and physical floor plan (`physical-layout.json`) are stored in separate files so layout adjustments never mutate wiring topology.
- **Grouped inventory, not per-unit tracking:** Interchangeable units (e.g., multiple sanctuary TVs or adapters) are modeled as one physical device group with an optional positive `quantity`, not individual records.
- **Data is authoritative for installed gear:** The JSON configuration files are the source of truth for concrete equipment, ports, channels, routes, and notes; venue baseline assumptions and open confirmations live separately in [Site Baseline](../configuration/site-baseline.md).
- **Strict local-editor and secret boundaries:**
  - The local editing API binds exclusively to `127.0.0.1` and may write only to the repository's allowlisted configuration files.
  - No passwords, stream keys, or GitHub tokens may appear in configuration files, browser-visible source, logs, or PR diffs.
  - Config-only PR submission uses a repository-scoped fine-grained Personal Access Token (**Contents: Read and write**, **Pull requests: Read and write**) read solely from the local server's environment (`CCIC_GITHUB_TOKEN`).
  - Only the three configuration JSON files may be included in an automated PR branch; application code and unrelated working-tree edits must never be staged, modified, or pushed.

## 5. Scope & Phase Boundaries

| Capability | Phase | Notes |
| --- | --- | --- |
| Static GitHub Pages viewer (Physical, Logical, Device views) | Phase 1 | Deployed automatically from `main` via GitHub Actions. |
| Schema, cross-reference, containment, and DAG validation (CLI + CI + UI) | Phase 1 | Blocks rendering and saving on invalid configuration. |
| Local editing (devices, ports, batch edits, zones, passive objects, placements, DAG layout) | Phase 1 | Loopback dev server only; atomic multi-file local saves. |
| Persistent local-diff banner & explicit config-only GitHub PR submission | Phase 1 | User-triggered only; excludes app code and unrelated changes. |
| Operational SOPs, Sunday Service Scenarios, Scene Transitions & Runbooks (`operations.json`) | Phase 2 | Domain requirements specified in [Operations Specification](operations-spec.md); zero-backend static viewer + local authoring & config-only PRs. |
| Read-only live equipment/software audit & GitHub PR sync | Phase 3A | Queries local gear/software (TF1, OBS, ProPresenter, Blackmagic) read-only to detect drift against committed JSON and propose validated config-only PRs; never writes to live hardware. |
| Optional live show control / cue recall | Phase 3B | Future opt-in local control built on audited Phase 3A bindings; never exposed on GitHub Pages. |

### Overall Program Plan

```mermaid
flowchart TD
  p1["Phase 1 (Done): Wiring Viewer, Local Editor & PRs"]
  p2["Phase 2 (Next): SOPs, Scenes, Transitions & Runbooks"]
  p3a["Phase 3A (Future): Read-Only Gear Audit & Drift PRs"]
  p3b["Phase 3B (Future): Opt-In Local Cue Control"]

  p1 --> p2 --> p3a --> p3b
```

## 6. Specification Index

- **[Critical User Journeys (CUJs)](cujs.md)** — End-to-end user workflows, guardrails, and acceptance criteria.
- **[Operations, SOPs & Scene Transitions](operations-spec.md)** — Phase 2 domain requirements for Roles, Scenes, Transitions, SOPs, Runbooks, and Phase 3A/3B roadmap.
- **[Detailed UI Specification](ui-spec.md)** — Layout, navigation, canvas gestures, view behaviors, inspector, and editing flows.
- **[Data Model & Validation Contract](data-model.md)** — Canonical file split, entity schemas, layout coordinate systems, validation rules, and CI gates.
- **[CCIC-SV Site Baseline](../configuration/site-baseline.md)** — Venue-specific starter inventory, provisional room dimensions, baseline signal routes, starter operational scenarios, and pending on-site confirmations.
