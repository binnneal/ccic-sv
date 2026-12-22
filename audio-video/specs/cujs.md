# Critical User Journeys (CUJs) & Acceptance Criteria

This document defines the core end-to-end journeys supported by the CCIC-SV Wiring Viewer and Local Editor. For detailed surface controls and visual rules, see the [Detailed UI Specification](ui-spec.md); for schema and validation invariants, see the [Data Model & Validation Contract](data-model.md).

---

## CUJ-1: Trace and Inspect Signal Paths

- **Persona & Mode:** AV Volunteer / Operator · Public GitHub Pages Viewer (or Local Editor)
- **Goal:** Understand how audio, video, control, or stream signals flow between physical devices and software/service endpoints during setup or troubleshooting.
- **Flow:**
  1. Open the hosted viewer (<https://binnneal.github.io/ccic-sv/>); the app validates configuration before rendering.
  2. Switch to the **Logical** tab (defaults to all four signal domains checked: **Audio**, **Video**, **Control**, **Stream**).
  3. Narrow visible connections using the **Domains** checkboxes (**Audio**, **Video**, **Control**, **Stream**), and switch layout orientation with the **Flow direction** toggle (**Left to right** / **Top to bottom**).
  4. Click any physical device, converter, software endpoint, port, or connection—or Shift-drag a marquee—to inspect metadata, channel/bus labels, operational notes, and software host/host-port bindings in the right-side inspector.
  5. Trigger upstream/downstream path highlighting to isolate a signal chain.
- **Guardrails:**
  - If configuration validation fails on load, display a clear, actionable error and do not silently render an incomplete topology.
  - Domain checkboxes match any connection carrying at least one selected domain; visible nodes are those participating in the matching connections (plus host devices for visible software applications).
  - Software host relationships are displayed distinctly from signal connections.
- **Acceptance Criteria:**
  - **AC-1.1:** Valid configuration renders connected devices, software endpoints, and connections with all four domains enabled by default.
  - **AC-1.2:** Domain checkboxes (`audio`, `video`, `control`, `stream`) accurately filter matching connections and visible nodes, while the **Flow direction** toggle switches between **Left to right** and **Top to bottom**.
  - **AC-1.3:** Selecting any device, software endpoint, port, or connection updates the inspector with its metadata, notes, and (for applications) host/host-port bindings or (for services) external status.
  - **AC-1.4:** Upstream/downstream signal tracing highlights connected paths; marquee selection summarizes every enclosed object in the inspector.
  - **AC-1.5:** Invalid schemas, duplicate IDs, and broken port references produce actionable validation errors and prevent rendering.

---

## CUJ-2: Locate Equipment on the Floor Plan

- **Persona & Mode:** AV Volunteer / Operator · Public GitHub Pages Viewer (or Local Editor)
- **Goal:** Quickly find where a physical device group is located in the sanctuary and inspect its surrounding zone, nearby passive stage/room objects (e.g., Piano, Drum Set), and notes.
- **Flow:**
  1. Open the app; the **Physical** tab opens by default (tabs ordered **Physical**, **Logical**, **Device**), with search empty, all four **Domains** checkboxes checked, and **Zone** set to **All zones**.
  2. Enter a search term, toggle **Domains** checkboxes (**Audio**, **Video**, **Control**, **Stream**), or pick a **Zone** filter to narrow both the physical map markers and the equipment list. Selecting a specific **Zone** automatically zooms the floor plan into that zone while leaving ~1/3 of the viewport around it to show surrounding context; choosing **All zones** or clicking **Clear filters** restores full view and resets all filters. Switching between **Physical**, **Logical**, and **Device** preserves active domain/zone/search filters.
  3. Navigate the floor plan using trackpad/mouse zoom and pan or keyboard shortcuts (`+`/`=`, `-`, `0`, `F`, arrow keys) without relying on toolbar buttons.
  4. Click a zone, passive object, or physical marker (or marquee-select multiple objects) to inspect placement coordinates, parent zone, dimensions, and provisional notes in the right-side inspector; hide/restore the inspector to reclaim canvas space.
- **Guardrails:**
  - Physical floor plan and device inventory show **physical device groups only** (software/service endpoints appear only in the Logical view).
  - Passive objects (e.g., Piano, Drum Set, Pulpit) appear as quiet architectural context on the Physical floor plan underneath active AV markers; they do not appear in the Logical diagram or Device inventory and remain visible when toggling signal domain filters.
  - Converters remain placed at their real physical location using smaller, muted markers without sacrificing selection or drag hit targets.
- **Acceptance Criteria:**
  - **AC-2.1:** Top-level tabs are ordered **Physical**, **Logical**, **Device**, with **Physical** active on a fresh load.
  - **AC-2.2:** Search, **Domains** checkboxes, and **Zone** filter start in their default state (search empty, all domains checked, **All zones**), apply consistently across views, zoom the Physical floor plan into a selected zone with ~1/3 surrounding context, and reset cleanly via **Clear filters**.
  - **AC-2.3:** Zoom, pan, fit, reset, and node/object inspection work via keyboard and mouse/trackpad gestures (with concise inline tips beside the canvas) as well as toolbar buttons.
  - **AC-2.4:** Page gutters and header/filter chrome remain compact so the active view stays near the top of the viewport without shrinking text readability or interactive hit targets.
  - **AC-2.5:** Switching between Logical and Physical layouts reuses the same wiring topology without duplicating configuration.

---

## CUJ-3: Browse, Filter, and Batch-Edit Device Inventory

- **Persona & Mode:** AV System Maintainer · Local Editor
- **Goal:** Audit physical equipment in a sortable table and reclassify shared attributes (such as category or zone) across multiple device groups at once.
- **Flow:**
  1. Open the **Device** tab; sort columns and narrow rows using search, **Domains** checkboxes, and **Zone** filter (without modifying source configuration).
  2. Select device groups via row checkboxes, **Select visible**, or **Shift-click** for a continuous range in the current sorted/filtered order.
  3. Review the total selected count (including how many selected groups are outside the current filter view).
  4. Open batch edit, choose an existing device category, specify a new device type, or rename an existing type—and/or update **Zone** (leaving untouched fields blank)—and save as one validated local write.
- **Guardrails:**
  - Blank / "leave unchanged" batch fields must preserve existing values on every selected group.
  - Batch edits must never modify IDs, names, ports, quantities, connections, software endpoints, or layout placements.
  - Selection clears only after a successful validated save.
- **Acceptance Criteria:**
  - **AC-3.1:** Inventory supports multi-column sorting and filtering without mutating configuration.
  - **AC-3.2:** Multi-select checkboxes, select-visible, Shift-click range selection, and out-of-view selection counts work reliably across sorted/filtered states.
  - **AC-3.3:** Batch-editing category and/or zone validates and saves atomically, preserves blank fields, leaves all other configuration untouched, and clears selection only on success.

---

## CUJ-4: Create, Edit, Rename, or Remove Devices and Ports

- **Persona & Mode:** AV System Maintainer · Local Editor
- **Goal:** Keep physical device records, grouped quantities, notes, and explicit port definitions accurate without breaking topology or layouts.
- **Flow:**
  1. Launch editing from an inventory row, the right-side device inspector, a physical marker, or the physical canvas context menu (**Create new device**).
  2. Edit device metadata (name, category—picking an existing type, defining a new type, or renaming an existing type across devices—zone, optional model, grouped quantity, notes) and add, update, or remove ports.
  3. Optionally rename an existing device ID.
  4. When removing a device or port, review the listed dependent connections and placements before explicitly confirming/resolving removal.
  5. Save changes locally (or cancel/discard cleanly).
- **Guardrails:**
  - Ordinary metadata edits must not alter connection topology or physical placements; creating a device must not silently invent ports or connections.
  - Renaming a device ID must validate uniqueness and atomically update all connection endpoints, logical positions, physical placements, and view highlight references—rejecting collisions without touching any file.
  - Deleting a device or port must never silently cascade-delete dependent connections or placements.
  - Validation errors retain the user's draft with actionable messages and leave last-valid files intact.
- **Acceptance Criteria:**
  - **AC-4.1:** Maintainers can create and edit device groups and ports in local editing mode with clear create/save/cancel actions.
  - **AC-4.2:** Valid device ID renames update all topology, layout, and view references atomically; invalid/conflicting IDs fail cleanly with no partial writes.
  - **AC-4.3:** Removing a device or port identifies all dependent references and requires explicit confirmation/resolution before saving.

---

## CUJ-5: Maintain Physical Zones, Passive Objects, and Placements

- **Persona & Mode:** AV System Maintainer · Local Editor
- **Goal:** Keep nested floor-plan zones (rooms, stage, racks, AV bench), passive physical objects (e.g., Piano, Drum Set, Pulpit for mic-placement context), and physical device markers aligned with the actual sanctuary layout without adding drawing-tool complexity.
- **Flow:**
  1. **Lock/unlock global layout movement:** Physical layout starts **Locked** (`🔒 Move: Locked`) so clicking and dragging pans safely without accidental moves. Toggle **`🔓 Move: Unlocked`** in the Physical toolbar whenever rearranging the room to drag or arrow-nudge any physical device, passive object, or movable zone seamlessly without per-item Move/Finish buttons; lock again via the button or `Esc`.
  2. **Place one or multiple physical devices into a zone:** Select a zone (or right-click inside it) → choose **＋ Place devices** / **Place devices in \<Zone\>…** → check one or more physical devices (software endpoints and `Inline`/`Cloud`/`logicalOnly` items are automatically skipped; unplaced devices appear first with **Select all unplaced**) → confirm to place/move all checked devices in one atomic save with automatic non-overlapping zone spacing. Alternatively, click **Place** on an unplaced device (or right-click **Move …** on any device, passive object, or movable zone) and click directly inside the target zone (highlighted live on hover) for instant 1-click placement. Use **Tidy layout** in the Zone inspector anytime to arrange 2+ devices neatly inside a rack or bench.
  3. **Add, arrange, or edit passive objects:** Right-click a canvas spot → choose **＋ Add passive object here** (or use the Physical toolbar's compact **＋ Add** menu) → pick a one-click starter preset (e.g., **Grand Piano**, **Upright/Digital Piano**, **Drum Set**, **Pulpit / Lectern**, **Choir / Risers**, or **Custom**) which pre-fills label, shape, and typical dimensions (`ft`) at the clicked point, optionally adjust size/rotation/notes, and save. Unlock layout movement to drag or arrow-nudge passive objects across zones, or click to inspect/edit/delete in the right-side inspector.
  4. **Add, edit, or move zones:** Use **＋ Add → Add zone**, right-click **＋ Add zone here**, **Edit zone**, or (with a zone selected) **Add child zone** to define nested zones with center-relative coordinates and explicit units; toggle **🔓 Move: Unlocked** to drag or arrow-nudge movable zones directly (carrying all nested devices, passive objects, and child zones with them).
  5. Export updated layout JSON or reset to committed defaults as needed.
- **Guardrails:**
  - Choosing an existing device in the placement menu moves its single placement record; it must never create a duplicate device or marker.
  - Adding, moving, editing, or deleting a passive object modifies only `physical-layout.json` and must never alter `ccic-sv-setup.json`, device inventory counts, or wiring topology.
  - Moving a placement changes only `physical-layout.json` and must not alter wiring topology.
  - Zone and passive-object saves validate the full nested hierarchy: positive dimensions, valid non-cyclic parent zone, full containment within the parent zone, and no child zones, passive objects, or device placements pushed outside their parent. Invalid drafts stay open with an actionable error.
- **Acceptance Criteria:**
  - **AC-5.1:** Physical view defaults to **Move: Locked** to prevent accidental drags/nudges and provides a single global **Move: Locked / Unlocked** toolbar toggle (no per-item Move/Finish toggles in Physical inspectors); it skips logical-only, software, `Inline`, and `Cloud` entries; maintainers can place or move multiple physical devices into a zone in one multi-select action with automatic non-overlapping layout, or place/move a single device, passive object, or movable zone cleanly without creating duplicate records.
  - **AC-5.2:** Creating and placing a new device commits `ccic-sv-setup.json` and `physical-layout.json` atomically.
  - **AC-5.3:** Nested zones can be added and edited with center-relative coordinates and dimensions; invalid containment, cycles, or non-positive dimensions are rejected without modifying files.
  - **AC-5.4:** Passive physical objects (Piano, Drum Set, Pulpit, Custom) can be created in a few clicks via starter presets or custom dimensions, dragged/reparented/edited/deleted on the Physical canvas, validated for parent-zone containment, and rendered cleanly below active AV markers without appearing in Logical or Device views.
  - **AC-5.5:** Layout export and reset-to-default work without mutating wiring topology.

---

## CUJ-6: Arrange and Persist Logical Signal-Flow Layout

- **Persona & Mode:** AV System Maintainer · Local Editor
- **Goal:** Organize the logical block diagram for readability while preserving clear, unidirectional signal flow.
- **Flow:**
  1. Open the **Logical** tab and toggle between **Left to right** (default) and **Top to bottom** flow direction; node positions transpose to preserve manual spacing, and canvas dimensions update accordingly.
  2. Drag nodes or use arrow keys in **Move node** mode perpendicular to the flow axis (vertical for left-to-right, horizontal for top-to-bottom) to untangle dense areas.
  3. Save updated positions/direction locally (in Local Editor), export `logical-layout.json`, or reset to committed defaults.
- **Guardrails:**
  - Logical flow layers derive from signal connection topology, never from physical zones or software host links.
  - Backward signal arrows are allowed **only** for connections participating in a directed cycle (routed visually distinctly); dragging or keyboard-moving nodes must not reverse any non-loop signal edge, and validation rejects backward non-loop edges.
- **Acceptance Criteria:**
  - **AC-6.1:** All non-loop signal connections flow in the active direction (`left-to-right` or `top-to-bottom`); cycle edges are identified and routed distinctly.
  - **AC-6.2:** Switching flow direction transposes current positions; flow direction and matching canvas dimensions persist across save and reload.
  - **AC-6.3:** Dragging and keyboard node movement are constrained perpendicular to flow and cannot reverse signal direction; saved positions are validated against this rule.
  - **AC-6.4:** Exported logical layout metadata can be committed independently of wiring topology.

---

## CUJ-7: Save Locally, Review Diff, and Submit a Config-Only PR

- **Persona & Mode:** AV System Maintainer · Local Editor
- **Goal:** Safely persist local configuration edits, track unsubmitted working-tree changes across reloads, and open a clean pull request on GitHub without risking unrelated code edits or secrets.
- **Flow:**
  1. Make configuration changes in Local Editor; if attempting to navigate away with unsaved edits, choose **Save**, **Discard**, or **Cancel**.
  2. On save, the local server validates all affected files and writes them atomically to the checkout (`ccic-sv-setup.json`, `logical-layout.json`, `physical-layout.json`).
  3. Observe the persistent header status (**Saved locally · not yet submitted** with changed-file count/names) derived from the local working tree—surviving navigation and page reloads.
  4. Inspect the local diff / changed-file summary.
  5. Trigger **Create configuration PR** (with `CCIC_GITHUB_TOKEN` configured in the local server's environment), review the exact config-only diff preview, confirm/edit PR title and description, and submit.
  6. Receive progress feedback and the confirmed GitHub PR URL (or an actionable auth/validation/network/Git error).
- **Guardrails:**
  - Hosted GitHub Pages viewer remains strictly read-only.
  - The app never commits, pushes, or discards repository changes automatically.
  - PR submission uses a dedicated branch from the configured base branch, verifies neither local files nor GitHub's base branch changed after preview, and includes **only** changed files from the 3-file allowlist—leaving application code and unrelated working-tree changes untouched.
  - The fine-grained PAT is read only by the local server environment and is never sent to the browser, stored in files, logged, or exposed in diffs.
  - Unsubmitted status clears only when the working tree matches committed HEAD again.
- **Acceptance Criteria:**
  - **AC-7.1:** Local saves validate completely and apply multi-file changes atomically; unsaved edits trigger a Save/Discard/Cancel guard before navigation.
  - **AC-7.2:** After a local save, the header persistently reports unsubmitted local configuration changes across reloads and allows diff inspection.
  - **AC-7.3:** Explicit **Create configuration PR** previews and submits only changed allowlisted configuration files on a dedicated branch via fine-grained PAT, excludes all app code and unrelated changes, and reports the confirmed PR URL or an actionable error.
  - **AC-7.4:** The public GitHub Pages site remains read-only and never attempts local writes or PR submission.
