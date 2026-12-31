# CCIC-SV Audio & Video Wiring System — Product Overview

**Status:** Phase 1 live (on-site fact-checking in progress)  
**Viewer:** <https://binnneal.github.io/ccic-sv/> · **Comments:** <https://ccic-sv-comments.ccic-sv.workers.dev/?comments=open>

## 1. Product Goals

Keep one accurate, easy-to-browse record of the CCIC-SV sanctuary audio and video setup—and make it simple for both operators and maintainers to check and update.

- **Single source of truth:** Store gear, wiring, floor-plan placements, and diagram layouts in Git JSON files so edits update every view automatically without redrawing diagrams.
- **Easy public viewing:** Host a fast, read-only viewer on GitHub Pages with a clean canvas (no login, no comment clutter).
- **Lightweight team review:** Let coworkers read and post pinned fact-checking comments directly on the maps without a GitHub account.
- **Safe local editing:** Edit and validate locally, preview diffs, and submit config-only pull requests without touching app code.
- **Reviewable history:** Run automated validation on every change so Git history stays clean and trustworthy.

### Project Walkthrough Video (3 Minutes)

Covers the project goals and approach. Recorded December 2026, so some screens look different in the current app; for the latest features, see the [1-Minute Tour](../README.md#1-minute-tour).

https://github.com/user-attachments/assets/61a7fc4a-a81d-48f9-96b4-56c8ef9ddacd

## 2. Scope & Phase Boundaries

### Overall Program Plan

```mermaid
flowchart LR
  p1["<b>Phase 1 · Live</b><br/>Fact-checking in progress<br/>Map, Editor & Comments"]
  p2["<b>Phase 2 · Next</b><br/>Sunday SOPs, Scenes<br/>& Runbooks"]
  p3a["<b>Phase 3A · Future</b><br/>Read-only Gear Audit<br/>& Drift PRs"]
  p3b["<b>Phase 3B · Optional</b><br/>Local Show Control<br/>& Cue Recall"]

  p1 --> p2 --> p3a --> p3b

  classDef live fill:#e6f4ea,stroke:#1e8e3e,stroke-width:2px,color:#0d5524;
  classDef next fill:#e8f0fe,stroke:#1a73e8,stroke-width:2px,color:#174ea6;
  classDef future fill:#f1f3f4,stroke:#5f6368,stroke-width:1px,color:#3c4043;
  class p1 live;
  class p2 next;
  class p3a,p3b future;
```

| Phase | Status | What's Included |
| --- | --- | --- |
| **Phase 1** | **Live (fact-checking)** | Static viewer on GitHub Pages (Physical, Logical, Network, Device views); schema/DAG validation (CLI, CI, UI); loopback local editor with diff banner & config-only PRs; Cloudflare Workers + D1 collaborative comments (with local SQLite parity). |
| **Phase 2** | **Next** | Operational SOPs, Sunday service scenarios, scene transitions, and runbooks (`operations.json`). Specified in [Operations Specification](operations-spec.md); static viewer + local authoring. |
| **Phase 3A** | **Future** | Read-only audit of live gear/software (TF1, OBS, ProPresenter, Blackmagic) to detect drift against Git and propose config-only PRs. Never writes to live hardware. |
| **Phase 3B** | **Future (optional)** | Opt-in local show control and cue recall built on audited Phase 3A bindings. Never exposed on GitHub Pages. |

## 3. How It Works: Three Operating Modes

One frontend (`audio-video/app/`) runs in three modes, paired with the comments backend (`audio-video/worker/`):

| Mode | Where it runs | Best for | Access & data |
| --- | --- | --- | --- |
| **Public Viewer** | GitHub Pages (<https://binnneal.github.io/ccic-sv/>) | Everyday browsing, tracing signals, locating gear | Read-only static site; shows open-comment count badge |
| **Comments Host** | Cloudflare Workers + D1 (<https://ccic-sv-comments.ccic-sv.workers.dev>) | Fact-checking & review discussions | Open to read; team passcode to post, reply, edit, or resolve |
| **Local Editor** | Maintainer's machine (`127.0.0.1:4173`) | Updating gear, wiring & layouts | Loopback-only; edits the three allowlisted JSON files + local SQLite comments |

```mermaid
flowchart LR
  repo[("Git Repo<br/>Configs · App · Worker")]

  subgraph gh["GitHub Pages (Public Viewer)"]
    pages["Static Site<br/>(Physical · Logical · Network · Device)"]
  end

  subgraph cf["Cloudflare (Comments Host)"]
    worker["Worker Proxy<br/>+ /api/comments/*"]
    d1[("D1 Database<br/>(threads · replies)")]
    worker <--> d1
  end

  subgraph local["Maintainer Machine (127.0.0.1)"]
    editor["Local Editor<br/>(Vite Dev Server)"]
    sqlite[("Local SQLite<br/>comments preview")]
    editor <--> sqlite
  end

  repo -->|"Actions: test & deploy"| pages
  repo -->|"Worker deploy"| worker
  pages <-->|"Comments toggle & badge"| worker
  repo <-->|"edit & config-only PR"| editor
```

## 4. Personas & Core Use Cases

| Persona | Primary Mode | What They Do | Related CUJs |
| --- | --- | --- | --- |
| **AV Volunteer / Operator** | Public Viewer | Trace audio/video paths, locate gear on the floor plan, check channel patches, and (Phase 2) follow Sunday runbooks and SOPs. | [CUJ-1](cujs.md#cuj-1-trace-and-inspect-signal-paths), [CUJ-2](cujs.md#cuj-2-locate-equipment-on-the-floor-plan), [CUJ-8](cujs.md#cuj-8-execute-a-sunday-service-runbook-and-scene-transitions), [CUJ-9](cujs.md#cuj-9-run-a-setup-shutdown-or-troubleshooting-sop) |
| **Coworker / Reviewer** | Comments Host | Read pinned questions with no login; enter the team passcode once to pin comments, reply, edit, or resolve verified items. | [CUJ-7B](cujs.md#cuj-7b-view-pin-reply-and-resolve-collaborative-map-comments) |
| **AV System Maintainer** | Local Editor | Update devices, ports, zones, passive objects, placements, DAG layout, and (Phase 2) SOPs/runbooks; submit validated config-only PRs. | [CUJ-3](cujs.md#cuj-3-browse-filter-and-batch-edit-device-inventory), [CUJ-4](cujs.md#cuj-4-create-duplicate-edit-rename-or-remove-devices-and-ports), [CUJ-5](cujs.md#cuj-5-maintain-physical-zones-passive-objects-and-placements), [CUJ-6](cujs.md#cuj-6-arrange-and-persist-logical-signal-flow-layout), [CUJ-7](cujs.md#cuj-7-save-locally-review-diff-and-submit-a-config-only-pr), [CUJ-10](cujs.md#cuj-10-author-validate-and-submit-sops-scenes-and-runbooks) |
| **PR Reviewer / CI** | GitHub Actions & PRs | Validate JSON Schema, cross-references, containment, and DAG flow automatically; review clean config-only diffs before merge. | [Data Model & Validation](data-model.md#6-validation-atomicity-and-ci-contract), [CUJ-7](cujs.md#cuj-7-save-locally-review-diff-and-submit-a-config-only-pr) |

## 5. Design & Security Principles

### Data & Source of Truth
- **Separate topology, layout, and comments:** Gear/wiring (`ccic-sv-setup.json`), logical diagram layout (`logical-layout.json`), and floor-plan layout (`physical-layout.json`) live in separate Git files; review threads live in Cloudflare D1, decoupled from Git. (The Network tab layout is stored in `network-layout.json`.)
- **Grouped inventory:** Model interchangeable units (e.g., multiple sanctuary TVs or adapters) as one device group with a positive `quantity`, not per-unit records.
- **Git is authoritative for installed gear:** Venue assumptions live in [Site Baseline](../configuration/site-baseline.md), and active on-site questions live as pinned comments in D1.

### Comments Backend (Cloudflare Workers + D1)
- **Open read, gated write:** Reading threads needs no login. Writes (`POST` / `PATCH`) require a 7-day `HttpOnly; Secure; SameSite=Lax` HMAC-SHA256 `__Host-` session cookie, `X-CSRF-Token`, same-origin headers, parameterized SQL, and D1-backed IP-hash rate limits.
- **No permanent delete:** `DELETE` returns `405 Method Not Allowed` until dedicated admin auth exists; teams use **Resolve / Reopen**.
- **Secrets & headers:** `TEAM_PASSCODE` and `SESSION_SECRET` live only as encrypted Worker secrets. Static responses enforce strict CSP (`frame-ancestors 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, explicit read CORS (`https://binnneal.github.io`), and disabled Preview URLs.

### Local Editor & Secret Boundaries
- **Loopback only:** The editing API binds to `127.0.0.1` and writes only to the allowlisted configuration files (`ccic-sv-setup.json`, `logical-layout.json`, `physical-layout.json`). Local comment testing uses gitignored `.local-comments.sqlite`.
- **Config-only PRs:** Automated PR creation uses a repo-scoped fine-grained PAT (`CCIC_GITHUB_TOKEN`) kept solely in the local server's environment, and never stages app code or unrelated changes.
- **No secrets in Git:** Passwords, stream keys, passcodes, and tokens must never appear in config files, client bundles, logs, or PR diffs.

## 6. Specification Index

- **[Critical User Journeys (CUJs)](cujs.md)** — End-to-end user workflows, guardrails, and acceptance criteria.
- **[Operations, SOPs & Scene Transitions](operations-spec.md)** — Phase 2 domain requirements for Roles, Scenes, Transitions, SOPs, Runbooks, and Phase 3A/3B roadmap.
- **[Detailed UI Specification](ui-spec.md)** — Layout, navigation, canvas gestures, view behaviors, inspector, and editing flows.
- **[Data Model & Validation Contract](data-model.md)** — Canonical file split, entity schemas, layout coordinate systems, validation rules, D1 comments schema, and CI gates.
- **[Comments Worker Architecture & Setup](../worker/README.md)** — Cloudflare Workers + D1 backend, static-asset proxy mode, secrets, and local SQLite dev parity.
- **[CCIC-SV Site Baseline](../configuration/site-baseline.md)** — Venue-specific starter inventory, provisional room dimensions, baseline signal routes, starter operational scenarios, and pending on-site confirmations.
