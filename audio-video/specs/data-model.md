# Data Model, Layouts & Validation Contract

This document defines the canonical configuration file split, entity schemas, layout coordinate systems, validation invariants, and CI/publishing contracts for the CCIC-SV Wiring System. Concrete site inventory, venue measurements, and pending on-site confirmations live separately in [Site Baseline](../configuration/site-baseline.md).

---

## 1. Configuration File Split

All maintained configuration lives in `audio-video/configuration/` and separates topology from view-specific layouts:

| File | Responsibility | Included in config-only PRs? |
| --- | --- | --- |
| `ccic-sv-setup.json` | Canonical site metadata, physical device groups, software/service endpoints, ports, signal connections, filter view presets, and optional ingestion provenance. | Yes |
| `logical-layout.json` | Logical DAG flow direction, diagram canvas size, and per-entity `(x, y)` positions. | Yes |
| `physical-layout.json` | Provisional room dimensions, coordinate metadata, assumptions, nested physical zones, optional passive room/stage objects (e.g., Piano, Drum Set), seating/aisle visuals, and physical device placements. | Yes |
| `tf1-patch.json` | Yamaha TF1 channel-by-channel Input (34) and Output (29) patch sheet joined with Dante StageBox (`Y002-aStageBox1`) and OBS Studio routing (`Scene "A07 chinese s"`). | No *(dedicated mixer patch file)* |
| `operations.json` *(Phase 2)* | Operator roles, service scenarios/scenes (key states & active signal paths), ordered scene transitions, standalone SOP checklists, and Sunday service runbooks. | Yes *(Phase 2)* |
| `setup.schema.json` | JSON Schema 2020-12 structural definition for `ccic-sv-setup.json`. | No (schema change is a code/spec PR) |
| `tf1-patch.schema.json` | JSON Schema 2020-12 structural definition for `tf1-patch.json`. | No (schema change is a code/spec PR) |
| `operations.schema.json` *(Phase 2)* | JSON Schema 2020-12 structural definition for `operations.json`. | No (schema change is a code/spec PR) |

### Configuration & Cross-Reference Architecture

```mermaid
flowchart TD
  setupSchema["setup.schema.json"]
  setup["ccic-sv-setup.json (Topology)"]
  logical["logical-layout.json"]
  physical["physical-layout.json"]
  ops["operations.json (Phase 2)"]
  opsSchema["operations.schema.json"]
  d1[("Cloudflare D1 (threads · replies)")]

  setupSchema -.->|"validates"| setup
  logical -->|"entity IDs"| setup
  physical -->|"physical IDs"| setup
  ops -->|"entity/port/conn IDs"| setup
  opsSchema -.->|"validates"| ops
  d1 -.->|"resilient anchors + commit SHA"| setup
  d1 -.->|"placements & zone spots"| physical
```

---

## 2. Canonical Topology Model (`ccic-sv-setup.json`)

Defined structurally by [setup.schema.json](../configuration/setup.schema.json) (JSON Schema 2020-12).

### 2.1 Site
- `site`: `{ id, name, zones[], deviceTypes?, notes? }`.
- `zones` defines the authoritative list of valid physical/external zone names referenced by devices and external services.
- `deviceTypes` (optional) records the customized/renamed list of valid physical device type slugs (`^[a-z0-9][a-z0-9_-]*$`). When omitted, starter default types apply; when present, every physical device's `category` must exist in `site.deviceTypes`.

