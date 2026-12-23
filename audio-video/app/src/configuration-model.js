export const DEVICE_CATEGORIES = [
  "computer",
  "microphone",
  "camera",
  "stage_box",
  "mixer",
  "amplifier",
  "speaker",
  "video_switcher",
  "display",
  "converter",
  "network"
];

export const DEVICE_CATEGORY_LABELS = {
  computer: "Computer / PC",
  microphone: "Mic / Audio Input",
  camera: "Camera",
  stage_box: "Stage Box (I/O)",
  mixer: "Audio Mixer",
  amplifier: "Amplifier",
  speaker: "Speaker",
  video_switcher: "Video Switcher",
  display: "Display / TV",
  converter: "Signal Converter",
  network: "Network Switch"
};

const CATEGORY_ACRONYMS = {
  av: "A/V",
  di: "DI",
  hdmi: "HDMI",
  iem: "IEM",
  io: "I/O",
  ip: "IP",
  lan: "LAN",
  ndi: "NDI",
  pa: "PA",
  pc: "PC",
  poe: "PoE",
  ptz: "PTZ",
  rf: "RF",
  sdi: "SDI",
  tv: "TV",
  usb: "USB"
};

export function getDeviceCategoryLabel(category) {
  const key = String(category ?? "").trim();
  if (!key) return "";
  if (Object.hasOwn(DEVICE_CATEGORY_LABELS, key)) {
    return DEVICE_CATEGORY_LABELS[key];
  }
  return key
    .split(/[_-]+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (Object.hasOwn(CATEGORY_ACRONYMS, lower)) return CATEGORY_ACRONYMS[lower];
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

export const DEVICE_CATEGORY_SHORT_LABELS = {
  computer: "Computer",
  microphone: "Mic / Input",
  camera: "Camera",
  stage_box: "Stage Box",
  mixer: "Mixer",
  amplifier: "Amplifier",
  speaker: "Speaker",
  video_switcher: "Switcher",
  display: "Display",
  converter: "Converter",
  network: "Network"
};

export function getDeviceCategoryShortLabel(category) {
  const key = String(category ?? "").trim();
  if (!key) return "";
  if (Object.hasOwn(DEVICE_CATEGORY_SHORT_LABELS, key)) {
    return DEVICE_CATEGORY_SHORT_LABELS[key];
  }
  return getDeviceCategoryLabel(key);
}

export const DEVICE_STARTER_TEMPLATES = [
  {
    id: "microphone",
    label: "Microphone",
    category: "microphone",
    zone: "Stage",
    ports: [
      { id: "xlr_out", label: "XLR Out", direction: "output", medium: "analog", protocol: "Analog Audio" }
    ]
  },
  {
    id: "camera",
    label: "Camera",
    category: "camera",
    zone: "Sanctuary",
    ports: [
      { id: "sdi_out", label: "SDI Out", direction: "output", medium: "digital", protocol: "SDI" },
      { id: "ethernet", label: "Control / PoE", direction: "bidirectional", medium: "ip", protocol: "Ethernet" }
    ]
  },
  {
    id: "speaker",
    label: "Speaker",
    category: "speaker",
    zone: "Sanctuary",
    ports: [
      { id: "in", label: "Speaker In", direction: "input", medium: "analog", protocol: "Speaker/Amp" }
    ]
  },
  {
    id: "computer",
    label: "Computer / PC",
    category: "computer",
    zone: "Control Booth",
    ports: [
      { id: "hdmi_out", label: "HDMI Out", direction: "output", medium: "digital", protocol: "HDMI" },
      { id: "ethernet", label: "Ethernet", direction: "bidirectional", medium: "ip", protocol: "Ethernet" }
    ]
  },
  {
    id: "converter",
    label: "Signal Converter",
    category: "converter",
    zone: "Inline",
    ports: [
      { id: "hdmi_in", label: "HDMI In", direction: "input", medium: "digital", protocol: "HDMI" },
      { id: "sdi_out", label: "SDI Out", direction: "output", medium: "digital", protocol: "SDI" }
    ]
  },
  {
    id: "display",
    label: "Display / TV",
    category: "display",
    zone: "Sanctuary",
    ports: [
      { id: "hdmi_in", label: "HDMI In", direction: "input", medium: "digital", protocol: "HDMI" }
    ]
  }
];

const DEVICE_CATEGORY_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export function normalizeDeviceCategory(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "");
}

export function isValidDeviceCategory(value) {
  return typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 64 &&
    DEVICE_CATEGORY_PATTERN.test(value);
}

export function getDeviceCategories(setup) {
  const configured = Array.isArray(setup?.site?.deviceTypes) && setup.site.deviceTypes.length
    ? setup.site.deviceTypes
    : DEVICE_CATEGORIES;
  const result = [];
  const seen = new Set();
  for (const item of [...configured, ...(setup?.devices ?? []).map((device) => device.category)]) {
    if (typeof item !== "string" || !item || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

export function isPhysicalFloorPlanDevice(device) {
  if (!device || typeof device !== "object") return false;
  if (device.entityType && device.entityType !== "device") return false;
  if (device.logicalOnly === true) return false;
  const zone = String(device.zone ?? "").trim().toLowerCase();
  if (zone === "inline" || zone === "cloud") return false;
  return true;
}

export function getPhysicalFloorPlanDevices(setup) {
  return (setup?.devices ?? []).filter((device) => isPhysicalFloorPlanDevice(device));
}

export function getPhysicalMarkerKind(device) {
  const category = String(device?.category ?? "").trim().toLowerCase();
  const idAndName = `${device?.id ?? ""} ${device?.name ?? ""}`.toLowerCase();
  if (category === "display") return "display";
  if (category === "speaker") {
    return /switch/.test(idAndName) ? "gear" : "speaker";
  }
  if (category === "microphone") {
    return /receiver/.test(idAndName) ? "gear" : "microphone";
  }
  return "gear";
}

export function getLogicalEntities(setup) {
  const devicesById = new Map(setup.devices.map((device) => [device.id, device]));
  const devices = setup.devices.map((device) => ({
    ...device,
    entityType: "device",
    logicalLocation: device.zone
  }));
  const softwareEndpoints = (setup.softwareEndpoints ?? []).map((endpoint) => {
    const host = endpoint.hostDeviceId ? devicesById.get(endpoint.hostDeviceId) : null;
    return {
      ...endpoint,
      category: endpoint.kind,
      entityType: endpoint.kind,
      zone: endpoint.zone ?? host?.zone ?? "Cloud",
      logicalLocation: endpoint.zone ?? host?.zone ?? "Cloud",
      hostName: host?.name
    };
  });
  return [...devices, ...softwareEndpoints];
}

export function formatShortProtocol(protocol) {
  const raw = String(protocol ?? "").trim();
  if (!raw) return "";
  const lower = raw.toLowerCase();
  if (lower.includes("dante")) return "Dante";
  if (lower.includes("ndi")) return "NDI";
  if (lower.includes("rtmp")) return "RTMP";
  if (lower.includes("usb")) return "USB";
  if (lower.includes("rf")) return "RF";
  if (lower.includes("speaker")) return "Speaker";
  if (lower.includes("analog")) return "Analog";
  if (lower.includes("ethernet")) return "Ethernet";
  if (raw.includes("→")) return raw.replace(/\s*→\s*/g, "→");
  return raw;
}

function summarizeProtocolList(entries, { showCount = true } = {}) {
  const counts = new Map();
  for (const proto of entries) {
    if (!proto) continue;
    counts.set(proto, (counts.get(proto) ?? 0) + 1);
  }
  if (!counts.size) return "";
  const items = [...counts.entries()];
  return items
    .map(([proto, count]) => (showCount && count > 1 && items.length <= 2 ? `${proto} ×${count}` : proto))
    .join(", ");
}

function endpointParts(endpoint) {
  const value = String(endpoint ?? "");
  const dot = value.lastIndexOf(".");
  return dot < 0 ? { entityId: value, portId: "" } : { entityId: value.slice(0, dot), portId: value.slice(dot + 1) };
}

function shortModelName(model) {
  const trimmed = String(model ?? "").trim();
  if (!trimmed) return "";
  const words = trimmed.split(/\s+/);
  return words.length > 1 ? words.slice(1).join(" ") : trimmed;
}

export function getLogicalCardSummary(entity, connections = []) {
  if (!entity || typeof entity !== "object") return "";
  if (typeof entity.summary === "string" && entity.summary.trim()) {
    return entity.summary.trim();
  }

  const portById = new Map((entity.ports ?? []).map((port) => [port.id, port]));
  const incoming = [];
  const outgoing = [];
  const activePorts = [];
  const seenPortIds = new Set();

  for (const conn of Array.isArray(connections) ? connections : []) {
    if (!conn || typeof conn.from !== "string" || typeof conn.to !== "string") continue;
    const from = endpointParts(conn.from);
    const to = endpointParts(conn.to);
    if (to.entityId === entity.id) {
      const port = portById.get(to.portId);
      incoming.push({ conn, port, proto: formatShortProtocol(port?.protocol || conn.protocol) });
      if (port && !seenPortIds.has(port.id)) {
        seenPortIds.add(port.id);
        activePorts.push(port);
      }
    }
    if (from.entityId === entity.id) {
      const port = portById.get(from.portId);
      outgoing.push({ conn, port, proto: formatShortProtocol(port?.protocol || conn.protocol) });
      if (port && !seenPortIds.has(port.id)) {
        seenPortIds.add(port.id);
        activePorts.push(port);
      }
    }
  }

  const distinctModel = entity.model &&
    !String(entity.name ?? "").toLowerCase().includes(String(entity.model).trim().toLowerCase())
    ? String(entity.model).trim()
    : "";
  const channels = [...new Set(activePorts.map((port) => String(port.channel ?? "").trim()).filter(Boolean))];
  const requiresPhantom = activePorts.some((port) => /\+48v\b/i.test(String(port.label ?? "")));

  // Source-only endpoint (e.g. stage laptop, cameras, mic/instrument groups)
  if (outgoing.length > 0 && incoming.length === 0) {
    if (channels.length === 1) {
      const channel = channels[0];
      const outProto = summarizeProtocolList(outgoing.map((item) => item.proto), { showCount: false });
      if (requiresPhantom) return `${channel} · +48V`;
      if (channel.length <= 12 && outProto) return `${channel} · ${outProto}`;
      return channel;
    }
    const outProto = summarizeProtocolList(outgoing.map((item) => item.proto));
    const carriesAv = outgoing.some(({ conn }) =>
      Array.isArray(conn.domains) && conn.domains.includes("audio") && conn.domains.includes("video")
    );
    if (distinctModel && `${distinctModel} · ${outProto}`.length <= 28) {
      return `${distinctModel} · ${outProto}`;
    }
    if (carriesAv && outProto) return `${outProto} (A/V)`;
    return outProto ? `${outProto} out` : distinctModel;
  }

  // Sink-only endpoint (e.g. TVs, speakers, cloud ingest service)
  if (incoming.length > 0 && outgoing.length === 0) {
    if (distinctModel) return distinctModel;
    if (channels.length === 1) return channels[0];
    if (entity.entityType === "service" || entity.kind === "service") {
      const inProto = summarizeProtocolList(incoming.map((item) => item.proto), { showCount: false });
      return inProto ? `${inProto} ingest` : "";
    }
    return "";
  }

  // Processing / switching / pass-through hub (both incoming and outgoing connections)
  if (incoming.length > 0 && outgoing.length > 0) {
    const inProtos = incoming.map((item) => item.proto);
    const outProtos = outgoing.map((item) => item.proto);
    const inUnique = [...new Set(inProtos.filter(Boolean))];
    const outUnique = [...new Set(outProtos.filter(Boolean))];

    // Single-protocol splitter / selector (e.g. Speakers Switch 1 -> 3)
    if (
      inUnique.length === 1 &&
      outUnique.length === 1 &&
      inUnique[0] === outUnique[0] &&
      incoming.length === 1 &&
      outgoing.length > 1
    ) {
      return `${inUnique[0]} · 1 → ${outgoing.length} out`;
    }

    const showInCount = inUnique.length === 1 && outUnique.length === 1 && inUnique[0] === outUnique[0];
    const showOutCount = outUnique.length <= 2 && outProtos.length > outUnique.length &&
      !(outUnique.length === 1 && outUnique[0] === "Dante" && outgoing.length > 2);
    const inStr = summarizeProtocolList(inProtos, { showCount: showInCount });
    const outStr = summarizeProtocolList(outProtos, { showCount: showOutCount });
    const flowStr = inStr && outStr ? `${inStr} → ${outStr}` : (inStr || outStr);

    if (distinctModel) {
      if (`${distinctModel} · ${flowStr}`.length <= 28) return `${distinctModel} · ${flowStr}`;
      const shortModel = shortModelName(distinctModel);
      if (shortModel && `${shortModel} · ${flowStr}`.length <= 28) return `${shortModel} · ${flowStr}`;
      return distinctModel;
    }
    return flowStr;
  }

  return distinctModel;
}

export function wrapLogicalCardTitle(title, maxCharsPerLine = 22, maxLines = 2) {
  const text = String(title ?? "").trim();
  if (!text) return [""];
  if (text.length <= maxCharsPerLine || maxLines <= 1) return [text];

  const words = text.split(/\s+/);
  if (words.length === 1) {
    return [text.slice(0, maxCharsPerLine - 1) + "…"];
  }

  const lines = [];
  let current = "";
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) {
        const rest = words.slice(i).join(" ");
        lines.push(rest.length <= maxCharsPerLine ? rest : `${rest.slice(0, maxCharsPerLine - 1).trimEnd()}…`);
        return lines;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}
