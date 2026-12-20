export const logicalCanvas = { width: 1680, height: 980 };
export const logicalFlowDirections = ["left-to-right", "top-to-bottom"];

export function getLogicalCanvas(flowDirection = "left-to-right") {
  if (!logicalFlowDirections.includes(flowDirection)) {
    throw new Error(`Unsupported logical flow direction "${flowDirection}".`);
  }
  return flowDirection === "top-to-bottom"
    ? { width: logicalCanvas.height, height: logicalCanvas.width }
    : logicalCanvas;
}

function endpointDeviceId(endpoint) {
  const separator = endpoint.lastIndexOf(".");
  return separator < 0 ? endpoint : endpoint.slice(0, separator);
}

function stronglyConnectedComponents(nodeIds, edges) {
  const adjacency = new Map(nodeIds.map((id) => [id, []]));
  for (const edge of edges) {
    if (adjacency.has(edge.from) && adjacency.has(edge.to)) adjacency.get(edge.from).push(edge.to);
  }

  let nextIndex = 0;
  const indices = new Map();
  const lowLinks = new Map();
  const stack = [];
  const onStack = new Set();
  const components = [];
  const componentById = new Map();

  function visit(id) {
    indices.set(id, nextIndex);
    lowLinks.set(id, nextIndex);
    nextIndex += 1;
    stack.push(id);
    onStack.add(id);

    for (const next of adjacency.get(id)) {
      if (!indices.has(next)) {
        visit(next);
        lowLinks.set(id, Math.min(lowLinks.get(id), lowLinks.get(next)));
      } else if (onStack.has(next)) {
        lowLinks.set(id, Math.min(lowLinks.get(id), indices.get(next)));
      }
    }

    if (lowLinks.get(id) !== indices.get(id)) return;
    const component = [];
    let member;
    do {
      member = stack.pop();
      onStack.delete(member);
      componentById.set(member, components.length);
      component.push(member);
    } while (member !== id);
    components.push(component);
  }

  for (const id of nodeIds) {
    if (!indices.has(id)) visit(id);
  }
  return { components, componentById };
}

function getSignalEdges(devices, connections) {
  const deviceIds = new Set(devices
    .filter((device) => device && typeof device.id === "string")
    .map((device) => device.id));
  return (Array.isArray(connections) ? connections : []).flatMap((connection) => {
    if (!connection || typeof connection.from !== "string" || typeof connection.to !== "string") return [];
    const from = endpointDeviceId(connection.from);
    const to = endpointDeviceId(connection.to);
    return deviceIds.has(from) && deviceIds.has(to) ? [{ id: connection.id, from, to }] : [];
  });
}

export function getLogicalLoopConnectionIds(devices, connections) {
  const nodeIds = devices
    .filter((device) => device && typeof device.id === "string")
    .map((device) => device.id);
  const edges = getSignalEdges(devices, connections);
  const { components, componentById } = stronglyConnectedComponents(nodeIds, edges);
  return new Set(edges
    .filter((edge) => {
      const component = components[componentById.get(edge.from)];
      return componentById.get(edge.from) === componentById.get(edge.to) &&
        (component.length > 1 || edge.from === edge.to);
    })
    .map((edge) => edge.id));
}

function getLogicalRanks(devices, connections) {
  const nodeIds = devices
    .filter((device) => device && typeof device.id === "string")
    .map((device) => device.id);
  const edges = getSignalEdges(devices, connections);
  const { components, componentById } = stronglyConnectedComponents(nodeIds, edges);
  const componentEdges = new Map(components.map((_, index) => [index, new Set()]));
  const indegree = new Map(components.map((_, index) => [index, 0]));

  for (const edge of edges) {
    const source = componentById.get(edge.from);
    const destination = componentById.get(edge.to);
    if (source === destination || componentEdges.get(source).has(destination)) continue;
    componentEdges.get(source).add(destination);
    indegree.set(destination, indegree.get(destination) + 1);
  }

  const ranks = new Map(components.map((_, index) => [index, 0]));
  const queue = [...indegree].filter(([, degree]) => degree === 0).map(([id]) => id);
  while (queue.length) {
    const source = queue.shift();
    for (const destination of componentEdges.get(source)) {
      ranks.set(destination, Math.max(ranks.get(destination), ranks.get(source) + 1));
      indegree.set(destination, indegree.get(destination) - 1);
      if (indegree.get(destination) === 0) queue.push(destination);
    }
  }

  return new Map(nodeIds.map((id) => [id, ranks.get(componentById.get(id))]));
}

