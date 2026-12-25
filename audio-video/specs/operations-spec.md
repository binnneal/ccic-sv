# Operational SOPs, Service Scenarios & Scene Transitions — Requirements Specification

**Status:** Phase 2 domain requirements (pre–UI specification)  
**Related Specs:** [Product Overview](README.md), [Critical User Journeys](cujs.md), [Data Model & Validation](data-model.md), [Site Baseline](../configuration/site-baseline.md)

> [!NOTE]
> This document specifies the **operational domain requirements** for SOPs, Sunday service scenarios, and scene transitions. Detailed UI layout, navigation, and interaction controls will be specified separately in [ui-spec.md](ui-spec.md) once these domain requirements are approved.

---

## 1. Objective & Problem Statement

The Phase 1 system answers **"what is connected and where is it located?"** (static topology and floor plan). During a live Sunday service, however, physical cables stay fixed while **operational states and volunteer actions change continuously** across service segments.

**Goal:** Enable CCIC-SV AV volunteers and maintainers to establish, validate, train on, and execute standardized operating procedures (SOPs), Sunday service scenarios, and scene transitions directly linked to the authoritative wiring model in `ccic-sv-setup.json`—reducing live service errors (missed unmutes, accidental livestream echo, wrong screen feeds) and accelerating new volunteer onboarding.

---

## 2. Phased Delivery Roadmap

Operational capabilities are explicitly phased so each milestone delivers immediate value without introducing premature backend or live-control risk:

| Phase | Capability | Mode & Boundary |
| --- | --- | --- |
| **Phase 1** *(Live · Fact-Checking)* | Static topology, Physical & Logical maps, Device inventory, local config editor, config-only PRs, and live collaborative map comments. | Static GitHub Pages viewer + Cloudflare Workers/D1 comments host + loopback local editor. |
| **Phase 2** *(This spec)* | **Human-executed SOPs, Scenes, Scene Transitions, and Sunday Service Runbooks** stored in `operations.json`, cross-validated against `ccic-sv-setup.json`. | Zero-backend static viewer (ephemeral browser checklist progress) + Local Editor authoring & config-only PRs. |
| **Phase 3A** *(Future)* | **Read-only live audit & GitHub sync:** Locally query installed hardware/software (e.g., Yamaha TF1, OBS Studio, ProPresenter, Blackmagic Videohub) to audit actual scenes, channel patches, and routes against committed config, surface drift, and generate validated config-only PR proposals to GitHub. | Loopback/local-network **read-only** audit only; **never** writes or triggers live changes on equipment. |
| **Phase 3B** *(Future)* | **Live show control:** Optional, explicitly gated cue triggering or preset recall built on top of audited Phase 3A bindings. | Strictly opt-in local control; never exposed from the public GitHub Pages viewer. |

---

## 3. Core Operational Building Blocks

All operational artifacts live in a dedicated configuration file (`audio-video/configuration/operations.json`) and reference canonical IDs (`entityId`, `portId`, `connectionId`) from `ccic-sv-setup.json`.

### Operational Building Blocks

```mermaid
flowchart TD
  topo["ccic-sv-setup.json"]
  roles["Roles (3 Stations)"]
  scenes["Scenes & Guardrails"]
  sops["Standalone SOPs"]
  trans["Scene Transitions"]
  runbook["Sunday Service Runbook"]

  topo --> scenes
  topo --> sops
  roles --> scenes
  roles --> sops
  scenes --> trans
  scenes --> runbook
  trans --> runbook
  sops --> runbook
```

### 3.1 Operator Roles (`roles[]`)
Defines the AV booth stations so both a service lead (all roles) and individual volunteers (filtered to one seat) can work from the same source of truth.

Starter CCIC-SV roles:
1. **`sound` — Sound:** Yamaha TF1 Digital Mixing Console, Dante StageBox, stage mics/instruments, amplifiers, and speakers.
2. **`slides` — Video / Slides:** ProPresenter PC & ProPresenter app, Blackmagic Switcher, Stage Laptop, Sanctuary TVs, and Stage Display / Confidence TV.
3. **`stream` — Livestream:** Sanctuary Cameras, Camera Switcher (4-Input), Live Streaming PC, OBS Studio (NDI + Magewell camera + Dante), and YouTube Studio.

Roles are configurable per site and optionally linked to primary `entityIds[]` they operate.

