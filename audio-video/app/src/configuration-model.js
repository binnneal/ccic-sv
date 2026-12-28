export const DEVICE_CATEGORIES = [
  "computer",
  "audio_input",
  "camera",
  "stage_box",
  "audio_mixer",
  "amplifier",
  "speaker",
  "video_switcher",
  "display",
  "converter",
  "network_switch",
  "power"
];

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

export const DEVICE_STARTER_TEMPLATES = [
  {
    id: "audio_input",
    label: "Audio Input",
    category: "audio_input",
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
    label: "Computer",
    category: "computer",
    zone: "Control Booth",
    ports: [
      { id: "hdmi_out", label: "HDMI Out", direction: "output", medium: "digital", protocol: "HDMI" },
      { id: "ethernet", label: "Ethernet", direction: "bidirectional", medium: "ip", protocol: "Ethernet" }
    ]
  },
  {
    id: "converter",
    label: "Converter",
    category: "converter",
    zone: "Inline",
    ports: [
      { id: "hdmi_in", label: "HDMI In", direction: "input", medium: "digital", protocol: "HDMI" },
      { id: "sdi_out", label: "SDI Out", direction: "output", medium: "digital", protocol: "SDI" }
    ]
  },
  {
    id: "display",
    label: "Display",
    category: "display",
    zone: "Sanctuary",
    ports: [
      { id: "hdmi_in", label: "HDMI In", direction: "input", medium: "digital", protocol: "HDMI" }
    ]
  }
];

const DEVICE_CATEGORY_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
export const DEVICE_IMAGE_PATTERN = /^[a-z0-9][a-z0-9._-]*\.(webp|png|jpe?g)$/;

export function isValidDeviceImageName(value) {
  return typeof value === "string" &&
    value.length >= 5 &&
    value.length <= 120 &&
    DEVICE_IMAGE_PATTERN.test(value);
}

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

export const DEVICE_AMPLIFICATION_VALUES = ["active", "passive"];

export function isValidAmplification(value) {
  return value === "active" || value === "passive";
}

export function getAmplificationLabel(value) {
  if (value === "active") return "Active (Powered)";
  if (value === "passive") return "Passive";
  return "";
}

export function isValidExternalHttpsUrl(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 512 || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && Boolean(parsed.hostname) && parsed.hostname.includes(".");
  } catch {
    return false;
  }
}

