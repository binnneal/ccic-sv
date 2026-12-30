# Detailed UI & Interaction Specification

This document is the single canonical reference for UI layout, visual styling, gestures, keyboard shortcuts, views, inspection, and editing interactions in `audio-video/app/`. For end-to-end flows and acceptance criteria, see [CUJs](cujs.md); for underlying data rules, see [Data Model & Validation](data-model.md).

---

## 1. App Shell, Navigation & Layout Density

- **Top-level navigation tabs:** Ordered **Physical**, **Logical**, **Device**. On a fresh page load, **Physical** is selected by default. The active tab is kept in the URL (`?page=logical` / `?page=inventory`), so refresh and shared links reopen the same view.
- **Dialogs:** `Esc` closes the dialog, `Tab` stays inside it, and focus returns to the control that opened it.
- **Compact application header:**
  - Holds the brand lockup, viewer/editor mode awareness, persistent repository-change status indicator (in Local Editor mode), single-click **Comments** toggle button (with live open-thread count badge), and configuration source link.
  - No duplicate page-level hero banners or redundant footer banners.
- **Shared compact filter toolbar:** Consistent compact styling across all three views, with inline clear/reset controls so the header and filter bar do not push the active canvas or table far below the top of the viewport.
- **Whitespace & readability:** Target approximately 25% lower page-level outer gutters and unused whitespace compared to the initial starter layout (responsive to viewport size). Use reclaimed space to keep table rows, device labels, and inspector fields comfortably readable—never shrink fonts or interactive hit targets to reduce spacing.
- **Collapsible right-side inspector:** Available in every view with a clearly labeled hide/restore toggle that preserves the current selection when collapsed. In **Logical** view, the Details panel auto-collapses when nothing is selected to maximize diagram space and opens automatically when a node or connection is selected.

---

## 2. Shared Canvas Interaction Model (Physical & Logical)

Both the **Physical** and **Logical** canvases share one consistent gesture, keyboard, and selection model.

### 2.1 Zoom, Pan & Node Movement Controls

| Action | Mouse / Trackpad | Keyboard (when canvas focused) | On-screen alternative |
| --- | --- | --- | --- |
| **Zoom in / out** | Mouse scroll wheel (around pointer); trackpad pinch | `+` / `=` (zoom in), `-` (zoom out) | Zoom in / Zoom out buttons |
| **Reset zoom (100%)** | — | `0` | Reset / 100% button |
| **Fit to view** | — | `F` | Fit to View button |
| **Pan canvas** | Click + drag on canvas background (or anywhere in Physical Locked mode); `Space` + drag | Arrow keys (default mode) | — |
| **Move selected node** | Drag node (axis-constrained in Logical; free in Physical when Move is unlocked) | Arrow keys (Logical: when **Move node** is active; Physical: when **🔓 Move: Unlocked**) | — |

- **Discoverable tips:** Display concise interaction tips directly adjacent to the canvas (no full-width banner). Zoom, Reset, and Fit sit in the canvas caption bar in both views, so they never cover the diagram.
- **Automatic fit:** Logical refits when the pane or window changes size, unless the user has panned or zoomed.
- **Empty state:** When filters hide everything, the canvas says so and offers **Clear filters**.
- **Move-node axis rules:**
  - **Logical view:** Dragging and arrow-key movement are restricted to the cross-flow axis (vertical in left-to-right flow; horizontal in top-to-bottom flow) and must never reverse non-loop signal direction.
  - **Physical view:** Dragging and arrow-key movement operate freely on both axes within layout validation rules.

### 2.2 Selection, Marquee & Tooltips

- **Single click:** Selects a device, software endpoint, connection, physical zone, or passive object and updates the right-side inspector.
- **Shift-click:** Adds or removes individual objects from the active selection.
- **Shift-drag marquee:** Selects all enclosed object centers on either canvas (plus logical connections intersecting the marquee).
- **Hover tooltips:** Show device, port, zone, passive object, placement, and connection notes on hover wherever an object is rendered; tooltips supplement, never replace, the full inspector.

---

## 3. Physical View (`Physical` tab)