### 3.2 Scenarios / Scenes (`scenes[]`)
A **Scene** represents a named target operational state during a service (e.g., *Worship*, *Sermon — Slides*, *Sermon — Stage Laptop Video + Audio*).

- **Key-settings-only philosophy (anti-bloat rule):** A Scene records **high-level intent, scene/preset names, and key referenced ports/routes only**—never full 64-channel fader or EQ tables. This keeps authoring fast and sustainable for volunteer maintainers.
- **Required & structured elements of a Scene:**
  - `id`, `name`, `summary`, optional `tags[]` (e.g., `sunday`, `special`).
  - **Active vs. muted signal paths (`connectionStates`):** Identifies which existing `connections[]` from `ccic-sv-setup.json` are `active`, `muted`, or `standby` during this scene. Unspecified connections inherit their baseline topology status or remain contextual.
  - **Key entity target states (`entityStates[]`):** Per-device or per-software operational intent bound to a real `entityId`, specifying:
    - `roleId` (responsible station)
    - `preset` / `sceneName` (optional target preset on that gear, e.g., TF1 scene name or OBS scene name—kept draft/provisional until verified on site)
    - `summary` (plain-language operator target, e.g., *"Unmute vocal/band Dante channels; mute Stage Laptop USB CH 1/2"*)
    - `keyPorts[]` (optional focused list of `{ portId, state: "active" | "muted" | "monitor" | "standby", note? }` referencing real ports on `entityId`)
    - `route` (optional active switcher/input-to-output mapping referencing real `fromPortId` → `toPortId` on `entityId`, e.g., Blackmagic `in_slides → sdi_out` or `in_stage_display → sdi_out_stage_display`)
    - `externalRef` (optional Phase 3A hook identifying the vendor scene/route key for future read-only audit)
  - **Guardrails / Warnings (`warnings[]`):** High-visibility operator pitfalls for this scenario (e.g., mix-minus protection on the bidirectional Streaming PC ↔ TF1 audio path).

### 3.3 Scene Transitions (`transitions[]`)
A **Transition** captures what must change—and in what order—when moving from `fromSceneId` to `toSceneId`.

- **Automatic state delta:** Because every Scene declares structured `connectionStates` and `entityStates`, any pair `(Scene A → Scene B)` automatically produces a deterministic **computed diff** of:
  - Connections turning ON vs. OFF/muted
  - Key entity preset/scene switches (TF1, OBS, ProPresenter, Blackmagic)
  - Key ports changing state (`active` ↔ `muted`)
- **Explicit ordered cue steps (`steps[]`):** Where timing or sequence prevents audible/visual glitches, a Transition defines ordered steps (`order`, `roleId`, `action`, optional `entityId`, optional `portIds[]`, optional `connectionIds[]`, optional `verify`, optional `critical: boolean`).
  - Example (*Worship → Sermon*):
    1. `[sound]` Unmute speaker/pulpit mic and verify signal; mute worship vocal & band channels.
    2. `[slides]` Clear worship lyrics overlay and cue sermon title/slides in ProPresenter.
    3. `[stream]` Switch OBS Studio from Worship scene to Sermon scene.
    4. `[sound]` Verify clean Matrix 1/2 feed level into OBS.

### 3.4 SOPs & Service Runbooks (`sops[]`)
Uses one clean procedure model with two distinct `kind` values:

1. **Standalone SOPs (`kind: "procedure"`):**
   - Reusable, categorized checklists (`category`: `setup` | `shutdown` | `troubleshooting` | `maintenance`).
   - Organized into ordered `sections[]` → `steps[]`, where each step specifies `id`, `roleId` (or `"all"`), `action`, optional `verify`, optional `warning`, and optional references (`entityIds[]`, `portIds[]`, `connectionIds[]`) so volunteers can jump directly to the relevant component on the Physical or Logical maps.
   - Troubleshooting procedures include a `symptom` summary and ordered diagnostic checks following the real signal path.
2. **Sunday Service Runbooks (`kind: "runbook"`):**
   - Defines a repeatable end-to-end service sequence (e.g., *Standard Sunday Service*, *Communion Sunday*, *Guest Speaker with Video*).
   - Contains an ordered `items[]` timeline referencing existing **`procedure`** SOPs, **`scene`** snapshots, and **`transition`** cues (rather than copy-pasting checklist steps), with optional per-runbook notes.

