# Data Model, Layouts & Validation Contract

This document defines the canonical configuration file split, entity schemas, layout coordinate systems, validation invariants, and CI/publishing contracts for the CCIC-SV Wiring System. Concrete site inventory, venue measurements, and pending on-site confirmations live separately in [Site Baseline](../configuration/site-baseline.md).

---

## 1. Configuration File Split

All maintained configuration lives in `audio-video/configuration/` and separates topology from view-specific layouts:

| File | Responsibility | Included in config-only PRs? |
| --- | --- | --- |
| `ccic-sv-setup.json` | Canonical site metadata, physical device groups, software/service endpoints, ports, signal connections, filter view presets, and optional ingestion provenance. | Yes |
| `logical-layout.json` | Logical DAG flow direction, diagram canvas size, and per-entity `(x, y)` positions. | Yes |
| `physical-layout.json` | Provisional room dimensions, coordinate metadata, assumptions, nested regions, seating/aisle visuals, and physical device placements. | Yes |
| `setup.schema.json` | JSON Schema 2020-12 structural definition for `ccic-sv-setup.json`. | No (schema change is a code/spec PR) |

---

## 2. Canonical Topology Model (`ccic-sv-setup.json`)

Defined structurally by [setup.schema.json](../configuration/setup.schema.json) (JSON Schema 2020-12).

### 2.1 Site
- `site`: `{ id, name, zones[], deviceTypes?, notes? }`.
- `zones` defines the authoritative list of valid physical/external zone names referenced by devices and external services.
- `deviceTypes` (optional) records the customized/renamed list of valid physical device type slugs (`^[a-z0-9][a-z0-9_-]*$`). When omitted, starter default types apply; when present, every physical device's `category` must exist in `site.deviceTypes`.

### 2.2 Physical Device Groups (`devices[]`)
- Required fields: `id` (globally unique), `name`, `zone` (must exist in `site.zones`), `category` (valid non-empty slug `^[a-z0-9][a-z0-9_-]*$`, and present in `site.deviceTypes` when configured), `ports[]`.
- Optional fields: `model`, `quantity` (positive integer ≥ 1 for interchangeable grouped units; omitted when unrecorded; never expand into per-unit IDs), `notes`.
- Starter default `category` values: `source`, `converter`, `mixer`, `stagebox`, `switcher`, `amplifier`, `speaker`, `network`, `streaming`, `display`. Maintainers can define new types or rename existing types in single-device or batch edit; renaming an existing type updates `site.deviceTypes` and every device using that type atomically.
- **Converter rule:** Every `converter` device has a derived logical location of **Inline**, independent of its physical `zone` and floor-plan placement.

### 2.3 Software & Service Endpoints (`softwareEndpoints[]`)
Stored separately from physical inventory so inventory counts, physical floor plans, and batch edits apply only to physical devices.
- Required fields: `id` (globally unique across both `devices` and `softwareEndpoints`), `name`, `kind` (`application` | `service`), `ports[]`.
- Optional: `notes`.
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
  - Required: `id` (unique), `from` (`<entityId>.<portId>`), `to` (`<entityId>.<portId>`), `domains[]` (non-empty unique subset of `audio`, `video`, `control`, `stream`), `medium` (`analog` | `digital` | `ip`), `protocol`.
  - Optional: `status` (`active` default, `muted`, `spare`, `planned`), `notes`.
  - Connections may terminate at either physical devices or software endpoints and may carry multiple domains (e.g., RTMP tagged `audio`, `video`, `stream`).
- **View presets (`views[]`):** Named filter presets (`id`, `label`, `domains[]`, `media[]`, optional `highlightDeviceIds[]`) stored with the configuration separately from layout metadata. Default starter presets include **All signals**, **Audio + Video**, **Audio only**, and **Video only**.

### 2.6 Provenance Metadata (`ingestionMetadata`)
- Optional top-level metadata recording `sourceOfTruthPrecedence`, `sourcesProcessed`, `sourcesUnreadable`, and `pendingConfirmations`.
- When ingesting or manually updating configuration, preserve provenance and open confirmations rather than converting unresolved statements into verified facts.

---

## 3. Logical Layout Model (`logical-layout.json`)

- Fields: `layoutVersion`, `siteId`, `layoutType` (`"logical"`), `flowDirection` (`"left-to-right"` | `"top-to-bottom"`), `coordinateSystem` (`units: "diagram"`, `origin: "top-left"`, `xAxis: "right"`, `yAxis: "down"`), `canvas` (`{ width, height }`), `positions` (map of `<entityId>` → `{ x, y }`).
- **Entity coverage:** Positions may reference both physical `devices` and `softwareEndpoints`.
- **DAG flow invariant:** For every connection that does **not** participate in a directed cycle, the destination entity's position along the active flow axis (`x` for `left-to-right`, `y` for `top-to-bottom`) must advance strictly forward relative to the source entity. Backward edges are permitted solely for connections inside a directed cycle.

