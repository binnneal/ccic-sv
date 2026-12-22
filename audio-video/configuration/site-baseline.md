# CCIC-SV Site Baseline & Provisional Assumptions

**Status:** Provisional site reference (verify on site)  
**Authoritative configuration files:** [ccic-sv-setup.json](ccic-sv-setup.json), [logical-layout.json](logical-layout.json), [physical-layout.json](physical-layout.json)

> [!NOTE]
> The JSON files above are the authoritative source of truth for installed equipment, ports, channels, connections, and layouts. This document records the initial CCIC-SV venue assumptions, starter routing baseline, data provenance, and open on-site confirmations so they remain decoupled from the generic [product and UI specifications](../specs/README.md).

---

## 1. Starter Equipment Baseline

### Physical Device Groups
The initial CCIC-SV sanctuary inventory covers these physical groups (grouped quantities represent interchangeable units, not individually tracked IDs):

- **Sources & Computers:** Stage Laptop, Stage Mics & Instruments, ProPresenter PC, Live Streaming Windows PC
- **Converters & Encoders:** SDI Converter (Front Rack, HDMI-to-SDI), SDI Converter / Decoder (Back, SDI-to-HDMI, currently bypassed), SDI-to-HDMI Adapters (`quantity: 6`)
- **Switching & Network:** Blackmagic Smart Videohub 12×12 Switcher, Sanctuary Network Switch
- **Audio:** Yamaha Tio1608-D Stage Box (Dante), Yamaha TF1 Digital Mixing Console, Main Amplifier, Monitor Amplifier, Main Speakers, Stage / Foyer Speakers
- **Displays:** Sanctuary TVs (`quantity: 6`)

### Software & Service Endpoints
Modeled in `softwareEndpoints` rather than physical inventory:
- **ProPresenter** (`application`, hosted on `propresenter_pc`)
- **OBS Studio** (`application`, hosted on `obs_pc`, receiving NDI A/V over the sanctuary network and Dante audio from TF1)
- **YouTube Studio** (`service`, external `Cloud` ingest endpoint)

---

## 2. Starter Signal-Path Baseline

1. **Stage & ProPresenter A/V and Video-Only Switcher Path:**
   - Stage Laptop outputs HDMI video + embedded audio (no separate analog audio or Dante link), passing through the front-rack HDMI-to-SDI converter and long-run SDI directly into the ProPresenter PC SDI card input (bypassing the back-rack SDI-to-HDMI decoder).
   - ProPresenter PC has an SDI input/output card (no HDMI output) and routes a **video-only** SDI output directly to a Blackmagic Switcher SDI input for sanctuary TV distribution (audio excluded by design).
2. **ProPresenter to Live Stream (NDI A/V → OBS → YouTube):**
   - ProPresenter outputs **NDI A/V** (video + embedded Stage Laptop/ProPresenter audio) directly over Ethernet (via `Sanctuary Network Switch`) to **OBS Studio** (`obs_studio.ndi_in`, no Blackmagic-to-NDI converter chain). Logical IP connections record `viaDeviceId: "sanctuary_lan"` as transport metadata so the L2 switch stays in the Physical and Device views without introducing an inline hub or artificial loop in the Logical signal flow.
   - OBS Studio streams combined audio/video to YouTube Studio over RTMP.
3. **Switcher to Sanctuary TVs (Video Only by Design):**
   - The Blackmagic Smart Videohub 12×12 is an SDI router with Ethernet control only (not an NDI encoder).
   - A Blackmagic SDI output feeds the grouped six SDI-to-HDMI adapters, whose HDMI outputs feed the six grouped sanctuary TVs (**video only**—sanctuary TVs do not carry audio).
   - NDI is **not** used for sanctuary TV distribution; do not introduce NDI-to-HDMI TV decoders or invent unconfirmed SDI fan-out / cable mappings.
