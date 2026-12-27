const HUB_BOX_SIZES = {
  propresenter_pc: { width: 280, height: 162 },
  obs_pc: { width: 280, height: 204 },
  yamaha_tf1: { width: 280, height: 204 }
};

export function getLogicalHubBox(entity, hostedCount = 0) {
  const id = entity?.id;
  if (!id || !Object.hasOwn(HUB_BOX_SIZES, id)) return null;
  if ((id === "propresenter_pc" || id === "obs_pc") && hostedCount === 0) return null;
  return { ...HUB_BOX_SIZES[id] };
}

export function getLogicalHubSpec(entity, hostedApps = []) {
  const id = entity?.id;
  const box = getLogicalHubBox(entity, hostedApps.length);
  if (!box) return null;

  if (id === "propresenter_pc") {
    const app = hostedApps.find((item) => item.id === "propresenter_app") ?? hostedApps[0];
    return {
      ...box,
      variant: "host-hub",
      header: {
        eyebrow: entity.logicalLocation ?? entity.zone,
        title: entity.name,
        accentY: -70,
        accentHeight: 34,
        eyebrowY: -58,
        titleY: -39
      },
      appBox: app
        ? {
            entity: app,
            x: -52,
            y: -23,
            width: 104,
            height: 88,
            tag: "APP",
            name: app.name,
            subtitle: "Slides · Cues"
          }
        : null,
      modules: [
        {
          id: "sdi_capture",
          label: "SDI Card",
          sublabel: "Capture In",
          tone: "sdi",
          x: -130,
          y: -6,
          width: 68,
          height: 54,
          anchorSide: "left",
          targetEntityId: "propresenter_pc",
          tooltip: "ProPresenter PC SDI Capture Card — receives Stage Laptop HDMI → SDI A/V input",
          matches: (endpoint) => endpoint === "propresenter_app.sdi_in" || endpoint === "propresenter_pc.sdi_in"
        },
        {
          id: "sdi_out",
          label: "SDI Out",
          sublabel: "×2 Video",
          tone: "sdi",
          x: 62,
          y: -23,
          width: 68,
          height: 42,
          anchorSide: "right",
          portOffsets: [-5.5, 5.5],
          targetEntityId: "propresenter_pc",
          tooltip: "SDI Output Card — Out 1 (Main TVs) & Out 2 (Stage Display), video only",
          matches: (endpoint) =>
            endpoint === "propresenter_app.sdi_out" ||
            endpoint === "propresenter_app.sdi_out_stage" ||
            endpoint === "propresenter_pc.sdi_out" ||
            endpoint === "propresenter_pc.sdi_out_stage"
        },
        {
          id: "ndi_out",
          label: "NDI Out",
          sublabel: "LAN A/V",
          tone: "ndi",
          x: 62,
          y: 23,
          width: 68,
          height: 42,
          anchorSide: "right",
          targetEntityId: app?.id ?? "propresenter_pc",
          tooltip: "NDI A/V stream over Sanctuary Network Switch to OBS Studio",
          matches: (endpoint) => endpoint === "propresenter_app.ndi_out" || endpoint === "propresenter_pc.ethernet"
        }
      ],
      internalLinks: [
        { x1: -62, y1: 21, x2: -54, y2: 21 },
        { x1: 52, y1: -2, x2: 60, y2: -2 },
        { x1: 52, y1: 44, x2: 60, y2: 44 }
      ]
    };
  }

  if (id === "obs_pc") {
    const app = hostedApps.find((item) => item.id === "obs_studio") ?? hostedApps[0];
    return {
      ...box,
      variant: "host-hub",
      header: {
        eyebrow: entity.logicalLocation ?? entity.zone,
        title: entity.name,
        accentY: -91,
        accentHeight: 34,
        eyebrowY: -79,
        titleY: -60
      },
      appBox: app
        ? {
            entity: app,
            x: -18,
            y: -48,
            width: 148,
            height: 78,
            tag: "APP",
            name: app.name,
            subtitle: "Scene Mix · RTMP ▸",
            matchesRightEdge: (endpoint) => endpoint === "obs_studio.stream_out"
          }
        : null,
      modules: [
        {
          id: "ndi_in",
          label: "NDI In",
          sublabel: "LAN A/V",
          tone: "ndi",
          x: -130,
          y: -48,
          width: 96,
          height: 36,
          anchorSide: "left",
          targetEntityId: app?.id ?? "obs_pc",
          tooltip: "NDI Receiver (Ethernet) — ProPresenter slides + embedded Stage Laptop audio",
          matches: (endpoint) => endpoint === "obs_studio.ndi_in"
        },
        {
          id: "magewell_in",
          label: "Magewell",
          sublabel: "HDMI Capture",
          tone: "hdmi",
          x: -130,
          y: -6,
          width: 96,
          height: 36,
          anchorSide: "left",
          targetEntityId: "obs_pc",
          tooltip: "Magewell HDMI Capture (PCIe / USB) — program feed from 4-Input Camera Switcher",
          matches: (endpoint) => endpoint === "obs_studio.magewell_in" || endpoint === "obs_pc.magewell_in"
        },
        {
          id: "usb_audio_out",
          label: "USB Audio Out",
          sublabel: "PC → TF1 CH 1/2",
          tone: "usb",
          x: -130,
          y: 44,
          width: 124,
          height: 48,
          anchorSide: "bottom",
          portOffsets: [-7, 7],
          targetEntityId: "obs_pc",
          tooltip: "Windows USB Audio Out (L/R) → Yamaha TF1 CH 1/2 (exclude from MTRX 1/2 to avoid echo)",
          matches: (endpoint) => endpoint === "obs_pc.usb_audio_out"
        },
        {
          id: "dante_via",
          label: "Dante Via",
          sublabel: "Rx ← TF1 MTRX 1/2",
          tone: "dante",
          x: 6,
          y: 44,
          width: 124,
          height: 48,
          anchorSide: "bottom",
          portOffsets: [-7, 7],
          targetEntityId: app?.id ?? "obs_pc",
          tooltip: "Dante Via (x64) virtual audio interface — receives TF1 Matrix 1/2 into OBS Studio:1–2",
          matches: (endpoint) => endpoint === "obs_studio.dante_rx"
        }
      ],
      internalLinks: [
        { d: "M-34 -30 L-20 -22" },
        { d: "M-34 12 L-20 6" },
        { d: "M68 44 L68 32" },
        { d: "M-6 30 V37 H-68 V42", dashed: true }
      ]
    };
  }

  if (id === "yamaha_tf1") {
    return {
      ...box,
      variant: "device-hub",
      header: {
        eyebrow: entity.logicalLocation ?? entity.zone,
        title: "Yamaha TF1",
        rightMeta: "Digital Mixer",
        accentY: -37,
        accentHeight: 30,
        eyebrowY: -27,
        titleY: -8
      },
      appBox: null,
      modules: [
        {
          id: "tf1_usb_in",
          label: "USB In (CH 1/2)",
          sublabel: "← Streaming PC",
          tone: "usb",
          x: -130,
          y: -92,
          width: 124,
          height: 44,
          anchorSide: "top",
          portOffsets: [-7, 7],
          targetEntityId: "yamaha_tf1",
          tooltip: "USB Audio Input CH 1/2 (PC L/R) — mix-minus excluded from MTRX 1/2",
          matches: (endpoint) => endpoint === "yamaha_tf1.ch_1" || endpoint === "yamaha_tf1.ch_2"
        },
        {
          id: "tf1_mtrx12_out",
          label: "MTRX 1/2 Out",
          sublabel: "Dante → OBS",
          tone: "dante",
          x: 6,
          y: -92,
          width: 124,
          height: 44,
          anchorSide: "top",
          portOffsets: [-7, 7],
          targetEntityId: "yamaha_tf1",
          tooltip: "Stereo livestream mix (AUX 7/8 → MTRX 1/2) → Dante Tx to OBS Studio via Dante Via",
          matches: (endpoint) => endpoint === "yamaha_tf1.matrix_1" || endpoint === "yamaha_tf1.matrix_2"
        },
        {
          id: "tf1_dante_in",
          label: "NY64-D Dante",
          sublabel: "SLOT 17–24 In",
          tone: "dante",
          x: -130,
          y: 4,
          width: 118,
          height: 40,
          anchorSide: "left",
          targetEntityId: "yamaha_tf1",
          tooltip: "NY64-D Dante expansion card — receives StageBox IN 01–08 (Vox, Guitars, Piano)",
          matches: (endpoint) => endpoint === "yamaha_tf1.dante_in"
        },
        {
          id: "tf1_xlr_in",
          label: "Local XLR In",
          sublabel: "INPUT 9–16",
          tone: "analog",
          x: -130,
          y: 50,
          width: 118,
          height: 40,
          anchorSide: "left",
          portOffsets: [-7, 7],
          targetEntityId: "yamaha_tf1",
          tooltip: "TF1 rear analog XLR jacks — Direct Mics (INPUT 11–12, 15–16) & Wireless Rx (INPUT 9–10, 13–14)",
          matches: (endpoint) => endpoint === "yamaha_tf1.direct_analog_in" || endpoint === "yamaha_tf1.wireless_analog_in",
          anchorOffsetY: (endpoint) => (endpoint === "yamaha_tf1.direct_analog_in" ? -7 : endpoint === "yamaha_tf1.wireless_analog_in" ? 7 : 0)
        },
        {
          id: "tf1_mtrx3_out",
          label: "MTRX 3 (PA)",
          sublabel: "Dante → Main",
          tone: "dante",
          x: 12,
          y: 4,
          width: 118,
          height: 40,
          anchorSide: "right",
          targetEntityId: "yamaha_tf1",
          tooltip: "Mono House PA bus (MTRX 3) → Dante Tx to StageBox OUT 06–08 → Main Amplifier",
          matches: (endpoint) => endpoint === "yamaha_tf1.matrix_3"
        },
        {
          id: "tf1_aux1_out",
          label: "AUX 1 (Mon)",
          sublabel: "Dante → Stage",
          tone: "dante",
          x: 12,
          y: 50,
          width: 118,
          height: 40,
          anchorSide: "right",
          targetEntityId: "yamaha_tf1",
          tooltip: "Stage Monitor bus (AUX 1) → Dante Tx to StageBox OUT 01 → Monitor Amp",
          matches: (endpoint) => endpoint === "yamaha_tf1.aux_1"
        }
      ],
      internalLinks: [
        { x1: -10, y1: 47, x2: 10, y2: 47 }
      ]
    };
  }

  return null;
}

