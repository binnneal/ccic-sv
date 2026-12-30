// Pure model + markup for the Network tab. Styling, zoom, inspector shell, and wires are shared with the Logical tab.
const VALID_STATUSES = new Set(["provisional", "verified"]);
const VALID_LINK_KINDS = new Set(["uplink", "switch", "direct"]);
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;
const NODE_WIDTH = 250;
const NODE_HEIGHT = 96;
const LANE_HEADER_X = -44;
const LANE_HEADER_WIDTH = 42;
const PARALLEL_GAP = 7;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function splitEndpoint(endpoint) {
  const [nodeId, portId] = String(endpoint ?? "").split(".");
  return { nodeId, portId };
}

export function validateNetworkLayout(layout, setup) {
  if (!layout || typeof layout !== "object") return ["/network-layout: must be an object"];
  const errors = [];
  if (!VALID_STATUSES.has(layout.status)) errors.push('/network-layout/status: must be "provisional" or "verified"');
  const trafficIds = new Set((layout.trafficTypes ?? []).map((type) => type.id));
  if (!trafficIds.size) errors.push("/network-layout/trafficTypes: must be a non-empty array");
  const laneIds = new Set((layout.lanes ?? []).map((lane) => lane.id));
  const entityIds = new Set([...(setup?.devices ?? []), ...(setup?.softwareEndpoints ?? [])].map((item) => item.id));

  const nodeIds = new Set();
  const endpoints = new Set();
  for (const [index, node] of (layout.nodes ?? []).entries()) {
    const path = `/network-layout/nodes/${index}`;
    if (!node.id || nodeIds.has(node.id)) {
      errors.push(`${path}/id: missing or duplicate node ID "${node.id}"`);
      continue;
    }
    nodeIds.add(node.id);
    if (node.entityId && !entityIds.has(node.entityId)) errors.push(`${path}/entityId: unknown entity "${node.entityId}"`);
    if (!node.entityId && !node.name) errors.push(`${path}/name: required when the node is not in the Device list`);
    if (!laneIds.has(node.lane)) errors.push(`${path}/lane: unknown lane "${node.lane}"`);
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) errors.push(`${path}: x and y must be finite numbers`);
    for (const [portIndex, port] of (node.ports ?? []).entries()) {
      const endpoint = `${node.id}.${port.id}`;
      if (!port.id || endpoints.has(endpoint)) errors.push(`${path}/ports/${portIndex}: missing or duplicate port "${endpoint}"`);
      endpoints.add(endpoint);
    }
  }
  if (!nodeIds.has(layout.switchBus?.nodeId)) errors.push(`/network-layout/switchBus/nodeId: unknown node "${layout.switchBus?.nodeId}"`);

  const linkIds = new Set();
  for (const [index, link] of (layout.links ?? []).entries()) {
    const path = `/network-layout/links/${index}`;
    if (!link.id || linkIds.has(link.id)) errors.push(`${path}/id: missing or duplicate link ID "${link.id}"`);
    linkIds.add(link.id);
    if (!VALID_LINK_KINDS.has(link.kind)) errors.push(`${path}/kind: unknown kind "${link.kind}"`);
    if (!endpoints.has(link.from)) errors.push(`${path}/from: unknown endpoint "${link.from}"`);
    if (!endpoints.has(link.to)) errors.push(`${path}/to: unknown endpoint "${link.to}"`);
    if (!VALID_STATUSES.has(link.status)) errors.push(`${path}/status: invalid status "${link.status}"`);
    for (const id of link.traffic ?? []) {
      if (!trafficIds.has(id)) errors.push(`${path}/traffic: unknown traffic type "${id}"`);
    }
  }
  // The repo is public, so private addressing must never be committed.
  if (IPV4_RE.test(JSON.stringify(layout))) {
    errors.push("/network-layout: IPv4 address detected; keep private network addressing out of the public repo");
  }
  return errors;
}

