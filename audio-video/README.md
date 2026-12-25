# CCIC-SV Audio & Video Team

This directory is the home for the church service audio and video team's data-driven system map, configuration source of truth, and operations documentation.

- **Live System Map (GitHub Pages):** <https://binnneal.github.io/ccic-sv/> *(clean, read-only Physical, Logical, and Device views)*
- **Live Map Comments (Cloudflare Workers + D1):** <https://ccic-sv-comments.ccic-sv.workers.dev/?comments=open> *(click **💬 Comments ↗** from the map header)*

> **Help fact-check Phase 1:** Open the live map and click **💬 Comments ↗** to view open verification questions directly on the Physical and Logical diagrams (no GitHub account or passcode needed to read). Enter your name and the CCIC-SV team passcode once to reply, pin corrections, or mark verified items resolved.

## 3-Minute Walkthrough

https://github.com/user-attachments/assets/61a7fc4a-a81d-48f9-96b4-56c8ef9ddacd

## Contents

- [Specifications](specs/README.md) — product goals, system architecture, CUJs, UI spec, and data/validation contracts.
- [Configuration](configuration/README.md) — canonical equipment inventory, signal flow, logical/physical layouts, and site baseline notes.
- [Web App](app/README.md) — frontend source, tests, build, and loopback local configuration editor.
- [Comments Worker](worker/README.md) — Cloudflare Workers + D1 backend code, schema, and deployment guide.
- [Standard operating procedures](sops/README.md) *(Phase 2 placeholder)* — repeatable setup, operation, and shutdown procedures.
- [Checklists](checklists/README.md) *(Phase 2 placeholder)* — service-day and event checklists.
- [References](references/README.md) *(Phase 2 placeholder)* — quick-reference material and technical documentation.

Keep instructions specific to the equipment and venue in use, and review them when the setup changes. Do not commit passwords, stream keys, passcodes, or other secrets to this public repository.
