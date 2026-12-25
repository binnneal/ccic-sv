# Critical User Journeys (CUJs) & Acceptance Criteria

This document defines the core end-to-end journeys supported by the CCIC-SV Wiring Viewer and Local Editor. For detailed surface controls and visual rules, see the [Detailed UI Specification](ui-spec.md); for schema and validation invariants, see the [Data Model & Validation Contract](data-model.md).

---

## CUJ-1: Trace and Inspect Signal Paths

- **Persona & Mode:** AV Volunteer / Operator · Public GitHub Pages Viewer (or Local Editor)
- **Goal:** Understand how audio and video signals flow between physical devices and software/service endpoints during setup or troubleshooting.
- **Flow:**
  1. Open the hosted viewer (<https://binnneal.github.io/ccic-sv/>); the app validates configuration before rendering.
  2. Switch to the **Logical** tab (defaults to both signal domains checked: **Audio** and **Video**, grouped into **Video**, **Stream**, and **Audio** swimlanes with outer headers outside the swimlane boxes).
  3. Narrow visible connections using the **Domains** checkboxes (**Audio**, **Video**), and switch layout orientation with the **Flow direction** toggle (**Left to right** / **Top to bottom**).
  4. Click any physical device card (displaying Zone, quantity pill, wrapped name, and auto-derived active I/O/channel summary without repeating device type), inline converter medallion (`↔`), inset hosted software unit, external service, or connection—or Shift-drag a marquee—to inspect metadata, channel/bus labels, operational notes, and software host/host-port bindings in the right-side inspector.
  5. Trigger upstream/downstream path highlighting to isolate a signal chain.
- **Guardrails:**
  - If configuration validation fails on load, display a clear, actionable error and do not silently render an incomplete topology.
  - Domain checkboxes match any connection carrying at least one selected domain; visible nodes are those participating in the matching connections (plus host devices for visible software applications).
  - Software host relationships are rendered as inset `[APP]` bands inside their physical host card rather than separate floating signal hops.
- **Acceptance Criteria:**
  - **AC-1.1:** Valid configuration renders connected devices, software endpoints, inline wire converter medallions, and connections with both signal domains (**Audio**, **Video**) enabled by default.
  - **AC-1.2:** Domain checkboxes (`audio`, `video`) accurately filter matching connections and visible nodes, while the **Flow direction** toggle switches between **Left to right** and **Top to bottom**.
  - **AC-1.3:** Selecting any device, software endpoint, port, or connection updates the inspector with its metadata, notes, and (for applications) host/host-port bindings or (for services) external status.
  - **AC-1.4:** Upstream/downstream signal tracing highlights connected paths; marquee selection summarizes every enclosed object in the inspector.
  - **AC-1.5:** Invalid schemas, duplicate IDs, and broken port references produce actionable validation errors and prevent rendering.

---

## CUJ-2: Locate Equipment on the Floor Plan

- **Persona & Mode:** AV Volunteer / Operator · Public GitHub Pages Viewer (or Local Editor)
- **Goal:** Quickly find where a physical device group is located in the sanctuary and inspect its surrounding zone, nearby passive stage/room objects (e.g., Piano, Drum Set), and notes.
- **Flow:**
  1. Open the app; the **Physical** tab opens by default (tabs ordered **Physical**, **Logical**, **Device**), with search empty, both **Domains** checkboxes (**Audio**, **Video**) checked, and **Zone** set to **All zones**.
  2. Enter a search term, toggle **Domains** checkboxes (**Audio**, **Video**), or pick a **Zone** filter (including exterior zones such as **Entrance Hall**) to narrow both the physical map markers and the equipment list. Selecting a specific **Zone** automatically zooms the floor plan into that zone while leaving ~1/3 of the viewport around it to show surrounding context; choosing **All zones** or clicking **Clear filters** restores full view and resets all filters. Switching between **Physical**, **Logical**, and **Device** preserves active domain/zone/search filters.
  3. Navigate the floor plan using one-hand mouse scroll-wheel zoom (around the pointer), trackpad pinch, click-drag pan, or keyboard shortcuts (`+`/`=`, `-`, `0`, `F`, arrow keys) without relying on toolbar buttons.
  4. Click a single physical marker while **Move** is locked to inspect its metadata and automatically reveal its **immediate upstream and downstream physical wiring** (curved protocol-colored arrows stepping through unplaced `Inline` converters and hosted apps, with `viaDeviceId` dashed halos and dimmed unrelated markers); click a zone or passive object (or Shift-click / marquee-select multiple objects) to inspect placement coordinates, parent zone, dimensions, and provisional notes in the right-side inspector; hide/restore the inspector to reclaim canvas space.
- **Guardrails:**
  - Physical floor plan shows **physical floor-plan devices only** (software/service endpoints, `Inline` cable converters, `Cloud` entries, and `logicalOnly` records are excluded from the floor plan; inline converters appear as clickable medallions directly on Logical wires).
  - Passive objects (e.g., Piano, Drum Set, Pulpit) appear as quiet architectural context on the Physical floor plan underneath active AV markers; they do not appear in the Logical diagram or Device inventory and remain visible when toggling signal domain filters.
  - Physical markers use four intuitive silhouettes (Display/TV, Speaker, Mic/Input, Gear/Rack) paired with domain colors, and immediate wiring overlays auto-hide whenever **🔓 Move: Unlocked** or placement mode is active.
- **Acceptance Criteria:**
  - **AC-2.1:** Top-level tabs are ordered **Physical**, **Logical**, **Device**, with **Physical** active on a fresh load.
  - **AC-2.2:** Search, **Domains** checkboxes (`Audio`, `Video`), and **Zone** filter start in their default state (search empty, both domains checked, **All zones**), apply consistently across views, zoom the Physical floor plan into any selected zone (interior or exterior) with ~1/3 surrounding context, and reset cleanly via **Clear filters**.
  - **AC-2.3:** One-hand scroll-wheel zoom around the cursor, pan, fit, reset, immediate single-marker wiring reveal (when Move is locked), and node/object inspection work via keyboard and mouse/trackpad gestures (with concise inline tips beside the canvas) as well as toolbar buttons.
  - **AC-2.4:** Page gutters and header/filter chrome remain compact so the active view stays near the top of the viewport without shrinking text readability or interactive hit targets.
  - **AC-2.5:** Switching between Logical and Physical layouts reuses the same wiring topology without duplicating configuration.

---

## CUJ-3: Browse, Filter, and Batch-Edit Device Inventory

- **Persona & Mode:** AV System Maintainer · Local Editor
- **Goal:** Audit physical equipment in a sortable table and reclassify shared attributes (such as category or zone) across multiple device groups at once.
- **Flow:**
  1. Open the **Device** tab; browse the viewport-fitted, internally scrollable 5-column table (**Device**, **Type**, **Zone**, **Qty**, **Links**) with sticky headers alongside an independently scrollable right-side inspector; sort columns and narrow rows using search, **Domains** checkboxes (**Audio**, **Video**), and **Zone** filter (without modifying source configuration).
  2. Click **Batch edit** to reveal row checkboxes (hidden during normal browsing) and select device groups via checkboxes, **Select visible**, or **Shift-click** for a continuous range in the current sorted/filtered order.
  3. Review the total selected count (including how many selected groups are outside the current filter view).
  4. Open the batch edit modal, choose an existing device category, specify a new device type, or rename an existing type—and/or update **Zone** (leaving untouched fields blank)—and save as one validated local write.
- **Guardrails:**
  - Blank / "leave unchanged" batch fields must preserve existing values on every selected group.
  - Batch edits must never modify IDs, names, ports, quantities, connections, software endpoints, or layout placements.
  - Selection clears and batch-edit mode exits only after a successful validated save.
- **Acceptance Criteria:**
  - **AC-3.1:** Inventory supports multi-column sorting, internal table scrolling with sticky headers, independently scrollable inspection, and filtering without mutating configuration.
  - **AC-3.2:** Opt-in **Batch edit** reveals multi-select checkboxes, select-visible, Shift-click range selection, and out-of-view selection counts reliably across sorted/filtered states.
  - **AC-3.3:** Batch-editing category and/or zone validates and saves atomically, preserves blank fields, leaves all other configuration untouched, and clears selection only on success.

---

## CUJ-4: Create, Duplicate, Edit, Rename, or Remove Devices and Ports

- **Persona & Mode:** AV System Maintainer · Local Editor
- **Goal:** Keep physical device records, grouped quantities, notes, and explicit port definitions accurate—and rapidly add similar devices (such as multiple wireless microphones, cameras, or monitors)—without breaking topology or layouts.
- **Flow:**
  1. Launch editing from an inventory row, the right-side device inspector (**Edit device** or **Duplicate**), a physical marker (including right-click **Duplicate \<device\>…**), or the physical canvas/toolbar (**Create new device**).
  2. When creating a new device, optionally use the **Start from** quick-fill strip to copy an existing device or pick a starter hardware template (e.g., **Microphone**, **Camera**, **Speaker**, **Computer / PC**, **Signal Converter**, **Display / TV**), or click **Duplicate** on an existing device to open an editable new-device draft with smart-incremented name/ID and deep-copied ports (with port IDs unlocked for editing, and connections/software endpoints excluded).
  3. Edit device metadata (name, category—displayed with volunteer-friendly labels while supporting new or renamed types across devices—zone, optional model, grouped quantity, notes) and add, update, or remove ports. When duplicating from a Physical floor-plan device, optionally keep **Place on floor plan in \<Zone\>** checked to auto-place in a non-overlapping slot.
  4. Optionally rename an existing device ID.
  5. When removing a device or port, review the listed dependent connections and placements before explicitly confirming/resolving removal.
  6. Save changes locally (**Save to local config**, or **Save & duplicate another** in create/duplicate mode to add several similar devices in consecutive saves), or cancel/discard cleanly.
- **Guardrails:**
  - Ordinary metadata edits must not alter connection topology or physical placements; creating a blank device must not silently invent ports or connections (template or copy-existing pre-fill occurs only when explicitly triggered by the maintainer).
  - Duplicating a device must generate a unique ID, keep copied port IDs editable before save, and never clone `connections[]` or hosted `softwareEndpoints[]`.
  - Renaming a device ID must validate uniqueness and atomically update all connection endpoints, logical positions, physical placements, and view highlight references—rejecting collisions without touching any file.
  - Deleting a device or port must never silently cascade-delete dependent connections or placements.
  - Validation errors retain the user's draft with actionable messages and leave last-valid files intact.
- **Acceptance Criteria:**
  - **AC-4.1:** Maintainers can create, duplicate, and edit device groups and ports in local editing mode—including **Start from** quick-fill templates/copying and **Save & duplicate another**—with clear create/save/cancel actions.
  - **AC-4.2:** Valid device ID renames update all topology, layout, and view references atomically; invalid/conflicting IDs fail cleanly with no partial writes.
  - **AC-4.3:** Removing a device or port identifies all dependent references and requires explicit confirmation/resolution before saving.

---

## CUJ-5: Maintain Physical Zones, Passive Objects, and Placements

- **Persona & Mode:** AV System Maintainer · Local Editor
- **Goal:** Keep nested floor-plan zones (rooms, stage, racks, AV bench), passive physical objects (e.g., Piano, Drum Set, Pulpit for mic-placement context), and physical device markers aligned with the actual sanctuary layout without adding drawing-tool complexity.
- **Flow:**
  1. **Lock/unlock global layout movement:** Physical layout starts **Locked** (`🔒 Move: Locked`) so clicking and dragging pans safely without accidental moves. Toggle **`🔓 Move: Unlocked`** in the Physical toolbar whenever rearranging the room to drag or arrow-nudge any physical device, passive object, or movable zone seamlessly (with live parent-relative `x, y` coordinate readouts until dropped/placed) without per-item Move/Finish buttons; lock again via the button or `Esc`.
  2. **Place one or multiple physical devices (or individual units of a grouped device) into a zone:** Select a zone (or right-click inside it) → choose **＋ Place devices** / **Place devices in \<Zone\>…** → check one or more physical devices (software endpoints and `Inline`/`Cloud`/`logicalOnly` items are automatically skipped; unplaced devices appear first with **Select all unplaced**, and grouped multi-unit devices like `Sanctuary TVs` (`quantity: 5`) appear under **Add another unit** with soft progress counts like `2 of 5 placed`) → confirm to place/move in one atomic save with automatic non-overlapping zone spacing. Alternatively, click **Place** / **＋ Place another unit** in the sidebar, Device Inspector, or marker right-click menu (or **Move …** on a specific marker, passive object, or movable zone) and click directly inside the target zone (highlighted live on hover) for instant 1-click placement. Optionally add a short per-marker **Label** (e.g., `Front Left`, `Piano`, `Foyer`) from the Inspector or right-click menu. Use **Tidy layout** in the Zone inspector anytime to arrange 2+ markers neatly inside a rack or bench.
  3. **Add, arrange, or edit passive objects:** Right-click a canvas spot → choose **＋ Add passive object here** (or use the Physical toolbar's compact **＋ Add** menu) → pick a one-click starter preset (e.g., **Grand Piano**, **Upright/Digital Piano**, **Drum Set**, **Pulpit / Lectern**, **Choir / Risers**, or **Custom**) which pre-fills label, shape, and typical dimensions (`ft`) at the clicked point, optionally adjust size/rotation/notes, and save. Unlock layout movement to drag or arrow-nudge passive objects across zones, or click to inspect/edit/delete in the right-side inspector.
  4. **Add, edit, or move zones:** Use **＋ Add → Add zone**, right-click **＋ Add zone here**, **Edit zone**, or (with a zone selected) **Add child zone** to define nested zones with center-relative coordinates and explicit units; toggle **🔓 Move: Unlocked** to drag or arrow-nudge movable zones directly (carrying all nested devices, passive objects, and child zones with them).
  5. Save updated placements/zones locally (in Local Editor) or use **Reset layout** to restore committed defaults as needed.
- **Guardrails:**
  - Choosing an already-placed single-unit device in the zone placement menu moves its single marker (never creating an accidental duplicate mixer/PC); placing additional units of a grouped device adds individual markers in `physical-layout.json` `placements[]` while keeping one grouped device record in `ccic-sv-setup.json`.
  - Adding, moving, editing, or deleting a passive object modifies only `physical-layout.json` and must never alter `ccic-sv-setup.json`, device inventory counts, or wiring topology.
  - Moving a placement changes only `physical-layout.json` and must not alter wiring topology.
  - Zone and passive-object saves validate the full nested hierarchy: positive dimensions, valid non-cyclic parent zone, full containment within the parent zone, and no child zones, passive objects, or device placements pushed outside their parent. Invalid drafts stay open with an actionable error.
- **Acceptance Criteria:**
  - **AC-5.1:** Physical view defaults to **Move: Locked** to prevent accidental drags/nudges and provides a single global **Move: Locked / Unlocked** toolbar toggle (no per-item Move/Finish toggles in Physical inspectors); it skips logical-only, software, `Inline`, and `Cloud` entries; maintainers can place or move multiple physical devices into a zone in one multi-select action with automatic non-overlapping layout, place/label/move/remove individual per-unit markers for grouped devices across zones while keeping topology grouped, and place/move passive objects or movable zones cleanly.
  - **AC-5.2:** Creating and placing a new device commits `ccic-sv-setup.json` and `physical-layout.json` atomically.
  - **AC-5.3:** Nested zones can be added and edited with center-relative coordinates and dimensions; invalid containment, cycles, or non-positive dimensions are rejected without modifying files.
  - **AC-5.4:** Passive physical objects (Piano, Drum Set, Pulpit, Custom) can be created in a few clicks via starter presets or custom dimensions, dragged/reparented/edited/deleted on the Physical canvas, validated for parent-zone containment, and rendered cleanly below active AV markers without appearing in Logical or Device views.
  - **AC-5.5:** Local layout saves and **Reset layout** work without mutating wiring topology.

---

## CUJ-6: Arrange and Persist Logical Signal-Flow Layout

- **Persona & Mode:** AV System Maintainer · Local Editor
- **Goal:** Organize the logical block diagram for readability while preserving clear, unidirectional signal flow.
- **Flow:**
  1. Open the **Logical** tab and toggle between **Left to right** (default) and **Top to bottom** flow direction; node positions transpose to preserve manual spacing, and canvas dimensions update accordingly.
  2. Drag nodes or use arrow keys in **Move node** mode perpendicular to the flow axis (vertical for left-to-right, horizontal for top-to-bottom) to untangle dense areas.
  3. Save updated positions/direction locally (in Local Editor) or use **Reset layout** to restore committed defaults.
- **Guardrails:**
  - Logical flow layers derive from signal connection topology, never from physical zones or software host links.
  - Backward signal arrows are allowed **only** for connections participating in a directed cycle (routed visually distinctly); dragging or keyboard-moving nodes must not reverse any non-loop signal edge, and validation rejects backward non-loop edges.
- **Acceptance Criteria:**
  - **AC-6.1:** All non-loop signal connections flow in the active direction (`left-to-right` or `top-to-bottom`); cycle edges are identified and routed distinctly.
  - **AC-6.2:** Switching flow direction transposes current positions; flow direction and matching canvas dimensions persist across save and reload.
  - **AC-6.3:** Dragging and keyboard node movement are constrained perpendicular to flow and cannot reverse signal direction; saved positions are validated against this rule.
  - **AC-6.4:** Saved logical layout metadata (`logical-layout.json`) can be committed independently of wiring topology.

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

---

## CUJ-7B: View, Pin, Reply, and Resolve Collaborative Map Comments

- **Persona & Mode:** AV Volunteer / Technical Coworker / Maintainer · GitHub Pages (entry) → Cloudflare Workers + D1 (Comment & Comment-Viewing Host) or Local Dev
- **Goal:** Fact-check physical placements, wiring routes, and port details asynchronously across the team by reading and posting live pinned comment threads directly on the map—with zero GitHub account requirement, zero copy/paste handoffs, and no duplicate-issue friction.
- **Flow:**
  1. For normal browsing, users stay on **GitHub Pages** (`https://binnneal.github.io/ccic-sv/`) with a clean pin-free map. Clicking **Comments** in the top header (or following a shared `?thread=<id>` link) transitions into the same-origin **Cloudflare Workers + D1** comments host (`?comments=open&page=<view>` or `?thread=<id>`). Clicking **Comments** again (or the pane's **×** close button) exits comment mode and returns directly to the clean GitHub Pages view on the same tab.
  2. **Viewing requires no passcode:** The non-blocking right pane (expandable `392px` ↔ `552px`) immediately displays all open and resolved comment threads and numbered SVG pins (`1`, `2`, `3`…) across Physical markers/zone-relative floor spots, Logical cards/hosted apps/converters/wires, and Device rows, with **Open / Resolved / All** filtering, **Show on map**, **Copy link (`?thread=<id>`)**, and read-only **View map as filed (`<sha>`)** historical replay.
  3. **Posting requires the CCIC-SV team passcode once:** Clicking **＋ Add comment**, **Reply**, **Edit**, or **Resolve / Reopen** prompts inline for Display Name + Team Passcode (verified constant-time on the Worker → `HttpOnly; Secure; SameSite=Lax` signed session cookie + in-memory CSRF token; never stored in `localStorage`). Comment deletion is disabled in the UI and API for now; use **Resolve / Reopen** to close threads.
  4. Once unlocked, clicking any Physical marker/zone/passive fixture/empty zone floor spot (zone-relative `(x, y)` in `ft`), Logical card/hosted app/converter/wire, or Device row opens an inline composer in the right pane with a live `+` pending pin and duplicate-target nudge while keeping map drag-pan and scroll/pinch zoom fully active; clicking **Post** immediately writes to D1 and updates the live pin overlay for everyone.
  5. Clicking any existing pin (or inline `💬 #N` pill in Device view) smoothly scrolls the matching thread card straight to the top of the Comments pane so coworkers can read, reply, edit, or mark it **Resolved / Reopen**—no duplicate threads or separate draft handoffs. Clicking any card in the drawer auto-reveals its target (clearing conflicting domain/search/zone filters or traces if hidden) and focuses it cleanly on the map or table without losing drawer scroll position.
- **Guardrails:**
  - Normal map browsing stays on GitHub Pages; the Cloudflare Worker host is used strictly for comment viewing and posting.
  - Viewing comments requires no authentication; every state-changing write (`POST` / `PATCH`) enforces the server-verified `HttpOnly` session cookie, Synchronizer CSRF token (`X-CSRF-Token`), parameterized D1 SQL, and D1-backed IP-hash rate limiting (`DELETE` is disabled and returns `405`).
  - Arbitrary `(x, y)` coordinates are permitted **only** as zone-relative `(zoneId, x, y)` spots on the Physical floor plan—never raw canvas coordinates and never arbitrary coordinates in the Logical view.
- **Acceptance Criteria:**
  - **AC-7B.1:** On GitHub Pages, clicking **Comments** opens the configured Cloudflare comments host preserving the active view; exiting returns directly to GitHub Pages.
  - **AC-7B.2:** Viewing threads, corner-anchored pins, replies, `?thread=<id>` deep links, pin-to-drawer scroll-to-top, filter-aware card focus, and **View map as filed (`<sha>`)** work immediately without entering a passcode.
  - **AC-7B.3:** Posting, replying, editing, and resolving require unlocking once with the team passcode, enforce CSRF + rate limiting, keep map pan/zoom usable while typing, reject `DELETE` with `405`, and persist immediately in D1 without duplicate-submission traps.

---

## CUJ-8: Execute a Sunday Service Runbook and Scene Transitions

- **Persona & Mode:** AV Volunteer / Operator · Public Viewer (GitHub Pages) or Local Editor *(Phase 2)*
- **Goal:** Follow the Sunday service flow from Pre-Service through Closing smoothly across Sound, Video/Slides, and Livestream stations, seeing clearly what must be active, muted, switched, or guarded against at each scene and transition.
- **Flow:**
  1. Select a Sunday Service Runbook (e.g., **Standard Sunday Service**), optionally filtering by operator **Role** (**Sound**, **Video / Slides**, **Livestream**, or **All roles**).
  2. Step into any **Scene** (e.g., *Worship*, *Sermon — ProPresenter Slides*, *Sermon — Stage Laptop Video + Audio*) to see key target settings per device/app, active vs. muted signal paths, and prominent operational guardrails/warnings (such as mix-minus echo protection).
  3. Inspect a **Transition** (`Scene A → Scene B`) to review both the auto-computed state diff (what turns on/off or switches) and the explicitly ordered cue steps with verification checks.
  4. Click any referenced device, port, or connection to inspect or locate it directly on the Logical or Physical system maps.
- **Guardrails:**
  - Read-only static execution: session progress/checkmarks remain local to the browser session and never mutate Git configuration or require a backend.
  - Scenes display key operational intents and referenced ports/presets only—never overwhelming volunteers with full 64-channel fader tables.
  - Unverified vendor preset names (e.g., TF1 scene slots or OBS scene names) remain clearly labeled provisional until verified on site or audited in Phase 3A.
- **Acceptance Criteria:**
  - **AC-8.1:** Selecting a Runbook presents ordered service moments (procedures, scenes, and transitions) filterable by the 3 default roles (**Sound**, **Video / Slides**, **Livestream**) or **All roles**.
  - **AC-8.2:** Selecting a Scene accurately surfaces key target states, active vs. muted signal paths, and any associated warnings/guardrails linked to real entities and connections in `ccic-sv-setup.json`.
  - **AC-8.3:** Selecting a Transition displays both the deterministic state delta between `fromSceneId` and `toSceneId` and any explicitly ordered transition steps.

---

## CUJ-9: Run a Setup, Shutdown, or Troubleshooting SOP

- **Persona & Mode:** AV Volunteer / Operator · Public Viewer (GitHub Pages) or Local Editor *(Phase 2)*
- **Goal:** Execute repeatable Pre-Service Setup, Post-Service Shutdown, or live Troubleshooting playbooks (e.g., Livestream Echo, No Stage Laptop Video) consistently regardless of which volunteer is scheduled.
- **Flow:**
  1. Open a standalone **SOP** (`procedure`), filtered optionally by category (`setup`, `shutdown`, `troubleshooting`, `maintenance`) or **Role**.
  2. Walk through ordered checklist sections/steps, checking off completed steps in the browser session and reviewing verification cues and warnings.
  3. Jump directly from any step's linked device, port, or connection reference to its exact location on the Physical floor plan or signal path on the Logical diagram.
  4. Reset session checkmarks cleanly for the next Sunday service.
- **Guardrails:**
  - Checklist progress is strictly ephemeral/session-local and never writes to repository files.
  - Troubleshooting steps reference only real, validated entities, ports, and connections from `ccic-sv-setup.json`—never invented cables or unverified devices.
- **Acceptance Criteria:**
  - **AC-9.1:** Volunteers can check/uncheck SOP steps during a session and reset progress with one click without altering configuration files.
  - **AC-9.2:** Every entity, port, or connection reference in an SOP step resolves to a valid component and navigates cleanly to its inspection/map context.

---

## CUJ-10: Author, Validate, and Submit SOPs, Scenes, and Runbooks

- **Persona & Mode:** AV System Maintainer · Local Editor *(Phase 2)*
- **Goal:** Create, edit, and version-control Roles, Scenes, Transitions, SOPs, and Runbooks in `operations.json` with the same validation safety and config-only GitHub PR workflow used for wiring and layouts.
- **Flow:**
  1. In Local Editor, create, edit, reorder, or remove Roles, Scenes, Transitions, SOPs, or Runbooks—picking devices, ports, and connections from validated topology records rather than typing raw unverified IDs.
  2. Save changes locally; the local editor validates `operations.json` against `operations.schema.json` and cross-checks all entity/port/connection references against `ccic-sv-setup.json` before writing atomically.
  3. Inspect the persistent local-diff status and submit a clean config-only GitHub PR including `operations.json` (alongside any changed wiring/layout files).
- **Guardrails:**
  - Invalid or dangling references (`entityId`, `portId`, `connectionId`, `roleId`, `sceneId`, `sopId`) block saving and CI merges with actionable errors while preserving the maintainer's draft.
  - Renaming a device ID updates all matching references in `operations.json` atomically; deleting a referenced device, port, or connection lists dependent Scenes, Transitions, and SOPs before confirmation.
  - No passwords, stream keys, or tokens may be stored in `operations.json`.
- **Acceptance Criteria:**
  - **AC-10.1:** Local Editor saves validated changes to `operations.json` atomically and reflects them in the persistent unsubmitted-diff status.
  - **AC-10.2:** CLI (`npm run validate`), CI, and Local Editor reject broken `operations.json` schema or topology cross-references, and device ID renames/deletes preserve referential integrity across `operations.json`.
  - **AC-10.3:** Config-only GitHub PR creation includes changed `operations.json` within the approved configuration allowlist while excluding application code and unrelated working-tree changes.