function logicalAxisPosition(rank, layerCount, axisLength) {
  if (layerCount <= 1) return axisLength / 2;
  const margin = 105;
  return margin + rank * (axisLength - margin * 2) / (layerCount - 1);
}

export function createLogicalPositions(devices, connections = [], flowDirection = "left-to-right") {
  const canvas = getLogicalCanvas(flowDirection);
  const horizontal = flowDirection === "left-to-right";
  const flowLength = horizontal ? canvas.width : canvas.height;
  const crossLength = horizontal ? canvas.height : canvas.width;
  const ranks = getLogicalRanks(devices, connections);
  const layerCount = Math.max(0, ...ranks.values()) + 1;
  const counts = new Map();
  for (const rank of ranks.values()) counts.set(rank, (counts.get(rank) ?? 0) + 1);
  const maxCount = Math.max(1, ...counts.values());
  const rowSpacing = maxCount > 1
    ? Math.min(210, (crossLength - 260) / (maxCount - 1))
    : 0;
  const rows = new Map();
  const positions = {};
  for (const device of devices) {
    const rank = ranks.get(device.id);
    const row = rows.get(rank) ?? 0;
    rows.set(rank, row + 1);
    const count = counts.get(rank);
    const crossPosition = (crossLength - (count - 1) * rowSpacing) / 2 + row * rowSpacing;
    const flowPosition = logicalAxisPosition(rank, layerCount, flowLength);
    positions[device.id] = horizontal
      ? { x: flowPosition, y: crossPosition }
      : { x: crossPosition, y: flowPosition };
  }
  return positions;
}

export function validateLogicalLayout(layout, devices, siteId, connections = []) {
  const errors = [];
  if (!layout || typeof layout !== "object" || Array.isArray(layout)) {
    return ["/: logical layout must be an object"];
  }
  if (!Array.isArray(devices)) return ["/devices: setup must contain a device list"];
  const deviceIds = new Set(devices.filter((device) => device && typeof device.id === "string").map((device) => device.id));
  const flowDirection = layout.flowDirection ?? "left-to-right";
  const validFlowDirection = logicalFlowDirections.includes(flowDirection);
  if (!validFlowDirection) errors.push("/flowDirection: must be left-to-right or top-to-bottom");
  const canvas = getLogicalCanvas(validFlowDirection ? flowDirection : "left-to-right");
  if (layout.siteId !== siteId) errors.push("/siteId: logical layout has a different site ID");
  if (!Number.isFinite(layout.canvas?.width) || layout.canvas.width <= 0 ||
      !Number.isFinite(layout.canvas?.height) || layout.canvas.height <= 0) {
    errors.push("/canvas: width and height must be positive numbers");
  } else if (layout.canvas.width !== canvas.width || layout.canvas.height !== canvas.height) {
    errors.push("/canvas: dimensions must match the selected flow direction");
  }

  for (const device of devices) {
    if (!device || typeof device.id !== "string") continue;
    const position = layout.positions?.[device.id];
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
      errors.push(`/positions/${device.id}: missing or invalid position`);
    }
  }
  for (const deviceId of Object.keys(layout.positions ?? {})) {
    if (!deviceIds.has(deviceId)) errors.push(`/positions/${deviceId}: unknown device ID`);
  }
  const validConnections = Array.isArray(connections) ? connections.filter((connection) =>
    connection && typeof connection.from === "string" && typeof connection.to === "string"
  ) : [];
  const loopConnectionIds = getLogicalLoopConnectionIds(devices, validConnections);
  for (const connection of validConnections) {
    if (loopConnectionIds.has(connection.id)) continue;
    const sourceId = endpointDeviceId(connection.from);
    const destinationId = endpointDeviceId(connection.to);
    const source = layout.positions?.[sourceId];
    const destination = layout.positions?.[destinationId];
    const backwards = flowDirection === "top-to-bottom"
      ? source && destination && source.y >= destination.y
      : source && destination && source.x >= destination.x;
    if (backwards) {
      errors.push(`/connections/${connection.id}: logical signal flow must follow the selected direction`);
    }
  }
  return errors;
}