4. **Audio Inputs to Yamaha TF1:**
   - Streaming PC provides USB audio to TF1 **CH 1/2** (carrying PC/monitored Stage Laptop audio to the sanctuary PA). Because TF1 simultaneously returns `Matrix 1/2` over Dante to OBS Studio on the same Streaming PC, this forms a **bidirectional Streaming PC ↔ TF1 audio loop** that requires careful mix-minus/monitoring discipline to avoid echo—and is a candidate for future refactoring (feeding ProPresenter/Stage Laptop audio directly into TF1 via Dante or USB so TF1 acts as the single audio master and TF1 → OBS becomes strictly one-way).
   - Yamaha Tio1608-D stage box receives analog stage microphones/instruments and feeds Dante via the sanctuary network switch to the TF1.
   - The starter model preserves key audio channel/bus concepts including **PC CH 1**, **CH 5**, **CH 22**, **Key L/R CH 23/24**, **WL1 CH 25**, **RX1/WL2 CH 26**, **Vox2 CH 27/32**, **AUX 1**, **Master**, and **Matrix 1/2** as structured port metadata.
   - The imported TF1 patch assigns USB audio to CH 1/2 and Dante to CH 3–21 and CH 23–24, marks legacy analog inputs CH 22 and CH 25–32 as deprecated, and includes stereo AUX buses and Matrix 1/2 Dante outputs. Treat imported labels as draft patch data until verified directly on the console.
5. **Audio Outputs from Yamaha TF1:**
   - **Master** → Main Amplifier → Main Speakers.
   - **AUX 1** (draft) → Monitor Amplifier → Stage / Foyer Speakers (pending confirmation against **AUX 7 (Floor)**).
   - **Matrix 1/2** → Dante over sanctuary network → OBS Studio.

---

## 3. Provisional Sanctuary Floor-Plan Model

All dimensions and placements in [physical-layout.json](physical-layout.json) are provisional planning estimates (not an as-built survey or code-compliance drawing):

| Measurement | Planning range | Nominal starter value |
| --- | ---: | ---: |
| Sanctuary wall-to-wall width | 42–50 ft | 45 ft |
| Back wall to rear chancel wall total length | 75–90 ft | 82 ft |
| Stage-front edge to rear AV booth / seating depth | 55–65 ft | 60 ft |

- **Length split (82 ft):** ~18 ft stage/chancel (top), ~55 ft seating, ~9 ft rear foyer/AV area (bottom).
- **Seating visual context:** ~14–16 rows (starter: 16 rows at 3.25 ft pitch), two ~14–16 ft seating banks, ~5–6 ft center aisle (starter: 5.5 ft), and side egress aisles (starter: 3 ft).
- **AV bench placement:** Provisionally placed in the last seating row on the audience-left side of the center aisle, housing the **ProPresenter PC**, **Live Streaming Windows PC**, and **Yamaha TF1**. Front-rack, rear-foyer, and all other device placements remain provisional until surveyed.

---

## 4. Pending On-Site Confirmations

Tracked in `ingestionMetadata.pendingConfirmations` inside [ccic-sv-setup.json](ccic-sv-setup.json); do not convert into verified facts until checked on site:

- [ ] Verify exact channel patch list for the Yamaha Tio1608-D stage box (`stage_box`).
- [ ] Verify whether `monitor_amp` is fed by Yamaha TF1 `AUX 7 (Floor)` or `AUX 1`.
- [ ] Verify Blackmagic Smart Videohub 12×12 SDI output assignments and fan-out to the six sanctuary TVs.
- [ ] Survey exact sanctuary dimensions, rack positions, and AV bench coordinates to replace provisional values.

---

## 5. Baseline Verification Checklist

When updating the starter CCIC-SV configuration, confirm:
- TV distribution routes from Blackmagic SDI output → grouped SDI-to-HDMI adapters → grouped sanctuary TVs (no NDI-to-HDMI decoders or invented SDI fan-out links).
- Stage video bypasses the back-rack SDI-to-HDMI decoder; Streaming PC feeds USB audio to TF1 CH 1/2; TF1 Matrix 1/2 feeds OBS over Dante; OBS feeds YouTube Studio over RTMP.
- Provisional 45 ft × 82 ft room dimensions (18 / 55 / 9 ft split) and AV bench occupants (ProPresenter PC, Streaming PC, TF1) remain labeled provisional until surveyed.
- `ingestionMetadata` provenance and unresolved `pendingConfirmations` are preserved across edits.

