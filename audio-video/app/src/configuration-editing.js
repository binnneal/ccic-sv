import {
  getDeviceCategories,
  isValidDeviceCategory,
  normalizeDeviceCategory
} from "./configuration-model.js";

export function addDeviceCategory(setup, rawCategory) {
  const category = normalizeDeviceCategory(rawCategory);
  if (!isValidDeviceCategory(category)) {
    throw new Error("Enter a valid device type name using letters, numbers, spaces, hyphens, or underscores.");
  }
  const existing = getDeviceCategories(setup);
  if (existing.includes(category)) {
    throw new Error(`Device type "${category}" already exists. Choose it from the list instead.`);
  }
  const nextSetup = structuredClone(setup);
  nextSetup.site = {
    ...nextSetup.site,
    deviceTypes: [...existing, category]
  };
  return { setup: nextSetup, category };
}

export function renameDeviceCategory(setup, currentCategory, rawNextCategory) {
  const existing = getDeviceCategories(setup);
  if (!currentCategory || !existing.includes(currentCategory)) {
    throw new Error(`Device type "${currentCategory ?? ""}" does not exist.`);
  }
  const nextCategory = normalizeDeviceCategory(rawNextCategory);
  if (!isValidDeviceCategory(nextCategory)) {
    throw new Error("Enter a valid replacement device type name using letters, numbers, spaces, hyphens, or underscores.");
  }
  if (nextCategory === currentCategory) {
    throw new Error(`Device type is already named "${currentCategory}".`);
  }
  if (existing.includes(nextCategory)) {
    throw new Error(`Device type "${nextCategory}" already exists.`);
  }

  const nextSetup = structuredClone(setup);
  nextSetup.site = {
    ...nextSetup.site,
    deviceTypes: existing.map((item) => item === currentCategory ? nextCategory : item)
  };
  let updatedCount = 0;
  nextSetup.devices = nextSetup.devices.map((device) => {
    if (device.category !== currentCategory) return device;
    updatedCount += 1;
    return { ...device, category: nextCategory };
  });
  return { setup: nextSetup, category: nextCategory, updatedCount };
}

export function renameDeviceId(setup, logicalPositions, physicalLayout, currentId, nextId) {
  const device = setup.devices.find((item) => item.id === currentId);
  if (!device) throw new Error(`Device "${currentId}" does not exist.`);
  if ([...setup.devices, ...(setup.softwareEndpoints ?? [])].some((item) => item.id === nextId)) {
    throw new Error(`Device ID "${nextId}" is already in use.`);
  }

  const nextSetup = structuredClone(setup);
  nextSetup.devices.find((item) => item.id === currentId).id = nextId;
  const renameEndpoint = (endpoint) => endpoint.startsWith(`${currentId}.`)
    ? `${nextId}${endpoint.slice(currentId.length)}`
    : endpoint;
  nextSetup.connections = nextSetup.connections.map((connection) => ({
    ...connection,
    from: renameEndpoint(connection.from),
    to: renameEndpoint(connection.to),
    ...(connection.viaDeviceId === currentId ? { viaDeviceId: nextId } : {})
  }));
  for (const view of nextSetup.views ?? []) {
    if (Array.isArray(view.highlightDeviceIds)) {
      view.highlightDeviceIds = view.highlightDeviceIds.map((id) => id === currentId ? nextId : id);
    }
  }
  for (const endpoint of nextSetup.softwareEndpoints ?? []) {
    if (endpoint.hostDeviceId === currentId) endpoint.hostDeviceId = nextId;
  }

  const nextLogicalPositions = { ...logicalPositions };
  if (Object.hasOwn(nextLogicalPositions, currentId)) {
    nextLogicalPositions[nextId] = nextLogicalPositions[currentId];
    delete nextLogicalPositions[currentId];
  }

  const nextPhysicalLayout = structuredClone(physicalLayout);
  if (Array.isArray(nextPhysicalLayout.placements)) {
    const existingIds = new Set(nextPhysicalLayout.placements.map((item) => item.id));
    for (const placement of nextPhysicalLayout.placements) {
      if (placement.deviceId !== currentId) continue;
      placement.deviceId = nextId;
      if (placement.id === currentId && !existingIds.has(nextId)) {
        existingIds.delete(currentId);
        placement.id = nextId;
        existingIds.add(nextId);
      }
    }
  }

  return {
    setup: nextSetup,
    logicalPositions: nextLogicalPositions,
    physicalLayout: nextPhysicalLayout
  };
}