---

## 4. Physical Layout Model (`physical-layout.json`)

- Fields: `layoutVersion`, `siteId`, `status` (`"provisional"` or surveyed status), `coordinateSystem`, `canvas` (`{ width, height }`), `assumptions[]`, `regions[]`, optional visual metadata (`aisles`, `seatingRows`), `placements` (map of `<physicalDeviceId>` → `{ parentId, x, y, note? }`).
- **Coordinate system:**
  - Units: feet (`ft`), kept explicit in metadata and UI forms.
  - Anchor & origin: Every region and placement uses its **center** as the anchor, expressed relative to its **parent region's center** (`origin: "parent-center"`).
  - Axes: `+x` is right (audience-right while facing stage), `+y` is up (toward stage/front edge at top of diagram). Example: `(x: +2, y: -2)` is 2 ft right and 2 ft toward the rear/bottom of the parent.
- **Region hierarchy (`regions[]`):**
  - Each region defines `id`, `label`, `parentId` (`"canvas"` for root or another region's `id`), `x`, `y`, `width`, `height`, and optional `zone`.
  - Dimensions (`width`, `height`) must be strictly positive.
  - Non-root regions must reference a valid parent with no cycles, and their full bounding rectangle must stay completely contained within their parent's rectangle.
- **Device placements (`placements`):**
  - May reference **physical `devices` only** (never `softwareEndpoints`).
  - Each placement's `parentId` must reference a valid region, and its coordinates must lie inside that parent region.
  - Physical placement never mutates wiring topology.

---

## 5. Validation, Atomicity, and CI Contract

### 5.1 Required Validation Checks
Validation runs via CLI (`npm run validate` in `audio-video/app/`), in CI, on UI load, and prior to every local save or PR submission. It must enforce both JSON Schema 2020-12 compliance and cross-reference integrity:

1. **Schema compliance:** `ccic-sv-setup.json` conforms strictly to `setup.schema.json`.
2. **Identifier uniqueness:** Global uniqueness across `devices[].id` and `softwareEndpoints[].id`; unique port IDs per entity; unique connection IDs; unique physical region IDs.
3. **Reference integrity:**
   - Every device `zone` and external service `zone` belongs to `site.zones`.
   - Every `application` `hostDeviceId` references an existing physical device, and each application port's `hostPortId` exists on that host device; `service` endpoints have no `hostDeviceId`.
   - Every connection `from`/`to` references an existing `entity.port` with compatible port direction.
   - Every `views[].highlightDeviceIds` entry references an existing entity ID.
4. **Layout integrity:**
   - `logical-layout.json` references valid entity IDs and satisfies the non-loop forward-flow DAG rule for `flowDirection`.
   - `physical-layout.json` references valid physical device IDs only, has positive region dimensions, valid acyclic parent chains, complete parent-child region containment, and placements contained within their parent regions.

### 5.2 Atomic Operations
- **Multi-file saves** (e.g., creating and placing a device, or renaming an ID) validate the complete target state before writing and apply atomically from the user's perspective: either all affected files are written cleanly, or none are modified.
- **Device ID rename:** Atomically updates the device's `id`, all matching `connections[].from` / `connections[].to`, `softwareEndpoints[].hostDeviceId`, `views[].highlightDeviceIds`, `logical-layout.json` `positions`, and `physical-layout.json` `placements`.

### 5.3 CI & GitHub Pages Deployment
- Workflow: [.github/workflows/deploy-pages.yml](../../.github/workflows/deploy-pages.yml)
- **On pull requests to `main`:** Installs dependencies, runs unit tests (`npm test`), runs configuration validation (`npm run validate`), and verifies static build (`npm run build`) without deploying.
- **On pushes to `main` (or manual `workflow_dispatch`):** Runs the full validation/test/build pipeline and deploys `audio-video/app/dist` to **GitHub Pages** (<https://binnneal.github.io/ccic-sv/>).

---

## 6. Future Extensibility (Post–Phase 1)

- Keep the canonical model extensible for future ingestion of raw configuration exports produced by audio consoles, video switchers, or streaming software.
- Future importers should translate raw exports into canonical JSON proposals and run the full validation suite before applying changes; Phase 1 does not implement device-specific importers.
