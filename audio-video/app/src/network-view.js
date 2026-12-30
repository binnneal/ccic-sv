function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

const VALID_STATUSES = new Set(["provisional", "verified"]);
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;

export function validateNetworkLayout(layout, setup) {
  const errors = [];
  if (!layout || typeof layout !== "object") {
    return ["/network-layout: must be an object"];
  }
  if (!VALID_STATUSES.has(layout.status)) {
    errors.push(`/network-layout/status: must be "provisional" or "verified"`);
  }
  const trafficTypes = Array.isArray(layout.trafficTypes) ? layout.trafficTypes : [];
  const trafficIds = new Set(trafficTypes.map((t) => t.id));
  if (!trafficTypes.length) {
    errors.push("/network-layout/trafficTypes: must be a non-empty array");
  }

  const validEntityIds = new Set([
    ...(setup?.devices ?? []).map((d) => d.id),
    ...(setup?.softwareEndpoints ?? []).map((e) => e.id)
  ]);

  const nodes = Array.isArray(layout.nodes) ? layout.nodes : [];
  const nodeIds = new Set();
  const portEndpoints = new Set();

  for (const [index, node] of nodes.entries()) {
    if (!node.id || nodeIds.has(node.id)) {
      errors.push(`/network-layout/nodes/${index}/id: missing or duplicate node ID "${node.id}"`);
      continue;
    }
    nodeIds.add(node.id);
    if (node.entityId && !validEntityIds.has(node.entityId)) {
      errors.push(`/network-layout/nodes/${index}/entityId: unknown entity "${node.entityId}"`);
    }
    if (!VALID_STATUSES.has(node.status)) {
      errors.push(`/network-layout/nodes/${index}/status: invalid status "${node.status}"`);
    }
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y) || !Number.isFinite(node.width) || !Number.isFinite(node.height)) {
      errors.push(`/network-layout/nodes/${index}: x, y, width, and height must be finite numbers`);
    }
    for (const [pIdx, port] of (node.ports ?? []).entries()) {
      const endpoint = `${node.id}.${port.id}`;
      if (!port.id || portEndpoints.has(endpoint)) {
        errors.push(`/network-layout/nodes/${index}/ports/${pIdx}: missing or duplicate port "${endpoint}"`);
        continue;
      }
      portEndpoints.add(endpoint);
      for (const tid of port.traffic ?? []) {
        if (!trafficIds.has(tid)) {
          errors.push(`/network-layout/nodes/${index}/ports/${pIdx}/traffic: unknown traffic type "${tid}"`);
        }
      }
    }
  }

  const linkIds = new Set();
  for (const [index, link] of (layout.links ?? []).entries()) {
    if (!link.id || linkIds.has(link.id)) {
      errors.push(`/network-layout/links/${index}/id: missing or duplicate link ID "${link.id}"`);
      continue;
    }
    linkIds.add(link.id);
    if (!portEndpoints.has(link.from)) {
      errors.push(`/network-layout/links/${index}/from: unknown endpoint "${link.from}"`);
    }
    if (!portEndpoints.has(link.to)) {
      errors.push(`/network-layout/links/${index}/to: unknown endpoint "${link.to}"`);
    }
    if (!VALID_STATUSES.has(link.status)) {
      errors.push(`/network-layout/links/${index}/status: invalid status "${link.status}"`);
    }
    for (const tid of link.traffic ?? []) {
      if (!trafficIds.has(tid)) {
        errors.push(`/network-layout/links/${index}/traffic: unknown traffic type "${tid}"`);
      }
    }
  }

  // Public repo safety check: prevent accidental IPv4 addresses in notes/labels
  if (IPV4_RE.test(JSON.stringify(layout))) {
    errors.push("/network-layout: IPv4 address detected; keep private network addressing out of the public repo");
  }
  return errors;
}