### 2.2 Physical Device Groups (`devices[]`)
- Required fields: `id` (globally unique), `name`, `zone` (must exist in `site.zones`), `category` (valid non-empty slug `^[a-z0-9][a-z0-9_-]*$`, and present in `site.deviceTypes` when configured), `ports[]`.
- Optional fields: `model`, `image` (optional bundled product photo filename inside `audio-video/app/src/assets/devices/`, matching `^[a-z0-9][a-z0-9._-]*\.(webp|png|jpe?g)$`), `manualUrl` (optional HTTPS URL to the official English user manual PDF or manufacturer documentation page), `quantity` (positive integer ≥ 1 for interchangeable grouped units; omitted when unrecorded; never expand into per-unit IDs), `amplification` (`"active"` | `"passive"`, optional speaker/audio power classification indicating self-powered line-level vs. external-amplifier speaker-level equipment), `logicalOnly`, `summary` (optional concise operational callout overriding the auto-derived Logical card footer), `notes`.
- Starter default `category` values (matching UI labels 1:1): `computer` (**Computer**), `audio_input` (**Audio Input**), `camera` (**Camera**), `stage_box` (**Stage Box**), `audio_mixer` (**Audio Mixer**), `amplifier` (**Amplifier**), `speaker` (**Speaker**), `video_switcher` (**Video Switcher**), `display` (**Display**), `converter` (**Converter**), `network_switch` (**Network Switch**), `power` (**Power**). Maintainers can define new types or rename existing types in single-device or batch edit; renaming an existing type updates `site.deviceTypes` and every device using that type atomically.
- **Device duplication rule:** Replicating an existing device copies its metadata (`category`, `zone`, `model`, `image`, `manualUrl`, `quantity`, `amplification`, `logicalOnly`, `summary`, `notes`) and deep-copies its `ports[]` into an editable new-device draft with a unique `id` and incremented `name`; it must never copy `connections[]` or hosted `softwareEndpoints[]`.
- **Converter rule:** Inline `converter` devices use `"Inline"` directly as their canonical `zone` in the data model (with `"Inline"` included in `site.zones`), are referenced via `viaDeviceId` on logical connections to render clickable wire medallions (`↔`), and are excluded from `physical-layout.json` floor-plan placements.

### 2.3 Software & Service Endpoints (`softwareEndpoints[]`)
Stored separately from physical inventory so inventory counts, physical floor plans, and batch edits apply only to physical devices.
- Required fields: `id` (globally unique across both `devices` and `softwareEndpoints`), `name`, `kind` (`application` | `service`), `ports[]`.
- Optional: `summary` (optional concise operational callout for the Logical card), `notes`.
- **Application (`kind: "application"`):**
  - Must specify `hostDeviceId` referencing an existing physical device.
  - Every application port must specify `hostPortId` referencing an existing port on that host device.
  - Host relationships are structural bindings, never signal connections.
- **External Service (`kind: "service"`):**
  - Must specify `zone` (must exist in `site.zones`, e.g., `Cloud`).
  - Must **not** specify `hostDeviceId`.

### 2.4 Ports (`ports[]`)
Explicitly defined on each physical device and software endpoint:
- Required: `id` (unique within its parent entity), `label`, `direction` (`input` | `output` | `bidirectional`), `medium` (`analog` | `digital` | `ip`), `protocol`.
- Optional: `channel` (structured channel/bus identifier preserved as metadata, not buried only in display text), `hostPortId` (required on `application` ports), `notes`.
- Signal domains are defined on **connections**, not ports.

### 2.5 Connections (`connections[]`) & View Presets (`views[]`)
- **Connection:** Directed link from an output-capable port (`output` or `bidirectional`) to an input-capable port (`input` or `bidirectional`).
  - Required: `id` (unique), `from` (`<entityId>.<portId>`), `to` (`<entityId>.<portId>`), `domains[]` (non-empty unique subset of `audio`, `video`), `medium` (`analog` | `digital` | `ip`), `protocol`.
  - Optional: `viaDeviceId` (existing physical transport device such as an L2 network switch carrying the logical signal without appearing as an inline logical hop), `status` (`active` default, `muted`, `spare`, `planned`), `notes`.
  - Connections may terminate at either physical devices or software endpoints and may carry multiple domains (e.g., HDMI, NDI A/V, or RTMP tagged `audio`, `video`).
- **View presets (`views[]`):** Optional named filter presets (`id`, `label`, `domains[]`, `media[]`, optional `highlightDeviceIds[]`) stored with the configuration separately from layout metadata (e.g., **All signals**, **Audio + Video**, **Video Only**, **Audio Only**, **Over IP (NDI + Dante)**). The simplified UI toolbars expose **Domains** checkboxes (`Audio`, `Video`) rather than a separate preset dropdown.

