# CCIC-SV Site Baseline & Provisional Assumptions

**Status:** Provisional site reference (verify on site)  
**Authoritative configuration files:** [ccic-sv-setup.json](ccic-sv-setup.json), [logical-layout.json](logical-layout.json), [physical-layout.json](physical-layout.json)

> [!NOTE]
> The JSON files above are the authoritative source of truth for installed equipment, ports, channels, connections, and layouts. This document records the initial CCIC-SV venue assumptions, starter routing baseline, data provenance, and open on-site confirmations so they remain decoupled from the generic [product and UI specifications](../specs/README.md).

---

## 1. Starter Equipment Baseline

### Physical Device Groups
The initial CCIC-SV sanctuary inventory covers these physical groups (grouped quantities represent interchangeable units, not individually tracked IDs):

- **Computers:** Stage Laptop, ProPresenter PC, Live Streaming Windows PC
- **Mic / Audio Inputs:** Dynamic Mics (StageBox `IN 01–04`), Condenser Mics — Key L/R (StageBox `IN 07–08`, `+48V`), Acoustic Guitars — Acc 1 & 2 (StageBox `IN 05–06`), Direct Mics (TF1 local `INPUT 11–12, 15–16`), Wireless Mics (`WL 1`, `RX 1`, `Rx 2`, `Rx 3`) → Wireless Mic Receivers (AV bench → TF1 local `INPUT 9–10, 13–14`)
- **Converters:** HDMI-to-SDI Converter (`hdmi_to_sdi_converter`, inline), SDI-to-HDMI Converters (`sdi_to_hdmi_converters`, inline, `quantity: 6` — 5 for main Sanctuary TVs + 1 for Stage Display / Confidence TV)
- **Switching & Network:** Blackmagic Smart Videohub 12×12 Switcher, Camera Switcher (4-Input, AV bench, provisional model), Sanctuary Network Switch
- **Cameras:** Sanctuary Cameras (`quantity: 2`, IP-based PTZ cameras feeding the 4-input Camera Switcher for OBS livestreaming; provisional models/positions)
- **Audio Processing & Amplification:** Yamaha Tio1608-D Stage Box (`Y002-aStageBox1`, Dante 16-in / 8-out), Yamaha TF1 Digital Mixing Console (`Y000-aTF1`), Main Amplifier, Monitor Amp (AUX 1), Speakers Switch, Main Speakers (L/R, `quantity: 2`), Backhall Speakers, Entrance Hall Speakers, Stage Floor Monitors (`quantity: 2`)
- **Displays:** Sanctuary TVs (`quantity: 5`, placed individually as Front Left, Front Right, Center Top, Rear Left, Rear Right), Stage Display / Confidence TV (`stage_display_tv`, Center Front / TV3 facing stage on an independent ProPresenter channel)

### Software & Service Endpoints
Modeled in `softwareEndpoints` rather than physical inventory:
- **ProPresenter** (`application`, hosted on `propresenter_pc`)
- **OBS Studio** (`application`, hosted on `obs_pc`, receiving NDI A/V over the sanctuary network, switched camera video via Magewell capture, and Dante audio from TF1)
- **YouTube Studio** (`service`, external `Cloud` ingest endpoint)

---

## 2. Starter Signal-Path Baseline

### High-Level Signal Overview

> [!TIP]
> For interactive port-level tracing, active domain filtering, and physical placement, use the live viewer or [ccic-sv-setup.json](ccic-sv-setup.json). The two compact diagrams below summarize the video/stream and audio paths separately for readability.

#### Video & Livestream Path

```mermaid
flowchart TD
  laptop["Stage Laptop"] -- "HDMI → SDI (A/V)" --> propc["ProPresenter PC / App"]
  cams["Sanctuary Cameras (x2)"] -- "HDMI (prov.)" --> csw["4-Input Cam Switcher"]

  propc -- "SDI x2 (Video)" --> bm["Blackmagic Switcher"]
  bm -- "SDI → HDMI" --> tvs["Sanctuary TVs (x5)"]
  bm -- "SDI → HDMI" --> stagetv["Stage Display TV"]

  propc -- "NDI A/V" --> obs["Streaming PC / OBS"]
  csw -- "Magewell (prov.)" --> obs
  tf1in["Yamaha TF1"] -. "Dante Audio" .-> obs
  obs -- "RTMP (A/V)" --> yt["YouTube Studio"]
```

