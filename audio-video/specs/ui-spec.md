# Detailed UI & Interaction Specification

This document is the single canonical reference for UI layout, visual styling, gestures, keyboard shortcuts, views, inspection, and editing interactions in `audio-video/app/`. For end-to-end flows and acceptance criteria, see [CUJs](cujs.md); for underlying data rules, see [Data Model & Validation](data-model.md).

---

## 1. App Shell, Navigation & Layout Density

- **Top-level navigation tabs:** Ordered **Physical**, **Logical**, **Device**. On a fresh page load, **Physical** is selected by default.
- **Compact application header:**
  - Holds primary tabs, viewer/editor mode awareness, and the persistent repository-change status indicator (in Local Editor mode).
  - No duplicate page-level hero banners or redundant footer banners.
- **Shared compact filter toolbar:** Consistent compact styling across all three views, with inline clear/reset controls so the header and filter bar do not push the active canvas or table far below the top of the viewport.
- **Whitespace & readability:** Target approximately 25% lower page-level outer gutters and unused whitespace compared to the initial starter layout (responsive to viewport size). Use reclaimed space to keep table rows, device labels, and inspector fields comfortably readable—never shrink fonts or interactive hit targets to reduce spacing.
- **Collapsible right-side inspector:** Available in every view with a clearly labeled hide/restore toggle that preserves the current selection when collapsed.

---

## 2. Shared Canvas Interaction Model (Physical & Logical)

Both the **Physical** and **Logical** canvases share one consistent gesture, keyboard, and selection model.

### 2.1 Zoom, Pan & Node Movement Controls

| Action | Mouse / Trackpad | Keyboard (when canvas focused) | On-screen alternative |
| --- | --- | --- | --- |
| **Zoom in / out** | `Ctrl`/`Cmd` + wheel (around pointer); trackpad pinch | `+` / `=` (zoom in), `-` (zoom out) | Zoom in / Zoom out buttons |
| **Reset zoom (100%)** | — | `0` | Reset / 100% button |
| **Fit to view** | — | `F` | Fit to View button |
| **Pan canvas** | Ordinary wheel / trackpad scroll; `Space` + drag | Arrow keys (default mode) | — |
| **Move selected node** | Drag node (axis-constrained in Logical; free in Physical) | Arrow keys while **Move node** is active for a selected device | — |

- **Discoverable tips:** Display concise interaction tips directly adjacent to the canvas (no full-width banner), adapting the zoom modifier label (`Cmd` vs. `Ctrl`) to the user's platform while letting toolbar buttons surface Reset and Fit.
- **Move-node axis rules:**
  - **Logical view:** Dragging and arrow-key movement are restricted to the cross-flow axis (vertical in left-to-right flow; horizontal in top-to-bottom flow) and must never reverse non-loop signal direction.
  - **Physical view:** Dragging and arrow-key movement operate freely on both axes within layout validation rules.

### 2.2 Selection, Marquee & Tooltips

- **Single click:** Selects a device, software endpoint, connection, or physical region and updates the right-side inspector.
- **Shift-click:** Adds or removes individual objects from the active selection.
- **Shift-drag marquee:** Selects all enclosed object centers on either canvas (plus logical connections intersecting the marquee).
- **Hover tooltips:** Show device, port, region, placement, and connection notes on hover wherever an object is rendered; tooltips supplement, never replace, the full inspector.

---

## 3. Physical View (`Physical` tab)

### 3.1 Canvas Rendering
- Displays **physical device groups only** (never software/service endpoints) inside nested rectangular regions loaded from `physical-layout.json`.
- **Map caption:** Retain provisional room dimensions, orientation (stage/front at top, rear wall at bottom), and provisional status in a compact map caption rather than a large room-model banner.
- **Shared equipment filters:** Uses the same search, device type, and location/zone filters as the **Device** inventory tab; filters narrow both floor-plan markers and the equipment list, persist when switching between **Physical** and **Device**, and reset via **Clear filters**.
- **Converter markers:** Devices with category `converter` retain their actual physical placement but render as smaller, muted markers without prominent text labels, while preserving comfortable selection, inspection, and drag/move hit targets.

