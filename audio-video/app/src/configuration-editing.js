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
    to: renameEndpoint(connection.to)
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
  if (Object.hasOwn(nextPhysicalLayout.placements, currentId)) {
    nextPhysicalLayout.placements[nextId] = nextPhysicalLayout.placements[currentId];
    delete nextPhysicalLayout.placements[currentId];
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
  const patch = Object.fromEntries(
    ["category", "zone"].filter((field) => changes[field]).map((field) => [field, changes[field]])
  );
  if (!Object.keys(patch).length) throw new Error("Choose a device type or location to change.");

  const foundIds = new Set(setup.devices.filter((device) => selectedIds.has(device.id)).map((device) => device.id));
  if (foundIds.size !== selectedIds.size) throw new Error("One or more selected device groups no longer exist.");

  const nextSetup = structuredClone(setup);
  nextSetup.devices = nextSetup.devices.map((device) =>
    selectedIds.has(device.id) ? { ...device, ...patch } : device
  );
  return nextSetup;
}