export function buildNetworkModel(layout, entityById, activeTraffic) {
  const nodes = (layout.nodes ?? []).map((node) => {
    const entity = node.entityId ? entityById.get(node.entityId) : null;
    return {
      ...node,
      name: node.name ?? entity?.name ?? node.id,
      zone: node.zone ?? entity?.zone ?? "",
      summary: node.summary ?? entity?.model ?? "",
      model: entity?.model ?? ""
    };
  });
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const allLinks = (layout.links ?? []).map((link) => {
    const from = splitEndpoint(link.from);
    const to = splitEndpoint(link.to);
    return {
      ...link,
      fromNode: nodesById.get(from.nodeId),
      toNode: nodesById.get(to.nodeId),
      fromPort: nodesById.get(from.nodeId)?.ports.find((port) => port.id === from.portId),
      toPort: nodesById.get(to.nodeId)?.ports.find((port) => port.id === to.portId),
      activeTraffic: (link.traffic ?? []).filter((id) => activeTraffic.has(id))
    };
  });
  const carrying = allLinks.filter((link) => link.activeTraffic.length);
  const visibleNodeIds = new Set(carrying.flatMap((link) => [link.fromNode.id, link.toNode.id]));
  // A cable whose traffic is still unknown stays visible whenever both of its devices are.
  const links = allLinks.filter((link) =>
    link.activeTraffic.length ||
    (!link.traffic?.length && visibleNodeIds.has(link.fromNode.id) && visibleNodeIds.has(link.toNode.id))
  );
  return {
    nodes: nodes.filter((node) => visibleNodeIds.has(node.id)),
    links,
    allLinks,
    nodesById,
    verifiedCount: links.filter((link) => link.status === "verified").length
  };
}

function portX(node, port) {
  return node.x + (port?.dx ?? 0);
}

function linkGeometry(link, layout) {
  const nodeTop = (node) => node.y - NODE_HEIGHT / 2;
  if (link.kind === "uplink") {
    const y0 = link.fromNode.y + NODE_HEIGHT / 2;
    const y1 = nodeTop(link.toNode);
    return { d: (dx) => `M${link.fromNode.x + dx} ${y0} V${y1}`, mid: { x: link.fromNode.x, y: (y0 + y1) / 2 } };
  }
  if (link.kind === "direct") {
    const x0 = portX(link.fromNode, link.fromPort);
    const x1 = portX(link.toNode, link.toPort);
    return {
      d: () => `M${x0} ${nodeTop(link.fromNode)} V${link.y} H${x1} V${nodeTop(link.toNode)}`,
      mid: { x: (x0 + x1) / 2, y: link.y }
    };
  }
  const x = portX(link.toNode, link.toPort);
  const y0 = layout.switchBus.y;
  const y1 = nodeTop(link.toNode);
  return { d: (dx) => `M${x + dx} ${y0} V${y1}`, mid: { x, y: (y0 + y1) / 2 } };
}

// Points use the same world coordinates as the drawing, so comment pins can reuse them.
export function getNetworkPoints(layout, entityById) {
  const model = buildNetworkModel(layout, entityById, new Set((layout.trafficTypes ?? []).map((type) => type.id)));
  const points = new Map();
  for (const node of model.nodesById.values()) points.set(`device:${node.id}`, { x: node.x, y: node.y, label: node.name });
  for (const link of model.allLinks) {
    // Direct cables carry a centered label, so their pin sits on the corner instead.
    const { mid } = linkGeometry(link, layout);
    const point = link.kind === "direct" ? { x: portX(link.fromNode, link.fromPort), y: mid.y + 18 } : mid;
    points.set(`connection:${link.id}`, { ...point, label: link.label });
  }
  return points;
}

function laneMarkup(lane, width) {
  const x = LANE_HEADER_X;
  const w = LANE_HEADER_WIDTH;
  const r = 14;
  const y0 = lane.y;
  const y1 = lane.y + lane.height;
  const label = lane.label.toUpperCase();
  const dotX = -(label.length * 4.5 + 9);
  return `<g class="swimlane lane-${escapeHtml(lane.tone)}">
    <rect class="swimlane-bg" x="${x}" y="${y0}" width="${width - x - 4}" height="${lane.height}" rx="${r}"></rect>
    <path class="swimlane-header-bg" d="M${x + w} ${y0} H${x + r} Q${x} ${y0} ${x} ${y0 + r} V${y1 - r} Q${x} ${y1} ${x + r} ${y1} H${x + w} Z"></path>
    <line class="swimlane-header-divider" x1="${x + w}" y1="${y0}" x2="${x + w}" y2="${y1}"></line>
    <rect class="swimlane-outline" x="${x}" y="${y0}" width="${width - x - 4}" height="${lane.height}" rx="${r}"></rect>
    <g class="swimlane-header-label" transform="translate(${x + w / 2} ${(y0 + y1) / 2}) rotate(-90)">
      <circle cx="${dotX}" cy="0" r="4.5"></circle>
      <text x="5" y="4.5">${escapeHtml(label)}</text>
    </g>
  </g>`;
}

