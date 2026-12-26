import Ajv2020 from "ajv/dist/2020.js";

function formatAjvErrors(errors = []) {
  return errors.map((error) => {
    const path = error.instancePath || "/";
    return `${path}: ${error.message}`;
  });
}

export function validateSetupData(data, schema) {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validateSchema = ajv.compile(schema);
  return validateSetupWithCompiledSchema(data, validateSchema);
}

export function validateSetupWithCompiledSchema(data, validateSchema) {
  const errors = [];

  if (!validateSchema(data)) {
    errors.push(...formatAjvErrors(validateSchema.errors));
    return errors;
  }

  const deviceById = new Map();
  const entityById = new Map();
  for (const [index, device] of data.devices.entries()) {
    if (entityById.has(device.id)) {
      errors.push(`/devices/${index}/id: duplicate device ID "${device.id}"`);
    } else {
      deviceById.set(device.id, device);
      entityById.set(device.id, device);
    }

    if (!data.site.zones?.includes(device.zone)) {
      errors.push(`/devices/${index}/zone: unknown site zone "${device.zone}"`);
    }

    if (Array.isArray(data.site.deviceTypes) && !data.site.deviceTypes.includes(device.category)) {
      errors.push(`/devices/${index}/category: unknown device type "${device.category}"`);
    }

    validatePortIds(device.ports, `/devices/${index}/ports`, errors);
  }

  for (const [index, endpoint] of data.softwareEndpoints.entries()) {
    if (entityById.has(endpoint.id)) {
      errors.push(`/softwareEndpoints/${index}/id: duplicate entity ID "${endpoint.id}"`);
    } else {
      entityById.set(endpoint.id, endpoint);
    }

    if (endpoint.zone && !data.site.zones?.includes(endpoint.zone)) {
      errors.push(`/softwareEndpoints/${index}/zone: unknown site zone "${endpoint.zone}"`);
    }
    validatePortIds(endpoint.ports, `/softwareEndpoints/${index}/ports`, errors);

    if (endpoint.kind === "application") {
      const host = deviceById.get(endpoint.hostDeviceId);
      if (!host) {
        errors.push(`/softwareEndpoints/${index}/hostDeviceId: unknown physical device "${endpoint.hostDeviceId}"`);
        continue;
      }
      for (const [portIndex, port] of endpoint.ports.entries()) {
        if (!port.hostPortId) {
          errors.push(`/softwareEndpoints/${index}/ports/${portIndex}/hostPortId: application ports must bind to a host port`);
        } else if (!host.ports.some((hostPort) => hostPort.id === port.hostPortId)) {
          errors.push(`/softwareEndpoints/${index}/ports/${portIndex}/hostPortId: unknown host port "${endpoint.hostDeviceId}.${port.hostPortId}"`);
        }
      }
    } else if (endpoint.hostDeviceId) {
      errors.push(`/softwareEndpoints/${index}/hostDeviceId: services cannot be hosted by a local device`);
    }
  }

  const connectionIds = new Set();
  for (const [index, connection] of data.connections.entries()) {
    if (connectionIds.has(connection.id)) {
      errors.push(`/connections/${index}/id: duplicate connection ID "${connection.id}"`);
    }
    connectionIds.add(connection.id);

    for (const [side, endpoint] of [["from", connection.from], ["to", connection.to]]) {
      const separator = endpoint.lastIndexOf(".");
      const deviceId = endpoint.slice(0, separator);
      const portId = endpoint.slice(separator + 1);
      const entity = entityById.get(deviceId);
      if (!entity) {
        errors.push(`/connections/${index}/${side}: unknown entity "${deviceId}"`);
        continue;
      }

      const port = entity.ports.find((candidate) => candidate.id === portId);
      if (!port) {
        errors.push(`/connections/${index}/${side}: unknown port "${endpoint}"`);
        continue;
      }

      const validDirection =
        side === "from"
          ? port.direction === "output" || port.direction === "bidirectional"
          : port.direction === "input" || port.direction === "bidirectional";
      if (!validDirection) {
        errors.push(`/connections/${index}/${side}: port "${endpoint}" has incompatible direction`);
      }
    }

    if (connection.viaDeviceId !== undefined && !deviceById.has(connection.viaDeviceId)) {
      errors.push(`/connections/${index}/viaDeviceId: unknown transport device "${connection.viaDeviceId}"`);
    }
  }

  for (const [viewIndex, view] of (data.views ?? []).entries()) {
    for (const [deviceIndex, deviceId] of (view.highlightDeviceIds ?? []).entries()) {
      if (!entityById.has(deviceId)) {
        errors.push(`/views/${viewIndex}/highlightDeviceIds/${deviceIndex}: unknown entity ID "${deviceId}"`);
      }
    }
  }

  return errors;
}

