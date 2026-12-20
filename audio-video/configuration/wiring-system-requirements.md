# CCIC-SV Audio & Video Wiring System

**Status:** Phase 1 target requirements

## 1. Purpose and Scope

Build a data-driven configuration model and interactive web UI to document, inspect, filter, and maintain the CCIC-SV church audio and video setup. Keep structured wiring data separate from presentation so changes to equipment or routing update the UI without manually redrawing a diagram.

The public GitHub Pages UI is a static viewer and does not write to the repository. A local editor launched from a maintainer's checkout may update validated configuration files in that checkout. Changes remain local by default. The editor may offer an explicit, user-triggered configuration pull request flow; it must not commit or push automatically or include application code in that flow.

This document describes the target behavior. The starter viewer may not yet implement all of the editing and local-save requirements below.

## 2. Design Principles

- Store devices, ports, connections, and layout metadata in human-readable structured files.
- Validate the data schema and cross-references before rendering or committing changes.
- Keep topology independent of UI rendering and layout.
- Make changes to devices, ports, connections, notes, and layout reviewable in Git history.
- Treat the setup JSON and its schema as the source of truth for concrete equipment, ports, channels, routes, and notes. Examples in this document are illustrative, not assertions about installed equipment.
- Represent interchangeable or grouped equipment as one device record with an optional positive `quantity`; do not require individual IDs for units that the team does not distinguish.

### Future Extensibility (Not Phase 1)

- Keep the canonical configuration model extensible for future ingestion of raw configuration files exported by devices and software.
- A future import capability should translate supported exports into the canonical model and validate the result before proposing changes to the maintained configuration.
- Phase 1 does not include raw configuration ingestion or device-specific importers.

## 3. Data Model

### 3.1 Devices

Represent physical inventory separately from software endpoints. The configuration must identify the site with a stable ID, name, and list of zones. Each physical device group must have a stable unique ID, name, zone/location selected from the site's zones, category, and optional notes. An optional positive quantity records how many interchangeable units a group represents; individual units need not be listed separately.

Logical software applications and external services are stored in a separate `softwareEndpoints` collection, not as physical inventory. Each endpoint has a globally unique ID, name, kind (`application` or `service`), ports, and optional notes. An application must reference its physical host device with `hostDeviceId`; each application port binds to the relevant host interface using `hostPortId`. A service is external and has its own zone, such as Cloud. Signal connections may terminate at either a physical device or a software endpoint. Host relationships are not signal connections and must not be used as a substitute for signal flow.

Inventory counts and batch edits apply only to physical device groups. Grouped devices such as six TVs or several interchangeable converters remain one inventory record, without individually distinguishing the units.

All devices in the `converter` category have a logical location of **Inline**, independent of their physical zone. Preserve the actual zone and floor-plan placement as physical-location metadata.

Illustrative equipment groups include:

- Physical computers: Stage/Speaker Laptop, ProPresenter PC, OBS streaming PC.
- Software endpoints: ProPresenter, OBS Studio, YouTube Studio.
- Converters and distribution: stage HDMI-to-SDI converter, SDI-to-HDMI converter for Magewell, Magewell HDMI-to-NDI encoder, grouped SDI-to-HDMI TV adapters, sanctuary TVs.
- Video switching: Blackmagic switcher.
- Audio: Yamaha TF1 mixer, Dante stage box, amplifiers, main/monitor/stage/foyer speakers.

The `stagebox` category is supported for a physical Dante stage box. The confirmed stage box is a Yamaha Tio1608-D. The configuration routes stage microphone/instrument analog inputs into it, then represents its Dante link through the network switch to the TF1; the exact channel patch remains pending confirmation.

The initial inventory should also be reconstructible from this list of physical groups: Stage Laptop; Stage Mics & Instruments; Stage Box (Dante); SDI Converter (Front Rack); SDI Converter / Decoder (Back, bypassed in the current route); ProPresenter PC; ProPresenter HDMI-to-SDI Converter; Blackmagic Switcher; SDI-to-HDMI Converter for Magewell; Magewell HDMI-to-NDI Encoder; Sanctuary Network Switch; SDI-to-HDMI Adapters (quantity 6); Sanctuary TVs (quantity 6); Yamaha TF1 Digital Mixing Console; Main Amplifier; Monitor Amplifier; Main Speakers; Stage / Foyer Speakers; and Live Streaming Windows PC. Represent ProPresenter, OBS Studio, and YouTube Studio as software/service endpoints, not extra physical inventory rows. The live-streaming PC is the physical host for OBS Studio and receives the NDI video input from the network; it also provides USB audio to TF1 CH 1/2. The YouTube Studio service is external. Grouped quantities do not imply individually tracked units.