export function networkSceneMarkup({ layout, model, selectedNodeId = null, selectedLinkId = null }) {
  const trafficById = new Map(layout.trafficTypes.map((type) => [type.id, type]));
  const laneById = new Map(layout.lanes.map((lane) => [lane.id, lane]));
  const selectedLink = model.links.find((link) => link.id === selectedLinkId);
  const isRelated = (link) => link.id === selectedLinkId || link.fromNode.id === selectedNodeId || link.toNode.id === selectedNodeId;
  const hasSelection = Boolean(selectedLink || model.nodes.some((node) => node.id === selectedNodeId));
  const relatedNodeIds = new Set(
    model.links.filter(isRelated).flatMap((link) => [link.fromNode.id, link.toNode.id]).concat(selectedNodeId ?? [])
  );

  const wires = model.links.map((link) => {
    const geometry = linkGeometry(link, layout);
    const types = link.activeTraffic.length ? link.activeTraffic : [null];
    const stateClass = !hasSelection ? "" : link.id === selectedLinkId ? "selected-wire" : isRelated(link) ? "related" : "";
    const paths = types.map((id, index) => {
      const dx = (index - (types.length - 1) / 2) * PARALLEL_GAP;
      return `<path class="wire ${id ? trafficById.get(id).wire : "unknown-traffic"} ${stateClass}" d="${geometry.d(dx)}"></path>`;
    }).join("");
    return `<g class="wire-group ${hasSelection && !isRelated(link) ? "faded" : ""}" data-net-link="${escapeHtml(link.id)}" tabindex="0" role="button" aria-label="${escapeHtml(`${link.label}: ${link.fromNode.name} to ${link.toNode.name}`)}">
      <path class="wire-hit" d="${geometry.d(0)}"></path>
      ${paths}
      <title>${escapeHtml(link.label)}</title>
    </g>`;
  }).join("");

  const switchLinks = model.links.filter((link) => link.kind === "switch");
  const labels = [];
  let bus = "";
  if (switchLinks.length) {
    const { nodeId, y, label } = layout.switchBus;
    const switchNode = model.nodesById.get(nodeId);
    const xs = switchLinks.map((link) => portX(link.toNode, link.toPort)).concat(switchNode.x);
    const x0 = Math.min(...xs) - PARALLEL_GAP;
    const x1 = Math.max(...xs) + PARALLEL_GAP;
    bus = `<path class="network-bus" d="M${switchNode.x} ${switchNode.y + NODE_HEIGHT / 2} V${y} M${x0} ${y} H${x1}"></path>`;
    labels.push(`<text class="network-segment-label" x="${x0 + 14}" y="${y - 12}">${escapeHtml(label)}</text>`);
  }
  for (const link of model.links.filter((item) => item.kind === "direct")) {
    const { mid } = linkGeometry(link, layout);
    labels.push(`<text class="network-segment-label" x="${mid.x}" y="${mid.y - 11}" text-anchor="middle">${escapeHtml(link.label)}</text>`);
  }

  const nodes = model.nodes.map((node) => {
    const left = -NODE_WIDTH / 2;
    const top = -NODE_HEIGHT / 2;
    const chips = node.ports.filter((port) => port.chip).map((port) => {
      const width = port.chip.length * 7.6 + 16;
      return `<g class="network-port ${port.unused ? "is-unused" : ""}" transform="translate(${port.dx} ${top})">
        <rect x="${-width / 2}" y="-11" width="${width}" height="22" rx="6"></rect>
        <text y="4.5">${escapeHtml(port.chip)}</text>
      </g>`;
    }).join("");
    const offset = chips ? 6 : 0;
    const classes = [
      "device-node", `lane-${laneById.get(node.lane).tone}`,
      node.external ? "software-node" : "",
      node.id === selectedNodeId ? "selected-node" : "",
      hasSelection && !relatedNodeIds.has(node.id) ? "faded" : ""
    ].filter(Boolean).join(" ");
    return `<g class="${classes}" data-net-node="${escapeHtml(node.id)}" transform="translate(${node.x} ${node.y})" tabindex="0" role="button" aria-label="${escapeHtml(node.name)}">
      <rect class="node-card" x="${left}" y="${top}" width="${NODE_WIDTH}" height="${NODE_HEIGHT}" rx="14"></rect>
      <rect class="node-accent-bar" x="${left + 7}" y="${top + 13}" width="4" height="${NODE_HEIGHT - 24}" rx="2"></rect>
      <text class="node-zone-label" x="${left + 19}" y="${-20 + offset}">${escapeHtml(node.zone)}</text>
      <text class="node-name node-name-compact" x="${left + 19}" y="${5 + offset}">${escapeHtml(node.name)}</text>
      <text class="node-summary" x="${left + 19}" y="${28 + offset}">${escapeHtml(node.summary)}</text>
      ${chips}
    </g>`;
  }).join("");

  return `${layout.lanes.map((lane) => laneMarkup(lane, layout.canvas.width)).join("")}
    <g class="wire-layer">${bus}${wires}</g>
    <g class="node-layer">${nodes}</g>
    <g class="wire-label-layer">${labels.join("")}</g>`;
}

