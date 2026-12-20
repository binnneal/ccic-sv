export function getLogicalEntities(setup) {
  const devicesById = new Map(setup.devices.map((device) => [device.id, device]));
  const devices = setup.devices.map((device) => ({
    ...device,
    entityType: "device",
    logicalLocation: device.category === "converter" ? "Inline" : device.zone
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
