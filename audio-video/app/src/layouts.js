import { getLogicalHubBox } from "./logical-submodules.js";

export const logicalCanvas = { width: 1920, height: 1050 };
export const logicalCanvasTopToBottom = { width: 1980, height: 1180 };
const LEGACY_LOGICAL_CANVASES = {
  "left-to-right": [
    { width: 1840, height: 1000 },
    { width: 1920, height: 1440 }
  ],
  "top-to-bottom": [
    { width: 1920, height: 1120 },
    { width: 1440, height: 1920 }
  ]
};
export const logicalFlowDirections = ["left-to-right", "top-to-bottom"];
export const LOGICAL_LANES = [
  { id: "video", label: "Video" },
  { id: "stream", label: "Stream" },
  { id: "audio", label: "Audio" }
];

export function getLogicalNodeBox(entity, hostedCount = 0) {
  if (entity?.entityType === "device" && entity?.category === "converter") {
    return { width: 32, height: 32 };
  }
  const hubBox = getLogicalHubBox(entity, hostedCount);
  if (hubBox) return hubBox;
  if (hostedCount > 0) {
    return { width: 228, height: 74 + hostedCount * 66 };
  }
  return { width: 228, height: 98 };
}

export function getLogicalUnitMap(devices) {
  const entityList = Array.isArray(devices)
    ? devices.filter((device) => device && typeof device.id === "string")
    : [];
  const entityIds = new Set(entityList.map((entity) => entity.id));
  const unitById = new Map();
  for (const entity of entityList) {
    unitById.set(
      entity.id,
      entity.hostDeviceId && entityIds.has(entity.hostDeviceId) ? entity.hostDeviceId : entity.id
    );
  }
  return unitById;
}

export function getLogicalCanvas(flowDirection = "left-to-right") {
  if (!logicalFlowDirections.includes(flowDirection)) {
    throw new Error(`Unsupported logical flow direction "${flowDirection}".`);
  }
  return flowDirection === "top-to-bottom" ? logicalCanvasTopToBottom : logicalCanvas;
}

export function transposeLogicalPositions(
  positions,
  fromDirection = "left-to-right",
  toDirection = fromDirection === "left-to-right" ? "top-to-bottom" : "left-to-right"
) {
  if (!positions || typeof positions !== "object") return {};
  if (fromDirection === toDirection) return structuredClone(positions);
  const fromCanvas = getLogicalCanvas(fromDirection);
  const toCanvas = getLogicalCanvas(toDirection);
  const scaleX = toCanvas.width / fromCanvas.height;
  const scaleY = toCanvas.height / fromCanvas.width;
  return Object.fromEntries(
    Object.entries(positions).map(([id, pos]) => [
      id,
      {
        x: Math.round(pos.y * scaleX),
        y: Math.round(pos.x * scaleY)
      }
    ])
  );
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
  const unitById = getLogicalUnitMap(devices);
  return (Array.isArray(connections) ? connections : []).flatMap((connection) => {
    if (!connection || typeof connection.from !== "string" || typeof connection.to !== "string") return [];
    const fromId = endpointDeviceId(connection.from);
    const toId = endpointDeviceId(connection.to);
    if (!unitById.has(fromId) || !unitById.has(toId)) return [];
    return [{ id: connection.id, from: unitById.get(fromId), to: unitById.get(toId) }];
  });
}

export function getLogicalLoopConnectionIds(devices, connections) {
  const unitById = getLogicalUnitMap(devices);
  const nodeIds = [...new Set(unitById.values())];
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
  const unitById = getLogicalUnitMap(devices);
  const nodeIds = [...new Set(unitById.values())];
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
  const hasIncoming = new Set();
  for (const [, destinations] of componentEdges) {
    for (const dest of destinations) hasIncoming.add(dest);
  }
  const queue = [...indegree].filter(([, degree]) => degree === 0).map(([id]) => id);
  while (queue.length) {
    const source = queue.shift();
    for (const destination of componentEdges.get(source)) {
      ranks.set(destination, Math.max(ranks.get(destination), ranks.get(source) + 1));
      indegree.set(destination, indegree.get(destination) - 1);
      if (indegree.get(destination) === 0) queue.push(destination);
    }
  }

  // Pull direct leaf sources right next to their downstream consumer when they skip intermediate layers
  for (const [compIndex, destinations] of componentEdges) {
    if (hasIncoming.has(compIndex) || destinations.size === 0) continue;
    const minDestRank = Math.min(...[...destinations].map((dest) => ranks.get(dest)));
    if (minDestRank >= 2) {
      ranks.set(compIndex, minDestRank - 1);
    }
  }

  return new Map([...unitById.entries()].map(([id, unitId]) => [id, ranks.get(componentById.get(unitId))]));
}

export function classifyLogicalLanes(devices, connections = []) {
  const entityList = Array.isArray(devices)
    ? devices.filter((device) => device && typeof device.id === "string")
    : [];
  const unitById = getLogicalUnitMap(entityList);
  const domainsByUnit = new Map([...new Set(unitById.values())].map((unitId) => [unitId, new Set()]));
  const audioOnlyUnits = new Set();
  for (const connection of Array.isArray(connections) ? connections : []) {
    if (!connection || typeof connection.from !== "string" || typeof connection.to !== "string") continue;
    const domains = Array.isArray(connection.domains) ? connection.domains : [];
    const isAudioOnlyConn = domains.includes("audio") && !domains.includes("video");
    for (const rawId of [endpointDeviceId(connection.from), endpointDeviceId(connection.to)]) {
      const unitId = unitById.get(rawId);
      const bucket = domainsByUnit.get(unitId);
      if (!bucket) continue;
      for (const domain of domains) bucket.add(domain);
      if (isAudioOnlyConn) audioOnlyUnits.add(unitId);
    }
  }

  const entityById = new Map(entityList.map((entity) => [entity.id, entity]));
  const laneByUnit = new Map();
  for (const unitId of domainsByUnit.keys()) {
    const entity = entityById.get(unitId);
    const domains = domainsByUnit.get(unitId) ?? new Set();
    const hasVideo = domains.has("video");
    const hasAudio = domains.has("audio");
    const protocols = (entity?.ports ?? []).map((port) => String(port.protocol ?? "").toLowerCase());
    const hasRtmp = protocols.some((p) => p.includes("rtmp"));
    if (
      entity?.category === "network_switch" ||
      entity?.entityType === "service" ||
      hasRtmp ||
      (hasVideo && audioOnlyUnits.has(unitId))
    ) {
      laneByUnit.set(unitId, "stream");
    } else if (hasVideo) {
      laneByUnit.set(unitId, "video");
    } else if (hasAudio) {
      laneByUnit.set(unitId, "audio");
    } else {
      if (
        entity?.category === "camera" ||
        protocols.some((p) => p.includes("sdi") || p.includes("hdmi") || p.includes("video"))
      ) {
        laneByUnit.set(unitId, "video");
      } else if (protocols.some((p) => p.includes("audio") || p.includes("speaker") || p.includes("dante"))) {
        laneByUnit.set(unitId, "audio");
      } else {
        laneByUnit.set(unitId, "stream");
      }
    }
  }
  // Video units whose outgoing signal paths exclusively feed the stream lane (e.g. livestream cameras/switchers)
  // join the stream swimlane so livestream video sources align cleanly with OBS Studio.
  const outgoingUnits = new Map([...domainsByUnit.keys()].map((unitId) => [unitId, new Set()]));
  for (const connection of Array.isArray(connections) ? connections : []) {
    if (!connection || typeof connection.from !== "string" || typeof connection.to !== "string") continue;
    const fromUnit = unitById.get(endpointDeviceId(connection.from));
    const toUnit = unitById.get(endpointDeviceId(connection.to));
    if (fromUnit && toUnit && fromUnit !== toUnit) {
      outgoingUnits.get(fromUnit)?.add(toUnit);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [unitId, lane] of laneByUnit) {
      if (lane !== "video") continue;
      const targets = outgoingUnits.get(unitId);
      if (targets?.size && [...targets].every((targetId) => laneByUnit.get(targetId) === "stream")) {
        laneByUnit.set(unitId, "stream");
        changed = true;
      }
    }
  }

  return new Map(entityList.map((entity) => [entity.id, laneByUnit.get(unitById.get(entity.id))]));
}