export function applyDeviceBatchEdit(setup, deviceIds, changes) {
  const selectedIds = new Set(deviceIds);
  if (!selectedIds.size) throw new Error("Select at least one device group.");
  if (selectedIds.size !== deviceIds.length) throw new Error("The selection contains duplicate device IDs.");

  const foundIds = new Set(setup.devices.filter((device) => selectedIds.has(device.id)).map((device) => device.id));
  if (foundIds.size !== selectedIds.size) throw new Error("One or more selected device groups no longer exist.");

  let nextSetup = structuredClone(setup);
  let targetCategory = changes.category || "";
  const hasRename = Boolean(changes.renameCategory?.from || changes.renameCategory?.to);

  if (changes.newCategory) {
    const added = addDeviceCategory(nextSetup, changes.newCategory);
    nextSetup = added.setup;
    targetCategory = added.category;
  } else if (hasRename) {
    const renamed = renameDeviceCategory(nextSetup, changes.renameCategory.from, changes.renameCategory.to);
    nextSetup = renamed.setup;
    targetCategory = "";
  }

  const patch = {};
  if (targetCategory) patch.category = targetCategory;
  if (changes.zone) patch.zone = changes.zone;

  if (!Object.keys(patch).length && !hasRename) {
    throw new Error("Choose a device type or zone to change.");
  }

  if (Object.keys(patch).length) {
    nextSetup.devices = nextSetup.devices.map((device) =>
      selectedIds.has(device.id) ? { ...device, ...patch } : device
    );
  }
  return nextSetup;
}

function nextDuplicateName(sourceName, existingNamesLower) {
  const trimmed = String(sourceName ?? "").trim() || "Device";
  const copySuffixMatch = trimmed.match(/^(.*)\s+\(Copy(?:\s+(\d+))?\)$/i);
  if (copySuffixMatch) {
    const base = copySuffixMatch[1].trim();
    let num = copySuffixMatch[2] ? Number(copySuffixMatch[2]) + 1 : 2;
    while (existingNamesLower.has(`${base} (copy ${num})`.toLowerCase())) num += 1;
    return `${base} (Copy ${num})`;
  }

  const trailingNumberMatch = trimmed.match(/^(.*?[\s#-])(\d+)$/);
  if (trailingNumberMatch) {
    const prefix = trailingNumberMatch[1];
    let num = Number(trailingNumberMatch[2]) + 1;
    while (existingNamesLower.has(`${prefix}${num}`.toLowerCase())) num += 1;
    return `${prefix}${num}`;
  }

  const firstCopy = `${trimmed} (Copy)`;
  if (!existingNamesLower.has(firstCopy.toLowerCase())) return firstCopy;
  let num = 2;
  while (existingNamesLower.has(`${trimmed} (copy ${num})`.toLowerCase())) num += 1;
  return `${trimmed} (Copy ${num})`;
}

function nextDuplicateId(sourceId, existingEntityIds) {
  const trimmed = String(sourceId ?? "").trim() || "device";
  const trailingNumberMatch = trimmed.match(/^(.*?)(\d+)$/);
  if (trailingNumberMatch && trailingNumberMatch[1]) {
    const prefix = trailingNumberMatch[1];
    let num = Number(trailingNumberMatch[2]) + 1;
    while (existingEntityIds.has(`${prefix}${num}`)) num += 1;
    return `${prefix}${num}`;
  }

  let num = 2;
  while (existingEntityIds.has(`${trimmed}_${num}`)) num += 1;
  return `${trimmed}_${num}`;
}

export function createDuplicateDeviceDraft(setup, sourceDeviceId) {
  const source = (setup?.devices ?? []).find((device) => device.id === sourceDeviceId);
  if (!source) {
    throw new Error(`Device "${sourceDeviceId}" does not exist.`);
  }
  const existingEntityIds = new Set([
    ...(setup?.devices ?? []).map((device) => device.id),
    ...(setup?.softwareEndpoints ?? []).map((endpoint) => endpoint.id)
  ]);
  const existingNamesLower = new Set(
    (setup?.devices ?? []).map((device) => String(device.name ?? "").trim().toLowerCase())
  );

  const draft = {
    id: nextDuplicateId(source.id, existingEntityIds),
    name: nextDuplicateName(source.name, existingNamesLower),
    zone: source.zone,
    category: source.category,
    ports: structuredClone(source.ports ?? [])
  };
  if (source.model) draft.model = source.model;
  if (source.image) draft.image = source.image;
  if (source.manualUrl) draft.manualUrl = source.manualUrl;
  if (source.quantity !== undefined) draft.quantity = source.quantity;
  if (source.amplification) draft.amplification = source.amplification;
  if (source.logicalOnly === true) draft.logicalOnly = true;
  if (source.summary) draft.summary = source.summary;
  if (source.notes) draft.notes = source.notes;
  return draft;
}