#### Sanctuary Audio Path

```mermaid
flowchart TD
  danteIn["Dante Mics & Guitars"] --> tio["Dante StageBox"]
  directIn["Direct Mics (x4)"] --> tf1["Yamaha TF1"]
  wlMics["Wireless Mics (x4)"] -- "RF" --> wlRx["Wireless Receivers"] --> tf1
  tio -- "Dante" --> tf1

  obsLoop["Streaming PC / OBS"] -. "USB CH 1/2 (Loop)" .-> tf1
  tf1 -- "Dante MTRX 1/2" --> obsLoop

  tf1 -- "MTRX 3 (via StageBox)" --> mainAmp["Main Amplifier"]
  tf1 -- "AUX 1 (via StageBox)" --> monAmp["Monitor Amp"]
  mainAmp --> spkSw["Speakers Switch"] --> spks["Main, Backhall & Entrance"]
  monAmp --> mons["Stage Monitors (x2)"]
```

1. **Stage & ProPresenter A/V and Video-Only Switcher Path:**
   - Stage Laptop outputs HDMI video + embedded audio (no separate analog audio or Dante link), passing through the front-rack HDMI-to-SDI converter and long-run SDI directly into the ProPresenter PC SDI card input (bypassing the back-rack SDI-to-HDMI decoder).
   - ProPresenter PC has an SDI input/output card (no HDMI output) and routes two independent **video-only** SDI outputs into the Blackmagic Switcher: SDI Out 1 (Main audience slides) for the 5 Sanctuary TVs, and SDI Out 2 (Stage Display) for the Center Front Stage Display / Confidence TV (audio excluded by design).
2. **ProPresenter & Sanctuary Cameras to Live Stream (NDI A/V + Magewell Camera → OBS → YouTube):**
   - ProPresenter outputs **NDI A/V** (video + embedded Stage Laptop/ProPresenter audio) directly over Ethernet (via `Sanctuary Network Switch`) to **OBS Studio** (`obs_studio.ndi_in`, no Blackmagic-to-NDI converter chain). Logical IP connections record `viaDeviceId: "sanctuary_lan"` as transport metadata so the L2 switch stays in the Physical and Device views without introducing an inline hub or artificial loop in the Logical signal flow.
   - Two IP-based **Sanctuary Cameras** (`Camera 1` & `Camera 2`) feed Inputs 1–2 of the 4-input **Camera Switcher** on the AV bench, whose switched program output enters **OBS Studio** via the **Magewell** capture input (`obs_pc.magewell_in` → `obs_studio.magewell_in`; verify internal PCIe capture card vs. external USB HDMI dongle and camera HDMI/SDI vs. IP/NDI transport on site).
   - OBS Studio streams combined audio/video to YouTube Studio over RTMP.
3. **Switcher to Sanctuary TVs & Stage Display TV (Video Only by Design):**
   - The Blackmagic Smart Videohub 12×12 is an SDI router with Ethernet control only (not an NDI encoder).
   - Main audience route: Blackmagic SDI output feeds the five grouped Sanctuary TVs via inline **SDI-to-HDMI Converters** (`sdi_to_hdmi_converters`, `viaDeviceId`, **video only**—sanctuary TVs do not carry audio).
   - Independent Stage Display route: Blackmagic routes ProPresenter's 2nd SDI output via an inline **SDI-to-HDMI Converter** (`sdi_to_hdmi_converters`, `viaDeviceId`) to the Center Front **Stage Display / Confidence TV** (`stage_display_tv`, TV3, **video only**) for independent worship/speaker cues.
   - NDI is **not** used for TV distribution; do not introduce NDI-to-HDMI TV decoders or invent unconfirmed SDI port numbers.