### 3.2 Ports and Channels

Define explicit ports for each device. A port must have a stable ID, display name, and direction (`input`, `output`, or `bidirectional`). Include applicable medium, connector/interface or protocol, channel or bus identifier, and optional notes. The model must support physical interfaces, logical audio channels/buses, and network interfaces. Signal domains are defined on connections.

The model must support, at minimum, the starter audio labels **PC CH 1**, **CH 5**, **CH 22**, **Key L/R CH 23/24**, **WL1 CH 25**, **RX1/WL2 CH 26**, **Vox2 CH 27/32**, **AUX 1**, **Master**, and **Matrix 1/2**, plus HDMI, SDI, and network interfaces. Preserve the channel/bus identifier as structured port metadata, not only as display text. These names describe the required concepts; spelling and additional descriptive labels in the maintained configuration remain authoritative.

The ingested TF1 patch uses USB audio from the Streaming PC for CH 1/2 and Dante for channels CH 3–21 and CH 23–24, while legacy analog inputs CH 22 and CH 25–32 are marked deprecated in the configuration. It also records stereo AUX buses, Matrix 1/2 Dante outputs, and other outputs from the pasted TF1 map. Treat these labels as the current imported patch data, not as independently verified console settings.

### 3.3 Connections

Represent each connection as a directed link from an output-capable port to an input-capable port. Each connection must include:

- Source and destination device/port references
- One or more domains, stored as a list: `audio`, `video`, `control`, and/or `stream`
- Medium: `analog`, `digital`, or `ip`
- Protocol/signal label, such as `HDMI`, `SDI`, `NDI`, `Dante`, `USB Audio`, `Analog Audio`, or `RTMP`
- Optional operational notes

A connection may carry multiple domains. For example, an OBS-to-YouTube RTMP connection may be tagged `audio`, `video`, and `stream`. Domain tags describe the signal function; medium and protocol describe how it is transported. A connection is eligible for a domain filter when it has any selected domain.

Named filter presets may be stored with the configuration, separately from layout metadata. The default **All signals** preset includes all four domains; the **Audio + Video**, **Audio only**, and **Video only** presets select their corresponding domains.

Use optional notes to document relevant signal behavior where confirmed by the maintained configuration. Illustrative behaviors include:

- Long-run SDI transport from the front converter directly to the Blackmagic SDI input; the back-rack SDI-to-HDMI converter is bypassed.
- Blackmagic program SDI output routed through the grouped SDI-to-HDMI adapters to the six sanctuary TVs. The exact SDI output fan-out and cable mapping are not yet specified.
- Blackmagic SDI output converted to HDMI, then to NDI by the Magewell encoder; NDI travels over the network to the Streaming PC. NDI is not used for TV distribution.
- Embedded SDI audio is muted/unused.
- Yamaha TF1 Matrix 1/2 routes via Dante to OBS.

The initial signal-path baseline is:

1. Stage Laptop video passes through the front-rack HDMI-to-SDI converter and long SDI run directly to the Blackmagic SDI input. Bypass the back-rack SDI-to-HDMI decoder on this route. ProPresenter PC HDMI passes through its own HDMI-to-SDI converter to a second Blackmagic SDI input.
2. The Blackmagic Smart Videohub 12×12 has SDI inputs/outputs and Ethernet control only. Its SDI output feeds an SDI-to-HDMI converter, then the Magewell HDMI-to-NDI encoder; NDI travels over the sanctuary network to the Streaming PC NDI input, where OBS Studio runs.
3. A Blackmagic SDI output feeds the grouped six SDI-to-HDMI adapters, whose HDMI outputs feed the six grouped sanctuary TVs. This is the TV path; do not substitute NDI decoders or invent individual SDI output assignments/cable mappings that have not been confirmed.
4. The Stage Laptop provides video over HDMI only. The Streaming PC provides USB audio to TF1 **CH 1/2**. The confirmed Yamaha Tio1608-D stage box receives analog stage microphone/instrument inputs and sends them over Dante through the network to the TF1; its exact channel patch remains unconfirmed.
5. TF1 **Master** feeds the main amplifier and main speakers. The draft routes TF1 **AUX 1** to the monitor amplifier and stage/foyer speakers, pending confirmation against **AUX 7 (Floor)**. TF1 **Matrix 1/2** is sent over Dante through the network to OBS. OBS sends the program stream to the external YouTube Studio ingest endpoint using RTMP.