---

## 4. Operational Guardrails & Validation Invariants

1. **Single source of truth with topology:** Every `entityId`, `portId`, `connectionId`, `roleId`, `sceneId`, `transitionId`, and `sopId` referenced in `operations.json` must resolve cleanly against `ccic-sv-setup.json` and `operations.json`. Broken references fail CLI (`npm run validate`), CI, UI load, and Local Editor saves.
2. **Atomic topology refactoring:**
   - Renaming a device ID updates all matching references in `operations.json` atomically alongside `ccic-sv-setup.json`, `logical-layout.json`, and `physical-layout.json`.
   - Deleting a device, port, or connection lists every dependent Scene, Transition, and SOP before confirmation—never silently leaving dangling operational steps.
3. **Zero-backend static execution (Phase 2):**
   - Volunteer checklist checkmarks and active runbook progress live strictly in browser session/local storage, can be reset with one click, and never write to Git or require a server.
4. **No unverified facts presented as confirmed:**
   - Draft or unverified vendor preset names (e.g., exact TF1 scene slot numbers or OBS scene names) must be marked provisional or tracked in `pendingConfirmations` until verified on site—or audited in Phase 3A.
5. **Secret & credential hygiene:**
   - `operations.json` must never contain stream keys, Wi-Fi passwords, router logins, YouTube credentials, or API tokens.
6. **Phase 3A strict read-only audit boundary:**
   - Future Phase 3A integrations must only read state from local gear/software, diff it against committed JSON, and produce human-reviewed config-only GitHub PRs; they must never auto-commit, auto-push, or mutate live Sunday equipment state.

---

## 5. Starter CCIC-SV Operational Scope (Phase 2 Seed)

### Starter Sunday Service Flow

```mermaid
flowchart TD
  s0["Pre-Service Setup SOP"] --> s1["Pre-Service / Countdown"]
  s1 --> s2["Worship / Praise"]
  s2 --> s3["Welcome & Announcements"]
  s3 --> s4["Sermon (ProPresenter Slides)"]
  s4 <--> s4b["Stage Laptop A/V (Mix-Minus Guardrail)"]
  s4 --> s5["Closing / Post-Service"]
  s5 --> s6["Post-Service Shutdown SOP"]
```

The initial CCIC-SV seed dataset (captured as provisional baseline in [site-baseline.md](../configuration/site-baseline.md) and later populated into `operations.json`) will cover:

- **3 Roles:** `sound` (Sound), `slides` (Video / Slides), `stream` (Livestream).
- **6 Core Sunday Scenes:**
  1. `pre_service` — **Pre-Service / Countdown**
  2. `worship` — **Worship / Praise**
  3. `announcements` — **Welcome & Announcements**
  4. `sermon_slides` — **Sermon (ProPresenter Slides)**
  5. `sermon_laptop_av` — **Sermon / Special Video (Stage Laptop A/V)** *(highlights mix-minus guardrail on Streaming PC USB CH 1/2 ↔ TF1 Matrix 1/2)*
  6. `closing` — **Closing / Post-Service**
- **Key Ordered Transitions:**
  - `pre_service → worship`
  - `worship → announcements`
  - `announcements → sermon_slides`
  - `sermon_slides ↔ sermon_laptop_av`
  - `sermon_slides → closing`
- **4 Standalone SOPs (`procedure`):**
  1. **Sunday Pre-Service Setup & Soundcheck** (`setup`)
  2. **Post-Service Shutdown** (`shutdown`)
  3. **Troubleshooting: Livestream Echo / Feedback** (`troubleshooting`)
  4. **Troubleshooting: No Stage Laptop Video on Sanctuary TVs or Stream** (`troubleshooting`)
- **1 Starter Runbook (`runbook`):**
  - **Standard Sunday Service** chaining Pre-Service Setup → Pre-Service → Worship → Announcements → Sermon → Closing → Post-Service Shutdown.

---

## 6. Next Step (Deferred Until Approval)

Once these domain requirements, CUJs ([cujs.md](cujs.md)), and data-model contracts ([data-model.md](data-model.md)) are confirmed, we will specify the UI presentation and workflows in [ui-spec.md](ui-spec.md) (such as a dedicated **Operations / SOPs** view, role filtering, interactive runbook/checklist mode, and optional **Scene overlay** on the Logical diagram).