export function resolveHubEndpointAnchor(entity, hostedApps, unitPos, endpoint, flowDirection = "left-to-right") {
  if (flowDirection !== "left-to-right" || !unitPos || !endpoint) return null;
  const spec = getLogicalHubSpec(entity, hostedApps);
  if (!spec) return null;

  const halfW = spec.width / 2;
  const halfH = spec.height / 2;

  for (const mod of spec.modules) {
    if (!mod.matches(endpoint)) continue;
    const offsetY = typeof mod.anchorOffsetY === "function" ? mod.anchorOffsetY(endpoint) : 0;
    const centerX = unitPos.x + mod.x + mod.width / 2;
    const centerY = unitPos.y + mod.y + mod.height / 2 + offsetY;
    if (mod.anchorSide === "left") return { x: unitPos.x - halfW, y: centerY, side: "left", moduleId: mod.id };
    if (mod.anchorSide === "right") return { x: unitPos.x + halfW, y: centerY, side: "right", moduleId: mod.id };
    if (mod.anchorSide === "top") return { x: centerX, y: unitPos.y - halfH, side: "top", moduleId: mod.id };
    if (mod.anchorSide === "bottom") return { x: centerX, y: unitPos.y + halfH, side: "bottom", moduleId: mod.id };
  }

  if (spec.appBox?.matchesRightEdge?.(endpoint)) {
    return {
      x: unitPos.x + halfW,
      y: unitPos.y + spec.appBox.y + spec.appBox.height / 2,
      side: "right",
      moduleId: spec.appBox.entity?.id ?? "app"
    };
  }

  return null;
}