### 2.6 Provenance Metadata (`ingestionMetadata`)
- Optional top-level metadata recording `sourceOfTruthPrecedence`, `sourcesProcessed`, `sourcesUnreadable`, and `pendingConfirmations`.
- When ingesting or manually updating configuration, preserve provenance and open confirmations rather than converting unresolved statements into verified facts.

---

## 3. Logical Layout Model (`logical-layout.json`)

- Fields: `layoutVersion`, `siteId`, `layoutType` (`"logical"`), `flowDirection` (`"left-to-right"` | `"top-to-bottom"`), `coordinateSystem` (`units: "diagram"`, `origin: "top-left"`, `xAxis: "right"`, `yAxis: "down"`), `canvas` (`{ width, height }`), `positions` (map of `<entityId>` → `{ x, y }`).
- **Entity coverage:** Positions may reference both physical `devices` and `softwareEndpoints`.
- **Swimlane & auto-layout placement:** Default logical auto-layout groups connected units into `Video`, `Stream`, and `Audio` swimlanes (assigning video-only sources whose outgoing paths exclusively feed `Stream` units to the `Stream` lane) and places off-diagram/disconnected units (e.g., `viaDeviceId` network switches and inline converters) in ranks with zero same-lane active cards so off-diagram records never shift active cards off-rail.
- **DAG flow invariant:** For every connection that does **not** participate in a directed cycle, the destination entity's position along the active flow axis (`x` for `left-to-right`, `y` for `top-to-bottom`) must advance strictly forward relative to the source entity. Backward edges are permitted solely for connections inside a directed cycle.

---

## 4. Physical Layout Model (`physical-layout.json`)

- Fields: `layoutVersion`, `siteId`, `status` (`"provisional"` or surveyed status), `coordinateSystem`, `canvas` (`{ width, height }`), `assumptions[]`, `zones[]` (nested physical zones), optional visual metadata (`aisles`, `seatingRows`), optional `passiveObjects[]`, and `placements[]` (array of physical marker records `{ id, deviceId, parentId, x, y, label?, note? }`).
- **Coordinate system:**
  - Units: feet (`ft`), kept explicit in metadata and UI forms.
  - Anchor & origin: Every zone, passive object, and placement uses its **center** as the anchor, expressed relative to its **parent zone's center** (`origin: "parent-center"`).
  - Axes: `+x` is right (audience-right while facing stage), `+y` is up (toward stage/front edge at top of diagram). Example: `(x: +2, y: -2)` is 2 ft right and 2 ft toward the rear/bottom of the parent.