### 3.2 Placement Context Menu & Workflow (Local Editor)
- **Trigger:** Right-click an empty canvas location (suppressing the browser default context menu only inside the canvas) or press the context-menu key / `Shift+F10`.
- **Menu action:** **Place device here** opens a searchable picker of existing physical device groups plus a **Create new device** action.
- **Moving or placing an existing device:**
  - Converts the clicked canvas point into coordinates relative to the center of the most specific containing parent region by default.
  - If the chosen device is already placed on the map, highlight its existing marker while identifying/selecting it, then preview the proposed destination region and parent-relative coordinates (`x`, `y`, units, +x right / +y up convention) before confirmation.
  - Confirmation moves the existing placement record (never creating a duplicate device or marker), or creates the device's first placement if previously unplaced.
- **Creating a new device from the map:** Opens the device creation form (stable ID, name, category, zone, optional model, grouped quantity, notes, explicit ports); saves the new device record and its physical placement atomically without inventing ports or connections.

### 3.3 Nested Region Authoring (Local Editor)
- Provide **Add region** and **Edit region** actions, plus **Add child region** when a region is selected.
- Form fields: label, parent region, center-relative `x` and `y`, `width`, and `height`.
- Explicitly display units (e.g., `ft`) and the parent-center coordinate convention (`+x` right, `+y` up) prior to save.
- Validate the full nested layout before saving; reject non-positive dimensions, invalid/cyclic parents, parent overflow, or edits that leave child regions or device placements outside their parent. Keep the user's draft open with an actionable error on failure.

---

## 4. Logical View (`Logical` tab)

### 4.1 Signal Filters & Presets
- **Default preset:** **All signals** (`audio`, `video`, `control`, `stream`).
- **Quick presets:** **Audio + Video**, **Audio only**, **Video only** (plus any additional configured presets in `views`).
- **Combinable filters:**
  - Domain checkboxes/toggles (matches any connection tagged with at least one selected domain).
  - Medium filter (`analog`, `digital`, `ip`).
  - Protocol filter (`HDMI`, `SDI`, `NDI`, `Dante`, `Analog Audio`, `RTMP`, etc.).
  - Toggle to show/hide unconnected devices on demand.

### 4.2 DAG Flow & Transposition
- **Direction toggle:** Switch between **Left to right** (default) and **Top to bottom**.
- **Layer derivation:** Compute flow ranks strictly from signal connection topology, independent of physical zones and non-signal software host links.
- **Transposition:** Switching direction transposes existing node positions to preserve manual spacing and persists the chosen direction and matching canvas dimensions in `logical-layout.json`.
- **Cycle exception:** Backward signal arrows are allowed only for connections belonging to a directed cycle; identify and visually route loop connections distinctly from normal forward edges.

### 4.3 Node & Protocol Visual Language
- **Software endpoints:** Render `application` and `service` endpoints as visually distinct nodes alongside physical devices. Render application-to-host relationships as separate, non-signal links.
- **Converters:** Render every `converter` device as a compact circular inline node (logical location: **Inline**, regardless of physical zone). Connect input- and output-side edges directly to the circular node while preserving each connection's own protocol styling so signal-type conversions remain immediately readable. Full name, ports, and physical zone remain visible in the inspector.
- **Protocol styling & legend:** Visually differentiate `HDMI`, `SDI`, `NDI`, `Dante`, and `Analog Audio` through distinct colors, line styles, badges, and a visible legend, with a clean fallback style for additional protocols (e.g., `RTMP`, `USB Audio`).

### 4.4 Layout Export & Reset
- Both Logical and Physical views offer **Export layout JSON** (for normal Git commits) and **Reset to defaults** (restoring committed layout metadata without affecting wiring topology).

---

