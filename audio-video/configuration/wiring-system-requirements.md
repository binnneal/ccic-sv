# CCIC-SV Audio & Video Wiring System

**Status:** Phase 1 requirements

## 1. Purpose and Scope

Build a data-driven configuration model and interactive web UI to document, inspect, filter, and maintain the CCIC-SV church audio and video setup. Keep structured wiring data separate from presentation so changes to equipment or routing update the UI without manually redrawing a diagram.

The UI is a static, read-only viewer for wiring topology. Maintainers update topology through validated files in Git. The UI may edit canvas positions, but must export layout metadata for a maintainer to commit through Git.

## 2. Design Principles

- Store devices, ports, connections, and layout metadata in human-readable structured files.
- Validate the data schema and cross-references before rendering or committing changes.
- Keep topology independent of UI rendering and layout.
- Make changes to devices, ports, connections, notes, and layout reviewable in Git history.
- Treat the device, channel, and routing details listed below as confirmed requirements.

### Future Extensibility (Not Phase 1)

- Keep the canonical configuration model extensible for future ingestion of raw configuration files exported by devices and software.
- A future import capability should translate supported exports into the canonical model and validate the result before proposing changes to the maintained configuration.
- Phase 1 does not include raw configuration ingestion or device-specific importers.

## 3. Data Model

### 3.1 Devices

Represent physical and virtual equipment. The configuration must identify the site with a stable ID, name, and list of zones. Each device must have a stable unique ID, name, zone/location selected from the site's zones, category, and optional notes.

The initial system includes representative equipment in these groups:

- Computers and software: Stage/Speaker Laptop, ProPresenter PC, OBS streaming PC, YouTube Studio.
- Converters and distribution: SDI converters/decoder, HDMI-to-NDI encoder, NDI-to-HDMI decoders, sanctuary TVs.
- Video switching: Blackmagic switcher.
- Audio: Yamaha TF1 mixer, amplifiers, main/monitor/stage/foyer speakers.

### 3.2 Ports and Channels

Define explicit ports for each device. A port must have a stable ID, display name, and direction (`input`, `output`, or `bidirectional`). Include applicable medium, connector/interface or protocol, channel or bus identifier, and optional notes. The model must support physical interfaces, logical audio channels/buses, and network interfaces. Signal domains are defined on connections.

Examples include a PC audio channel (PC CH 1), a mixer input channel (CH 5), a stereo key input (Key L/R CH 23/24), and a mixer output bus (Matrix 1/2), as well as HDMI, SDI, and network interfaces.

### 3.3 Connections

Represent each connection as a directed link from an output-capable port to an input-capable port. Each connection must include:

- Source and destination device/port references
- One or more domains, stored as a list: `audio`, `video`, `control`, and/or `stream`
- Medium: `analog`, `digital`, or `ip`
- Protocol/signal label, such as `HDMI`, `SDI`, `NDI`, `Dante`, `Analog Audio`, or `RTMP`
- Optional operational notes

A connection may carry multiple domains. For example, an OBS-to-YouTube RTMP connection may be tagged `audio`, `video`, and `stream`. Domain tags describe the signal function; medium and protocol describe how it is transported. A connection is eligible for a domain filter when it has any selected domain.

Named filter presets may be stored with the configuration, separately from layout metadata. The default **All signals** preset includes all four domains; the **Audio + Video**, **Audio only**, and **Video only** presets select their corresponding domains.

Document relevant signal behavior, including:

- Long-run SDI transport between the front and back racks.
- Blackmagic HDMI output converted to NDI over the network and decoded locally to HDMI for the six sanctuary TVs.
- Embedded SDI audio is muted/unused.
- Yamaha TF1 Matrix 1/2 routes via Dante to OBS.

### 3.4 Configuration Maintenance

Configuration files must support adding, changing, and removing devices, ports, connections, and notes. Validation must detect malformed data, duplicate IDs, missing device/port references, and invalid connection directions before the configuration is committed or rendered.

## 4. Web UI

### 4.1 Hosting and Data Loading

- Provide a static, client-side web UI hosted on GitHub Pages.
- Load wiring topology from the repository's structured configuration files.
- Do not require a backend service to view or inspect the wiring.
- The UI must validate configuration before rendering. If validation fails, show a clear error and do not silently render an incomplete topology.

### 4.2 Views and Filters

- Default to **All signals**, including audio, video, control, and stream connections.
- Provide quick views for **Audio + Video**, **Audio only**, and **Video only**.
- Allow filtering/highlighting by domain, medium (analog/digital/IP), and protocol.
- Support specific protocol filters including HDMI, SDI, NDI video, Dante audio, Analog Audio, and RTMP/stream.
- Apply domain selection as a match against any selected domain on a connection. Medium and protocol filters further narrow the displayed connections.

### 4.3 Visual Differentiation and Inspection

- Visually distinguish HDMI, SDI, NDI video, Dante audio, and Analog Audio using line styles, colors, badges, and a visible legend.
- Provide a clear fallback appearance for additional protocols.
- Allow selection of a device, port, or connection to inspect its metadata, signal path, and notes.
- Allow highlighting of upstream/downstream paths.

### 4.4 Navigation and Layout

- Provide both a logical block-diagram layout, emphasizing signal flow and device relationships, and a physical floor-plan layout, showing device locations by room or zone.
- Both layouts must use the same device and connection configuration, with separate view-specific layout metadata. The physical layout may include a floor-plan background.
- Support mouse-wheel zoom centered on the cursor, click-and-drag canvas panning, zoom in/out buttons, reset/100% zoom, and Fit to View.
- Allow dragging device nodes to make dense areas easier to inspect.
- Store shared node positions separately for each layout in metadata independent of the wiring topology.
- Allow maintainers to export updated layout metadata from the UI for a normal Git commit.
- Provide a reset-to-default action for each layout.

## 5. Validation and Version Control

- Store the canonical Phase 1 wiring configuration in `ccic-sv-setup.json` and define its structure in `setup.schema.json` using JSON Schema 2020-12.
- Provide a local validation command for the configuration.
- The validator must check schema compliance, unique identifiers, site-zone membership, connection domains, and device/port references and directions. Cross-reference checks may require validation beyond JSON Schema.
- Maintainers must run validation before committing configuration changes.
- GitHub Actions must validate configuration changes in CI.
- Store configuration and documentation in Git so wiring and channel changes have a reviewable commit history.

## 6. Acceptance Criteria

1. A valid configuration renders the complete topology in the default All signals view.
2. Audio + Video, Audio only, Video only, control, and stream filters show the connections whose domain tags match the selected view.
3. Medium and protocol filters distinguish analog, digital, IP, and the listed protocols.
4. Selecting a device, port, or connection displays its configured metadata and notes.
5. Users can switch between logical block-diagram and physical floor-plan layouts without duplicating wiring configuration.
6. Zoom, pan, fit/reset, and node dragging work in both layouts.
7. Exported, view-specific layout metadata can be committed separately without changing wiring topology.
8. Invalid schemas, duplicate IDs, and broken port references produce actionable validation errors and prevent rendering.