export function getNetworkTrafficSummary(layout, activeTraffic) {
  const active = activeTraffic instanceof Set ? activeTraffic : new Set(activeTraffic ?? []);
  const visibleLinks = (layout.links ?? []).filter((link) =>
    (link.traffic ?? []).some((t) => active.has(t))
  );
  const provisionalCount = visibleLinks.filter((l) => l.status !== "verified").length;
  return {
    totalLinks: visibleLinks.length,
    provisionalLinks: provisionalCount,
    verifiedLinks: visibleLinks.length - provisionalCount
  };
}

function buildLinkPath(fromNode, toNode, link, layout, toPort, fromPort) {
  const switchBus = (layout.segmentBuses ?? []).find((b) => b.kind === "switch");
  const p2pBus = (layout.segmentBuses ?? []).find((b) => b.kind === "p2p" && b.linkId === link.id);

  // Point-to-point direct segment connecting top-edge NICs without a switch
  if (link.segmentType === "p2p" && p2pBus) {
    const x1 = fromPort?.topX ?? fromNode.x;
    const x2 = toPort?.topX ?? toNode.x;
    const y1 = fromNode.y - fromNode.height / 2;
    const y2 = toNode.y - toNode.height / 2;
    return {
      d: `M ${x1} ${y1} L ${x1} ${p2pBus.y} L ${x2} ${p2pBus.y} L ${x2} ${y2}`,
      lx: (x1 + x2) / 2,
      ly: p2pBus.y - 10,
      anchor: "middle"
    };
  }
  // Vertical backbone links (Internet -> Gateway -> Switch)
  if (link.segmentType === "wan" || link.segmentType === "uplink") {
    const x = fromNode.x;
    const y1 = fromNode.y + fromNode.height / 2;
    const y2 = toNode.y - toNode.height / 2;
    return {
      d: `M ${x} ${y1} L ${x} ${y2}`,
      lx: x + 12,
      ly: (y1 + y2) / 2 + 4,
      anchor: "start"
    };
  }
  // Vertical drop from the Sanctuary LAN Switch bus down into each device's top-edge NIC
  const busY = switchBus?.y ?? (fromNode.y + fromNode.height / 2 + 48);
  const targetX = toPort?.topX ?? toNode.x;
  const targetY = toNode.y - toNode.height / 2;
  return {
    d: `M ${targetX} ${busY} L ${targetX} ${targetY}`,
    lx: targetX,
    ly: busY - 9,
    anchor: "middle"
  };
}

function parseEndpoint(endpoint) {
  const [nodeId, portId] = String(endpoint ?? "").split(".");
  return { nodeId, portId };
}

function renderTrafficTag(tid, trafficById) {
  const t = trafficById.get(tid);
  if (!t) return "";
  return `<span class="net-traffic-tag" style="--tag-color: ${escapeHtml(t.color)}">${escapeHtml(t.label)}</span>`;
}

