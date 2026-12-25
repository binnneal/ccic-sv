https://github.com/user-attachments/assets/61a7fc4a-a81d-48f9-96b4-56c8ef9ddacd

# Audio & Video Team

This directory is the home for the church service audio and video team's setup and operations documentation.

## Contents

- [Specifications](specs/README.md) - product goals, three-mode system architecture, CUJs, detailed UI spec, and data/validation contracts for the GitHub Pages viewer, Cloudflare comments host, and local editor.
- [Configuration](configuration/README.md) - equipment, signal flow, layouts, and site baseline notes.
- [Web App](app/README.md) - static GitHub Pages viewer (<https://binnneal.github.io/ccic-sv/>) and local configuration editor.
- [Comments Worker](worker/README.md) - Cloudflare Workers + D1 backend (<https://ccic-sv-comments.ccic-sv.workers.dev>) powering live pinned map comments (open viewing, passcode-gated posting).
- [References](references/README.md) - quick-reference material and technical documentation.
- [Standard operating procedures](sops/README.md) - repeatable setup, operation, and shutdown procedures.
- [Checklists](checklists/README.md) - service-day and event checklists.

Keep instructions specific to the equipment and venue in use, and review them when the setup changes. Do not commit passwords, stream keys, or other secrets to this public repository.