4. **Audio Inputs to Yamaha TF1 (Synced from TF1 & Dante Controller Screenshots):**
   - **Streaming PC USB (`CH 1/2` — `PC L` / `PC R`):** Streaming PC provides USB audio (`USB 1–2`, stereo-linked, DCA 1) to TF1 (carrying PC/monitored Stage Laptop audio to the sanctuary PA). Because TF1 simultaneously returns `Matrix 1/2` over Dante to OBS Studio on the same Streaming PC, this forms a **bidirectional Streaming PC ↔ TF1 audio loop** requiring mix-minus/monitoring discipline to avoid echo—and is a candidate for future refactoring so TF1 acts as the single audio master and TF1 → OBS becomes strictly one-way.
   - **StageBox via Dante (`Y002-aStageBox1` `IN 01–08` → TF1 `CH 17–24`):**
     - Dynamic vocal mics (`Vox 1–4`, `+48V` OFF) → `IN 01–04` → `CH 17–20` (`SLOT 17–20`, DCA 1).
     - Acoustic guitars (`Acc 1–2`, DCA 2) → `IN 05–06` → `CH 21–22` (`Acc 1` has `+48V` ON; note TF1 `CH 22` Input Select is currently switched to local `INPUT 6` while Dante also subscribes `IN 06` → `CH 22` — pending verification).
     - Grand Piano condenser mics (`Key L/R`, `+48V` ON required, stereo-linked, DCA 3) → `IN 07–08` → `CH 23–24` (`SLOT 23–24`).
   - **Direct Analog Inputs into TF1 Local Rear Jacks (bypassing Dante):**
     - Direct wired stage mics: `CH 27 Vox 1` (`INPUT 11`), `CH 28 Stg 1` (`INPUT 12`), `CH 31 Stg 4` (`INPUT 15`), `CH 32 Vox 2` (`INPUT 16`).
     - Analog Wireless Mics → AV bench **Wireless Mic Receivers** → TF1 local rear jacks: `CH 25 WL 1` (`INPUT 9`), `CH 26 RX 1` (`INPUT 10`), `CH 29 Rx 2` (`INPUT 13`), `CH 30 Rx 3` (`INPUT 14`).
     - Local stereo aux input `STIN1 L/R` (`AUX` · `STI1`).
   - **Dante `SLOT 3–16` (`CH 3–16`):** Configured on TF1 (`Vox 3/4`, `Acc 1/2`, `Keys L/R`, `MC 1`, `TLK BK`, `Violin`, `bass`, `ch13/str egtr`, `KICK in/out`); upstream Dante transmitter pending on-site verification.
5. **Audio Outputs from Yamaha TF1 (Synced from TF1 Screenshots & Audio-Eq-Layout):**
   - **`MTRX 3` (Mono)** → Dante to `Dante StageBox OUT 06–08` (and mirrored on TF1 `OMNI OUT 14–16`) → **Main Amplifier** → **Speakers Switch** (audience right) → independently switched speaker zones: **Main Speakers (L/R)** (`quantity: 2`), **Backhall Speakers**, and **Entrance Hall Speakers** (`ST L/R` and `SUB` are not currently patched to `OMNI OUT` or Dante Tx).
   - **`AUX 1`** → Dante to `Dante StageBox OUT 01` → **Monitor Amp** (`monitor_amp`, Front Rack, driven by AUX 1) → **Stage Floor Monitors** (`quantity: 2`). (`AUX 2–5` are also Dante-patched to `StageBox OUT 02–05`; `AUX 7 Floor` / `AUX 8` feed `OMNI OUT 7–8` and stereo `MTRX 1/2`.)
   - **`MTRX 1/2` (Stereo, fed by `AUX 7 Floor` & `AUX 8` at `0.00 dB`, Scene `A07 chinese s`)** → Dante over `Sanctuary Network Switch` → `OBS Studio:1–2` via `Dante Via (x64)` (`TF1 Mtrx1-2`; also on `OMNI OUT 5–6` with `0.3 m` delay).