### 3.1 Canvas Rendering & Zone Terminology
- **Consistent "Zone" terminology:** User-facing Physical, Device, and Inspector surfaces adopt **Zone** consistently for both floor-plan areas (nested rooms, stage, racks, AV bench) and equipment zone filtering (`Zone` dropdown defaulting to **All zones**), replacing the split between "Region" and "Location".
- Displays **physical floor-plan devices only** (never software/service endpoints, `Inline` cable converters, `Cloud` entries, or devices marked `logicalOnly: true`) inside nested rectangular zones loaded from `physical-layout.json`—including exterior root-canvas zones outside the sanctuary walls (such as **Entrance Hall**)—alongside optional **passive physical objects** (e.g., Piano, Drum Set, Pulpit) for room and stage context.
- **Map caption:** Retain provisional room dimensions, orientation (stage/front at top, rear wall at bottom), and physical-only scope in a compact map caption rather than a large room-model banner.
- **Shared equipment filters & zone auto-zoom:** Uses the same search, **Domains** checkboxes (`Audio`, `Video`), and **Zone** filter as the **Device** inventory tab (omitting non-physical `Inline`/`Cloud` zones in Physical view); filters narrow both floor-plan markers and the equipment list, share domain selection with **Logical**, persist across tab switches, and reset via **Clear filters**. Selecting a specific **Zone** automatically zooms and centers the floor plan on that zone so it fills ~2/3 of the viewport, leaving ~1/3 around it to show surrounding context; selecting **All zones** or clicking **Clear filters** resets zoom to `100%`. Passive objects remain visible as room context regardless of signal domain filters.
- **Compact-zone marker sizing & intuitive shapes:** Device markers automatically scale cleanly inside compact zones (such as a 4 × 4 ft rack or 16 × 4 ft AV bench) and clamp within zone borders. Four intuitive silhouettes (**Display** flat-screen with stand, **Speaker** trapezoid wedge, **Audio Input** circle with stand tick, and **Gear / Rack** box with top accent bar) combine with Logical-view domain colors (Video blue, Audio purple, Stream/LAN teal) so devices are immediately distinguishable without icon clutter.
- **On-demand immediate wiring overlay:** Clicking a single physical marker while layout movement is locked automatically reveals curved directional arrows linking that device to its immediate upstream and downstream physical neighbors (transparently stepping through unplaced `Inline` converters, resolving hosted apps to their physical PCs, fanning hubs out to multi-unit targets while keeping single-marker clicks scoped to that unit, separating bidirectional loops, and marking `viaDeviceId` hops with dashed halos). Protocol labels stay hidden and appear only while hovering over a wire. Unrelated markers dim softly until deselected, and the overlay auto-hides whenever **🔓 Move: Unlocked** or placement mode is active.

### 3.2 Global Move Lock / Unlock, Placement & Context Menu (Local Editor)
- **Global Physical Move Lock / Unlock toggle (no per-item Move / Finish move buttons):**
  - Provide a single global **`🔒 Move: Locked` / `🔓 Move: Unlocked`** toggle button in the Physical toolbar, **defaulting to Locked** so browsing, clicking, and panning never accidentally drag or nudge devices, passive objects, or zones.
  - **When Locked:** Dragging anywhere on the floor plan pans the viewport; clicking selects/inspects items; Arrow keys pan the viewport.
  - **When Unlocked:** Display an unmistakable unlocked indicator (`🔓 Move: Unlocked` active button, subtle canvas outline, and `Lock (Esc)` banner). Users can directly drag any physical device, passive object, or movable sub-zone (or selected non-root zone) to move/reparent it across zones, and use Arrow keys (`Shift+Arrow` for larger steps) to nudge whichever device, passive object, or movable zone is selected—without needing per-item Move / Finish move toggles in the inspector. Pressing `Esc` or switching views re-locks layout safely.
  - **Live coordinate readout during move & placement:** While dragging any device, passive object, or movable zone—or hovering in click-to-place / click-to-move mode—display the target zone and live parent-relative `x, y` coordinates (in `ft`) in a floating cursor readout pill and sync the active inspector's coordinate readout in real time until the item is dropped or placed.