This is the starter routing intent, not permission to assume undocumented connector assignments, cable counts, or fan-out details. Keep uncertain details in notes and mark them as unconfirmed.

When importing a manually updated configuration, preserve its `ingestionMetadata` provenance and pending confirmations. Resolve structural schema errors, but do not convert unresolved equipment/routing statements into verified facts. The Blackmagic Switcher is identified as the Smart Videohub 12×12; it is an SDI router with Ethernet control only, not an NDI encoder. The monitor amplifier route remains pending confirmation between TF1 AUX 1 and AUX 7 (Floor).

### 3.4 Physical Layout

- Model rooms and subregions as nested rectangles with dimensions and positions.
- Region and device positions use the object's center as the anchor. Coordinates are relative to the parent region's center unless otherwise stated; positive x is right and positive y is up. For example, `(x: +2, y: -2)` means two units right and two units toward the bottom of the parent.
- Every non-root region must reference a parent region and its full rectangle must be contained by that parent. Region dimensions must be positive; reject invalid parent references, cycles, and moves/resizes that would leave child regions or device placements outside their parent.
- Region creation and editing must expose the parent, center-relative x/y coordinates, width, and height. Editing a region must clearly identify the units and parent-relative coordinate convention before save.
- A device may be placed inside a named subregion, such as an amplifier in the front-right area of the sanctuary, without encoding that relationship in the device's topology data.
- Keep approximate assumptions and units explicit. Starter dimensions and placements are provisional until verified on site.

The initial room is a rectangle, with the following user-provided planning ranges and nominal model:

| Measurement | Planning range | Nominal starter value |
| --- | ---: | ---: |
| Sanctuary wall-to-wall width | 42–50 ft | 45 ft |
| Back wall to rear chancel wall total length | 75–90 ft | 82 ft |
| Stage-front edge to rear AV booth / seating-area depth | 55–65 ft | 60 ft |

Model the nominal 82 ft length as approximately 18 ft stage/chancel, 55 ft seating, and 9 ft rear foyer/AV area. Use roughly 14–16 rows at 3.2–3.5 ft row pitch as a visual seating assumption. The seating concept has two 14–16 ft chair/pew banks, a 5–6 ft center aisle, and side egress aisles; these are planning context, not a building-code certification or an as-built survey. The floor plan uses feet, with the stage/front at the top and the rear wall at the bottom.

Place the AV bench provisionally at the last row, on the audience-left side of the center aisle. The ProPresenter PC, live-streaming/YouTube PC, and Yamaha TF1 are the user's stated occupants of that bench. The front-rack/back-rack locations and all other initial placements remain approximate until surveyed. The amplifier/front-right example above explains how to express a location; it is not a special fixed-location requirement for a particular amplifier.

### 3.5 Configuration Maintenance

Configuration files must support adding, changing, and removing devices, ports, connections, and notes. Validation must detect malformed data, duplicate IDs, missing device/port references, and invalid connection directions before the configuration is committed or rendered.

### 3.6 Inventory Spreadsheet Exchange

- Support exporting the device-group inventory to a Google Sheet and importing inventory changes from an authorized Google Sheet.
- Represent one physical device group per inventory row, with its stable ID, name, category, zone/location, optional model/notes, and grouped quantity. Do not expand quantity into per-unit rows or require IDs for interchangeable units.
- Include the group's port definitions in the sheet exchange, keyed to the parent device-group ID. A separate ports tab or an equivalent normalized representation is acceptable; each port must retain its ID, label, direction, interface/medium, protocol, channel/bus, and notes where present.
- Round-trip inventory fields, ports, and quantities without changing wiring topology, software endpoints, logical positions, or physical placements as a side effect. Do not include connections or layout data in the inventory sheet exchange. If a sheet operation changes device IDs, apply the same collision and reference-update rules as an in-app ID edit.
- Validate imported inventory data and references before proposing or applying changes to the canonical configuration. Report row-level validation/conflict errors and do not partially apply an invalid import.
- Use an authorized sheet/account and an explicit user action for import/export. Do not place credentials or access tokens in the configuration, exported sheet, or browser-visible source.