function validatePortIds(ports, path, errors) {
  const portIds = new Set();
  for (const [portIndex, port] of ports.entries()) {
    if (portIds.has(port.id)) errors.push(`${path}/${portIndex}/id: duplicate port ID "${port.id}"`);
    portIds.add(port.id);
  }
}

export function validateTf1PatchData(patch, schema, setup) {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validateSchema = ajv.compile(schema);
  const errors = [];

  if (!validateSchema(patch)) {
    errors.push(...formatAjvErrors(validateSchema.errors));
    return errors;
  }

  const entityById = new Map([
    ...(setup?.devices ?? []).map((device) => [device.id, device]),
    ...(setup?.softwareEndpoints ?? []).map((endpoint) => [endpoint.id, endpoint])
  ]);
  const mixer = (setup?.devices ?? []).find((device) => device.id === patch.deviceId);
  if (!mixer) {
    errors.push(`/deviceId: unknown physical device "${patch.deviceId}"`);
    return errors;
  }
  if (!entityById.has(patch.stageBox.deviceId)) {
    errors.push(`/stageBox/deviceId: unknown entity "${patch.stageBox.deviceId}"`);
  }
  if (patch.danteObs?.deviceId && !entityById.has(patch.danteObs.deviceId)) {
    errors.push(`/danteObs/deviceId: unknown entity "${patch.danteObs.deviceId}"`);
  }

  const mixerPortById = new Map((mixer.ports ?? []).map((port) => [port.id, port]));
  const seenPortIds = new Set();

  const checkStereoPairs = (rows, section) => {
    const pairMap = new Map();
    for (const [index, row] of rows.entries()) {
      if (!row.stereoPair) continue;
      const { id, position } = row.stereoPair;
      if (!pairMap.has(id)) pairMap.set(id, []);
      pairMap.get(id).push({ index, position });
    }
    for (const [pairId, members] of pairMap.entries()) {
      const positions = members.map((m) => m.position).sort().join(",");
      if (members.length !== 2 || positions !== "end,start") {
        errors.push(`/${section}/stereoPair/${pairId}: stereo pair must contain exactly one start and one end channel`);
      }
    }
  };

  for (const [index, row] of patch.inputs.entries()) {
    if (seenPortIds.has(row.portId)) {
      errors.push(`/inputs/${index}/portId: duplicate portId "${row.portId}"`);
    }
    seenPortIds.add(row.portId);
    const port = mixerPortById.get(row.portId);
    if (!port) {
      errors.push(`/inputs/${index}/portId: unknown ${patch.deviceId} port "${row.portId}"`);
    } else if (port.direction !== "input" && port.direction !== "bidirectional") {
      errors.push(`/inputs/${index}/portId: port "${row.portId}" is not an input port`);
    }
    if (row.source?.entityId && !entityById.has(row.source.entityId)) {
      errors.push(`/inputs/${index}/source/entityId: unknown entity "${row.source.entityId}"`);
    }
  }
  checkStereoPairs(patch.inputs, "inputs");

  for (const [index, row] of patch.outputs.entries()) {
    if (seenPortIds.has(row.portId)) {
      errors.push(`/outputs/${index}/portId: duplicate portId "${row.portId}"`);
    }
    seenPortIds.add(row.portId);
    const port = mixerPortById.get(row.portId);
    if (!port) {
      errors.push(`/outputs/${index}/portId: unknown ${patch.deviceId} port "${row.portId}"`);
    } else if (port.direction !== "output" && port.direction !== "bidirectional") {
      errors.push(`/outputs/${index}/portId: port "${row.portId}" is not an output port`);
    }
    for (const [destIndex, dest] of (row.destinations ?? []).entries()) {
      if (dest.entityId && !entityById.has(dest.entityId)) {
        errors.push(`/outputs/${index}/destinations/${destIndex}/entityId: unknown entity "${dest.entityId}"`);
      }
    }
  }
  checkStereoPairs(patch.outputs, "outputs");

  return errors;
}
