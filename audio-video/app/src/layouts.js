export const logicalCanvas = { width: 1740, height: 1056 };
export const logicalFlowDirections = ["left-to-right", "top-to-bottom"];
export const LOGICAL_LANES = [
  { id: "video", label: "Video" },
  { id: "stream", label: "Network & Stream" },
  { id: "audio", label: "Audio" }
];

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

export function classifyLogicalLanes(devices, connections = []) {
  const entityList = Array.isArray(devices)
    ? devices.filter((device) => device && typeof device.id === "string")
    : [];
  const domainsById = new Map(entityList.map((entity) => [entity.id, new Set()]));
  for (const connection of Array.isArray(connections) ? connections : []) {
    if (!connection || typeof connection.from !== "string" || typeof connection.to !== "string") continue;
    const domains = Array.isArray(connection.domains) ? connection.domains : [];
    for (const id of [endpointDeviceId(connection.from), endpointDeviceId(connection.to)]) {
      const bucket = domainsById.get(id);
      if (!bucket) continue;
      for (const domain of domains) bucket.add(domain);
    }
  }

  for (const entity of entityList) {
    if (!entity.hostDeviceId) continue;
    const hostDomains = domainsById.get(entity.hostDeviceId);
    const appDomains = domainsById.get(entity.id);
    if (hostDomains && hostDomains.size === 0 && appDomains) {
      for (const domain of appDomains) hostDomains.add(domain);
    }
  }

  const laneById = new Map();
  for (const entity of entityList) {
    const domains = domainsById.get(entity.id) ?? new Set();
    const hasVideo = domains.has("video");
    const hasAudio = domains.has("audio");
    const hasStream = domains.has("stream");
    if (
      entity.category === "network" ||
      entity.entityType === "service" ||
      hasStream ||
      (hasVideo && hasAudio)
    ) {
      laneById.set(entity.id, "stream");
    } else if (hasVideo) {
      laneById.set(entity.id, "video");
    } else if (hasAudio) {
      laneById.set(entity.id, "audio");
    } else {
      const protocols = (entity.ports ?? []).map((port) => String(port.protocol ?? "").toLowerCase());
      if (protocols.some((p) => p.includes("sdi") || p.includes("hdmi") || p.includes("video"))) {
        laneById.set(entity.id, "video");
      } else if (protocols.some((p) => p.includes("audio") || p.includes("speaker") || p.includes("dante"))) {
        laneById.set(entity.id, "audio");
      } else {
        laneById.set(entity.id, "stream");
      }
    }
  }
  return laneById;
}

function logicalAxisPosition(rank, layerCount, axisLength) {
  if (layerCount <= 1) return axisLength / 2;
  const margin = 120;
  return margin + rank * (axisLength - margin * 2) / (layerCount - 1);
}

export function createLogicalPositions(devices, connections = [], flowDirection = "left-to-right") {
  const canvas = getLogicalCanvas(flowDirection);
  const horizontal = flowDirection === "left-to-right";
  const flowLength = horizontal ? canvas.width : canvas.height;
  const crossLength = horizontal ? canvas.height : canvas.width;
  const entityList = devices.filter((device) => device && typeof device.id === "string");
  const ranks = getLogicalRanks(entityList, connections);
  const edges = getSignalEdges(entityList, connections);
  const connectedIds = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
  for (const entity of entityList) {
    if (entity.hostDeviceId && !connectedIds.has(entity.hostDeviceId) && ranks.has(entity.id)) {
      ranks.set(entity.hostDeviceId, ranks.get(entity.id));
    }
  }
  const layerCount = Math.max(0, ...ranks.values()) + 1;
  const laneById = classifyLogicalLanes(entityList, connections);
  const laneOrder = LOGICAL_LANES.map((lane) => lane.id);
  const activeLanes = laneOrder.filter((laneId) => entityList.some((entity) => laneById.get(entity.id) === laneId));
  const laneCount = Math.max(1, activeLanes.length);
  const outerPad = 14;
  const laneGap = 12;
  const laneSpan = (crossLength - outerPad * 2 - laneGap * (laneCount - 1)) / laneCount;
  const laneBounds = new Map(activeLanes.map((laneId, index) => {
    const start = outerPad + index * (laneSpan + laneGap);
    return [laneId, { start, end: start + laneSpan, mid: start + laneSpan / 2 }];
  }));

  const byRank = new Map();
  for (const device of entityList) {
    const rank = ranks.get(device.id);
    if (!byRank.has(rank)) byRank.set(rank, []);
    byRank.get(rank).push(device);
  }

  const positions = {};
  const minCenter = 112;
  const maxCenter = crossLength - 112;
  const minGap = 200;

  for (const [rank, rankDevices] of byRank) {
    const flowPosition = logicalAxisPosition(rank, layerCount, flowLength);
    const laneRankIndex = (device) => Math.max(0, activeLanes.indexOf(laneById.get(device.id)));
    const isHostInRank = (device) => rankDevices.some((candidate) => candidate.hostDeviceId === device.id);
    const isConnectedInRank = (device) => connectedIds.has(device.id);
    const ordered = [...rankDevices].sort((a, b) => {
      const laneDiff = laneRankIndex(a) - laneRankIndex(b);
      if (laneDiff !== 0) return laneDiff;
      const connectedDiff = (isConnectedInRank(a) ? 1 : 0) - (isConnectedInRank(b) ? 1 : 0);
      if (connectedDiff !== 0) return connectedDiff;
      const hostDiff = (isHostInRank(a) ? 0 : 1) - (isHostInRank(b) ? 0 : 1);
      if (hostDiff !== 0) return hostDiff;
      return 0;
    });

    const byLaneInRank = new Map();
    for (const device of ordered) {
      const laneId = laneById.get(device.id);
      if (!byLaneInRank.has(laneId)) byLaneInRank.set(laneId, []);
      byLaneInRank.get(laneId).push(device);
    }

    const targets = [];
    for (const [laneId, laneDevices] of byLaneInRank) {
      const band = laneBounds.get(laneId) ?? { start: outerPad, end: crossLength - outerPad, mid: crossLength / 2 };
      const count = laneDevices.length;
      const spacing = count > 1 ? Math.max(minGap, Math.min(220, (band.end - band.start - 110) / (count - 1))) : 0;
      laneDevices.forEach((device, index) => {
        const raw = band.mid + (index - (count - 1) / 2) * spacing;
        targets.push({ device, pos: Math.min(maxCenter, Math.max(minCenter, raw)) });
      });
    }

    for (let i = 1; i < targets.length; i += 1) {
      if (targets[i].pos - targets[i - 1].pos < minGap) {
        targets[i].pos = targets[i - 1].pos + minGap;
      }
    }
    if (targets.length && targets.at(-1).pos > maxCenter) {
      targets.at(-1).pos = maxCenter;
      for (let i = targets.length - 2; i >= 0; i -= 1) {
        if (targets[i + 1].pos - targets[i].pos < minGap) {
          targets[i].pos = targets[i + 1].pos - minGap;
        }
      }
    }

    for (const { device, pos } of targets) {
      positions[device.id] = horizontal
        ? { x: flowPosition, y: Math.round(pos) }
        : { x: Math.round(pos), y: flowPosition };
    }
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