export function getManualLinkLabel(url) {
  if (!isValidExternalHttpsUrl(url)) return "";
  try {
    const { pathname } = new URL(url);
    return /\.pdf$/i.test(pathname) ? "User Manual (PDF)" : "Product Specs & Guide";
  } catch {
    return "User Manual";
  }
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
  if (category === "audio_input") {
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
      return distinctModel.length > 28 && shortModel ? shortModel : distinctModel;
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

function normalizeTokenKey(value) {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function tokenizeWords(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function expandProtocolTokens(protocols) {
  const result = new Set();
  for (const proto of protocols) {
    if (!proto) continue;
    for (const piece of String(proto).split(/[→/(),]+/)) {
      const norm = normalizeTokenKey(piece);
      if (norm) result.add(norm);
    }
  }
  return result;
}

function stripRedundantParens(label, { stripTerms = [], stripProtocols = [] } = {}) {
  let text = String(label ?? "").trim();
  if (!text) return "";
  const protoSet = expandProtocolTokens(stripProtocols);
  const termNorms = stripTerms.map(normalizeTokenKey).filter((t) => t.length >= 3);
  const contextWords = new Set();
  for (const src of [...stripTerms, ...stripProtocols]) {
    for (const word of tokenizeWords(src)) {
      contextWords.add(word);
      if (word.endsWith("s") && word.length > 3) contextWords.add(word.slice(0, -1));
    }
  }
  for (const proto of protoSet) contextWords.add(proto);

  const isPieceRedundant = (piece) => {
    const trimmed = piece.trim();
    const norm = normalizeTokenKey(trimmed);
    if (!norm) return true;
    if (/^(to|from)\s+/i.test(trimmed)) return true;
    if (/^(card|tx\/rx|dante\s*tx|dante\s*rx|dynamic|direct|mono)$/i.test(trimmed)) return true;
    for (const pNorm of protoSet) {
      if (norm === pNorm || norm === `${pNorm}tx` || norm === `${pNorm}rx`) return true;
    }
    for (const tNorm of termNorms) {
      if (norm === tNorm) return true;
      if (tNorm.length >= 6 && !/\d$/.test(tNorm) && norm.includes(tNorm)) return true;
    }
    const words = tokenizeWords(trimmed);
    if (words.length > 0 && words.every((w) => contextWords.has(w) || (w.endsWith("s") && w.length > 3 && contextWords.has(w.slice(0, -1))))) {
      return true;
    }
    return false;
  };

  text = text.replace(/\s*\(([^()]+)\)/g, (full, inner) => {
    const parts = inner.split(",").map((p) => p.trim()).filter(Boolean);
    const kept = parts.filter((part) => !isPieceRedundant(part));
    if (kept.length === 0) return "";
    if (kept.length === parts.length) return full;
    return ` (${kept.join(", ")})`;
  });
  return text.replace(/\s{2,}/g, " ").trim() || String(label ?? "").trim();
}

function compactPortDisplay(label, { channel = null, protocol = "", peerName = "", selfName = "", extraTerms = [] } = {}) {
  let clean = stripRedundantParens(label, {
    stripTerms: [peerName, selfName, channel, ...extraTerms].filter(Boolean),
    stripProtocols: [protocol, formatShortProtocol(protocol)].filter(Boolean)
  });
  // Normalize verbose bus/port prefixes cleanly
  clean = clean.replace(/^Matrix\s+(\d+)$/i, "MTRX $1");
  clean = clean.replace(/^Aux\s+(\d+)$/i, "AUX $1");
  clean = clean.replace(/^Analog\s+Out\s+/i, "Out ");
  clean = clean.replace(/^Local\s+Analog\s+In\b/i, "Local Analog");
  clean = clean.replace(/\s+—\s+/g, " · ");
  return clean.trim() || String(label ?? "").trim();
}

function expandChannelKeys(value) {
  const text = String(value ?? "").trim();
  if (!text) return [];
  const keys = new Set();
  const full = normalizeTokenKey(text);
  if (full) {
    keys.add(full);
    keys.add(full.replace(/^mtrx/, "matrix"));
  }
  // Handle "CH 1/2", "CH 1-2", "CH 1–2", "IN 05–06" -> individual channel tokens
  const pairMatch = text.match(/^([a-z]+)\s*0*(\d+)\s*[/–-]\s*0*(\d+)$/i);
  if (pairMatch) {
    const prefix = pairMatch[1].toLowerCase();
    const start = Number(pairMatch[2]);
    const end = Number(pairMatch[3]);
    if (end >= start && end - start <= 16) {
      for (let n = start; n <= end; n += 1) {
        keys.add(`${prefix}${n}`);
        keys.add(`${prefix}${String(n).padStart(2, "0")}`);
      }
    }
  }
  return [...keys];
}

function isRedundantChannelBadge(channel, ...labels) {
  const chKeys = expandChannelKeys(channel);
  if (!chKeys.length) return true;
  const chNorm = chKeys[0];
  for (const label of labels) {
    if (!label) continue;
    const lNorm = normalizeTokenKey(label);
    if (!lNorm) continue;
    const labelKeys = new Set(expandChannelKeys(label));
    if (lNorm.includes(chNorm) || labelKeys.has(chNorm)) return true;
    const expanded = chNorm.replace(/^mtrx/, "matrix");
    if (lNorm.includes(expanded) || labelKeys.has(expanded)) return true;
    // Also suppress range badge like "CH 1/2" when a label already carries a member like "CH 1"
    if (chKeys.some((k) => labelKeys.has(k))) return true;
  }
  return false;
}

const NOTE_STOP_WORDS = new Set([
  "to", "for", "the", "and", "of", "via", "in", "on", "from", "with", "at", "by", "as",
  "feed", "feeds", "fed", "input", "inputs", "output", "outputs", "port", "ports",
  "signal", "signals", "program", "capture", "switched", "device", "audio", "video"
]);

function isPortNoteRedundant(portNote, ...contextStrings) {
  const p = String(portNote ?? "").trim();
  if (!p) return true;
  const contextText = contextStrings.filter(Boolean).join(" ").trim();
  if (!contextText) return false;
  const meaningful = (str) => new Set(
    tokenizeWords(str).filter((w) => w.length >= 2 && !NOTE_STOP_WORDS.has(w))
  );
  const pTokens = meaningful(p);
  const cTokens = meaningful(contextText);
  if (!pTokens.size) return true;
  let shared = 0;
  for (const t of pTokens) {
    if (cTokens.has(t) || (t.endsWith("s") && t.length > 3 && cTokens.has(t.slice(0, -1)))) {
      shared += 1;
    }
  }
  return shared / pTokens.size >= 0.72;
}

function shortEntityBadgeName(entity) {
  const name = String(entity?.name ?? "").trim();
  if (!name) return "";
  if (entity?.id === "yamaha_tf1") return "Yamaha TF1";
  if (entity?.id === "yamaha_tio") return "StageBox";
  return name.replace(/\s+Digital\s+Mixing\s+Console$/i, "");
}

function compactHostPortLabel(rawHostLabel, displayLabel) {
  if (!rawHostLabel) return null;
  let clean = rawHostLabel;
  // Strip redundant trailing " · <suffix>" when suffix words are already in displayLabel
  const dotIdx = clean.indexOf(" · ");
  if (dotIdx > 0) {
    const suffixWords = tokenizeWords(clean.slice(dotIdx + 3));
    const displayWords = new Set(tokenizeWords(displayLabel));
    if (suffixWords.length > 0 && suffixWords.every((w) => displayWords.has(w))) {
      clean = clean.slice(0, dotIdx).trim();
    }
  }
  if (normalizeTokenKey(clean) === normalizeTokenKey(displayLabel)) return null;
  return clean;
}

function formatCompactViaDevice(viaDevice, shortProtocol) {
  if (!viaDevice) return null;
  // Protocol pill already says "HDMI→SDI" / "SDI→HDMI" — repeating converter name duplicates it
  if (viaDevice.category === "converter" && String(shortProtocol ?? "").includes("→")) {
    return null;
  }
  if (viaDevice.id === "yamaha_tio") {
    return { id: viaDevice.id, shortLabel: "↺ StageBox", fullName: viaDevice.name };
  }
  if (viaDevice.category === "network_switch") {
    return { id: viaDevice.id, shortLabel: "LAN", fullName: viaDevice.name };
  }
  return {
    id: viaDevice.id,
    shortLabel: viaDevice.name.replace(/\s+Converters?$/i, ""),
    fullName: viaDevice.name
  };
}

function matchReturnOutputPort(entity, conn, fromPort) {
  const srcTokens = [fromPort?.channel, fromPort?.label, fromPort?.id]
    .map(normalizeTokenKey)
    .filter((t) => t.length >= 3);
  if (!srcTokens.length) return null;
  for (const port of entity.ports ?? []) {
    if (port.direction !== "output") continue;
    const dstNorm = normalizeTokenKey(`${port.label} ${port.channel ?? ""} ${port.id}`);
    // Match exact bus token (e.g. "mtrx3" in "Analog Out 06-08 (MTRX 3)") or range (e.g. "aux1" in "AUX 1-5")
    for (const tok of srcTokens) {
      if (dstNorm.includes(tok)) return port;
      const auxMatch = tok.match(/^aux(\d+)$/);
      if (auxMatch) {
        const num = Number(auxMatch[1]);
        const rangeMatch = `${port.label} ${port.channel ?? ""}`.match(/AUX\s*(\d+)\s*[–-]\s*(\d+)/i);
        if (rangeMatch && num >= Number(rangeMatch[1]) && num <= Number(rangeMatch[2])) {
          return port;
        }
      }
    }
  }
  return null;
}

export function buildEntitySignalIoModel(setup, entityId) {
  const entities = getLogicalEntities(setup);
  const entityById = new Map(entities.map((item) => [item.id, item]));
  const deviceById = new Map((setup?.devices ?? []).map((item) => [item.id, item]));
  const entity = entityById.get(entityId);
  if (!entity) return null;

  const hostDevice = entity.hostDeviceId ? deviceById.get(entity.hostDeviceId) : null;
  const hostPortById = new Map((hostDevice?.ports ?? []).map((port) => [port.id, port]));
  const hostedApps = entity.entityType === "device"
    ? (setup?.softwareEndpoints ?? []).filter((endpoint) => endpoint.hostDeviceId === entity.id)
    : [];
  const hostedAppPortsByHostPortId = new Map();
  for (const app of hostedApps) {
    for (const appPort of app.ports ?? []) {
      if (!appPort.hostPortId) continue;
      if (!hostedAppPortsByHostPortId.has(appPort.hostPortId)) {
        hostedAppPortsByHostPortId.set(appPort.hostPortId, []);
      }
      hostedAppPortsByHostPortId.get(appPort.hostPortId).push({ app, appPort });
    }
  }

  const allConnections = setup?.connections ?? [];
  const hostedAppNames = hostedApps.map((app) => app.name);
  const makeLink = (conn, flow, peerEndpoint, { viaApp = null, returnFrom = null, localPort = null } = {}) => {
    const peer = endpointParts(peerEndpoint);
    const peerEntity = entityById.get(peer.entityId);
    const peerPort = (peerEntity?.ports ?? []).find((port) => port.id === peer.portId) ?? null;
    const peerPortCount = (peerEntity?.ports ?? []).length;
    const viaDevice = conn.viaDeviceId && conn.viaDeviceId !== entity.id
      ? deviceById.get(conn.viaDeviceId) ?? null
      : null;
    const shortProtocol = formatShortProtocol(conn.protocol);
    const peerPortLabel = peerPort?.label ?? peer.portId;
    const peerPortChannel = peerPort?.channel ?? null;
    const localChannel = localPort?.channel ?? null;
    const cleanPeerPort = compactPortDisplay(peerPortLabel, {
      channel: localChannel,
      protocol: conn.protocol,
      peerName: peerEntity?.name ?? "",
      selfName: entity.name,
      extraTerms: [
        ...hostedAppNames,
        localPort?.label,
        viaApp?.name,
        returnFrom?.portLabel
      ].filter(Boolean)
    });
    const peerChannelExtra = peerPortChannel &&
      !isRedundantChannelBadge(peerPortChannel, cleanPeerPort, localChannel)
      ? peerPortChannel
      : null;
    // Omit peer port text when peer only has 1 generic port and no distinct extra channel
    const showPeerPort = peerPortCount > 1 || Boolean(peerChannelExtra);
    const peerPortSummary = showPeerPort
      ? (peerChannelExtra ? `${cleanPeerPort} (${peerChannelExtra})` : cleanPeerPort)
      : "";
    const viaCompact = formatCompactViaDevice(viaDevice, shortProtocol);

    return {
      connectionId: conn.id,
      flow,
      protocol: conn.protocol,
      shortProtocol,
      domains: conn.domains ?? [],
      notes: conn.notes ?? "",
      peerEntityId: peer.entityId,
      peerEntityName: peerEntity?.name ?? peer.entityId,
      peerPortId: peer.portId,
      peerPortLabel,
      peerPortSummary,
      showPeerPort,
      peerPortChannel,
      viaDevice: viaDevice
        ? { id: viaDevice.id, name: viaDevice.name, isConverter: viaDevice.category === "converter" }
        : null,
      viaCompact,
      viaApp,
      returnFrom
    };
  };

  // Match viaDeviceId return connections (e.g. TF1 MTRX 3 -> Main Amp via StageBox) to matching local output ports
  const matchedReturnByPortId = new Map();
  const matchedViaConnectionIds = new Set();
  for (const conn of allConnections) {
    if (conn.viaDeviceId !== entity.id) continue;
    const from = endpointParts(conn.from);
    const fromEntity = entityById.get(from.entityId);
    const fromPort = (fromEntity?.ports ?? []).find((p) => p.id === from.portId) ?? null;
    const matchedPort = matchReturnOutputPort(entity, conn, fromPort);
    if (matchedPort) {
      matchedViaConnectionIds.add(conn.id);
      if (!matchedReturnByPortId.has(matchedPort.id)) matchedReturnByPortId.set(matchedPort.id, []);
      matchedReturnByPortId.get(matchedPort.id).push({
        conn,
        returnFrom: {
          entityId: from.entityId,
          entityName: fromEntity?.name ?? from.entityId,
          shortEntityName: shortEntityBadgeName(fromEntity) || from.entityId,
          portLabel: compactPortDisplay(fromPort?.label ?? from.portId, { protocol: conn.protocol })
        }
      });
    }
  }

  const groupRowLinks = (links) => {
    const groups = [];
    const byKey = new Map();
    for (const link of links) {
      const key = [
        link.peerEntityId,
        link.shortProtocol,
        link.viaApp?.id ?? "",
        link.viaCompact?.id ?? "",
        link.returnFrom?.entityId ?? ""
      ].join("|");
      if (!byKey.has(key)) {
        const entry = {
          peerEntityId: link.peerEntityId,
          peerEntityName: link.peerEntityName,
          flow: link.flow,
          protocol: link.protocol,
          shortProtocol: link.shortProtocol,
          viaApp: link.viaApp,
          viaCompact: link.viaCompact,
          returnFrom: link.returnFrom,
          links: []
        };
        byKey.set(key, entry);
        groups.push(entry);
      }
      byKey.get(key).links.push(link);
    }
    return groups;
  };

  const finalizeRow = (port, flow, links) => {
    const linkGroups = groupRowLinks(links);
    const singlePeerName = linkGroups.length === 1 ? linkGroups[0].peerEntityName : "";
    const singlePeerPort = linkGroups.length === 1 && linkGroups[0].links.length === 1
      ? linkGroups[0].links[0].peerPortSummary
      : "";
    const singleReturnPort = linkGroups.length === 1 ? linkGroups[0].returnFrom?.portLabel ?? "" : "";
    const singleProtocol = linkGroups.length === 1 ? linkGroups[0].protocol : port.protocol;
    const displayLabel = compactPortDisplay(port.label, {
      protocol: singleProtocol,
      peerName: singlePeerName,
      selfName: entity.name,
      extraTerms: [singlePeerPort, singleReturnPort].filter(Boolean)
    });
    const displayChannel = port.channel && !isRedundantChannelBadge(port.channel, displayLabel)
      ? port.channel
      : null;

    // Hoist viaApp and viaCompact to the port level when shared across ALL links on this port
    const appIds = new Set(links.map((l) => l.viaApp?.id ?? ""));
    const sharedViaApp = links.length > 0 && appIds.size === 1 && links[0].viaApp
      ? links[0].viaApp
      : null;
    const viaIds = new Set(links.map((l) => l.viaCompact?.id ?? ""));
    const sharedViaCompact = links.length > 0 && viaIds.size === 1 && links[0].viaCompact
      ? links[0].viaCompact
      : null;

    const rawHostPortLabel = port.hostPortId
      ? compactPortDisplay(hostPortById.get(port.hostPortId)?.label ?? port.hostPortId, {
          protocol: port.protocol,
          peerName: singlePeerName,
          extraTerms: [displayLabel]
        })
      : null;
    const hostPortLabel = compactHostPortLabel(rawHostPortLabel, displayLabel);
    const noteText = String(port.notes ?? "").trim();
    const rowContext = [
      entity.notes,
      displayLabel,
      displayChannel,
      ...linkGroups.flatMap((g) => [
        g.peerEntityName,
        g.viaApp?.name,
        g.returnFrom?.entityName,
        g.returnFrom?.portLabel,
        ...g.links.map((l) => l.peerPortSummary)
      ])
    ];
    const noteRedundant = isPortNoteRedundant(noteText, ...rowContext);

    return {
      port,
      portId: port.id,
      flow,
      label: port.label,
      displayLabel,
      channel: port.channel ?? null,
      displayChannel,
      direction: port.direction,
      protocol: port.protocol,
      shortProtocol: formatShortProtocol(port.protocol),
      notes: noteText,
      noteRedundant,
      hostPortLabel,
      sharedViaApp,
      sharedViaCompact,
      links,
      linkGroups
    };
  };

  const inputRows = [];
  const outputRows = [];
  const unusedRows = [];
  const connectedPortIds = new Set();

  for (const port of entity.ports ?? []) {
    const inLinks = [];
    const outLinks = [];

    for (const conn of allConnections) {
      const from = endpointParts(conn.from);
      const to = endpointParts(conn.to);
      if (to.entityId === entity.id && to.portId === port.id) {
        inLinks.push(makeLink(conn, "in", conn.from, { localPort: port }));
      }
      if (from.entityId === entity.id && from.portId === port.id) {
        outLinks.push(makeLink(conn, "out", conn.to, { localPort: port }));
      }
    }

    for (const { app, appPort } of hostedAppPortsByHostPortId.get(port.id) ?? []) {
      const viaApp = { id: app.id, name: app.name, portId: appPort.id, portLabel: appPort.label };
      for (const conn of allConnections) {
        const from = endpointParts(conn.from);
        const to = endpointParts(conn.to);
        if (to.entityId === app.id && to.portId === appPort.id) {
          inLinks.push(makeLink(conn, "in", conn.from, { viaApp, localPort: port }));
        }
        if (from.entityId === app.id && from.portId === appPort.id) {
          outLinks.push(makeLink(conn, "out", conn.to, { viaApp, localPort: port }));
        }
      }
    }

    for (const { conn, returnFrom } of matchedReturnByPortId.get(port.id) ?? []) {
      outLinks.push(makeLink(conn, "out", conn.to, { returnFrom, localPort: port }));
    }

    if (inLinks.length > 0) {
      connectedPortIds.add(port.id);
      inputRows.push(finalizeRow(port, "in", inLinks));
    }
    if (outLinks.length > 0) {
      connectedPortIds.add(port.id);
      outputRows.push(finalizeRow(port, "out", outLinks));
    }
    if (inLinks.length === 0 && outLinks.length === 0) {
      unusedRows.push(finalizeRow(port, "unused", []));
    }
  }

  const wiredRows = [...inputRows, ...outputRows];
  const wiredViaAppIds = new Set(wiredRows.map((row) => row.sharedViaApp?.id ?? ""));
  const allViaApp = wiredRows.length > 0 && wiredViaAppIds.size === 1 && wiredRows[0].sharedViaApp
    ? wiredRows[0].sharedViaApp
    : null;

  const carriedConnections = allConnections
    .filter((conn) => conn.viaDeviceId === entity.id && !matchedViaConnectionIds.has(conn.id))
    .map((conn) => {
      const from = endpointParts(conn.from);
      const to = endpointParts(conn.to);
      const fromEntity = entityById.get(from.entityId);
      const toEntity = entityById.get(to.entityId);
      const fromPort = (fromEntity?.ports ?? []).find((port) => port.id === from.portId) ?? null;
      const toPort = (toEntity?.ports ?? []).find((port) => port.id === to.portId) ?? null;
      const fromMulti = (fromEntity?.ports ?? []).length > 1;
      const toMulti = (toEntity?.ports ?? []).length > 1;
      return {
        connectionId: conn.id,
        protocol: conn.protocol,
        shortProtocol: formatShortProtocol(conn.protocol),
        notes: conn.notes ?? "",
        fromEntityId: from.entityId,
        fromEntityName: fromEntity?.name ?? from.entityId,
        fromPortLabel: fromMulti
          ? compactPortDisplay(fromPort?.label ?? from.portId, {
              protocol: conn.protocol,
              peerName: toEntity?.name ?? "",
              selfName: fromEntity?.name ?? ""
            })
          : "",
        toEntityId: to.entityId,
        toEntityName: toEntity?.name ?? to.entityId,
        toPortLabel: toMulti
          ? compactPortDisplay(toPort?.label ?? to.portId, {
              protocol: conn.protocol,
              peerName: fromEntity?.name ?? "",
              selfName: toEntity?.name ?? ""
            })
          : ""
      };
    });

  // Group parallel carried connections (e.g. TF1 MTRX 1 & 2 -> OBS Studio on Sanctuary LAN Switch)
  const carriedGroups = [];
  const carriedByKey = new Map();
  for (const item of carriedConnections) {
    const key = `${item.fromEntityId}|${item.toEntityId}|${item.shortProtocol}`;
    if (!carriedByKey.has(key)) {
      const group = {
        fromEntityId: item.fromEntityId,
        fromEntityName: item.fromEntityName,
        toEntityId: item.toEntityId,
        toEntityName: item.toEntityName,
        protocol: item.protocol,
        shortProtocol: item.shortProtocol,
        items: []
      };
      carriedByKey.set(key, group);
      carriedGroups.push(group);
    }
    carriedByKey.get(key).items.push(item);
  }

  const hasInputs = inputRows.length > 0;
  const hasOutputs = outputRows.length > 0;
  const hasCarried = carriedConnections.length > 0;
  let role = "unconnected";
  if (!hasInputs && !hasOutputs && hasCarried) {
    role = entity.category === "converter" ? "converter" : "transport";
  } else if (hasOutputs && !hasInputs) {
    role = "source";
  } else if (hasInputs && !hasOutputs) {
    role = "destination";
  } else if (hasInputs && hasOutputs) {
    role = "hub";
  }

  return {
    role,
    totalPorts: (entity.ports ?? []).length,
    connectedPortCount: connectedPortIds.size,
    unusedPortCount: unusedRows.length,
    inputLinkCount: inputRows.reduce((sum, row) => sum + row.links.length, 0),
    outputLinkCount: outputRows.reduce((sum, row) => sum + row.links.length, 0),
    allViaApp,
    inputRows,
    outputRows,
    unusedRows,
    carriedConnections,
    carriedGroups
  };
}