- **Placing one or multiple physical devices into a zone:**
  - Trigger from the **Zone inspector** (**＋ Place devices**), the right-click context menu (**Place devices in \<Zone\>…**), the Physical toolbar **＋ Add ▾ → Place devices in zone…**, or the sidebar **NOT PLACED ON FLOOR PLAN → Place in zone…**.
  - Opens a dedicated multi-select checklist modal showing **physical devices only** (never software, `Inline`, `Cloud`, or `logicalOnly` devices), grouped cleanly into **Not yet on floor plan** (with a one-click **Select all unplaced** toggle when multiple exist), **Add another unit to \<Zone\>** (for multi-unit grouped devices showing soft counts such as `2 of 6 placed`), **Move from another zone** (for single-unit devices, clearly showing each device's current zone so moving never duplicates a single mixer or PC), and **Already in \<Zone\>**.
  - Selection changes only on explicit clicks/checkboxes (never on hover).
  - Confirming places/moves all checked items atomically in one save, automatically assigning non-overlapping grid/open slots inside the target zone (and tidying compact racks/benches cleanly).
  - **Individual markers for grouped devices:** Any placed physical device supports **＋ Place another unit** (in the Device Inspector or marker right-click menu) to drop additional individual markers anywhere across zones, optional per-marker **Label** (e.g., `Front Left`, `Piano`, `Foyer`) displayed cleanly beneath the short category badge (`TV`, `SPK`, `MON`, `CAM`—omitting redundant `1`/`2` suffixes when a custom label is set, and falling back to numbered badges only for unlabeled multi-unit markers) and in the Inspector's **Floor-plan markers** list, gentle sibling-ring highlighting when one unit of a group is selected, and single-marker removal (`×`) without deleting the group or sibling markers.
  - Zone inspector also lists every marker in the zone (clickable to focus that marker, with a quick `×` to unplace it) and provides a one-click **Tidy layout** action when a zone holds 2+ markers.
- **Instant 1-click placement & move:**
  - Clicking **Place** on an unplaced device (sidebar or device inspector) or choosing **Move …** from a right-click context menu on a device, passive object, or movable zone enters crosshair placement mode with live target-zone hover highlighting.
  - Clicking inside a valid destination zone immediately places or moves that item right there (with automatic collision avoidance for devices and bounds clamping for objects/zones)—without opening a redundant confirmation modal.
- **Right-click context menu:**
  - Suppresses the browser default context menu inside the Physical canvas (also accessible via context-menu key / `Shift+F10`).
  - Offers **Place devices in \<Zone\>…**, **＋ Add passive object here**, **＋ Add zone here**, **Move object or zone here…** (explicit-click picker for existing passive objects and movable zones), and item-specific **Edit** / **Label marker…** / **＋ Place another \<device\>…** / **Duplicate \<device\>…** / **Move …** / **Remove marker from floor plan** (or **Delete** for passive objects).
- **Creating a new physical device from a zone:** Available directly from the **Place devices in zone** modal and toolbar **＋ Add** menu; saves the new device record and its physical placement atomically without inventing ports or connections (omitting floor-plan placement automatically if the device is `Inline`, `Cloud`, or `logicalOnly`).

### 3.3 Nested Zone Authoring & Moving (Local Editor)
- Provide **Add zone** (via a single compact **＋ Add** toolbar menu grouping **Place devices in zone…**, **Zone**, **Passive object**, and **Device**, or right-click **＋ Add zone here**), **Edit zone** (including double-clicking a zone's label directly on the Physical floor plan in Local Editor), and **Add child zone** actions.
- **Moving a zone:** Toggle **🔓 Move: Unlocked** in the Physical toolbar to drag movable sub-zones (or any selected non-root zone) and nudge with Arrow keys directly on the floor plan, or use right-click **Move zone…** / **Move object or zone here…** for instant click-to-move placement. Nested child zones, passive objects, and device placements stay relative to the zone and move with it.
- Form fields: label, parent zone, center-relative `x` and `y`, `width`, and `height`.
- Explicitly display units (e.g., `ft`) and the parent-center coordinate convention (`+x` right, `+y` up) prior to save.
- Validate the full nested layout before saving; reject non-positive dimensions, invalid/cyclic parents, parent overflow, or edits that leave child zones, passive objects, or device placements outside their parent. Keep the user's draft open with an actionable error on failure.

### 3.4 Passive Physical Objects (Stage & Room Fixtures)
- **Purpose:** Display non-AV physical fixtures (e.g., **Grand Piano**, **Drum Set**, **Pulpit / Lectern**, **Choir Risers**) on the Physical floor plan so operators and maintainers have accurate spatial context when placing microphones, stage boxes, or monitors.
- **Scope separation:** Passive objects have no ports or signal connections, live solely in `physical-layout.json`, and **never** appear in the Logical diagram, Device inventory table, or signal-domain counts.
- **Low-complexity authoring (no CAD bloat):**
  - Do **not** add a standalone drawing toolbar, shape palette panel, or extra top-level tab.
  - Entry points reuse existing flows: right-click **Add passive object here** on the canvas or **Passive object** inside the compact **＋ Add** toolbar menu.
  - **Preset-first quick picker:** Show one-click starter presets (**Grand Piano**, **Upright / Digital Piano**, **Drum Set**, **Pulpit / Lectern**, **Choir / Risers**, **Custom**) that automatically populate sensible default labels, footprints/shapes, and real-world sanctuary dimensions (`ft`).
  - Keep the form minimal: **Label**, **Shape** (`Rectangle`, `Ellipse / Circle`, or preset footprint), **Parent zone** + center-relative `x`/`y` (auto-filled from right-click), **Width × Height** (`ft`), optional **Rotation** (e.g., `0° / 90° / 180° / 270°` or angle), and **Notes**.
- **Visual hierarchy & interaction:**
  - Layer strictly between floor-plan zone/seating graphics and active AV device markers (`Zones → Seating/Aisles → Passive objects → Active AV markers`).
  - Style in a quiet, muted architectural tone (soft warm outline/fill, subtle label, optional minimal top-down silhouette for Piano/Drum Set) so active AV device markers remain dominant even when a microphone marker sits directly on top of a Drum Set or Piano.
  - Active AV markers always take pointer priority over overlapping passive objects.
  - Reuse the global Physical floor-plan gestures: click to inspect (with **Edit** / **Delete** actions), Shift-click / marquee selection, and—when **🔓 Move: Unlocked** is active—drag to move/reparent within zones or nudge with Arrow keys.

---

## 4. Logical View (`Logical` tab)

### 4.1 Signal Domain Filter & Simplified Toolbar
- **Single-row minimal toolbar:** Provides only the **Flow direction** segmented toggle (`Left to right` / `Top to bottom`), **Domains** checkboxes (`Audio`, `Video`), and layout actions (`Reset layout`, `Hide/Show details`). No redundant signal-preset, medium, protocol, or unconnected-device filter controls.
- **Domain checkboxes:** Both signal domains (`Audio`, `Video`) are checked by default and synchronized with **Physical** and **Device**. Any connection tagged with at least one checked domain is displayed, along with its participating nodes (and physical hosts of visible applications).

### 4.2 Signal-Domain Swimlanes, DAG Flow & Transposition
- **Signal-domain swimlanes:** Group visible nodes into subtle domain-tinted swimlanes (**Video**, **Stream**, **Audio**) derived from connection domains and entity roles (including video sources whose outgoing paths feed strictly into the stream chain, such as livestream cameras/switchers) rather than numbered flow-column boxes (`FLOW 1`, `FLOW 2`, ...). Render each swimlane label in a dedicated outer header strip outside the swimlane box (rotated left cap in **Left to right** mode; top cap in **Top to bottom** mode) so labels never overlap diagram cards. Lanes hide automatically when filtered empty.
- **Shared IP transport metadata:** Passive network infrastructure (such as an L2 switch) stays in **Physical** and **Device** views and is referenced via optional `viaDeviceId` transport metadata on logical IP connections—keeping logical IP flows direct and acyclic while surfacing `via <switch>` links in the Logical legend, wire tooltips, connection inspector, and transport blast-radius traces.
- **Direction toggle:** Segmented toggle between **Left to right** (default) and **Top to bottom**.
- **Layer derivation:** Compute flow ranks strictly from signal connection topology, independent of physical zones and non-signal software host links.
- **Screen real-estate & at-a-glance readability (persistent requirement):** Size the Logical canvas to widescreen proportions (`1840 × 1000` in **Left to right**; `1920 × 1120` in **Top to bottom**), scale swimlanes to their actual required card spans, and minimize dead whitespace around and between boxes so the overview fills the viewport cleanly without crowding wires or badges. Use generously sized cards (`228 × 98` standard, `228 × 140` single-app host) with prominent, high-contrast component titles (`19px` / `17px` SVG heading scale) so component names are comfortably readable at default overview zoom without requiring users to zoom in.
- **Transposition:** Switching direction proportionally transposes existing node positions between the widescreen **Left to right** and **Top to bottom** canvases to preserve manual spacing without overlapping cards, and persists the chosen direction and matching canvas dimensions in `logical-layout.json`.
- **Cycle exception:** Backward signal arrows are allowed only for connections belonging to a directed cycle; identify and visually route loop connections distinctly from normal forward edges.
- **Consistent upstream & downstream signal tracing:** Selecting a device (including host PCs, which seed their hosted software applications) or connection and clicking **Trace upstream** or **Trace downstream** isolates the exact directional signal chain without sibling bleed, disables leaf directions with no connections, and frames the traced subgraph tightly on both upstream and downstream traces (omitting empty outer lane-header margin during active traces).

### 4.3 Node & Protocol Visual Language
- **Signal-first node cards (zero type/name duplication):** Each Logical card uses a lane-colored left accent bar, displays **Zone** (top-left) and a compact `×N` quantity pill (top-right, when grouped) rather than repeating the device type label on the card face, wraps longer device names cleanly across up to 2 lines, and replaces raw truncated port lists with an auto-derived operational summary (`model`, port `channel` / `+48V`, active `In → Out` protocol mix, or an optional authored `summary` override)—keeping single-input leaf sinks clean without redundant `HDMI In` / `Speaker In` lines. Full device type, zone, model, and port counts remain available on hover and in the inspector.
- **Hosted software & expanded hub submodules:** Complex multi-interface hubs (**ProPresenter PC**, **Live Streaming PC**, and **Yamaha TF1**) expand modestly in place (`280 px` wide) to showcase distinct protocol-tinted hardware/software interfaces and direct per-interface wire docking (with edge connector dots and subtle internal flow arrows): **ProPresenter PC** shows its `SDI Card` capture input feeding `APP ProPresenter` out to `SDI Out ×2` and `NDI Out`; **Live Streaming PC** separates `NDI In`, `Magewell` HDMI capture, `APP OBS Studio` (`RTMP`), `USB Audio Out` (`PC → TF1 CH 1/2`), and `Dante Via` (`Rx ← TF1 MTRX 1/2`); and **Yamaha TF1** separates top-edge `USB In (CH 1/2)` and `MTRX 1/2 Out` (aligned vertically with Streaming PC's `USB Audio Out` and `Dante Via` so the bidirectional audio loop is immediately clear) alongside `NY64-D Dante`, `Local XLR In`, `MTRX 3 (PA)`, and `AUX 1 (Mon)`. Ordinary physical hosts continue enclosing hosted `application` endpoints inside a compound host shell, while external `service` endpoints (e.g., `YouTube Studio`) render as distinct standalone dashed cards.
- **Converters:** Inline `converter` devices referenced via `viaDeviceId` on logical connections render as compact clickable circular medallions (`↔`) directly on each independent wire labeled with their protocol conversion (e.g., `HDMI → SDI`, `SDI → HDMI`, without appending device quantities to the name or badge)—keeping grouped converters as a single inventory row while preserving separate parallel logical paths. Full name, quantity, ports, and `Inline` location remain visible in the inspector.
- **Protocol styling & legend:** Visually differentiate `HDMI`, `SDI`, `NDI`, `Dante`, `Analog Audio`, `RF Wireless`, `USB Audio`, `Speaker/Amp`, and `RTMP` through distinct colors, line styles, badges, and a visible legend, with a clean fallback style for additional protocols.

### 4.4 Layout Reset
- **Rebalance after wiring changes:** Whenever connections or devices change, review `logical-layout.json` in the same change. Place each destination in the column after its source, center sources on what they feed, keep rows evenly spaced and aligned across columns, and make sure no wire passes behind a card. Check the rendered diagram before committing.
- Both Logical and Physical views offer **Reset layout** to restore the committed layout metadata (and re-frame the camera) without affecting wiring topology. Layout JSON export is intentionally omitted; maintainers persist layout edits directly through Local Editor and Git commits/PRs.

### 4.5 Network View (`Network` tab)
- Shows physical network cables as a top-down tree (Internet → Church Gateway → switch → AV devices), read-only, from `network-layout.json`. Every device port sits on the top edge of its box.
- Reuses the Logical tab's toolbar, zoom and pan, lanes, cards, wire styles, legend, and inspector. Do not add separate styling for things those already cover.
- **Must agree with Logical:** anything routed through the switch in `ccic-sv-setup.json` must also reach the switch here (enforced by a test). Cables with unknown traffic are drawn as "Traffic not confirmed".
- Cables that carry several traffic types draw one line per type.
- **Comments:** the comments database only accepts its original views, so Network targets are stored as Logical targets with a `network.` prefix and converted back when loaded.

---

## 5. Device Inventory View (`Device` tab)

- **Scope:** Lists **physical device groups only** (one row per group, displaying grouped `quantity` rather than per-unit rows).
- **Table, internal scrolling & filters:** Viewport-fitted, internally scrollable 4-column table (**Device**, **Type**, **Zone**, **Qty**) with sticky column headers paired beside an independently scrollable right-side inspector so the filter bar, table header, and selected device details stay visible while browsing. Supports search, **Domains** checkboxes (`Audio`, `Video`), and **Zone** filter. On a fresh session, search is empty, all domains are checked, and **Zone** defaults to **All zones**; filters synchronize across views and reset via **Clear filters**.
- **Opt-in multi-selection & batch editing (Local Editor):**
  - Selection checkboxes and the batch-selection bar stay hidden during normal browsing; clicking **Batch edit** reveals row checkboxes, a **Select all visible** control, **Shift-click** range selection following the current sorted and filtered order, and a selection summary badge displaying total selected count and how many selected groups are currently hidden outside the active filter.
  - Supports updating shared fields (**category** and **zone**), including specifying a **new device type** or **renaming an existing type** across all devices using it.
  - Blank / "leave unchanged" inputs preserve each selected group's existing value.
  - Never modifies IDs, names, ports, quantities, connections, software endpoints, or layout placements.
  - Validates and saves atomically as one local write; clears selection and exits batch-edit mode automatically after a successful save.

---

## 6. Right-Side Property Inspector

- **Wide collapsible detail pane:** Uses a single generous responsive width (`clamp(380px, 36vw, 500px)` on desktop; up to `620px` in **Device**) controlled by one **`Hide details` / `Show details`** toggle across Device, Logical, and Physical views.
- **Single-object inspection:**
  - **Physical device:** Compact header (`ID`, name, volunteer-friendly type pill), inline metadata chips (`Zone`, distinct `Model`, optional `Active (Powered)` / `Passive` amplification badge, grouped `×N`), optional compact top-right bundled product photo thumbnail (`~162 × 110 px`, `object-fit: contain`, opening an enlarged `~1380 px / 96vw` lightbox modal with click-to-zoom inspection and quick manual link for reading front-panel labels) for devices with confirmed hardware photos without adding header height, inline `Hosts` link, compact `Floor plan` row (clickable to focus a single marker with inline `Label` / `×` in Local Editor; expanding into a multi-row **Floor-plan markers** list only when 2+ units are placed), optional `Manual` link opening the official English user manual PDF in a new tab (`target="_blank" rel="noopener noreferrer"`), paired **`← Upstream` / `Downstream →`** trace controls, compact Local Editor actions, and a **unified role-adaptive Signal I/O section** merging ports and connected signals without repeating the inspected device's own name:
    - Pure sources display an **`Outputs`** 2-column table (`Port` | `Downstream`); pure destinations display an **`Inputs`** 2-column table (`Upstream` | `Port`); hubs/mixers display a single 2-column **`Signal I/O`** table (`Port` | `Connected`) grouped by `Inputs` and `Outputs` (with search and `Wired / In / Out / Unused / All` filters when a device has 9+ ports such as Yamaha TF1, binding `viaDeviceId` return signals directly onto matching local output ports such as StageBox `OUT 01–05` / `OUT 06–08`); host PCs surface links flowing through hosted applications via `hostPortId` (hoisting the hosted app to the section header when all wired ports share one app, and grouping parallel peer channels such as `MTRX 1, MTRX 2` or `PC L, PC R` into clickable sub-wire chips); redundant port notes/labels/converter `via` badges/single-port peer names are suppressed while non-redundant technical port notes remain 1-click expandable via `ⓘ`; and transport/converter gear shows a grouped **`Transported` / `Converted signals`** (`From` | `To`) table with a compact inline `Ports` summary strip.
  - **Software endpoint:** ID, name, kind (`application` or `service`), `Runs on` host link (or external service badge), notes, and the same unified Signal I/O section (tagging each application port with its bound host port `on <hostPort>`).
  - **Connection:** Source/destination `entity.port`, optional `viaDeviceId` transport link, domains, medium, protocol, status, and operational notes.
  - **Physical zone:** Label, parent zone, center-relative `x`/`y`, `width`, `height`, units, mapped site zone, notes, interactive **Devices in this zone** list, and **＋ Place devices** / **Tidy layout** / **Edit zone** / **Add child zone** / **＋ Add passive object** triggers (in Local Editor; moving is controlled by the global Physical Lock/Unlock toggle rather than a per-zone toggle).
  - **Passive physical object:** Label, preset/shape, parent zone, center-relative `x`/`y`, `width`, `height`, units, optional rotation, notes, and **Edit** / **Delete** triggers (in Local Editor; moving is controlled by the global Physical Lock/Unlock toggle).
- **Yamaha TF1 & Dante Routing Overlay Modal:** Launched from compact header buttons on **Yamaha TF1** (**`Patch sheet (63) ↗`**), **Dante StageBox** (**`Dante patch ↗`**), **Sanctuary Network Switch** (**`Dante matrix ↗`**), and **OBS Studio** (**`Dante matrix ↗`**)—and bookmarkable via `?patch=yamaha_tf1`, `?patch=yamaha_tio`, or `?patch=dante`—without altering the 3-tab workspace layout. Renders a wide overlay (`min(1280px, 96vw)`) with **`Inputs (34)`**, **`Outputs (29)`**, **`Dante Matrix (18)`**, and **`All (63)`** tabs:
  - **TF1 Inputs & Outputs:** Modeled after Yamaha TF Editor (compact 1-column Color dot, stereo-link `S` brackets, channel icons, `Input Select` `INPUT / USB / SLOT` blue-dot matrix, `+48V`, `HPF`, `OMNI OUT 1–16` matrix, and `SLOT 33–62`, omitting DCA columns) joined directly with Dante StageBox (`IN 01–08`, `OUT 01–08`, flagging `CH 22` Input Select mismatch) and OBS Studio routing.
  - **Dante Matrix:** Audinate Dante Controller-inspired Transmitters (columns) × Receivers (rows) crosspoint grid derived directly from `tf1-patch.json` (`Y002-aStageBox1`, `Y000-aTF1`, `DESKTOP-NDK9AQJ / OBS`) with green `✓` active subscriptions, amber `⚠` mismatch/unpatched flags (`CH 22`, `OBS Studio:3–4`), collapsible Tx/Rx device groups (`−` / `+`), **`Active routes` / `Show spare channels`** toggle, clickable peer jumps, and a clean Print stylesheet.
- **Multi-object (marquee / Shift-click) inspection:** Displays a concise property summary for every selected object (e.g., endpoints/protocol for connections, parent/coordinates/dimensions for zones and passive objects, category/zone for devices).

---

## 7. Local Editing, Validation, Diff Status & PR Submission UI

- **Read-only hosted mode (GitHub Pages):** Hides or disables write/PR actions cleanly so static visitors never encounter broken save endpoints. If opened before starting the local dev server, reloading reconnects once the server is running.
- **Startup validation failure:** Blocks rendering of partial/broken topology and displays structured, actionable validation errors.
- **Device & port CRUD & replication:** Accessible from inventory rows, device inspectors (**Edit device** / **Duplicate**), and physical markers (including right-click **Duplicate \<device\>…**), with clear create/save/cancel controls. Both single-device and batch edit forms display volunteer-friendly type labels while allowing maintainers to select an existing type, create a **new type**, or **rename an existing type** across all devices using it.
  - **Duplicate & Start-from workflow:** Blank Create Device forms offer an optional **Start from** strip (copy any existing device or apply a 1-click starter port template such as **Audio Input**, **Camera**, **Speaker**, **Computer**, **Converter**, or **Display**). **Duplicate** pre-fills metadata and editable copied ports with a smart-incremented name and unique ID (never cloning connections or software endpoints), offers a **Place on floor plan in \<Zone\>** checkbox when launched from a placed physical device, and includes a secondary **Save & duplicate another** action in create/duplicate mode for rapid sequential entry.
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

---

## 8. Collaborative Map Comments (Cloudflare Workers + D1)

- **Dual-host toggle routing:** Normal browsing stays on **GitHub Pages** (`https://binnneal.github.io/ccic-sv/`) with a clean pin-free map and an optional open-thread count badge fetched from `/api/comments/summary`. A single click on the header **Comments** button (or opening `?thread=<id>`) enters the same-origin **Cloudflare Workers + D1** comments host (`https://ccic-sv-comments.ccic-sv.workers.dev`), which serves both the static viewer and `/api/comments/*` on the same origin so `HttpOnly; SameSite=Lax` cookies work reliably on Chrome, Safari, iOS, and WeChat. Clicking **Comments** again—or clicking the pane's **×** close button—returns directly to the clean **GitHub Pages** view preserving the active tab (while guarding against unsaved composer text).
- **Non-blocking expandable right pane:** On desktop (`>= 1024px`), opening the Comments pane reflows the main workspace side-by-side so the map, banners, and zoom controls are never covered. A header **↔ Expand / → Narrow** button widens the pane (`392px` ↔ `552px`, remembered locally) for long technical threads. Transient feedback notices (e.g., *Copied direct link*, *Resolved*, *Posting unlocked*) pin directly beneath the drawer header so they stay visible regardless of drawer scroll position.
- **Read without passcode, write with team passcode (no delete):**
  - **View mode (default, zero login):** Immediately loads threads & replies (`GET /api/comments/threads`), renders high-contrast numbered pins (`#1`, `#2`… amber for open, slate `✓` for resolved) on Physical, Logical, and Device views, filters by **Open / Resolved / All**, syncs `?thread=<id>` deep links, and supports **Show on map**, **Copy link**, and **View map as filed (`<sha>`)** read-only historical preview.
  - **Posting mode (passcode-gated):** Clicking **💬 Add comment**, **Reply**, **Edit**, or **Resolve / Reopen** prompts inline for Display Name + CCIC-SV Team Passcode once (`POST /api/comments/auth/unlock`), setting a finite 7-day `HttpOnly` session cookie + in-memory CSRF token (with a 1-click **Lock** / sign-out action). Comment and reply deletion is intentionally omitted from the UI and disabled (`405`) in the API until dedicated admin auth is introduced.
- **Pin positioning, visibility & bidirectional click/scroll sync:**
  - **Accurate pin placement & z-order:** Logical pins anchor cleanly to the top-right corner of actual card bounds (`228 × 98` standard cards, `228 × 140` host PC cards, inset hosted app bands, inline converter medallions, and wire midpoints) without overlapping `×N` or signal pills; focused pins render above neighboring pins. In Device view, inline `💬 #N` pills highlight when focused and also surface hosted-app comments on their host PC row.
  - **Filter-aware pins & auto-reveal:** Pins whose target is currently hidden by active domain, search, zone, or Logical signal-trace filters hide cleanly instead of floating over empty canvas. Clicking a thread card or **Show on map** in the drawer switches to the target view, automatically clears conflicting filters or incompatible Logical traces so the target becomes visible, re-resolves live wire/converter midpoints, frames the target cleanly (`145%` Logical / `210%` Physical), and scrolls only `.table-scroll` in Device view.
  - **View-to-drawer scroll to top & drawer scroll preservation:** Clicking any SVG pin (Logical/Physical), inline Device pill (preserving `.table-scroll`), duplicate-target nudge (`Reply on #N instead →`), posting a new thread, or opening `?thread=<id>` smoothly scrolls the matching comment card straight to the **top** of the scrollable Comments pane (with a brief focus pulse and dynamic bottom scroll space when the list overflows so even the final card aligns at the top). Drawer scroll position is preserved across card clicks, **Edit**, **Reply**, **Copy link**, **Resolve**, and canvas clicks; triggering **Unlock** from a lower card scrolls to the unlock card and returns to that card after unlock or cancel; text selection inside a card does not trigger a map jump.
- **Live map pan/zoom while composing & duplicate-target guard:** Comment mode distinguishes clicks (`< 3px`) from drags (`>= 3px`), so wheel/pinch zoom and click-drag panning stay active while writing or editing comments in the right pane. In Logical comment mode, clicking a selected/traced wire badge (`[data-badge-connection-id]`) anchors directly to that connection. A live teal `+` pending pin tracks the target, and clicking a target that already has an open thread displays an inline link to reply on that existing thread instead of creating a duplicate.