## 4. Web UI

### 4.1 Hosting and Data Loading

- Provide a static, client-side web UI hosted on GitHub Pages.
- Load wiring topology from the repository's structured configuration files.
- Do not require a backend service to view or inspect the wiring.
- The UI must validate configuration before rendering. If validation fails, show a clear error and do not silently render an incomplete topology.
- Keep the hosted viewer read-only. Enable file-writing only in an explicitly launched local editing mode connected to the user's local repository checkout.
- The local editing service must be restricted to the repository's configuration files and loopback interface; it must not expose arbitrary file writes or send configuration data to a remote service except through the explicit, user-triggered configuration-PR workflow.

### 4.2 Views and Filters

- Default to **All signals**, including audio, video, control, and stream connections.
- Provide quick views for **Audio + Video**, **Audio only**, and **Video only**.
- Allow filtering/highlighting by domain, medium (analog/digital/IP), and protocol.
- Support specific protocol filters including HDMI, SDI, NDI video, Dante audio, Analog Audio, and RTMP/stream.
- Apply domain selection as a match against any selected domain on a connection. Medium and protocol filters further narrow the displayed connections.

### 4.3 Visual Differentiation and Inspection

- Visually distinguish HDMI, SDI, NDI video, Dante audio, and Analog Audio using line styles, colors, badges, and a visible legend.
- Provide a clear fallback appearance for additional protocols.
- Clicking a device, connection, or physical region must update the right-side inspector with that object's properties. Preserve its existing metadata, signal path, and notes.
- Support a marquee drag selection on both the logical and physical canvases. Show a property summary for every selected object in the right-side inspector, including common attributes such as protocol/endpoints for connections and parent/coordinates/dimensions for regions. Shift-click may add or remove individual objects from the selection.
- Show device, port, region, placement, and connection notes in hover tooltips where an object is represented in the UI; tooltips supplement, not replace, the full inspector details.
- Allow the right-side panel to be hidden and restored in each view to reclaim canvas/table space; clearly label the toggle and preserve the current selection.
- Allow highlighting of upstream/downstream paths.

### 4.4 Navigation and Layout