export function networkLegendMarkup(layout, model) {
  const swatch = (className) => `<svg class="protocol-swatch" width="26" height="10" viewBox="0 0 26 10" aria-hidden="true"><line x1="1" y1="5" x2="25" y2="5" class="${className}" /></svg>`;
  const used = new Set(model.links.flatMap((link) => link.activeTraffic));
  const items = layout.trafficTypes.filter((type) => used.has(type.id))
    .map((type) => `<span class="legend-item">${swatch(`wire legend-wire ${type.wire}`)}${escapeHtml(type.legend)}</span>`);
  if (model.links.some((link) => link.kind === "switch")) {
    items.push(`<span class="legend-item">${swatch("network-bus")}Shared switch network</span>`);
  }
  if (model.links.some((link) => !link.traffic?.length)) {
    items.push(`<span class="legend-item">${swatch("wire legend-wire unknown-traffic")}Traffic not confirmed</span>`);
  }
  return items.join("");
}

function statusText(status) {
  return status === "verified" ? "Checked on site" : "Not checked yet";
}

function trafficText(link, trafficById) {
  return (link.traffic ?? []).map((id) => trafficById.get(id).label).join(", ") || "Not confirmed";
}

const detailLine = (label, markup) => `<div class="detail-line"><span>${escapeHtml(label)}</span><strong>${markup}</strong></div>`;

export function networkInspectorMarkup({ layout, model, selectedNodeId, selectedLinkId, renderHeader }) {
  const trafficById = new Map(layout.trafficTypes.map((type) => [type.id, type]));
  const link = model.allLinks.find((item) => item.id === selectedLinkId);
  if (link) {
    const end = (node, port) => `<button type="button" class="inline-jump-link" data-net-select-node="${escapeHtml(node.id)}">${escapeHtml(`${node.name} · ${port.label}`)} ↗</button>`;
    return `
      ${renderHeader("NETWORK CABLE", link.label)}
      <div class="detail-lines">
        ${detailLine("From", end(link.fromNode, link.fromPort))}
        ${detailLine("To", end(link.toNode, link.toPort))}
        ${detailLine("Carries", escapeHtml(trafficText(link, trafficById)))}
        ${detailLine("Status", escapeHtml(statusText(link.status)))}
      </div>
      ${link.note ? `<p class="notes-block">${escapeHtml(link.note)}</p>` : ""}
      <div class="inspector-actions">
        <button type="button" class="secondary-button" data-net-comment>Comment on link</button>
        <button type="button" class="text-button" data-net-clear>Clear selection</button>
      </div>`;
  }
  const node = model.nodesById.get(selectedNodeId);
  if (node) {
    const ports = node.ports.map((port) => {
      const portLink = model.allLinks.find((item) =>
        (item.fromNode.id === node.id && item.fromPort.id === port.id) || (item.toNode.id === node.id && item.toPort.id === port.id)
      );
      if (!portLink) return detailLine(port.label, "Not used");
      const peer = portLink.fromNode.id === node.id ? portLink.toNode : portLink.fromNode;
      return detailLine(port.label, `<button type="button" class="inline-jump-link" data-net-select-link="${escapeHtml(portLink.id)}">${escapeHtml(peer.name)} ↗</button>`);
    }).join("");
    const isDante = model.allLinks.some((item) => item.traffic?.includes("dante") && (item.fromNode.id === node.id || item.toNode.id === node.id));
    return `
      ${renderHeader(`NETWORK · ${node.zone}`, node.name)}
      ${node.model ? `<div class="detail-lines">${detailLine("Model", escapeHtml(node.model))}</div>` : ""}
      ${node.notes ? `<p class="notes-block">${escapeHtml(node.notes)}</p>` : ""}
      <section class="inspector-section">
        <p class="eyebrow">NETWORK PORTS</p>
        <div class="detail-lines">${ports}</div>
      </section>
      <div class="inspector-actions">
        <button type="button" class="secondary-button" data-net-comment>Comment</button>
        ${node.entityId && !node.external ? `<button type="button" class="secondary-button" data-net-open-device="${escapeHtml(node.entityId)}">Open in Device</button>` : ""}
        ${isDante ? '<button type="button" class="secondary-button" data-net-open-dante>Dante matrix ↗</button>' : ""}
        <button type="button" class="text-button" data-net-clear>Clear selection</button>
      </div>`;
  }
  return `
    ${renderHeader("NETWORK", "To check on site")}
    <p class="notes-block">${escapeHtml(layout.summary)}</p>
    <ul class="network-checklist">${layout.verificationChecklist.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
}
