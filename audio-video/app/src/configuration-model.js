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