- Provide both a logical block-diagram layout, emphasizing signal flow and device relationships, and a physical floor-plan layout, showing device locations by room or zone.
- Present the top-level tabs in this order: **Physical**, **Logical**, **Device**. Open the **Physical** tab by default.
- Let users switch the logical wiring DAG between **Left to right** and **Top to bottom** flow. Keep left-to-right as the default. Transpose the current node positions on switching so manual spacing is preserved; persist the selected direction and matching canvas dimensions in `logical-layout.json`.
- Derive logical flow layers from connection topology rather than physical zones. Treat software host relationships as separate, non-signal links that do not determine signal-flow ranks.
- Permit backward signal arrows only for connections that participate in a directed cycle. Identify and visually route those loop connections distinctly; keep all other connections flowing in the selected direction.
- Keep logical node dragging perpendicular to the selected flow direction so repositioning cannot reverse signal direction. Validate saved logical positions against the selected direction and the loop exception.
- Both layouts must use the same device and connection configuration, with separate view-specific layout metadata. The physical layout may include a floor-plan background.
- Zoom must not depend on clicking the on-screen plus/minus buttons. Support keyboard zoom in/out (`+`/`=`, `-`), reset (`0`), Fit (`F`), and arrow-key panning when the canvas is focused.
- On the canvas, Ctrl/Command+wheel zooms around the pointer; trackpad pinch also zooms. Ordinary wheel/trackpad scrolling pans, and Space+drag pans. Keep these gestures consistent in the logical and physical views.
- Support familiar keyboard behavior when a canvas is focused: `+`/`=` zoom in, `-` zoom out, `0` resets to 100%, `F` fits the view, and arrow keys pan the canvas by default. When **Move node** is active for a selected device, arrow keys move it; in the logical view movement is limited to the cross-flow axis (vertical for left-to-right flow, horizontal for top-to-bottom flow) and must not reverse signal flow. In the physical view, arrow keys move the selected device in either axis.
- Keep buttons for zoom in/out, reset/100%, and Fit to View as discoverable alternatives.
- Keep interaction tips concise and adjacent to the canvas, without a full-width banner. Include the platform-appropriate zoom shortcut and pan gesture; button labels provide reset and Fit alternatives.
- Allow dragging device nodes within their logical flow column/row, perpendicular to flow, and dragging them freely in the physical layout, to make dense areas easier to inspect.
- Store shared node positions separately for each layout in metadata independent of the wiring topology. Keep logical positions in `logical-layout.json` and physical regions/placements in `physical-layout.json`.
- Allow maintainers to export updated layout metadata from the UI for a normal Git commit.
- Provide a reset-to-default action for each layout.
- Use a compact shared filter-toolbar style across all three views, with clear/reset controls and no duplicate page-level hero or redundant footer banners. Keep the persistent repository-change status in the compact application header.
- The inventory view must provide a sortable multi-column table and search/filter controls for device type and location.
- On a fresh app session, initialize equipment search to empty and type/location filters to **All**. Use these same controls in Inventory and Physical layout; filters narrow both the equipment list and physical map markers, and may persist when switching between those views. A reset/clear action restores the unfiltered state.
- The logical view must show configured connections between devices, with signal-view, medium, and protocol filters. The physical view must show regions and placed device groups, retaining provisional room dimensions and orientation in a compact map caption rather than a large room-model banner.
- Reduce page-level outer gutters and unused whitespace by approximately 25% from the starter UI as a target, adjusting for viewport size. Use the reclaimed space to improve text readability (especially table rows, device labels, and inspectors); do not shrink fonts or interactive hit targets to achieve the spacing reduction.

### 4.5 Physical-Layout Placement and Device Editing

- Right-clicking an empty spot in the physical-layout canvas opens an in-app context menu with **Place device here**. Suppress the browser's default context menu only within the canvas. Provide an equivalent keyboard-accessible command (for example, the context-menu key or `Shift+F10`).
- The placement menu provides a searchable picker of existing device groups and a **Create new device** action.
- Choosing an existing device group moves its existing physical placement to the clicked point; it must not create a duplicate record or marker. If the device is already visible on the current map, highlight its existing marker while it is being identified/selected, then show the proposed move before confirmation. If it has no placement, create its first placement.
- Convert the clicked canvas point into coordinates relative to the center of the containing parent region. Choose the most specific containing region by default and show the destination region and coordinates before saving. Keep the existing centered-anchor and axis conventions explicit in the UI.
- **Create new device** opens a form for the device's stable ID, name, category, zone, optional model, grouped quantity, notes, and ports. A new physical placement and its device record are committed together; the form must not silently invent ports or connections.
- Provide **Add region** and **Edit region** flows in the physical-layout view. Region forms must allow the label, parent region, center-relative x/y location, width, and height to be entered or changed. A selected region should also offer an **Add child region** action.
- Validate the complete nested layout before saving a region. Reject a region that exceeds its parent, an invalid/cyclic parent reference, a non-positive dimension, or an edit that would displace child regions or device placements outside their parent. Keep the edit draft visible with an actionable error.
- Provide an edit flow from inventory rows, device inspectors, and physical markers. It must support changing device metadata, grouped quantity, location/zone, notes, and ports, and provide a clear create/save/cancel path.
- Allow an existing device ID to be changed when the new ID is valid and unique. Update every connection endpoint, logical position, physical placement, and view highlight reference to the new ID as one validated save; reject conflicts without changing any files.
- When removing a device or port, identify dependent connections and placements and require explicit confirmation/resolution. Never silently cascade-delete dependent configuration.
- Device metadata and physical placement remain separate in their respective configuration files. Editing position alone must not alter topology; ordinary metadata edits must not alter connections. An explicit device ID change must preserve topology by updating its references rather than deleting or disconnecting signals.
- In the inventory, provide checkboxes for selecting physical device groups and a select-visible control. Shift-click selects a continuous range in the current sorted and filtered order. Show the total selected count and how many selected groups are outside the current view.
- Provide batch editing for common shared fields, initially device type/category and location/zone. A blank or “leave unchanged” field must preserve that field on every selected group. Batch edits must never change IDs, names, ports, quantities, connections, software endpoints, or layout placements. Validate and save the complete change as one local configuration operation; clear the selection only after a successful save.
- Logical diagrams and inspection must show software endpoints as distinct nodes and show their host relationship separately from signal connections. The physical layout and inventory show physical devices only. Selecting an application endpoint exposes its host and bound host ports; selecting an external service identifies it as external.
- On the logical or physical canvas, selecting an object updates the right-side property inspector. Shift-drag marquee selection must select all enclosed object centers (and logical connections intersecting the marquee); show each selected object's key properties in the inspector and allow Shift-click to add/remove objects.
- Render every converter as a compact circular inline node instead of a full-size device card. Connect its input- and output-side signal paths directly to the marker and preserve each connection's own protocol style, so conversion between signal types remains visible while the converter is visually secondary. Keep its full name, ports, and physical zone available in inspection.
- On the physical floor plan, retain the converter's actual placement but use a smaller, muted marker without a prominent label. Preserve selection, inspection, and drag/move hit targets.