---

## 3. Provisional Sanctuary Floor-Plan Model

All dimensions and placements in [physical-layout.json](physical-layout.json) are provisional planning estimates (not an as-built survey or code-compliance drawing):

| Measurement | Planning range | Nominal starter value |
| --- | ---: | ---: |
| Sanctuary wall-to-wall width | 42–50 ft | 45 ft |
| Back wall to rear chancel wall total length | 75–90 ft | 82 ft |
| Stage-front edge to rear AV booth / seating depth | 55–65 ft | 60 ft |

- **Length split (82 ft):** ~18 ft stage/chancel (top), ~55 ft seating, ~9 ft rear foyer/AV area (bottom), plus a compact exterior **Entrance Hall** zone (`6 × 12 ft`) attached outside the audience-right rear wall for `entrance_hall_speakers`.
- **Seating visual context:** ~14–16 rows (starter: 16 rows at 3.25 ft pitch), two ~14–16 ft seating banks, ~5–6 ft center aisle (starter: 5.5 ft), and side egress aisles (starter: 3 ft).
- **AV bench placement:** Provisionally placed in the last seating row on the audience-left side of the center aisle, housing the **ProPresenter PC**, **Blackmagic Switcher**, **Camera Switcher (4-Input)**, **Live Streaming PC**, **Wireless Mic Receivers**, and **Yamaha TF1**. Front-rack, rear-foyer, entrance-hall, and all other device placements remain provisional until surveyed.

---

## 4. Pending On-Site Confirmations

Tracked in `ingestionMetadata.pendingConfirmations` inside [ccic-sv-setup.json](ccic-sv-setup.json); do not convert into verified facts until checked on site:

- [ ] Verify TF1 `CH 22` (`Acc 2`) Input Select (`INPUT 6` vs. Dante `StageBox IN 06` / `SLOT 22`).
- [ ] Verify TF1 `CH 3–16` (`SLOT 3–16`) Dante transmitter source (`MC 1`, `TLK BK`, `Violin`, `bass`, `str egtr`, `KICK in/out`).
- [ ] Verify whether `StageBox OUT 02–05` (`AUX 2–5`) or TF1 local `OMNI OUT 7 (Floor)` have additional physical cables attached.
- [ ] Verify Blackmagic Smart Videohub 12×12 SDI output assignments and fan-out to the six sanctuary TVs.
- [ ] Verify the 2 IP Sanctuary Cameras (models, mounting locations, and HDMI/SDI vs. IP/NDI video transport), the 4-input Camera Switcher model, and whether Magewell capture on the Streaming PC is an internal PCIe card or external USB HDMI dongle.
- [ ] Survey exact sanctuary dimensions, rack positions, and AV bench coordinates to replace provisional values.

---

## 5. Baseline Verification Checklist

When updating the starter CCIC-SV configuration, confirm:
- TV distribution routes from Blackmagic SDI outputs → Sanctuary TVs & Stage Display TV via inline SDI-to-HDMI Converters (`viaDeviceId`, no NDI-to-HDMI decoders or invented SDI port numbers).
- Stage video bypasses the back-rack SDI-to-HDMI decoder; Streaming PC feeds USB audio to TF1 CH 1/2; TF1 Matrix 1/2 feeds OBS over Dante; OBS feeds YouTube Studio over RTMP.
- Provisional 45 ft × 82 ft room dimensions (18 / 55 / 9 ft split, plus compact exterior Entrance Hall) and AV bench occupants remain labeled provisional until surveyed.
- `ingestionMetadata` provenance and unresolved `pendingConfirmations` are preserved across edits.

---

## 6. Starter Operational Scenarios & SOP Baseline *(Phase 2 Draft / Provisional)*

Baseline operational scope aligned with [Operations Specification](../specs/operations-spec.md) for seeding `operations.json` (verify exact TF1 scene names, OBS scene names, and mic channel numbers on site):