function renderSidePanel({ layout, trafficById, selectedNodeId, selectedLinkId }) {
  const nodesById = new Map((layout.nodes ?? []).map((n) => [n.id, n]));
  const linksById = new Map((layout.links ?? []).map((l) => [l.id, l]));

  if (selectedLinkId && linksById.has(selectedLinkId)) {
    const link = linksById.get(selectedLinkId);
    const fromEp = parseEndpoint(link.from);
    const toEp = parseEndpoint(link.to);
    const fromNode = nodesById.get(fromEp.nodeId);
    const toNode = nodesById.get(toEp.nodeId);
    const fromPort = fromNode?.ports?.find((p) => p.id === fromEp.portId);
    const toPort = toNode?.ports?.find((p) => p.id === toEp.portId);

    return `
      <div class="net-inspector-head">
        <p class="eyebrow">NETWORK LINK</p>
        <span class="net-status-pill is-${escapeHtml(link.status)}">${link.status === "verified" ? "Verified" : "Provisional"}</span>
      </div>
      <h2>${escapeHtml(link.label || link.id)}</h2>
      <div class="net-detail-block">
        <div class="net-detail-row"><strong>From</strong><span>${escapeHtml(fromNode?.name ?? fromEp.nodeId)} · ${escapeHtml(fromPort?.label ?? fromEp.portId)}</span></div>
        <div class="net-detail-row"><strong>To</strong><span>${escapeHtml(toNode?.name ?? toEp.nodeId)} · ${escapeHtml(toPort?.label ?? toEp.portId)}</span></div>
        <div class="net-detail-row"><strong>Traffic</strong><span class="net-tag-row">${(link.traffic ?? []).map((tid) => renderTrafficTag(tid, trafficById)).join("")}</span></div>
      </div>
      ${link.note ? `<p class="net-note">${escapeHtml(link.note)}</p>` : ""}
      <div class="net-actions">
        <button type="button" class="net-action-btn is-accent" data-net-comment-link="${escapeHtml(link.id)}">💬 Comment on link</button>
      </div>
      <button type="button" class="net-link-btn" data-net-clear-selection>← Back to overview</button>
    `;
  }

  if (selectedNodeId && nodesById.has(selectedNodeId)) {
    const node = nodesById.get(selectedNodeId);
    const relatedLinks = (layout.links ?? []).filter((l) => {
      const f = parseEndpoint(l.from).nodeId;
      const t = parseEndpoint(l.to).nodeId;
      return f === node.id || t === node.id;
    });
    const showDanteBtn = ["yamaha_tf1", "yamaha_tio", "sanctuary_lan"].includes(node.entityId);

    return `
      <div class="net-inspector-head">
        <p class="eyebrow">${escapeHtml(node.role ?? "NETWORK NODE")}</p>
        <span class="net-status-pill is-${escapeHtml(node.status)}">${node.status === "verified" ? "Verified" : "Provisional"}</span>
      </div>
      <h2>${escapeHtml(node.name)}</h2>
      <p class="net-subtitle">${escapeHtml(node.model)} · ${escapeHtml(node.location)}</p>
      ${node.dualHomed ? `<div class="net-dual-banner">Dual-homed candidate: two network interfaces to verify on site.</div>` : ""}
      ${node.notes ? `<p class="net-note">${escapeHtml(node.notes)}</p>` : ""}
      <h3 class="net-section-title">Network Ports (${(node.ports ?? []).length})</h3>
      <div class="net-port-list">
        ${(node.ports ?? []).map((port) => {
          const link = relatedLinks.find((l) => l.from === `${node.id}.${port.id}` || l.to === `${node.id}.${port.id}`);
          const peerEp = link ? parseEndpoint(link.from === `${node.id}.${port.id}` ? link.to : link.from) : null;
          const peerNode = peerEp ? nodesById.get(peerEp.nodeId) : null;
          return `
            <div class="net-port-item">
              <div class="net-port-top">
                <strong>${escapeHtml(port.label)}</strong>
                <span class="net-status-dot is-${escapeHtml(port.status ?? node.status)}" title="${escapeHtml(port.status ?? node.status)}"></span>
              </div>
              <div class="net-tag-row">${(port.traffic ?? []).map((tid) => renderTrafficTag(tid, trafficById)).join("")}</div>
              <div class="net-port-peer">${peerNode ? `→ ${escapeHtml(peerNode.name)}` : "Unassigned / verify on site"}</div>
            </div>
          `;
        }).join("")}
      </div>
      <div class="net-actions">
        <button type="button" class="net-action-btn is-accent" data-net-comment-node="${escapeHtml(node.id)}">💬 Comment</button>
        ${node.entityId && !node.external ? `<button type="button" class="net-action-btn" data-net-open-device="${escapeHtml(node.entityId)}">Go to Device ↗</button>` : ""}
        ${showDanteBtn ? `<button type="button" class="net-action-btn" data-net-open-dante>Dante matrix ↗</button>` : ""}
      </div>
      <button type="button" class="net-link-btn" data-net-clear-selection>← Back to overview</button>
    `;
  }

  return `
    <div class="net-inspector-head">
      <p class="eyebrow">NETWORK OVERVIEW</p>
      <span class="net-status-pill is-provisional">Provisional</span>
    </div>
    <h2>To be verified on site</h2>
    <p class="net-note">${escapeHtml(layout.summary)}</p>
    <h3 class="net-section-title">On-site verification checklist</h3>
    <ul class="net-checklist">
      ${(layout.verificationChecklist ?? []).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
    </ul>
    <p class="net-hint">Click any device or cable on the diagram to inspect ports, traffic types, and notes.</p>
  `;
}