- **Physical zone hierarchy (`zones[]`):**
  - Each zone defines `id`, `label`, `parentId` (`"canvas"` for root/top-level zones or another zone's `id`), `x`, `y`, `width`, `height`, and optional mapped site `zone`. Multiple top-level zones (such as `auditorium` and an exterior `entrance_hall`) may sit directly under `parentId: "canvas"` so sanctuary walls and seating stay decoupled from the full canvas rectangle.
  - Dimensions (`width`, `height`) must be strictly positive.
  - Non-root zones must reference a valid parent with no cycles, and their full bounding rectangle must stay completely contained within their parent's rectangle.
- **Passive physical objects (`passiveObjects[]`, optional):**
  - Represent non-AV room and stage fixtures (e.g., `Grand Piano`, `Drum Set`, `Pulpit / Lectern`, `Choir Risers`) that inform microphone and equipment placement without carrying signal ports or connections.
  - Stored solely in `physical-layout.json` (never in `ccic-sv-setup.json` `devices[]`), so adding or moving passive objects never alters wiring topology or active device inventory.
  - Required fields: `id` (unique within `passiveObjects[]`), `label`, `parentId` (valid physical zone `id`), `x`, `y` (parent-center-relative coordinates in `ft`), `width`, `height` (strictly positive numbers), and `shape` (`"rect"` | `"ellipse"` | `"piano"` | `"drums"`).
  - Optional fields: `preset` (starter template identifier such as `"grand_piano"`, `"upright_piano"`, `"drum_set"`, `"pulpit"`, `"choir"`, `"custom"`), `rotation` (degrees, finite number, defaults to `0`), and `notes`.
  - Each passive object's bounding box (accounting for `rotation` when set) must stay completely contained within its `parentId` zone.
- **Device placements (`placements[]`):**
  - Stored as a flat array so a grouped physical device in `ccic-sv-setup.json` (such as `Sanctuary TVs ×5`, `Main Speakers ×2`, or `Sanctuary Cameras ×2`) stays one grouped record in topology/Logical view while supporting either a single representative marker or multiple individual floor-plan markers across one or more zones.
  - Required fields per entry: `id` (unique across `placements[]`), `deviceId` (references a physical floor-plan device in `ccic-sv-setup.json` — never `softwareEndpoints`, `passiveObjects`, `Inline`/`Cloud`-zone entries, or devices with `logicalOnly: true`), `parentId` (valid physical zone `id`), and `x`, `y` (finite parent-center-relative coordinates contained inside `parentId`).
  - Optional fields: `label` (short per-marker label such as `"Front Left"`, `"Piano"`, `"Foyer"`), `note` (optional mounting/floor-plan note).
  - `device.quantity` acts as a soft progress guide in the UI (e.g., `2 of 5 placed`) rather than a hard placement-count constraint, so teams can place partial or individual units gradually—including on uncounted groups.
  - Physical placement never mutates wiring topology.

---

## 5. Operational SOPs, Scenes & Runbooks Model (`operations.json`) *(Phase 2 Target)*

Defined structurally by `operations.schema.json` (JSON Schema 2020-12) and cross-validated against `ccic-sv-setup.json`. See [Operations Specification](operations-spec.md) for domain requirements.

- **Top-level fields:** `operationsVersion`, `siteId` (must match `setup.site.id`), `status` (`"provisional"` | `"verified"`), `roles[]`, `scenes[]`, `transitions[]`, `sops[]`, and optional `pendingConfirmations[]`.
- **Roles (`roles[]`):**
  - Required: `id` (unique), `name` (e.g., `Sound`, `Video / Slides`, `Livestream`), optional `description` and `primaryEntityIds[]` (valid entity IDs in `ccic-sv-setup.json`).
- **Scenes (`scenes[]`) — key operational targets only (no full fader tables):**
  - Required: `id` (unique), `name`, `summary`.
  - Optional: `tags[]`, `connectionStates` (map of valid `connectionId` → `"active"` | `"muted"` | `"standby"`), `entityStates[]`, `warnings[]`.
  - Each `entityStates[]` entry binds to a real `entityId` (physical device or software endpoint) and specifies:
    - `entityId`, `roleId` (valid role `id`), `summary` (concise human intent)
    - Optional `preset` (e.g., TF1 scene name or OBS scene name, with optional `provisional: true`)
    - Optional `keyPorts[]` (`{ portId, state: "active" | "muted" | "monitor" | "standby", note? }`, where `portId` exists on `entityId`)
    - Optional `route` (`{ fromPortId, toPortId }`, both existing on `entityId` with compatible directions)
    - Optional `externalRef` (Phase 3A read-only audit hook mapping to a vendor scene/preset/route identifier)
- **Scene Transitions (`transitions[]`):**
  - Required: `id` (unique), `fromSceneId`, `toSceneId` (both valid `scenes[].id`, distinct), `steps[]` (ordered cue steps).
  - Each step specifies: `id` (unique within transition), `roleId` (valid role `id` or `"all"`), `action`, optional `verify`, optional `critical` (`boolean`), optional `entityId`, optional `portIds[]` (valid on `entityId`), optional `connectionIds[]` (valid `connections[].id`).
  - Transition state deltas are also computed deterministically from the difference between `fromSceneId` and `toSceneId` (`connectionStates` and `entityStates`).
- **SOPs & Service Runbooks (`sops[]`):**
  - Common fields: `id` (unique), `name`, `kind` (`"procedure"` | `"runbook"`), `summary`, optional `tags[]`.
  - When `kind === "procedure"`: requires `category` (`"setup"` | `"shutdown"` | `"troubleshooting"` | `"maintenance"`), optional `symptom` (for troubleshooting), and `sections[]` → `steps[]` (`id`, `roleId` or `"all"`, `action`, optional `verify`, optional `warning`, optional `entityIds[]`, optional `portIds[]`, optional `connectionIds[]`).
  - When `kind === "runbook"`: requires ordered `items[]` where each item references an existing operational artifact by `{ type: "procedure", sopId }`, `{ type: "scene", sceneId }`, or `{ type: "transition", transitionId }`, with optional `note`.

---

## 6. Validation, Atomicity, and CI Contract

### 6.1 Required Validation Checks
Validation runs via CLI (`npm run validate` in `audio-video/app/`), in CI, on UI load, and prior to every local save or PR submission. It must enforce both JSON Schema 2020-12 compliance and cross-reference integrity:

1. **Schema compliance:** `ccic-sv-setup.json` conforms strictly to `setup.schema.json`.
2. **Identifier uniqueness:** Global uniqueness across `devices[].id` and `softwareEndpoints[].id`; unique port IDs per entity; unique connection IDs; unique physical zone IDs; unique passive object IDs.
3. **Reference integrity:**
   - Every device `zone` and external service `zone` belongs to `site.zones`.
   - Every `application` `hostDeviceId` references an existing physical device, and each application port's `hostPortId` exists on that host device; `service` endpoints have no `hostDeviceId`.
   - Every connection `from`/`to` references an existing `entity.port` with compatible port direction, and any optional `viaDeviceId` references an existing physical device.
   - Every `views[].highlightDeviceIds` entry references an existing entity ID.
4. **Layout integrity:**
   - `logical-layout.json` references valid entity IDs and satisfies the non-loop forward-flow DAG rule for `flowDirection`.
   - `physical-layout.json` references valid physical device IDs only, has positive zone and passive-object dimensions, valid acyclic parent chains, complete parent-child zone containment, and passive objects and placements contained within their parent zones.

5. **Operational integrity *(Phase 2)*:**
   - `operations.json` conforms to `operations.schema.json`, matches `site.id`, and contains no dangling `roleId`, `sceneId`, `transitionId`, `sopId`, `entityId`, `portId`, or `connectionId` references.
   - `entityStates[].keyPorts[]` and `route` ports exist on the referenced `entityId`; transition `fromSceneId` and `toSceneId` are valid and distinct; runbook `items[]` reference existing procedures, scenes, or transitions without cycles.

### 6.2 Atomic Operations
- **Multi-file saves** (e.g., creating and placing a device, renaming an ID, or saving `operations.json`) validate the complete target state before writing and apply atomically from the user's perspective: either all affected files are written cleanly, or none are modified.
- **Device ID rename:** Atomically updates the device's `id`, all matching `connections[].from` / `connections[].to` / `connections[].viaDeviceId`, `softwareEndpoints[].hostDeviceId`, `views[].highlightDeviceIds`, `logical-layout.json` `positions`, all matching `deviceId` entries in `physical-layout.json` `placements[]`, and *(Phase 2)* all matching `entityId` / `primaryEntityIds` / `entityIds` references in `operations.json`.
- **Safe delete *(Phase 2 extension)*:** Deleting a device, port, or connection must also check and display dependent Scenes, Transitions, and SOPs in `operations.json` before confirmation.

### 6.3 CI, GitHub Pages & Comments Worker Deployment
- **Static viewer workflow:** [.github/workflows/deploy-pages.yml](../../.github/workflows/deploy-pages.yml)
  - **On pull requests to `main`:** Installs dependencies, runs unit tests (`npm test`), runs configuration validation (`npm run validate`), and verifies static build (`npm run build`) without deploying.
  - **On pushes to `main` (or manual `workflow_dispatch`):** Runs the full validation/test/build pipeline and deploys `audio-video/app/dist` to **GitHub Pages** (<https://binnneal.github.io/ccic-sv/>).
- **Comments Worker (`ccic-sv-comments`):** [audio-video/worker/](../worker/README.md) & [.github/workflows/deploy-comments-worker.yml](../../.github/workflows/deploy-comments-worker.yml)
  - Deployed to <https://ccic-sv-comments.ccic-sv.workers.dev> bound to Cloudflare D1 (`ccic-sv-comments`), with `TEAM_PASSCODE` and `SESSION_SECRET` stored exclusively as encrypted Cloudflare Worker secrets and Workers Preview URLs disabled.
  - When serving frontend assets without a bundled `ASSETS` override, `worker.js` streams and edge-caches the latest static build directly from `GITHUB_PAGES_URL` with strict security headers (CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`), keeping GitHub Pages and the Comments Host automatically in sync on every `main` deployment. Worker backend changes (`audio-video/worker/src/*`) deploy via Wrangler or Cloudflare API.

---

## 7. Future Extensibility (Phase 3A & Phase 3B)

- **Phase 3A — Read-only Live Audit & GitHub Sync:** Local adapters (e.g., Yamaha TF1, OBS Studio, ProPresenter, Blackmagic Videohub) read live console patches, software scenes, and switcher routes via `externalRef` hooks, diff them against committed `ccic-sv-setup.json` and `operations.json`, and produce validated, human-reviewed config-only PR proposals to GitHub—never writing to live equipment.
- **Phase 3B — Optional Live Control:** Future opt-in local show-control or preset recall layered strictly on top of audited Phase 3A bindings; never exposed in the public GitHub Pages viewer.

---

## 8. Collaborative Comments Data Model (Cloudflare D1 SQLite)

Collaborative review threads live in Cloudflare D1 (`audio-video/worker/schema.sql`), completely decoupled from the repository's wiring JSON files:

- **`threads` table:** `id` (`INTEGER PRIMARY KEY AUTOINCREMENT`), `view` (`physical` | `logical` | `device` | `general`), `target_type` (`placement` | `device` | `software` | `connection` | `zone` | `passive` | `spot` | `general`), `target_id`, `fallback_device_id` (allows re-placed Physical markers to fall back smoothly to their parent device group), `zone_id`, `x`, `y` (zone-relative `ft` using `physical-layout.json`'s `parent-center` coordinate system; disallowed on Logical view), `snapshot`, `body` (max 1500 chars), `author` (max 60 chars), `status` (`open` | `resolved`), `commit_sha` (7–40 hex build commit SHA for read-only historical replay from `raw.githubusercontent.com`), `config_hash`, `created_at`, `updated_at`, `resolved_at`, `resolved_by`.
- **`replies` table:** `id` (`INTEGER PRIMARY KEY AUTOINCREMENT`), `thread_id` (`REFERENCES threads(id) ON DELETE CASCADE`), `body` (max 1500 chars), `author` (max 60 chars), `created_at`, `updated_at`.
- **`rate_limits` table:** `key` (SHA-256 hash of `scope:ip`, never storing raw IP addresses), `count`, `reset_at` (epoch ms) for brute-force protection on passcode unlock and write throttling.
- **API & Auth contract (`/api/comments/*`):**
  - Public read-only: `GET /api/comments/summary`, `GET /api/comments/threads`, `GET /api/comments/auth/session`.
  - Passcode unlock / logout: `POST /api/comments/auth/unlock` (constant-time SHA-256 + `timingSafeEqual`, rate-limited, issues HMAC-SHA256 `HttpOnly` cookie with 7-day `exp` + Synchronizer CSRF claim), `POST /api/comments/auth/logout`.
  - Authenticated writes (require valid `HttpOnly` session cookie + matching `X-CSRF-Token` header + same-origin check): `POST /api/comments/threads`, `PATCH /api/comments/threads/:id`, `POST /api/comments/threads/:id/replies`, `PATCH /api/comments/replies/:id` (`DELETE` is intentionally disabled and returns `405`).
- **Local development parity:** In `npm run dev` (`audio-video/app/vite.config.js`), the exact same `handleCommentsApi()` handler runs over loopback against a gitignored local SQLite file (`audio-video/app/.local-comments.sqlite` via `node:sqlite`, configured via `CCIC_DEV_PASSCODE`), enabling offline testing and local comment preview before syncing or posting live.