### 4.6 Local Save and Repository-Diff Status

- In local editing mode, save supported edits directly to the repository's configuration files: `ccic-sv-setup.json` for device records and ports, `logical-layout.json` for logical device positions, and `physical-layout.json` for physical regions and placements. Do not treat browser-only state or local storage as the saved configuration.
- Validate the complete affected configuration, including schema, cross-references, region containment, and placement references, before writing. On validation or write failure, show an actionable error, retain the user's draft, and leave the last valid files intact.
- Make multi-file operations (such as creating and placing a device) atomic from the user's perspective: either all affected files are saved, or none are.
- Distinguish **unsaved edits** from edits **saved locally but not submitted**. Before navigating away with unsaved edits, offer Save, Discard, or Cancel.
- Display a persistent, prominent status in the application header when the local configuration differs from the repository's committed source of truth. Include the number or names of changed files and wording such as **Saved locally · not yet submitted**. The status must survive page navigation and reload by reading the local working-tree state, not only transient UI state.
- Provide a way to inspect the local diff or changed-file summary. Clear the unsubmitted status only when the working tree matches the committed source again; saving a file is not the same as submitting it.
- The UI must not commit, push, or discard repository changes automatically. An explicit configuration-PR action may create a branch, commit, and push only the validated configuration files included in its preview. It must not include application code or unrelated working-tree changes; all other changes remain untouched. The maintainer reviews the resulting pull request before approval or merge.

### 4.7 Configuration Pull Request Submission

- In local editing mode, provide an explicit **Create configuration PR** action for submitting validated changes for review.
- Before submission, show the exact configuration-only diff and let the maintainer provide or confirm the pull-request title and description. The submission must be limited to `ccic-sv-setup.json`, `logical-layout.json`, and `physical-layout.json`; changes to application code or other files must remain excluded.
- Submit from a dedicated branch based on the configured repository base branch. Do not modify, stage, commit, or push unrelated working-tree changes.
- Use a fine-grained personal access token restricted to the target repository, with **Contents: Read and write** and **Pull requests: Read and write** permissions. Read the token only in the local editor service environment; never expose it to browser code, configuration files, logs, or the pull-request diff.
- Report progress, the resulting pull-request URL, and actionable authentication, validation, network, or Git errors. Do not claim submission succeeded until GitHub confirms the pull request was created.

## 5. Validation and Version Control

- Store the canonical Phase 1 wiring configuration in `ccic-sv-setup.json` and define its structure in `setup.schema.json` using JSON Schema 2020-12.
- Provide a local validation command for the configuration.
- The validator must check schema compliance, unique identifiers, site-zone membership, connection domains, and device/port references and directions. It must also check logical-layout device references and physical-layout region nesting, containment, and device references. Cross-reference checks may require validation beyond JSON Schema.
- Maintainers must run validation before committing configuration changes.
- GitHub Actions must validate configuration changes in CI.
- Store configuration and documentation in Git so wiring and channel changes have a reviewable commit history.

## 6. Acceptance Criteria