export function renderNetworkView(workspace, {
  layout,
  activeTraffic,
  selectedNodeId,
  selectedLinkId,
  showSidePanel,
  onToggleTraffic,
  onSelectNode,
  onSelectLink,
  onClearSelection,
  onOpenDevice,
  onOpenDante,
  onCommentNode,
  onCommentLink
}) {
  const trafficTypes = layout.trafficTypes ?? [];
  const trafficById = new Map(trafficTypes.map((t) => [t.id, t]));
  const nodesById = new Map((layout.nodes ?? []).map((n) => [n.id, n]));
  const summary = getNetworkTrafficSummary(layout, activeTraffic);
  const canvasW = layout.canvas?.width ?? 1120;
  const canvasH = layout.canvas?.height ?? 620;

  const visibleLinks = (layout.links ?? []).filter((link) =>
    (link.traffic ?? []).some((tid) => activeTraffic.has(tid))
  );

  const switchBus = (layout.segmentBuses ?? []).find((b) => b.kind === "switch");
  const switchNode = nodesById.get("sanctuary_lan");
  const switchStemSvg = switchBus && switchNode
    ? `<g class="net-bus-group">
         <path class="net-bus-stem" d="M ${switchNode.x} ${switchNode.y + switchNode.height / 2} L ${switchNode.x} ${switchBus.y}" fill="none" stroke="${escapeHtml(switchBus.color)}" />
         <path class="net-bus-bar" d="M ${switchBus.x1} ${switchBus.y} L ${switchBus.x2} ${switchBus.y}" fill="none" stroke="${escapeHtml(switchBus.color)}" />
         <text class="net-bus-label" x="${switchBus.x1}" y="${switchBus.y - 8}">${escapeHtml(switchBus.label)}</text>
       </g>`
    : "";

  const p2pBuses = (layout.segmentBuses ?? []).filter((b) => b.kind === "p2p");
  const p2pBusLabelSvg = activeTraffic.has("dante")
    ? p2pBuses.map((bus) =>
        `<text class="net-bus-label is-p2p" x="${(bus.x1 + bus.x2) / 2}" y="${bus.y - 10}" text-anchor="middle">${escapeHtml(bus.label)}</text>`
      ).join("")
    : "";

  const linkSvgs = visibleLinks.map((link) => {
    const fromEp = parseEndpoint(link.from);
    const toEp = parseEndpoint(link.to);
    const fromNode = nodesById.get(fromEp.nodeId);
    const toNode = nodesById.get(toEp.nodeId);
    if (!fromNode || !toNode) return "";
    const fromPort = fromNode.ports?.find((p) => p.id === fromEp.portId);
    const toPort = toNode.ports?.find((p) => p.id === toEp.portId);
    const primaryTraffic = trafficById.get(
      (link.traffic ?? []).find((tid) => activeTraffic.has(tid)) ?? link.traffic?.[0]
    );
    const geom = buildLinkPath(fromNode, toNode, link, layout, toPort, fromPort);
    const isSelected = selectedLinkId === link.id;
    const isConnectedToSelected = selectedNodeId && (fromNode.id === selectedNodeId || toNode.id === selectedNodeId);
    const isDimmed = (selectedNodeId && !isConnectedToSelected) || (selectedLinkId && !isSelected);
    const stroke = primaryTraffic?.color ?? "#56635c";
    const dash = primaryTraffic?.dash ?? "";

    return `
      <g class="net-edge ${isSelected ? "is-selected" : ""} ${isDimmed ? "is-dimmed" : ""}" data-net-link="${escapeHtml(link.id)}" role="button" tabindex="0" aria-label="${escapeHtml(link.label)}: ${escapeHtml(fromNode.name)} to ${escapeHtml(toNode.name)}">
        <path class="net-edge-hit" d="${geom.d}" fill="none" />
        <path class="net-edge-line" d="${geom.d}" fill="none" stroke="${escapeHtml(stroke)}" ${dash ? `stroke-dasharray="${escapeHtml(dash)}"` : ""} />
        ${link.segmentType !== "p2p" && link.segmentType !== "switch"
          ? `<text class="net-edge-label" x="${geom.lx}" y="${geom.ly}" text-anchor="${geom.anchor}">${escapeHtml(link.label ?? "")}</text>`
          : ""}
      </g>
    `;
  }).join("");

  const segmentSvgs = (layout.segments ?? []).map((seg) => `
    <g class="net-segment">
      <rect class="net-segment-rect" x="14" y="${seg.y}" width="${canvasW - 28}" height="${seg.height}" rx="12" ry="12" fill="${escapeHtml(seg.fill)}" stroke="${escapeHtml(seg.stroke)}" />
      <text class="net-segment-label" x="28" y="${seg.y + seg.height / 2}" text-anchor="middle" transform="rotate(-90 28 ${seg.y + seg.height / 2})">${escapeHtml(seg.label)}</text>
    </g>
  `).join("");

  const nodeSvgs = (layout.nodes ?? []).map((node) => {
    const x = node.x - node.width / 2;
    const y = node.y - node.height / 2;
    const isSelected = selectedNodeId === node.id;
    const activePorts = (node.ports ?? []).filter((p) => (p.traffic ?? []).some((tid) => activeTraffic.has(tid)));
    const badgeText = node.dualHomed
      ? "Dual-homed?"
      : (node.notInInventory ? "Not in Device list" : (node.external ? "Cloud" : ""));
    const topNicPorts = (node.ports ?? []).filter((p) => Number.isFinite(p.topX));
    const nicChipsSvg = topNicPorts.map((p) => {
      const localX = p.topX - x;
      const chipW = Math.max(40, (p.shortLabel ?? p.label).length * 7 + 12);
      return `
        <g class="net-nic-chip ${p.unused ? "is-unused" : ""}" transform="translate(${localX - chipW / 2}, -10)">
          <rect width="${chipW}" height="18" rx="4" ry="4" />
          <text x="${chipW / 2}" y="12.5" text-anchor="middle">${escapeHtml(p.shortLabel ?? p.label)}</text>
        </g>
      `;
    }).join("");
    const hasTopNics = topNicPorts.length > 0;
    const kickerY = hasTopNics ? 28 : 21;
    const titleY = hasTopNics ? 50 : (node.height <= 90 ? 43 : 45);
    const modelY = hasTopNics ? 68 : (node.height <= 90 ? 60 : 63);

    return `
      <g class="net-node ${isSelected ? "is-selected" : ""} ${node.external ? "is-external" : ""} ${node.id === "sanctuary_lan" ? "is-switch" : ""} ${node.id === "church_gateway" ? "is-gateway" : ""}"
         transform="translate(${x}, ${y})"
         data-net-node="${escapeHtml(node.id)}"
         role="button"
         tabindex="0"
         aria-label="${escapeHtml(node.name)} (${escapeHtml(node.status)})">
        <rect class="net-node-rect" width="${node.width}" height="${node.height}" rx="12" ry="12" />
        ${nicChipsSvg}
        <text class="net-node-kicker" x="14" y="${kickerY}">${escapeHtml(node.role ?? "")}</text>
        ${badgeText ? `<text class="net-node-badge" x="${node.width - 14}" y="${kickerY}" text-anchor="end">${escapeHtml(badgeText)}</text>` : ""}
        <text class="net-node-title" x="14" y="${titleY}">${escapeHtml(node.name)}</text>
        <text class="net-node-model" x="14" y="${modelY}">${escapeHtml(node.model ?? "")}</text>
        <text class="net-node-meta" x="14" y="${node.height - 13}">${escapeHtml(activePorts.length)} port${activePorts.length === 1 ? "" : "s"} · ${escapeHtml(node.status === "verified" ? "Verified" : "Provisional")}</text>
      </g>
    `;
  }).join("");

  workspace.innerHTML = `
    <div class="net-toolbar">
      <div class="net-toolbar-group" role="group" aria-label="Network traffic filters">
        <span class="toolbar-label">Traffic</span>
        ${trafficTypes.map((t) => `
          <label class="domain-check net-traffic-check" for="net-traffic-${escapeHtml(t.id)}">
            <input type="checkbox" id="net-traffic-${escapeHtml(t.id)}" name="net-traffic-${escapeHtml(t.id)}" data-net-traffic="${escapeHtml(t.id)}" ${activeTraffic.has(t.id) ? "checked" : ""} />
            <span class="net-swatch" style="--swatch: ${escapeHtml(t.color)}"></span>
            <span>${escapeHtml(t.label)}</span>
          </label>
        `).join("")}
      </div>
      <div class="net-toolbar-group">
        <span class="net-provisional-banner" title="Every connection in this view still needs on-site verification">
          Provisional · ${summary.provisionalLinks}/${summary.totalLinks} links to verify
        </span>
        <button type="button" class="toolbar-btn" data-action="toggle-side-panel">${showSidePanel ? "Hide details" : "Show details"}</button>
      </div>
    </div>

    <div class="content-grid net-grid ${showSidePanel ? "" : "panel-hidden"}">
      <section class="canvas-card net-canvas-card" aria-label="Provisional network topology">
        <div class="canvas-header">
          <div>
            <strong>Network topology</strong> · <span class="muted">Provisional — no IP addresses or logins stored</span>
          </div>
          <span class="muted">${(layout.nodes ?? []).length} nodes · ${summary.totalLinks} links</span>
        </div>
        <div class="net-canvas-scroll">
          <svg class="net-svg" viewBox="0 0 ${canvasW} ${canvasH}" role="img" aria-label="CCIC-SV provisional network topology diagram">
            <g class="net-segments">${segmentSvgs}</g>
            ${switchStemSvg}
            <g class="net-edges">${linkSvgs}</g>
            ${p2pBusLabelSvg}
            <g class="net-nodes">${nodeSvgs}</g>
          </svg>
        </div>
        <div class="net-legend">
          ${trafficTypes.map((t) => `
            <span class="net-legend-item">
              <svg width="26" height="8" aria-hidden="true"><line x1="0" y1="4" x2="26" y2="4" stroke="${escapeHtml(t.color)}" stroke-width="2.5" ${t.dash ? `stroke-dasharray="${escapeHtml(t.dash)}"` : ""} /></svg>
              <span>${escapeHtml(t.label)}</span>
            </span>
          `).join("")}
          <span class="net-legend-item muted">All dashed/provisional badges indicate pending Wednesday on-site verification</span>
        </div>
      </section>

      ${showSidePanel ? `
        <aside class="inspector-card net-inspector" aria-label="Network details">
          ${renderSidePanel({ layout, trafficById, selectedNodeId, selectedLinkId })}
        </aside>
      ` : ""}
    </div>
  `;

  for (const input of workspace.querySelectorAll("[data-net-traffic]")) {
    input.addEventListener("change", () => onToggleTraffic(input.dataset.netTraffic, input.checked));
  }
  for (const el of workspace.querySelectorAll("[data-net-node]")) {
    const activate = () => onSelectNode(el.dataset.netNode);
    el.addEventListener("click", activate);
    el.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    });
  }
  for (const el of workspace.querySelectorAll("[data-net-link]")) {
    const activate = () => onSelectLink(el.dataset.netLink);
    el.addEventListener("click", activate);
    el.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    });
  }
  workspace.querySelector("[data-net-clear-selection]")?.addEventListener("click", onClearSelection);
  workspace.querySelector("[data-net-open-device]")?.addEventListener("click", (event) => {
    onOpenDevice(event.currentTarget.dataset.netOpenDevice);
  });
  workspace.querySelector("[data-net-open-dante]")?.addEventListener("click", onOpenDante);
  workspace.querySelector("[data-net-comment-node]")?.addEventListener("click", (event) => {
    onCommentNode?.(event.currentTarget.dataset.netCommentNode);
  });
  workspace.querySelector("[data-net-comment-link]")?.addEventListener("click", (event) => {
    onCommentLink?.(event.currentTarget.dataset.netCommentLink);
  });
}