## 5. Device Inventory View (`Device` tab)

- **Scope:** Lists **physical device groups only** (one row per group, displaying grouped `quantity` rather than per-unit rows).
- **Table & filters:** Sortable multi-column table with search, device type/category, and location/zone filters. On a fresh session, search is empty and filters default to **All**; filters synchronize with the **Physical** view and reset via **Clear filters**.
- **Multi-selection (Local Editor):**
  - Row checkboxes, a **Select visible** control, and **Shift-click** range selection following the current sorted and filtered order.
  - Selection summary badge displaying total selected count and how many selected groups are currently hidden outside the active filter.
- **Batch editing (Local Editor):**
  - Supports updating shared fields (initially **category** and **zone/location**).
  - Blank / "leave unchanged" inputs preserve each selected group's existing value.
  - Never modifies IDs, names, ports, quantities, connections, software endpoints, or layout placements.
  - Validates and saves atomically as one local write; clears selection only after a successful save.

---

## 6. Right-Side Property Inspector

- **Single-object inspection:**
  - **Physical device:** ID, name, category, physical zone, logical location (`Inline` for converters), model, quantity, notes, explicit ports (with structured channel/bus labels and notes), physical placement summary, upstream/downstream signal-trace controls, and **Edit** / **Delete** triggers (in Local Editor).
  - **Software endpoint:** ID, name, kind (`application` or `service`), ports, notes; applications display `hostDeviceId` and per-port `hostPortId` bindings; services are explicitly marked external with their zone.
  - **Connection:** Source/destination `entity.port`, domains, medium, protocol, status, and operational notes.
  - **Physical region:** Label, parent region, center-relative `x`/`y`, `width`, `height`, units, zone, notes, and **Edit region** / **Add child region** triggers (in Local Editor).
- **Multi-object (marquee / Shift-click) inspection:** Displays a concise property summary for every selected object (e.g., endpoints/protocol for connections, parent/coordinates/dimensions for regions, category/zone for devices).

---

## 7. Local Editing, Validation, Diff Status & PR Submission UI

- **Read-only hosted mode (GitHub Pages):** Hides or disables write/PR actions cleanly so static visitors never encounter broken save endpoints. If opened before starting the local dev server, reloading reconnects once the server is running.
- **Startup validation failure:** Blocks rendering of partial/broken topology and displays structured, actionable validation errors.
- **Device & port CRUD:** Accessible from inventory rows, device inspectors, and physical markers, with clear create/save/cancel controls.
  - **ID rename:** Validates uniqueness and atomically updates all connection, layout, and highlight references.
  - **Safe delete:** Lists dependent connections and placements before confirmation; never silently cascade-deletes.
- **Unsaved vs. unsubmitted states:**
  - Clearly distinguish **unsaved edits** (in-browser draft) from **saved locally · not yet submitted** (written to local disk, differing from committed Git `HEAD`).
  - Navigating away with unsaved edits prompts **Save**, **Discard**, or **Cancel**.
  - Validation or write failures show an actionable error, retain the user's draft, and leave last-valid files intact.
- **Persistent repository-diff status:**
  - Shown prominently in the compact application header whenever local config files differ from committed `HEAD` (e.g., **Saved locally · not yet submitted**, listing changed file count/names).
  - Derived from the local Git working tree so it survives tab switches and page reloads; clears only when the working tree matches committed `HEAD` again.
  - Includes a control to inspect the local diff / changed-file summary.
- **Create configuration PR flow:**
  - Explicit user action (**Review config-only PR** / **Create configuration PR**).
  - Displays the exact changed contents/diff of the allowlisted files only (`ccic-sv-setup.json`, `logical-layout.json`, `physical-layout.json`), lets the maintainer confirm or edit PR title and description, and checks that neither local files nor GitHub's base branch changed since preview.
  - Reports submission progress, the confirmed GitHub pull-request URL on success, or actionable authentication, validation, network, or Git errors without falsely claiming success.
