# CCIC-SV

Technical documentation, configuration data, and tools supporting ministry teams at **CCIC-SV (Chinese Church in Christ – Silicon Valley)**.

## Active Projects

### [Audio & Video System Map](audio-video/README.md)

Data-driven wiring topology, interactive sanctuary floor plan, logical signal-flow viewer, and collaborative team fact-checking for the CCIC-SV sanctuary AV setup.

- **1-Minute Tour (video):** [Watch the main features](audio-video/README.md#1-minute-tour)
- **Live System Map (read-only):** <https://binnneal.github.io/ccic-sv/>
- **Live Map Comments (fact-checking):** <https://ccic-sv-comments.ccic-sv.workers.dev/?comments=open> *(no login required to view; team passcode required to post, reply, edit, or resolve)*

## Repository Layout

- `audio-video/` — Sanctuary AV [specifications](audio-video/specs/README.md), [configuration](audio-video/configuration/README.md), [web app](audio-video/app/README.md), [comments worker](audio-video/worker/README.md), and Phase 2 operations folders (`sops/`, `checklists/`, `references/`).
- [.github/workflows/](.github/workflows/) — CI validation, unit tests, and GitHub Pages / Worker deployment workflows.

> Do not commit passwords, stream keys, passcodes, or tokens to this public repository.
