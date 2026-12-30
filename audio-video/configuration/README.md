# Configuration

Store current audio/video system configuration notes here, such as equipment inventories, signal-flow diagrams, and documented settings. Keep each document scoped to a system or setup and include its owner and last-reviewed date.

- [Site Baseline & Assumptions](site-baseline.md) — CCIC-SV starter equipment baseline, provisional sanctuary dimensions, routing intent, and pending on-site confirmations.
- [Product & UI Specifications](../specs/README.md) — overall product goals, three-mode architecture, CUJs, detailed UI spec, and data/validation contracts.
- [CCIC-SV setup data](ccic-sv-setup.json) — canonical physical device groups, software endpoints, ports, connections, and view presets.
- [JSON Schema](setup.schema.json) — JSON Schema 2020-12 structure for validating the setup data (run `cd ../app && npm run validate`).
- [Logical layout](logical-layout.json) — widescreen logical-diagram canvas (`1840 × 1000` L→R) and physical/software endpoint positions.
- [Physical layout](physical-layout.json) — provisional sanctuary + Entrance Hall dimensions, nested zones, passive room/stage objects, and device placements.
- [Network layout](network-layout.json) — provisional network cables, ports, and traffic for the Network tab (no IP addresses, Wi-Fi names, or logins; `npm run validate` rejects IPv4 addresses).
- [TF1 & Dante patch sheet](tf1-patch.json) — Yamaha TF1 channel-by-channel Input/Output patch table (`Scene "A07 chinese s"`) joined with Dante StageBox and OBS routing (validated by [tf1-patch.schema.json](tf1-patch.schema.json)).
- [Web App & Local Editor](../app/README.md) — live GitHub Pages viewer (<https://binnneal.github.io/ccic-sv/>), live fact-checking comments (<https://ccic-sv-comments.ccic-sv.workers.dev/?comments=open>), and loopback local configuration editor.

Do not include passwords, stream keys, passcodes, or other secrets. Use approved access-controlled storage (or encrypted Cloudflare Worker secrets) for sensitive configuration.