1. A valid configuration renders the configured devices and connections in the default All signals view; unconnected devices can be shown on demand.
2. Audio + Video, Audio only, Video only, control, and stream filters show the connections whose domain tags match the selected view.
3. Medium and protocol filters distinguish analog, digital, IP, and the configured protocols.
4. Selecting a device, port, or connection displays its configured metadata and notes.
5. Users can switch between logical block-diagram and physical floor-plan layouts without duplicating wiring configuration.
6. Zoom, pan, fit/reset, and node dragging work in both layouts.
7. Exported, view-specific layout metadata can be committed separately without changing wiring topology.
8. Invalid schemas, duplicate IDs, and broken port references produce actionable validation errors and prevent rendering.
9. The inventory can be sorted and filtered without modifying source configuration.
10. Inventory search/type/location filters start cleared, and **Clear filters** restores the complete inventory.
11. The Physical layout uses the Inventory search/type/location filters to narrow its map markers and equipment list; clearing filters restores all placed groups.
12. Users can zoom and pan with the documented keyboard and mouse/trackpad gestures without relying on zoom buttons; the gestures are discoverable beside the canvas without a full-width instruction banner.
13. Page-level gutters and whitespace are reduced from the starter while key text and control hit targets remain comfortably readable; the shared header and filters do not push the active view far below the top of the page.
14. Right-clicking a physical-layout location opens the placement workflow; selecting an already placed device highlights its current marker and moves that one record rather than duplicating it.
15. Users can create and edit device groups and ports in local editing mode. Device IDs can be changed without collisions, and all dependent references update atomically. The affected configuration files are validated and saved locally, with no silent loss of connections or placements.
16. After a successful local save, the UI clearly reports that the repository has unsubmitted changes and allows the maintainer to inspect the diff. The public GitHub Pages viewer remains read-only; the UI never commits or pushes automatically.
17. The logical graph includes both physical device groups and software/service endpoints, with globally unique IDs and validated host/host-port bindings. The physical floor plan and inventory contain physical device groups only.
18. Maintainers can select multiple device groups, select a sorted/filtered range with Shift-click, and batch-edit category and/or location while leaving blank fields unchanged; no other configuration fields are modified by the batch operation.
19. Maintainers can create and edit nested physical regions, with dimensions and center-relative location saved against a selected parent; invalid containment and invalid dimensions cannot be saved.
20. Clicking an individual object in either diagram updates its property inspector. Marquee selection can select multiple canvas objects, and the inspector displays properties for every selected object.
21. The TV distribution path uses the Blackmagic Switcher's SDI output, grouped SDI-to-HDMI adapters, and the sanctuary TVs; no NDI-to-HDMI decoders or NDI TV-distribution connection are present. Keep the unspecified SDI fan-out/cable mapping explicit rather than inventing individual links.
22. Logical signal connections flow in the selected left-to-right or top-to-bottom direction unless they participate in a directed cycle. Switching direction transposes the existing layout; the direction and matching canvas dimensions persist across save/reload; dragging or keyboard-moving a node cannot reverse signal direction, and validation rejects backward non-loop edges.
23. In local editing mode, a maintainer can preview and explicitly submit a validated configuration-only PR using a fine-grained PAT. The resulting branch contains only changed allowlisted configuration files, excludes application code and unrelated working-tree changes, and the UI reports the PR URL or a clear error.
24. The top-level tabs are ordered Physical, Logical, Device, and the Physical tab is selected on a fresh page load.
25. The initial physical model records the provisional 45 ft × 82 ft rectangular auditorium, its 18/55/9 ft stage/seating/rear-area split, the stated seating assumptions, and the AV bench at the last row audience-left of the center aisle. The ProPresenter PC, live-streaming/YouTube PC, and TF1 are placed there; all placements are labeled provisional.
26. The starter topology preserves the stage HDMI-to-SDI-to-HDMI path, the switcher's NDI streaming path and SDI-to-HDMI TV path, the listed TF1 input/output channels, Dante Matrix 1/2 to OBS, and RTMP to YouTube Studio. There are no NDI-to-HDMI TV decoders, and unspecified SDI fan-out is not invented.
27. Google Sheet inventory export/import represents grouped device records and quantity, validates before application, reports row-level errors, and does not silently alter connection or layout data.