---

## 6. Starter Operational Scenarios & SOP Baseline *(Phase 2 Draft / Provisional)*

Baseline operational scope aligned with [Operations Specification](../specs/operations-spec.md) for seeding `operations.json` (verify exact TF1 scene names, OBS scene names, and mic channel numbers on site):

### Default AV Booth Roles
- **Sound (`sound`):** Yamaha TF1 Digital Mixing Console, Dante StageBox, stage mics/instruments, amplifiers, and speakers.
- **Video / Slides (`slides`):** ProPresenter PC & ProPresenter app, Blackmagic Switcher, Stage Laptop, and Sanctuary TVs.
- **Livestream (`stream`):** Live Streaming PC, OBS Studio, and YouTube Studio.

### Starter Sunday Service Scenes (Key Settings Only)
1. **Pre-Service / Countdown (`pre_service`):** Countdown/welcome slides on ProPresenter → Blackmagic → Sanctuary TVs (video only) and NDI → OBS Pre-Service scene; stage mics muted on TF1; house/welcome audio as needed.
2. **Worship / Praise (`worship`):** Praise vocal and instrument Dante channels active on TF1 (`stage_box` → `yamaha_tf1`), stage monitors active, TF1 Matrix 1/2 feeding OBS; Stage Laptop muted; ProPresenter lyrics on TVs and OBS Worship overlay.
3. **Welcome & Announcements (`announcements`):** Worship band mics muted; host/MC mic active on TF1; ProPresenter announcement slides on TVs and OBS.
4. **Sermon — ProPresenter Slides (`sermon_slides`):** Worship mics muted; speaker/pulpit mic active on TF1; ProPresenter sermon slides routed to Sanctuary TVs (video only) and OBS Sermon scene.
5. **Sermon / Special Video — Stage Laptop A/V (`sermon_laptop_av`):** Stage Laptop HDMI A/V active (`c1 → c2 → c6` NDI A/V to OBS, plus Streaming PC USB audio `c10/c10b` → TF1 CH 1/2 for room PA); Sanctuary TVs receive video only (`c4 → c7 → c8`). **Critical Guardrail:** Verify TF1 CH 1/2 is excluded from Matrix 1/2 (mix-minus) before playback to prevent livestream echo.
6. **Closing / Post-Service (`closing`):** Benediction/closing slides; transition out of YouTube stream cleanly before muting PA and running shutdown.

### Starter Standalone SOPs & Service Runbook
- **Pre-Service Setup & Soundcheck SOP (`setup`):** Power-on order, Dante/network link verification (`sanctuary_lan`, `stage_box`, `yamaha_tf1`), Stage Laptop → ProPresenter SDI signal check, Blackmagic → Sanctuary TVs check, OBS NDI/Dante level check, YouTube private/preview check.
- **Post-Service Shutdown SOP (`shutdown`):** Stop OBS stream & confirm YouTube end, mute amplifiers/console before power-off, shut down PCs cleanly.
- **Troubleshooting: Livestream Echo / Feedback (`troubleshooting`):** Inspect the bidirectional Streaming PC USB (`CH 1/2`) ↔ TF1 Matrix 1/2 Dante (`obs_studio.dante_rx`) loop, confirm mix-minus and OBS audio monitoring settings.
- **Troubleshooting: No Stage Laptop Video on TVs or Stream (`troubleshooting`):** Trace `stage_laptop.hdmi_out` → `sdi_conv_front` → `propresenter_app.sdi_in` → `propresenter_app.sdi_out` / `ndi_out` → `blackmagic_switcher` → `sdi_hdmi_adapters_6tv` → `sanctuary_tvs` (and `obs_studio.ndi_in`).
- **Standard Sunday Service Runbook (`runbook`):** Ordered flow chaining Pre-Service Setup SOP → `pre_service` → `worship` → `announcements` → `sermon_slides` (with optional `sermon_laptop_av` branch) → `closing` → Post-Service Shutdown SOP.
