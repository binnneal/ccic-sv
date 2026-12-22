export const DEVICE_CATEGORIES = [
  "source",
  "converter",
  "mixer",
  "stagebox",
  "switcher",
  "amplifier",
  "speaker",
  "network",
  "streaming",
  "display"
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