export function resolvePhysicalLayout(layout) {
  if (!layout || typeof layout !== "object" || Array.isArray(layout)) {
    throw new Error("Physical layout must be an object.");
  }
  if (!Number.isFinite(layout.canvas?.width) || layout.canvas.width <= 0 ||
      !Number.isFinite(layout.canvas?.height) || layout.canvas.height <= 0) {
    throw new Error("Physical layout canvas width and height must be positive numbers.");
  }
  if (!Array.isArray(layout.regions)) {
    throw new Error("Physical layout regions must be an array.");
  }
  if (!layout.placements || typeof layout.placements !== "object" || Array.isArray(layout.placements)) {
    throw new Error("Physical layout placements must be an object.");
  }

  const regions = new Map();
  const pending = new Map();
  for (const [index, region] of layout.regions.entries()) {
    if (!region || typeof region.id !== "string" || !region.id.trim()) {
      throw new Error(`Physical layout region at index ${index} must have a non-empty ID.`);
    }
    if (region.id === "canvas") {
      throw new Error('Physical layout region ID "canvas" is reserved.');
    }
    if (pending.has(region.id)) {
      throw new Error(`Physical layout contains duplicate region ID "${region.id}".`);
    }
    if (typeof region.label !== "string" || !region.label.trim()) {
      throw new Error(`Physical layout region "${region.id}" must have a non-empty label.`);
    }
    if (typeof region.parentId !== "string" || !region.parentId) {
      throw new Error(`Physical layout region "${region.id}" must have a parent ID.`);
    }
    if (!Number.isFinite(region.x) || !Number.isFinite(region.y)) {
      throw new Error(`Physical layout region "${region.id}" must have finite parent-relative coordinates.`);
    }
    if (!Number.isFinite(region.width) || region.width <= 0 ||
        !Number.isFinite(region.height) || region.height <= 0) {
      throw new Error(`Physical layout region "${region.id}" must have positive width and height.`);
    }
    pending.set(region.id, region);
  }
  const canvas = layout.canvas;

  while (pending.size) {
    let resolvedOne = false;
    for (const [id, region] of pending) {
      const parent = region.parentId === "canvas"
        ? { x: 0, y: 0, width: canvas.width, height: canvas.height }
        : regions.get(region.parentId);
      if (!parent) continue;

      const fits =
        Math.abs(region.x) + region.width / 2 <= parent.width / 2 + 0.001 &&
        Math.abs(region.y) + region.height / 2 <= parent.height / 2 + 0.001;
      if (!fits) {
        throw new Error(`Physical layout region "${id}" extends outside its parent.`);
      }

      regions.set(id, {
        ...region,
        center: {
          x: (parent.center?.x ?? 0) + region.x,
          y: (parent.center?.y ?? 0) + region.y
        }
      });
      pending.delete(id);
      resolvedOne = true;
    }
    if (!resolvedOne) {
      throw new Error("Physical layout has an unknown parent or circular region nesting.");
    }
  }

  const placements = {};
  for (const [deviceId, placement] of Object.entries(layout.placements)) {
    if (!placement || typeof placement.parentId !== "string" ||
        !Number.isFinite(placement.x) || !Number.isFinite(placement.y)) {
      throw new Error(`Physical placement "${deviceId}" must have a parent region and finite coordinates.`);
    }
    const parent = regions.get(placement.parentId);
    if (!parent) {
      throw new Error(`Physical placement "${deviceId}" references unknown region "${placement.parentId}".`);
    }
    if (Math.abs(placement.x) > parent.width / 2 || Math.abs(placement.y) > parent.height / 2) {
      throw new Error(`Physical placement "${deviceId}" is outside its parent region.`);
    }
    placements[deviceId] = {
      ...placement,
      center: {
        x: parent.center.x + placement.x,
        y: parent.center.y + placement.y
      }
    };
  }

  return { ...layout, regions: [...regions.values()], resolvedPlacements: placements };
}