### Default AV Booth Roles
- **Sound (`sound`):** Yamaha TF1 Digital Mixing Console, Dante StageBox, stage mics/instruments, amplifiers, and speakers.
- **Video / Slides (`slides`):** ProPresenter PC & ProPresenter app, Blackmagic Switcher, Stage Laptop, Sanctuary TVs, and Stage Display / Confidence TV.
- **Livestream (`stream`):** Sanctuary Cameras, Camera Switcher (4-Input), Live Streaming PC, OBS Studio, and YouTube Studio.

### Starter Sunday Service Scenes (Key Settings Only)
1. **Pre-Service / Countdown (`pre_service`):** Countdown/welcome slides on ProPresenter → Blackmagic → Sanctuary TVs (video only) and NDI → OBS Pre-Service scene; stage mics muted on TF1; house/welcome audio as needed.
2. **Worship / Praise (`worship`):** Praise vocal and instrument Dante channels active on TF1 (`yamaha_tio` → `yamaha_tf1`), stage monitors active, TF1 Matrix 1/2 feeding OBS; Stage Laptop muted; ProPresenter lyrics on TVs (with independent cues on Stage Display / Confidence TV) and OBS Worship overlay + Sanctuary Cameras via Camera Switcher / Magewell.
3. **Welcome & Announcements (`announcements`):** Worship band mics muted; host/MC mic active on TF1; ProPresenter announcement slides on TVs and OBS.
4. **Sermon — ProPresenter Slides (`sermon_slides`):** Worship mics muted; speaker/pulpit mic active on TF1; ProPresenter sermon slides routed to Sanctuary TVs (video only) and OBS Sermon scene alongside Sanctuary Cameras.
5. **Sermon / Special Video — Stage Laptop A/V (`sermon_laptop_av`):** Stage Laptop HDMI A/V active (`c1` via `hdmi_to_sdi_converter` → `c6` NDI A/V to OBS, plus Streaming PC USB audio `c10`/`c10b` → TF1 CH 1/2 for room PA); Sanctuary TVs and Stage Display TV receive video only (`c4`/`c4b` → `c7`/`c7b` via `sdi_to_hdmi_converters`). **Critical Guardrail:** Verify TF1 CH 1/2 is excluded from Matrix 1/2 (mix-minus) before playback to prevent livestream echo.
6. **Closing / Post-Service (`closing`):** Benediction/closing slides; transition out of YouTube stream cleanly before muting PA and running shutdown.

### Starter Standalone SOPs & Service Runbook
- **Pre-Service Setup & Soundcheck SOP (`setup`):** Power-on order, Dante/network link verification (`sanctuary_lan`, `yamaha_tio`, `yamaha_tf1`), Stage Laptop → ProPresenter SDI signal check, Blackmagic → Sanctuary TVs & Stage Display TV check, Sanctuary Cameras → Camera Switcher → OBS Magewell feed check, OBS NDI/Dante level check, YouTube private/preview check.
- **Post-Service Shutdown SOP (`shutdown`):** Stop OBS stream & confirm YouTube end, mute amplifiers/console before power-off, shut down PCs cleanly.
- **Troubleshooting: Livestream Echo / Feedback (`troubleshooting`):** Inspect the bidirectional Streaming PC USB (`CH 1/2`) ↔ TF1 Matrix 1/2 Dante (`obs_studio.dante_rx`) loop, confirm mix-minus and OBS audio monitoring settings.
- **Troubleshooting: No Stage Laptop Video on TVs or Stream (`troubleshooting`):** Trace `stage_laptop.hdmi_out` (via `hdmi_to_sdi_converter`) → `propresenter_app.sdi_in` → `propresenter_app.sdi_out` / `sdi_out_stage` / `ndi_out` → `blackmagic_switcher` (via `sdi_to_hdmi_converters`) → `sanctuary_tvs` / `stage_display_tv` (and `obs_studio.ndi_in`).
- **Standard Sunday Service Runbook (`runbook`):** Ordered flow chaining Pre-Service Setup SOP → `pre_service` → `worship` → `announcements` → `sermon_slides` (with optional `sermon_laptop_av` branch) → `closing` → Post-Service Shutdown SOP.
