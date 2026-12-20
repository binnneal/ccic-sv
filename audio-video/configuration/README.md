# Configuration

Store current audio/video system configuration notes here, such as equipment inventories, signal-flow diagrams, and documented settings. Keep each document scoped to a system or setup and include its owner and last-reviewed date.

- [Wiring System Requirements](wiring-system-requirements.md) - Phase 1 requirements for the data model and interactive wiring UI.
- [CCIC-SV setup data](ccic-sv-setup.json) - physical device groups, software endpoints, ports, connections, and view presets.
- [JSON Schema](setup.schema.json) - structure for validating the setup data.
- [Logical layout](logical-layout.json) - logical-diagram canvas and physical/software endpoint positions.
- [Physical layout](physical-layout.json) - provisional auditorium dimensions, regions, and device placements.
- [Starter web app](../app/) - physical-device inventory with batch editing, logical wiring/endpoints, and physical-layout views.

Do not include passwords, stream keys, or other secrets. Use approved access-controlled storage for sensitive configuration.