function logicalAxisPosition(rank, layerCount, axisLength, margin = 124) {
  if (layerCount <= 1) return axisLength / 2;
  return margin + rank * (axisLength - margin * 2) / (layerCount - 1);
}

export function createLogicalPositions(devices, connections = [], flowDirection = "left-to-right") {
  const canvas = getLogicalCanvas(flowDirection);
  const horizontal = flowDirection === "left-to-right";
  const flowLength = horizontal ? canvas.width : canvas.height;
  const crossLength = horizontal ? canvas.height : canvas.width;
  const entityList = devices.filter((device) => device && typeof device.id === "string");
  const unitById = getLogicalUnitMap(entityList);
  const topLevelUnits = entityList.filter((entity) => unitById.get(entity.id) === entity.id);
  const hostedCounts = new Map();
  for (const entity of entityList) {
    const unitId = unitById.get(entity.id);
    if (unitId && unitId !== entity.id) {
      hostedCounts.set(unitId, (hostedCounts.get(unitId) ?? 0) + 1);
    }
  }
  const ranks = getLogicalRanks(entityList, connections);
  const edges = getSignalEdges(entityList, connections);
  const connectedUnitIds = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
  const layerCount = Math.max(0, ...ranks.values()) + 1;
  const laneById = classifyLogicalLanes(entityList, connections);
  const laneOrder = LOGICAL_LANES.map((lane) => lane.id);
  const activeLanes = laneOrder.filter((laneId) => topLevelUnits.some((entity) => laneById.get(entity.id) === laneId));
  const laneCount = Math.max(1, activeLanes.length);
  const outerPad = 12;
  const laneGap = 14;
  const minGap = horizontal ? 126 : 250;
  const maxSpacing = horizontal ? 142 : 268;
  const flowMargin = horizontal ? 128 : 112;
  const minCenter = horizontal ? 72 : 148;
  const maxCenter = crossLength - minCenter;
  const byRank = new Map();
  const disconnectedUnits = [];
  for (const device of topLevelUnits) {
    if (!connectedUnitIds.has(device.id)) {
      disconnectedUnits.push(device);
      continue;
    }
    const rank = ranks.get(device.id);
    if (!byRank.has(rank)) byRank.set(rank, []);
    byRank.get(rank).push(device);
  }
  // Place disconnected devices (e.g. inline converters, off-diagram transport/power/control gear) in ranks
  // with zero connected units in the same swimlane so off-diagram entries never push active cards off-rail.
  const sortedDisconnected = [...disconnectedUnits].sort((a, b) => {
    const aConv = a.category === "converter" ? 1 : 0;
    const bConv = b.category === "converter" ? 1 : 0;
    return aConv - bConv;
  });
  for (const device of sortedDisconnected) {
    const deviceLane = laneById.get(device.id);
    let bestRank = 0;
    let bestConnectedInLane = Infinity;
    let bestFullCardsInLane = Infinity;
    let bestSameLaneCount = Infinity;
    let bestTotalCount = Infinity;
    for (let r = 0; r < layerCount; r += 1) {
      const rankList = byRank.get(r) ?? [];
      const sameLane = rankList.filter((item) => laneById.get(item.id) === deviceLane);
      const connectedInLane = sameLane.filter((item) => connectedUnitIds.has(item.id)).length;
      const fullCardsInLane = sameLane.filter((item) => item.category !== "converter").length;
      const sameLaneCount = sameLane.length;
      const totalCount = rankList.length;
      if (
        connectedInLane < bestConnectedInLane ||
        (connectedInLane === bestConnectedInLane && fullCardsInLane < bestFullCardsInLane) ||
        (connectedInLane === bestConnectedInLane && fullCardsInLane === bestFullCardsInLane && sameLaneCount < bestSameLaneCount) ||
        (connectedInLane === bestConnectedInLane && fullCardsInLane === bestFullCardsInLane && sameLaneCount === bestSameLaneCount && totalCount < bestTotalCount)
      ) {
        bestConnectedInLane = connectedInLane;
        bestFullCardsInLane = fullCardsInLane;
        bestSameLaneCount = sameLaneCount;
        bestTotalCount = totalCount;
        bestRank = r;
      }
    }
    if (!byRank.has(bestRank)) byRank.set(bestRank, []);
    byRank.get(bestRank).push(device);
  }

  // Size each swimlane proportionally to its actual required cross-axis span (accounting for taller host cards)
  const laneWeights = new Map(activeLanes.map((laneId) => {
    let requiredSpan = horizontal ? 124 : 256;
    for (const rankDevices of byRank.values()) {
      const laneRankDevices = rankDevices.filter((device) =>
        laneById.get(device.id) === laneId && connectedUnitIds.has(device.id)
      );
      if (!laneRankDevices.length) continue;
      let span;
      if (laneRankDevices.length === 1) {
        const box = getLogicalNodeBox(laneRankDevices[0], hostedCounts.get(laneRankDevices[0].id) ?? 0);
        span = (horizontal ? box.height : box.width) + (horizontal ? 32 : 28);
      } else {
        const itemSpans = laneRankDevices.map((d) => {
          const box = getLogicalNodeBox(d, hostedCounts.get(d.id) ?? 0);
          return horizontal ? box.height : box.width;
        });
        const gapBetween = horizontal ? 28 : 22;
        span = itemSpans.reduce((acc, s) => acc + s, 0) + gapBetween * (laneRankDevices.length - 1) + (horizontal ? 32 : 28);
      }
      if (span > requiredSpan) requiredSpan = span;
    }
    return [laneId, requiredSpan];
  }));
  const totalWeight = [...laneWeights.values()].reduce((sum, weight) => sum + weight, 0) || 1;
  const availableCross = crossLength - outerPad * 2 - laneGap * (laneCount - 1);
  const laneBounds = new Map();
  let cursor = outerPad;
  for (const laneId of activeLanes) {
    const span = availableCross * ((laneWeights.get(laneId) ?? 1) / totalWeight);
    laneBounds.set(laneId, { start: cursor, end: cursor + span, mid: cursor + span / 2 });
    cursor += span + laneGap;
  }

  const positions = {};

  for (const [rank, rankDevices] of byRank) {
    const flowPosition = Math.round(logicalAxisPosition(rank, layerCount, flowLength, flowMargin));
    const laneRankIndex = (device) => Math.max(0, activeLanes.indexOf(laneById.get(device.id)));
    const ordered = [...rankDevices].sort((a, b) => {
      const laneDiff = laneRankIndex(a) - laneRankIndex(b);
      if (laneDiff !== 0) return laneDiff;
      return (connectedUnitIds.has(a.id) ? 0 : 1) - (connectedUnitIds.has(b.id) ? 0 : 1);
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
      const cardSpan = horizontal ? 98 : 228;
      const spacing = count > 1
        ? Math.max(minGap, Math.min(maxSpacing, (band.end - band.start - cardSpan - 24) / (count - 1)))
        : 0;
      laneDevices.forEach((device, index) => {
        const raw = band.mid + (index - (count - 1) / 2) * spacing;
        targets.push({ device, pos: Math.min(maxCenter, Math.max(minCenter, raw)) });
      });
    }

    const requiredPairGap = (a, b) => {
      const boxA = getLogicalNodeBox(a, hostedCounts.get(a.id) ?? 0);
      const boxB = getLogicalNodeBox(b, hostedCounts.get(b.id) ?? 0);
      const spanA = horizontal ? boxA.height : boxA.width;
      const spanB = horizontal ? boxB.height : boxB.width;
      const sameLane = laneById.get(a.id) === laneById.get(b.id);
      const pad = sameLane ? (horizontal ? 24 : 20) : (horizontal ? 42 : 34);
      return Math.max(minGap, (spanA + spanB) / 2 + pad);
    };

    for (let i = 1; i < targets.length; i += 1) {
      const pairGap = requiredPairGap(targets[i - 1].device, targets[i].device);
      if (targets[i].pos - targets[i - 1].pos < pairGap) {
        targets[i].pos = targets[i - 1].pos + pairGap;
      }
    }
    if (targets.length && targets.at(-1).pos > maxCenter) {
      targets.at(-1).pos = maxCenter;
      for (let i = targets.length - 2; i >= 0; i -= 1) {
        const pairGap = requiredPairGap(targets[i].device, targets[i + 1].device);
        if (targets[i + 1].pos - targets[i].pos < pairGap) {
          targets[i].pos = targets[i + 1].pos - pairGap;
        }
      }
    }

    for (const { device, pos } of targets) {
      positions[device.id] = horizontal
        ? { x: flowPosition, y: Math.round(pos) }
        : { x: Math.round(pos), y: flowPosition };
    }
  }

  for (const entity of entityList) {
    const unitId = unitById.get(entity.id);
    if (unitId !== entity.id && positions[unitId]) {
      positions[entity.id] = { ...positions[unitId] };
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
  const flowKey = validFlowDirection ? flowDirection : "left-to-right";
  const canvas = getLogicalCanvas(flowKey);
  const allowedCanvases = [canvas, ...(LEGACY_LOGICAL_CANVASES[flowKey] ?? [])];
  if (layout.siteId !== siteId) errors.push("/siteId: logical layout has a different site ID");
  if (!Number.isFinite(layout.canvas?.width) || layout.canvas.width <= 0 ||
      !Number.isFinite(layout.canvas?.height) || layout.canvas.height <= 0) {
    errors.push("/canvas: width and height must be positive numbers");
  } else if (!allowedCanvases.some((c) => c.width === layout.canvas.width && c.height === layout.canvas.height)) {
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
  const unitById = getLogicalUnitMap(devices);
  const loopConnectionIds = getLogicalLoopConnectionIds(devices, validConnections);
  for (const connection of validConnections) {
    if (loopConnectionIds.has(connection.id)) continue;
    const sourceId = unitById.get(endpointDeviceId(connection.from)) ?? endpointDeviceId(connection.from);
    const destinationId = unitById.get(endpointDeviceId(connection.to)) ?? endpointDeviceId(connection.to);
    const source = layout.positions?.[sourceId];
    const destination = layout.positions?.[destinationId];
    const axis = flowDirection === "top-to-bottom" ? "y" : "x";
    // Control lines are not signal flow, so a controller may share a column with the device it controls.
    const isControl = String(connection.protocol ?? "").startsWith("Serial");
    const backwards = source && destination && (isControl
      ? source[axis] > destination[axis]
      : source[axis] >= destination[axis]);
    if (backwards) {
      errors.push(`/connections/${connection.id}: logical signal flow must follow the selected direction`);
    }
  }
  return errors;
}

export const PASSIVE_OBJECT_SHAPES = ["rect", "ellipse", "piano", "drums"];
export const PASSIVE_OBJECT_PRESETS = [
  { id: "grand_piano", label: "Grand Piano", shape: "piano", width: 5, height: 6 },
  { id: "upright_piano", label: "Upright / Digital Piano", shape: "rect", width: 5, height: 2 },
  { id: "drum_set", label: "Drum Set", shape: "drums", width: 6, height: 5 },
  { id: "pulpit", label: "Pulpit / Lectern", shape: "rect", width: 3, height: 2 },
  { id: "choir", label: "Choir / Risers", shape: "rect", width: 12, height: 6 },
  { id: "custom", label: "Custom object", shape: "rect", width: 4, height: 3 }
];

export function getRotatedBounds(width, height, rotation = 0) {
  const rad = ((Number(rotation) || 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  return {
    width: width * cos + height * sin,
    height: width * sin + height * cos
  };
}

export function resolvePhysicalLayout(layout) {
  if (!layout || typeof layout !== "object" || Array.isArray(layout)) {
    throw new Error("Physical layout must be an object.");
  }
  if (!Number.isFinite(layout.canvas?.width) || layout.canvas.width <= 0 ||
      !Number.isFinite(layout.canvas?.height) || layout.canvas.height <= 0) {
    throw new Error("Physical layout canvas width and height must be positive numbers.");
  }
  if (!Array.isArray(layout.zones)) {
    throw new Error("Physical layout zones must be an array.");
  }
  if (layout.passiveObjects !== undefined && !Array.isArray(layout.passiveObjects)) {
    throw new Error("Physical layout passiveObjects must be an array.");
  }
  if (!Array.isArray(layout.placements)) {
    throw new Error("Physical layout placements must be an array.");
  }

  const zones = new Map();
  const pending = new Map();
  for (const [index, zone] of layout.zones.entries()) {
    if (!zone || typeof zone.id !== "string" || !zone.id.trim()) {
      throw new Error(`Physical layout zone at index ${index} must have a non-empty ID.`);
    }
    if (zone.id === "canvas") {
      throw new Error('Physical layout zone ID "canvas" is reserved.');
    }
    if (pending.has(zone.id)) {
      throw new Error(`Physical layout contains duplicate zone ID "${zone.id}".`);
    }
    if (typeof zone.label !== "string" || !zone.label.trim()) {
      throw new Error(`Physical layout zone "${zone.id}" must have a non-empty label.`);
    }
    if (typeof zone.parentId !== "string" || !zone.parentId) {
      throw new Error(`Physical layout zone "${zone.id}" must have a parent ID.`);
    }
    if (!Number.isFinite(zone.x) || !Number.isFinite(zone.y)) {
      throw new Error(`Physical layout zone "${zone.id}" must have finite parent-relative coordinates.`);
    }
    if (!Number.isFinite(zone.width) || zone.width <= 0 ||
        !Number.isFinite(zone.height) || zone.height <= 0) {
      throw new Error(`Physical layout zone "${zone.id}" must have positive width and height.`);
    }
    pending.set(zone.id, zone);
  }
  const canvas = layout.canvas;

  while (pending.size) {
    let resolvedOne = false;
    for (const [id, zone] of pending) {
      const parent = zone.parentId === "canvas"
        ? { x: 0, y: 0, width: canvas.width, height: canvas.height }
        : zones.get(zone.parentId);
      if (!parent) continue;

      const fits =
        Math.abs(zone.x) + zone.width / 2 <= parent.width / 2 + 0.001 &&
        Math.abs(zone.y) + zone.height / 2 <= parent.height / 2 + 0.001;
      if (!fits) {
        throw new Error(`Physical layout zone "${id}" extends outside its parent.`);
      }

      zones.set(id, {
        ...zone,
        center: {
          x: (parent.center?.x ?? 0) + zone.x,
          y: (parent.center?.y ?? 0) + zone.y
        }
      });
      pending.delete(id);
      resolvedOne = true;
    }
    if (!resolvedOne) {
      throw new Error("Physical layout has an unknown parent or circular zone nesting.");
    }
  }

  const passiveObjects = [];
  const passiveObjectIds = new Set();
  for (const [index, item] of (layout.passiveObjects ?? []).entries()) {
    if (!item || typeof item.id !== "string" || !item.id.trim()) {
      throw new Error(`Passive object at index ${index} must have a non-empty ID.`);
    }
    if (passiveObjectIds.has(item.id)) {
      throw new Error(`Physical layout contains duplicate passive object ID "${item.id}".`);
    }
    passiveObjectIds.add(item.id);
    if (typeof item.label !== "string" || !item.label.trim()) {
      throw new Error(`Passive object "${item.id}" must have a non-empty label.`);
    }
    if (typeof item.parentId !== "string" || !item.parentId) {
      throw new Error(`Passive object "${item.id}" must have a parent zone.`);
    }
    const parent = zones.get(item.parentId);
    if (!parent) {
      throw new Error(`Passive object "${item.id}" references unknown zone "${item.parentId}".`);
    }
    if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) {
      throw new Error(`Passive object "${item.id}" must have finite parent-relative coordinates.`);
    }
    if (!Number.isFinite(item.width) || item.width <= 0 ||
        !Number.isFinite(item.height) || item.height <= 0) {
      throw new Error(`Passive object "${item.id}" must have positive width and height.`);
    }
    const shape = item.shape ?? "rect";
    if (!PASSIVE_OBJECT_SHAPES.includes(shape)) {
      throw new Error(`Passive object "${item.id}" has unsupported shape "${shape}".`);
    }
    const rotation = item.rotation ?? 0;
    if (!Number.isFinite(rotation)) {
      throw new Error(`Passive object "${item.id}" must have a finite rotation angle.`);
    }
    const bounds = getRotatedBounds(item.width, item.height, rotation);
    const fits =
      Math.abs(item.x) + bounds.width / 2 <= parent.width / 2 + 0.001 &&
      Math.abs(item.y) + bounds.height / 2 <= parent.height / 2 + 0.001;
    if (!fits) {
      throw new Error(`Passive object "${item.id}" extends outside its parent zone.`);
    }
    passiveObjects.push({
      ...item,
      shape,
      rotation,
      center: {
        x: parent.center.x + item.x,
        y: parent.center.y + item.y
      }
    });
  }

  const resolvedPlacements = [];
  const placementsById = new Map();
  const placementsByDeviceId = new Map();
  for (const [index, placement] of layout.placements.entries()) {
    if (!placement || typeof placement !== "object" || Array.isArray(placement)) {
      throw new Error(`Physical placement at index ${index} must be an object.`);
    }
    if (typeof placement.id !== "string" || !placement.id.trim()) {
      throw new Error(`Physical placement at index ${index} must have a non-empty ID.`);
    }
    if (placementsById.has(placement.id)) {
      throw new Error(`Physical layout contains duplicate placement ID "${placement.id}".`);
    }
    if (typeof placement.deviceId !== "string" || !placement.deviceId.trim()) {
      throw new Error(`Physical placement "${placement.id}" must reference a non-empty deviceId.`);
    }
    if (typeof placement.parentId !== "string" || !placement.parentId ||
        !Number.isFinite(placement.x) || !Number.isFinite(placement.y)) {
      throw new Error(`Physical placement "${placement.id}" must have a parent zone and finite coordinates.`);
    }
    if (placement.label !== undefined && typeof placement.label !== "string") {
      throw new Error(`Physical placement "${placement.id}" label must be a string.`);
    }
    if (placement.note !== undefined && typeof placement.note !== "string") {
      throw new Error(`Physical placement "${placement.id}" note must be a string.`);
    }
    const parent = zones.get(placement.parentId);
    if (!parent) {
      throw new Error(`Physical placement "${placement.id}" references unknown zone "${placement.parentId}".`);
    }
    if (Math.abs(placement.x) > parent.width / 2 || Math.abs(placement.y) > parent.height / 2) {
      throw new Error(`Physical placement "${placement.id}" is outside its parent zone.`);
    }
    const resolved = {
      ...placement,
      center: {
        x: parent.center.x + placement.x,
        y: parent.center.y + placement.y
      }
    };
    resolvedPlacements.push(resolved);
    placementsById.set(placement.id, resolved);
    if (!placementsByDeviceId.has(placement.deviceId)) placementsByDeviceId.set(placement.deviceId, []);
    placementsByDeviceId.get(placement.deviceId).push(resolved);
  }

  return {
    ...layout,
    zones: [...zones.values()],
    passiveObjects,
    resolvedPlacements,
    placementsById,
    placementsByDeviceId
  };
}

export function createPlacementId(placements, deviceId) {
  const list = placements ?? [];
  const existing = new Set(list.map((item) => item.id));
  const base = String(deviceId ?? "marker").trim() || "marker";
  const prefix = `${base}_`;
  let maxNumericSuffix = 0;
  let hasForDevice = false;
  for (const item of list) {
    if (item.deviceId === deviceId) hasForDevice = true;
    if (typeof item.id === "string" && item.id.startsWith(prefix)) {
      const tail = item.id.slice(prefix.length);
      if (/^\d+$/.test(tail)) {
        maxNumericSuffix = Math.max(maxNumericSuffix, Number(tail));
      }
    }
  }
  if (!hasForDevice && !existing.has(base) && maxNumericSuffix === 0) return base;
  let suffix = Math.max(2, maxNumericSuffix + 1);
  while (existing.has(`${base}_${suffix}`)) suffix += 1;
  return `${base}_${suffix}`;
}

export function applyZonePlacementUpdates(physicalLayout, updates, newPlacementMetaById = {}) {
  const byId = new Map((physicalLayout.placements ?? []).map((item) => [item.id, item]));
  for (const [placementId, coords] of Object.entries(updates ?? {})) {
    const existing = byId.get(placementId);
    if (existing) {
      existing.parentId = coords.parentId;
      existing.x = coords.x;
      existing.y = coords.y;
    } else {
      const meta = newPlacementMetaById[placementId];
      if (!meta?.deviceId) continue;
      const created = {
        id: placementId,
        deviceId: meta.deviceId,
        parentId: coords.parentId,
        x: coords.x,
        y: coords.y,
        ...(meta.label ? { label: meta.label } : {}),
        ...(meta.note ? { note: meta.note } : {})
      };
      physicalLayout.placements.push(created);
      byId.set(placementId, created);
    }
  }
  return physicalLayout;
}

function roundTenth(value) {
  return Math.round(value * 10) / 10;
}

export function getDescendantZoneIds(zones, zoneId) {
  const descendants = new Set();
  const queue = [zoneId];
  while (queue.length) {
    const current = queue.shift();
    for (const candidate of zones) {
      if (candidate.parentId === current && !descendants.has(candidate.id)) {
        descendants.add(candidate.id);
        queue.push(candidate.id);
      }
    }
  }
  return descendants;
}

export function findContainingPhysicalZone(
  physical,
  worldX,
  worldY,
  { excludeZoneIds = null, minWidth = 0, minHeight = 0 } = {}
) {
  const candidates = physical.zones.filter((zone) => {
    if (excludeZoneIds?.has(zone.id)) return false;
    if (zone.width + 0.001 < minWidth || zone.height + 0.001 < minHeight) return false;
    return (
      Math.abs(worldX - zone.center.x) <= zone.width / 2 + 0.001 &&
      Math.abs(worldY - zone.center.y) <= zone.height / 2 + 0.001
    );
  });
  const depth = (zone) => {
    let value = 0;
    let current = zone;
    while (current.parentId && current.parentId !== "canvas") {
      value += 1;
      current = physical.zones.find((item) => item.id === current.parentId);
      if (!current) break;
    }
    return value;
  };
  return candidates.sort((a, b) => depth(b) - depth(a))[0] ?? null;
}

function clampInsideZone(parent, worldX, worldY, boundWidth, boundHeight) {
  const maxX = Math.max(0, Math.floor((parent.width / 2 - boundWidth / 2 + 1e-6) * 10) / 10);
  const maxY = Math.max(0, Math.floor((parent.height / 2 - boundHeight / 2 + 1e-6) * 10) / 10);
  const rawX = roundTenth(worldX - parent.center.x);
  const rawY = roundTenth(worldY - parent.center.y);
  const x = Math.min(maxX, Math.max(-maxX, rawX));
  const y = Math.min(maxY, Math.max(-maxY, rawY));
  return { x, y, clamped: x !== rawX || y !== rawY };
}

export function computePassiveObjectPlacement(physical, passiveId, worldX, worldY) {
  const item = (physical.passiveObjects ?? []).find((candidate) => candidate.id === passiveId);
  if (!item) return { ok: false, reason: `Passive object "${passiveId}" does not exist.` };
  const bounds = getRotatedBounds(item.width, item.height, item.rotation ?? 0);
  const parent = findContainingPhysicalZone(physical, worldX, worldY, {
    minWidth: bounds.width,
    minHeight: bounds.height
  });
  if (!parent) {
    return {
      ok: false,
      reason: `"${item.label}" (${roundTenth(bounds.width)} × ${roundTenth(bounds.height)} ${physical.coordinateSystem?.units ?? "ft"}) does not fit in any zone at this point.`
    };
  }
  const { x, y, clamped } = clampInsideZone(parent, worldX, worldY, bounds.width, bounds.height);
  return {
    ok: true,
    parentId: parent.id,
    parentLabel: parent.label,
    x,
    y,
    clamped
  };
}

export function computeZoneMovePlacement(physical, zoneId, worldX, worldY) {
  const zone = physical.zones.find((candidate) => candidate.id === zoneId);
  if (!zone) return { ok: false, reason: `Zone "${zoneId}" does not exist.` };
  if (zone.parentId === "canvas") {
    const hasChildren = physical.zones.some((candidate) => candidate.parentId === zoneId);
    const canvas = physical.canvas;
    const isMovableExterior = !hasChildren && (zone.width < canvas.width - 0.5 || zone.height < canvas.height - 0.5);
    if (!isMovableExterior) {
      return { ok: false, reason: `Root zone "${zone.label}" cannot be moved inside another zone.` };
    }
    const canvasBox = { center: { x: 0, y: 0 }, width: canvas.width, height: canvas.height };
    const { x, y, clamped } = clampInsideZone(canvasBox, worldX, worldY, zone.width, zone.height);
    return {
      ok: true,
      parentId: "canvas",
      parentLabel: "Canvas",
      x,
      y,
      clamped
    };
  }
  const excluded = getDescendantZoneIds(physical.zones, zoneId);
  excluded.add(zoneId);
  const parent = findContainingPhysicalZone(physical, worldX, worldY, {
    excludeZoneIds: excluded,
    minWidth: zone.width,
    minHeight: zone.height
  });
  if (!parent) {
    return {
      ok: false,
      reason: `"${zone.label}" (${zone.width} × ${zone.height} ${physical.coordinateSystem?.units ?? "ft"}) does not fit in any containing zone at this point.`
    };
  }
  const { x, y, clamped } = clampInsideZone(parent, worldX, worldY, zone.width, zone.height);
  return {
    ok: true,
    parentId: parent.id,
    parentLabel: parent.label,
    x,
    y,
    clamped
  };
}

export function computeNewZoneDefaults(physical, parentId, rawX = 0, rawY = 0) {
  const parent = parentId === "canvas"
    ? { id: "canvas", center: { x: 0, y: 0 }, width: physical.canvas.width, height: physical.canvas.height }
    : physical.zones.find((zone) => zone.id === parentId) ?? physical.zones[0];
  if (!parent) return { parentId: "auditorium", x: 0, y: 0, width: 6, height: 4 };
  const targetWidth = Math.max(1, roundTenth(Math.min(Math.max(4, parent.width / 4), Math.min(10, parent.width))));
  const targetHeight = Math.max(1, roundTenth(Math.min(Math.max(3, parent.height / 4), Math.min(8, parent.height))));
  const width = Math.min(targetWidth, roundTenth(parent.width));
  const height = Math.min(targetHeight, roundTenth(parent.height));
  const { x, y } = clampInsideZone(parent, parent.center.x + rawX, parent.center.y + rawY, width, height);
  return { parentId: parent.id, x, y, width, height };
}

function chooseBestZoneGrid(width, height, count) {
  const total = Math.max(1, count);
  let best = { cols: 1, rows: total, cell: 0 };
  for (let cols = 1; cols <= total; cols += 1) {
    const rows = Math.ceil(total / cols);
    const cell = Math.min(width / cols, height / rows);
    const preferTie = Math.abs(cell - best.cell) < 1e-6 &&
      ((width >= height && cols > best.cols) || (height > width && rows > best.rows));
    if (cell > best.cell + 1e-6 || preferTie) {
      best = { cols, rows, cell };
    }
  }
  return best;
}

export function getZoneMarkerRadius(zone, countInZone = 1) {
  if (!zone) return 1;
  const { cell } = chooseBestZoneGrid(zone.width, zone.height, Math.max(1, countInZone));
  return Math.round(Math.min(1, Math.max(0.48, cell * 0.42)) * 100) / 100;
}

export function computeTidyZonePlacements(zone, deviceIds) {
  const result = {};
  if (!zone || !deviceIds.length) return result;
  const { cols, rows } = chooseBestZoneGrid(zone.width, zone.height, deviceIds.length);
  const compact = zone.width <= 12 && zone.height <= 8;
  const stepX = compact ? zone.width / cols : Math.min(zone.width / cols, 4.2);
  const stepY = compact ? zone.height / rows : Math.min(zone.height / rows, 3.6);
  const totalHeight = stepY * rows;
  deviceIds.forEach((deviceId, index) => {
    const row = Math.floor(index / cols);
    const col = index % cols;
    const itemsInRow = row === rows - 1 ? deviceIds.length - row * cols : cols;
    const rowWidth = stepX * itemsInRow;
    const x = roundTenth(-rowWidth / 2 + (col + 0.5) * stepX);
    const y = roundTenth(totalHeight / 2 - (row + 0.5) * stepY);
    result[deviceId] = {
      parentId: zone.id,
      x: Math.min(zone.width / 2 - 0.1, Math.max(-(zone.width / 2 - 0.1), x)),
      y: Math.min(zone.height / 2 - 0.1, Math.max(-(zone.height / 2 - 0.1), y))
    };
  });
  return result;
}

export function computeZoneDevicePlacements(
  physical,
  zoneId,
  placementIdsToPlace,
  { preferredPoint = null } = {}
) {
  const zone = physical.zones.find((item) => item.id === zoneId);
  if (!zone || !placementIdsToPlace.length) return {};
  const placingSet = new Set(placementIdsToPlace);
  const existingEntries = (physical.placements ?? [])
    .filter((placement) => placement.parentId === zoneId && !placingSet.has(placement.id));
  const existingIds = existingEntries.map((placement) => placement.id);
  const allIds = [...existingIds, ...placementIdsToPlace];
  const radius = getZoneMarkerRadius(zone, allIds.length);
  const minDist = radius * 2.15;
  const padX = Math.min(radius, Math.max(0.1, zone.width / 2 - 0.1));
  const padY = Math.min(radius, Math.max(0.1, zone.height / 2 - 0.1));
  const safeMaxX = Math.max(0, Math.floor((zone.width / 2 - padX + 1e-6) * 10) / 10);
  const safeMaxY = Math.max(0, Math.floor((zone.height / 2 - padY + 1e-6) * 10) / 10);
  const clampPoint = (x, y) => ({
    x: Math.min(safeMaxX, Math.max(-safeMaxX, roundTenth(x))),
    y: Math.min(safeMaxY, Math.max(-safeMaxY, roundTenth(y)))
  });

  const occupied = existingEntries.map((placement) => ({ x: placement.x, y: placement.y }));
  const isClear = (pt, points) => points.every((other) => Math.hypot(pt.x - other.x, pt.y - other.y) >= minDist);

  // Compact racks/benches stay cleanest when multi-device additions auto-arrange into a tidy grid
  const compact = zone.width <= 12 && zone.height <= 8;
  if (compact && (!preferredPoint || placementIdsToPlace.length > 1)) {
    return computeTidyZonePlacements(zone, allIds);
  }

  const anchor = preferredPoint ? clampPoint(preferredPoint.x, preferredPoint.y) : { x: 0, y: 0 };

  // Single click placement at a clear spot preserves exact user-clicked coordinates
  if (preferredPoint && placementIdsToPlace.length === 1 && isClear(anchor, occupied)) {
    return { [placementIdsToPlace[0]]: { parentId: zoneId, x: anchor.x, y: anchor.y } };
  }

  // Generate candidate non-overlapping points inside the zone sorted by proximity to anchor
  const step = Math.max(1.2, roundTenth(minDist));
  const candidates = [];
  if (preferredPoint) candidates.push(anchor);
  const cols = Math.max(1, Math.floor((safeMaxX * 2) / step) + 1);
  const rows = Math.max(1, Math.floor((safeMaxY * 2) / step) + 1);
  for (let r = 0; r < rows; r += 1) {
    const y = rows === 1 ? 0 : roundTenth(safeMaxY - (r * (safeMaxY * 2)) / (rows - 1));
    for (let c = 0; c < cols; c += 1) {
      const x = cols === 1 ? 0 : roundTenth(-safeMaxX + (c * (safeMaxX * 2)) / (cols - 1));
      candidates.push({ x, y });
    }
  }
  // Also include tidy grid slots as candidates
  for (const pt of Object.values(computeTidyZonePlacements(zone, allIds))) {
    candidates.push({ x: pt.x, y: pt.y });
  }
  candidates.sort((a, b) => Math.hypot(a.x - anchor.x, a.y - anchor.y) - Math.hypot(b.x - anchor.x, b.y - anchor.y));

  const assigned = {};
  const used = [...occupied];
  let allFound = true;
  for (const placementId of placementIdsToPlace) {
    const open = candidates.find((pt) => isClear(pt, used));
    if (!open) {
      allFound = false;
      break;
    }
    assigned[placementId] = { parentId: zoneId, x: open.x, y: open.y };
    used.push(open);
  }
  if (allFound) return assigned;

  // Fallback when existing markers leave no open pocket: neatly tidy all markers in this zone
  return computeTidyZonePlacements(zone, allIds);
}

function compactWireProtocol(protocol) {
  const raw = String(protocol ?? "").trim();
  const ipMatch = raw.match(/^IP \((.+)\)$/i);
  const label = ipMatch ? ipMatch[1] : raw;
  if (/^ndi\b/i.test(label)) return "NDI";
  if (/^dante\b/i.test(label)) return "Dante";
  if (/^analog\b/i.test(label)) return "Analog";
  if (/^usb\b/i.test(label)) return "USB";
  if (/^rf\b/i.test(label)) return "RF";
  if (/speaker|amp/i.test(label)) return "Speaker";
  return label || "Signal";
}

function physicalWireProtocolKey(protocols) {
  const joined = protocols.map((item) => String(item ?? "").toLowerCase()).join(" ");
  if (joined.includes("sdi")) return "sdi";
  if (joined.includes("hdmi")) return "hdmi";
  if (joined.includes("ndi")) return "ndi";
  if (joined.includes("dante")) return "dante";
  if (joined.includes("usb")) return "usb";
  if (joined.includes("rf")) return "rf";
  if (joined.includes("speaker") || joined.includes("amp")) return "speaker";
  if (joined.includes("analog")) return "analog";
  if (joined.includes("rtmp")) return "rtmp";
  return "default";
}

export function resolvePhysicalImmediateWiring(
  setup,
  physical,
  { deviceId = null, placementId = null, activeDomains = null, visibleDeviceIds = null } = {}
) {
  const empty = {
    selectedDeviceId: null,
    selectedPlacementIds: new Set(),
    upstreamDeviceIds: new Set(),
    downstreamDeviceIds: new Set(),
    viaDeviceIds: new Set(),
    links: []
  };
  if (!setup || !physical?.placementsByDeviceId) return empty;

  const anchorPlacement = placementId ? physical.placementsById?.get(placementId) ?? null : null;
  const targetDeviceId = anchorPlacement?.deviceId ?? deviceId;
  if (!targetDeviceId) return empty;
  if (visibleDeviceIds && !visibleDeviceIds.has(targetDeviceId)) return empty;

  const selectedPlacements = anchorPlacement
    ? [anchorPlacement]
    : (physical.placementsByDeviceId.get(targetDeviceId) ?? []);
  if (!selectedPlacements.length) return empty;

  const deviceById = new Map((setup.devices ?? []).map((device) => [device.id, device]));
  const hostByEntityId = new Map((setup.devices ?? []).map((device) => [device.id, device.id]));
  for (const endpoint of setup.softwareEndpoints ?? []) {
    hostByEntityId.set(endpoint.id, endpoint.hostDeviceId ?? null);
  }

  const isPlacedVisible = (id) =>
    Boolean(id && physical.placementsByDeviceId.get(id)?.length && (!visibleDeviceIds || visibleDeviceIds.has(id)));
  const isInlinePassthrough = (id) => {
    const dev = deviceById.get(id);
    if (!dev) return false;
    return String(dev.zone ?? "").toLowerCase() === "inline" ||
      (dev.category === "converter" && !physical.placementsByDeviceId.has(id));
  };

  const domainFilter = activeDomains ? new Set(activeDomains) : null;
  const filteredConnections = (setup.connections ?? []).filter((connection) => {
    if (!connection || typeof connection.from !== "string" || typeof connection.to !== "string") return false;
    if (!domainFilter) return true;
    const domains = Array.isArray(connection.domains) ? connection.domains : [];
    return domains.some((domain) => domainFilter.has(domain));
  });

  const outgoingByNode = new Map();
  const incomingByNode = new Map();
  for (const connection of filteredConnections) {
    const fromHostId = hostByEntityId.get(endpointDeviceId(connection.from)) ?? null;
    const toHostId = hostByEntityId.get(endpointDeviceId(connection.to)) ?? null;
    if (!fromHostId || !toHostId || fromHostId === toHostId) continue;
    const edge = { connection, fromHostId, toHostId };
    if (!outgoingByNode.has(fromHostId)) outgoingByNode.set(fromHostId, []);
    outgoingByNode.get(fromHostId).push(edge);
    if (!incomingByNode.has(toHostId)) incomingByNode.set(toHostId, []);
    incomingByNode.get(toHostId).push(edge);
  }

  const groupMap = new Map();
  function addLinkGroup({ direction, fromDeviceId, toDeviceId, connections, viaDeviceId = null, isViaHop = false }) {
    if (!isPlacedVisible(fromDeviceId) || !isPlacedVisible(toDeviceId) || fromDeviceId === toDeviceId) return;
    const shortProtocols = [];
    for (const conn of connections) {
      const label = compactWireProtocol(conn.protocol);
      if (shortProtocols.at(-1) !== label) shortProtocols.push(label);
    }
    const baseProtocolLabel = shortProtocols.join(" → ");
    const key = `${direction}|${fromDeviceId}|${toDeviceId}|${baseProtocolLabel}|${isViaHop ? "via" : "direct"}`;
    const existing = groupMap.get(key);
    if (existing) {
      existing.count += 1;
      for (const conn of connections) {
        if (!existing.connectionIds.includes(conn.id)) existing.connectionIds.push(conn.id);
      }
      if (viaDeviceId && !existing.viaDeviceIds.includes(viaDeviceId)) existing.viaDeviceIds.push(viaDeviceId);
      return;
    }
    groupMap.set(key, {
      direction,
      fromDeviceId,
      toDeviceId,
      baseProtocolLabel,
      protocolKey: physicalWireProtocolKey(connections.map((conn) => conn.protocol)),
      count: 1,
      connectionIds: connections.map((conn) => conn.id),
      viaDeviceIds: viaDeviceId ? [viaDeviceId] : [],
      isViaHop
    });
  }

  // Immediate upstream (stepping through any Inline passthrough converters)
  function walkUpstream(nodeId, trail, visited) {
    for (const edge of incomingByNode.get(nodeId) ?? []) {
      const nextId = edge.fromHostId;
      if (visited.has(nextId)) continue;
      const nextTrail = [edge.connection, ...trail];
      if (isInlinePassthrough(nextId)) {
        const nextVisited = new Set(visited);
        nextVisited.add(nextId);
        walkUpstream(nextId, nextTrail, nextVisited);
      } else if (nextId !== targetDeviceId && isPlacedVisible(nextId)) {
        const viaId = nextTrail.find((conn) => conn.viaDeviceId)?.viaDeviceId ?? null;
        addLinkGroup({
          direction: "upstream",
          fromDeviceId: nextId,
          toDeviceId: targetDeviceId,
          connections: nextTrail,
          viaDeviceId: viaId
        });
      }
    }
  }

  // Immediate downstream (stepping through any Inline passthrough converters)
  function walkDownstream(nodeId, trail, visited) {
    for (const edge of outgoingByNode.get(nodeId) ?? []) {
      const nextId = edge.toHostId;
      if (visited.has(nextId)) continue;
      const nextTrail = [...trail, edge.connection];
      if (isInlinePassthrough(nextId)) {
        const nextVisited = new Set(visited);
        nextVisited.add(nextId);
        walkDownstream(nextId, nextTrail, nextVisited);
      } else if (nextId !== targetDeviceId && isPlacedVisible(nextId)) {
        const viaId = nextTrail.find((conn) => conn.viaDeviceId)?.viaDeviceId ?? null;
        addLinkGroup({
          direction: "downstream",
          fromDeviceId: targetDeviceId,
          toDeviceId: nextId,
          connections: nextTrail,
          viaDeviceId: viaId
        });
      }
    }
  }

  walkUpstream(targetDeviceId, [], new Set([targetDeviceId]));
  walkDownstream(targetDeviceId, [], new Set([targetDeviceId]));

  // When the selected device itself serves as a viaDeviceId hop (e.g. Dante StageBox return outputs or Network Switch),
  // reveal its physical pass-through peers without duplicating direct links.
  const directPairs = new Set([...groupMap.values()].map((item) => `${item.fromDeviceId}->${item.toDeviceId}`));
  for (const connection of filteredConnections) {
    if (connection.viaDeviceId !== targetDeviceId) continue;
    const fromHostId = hostByEntityId.get(endpointDeviceId(connection.from)) ?? null;
    const toHostId = hostByEntityId.get(endpointDeviceId(connection.to)) ?? null;
    if (fromHostId && fromHostId !== targetDeviceId && !directPairs.has(`${fromHostId}->${targetDeviceId}`)) {
      addLinkGroup({
        direction: "upstream",
        fromDeviceId: fromHostId,
        toDeviceId: targetDeviceId,
        connections: [connection],
        isViaHop: true
      });
    }
    if (toHostId && toHostId !== targetDeviceId && !directPairs.has(`${targetDeviceId}->${toHostId}`)) {
      addLinkGroup({
        direction: "downstream",
        fromDeviceId: targetDeviceId,
        toDeviceId: toHostId,
        connections: [connection],
        isViaHop: true
      });
    }
  }

  const upstreamDeviceIds = new Set();
  const downstreamDeviceIds = new Set();
  const viaDeviceIds = new Set();
  const links = [];

  for (const group of groupMap.values()) {
    if (group.direction === "upstream") upstreamDeviceIds.add(group.fromDeviceId);
    else downstreamDeviceIds.add(group.toDeviceId);
    for (const viaId of group.viaDeviceIds) {
      if (viaId && viaId !== targetDeviceId && isPlacedVisible(viaId)) viaDeviceIds.add(viaId);
    }

    const fromPlacements = group.fromDeviceId === targetDeviceId
      ? selectedPlacements
      : (physical.placementsByDeviceId.get(group.fromDeviceId) ?? []);
    const toPlacements = group.toDeviceId === targetDeviceId
      ? selectedPlacements
      : (physical.placementsByDeviceId.get(group.toDeviceId) ?? []);
    const label = group.count > 1 ? `${group.baseProtocolLabel} ×${group.count}` : group.baseProtocolLabel;

    for (const src of fromPlacements) {
      for (const dst of toPlacements) {
        if (src.id === dst.id) continue;
        links.push({
          id: `${group.direction}:${src.id}->${dst.id}:${group.baseProtocolLabel}`,
          direction: group.direction,
          fromDeviceId: group.fromDeviceId,
          toDeviceId: group.toDeviceId,
          fromPlacementId: src.id,
          toPlacementId: dst.id,
          from: src.center,
          to: dst.center,
          label,
          protocolKey: group.protocolKey,
          connectionIds: group.connectionIds,
          viaDeviceIds: group.viaDeviceIds,
          isViaHop: group.isViaHop,
          hasReverse: false
        });
      }
    }
  }

  const placementPairSet = new Set(links.map((link) => `${link.fromPlacementId}->${link.toPlacementId}`));
  for (const link of links) {
    if (placementPairSet.has(`${link.toPlacementId}->${link.fromPlacementId}`)) {
      link.hasReverse = true;
    }
  }

  return {
    selectedDeviceId: targetDeviceId,
    selectedPlacementIds: new Set(selectedPlacements.map((p) => p.id)),
    upstreamDeviceIds,
    downstreamDeviceIds,
    viaDeviceIds,
    links
  };
}

export function computeSignalTrace(
  setup,
  { deviceId = null, connectionId = null, direction = "upstream" } = {}
) {
  const edges = new Set();
  const connections = setup?.connections ?? [];
  if (!connections.length) return edges;

  if (direction === "transport") {
    if (!deviceId) return edges;
    for (const connection of connections) {
      if (connection.viaDeviceId === deviceId) edges.add(connection.id);
    }
    return edges;
  }

  const visited = new Set();
  const queue = [];

  if (connectionId && !deviceId) {
    const selectedConnection = connections.find((item) => item.id === connectionId);
    if (!selectedConnection) return edges;
    edges.add(selectedConnection.id);
    const seedId = endpointDeviceId(
      direction === "upstream" ? selectedConnection.from : selectedConnection.to
    );
    if (seedId) {
      visited.add(seedId);
      queue.push(seedId);
    }
  } else if (deviceId) {
    visited.add(deviceId);
    queue.push(deviceId);
    for (const endpoint of setup?.softwareEndpoints ?? []) {
      if (endpoint.hostDeviceId === deviceId && !visited.has(endpoint.id)) {
        visited.add(endpoint.id);
        queue.push(endpoint.id);
      }
    }
  } else {
    return edges;
  }

  while (queue.length) {
    const current = queue.shift();
    for (const connection of connections) {
      const from = endpointDeviceId(connection.from);
      const to = endpointDeviceId(connection.to);
      const follows = direction === "upstream" ? to === current : from === current;
      if (!follows) continue;
      edges.add(connection.id);
      const next = direction === "upstream" ? from : to;
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  return edges;
}

export function computeLogicalFitBounds({
  visibleNodes = [],
  flowDirection = "left-to-right",
  includeLaneHeaderMargin = true,
  laneHeaderMargin = 54,
  edgeMidpoints = []
} = {}) {
  if (!visibleNodes.length) return null;
  const horizontal = flowDirection === "left-to-right";
  let minX = includeLaneHeaderMargin && horizontal ? -laneHeaderMargin : Infinity;
  let maxX = -Infinity;
  let minY = includeLaneHeaderMargin && !horizontal ? -laneHeaderMargin : Infinity;
  let maxY = -Infinity;

  for (const { entity, point, box } of visibleNodes) {
    if (!point) continue;
    const isConverter = entity?.category === "converter";
    const halfW = isConverter ? 28 : (box?.width ?? 228) / 2 + 12;
    const halfH = isConverter
      ? 32
      : horizontal
        ? (box?.height ?? 98) / 2 + 18
        : (box?.height ?? 98) / 2 + 14;
    minX = Math.min(minX, point.x - halfW);
    maxX = Math.max(maxX, point.x + halfW);
    minY = Math.min(minY, point.y - halfH);
    maxY = Math.max(maxY, point.y + halfH);
  }

  for (const midpoint of edgeMidpoints) {
    if (!midpoint || !Number.isFinite(midpoint.x) || !Number.isFinite(midpoint.y)) continue;
    minX = Math.min(minX, midpoint.x - 36);
    maxX = Math.max(maxX, midpoint.x + 36);
    minY = Math.min(minY, midpoint.y - 32);
    maxY = Math.max(maxY, midpoint.y + 32);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minY) || !Number.isFinite(maxY)) {
    return null;
  }
  return { minX, maxX, minY, maxY };
}
