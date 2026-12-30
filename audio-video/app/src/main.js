import "./styles.css";
import { setup as bundledSetup, validateSetup } from "./validation.js";
import bundledLogicalLayout from "../../configuration/logical-layout.json";
import bundledPhysicalLayout from "../../configuration/physical-layout.json";
import bundledNetworkLayout from "../../configuration/network-layout.json";
import {
  buildNetworkModel,
  getNetworkPoints,
  networkInspectorMarkup,
  networkLegendMarkup,
  networkSceneMarkup
} from "./network-view.js";
import {
  applyZonePlacementUpdates,
  classifyLogicalLanes,
  computeLogicalFitBounds,
  computeNewZoneDefaults,
  computePassiveObjectPlacement,
  computeSignalTrace,
  computeTidyZonePlacements,
  computeZoneDevicePlacements,
  computeZoneMovePlacement,
  createLogicalPositions,
  createPlacementId,
  findContainingPhysicalZone,
  getDescendantZoneIds,
  getLogicalLoopConnectionIds,
  getLogicalCanvas,
  getLogicalNodeBox,
  getRotatedBounds,
  getZoneMarkerRadius,
  LOGICAL_LANES,
  PASSIVE_OBJECT_PRESETS,
  resolvePhysicalImmediateWiring,
  resolvePhysicalLayout,
  transposeLogicalPositions,
  validateLogicalLayout
} from "./layouts.js";
import {
  addDeviceCategory,
  applyDeviceBatchEdit,
  createDuplicateDeviceDraft,
  renameDeviceCategory,
  renameDeviceId
} from "./configuration-editing.js";
import {
  buildEntitySignalIoModel,
  DEVICE_STARTER_TEMPLATES,
  getAmplificationLabel,
  getDeviceCategories,
  getDeviceCategoryLabel,
  getLogicalCardSummary,
  getLogicalEntities,
  getManualLinkLabel,
  getPhysicalFloorPlanDevices,
  isValidAmplification,
  isValidExternalHttpsUrl,
  getPhysicalMarkerKind,
  isPhysicalFloorPlanDevice,
  isValidDeviceImageName,
  normalizeDeviceCategory,
  wrapLogicalCardTitle
} from "./configuration-model.js";
import { createCommentsController } from "./comments-ui.js";
import { resolveCommentAnchor } from "./comments-model.js";
import { getTf1PatchData, openTf1PatchModal } from "./tf1-patch-modal.js";
import { resolveDeviceImageUrl } from "./device-images.js";
import { mountDevicePhotoThumbnail } from "./device-photo-modal.js";
import { getLogicalHubSpec, resolveHubEndpointAnchor } from "./logical-submodules.js";

const PHYSICAL_VIEWBOX_MARGIN = 4;
const LOGICAL_LANE_HEADER_MARGIN = 48;
const PHYSICAL_WIRE_COLORS = {
  hdmi: "#3f6ea6",
  sdi: "#b57c2c",
  ndi: "#2c8374",
  dante: "#7c58a6",
  usb: "#4f7e38",
  analog: "#b45e4c",
  rf: "#a14d8c",
  speaker: "#844e8c",
  rtmp: "#b65369",
  default: "#5b776b"
};
const SIGNAL_DOMAINS = ["audio", "video"];
let layoutSaveTimer = null;
let queuedLayoutSave = false;

const app = document.querySelector("#app");
let setup = structuredClone(bundledSetup);
let logicalLayout = structuredClone(bundledLogicalLayout);
let physicalLayout = structuredClone(bundledPhysicalLayout);
let deviceById = new Map();
let entityById = new Map();
let connectionCounts = new Map();
let deviceDomainsById = new Map();
const originalLogicalLayout = structuredClone(logicalLayout);
const originalPhysicalLayout = structuredClone(physicalLayout);
let fileVersions = null;
let repoStatus = { gitAvailable: false, files: [], diff: "", pullRequest: null, error: "Local editor is not connected." };
const editorState = {
  available: false,
  message: "Read-only preview · local editor is not connected.",
  pendingChanges: false,
  saving: false
};

const state = {
  page: "physical",
  logicalFlowDirection: logicalLayout.flowDirection ?? "left-to-right",
  selectedDeviceId: null,
  selectedPlacementId: null,
  selectedConnectionId: null,
  selectedZoneId: null,
  selectedPassiveObjectId: null,
  selectedCanvasObjects: [],
  traceConnectionIds: new Set(),
  traceDirection: null,
  traceRootId: null,
  deviceSearch: "",
  deviceZone: "all",
  lastZoomedZone: "all",
  inventorySort: { field: "name", direction: 1 },
  batchSelectMode: false,
  selectedDeviceIds: new Set(),
  selectionAnchorId: null,
  inventoryPageSize: 25,
  activeDomains: new Set(SIGNAL_DOMAINS),
  logicalPositions: structuredClone(logicalLayout.positions),
  physicalLayout: structuredClone(originalPhysicalLayout),
  logicalCamera: { x: 0, y: 0, scale: 1 },
  physicalCamera: { x: 0, y: 0, scale: 1 },
  networkCamera: { x: 0, y: 0, scale: 1 },
  moveNode: false,
  physicalMoveUnlocked: false,
  spaceDown: false,
  contextMenu: null,
  placementCandidate: null,
  pendingPlacement: null,
  placingTarget: null,
  dragTargetZoneId: null,
  physicalSidebarTab: "equipment",
  inspectorPortSearch: "",
  inspectorPortFilter: "connected",
  networkTraffic: new Set((bundledNetworkLayout.trafficTypes ?? []).map((t) => t.id)),
  selectedNetworkNodeId: null,
  selectedNetworkLinkId: null,
  networkDetailsOpen: false,
  networkFittedCamera: null,
  showSidePanel: true,
  logicalDetailsOpen: false,
  logicalNeedsFit: true,
  logicalFittedCamera: null
};

let lastLogicalEdgeMidpoints = new Map();
let lastZoneLabelClick = { zoneId: null, time: 0 };
let historicalSnapshot = null;
let liveSnapshotBackup = null;

rebuildDeviceIndexes();

window.addEventListener("keyup", (event) => {
  if (event.key === " ") state.spaceDown = false;
});
window.addEventListener("blur", () => { state.spaceDown = false; });
document.addEventListener("pointerdown", (event) => {
  const menu = app.querySelector(".canvas-context-menu");
  if (menu && !menu.contains(event.target)) closeContextMenu();
  const addDropdown = app.querySelector(".toolbar-dropdown");
  if (addDropdown && !addDropdown.contains(event.target)) {
    const addMenu = addDropdown.querySelector(".toolbar-dropdown-menu");
    const addButton = addDropdown.querySelector("[data-action='toggle-add-menu']");
    if (addMenu && !addMenu.hidden) {
      addMenu.hidden = true;
      addButton?.setAttribute("aria-expanded", "false");
    }
  }
});

app.innerHTML = `<main class="boot-screen"><span class="brand-mark" aria-hidden="true">AV</span><p>Loading configuration…</p></main>`;

function inferPortDomains(ports = []) {
  const inferred = new Set();
  for (const port of ports) {
    const protocol = String(port.protocol ?? "").toLowerCase();
    if (protocol.includes("rtmp")) {
      inferred.add("audio");
      inferred.add("video");
    } else if (protocol.includes("hdmi") || protocol.includes("sdi") || protocol.includes("ndi")) {
      inferred.add("video");
    } else if (protocol.includes("audio") || protocol.includes("dante") || protocol.includes("speaker")) {
      inferred.add("audio");
    }
  }
  return inferred;
}

function rebuildDeviceIndexes() {
  deviceById = new Map(setup.devices.map((device) => [device.id, device]));
  entityById = new Map(getLogicalEntities(setup).map((entity) => [entity.id, entity]));
  connectionCounts = new Map();
  const entityDomains = new Map();
  for (const connection of setup.connections) {
    for (const endpoint of [connection.from, connection.to]) {
      const deviceId = endpointDeviceId(endpoint);
      connectionCounts.set(deviceId, (connectionCounts.get(deviceId) ?? 0) + 1);
      if (!entityDomains.has(deviceId)) entityDomains.set(deviceId, new Set());
      for (const domain of connection.domains ?? []) entityDomains.get(deviceId).add(domain);
    }
    if (connection.viaDeviceId) {
      connectionCounts.set(connection.viaDeviceId, (connectionCounts.get(connection.viaDeviceId) ?? 0) + 1);
      if (!entityDomains.has(connection.viaDeviceId)) entityDomains.set(connection.viaDeviceId, new Set());
      for (const domain of connection.domains ?? []) entityDomains.get(connection.viaDeviceId).add(domain);
    }
  }
  for (const endpoint of setup.softwareEndpoints ?? []) {
    if (!endpoint.hostDeviceId) continue;
    const hosted = entityDomains.get(endpoint.id);
    if (!hosted?.size) continue;
    if (!entityDomains.has(endpoint.hostDeviceId)) entityDomains.set(endpoint.hostDeviceId, new Set());
    for (const domain of hosted) entityDomains.get(endpoint.hostDeviceId).add(domain);
  }
  deviceDomainsById = new Map();
  for (const device of setup.devices) {
    const domains = entityDomains.get(device.id);
    deviceDomainsById.set(device.id, domains?.size ? domains : inferPortDomains(device.ports));
  }
}

async function initializeApp() {
  const isLoopbackHost = ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname);
  if (isLoopbackHost) {
    try {
      const response = await fetch("/api/config", { cache: "no-store" });
      if (response.ok && response.headers.get("content-type")?.includes("application/json")) {
        const config = await response.json();
        setup = config.setup;
        logicalLayout = config.logicalLayout;
        physicalLayout = config.physicalLayout;
        fileVersions = config.versions;
        state.logicalFlowDirection = logicalLayout.flowDirection ?? "left-to-right";
        state.logicalPositions = structuredClone(logicalLayout.positions);
        state.physicalLayout = structuredClone(physicalLayout);
        state.activeDomains = new Set(SIGNAL_DOMAINS);
        editorState.available = true;
        editorState.message = "Local editor connected · changes save to this checkout.";
      } else {
        editorState.message = "Read-only preview · local configuration editing is unavailable.";
      }
    } catch (error) {
      editorState.message = `Read-only preview · local editor unavailable: ${error.message}`;
    }
  } else {
    editorState.message = window.location.hostname.endsWith("workers.dev")
      ? "Comments host · map is read-only"
      : "Read-only preview";
  }

  rebuildDeviceIndexes();
  const errors = [...validateSetup(setup), ...validateLogicalLayout(logicalLayout, getLogicalEntities(setup), setup.site.id, setup.connections)];
  try {
    const resolved = resolvePhysicalLayout(state.physicalLayout);
    for (const zone of resolved.zones) {
      if (zone.zone && !setup.site.zones?.includes(zone.zone)) {
        errors.push(`/zones/${zone.id}/zone: unknown site zone "${zone.zone}"`);
      }
    }
    for (const placement of resolved.resolvedPlacements) {
      const device = deviceById.get(placement.deviceId);
      if (!device) errors.push(`/placements/${placement.id}: unknown device ID "${placement.deviceId}"`);
      else if (!isPhysicalFloorPlanDevice(device)) {
        errors.push(`/placements/${placement.id}: logical or inline device "${placement.deviceId}" cannot be placed on the physical floor plan`);
      }
    }
  } catch (error) {
    errors.push(`/physical-layout: ${error.message}`);
  }
  if (errors.length) {
    renderFatal("Configuration validation failed", errors);
    return;
  }

  const initialPage = new URLSearchParams(window.location.search).get("page");
  if (["physical", "logical", "network", "inventory"].includes(initialPage)) {
    state.page = initialPage;
  }

  window.addEventListener("resize", () => {
    if (state.page === "logical" && isLogicalCameraAtFit()) fitCanvas("logical");
    if (state.page === "network" && isNetworkCameraAtFit()) fitCanvas("network");
  });

  window.addEventListener("keydown", trapDialogFocus);
  window.addEventListener("keydown", (event) => {
    const inEditable = Boolean(event.target?.closest?.("input, textarea, select, [contenteditable]"));
    const hasModal = Boolean(app.querySelector(".modal-backdrop"));
    if (event.key === "Escape") {
      if (hasModal) return;
      if (app.querySelector(".canvas-context-menu")) {
        event.preventDefault();
        closeContextMenu();
        return;
      }
      const openAddMenu = app.querySelector(".toolbar-dropdown-menu:not([hidden])");
      if (openAddMenu) {
        event.preventDefault();
        openAddMenu.hidden = true;
        openAddMenu.closest(".toolbar-dropdown")?.querySelector("[data-action='toggle-add-menu']")?.setAttribute("aria-expanded", "false");
        return;
      }
      if (commentsUi.handleEscape()) {
        event.preventDefault();
        return;
      }
      if (state.placingTarget) {
        event.preventDefault();
        state.placingTarget = null;
        if (state.page === "physical") renderPhysical(app.querySelector("#workspace"));
        return;
      }
      if (state.page === "physical" && state.physicalMoveUnlocked) {
        event.preventDefault();
        flushLayoutSave();
        state.physicalMoveUnlocked = false;
        state.spaceDown = false;
        renderPhysical(app.querySelector("#workspace"));
        return;
      }
      if (state.page === "logical" && state.moveNode) {
        event.preventDefault();
        flushLayoutSave();
        state.moveNode = false;
        state.spaceDown = false;
        renderInspector(app.querySelector("#inspector"));
        return;
      }
      if (state.page === "logical" && state.traceConnectionIds.size > 0) {
        event.preventDefault();
        clearSignalTrace({ refit: true });
        renderApp();
        return;
      }
      if (state.page === "network" && (state.selectedNetworkNodeId || state.selectedNetworkLinkId)) {
        event.preventDefault();
        selectNetworkItem(null);
      }
      return;
    }

    if (inEditable || hasModal || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!["physical", "logical", "network"].includes(state.page)) return;
    const view = state.page;
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomCanvas(view, "in");
    } else if (event.key === "-") {
      event.preventDefault();
      zoomCanvas(view, "out");
    } else if (event.key === "0") {
      event.preventDefault();
      resetCamera(view);
    } else if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      fitCanvas(view);
    }
  });

  renderApp();
  await refreshRepositoryStatus();
  await commentsUi.initOnStartup();
  const initialPatch = new URLSearchParams(window.location.search).get("patch");
  if (initialPatch === "yamaha_tf1" || initialPatch === "yamaha_tio" || initialPatch === "dante") {
    launchTf1PatchSheet(initialPatch, { syncUrl: false });
  }
  window.setInterval(refreshRepositoryStatus, 5000);
}

function setPatchUrlParam(targetId) {
  try {
    const url = new URL(window.location.href);
    if (targetId) url.searchParams.set("patch", targetId);
    else url.searchParams.delete("patch");
    window.history.replaceState({}, "", url.toString());
  } catch {
    // Ignore history API restrictions
  }
}

function launchTf1PatchSheet(targetId = "yamaha_tf1", { syncUrl = true } = {}) {
  const isStageBox = targetId === "yamaha_tio";
  const isDante = targetId === "dante";
  if (syncUrl) setPatchUrlParam(isDante ? "dante" : isStageBox ? "yamaha_tio" : "yamaha_tf1");
  openTf1PatchModal({
    container: app,
    initialTab: isDante ? "dante" : isStageBox ? "both" : "inputs",
    initialFilter: isStageBox ? "stagebox" : "all",
    onJumpEntity: (entityId) => {
      const target = entityById.get(entityId);
      if (!target) return;
      if (target.entityType !== "device" && state.page !== "logical") {
        state.page = "logical";
        state.logicalDetailsOpen = true;
      }
      selectDevice(entityId, { keepActiveTrace: state.page === "logical" && isEntityInActiveTrace(entityId) });
      if (state.page === "logical" || state.page === "physical") {
        ensureCanvasPointVisible(state.page, getCanvasPointForSelection(state.page, { deviceId: entityId }));
      } else if (state.page === "inventory") {
        scrollInventoryRowIntoContainer(entityId);
      }
    },
    onClose: () => {
      setPatchUrlParam(null);
    }
  });
}

function focusCanvasOnPoint(view, point, targetScale = 1.9) {
  const svg = document.querySelector(`#${view}-svg`);
  if (!svg || !point) return;
  const camera = state[`${view}Camera`];
  const dimensions = getCanvasDimensions(view);
  const cx = point.x;
  const cy = view === "physical" ? -point.y : point.y;
  camera.scale = Math.min(3.2, Math.max(camera.scale, targetScale));
  camera.x = dimensions.minX + dimensions.width / 2 - cx * camera.scale;
  camera.y = dimensions.minY + dimensions.height / 2 - cy * camera.scale;
  updateCamera(svg, view);
}

function ensureCanvasPointVisible(view, point) {
  const svg = document.querySelector(`#${view}-svg`);
  if (!svg || !point) return;
  const camera = state[`${view}Camera`];
  const dimensions = getCanvasDimensions(view);
  const rect = svg.getBoundingClientRect();
  const pxPerUnit = rect.width > 0 && rect.height > 0
    ? Math.min(rect.width / dimensions.width, rect.height / dimensions.height)
    : 1;
  const visibleWidth = rect.width > 0 && pxPerUnit > 0 ? rect.width / pxPerUnit : dimensions.width;
  const visibleHeight = rect.height > 0 && pxPerUnit > 0 ? rect.height / pxPerUnit : dimensions.height;
  const viewCenterX = dimensions.minX + dimensions.width / 2;
  const viewCenterY = dimensions.minY + dimensions.height / 2;
  const cx = point.x;
  const cy = view === "physical" ? -point.y : point.y;
  const screenX = cx * camera.scale + camera.x;
  const screenY = cy * camera.scale + camera.y;
  const marginX = visibleWidth * 0.38;
  const marginY = visibleHeight * 0.38;
  if (
    Math.abs(screenX - viewCenterX) <= marginX &&
    Math.abs(screenY - viewCenterY) <= marginY
  ) {
    return;
  }
  camera.x = viewCenterX - cx * camera.scale;
  camera.y = viewCenterY - cy * camera.scale;
  updateCamera(svg, view);
}

function getCanvasPointForSelection(view, { deviceId = null, placementId = null, connectionId = null } = {}) {
  if (view === "physical") {
    const physical = resolvePhysicalLayout(state.physicalLayout);
    if (placementId) {
      return physical.placementsById.get(placementId)?.center ?? null;
    }
    if (deviceId) {
      const placements = physical.placementsByDeviceId.get(deviceId) ?? [];
      if (!placements.length) return null;
      const sum = placements.reduce(
        (acc, item) => ({ x: acc.x + item.center.x, y: acc.y + item.center.y }),
        { x: 0, y: 0 }
      );
      return { x: sum.x / placements.length, y: sum.y / placements.length };
    }
    return null;
  }
  if (view === "logical") {
    if (connectionId) {
      return lastLogicalEdgeMidpoints.get(connectionId) ?? null;
    }
    if (deviceId) {
      const unitId = getLogicalHostUnitId(deviceId);
      return state.logicalPositions[unitId] ?? state.logicalPositions[deviceId] ?? null;
    }
  }
  return null;
}

function validateExternalConfiguration(candidateSetup, candidateLogical, candidatePhysical) {
  const errors = [
    ...validateSetup(candidateSetup),
    ...validateLogicalLayout(
      candidateLogical,
      getLogicalEntities(candidateSetup),
      candidateSetup?.site?.id,
      candidateSetup?.connections
    )
  ];
  try {
    const resolved = resolvePhysicalLayout(candidatePhysical);
    const devMap = new Map((candidateSetup?.devices ?? []).map((d) => [d.id, d]));
    for (const zone of resolved.zones) {
      if (zone.zone && !candidateSetup?.site?.zones?.includes(zone.zone)) {
        errors.push(`/zones/${zone.id}/zone: unknown site zone "${zone.zone}"`);
      }
    }
    for (const placement of resolved.resolvedPlacements) {
      const dev = devMap.get(placement.deviceId);
      if (!dev) errors.push(`/placements/${placement.id}: unknown device ID "${placement.deviceId}"`);
      else if (!isPhysicalFloorPlanDevice(dev)) {
        errors.push(`/placements/${placement.id}: non-physical device "${placement.deviceId}"`);
      }
    }
  } catch (err) {
    errors.push(`/physical-layout: ${err?.message || "Invalid physical layout"}`);
  }
  return errors;
}

function getLogicalPinAnchorForComment(comment, resolved) {
  if (!resolved?.point) return null;
  if (comment?.targetType === "connection") {
    return { x: resolved.point.x, y: resolved.point.y - 18, stepX: 24 };
  }
  const targetId = resolved.deviceId ?? comment?.targetId;
  const entity = targetId ? entityById.get(targetId) : null;
  if (!entity) return null;
  if (entity.entityType === "device" && entity.category === "converter") {
    return { x: resolved.point.x + 16, y: resolved.point.y - 16, stepX: 24 };
  }
  const visibleConnections = getVisibleConnections();
  const visibleIds = new Set();
  for (const connection of visibleConnections) {
    visibleIds.add(endpointDeviceId(connection.from));
    visibleIds.add(endpointDeviceId(connection.to));
  }
  for (const endpoint of setup.softwareEndpoints ?? []) {
    if (visibleIds.has(endpoint.id) && endpoint.hostDeviceId) visibleIds.add(endpoint.hostDeviceId);
  }
  const hostedAppsByHost = getLogicalHostedAppsMap(visibleIds);
  const unitId = getLogicalHostUnitId(entity.id);
  const pos = state.logicalPositions[unitId] ?? state.logicalPositions[entity.id];
  if (!pos) return null;
  const frame = getLogicalEntityFrame(entity.id, hostedAppsByHost);
  if (frame.isInsetApp) {
    return { x: frame.rightEdge - 2, y: frame.topEdge + 2, stepX: -26 };
  }
  return {
    x: frame.rightEdge - 2,
    y: frame.unitTopEdge + 1,
    stepX: -26
  };
}

function getLogicalPinVisibility() {
  const visibleConnections = getVisibleConnections();
  const entityIds = new Set();
  const connectionIds = new Set();
  for (const connection of visibleConnections) {
    connectionIds.add(connection.id);
    entityIds.add(endpointDeviceId(connection.from));
    entityIds.add(endpointDeviceId(connection.to));
    if (connection.viaDeviceId) entityIds.add(connection.viaDeviceId);
  }
  for (const endpoint of setup.softwareEndpoints ?? []) {
    if (entityIds.has(endpoint.id) && endpoint.hostDeviceId) entityIds.add(endpoint.hostDeviceId);
  }
  return { entityIds, connectionIds };
}

function getResolutionContext() {
  return {
    setup,
    physicalResolved: resolvePhysicalLayout(state.physicalLayout),
    logicalPositions: state.logicalPositions,
    edgeMidpoints: lastLogicalEdgeMidpoints,
    getLogicalPinAnchor: getLogicalPinAnchorForComment,
    networkPoints: getNetworkPoints(bundledNetworkLayout, entityById)
  };
}

function ensureCommentTargetVisible(targetPage, comment, resolved) {
  if (targetPage === "logical") {
    if (resolved.connectionId) {
      const conn = setup.connections.find((c) => c.id === resolved.connectionId);
      if (conn && !conn.domains.some((d) => state.activeDomains.has(d))) {
        for (const d of conn.domains) state.activeDomains.add(d);
      }
      if (state.traceConnectionIds.size > 0 && !state.traceConnectionIds.has(resolved.connectionId)) {
        clearSignalTrace({ refit: false });
      }
      return;
    }
    if (resolved.deviceId) {
      const hostedIds = (setup.softwareEndpoints ?? [])
        .filter((ep) => ep.hostDeviceId === resolved.deviceId)
        .map((ep) => ep.id);
      const targetIds = new Set([resolved.deviceId, ...hostedIds]);
      const matchingConns = setup.connections.filter((c) =>
        targetIds.has(endpointDeviceId(c.from)) ||
        targetIds.has(endpointDeviceId(c.to)) ||
        (c.viaDeviceId && targetIds.has(c.viaDeviceId))
      );
      if (
        matchingConns.length > 0 &&
        !matchingConns.some((c) => c.domains.some((d) => state.activeDomains.has(d)))
      ) {
        for (const c of matchingConns) {
          for (const d of c.domains ?? []) state.activeDomains.add(d);
        }
      }
      if (state.traceConnectionIds.size > 0 && !isEntityInActiveTrace(resolved.deviceId)) {
        clearSignalTrace({ refit: false });
      }
    }
    return;
  }

  if ((targetPage === "physical" || targetPage === "inventory") && resolved.deviceId) {
    const visibleList = getVisibleDevices({ physicalOnly: targetPage === "physical" });
    if (!visibleList.some((d) => d.id === resolved.deviceId)) {
      state.deviceSearch = "";
      state.deviceZone = "all";
      const domains = deviceDomainsById.get(resolved.deviceId);
      if (domains?.size) {
        for (const d of domains) state.activeDomains.add(d);
      } else {
        state.activeDomains = new Set(SIGNAL_DOMAINS);
      }
    }
  }
}

function applySelectionForComment(comment, resolved) {
  if (comment?.targetType === "spot") {
    setCanvasSelection([]);
  } else if (resolved.placementId) {
    setCanvasSelection([{ type: "placement", id: resolved.placementId }]);
  } else if (resolved.deviceId) {
    setCanvasSelection([{ type: "device", id: resolved.deviceId }]);
  } else if (resolved.connectionId) {
    setCanvasSelection([{ type: "connection", id: resolved.connectionId }]);
  } else if (resolved.zoneId && comment?.targetType === "zone") {
    setCanvasSelection([{ type: "zone", id: resolved.zoneId }]);
  } else if (resolved.passiveId) {
    setCanvasSelection([{ type: "passive", id: resolved.passiveId }]);
  }
}

function scrollInventoryRowIntoContainer(deviceId) {
  if (!deviceId) return;
  const tableScroll = app.querySelector(".table-scroll");
  const row = tableScroll?.querySelector(`tr[data-device-row="${CSS.escape(deviceId)}"]`);
  if (!tableScroll || !row) return;
  const scrollRect = tableScroll.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const targetTop = Math.max(
    0,
    tableScroll.scrollTop + (rowRect.top - scrollRect.top) - (scrollRect.height - rowRect.height) / 2
  );
  tableScroll.scrollTo({ top: targetTop, behavior: "smooth" });
}

const commentsUi = createCommentsController({
  getCurrentPage: () => state.page,
  getConfig: () => ({
    setup,
    logicalLayout: {
      ...logicalLayout,
      flowDirection: state.logicalFlowDirection,
      positions: state.logicalPositions
    },
    physicalLayout: state.physicalLayout
  }),
  getResolutionContext,
  onFeedbackChanged: () => {
    renderApp();
  },
  onHeaderRefresh: () => {
    commentsUi.renderHeaderButton(app.querySelector("#comments-header-slot"));
    commentsUi.renderTopBanners(app.querySelector("#comments-banners"));
  },
  refreshFeedbackPins: () => {
    if (state.page === "physical") {
      const visibleDeviceIds = new Set(getVisibleDevices({ physicalOnly: true }).map((d) => d.id));
      commentsUi.appendPinsToSvg(app.querySelector("#physical-svg g[id$='viewport']"), "physical", {
        deviceIds: visibleDeviceIds
      });
    } else if (state.page === "logical") {
      commentsUi.appendPinsToSvg(
        app.querySelector("#logical-svg g[id$='viewport']"),
        "logical",
        getLogicalPinVisibility()
      );
    } else if (state.page === "network") {
      appendNetworkPins();
    }
  },
  onPinSelected: (comment, resolved) => {
    if (resolved.view === "network") {
      selectNetworkItem(comment);
      return;
    }
    applySelectionForComment(comment, resolved);
    renderApp();
    if ((state.page === "physical" || state.page === "logical") && resolved.point) {
      ensureCanvasPointVisible(state.page, resolved.point);
    }
  },
  focusResolvedFeedback: (comment, resolved) => {
    const targetPage = resolved.view === "device" ? "inventory" : resolved.view;
    if (["physical", "logical", "network", "inventory"].includes(targetPage) && state.page !== targetPage) {
      state.page = targetPage;
      state.logicalNeedsFit = targetPage === "logical";
    }
    if (targetPage === "physical" || targetPage === "inventory") {
      state.showSidePanel = true;
    }
    if (targetPage === "network") {
      state.networkTraffic = new Set(bundledNetworkLayout.trafficTypes.map((type) => type.id));
      selectNetworkItem(comment);
      focusCanvasOnPoint("network", resolved.point, 1.45);
      return;
    }
    ensureCommentTargetVisible(targetPage, comment, resolved);
    applySelectionForComment(comment, resolved);
    renderApp();
    if (targetPage === "physical" || targetPage === "logical") {
      const targetScale = targetPage === "physical" ? 2.1 : 1.45;
      const liveResolved = targetPage === "logical" || !resolved.point
        ? resolveCommentAnchor(comment, getResolutionContext())
        : resolved;
      const focusPoint = liveResolved?.point ?? resolved.point;
      if (focusPoint) {
        focusCanvasOnPoint(targetPage, focusPoint, targetScale);
      }
    } else if (targetPage === "inventory" && resolved.deviceId) {
      const hostDeviceId = (setup.softwareEndpoints ?? []).find((ep) => ep.id === resolved.deviceId)?.hostDeviceId;
      scrollInventoryRowIntoContainer(hostDeviceId ?? resolved.deviceId);
    }
  },
  getHistoricalSnapshot: () => historicalSnapshot,
  enterHistoricalSnapshot: ({ sha, sourceLabel, setup: histSetup, logicalLayout: histLogical, physicalLayout: histPhysical }) => {
    const errors = validateExternalConfiguration(histSetup, histLogical, histPhysical);
    if (errors.length) return false;
    if (!liveSnapshotBackup) {
      liveSnapshotBackup = {
        setup: structuredClone(setup),
        logicalLayout: structuredClone(logicalLayout),
        physicalLayout: structuredClone(physicalLayout),
        logicalFlowDirection: state.logicalFlowDirection,
        logicalPositions: structuredClone(state.logicalPositions),
        physicalLayoutState: structuredClone(state.physicalLayout),
        editorAvailable: editorState.available,
        editorMessage: editorState.message
      };
    }
    setup = structuredClone(histSetup);
    logicalLayout = structuredClone(histLogical);
    physicalLayout = structuredClone(histPhysical);
    state.logicalFlowDirection = logicalLayout.flowDirection ?? "left-to-right";
    state.logicalPositions = structuredClone(logicalLayout.positions);
    state.physicalLayout = structuredClone(physicalLayout);
    state.physicalMoveUnlocked = false;
    state.moveNode = false;
    state.placingTarget = null;
    clearSignalTrace({ refit: false });
    state.logicalNeedsFit = true;
    editorState.available = false;
    editorState.message = `Read-only historical snapshot (${sha})`;
    historicalSnapshot = { sha, sourceLabel };
    rebuildDeviceIndexes();
    renderApp();
    return true;
  },
  exitHistoricalSnapshot: () => {
    if (!liveSnapshotBackup) {
      historicalSnapshot = null;
      renderApp();
      return;
    }
    setup = liveSnapshotBackup.setup;
    logicalLayout = liveSnapshotBackup.logicalLayout;
    physicalLayout = liveSnapshotBackup.physicalLayout;
    state.logicalFlowDirection = liveSnapshotBackup.logicalFlowDirection;
    state.logicalPositions = liveSnapshotBackup.logicalPositions;
    state.physicalLayout = liveSnapshotBackup.physicalLayoutState;
    editorState.available = liveSnapshotBackup.editorAvailable;
    editorState.message = liveSnapshotBackup.editorMessage;
    liveSnapshotBackup = null;
    historicalSnapshot = null;
    clearSignalTrace({ refit: false });
    state.logicalNeedsFit = true;
    rebuildDeviceIndexes();
    renderApp();
  }
});

function renderFatal(title, errors) {
  app.innerHTML = `
    <main class="fatal-screen">
      <div class="brand-mark" aria-hidden="true">AV</div>
      <p class="eyebrow">CCIC-SV SYSTEM MAP</p>
      <h1>${escapeHtml(title)}</h1>
      <p>The map is not rendered because its source data needs attention.</p>
      <ul>${errors.map((error) => `<li>${escapeHtml(error)}</li>`).join("")}</ul>
      <a href="../configuration/ccic-sv-setup.json">Open setup data</a>
    </main>
  `;
}

function syncPageUrlParam() {
  try {
    const url = new URL(window.location.href);
    if (state.page === "physical") url.searchParams.delete("page");
    else url.searchParams.set("page", state.page);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  } catch {}
}

function trapDialogFocus(event) {
  if (event.key !== "Tab") return;
  const dialog = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].at(-1);
  if (!dialog) return;
  const focusable = [...dialog.querySelectorAll("a[href], button, input, select, textarea, [tabindex]")]
    .filter((el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length > 0);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable.at(-1);
  const outside = !dialog.contains(document.activeElement);
  if (outside || (event.shiftKey && (document.activeElement === first || document.activeElement === dialog))) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function renderApp() {
  syncPageUrlParam();
  const prevTableScrollTop = state.page === "inventory"
    ? (app.querySelector(".table-scroll")?.scrollTop ?? 0)
    : 0;
  app.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <a class="brand-lockup" href="./" aria-label="CCIC-SV AV system map home">
          <span class="brand-mark" aria-hidden="true">AV</span>
          <span><strong>CCIC-SV</strong><small>Audio &amp; video system map</small></span>
        </a>
        <div class="header-meta">
          <div class="repo-status" id="repo-status" role="status" aria-live="polite"></div>
          <div id="comments-header-slot"></div>
          <a class="source-link" href="https://github.com/binnneal/ccic-sv/tree/main/audio-video/configuration">Configuration source <span aria-hidden="true">↗</span></a>
        </div>
      </header>

      <main class="main-content">
        <div id="comments-banners"></div>
        <nav class="mode-tabs" aria-label="System map views">
          ${[
            ["physical", "Physical"],
            ["logical", "Logical"],
            ["network", "Network"],
            ["inventory", "Device"]
          ].map(([id, label]) => `
            <button type="button" class="mode-tab ${state.page === id ? "active" : ""}" data-page="${id}" aria-current="${state.page === id ? "page" : "false"}">
              <span>${label}</span>
            </button>
          `).join("")}
        </nav>

        <section id="workspace" class="workspace"></section>
      </main>
    </div>
  `;

  for (const tab of app.querySelectorAll("[data-page]")) {
    tab.addEventListener("click", () => {
      const targetPage = tab.dataset.page;
      const navigate = () => {
        flushLayoutSave();
        closeContextMenu();
        state.page = targetPage;
        state.moveNode = false;
        state.physicalMoveUnlocked = false;
        state.placingTarget = null;
        reconcileSelectionForPage(targetPage);
        renderApp();
        if (targetPage === "physical" || targetPage === "logical") {
          const point = getCanvasPointForSelection(targetPage, {
            deviceId: state.selectedDeviceId,
            placementId: state.selectedPlacementId,
            connectionId: state.selectedConnectionId
          });
          if (point) ensureCanvasPointVisible(targetPage, point);
        }
      };
      const dirtyForm = app.querySelector(".modal-backdrop [data-device-form][data-dirty='true'], .modal-backdrop [data-batch-edit-form][data-dirty='true'], .modal-backdrop [data-zone-form][data-dirty='true'], .modal-backdrop [data-passive-object-form][data-dirty='true']");
      if (dirtyForm) {
        closeModal(false, navigate);
        return;
      }
      navigate();
    });
  }

  const workspace = app.querySelector("#workspace");
  if (state.page === "inventory") {
    renderInventory(workspace);
    if (prevTableScrollTop > 0) {
      const tableScroll = workspace.querySelector(".table-scroll");
      if (tableScroll) tableScroll.scrollTop = prevTableScrollTop;
    }
  }
  if (state.page === "logical") renderLogical(workspace);
  if (state.page === "network") renderNetwork(workspace);
  if (state.page === "physical") renderPhysical(workspace);
  workspace.querySelector("[data-action='toggle-side-panel']")?.addEventListener("click", () => {
    if (state.page === "logical") {
      state.logicalDetailsOpen = !state.logicalDetailsOpen;
    } else if (state.page === "network") {
      state.networkDetailsOpen = !state.networkDetailsOpen;
    } else {
      state.showSidePanel = !state.showSidePanel;
    }
    renderApp();
  });
  renderRepositoryStatus();
  commentsUi.renderHeaderButton(app.querySelector("#comments-header-slot"));
  commentsUi.renderTopBanners(app.querySelector("#comments-banners"));
  commentsUi.renderDrawer();
}

async function refreshRepositoryStatus() {
  if (!editorState.available) {
    repoStatus = { gitAvailable: false, files: [], diff: "", pullRequest: null, error: editorState.message };
    renderRepositoryStatus();
    return;
  }
  try {
    const response = await fetch("/api/status", { cache: "no-store" });
    const status = await response.json();
    if (!response.ok) throw new Error(status.error ?? "Git status could not be read.");
    repoStatus = status;
  } catch (error) {
    repoStatus = { gitAvailable: false, files: [], diff: "", pullRequest: null, error: error.message };
  }
  renderRepositoryStatus();
}

function renderRepositoryStatus() {
  const container = app.querySelector("#repo-status");
  if (!container) return;
  if (!editorState.available) {
    container.innerHTML = `<span class="status-pill read-only-status"><span class="status-dot"></span>${escapeHtml(editorState.message)}</span>`;
    return;
  }
  if (!repoStatus.gitAvailable) {
    container.innerHTML = `<span class="status-pill status-error" title="${escapeHtml(repoStatus.error)}">Git status unavailable · editor active</span>`;
    return;
  }
  if (repoStatus.files.length) {
    const unsaved = editorState.pendingChanges ? " · unsaved edits" : "";
    const submission = repoStatus.pullRequest
      ? ` · PR #${repoStatus.pullRequest.number} submitted`
      : ` · not submitted${unsaved}`;
    container.innerHTML = `<button type="button" class="repo-status-button has-changes" id="show-repository-diff"><span class="status-dot"></span>${repoStatus.files.length} local config file${repoStatus.files.length === 1 ? "" : "s"}${submission}</button>`;
    container.querySelector("#show-repository-diff").addEventListener("click", showRepositoryDiff);
    return;
  }
  if (editorState.pendingChanges) {
    container.innerHTML = `<span class="status-pill status-pending"><span class="status-dot"></span>Unsaved edits · not yet written</span>`;
    return;
  }
  container.innerHTML = `<span class="status-pill"><span class="status-dot"></span>No unsubmitted config changes</span>`;
}

function showRepositoryDiff() {
  const files = repoStatus.files.map((file) => `
    <li><code>${escapeHtml(file.status || "M")}</code> ${escapeHtml(file.path)}</li>
  `).join("");
  const diff = repoStatus.diff
    ? `<pre class="diff-preview">${escapeHtml(repoStatus.diff)}</pre>`
    : `<p class="muted-copy">Git reports changed files, but no tracked text diff is available (for example, a new untracked file).</p>`;
  const pullRequest = repoStatus.pullRequest
    ? `<p>Submitted for review in <a href="${escapeHtml(repoStatus.pullRequest.url)}" target="_blank" rel="noopener noreferrer">PR #${repoStatus.pullRequest.number}</a>.</p>`
    : "";
  const submitButton = editorState.available && !repoStatus.pullRequest
    ? `<button type="button" class="primary-button" id="create-config-pr">Review config-only PR</button>`
    : "";
  const modal = showModal(repoStatus.pullRequest ? "Configuration PR submitted" : "Local changes · not submitted", `
    <p>These configuration files differ from the committed repository source.</p>
    ${pullRequest}
    <ul class="changed-file-list">${files}</ul>${diff}
    <div class="form-actions">${submitButton}</div>
  `);
  modal.querySelector("#create-config-pr")?.addEventListener("click", showConfigurationPrDialog);
}

async function showConfigurationPrDialog() {
  if (editorState.pendingChanges) {
    showModal("Save edits before submitting", `<p>Save or cancel the current unsaved edit before creating a configuration pull request.</p>`);
    return;
  }
  const modal = showModal("Create configuration PR", `<p role="status">Comparing the approved configuration files with the GitHub default branch…</p>`);
  try {
    const response = await fetch("/api/config-pr-preview", { cache: "no-store" });
    const preview = await response.json();
    if (!response.ok) throw new Error(preview.error ?? "Could not preview configuration changes.");
    if (!modal.isConnected) return;
    if (!preview.files.length) {
      modal.querySelector(".modal-body").innerHTML = `<p>No configuration differences were found against <code>${escapeHtml(preview.baseBranch)}</code>. No pull request is needed.</p>`;
      return;
    }

    const filePreviews = preview.files.map((file) => `
      <details class="config-pr-file">
        <summary>${escapeHtml(file.status)} · ${escapeHtml(file.path)}</summary>
        <div class="config-pr-contents">
          <div><strong>GitHub base</strong><pre class="diff-preview">${escapeHtml(file.baseContent || "(file does not exist on the base branch)")}</pre></div>
          <div><strong>Local configuration</strong><pre class="diff-preview">${escapeHtml(file.content)}</pre></div>
        </div>
      </details>
    `).join("");
    modal.querySelector(".modal-body").innerHTML = `
      <form class="device-form" data-config-pr-form>
        <p class="form-intro">The PR is based on <code>${escapeHtml(preview.baseBranch)}</code> and includes only changed configuration files. App code and the local working tree are untouched.</p>
        <p class="form-intro">GitHub authentication uses the local server's <code>CCIC_GITHUB_TOKEN</code> environment variable. The token is never sent to the browser.</p>
        <div class="form-grid"><label>Pull-request title<input name="title" value="Update CCIC-SV audio/video configuration" required maxlength="120"></label></div>
        <label class="form-wide">Description<textarea name="body" rows="3" maxlength="10000">Updates the validated CCIC-SV audio/video configuration.</textarea></label>
        <section class="config-pr-preview"><h3>Configuration-only preview</h3>${filePreviews}</section>
        <div class="form-error" id="config-pr-error" role="alert" hidden></div>
        <div class="form-actions"><button type="button" class="secondary-button" data-cancel-pr>Cancel</button><button type="submit" class="primary-button">Create pull request</button></div>
      </form>
    `;

    const form = modal.querySelector("[data-config-pr-form]");
    form.querySelector("[data-cancel-pr]").addEventListener("click", () => closeModal(true));
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      const errorBox = form.querySelector("#config-pr-error");
      submit.disabled = true;
      submit.textContent = "Creating pull request…";
      errorBox.hidden = true;
      try {
        const response = await fetch("/api/config-pr", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: form.elements.title.value,
            body: form.elements.body.value,
            expectedBaseSha: preview.baseSha,
            expectedVersions: preview.versions
          })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "GitHub did not create the pull request.");
        repoStatus.pullRequest = result;
        await refreshRepositoryStatus();
        showModal("Pull request created", `
          <p>Configuration PR #${result.number} is ready for review.</p>
          <p><a href="${escapeHtml(result.url)}" target="_blank" rel="noopener noreferrer">Open PR #${result.number} on GitHub ↗</a></p>
          <p class="muted-copy">${result.files.length} configuration file${result.files.length === 1 ? "" : "s"} submitted. No application-code files were included, and the local working tree was not changed.</p>
        `);
      } catch (error) {
        if (!form.isConnected) return;
        errorBox.textContent = error instanceof TypeError && error.message === "Failed to fetch"
          ? "The local editor connection failed during submission. Check GitHub for a created pull request before retrying."
          : error.message;
        errorBox.hidden = false;
        submit.disabled = false;
        submit.textContent = "Create pull request";
      }
    });
  } catch (error) {
    if (modal.isConnected) {
      modal.querySelector(".modal-body").innerHTML = `<div class="form-error" role="alert">${escapeHtml(error.message)}</div><p class="muted-copy">If authentication or permissions are the issue, use a fine-grained PAT limited to this repository with <strong>Contents: Read and write</strong> and <strong>Pull requests: Read and write</strong>. Configure it as <code>CCIC_GITHUB_TOKEN</code> before restarting the local editor.</p>`;
    }
  }
}

function showModal(title, content) {
  const opener = document.activeElement;
  closeModal(true);
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <section class="app-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1">
      <header class="modal-header"><h2 id="modal-title">${escapeHtml(title)}</h2><button type="button" class="modal-close" aria-label="Close dialog">×</button></header>
      <div class="modal-body">${content}</div>
    </section>
  `;
  app.append(backdrop);
  backdrop._opener = opener;
  backdrop.querySelector(".modal-close").addEventListener("click", () => closeModal());
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) closeModal();
  });
  backdrop.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeModal();
    }
  });
  backdrop.querySelector(".modal-close").focus();
  return backdrop.querySelector(".app-modal");
}

function showConfirmOverlay({ title, message, details = [], buttons }) {
  app.querySelector(".confirm-overlay")?.remove();
  const overlay = document.createElement("div");
  overlay.className = "modal-backdrop confirm-overlay";
  const dialog = document.createElement("section");
  dialog.className = "app-modal confirm-modal";
  dialog.setAttribute("role", "alertdialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "confirm-modal-title");

  const header = document.createElement("header");
  header.className = "modal-header";
  const heading = document.createElement("h2");
  heading.id = "confirm-modal-title";
  heading.textContent = title;
  header.append(heading);

  const body = document.createElement("div");
  body.className = "modal-body";
  const paragraph = document.createElement("p");
  paragraph.textContent = message;
  body.append(paragraph);

  if (details.length) {
    const list = document.createElement("ul");
    list.className = "changed-file-list";
    for (const item of details) {
      const li = document.createElement("li");
      li.textContent = item;
      list.append(li);
    }
    body.append(list);
  }

  const actions = document.createElement("div");
  actions.className = "form-actions";
  const dismiss = () => overlay.remove();
  for (const config of buttons) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = config.className ?? "secondary-button";
    btn.textContent = config.label;
    if (config.testId) btn.dataset.confirmAction = config.testId;
    btn.addEventListener("click", () => {
      dismiss();
      config.onClick?.();
    });
    actions.append(btn);
  }
  body.append(actions);
  dialog.append(header, body);
  overlay.append(dialog);
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
  });
  app.append(overlay);
  actions.querySelector("button")?.focus();
}

function closeModal(force = false, onClosed = null) {
  const backdrop = app.querySelector(".modal-backdrop:not(.confirm-overlay)");
  if (!backdrop) {
    onClosed?.();
    return;
  }
  const form = backdrop.querySelector("[data-device-form], [data-batch-edit-form], [data-zone-form], [data-passive-object-form]");
  const placementPicker = backdrop.querySelector(".placement-device-list");
  if (!force && form?.dataset.dirty === "true") {
    showConfirmOverlay({
      title: "Unsaved configuration edits",
      message: "Save your edits to the local configuration before leaving, or discard them?",
      buttons: [
        {
          label: "Cancel",
          className: "secondary-button",
          testId: "cancel"
        },
        {
          label: "Discard",
          className: "danger-button",
          testId: "discard",
          onClick: () => closeModal(true, onClosed)
        },
        {
          label: "Save",
          className: "primary-button",
          testId: "save",
          onClick: () => {
            form._afterSave = onClosed;
            form.requestSubmit();
          }
        }
      ]
    });
    return;
  }
  app.querySelector(".confirm-overlay")?.remove();
  backdrop.remove();
  if (backdrop._opener?.isConnected) backdrop._opener.focus();
  if (form) {
    editorState.pendingChanges = false;
    renderRepositoryStatus();
  }
  if (placementPicker) {
    state.pendingPlacement = null;
    state.placementCandidate = null;
    if (state.page === "physical") renderPhysicalScene(app.querySelector("#workspace"));
  }
  onClosed?.();
}

function renderCategoryControlMarkup({
  label = "Type",
  categories,
  selectedCategory = "",
  defaultRenameFrom = "",
  allowUnchanged = false
}) {
  const renameDefault = defaultRenameFrom || selectedCategory || categories[0] || "";
  return `
    <div class="category-editor-field form-span-2" data-category-control data-category-mode="existing">
      <div class="category-editor-header">
        <span class="field-label">${escapeHtml(label)}</span>
        <div class="category-mode-tabs" role="group" aria-label="${escapeHtml(label)} action">
          <button type="button" class="category-mode-btn active" data-category-mode-btn="existing" aria-pressed="true">Existing</button>
          <button type="button" class="category-mode-btn" data-category-mode-btn="new" aria-pressed="false">＋ New type</button>
          <button type="button" class="category-mode-btn" data-category-mode-btn="rename" aria-pressed="false">Rename type</button>
        </div>
      </div>
      <div class="category-mode-panel" data-category-panel="existing">
        <select name="category" aria-label="${escapeHtml(label)}" ${allowUnchanged ? "" : "required"}>
          ${allowUnchanged ? `<option value="" ${!selectedCategory ? "selected" : ""}>Leave unchanged</option>` : ""}
          ${categories.map((item) => `<option value="${escapeHtml(item)}" ${item === selectedCategory ? "selected" : ""}>${escapeHtml(getDeviceCategoryLabel(item))}</option>`).join("")}
        </select>
      </div>
      <div class="category-mode-panel" data-category-panel="new" hidden>
        <input type="text" name="newCategory" maxlength="64" placeholder="e.g. Wireless Mic, Lighting Console" aria-label="New device type name">
        <small class="category-hint" data-new-category-preview>Enter a new type name (saved as lowercase key, e.g. wireless_mic).</small>
      </div>
      <div class="category-mode-panel category-rename-grid" data-category-panel="rename" hidden>
        <label>Existing type<select name="renameCategoryFrom">${categories.map((item) => `<option value="${escapeHtml(item)}" ${item === renameDefault ? "selected" : ""}>${escapeHtml(getDeviceCategoryLabel(item))}</option>`).join("")}</select></label>
        <label>Rename to<input type="text" name="renameCategoryTo" maxlength="64" placeholder="New type name"></label>
        <small class="category-hint form-span-2" data-rename-category-preview></small>
      </div>
    </div>
  `;
}

function bindCategoryControl(form, { allowUnchanged = false } = {}) {
  const control = form.querySelector("[data-category-control]");
  if (!control) return;
  const existingSelect = control.querySelector('select[name="category"]');
  const newInput = control.querySelector('input[name="newCategory"]');
  const newPreview = control.querySelector("[data-new-category-preview]");
  const renameFromSelect = control.querySelector('select[name="renameCategoryFrom"]');
  const renameToInput = control.querySelector('input[name="renameCategoryTo"]');
  const renamePreview = control.querySelector("[data-rename-category-preview]");

  const updateNewPreview = () => {
    const normalized = normalizeDeviceCategory(newInput.value);
    if (!newInput.value.trim()) {
      newPreview.textContent = "Enter a new type name (saved as lowercase key, e.g. wireless_mic).";
      return;
    }
    if (!normalized) {
      newPreview.textContent = "Use letters or numbers for the type name.";
      return;
    }
    newPreview.textContent = `Saved as "${normalized}" · shown as "${getDeviceCategoryLabel(normalized)}".`;
  };

  const updateRenamePreview = () => {
    const fromCat = renameFromSelect.value;
    const count = setup.devices.filter((device) => device.category === fromCat).length;
    const normalized = normalizeDeviceCategory(renameToInput.value);
    const targetText = normalized ? ` → "${getDeviceCategoryLabel(normalized)}" (${normalized})` : "";
    const converterNote = fromCat === "converter"
      ? ' Note: inline converter map styling applies specifically to "converter".'
      : "";
    renamePreview.textContent = `Renames "${getDeviceCategoryLabel(fromCat)}"${targetText} across ${count} device group${count === 1 ? "" : "s"}.${converterNote}`;
  };

  const setMode = (mode) => {
    control.dataset.categoryMode = mode;
    control.querySelectorAll("[data-category-mode-btn]").forEach((btn) => {
      const active = btn.dataset.categoryModeBtn === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    control.querySelectorAll("[data-category-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.categoryPanel !== mode;
    });
    existingSelect.required = !allowUnchanged && mode === "existing";
    newInput.required = mode === "new";
    renameToInput.required = mode === "rename";
    if (mode === "new") {
      updateNewPreview();
      newInput.focus();
    } else if (mode === "rename") {
      if (existingSelect.value) renameFromSelect.value = existingSelect.value;
      updateRenamePreview();
      renameToInput.focus();
    }
  };

  control._setExistingCategory = (category) => {
    setMode("existing");
    if (category && [...existingSelect.options].some((option) => option.value === category)) {
      existingSelect.value = category;
    }
  };

  control.querySelectorAll("[data-category-mode-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setMode(btn.dataset.categoryModeBtn);
      markDeviceFormDirty(form);
    });
  });
  newInput.addEventListener("input", updateNewPreview);
  renameFromSelect.addEventListener("change", updateRenamePreview);
  renameToInput.addEventListener("input", updateRenamePreview);
  updateNewPreview();
  updateRenamePreview();
}

function showDeviceForm(deviceId = null, placement = null, { duplicateFromId = null } = {}) {
  if (!editorState.available) {
    showModal("Local editing unavailable", `<p>This view is read-only. Run the viewer from the repository checkout to edit configuration files locally.</p>`);
    return;
  }
  const device = deviceId ? deviceById.get(deviceId) : null;
  const duplicateSource = !device && duplicateFromId ? deviceById.get(duplicateFromId) : null;
  const draft = duplicateSource ? createDuplicateDeviceDraft(setup, duplicateSource.id) : device;
  const zones = setup.site.zones ?? [...new Set(setup.devices.map((item) => item.zone))];
  const categories = getDeviceCategories(setup);
  const editablePortIds = !device;
  const portRows = draft?.ports.map((port) => renderPortRow(port, { editableId: editablePortIds })).join("") ?? "";
  const zone = draft?.zone ?? placement?.zone ?? zones[0] ?? "";
  const showPortFilter = (draft?.ports.length ?? 0) > 6;
  const placementZoneRecord = placement?.parentId
    ? state.physicalLayout.zones.find((item) => item.id === placement.parentId)
    : null;
  const showFloorPlanCheckbox = Boolean(!device && placementZoneRecord);
  const canPlaceInitially = showFloorPlanCheckbox && isPhysicalFloorPlanDevice({
    zone,
    logicalOnly: Boolean(draft?.logicalOnly)
  });
  const modalTitle = device
    ? "Edit device group"
    : duplicateSource
      ? `Duplicate "${duplicateSource.name}"`
      : "Create device group";
  const sortedCopyDevices = [...setup.devices].sort((a, b) => a.name.localeCompare(b.name));
  const startFromMarkup = !device && !duplicateSource
    ? `
      <div class="start-from-bar" data-start-from-bar>
        <div class="start-from-head">
          <span class="field-label">Start from (optional)</span>
          <select id="device-form-copy-existing" name="copyExistingDevice" data-copy-existing-device aria-label="Copy settings and ports from an existing device">
            <option value="">Copy an existing device…</option>
            ${sortedCopyDevices.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)} (${escapeHtml(getDeviceCategoryLabel(item.category))})</option>`).join("")}
          </select>
        </div>
        <div class="preset-chip-row" role="group" aria-label="Starter device templates">
          ${DEVICE_STARTER_TEMPLATES.map((template) => `
            <button type="button" class="preset-chip" data-device-template="${escapeHtml(template.id)}">${escapeHtml(template.label)}</button>
          `).join("")}
        </div>
        <p class="start-from-status" data-start-from-status hidden></p>
      </div>
    `
    : duplicateSource
      ? `<p class="duplicate-banner">Duplicating from <strong>${escapeHtml(duplicateSource.name)}</strong> — metadata and ${draft.ports.length} port${draft.ports.length === 1 ? "" : "s"} copied (port IDs are editable; connections and hosted apps are not copied).</p>`
      : "";
  const modal = showModal(modalTitle, `
    <form class="device-form" data-device-form data-draft-image="${escapeHtml(draft?.image ?? "")}">
      <p class="form-intro">Changes are validated and saved to the local repository configuration. They are not submitted automatically.</p>
      ${startFromMarkup}
      <div class="form-grid">
        <label>Device ID<input name="id" value="${escapeHtml(draft?.id ?? "")}" placeholder="generated_from_name" pattern="[a-zA-Z0-9_\\-]+"></label>
        <label>Device name<input name="name" value="${escapeHtml(draft?.name ?? "")}" required maxlength="120"></label>
        ${renderCategoryControlMarkup({
          label: "Type",
          categories,
          selectedCategory: draft?.category ?? categories[0] ?? "computer",
          defaultRenameFrom: draft?.category ?? categories[0] ?? "computer",
          allowUnchanged: false
        })}
        <label>Zone<select name="zone" required>${zones.map((item) => `<option value="${escapeHtml(item)}" ${item === zone ? "selected" : ""}>${escapeHtml(item)}</option>`).join("")}</select></label>
        <label>Model<input name="model" value="${escapeHtml(draft?.model ?? "")}" maxlength="120"></label>
        <label>Grouped quantity<input name="quantity" type="number" min="1" step="1" value="${draft?.quantity ?? ""}" placeholder="Optional"></label>
        <label>Power / amplification<select name="amplification">
          <option value="" ${!draft?.amplification ? "selected" : ""}>Unspecified</option>
          <option value="active" ${draft?.amplification === "active" ? "selected" : ""}>Active (Powered)</option>
          <option value="passive" ${draft?.amplification === "passive" ? "selected" : ""}>Passive</option>
        </select></label>
        <label class="form-span-2">User manual URL (HTTPS)<input name="manualUrl" type="url" value="${escapeHtml(draft?.manualUrl ?? "")}" placeholder="https://.../manual.pdf" maxlength="512"></label>
        <label class="checkbox-field form-span-2"><input type="checkbox" name="logicalOnly" ${draft?.logicalOnly ? "checked" : ""}><span>Logical / non-physical only <small>(skip on Physical floor plan; Inline and Cloud zones are always skipped)</small></span></label>
        ${showFloorPlanCheckbox ? `<label class="checkbox-field form-span-2" data-floor-plan-toggle><input type="checkbox" name="placeOnFloorPlan" ${canPlaceInitially ? "checked" : ""} ${canPlaceInitially ? "" : "disabled"}><span>Place on floor plan in <strong>${escapeHtml(placementZoneRecord.label)}</strong> <small>(auto-placed in a non-overlapping slot)</small></span></label>` : ""}
      </div>
      <label class="form-wide">Notes<textarea name="notes" rows="3" maxlength="1000">${escapeHtml(draft?.notes ?? "")}</textarea></label>
      <section class="port-editor-section">
        <div class="form-section-heading"><div><h3>Ports (<span data-port-count>${draft?.ports.length ?? 0}</span>)</h3><p>${device ? "Keep existing IDs for ports used by connections." : "Port IDs can be edited freely before saving this new device."}</p></div><button type="button" class="secondary-button" data-add-port>＋ Add port</button></div>
        <div class="port-filter-bar" data-port-filter-bar ${showPortFilter ? "" : "hidden"}>
          <input type="search" id="device-form-port-search" name="formPortSearch" data-form-port-search placeholder="Filter ports by ID, label, channel, protocol…" aria-label="Filter editable ports">
          <select id="device-form-port-direction" name="formPortDirection" data-form-port-direction aria-label="Filter ports by direction">
            <option value="all">All directions</option>
            <option value="input">Inputs</option>
            <option value="output">Outputs</option>
            <option value="bidirectional">Bidirectional</option>
          </select>
          <span class="port-filter-status" data-form-port-status></span>
        </div>
        <div class="port-editor-list">${portRows}</div>
      </section>
      <div class="form-error" id="device-form-errors" role="alert" hidden></div>
      <div class="form-actions sticky-form-actions">
        <button type="button" class="secondary-button" data-cancel-form>Cancel</button>
        ${!device ? `<button type="submit" class="secondary-button" data-save-mode="duplicate-another">Save &amp; duplicate another</button>` : ""}
        <button type="submit" class="primary-button" data-save-mode="save">${editorState.saving ? "Saving…" : "Save to local config"}</button>
      </div>
    </form>
  `);
  const form = modal.querySelector("[data-device-form]");
  form.dataset.originalId = device?.id ?? "";
  bindCategoryControl(form, { allowUnchanged: false });
  const portSearch = modal.querySelector("[data-form-port-search]");
  const portDirFilter = modal.querySelector("[data-form-port-direction]");
  const portStatus = modal.querySelector("[data-form-port-status]");
  const portFilterBar = modal.querySelector("[data-port-filter-bar]");
  const portCount = modal.querySelector("[data-port-count]");
  const portList = modal.querySelector(".port-editor-list");
  const applyFormPortFilter = () => {
    const rows = [...modal.querySelectorAll(".port-editor-row")];
    portCount.textContent = String(rows.length);
    portFilterBar.hidden = rows.length <= 6 && !portSearch.value.trim() && portDirFilter.value === "all";
    const query = portSearch.value.trim().toLowerCase();
    const direction = portDirFilter.value;
    let shown = 0;
    for (const row of rows) {
      const dirValue = row.querySelector('[data-port-field="direction"]').value;
      const matchesDir = direction === "all" || dirValue === direction;
      const hay = ["id", "label", "protocol", "channel", "notes"]
        .map((field) => row.querySelector(`[data-port-field="${field}"]`)?.value ?? "")
        .join(" ")
        .toLowerCase();
      const matchesQuery = !query || hay.includes(query);
      const visible = matchesDir && matchesQuery;
      row.hidden = !visible;
      if (visible) shown += 1;
    }
    portStatus.textContent = query || direction !== "all" ? `Showing ${shown} of ${rows.length}` : `${rows.length} ports`;
  };
  const syncFloorPlanCheckbox = () => {
    const placeCheckbox = form.elements.placeOnFloorPlan;
    if (!placeCheckbox) return;
    const eligible = isPhysicalFloorPlanDevice({
      zone: form.elements.zone.value,
      logicalOnly: Boolean(form.elements.logicalOnly?.checked)
    });
    placeCheckbox.disabled = !eligible;
    if (!eligible) placeCheckbox.checked = false;
  };
  form.elements.zone?.addEventListener("change", syncFloorPlanCheckbox);
  form.elements.logicalOnly?.addEventListener("change", syncFloorPlanCheckbox);

  const startFromBar = modal.querySelector("[data-start-from-bar]");
  if (startFromBar) {
    const copySelect = startFromBar.querySelector("[data-copy-existing-device]");
    const statusLine = startFromBar.querySelector("[data-start-from-status]");
    const categoryControl = form.querySelector("[data-category-control]");
    const replaceEditablePorts = (ports) => {
      portSearch.value = "";
      portDirFilter.value = "all";
      portList.innerHTML = ports.map((port) => renderPortRow(port, { editableId: true })).join("");
      bindPortRemoval(modal, form, applyFormPortFilter);
      applyFormPortFilter();
    };
    copySelect?.addEventListener("change", () => {
      const sourceId = copySelect.value;
      if (!sourceId) return;
      const copied = createDuplicateDeviceDraft(setup, sourceId);
      const sourceObj = deviceById.get(sourceId);
      startFromBar.querySelectorAll("[data-device-template]").forEach((chip) => chip.classList.remove("active"));
      form.elements.id.value = copied.id;
      form.elements.name.value = copied.name;
      categoryControl?._setExistingCategory?.(copied.category);
      if (zones.includes(copied.zone)) form.elements.zone.value = copied.zone;
      form.elements.model.value = copied.model ?? "";
      form.elements.quantity.value = copied.quantity ?? "";
      if (form.elements.amplification) form.elements.amplification.value = copied.amplification ?? "";
      if (form.elements.manualUrl) form.elements.manualUrl.value = copied.manualUrl ?? "";
      form.elements.logicalOnly.checked = Boolean(copied.logicalOnly);
      form.elements.notes.value = copied.notes ?? "";
      form.dataset.draftImage = copied.image ?? "";
      replaceEditablePorts(copied.ports);
      syncFloorPlanCheckbox();
      statusLine.textContent = `Copied settings and ${copied.ports.length} port${copied.ports.length === 1 ? "" : "s"} from ${sourceObj?.name ?? sourceId} (connections are not copied).`;
      statusLine.hidden = false;
      markDeviceFormDirty(form);
      form.elements.name.focus();
      form.elements.name.select();
    });
    startFromBar.querySelectorAll("[data-device-template]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const template = DEVICE_STARTER_TEMPLATES.find((item) => item.id === chip.dataset.deviceTemplate);
        if (!template) return;
        startFromBar.querySelectorAll("[data-device-template]").forEach((btn) => btn.classList.toggle("active", btn === chip));
        if (copySelect) copySelect.value = "";
        categoryControl?._setExistingCategory?.(template.category);
        if (template.zone === "Inline" && zones.includes("Inline")) {
          form.elements.zone.value = "Inline";
        } else if (!placement?.zone && zones.includes(template.zone)) {
          form.elements.zone.value = template.zone;
        }
        form.elements.logicalOnly.checked = false;
        if (form.elements.amplification) form.elements.amplification.value = "";
        if (form.elements.manualUrl) form.elements.manualUrl.value = "";
        replaceEditablePorts(structuredClone(template.ports));
        syncFloorPlanCheckbox();
        statusLine.textContent = `Applied ${template.label} starter template (${template.ports.length} port${template.ports.length === 1 ? "" : "s"}). Edit freely before saving.`;
        statusLine.hidden = false;
        markDeviceFormDirty(form);
        if (!form.elements.name.value.trim()) form.elements.name.focus();
      });
    });
  }

  portSearch.addEventListener("input", applyFormPortFilter);
  portDirFilter.addEventListener("change", applyFormPortFilter);
  form.addEventListener("input", (event) => {
    if (event.target.matches("[data-form-port-search]")) return;
    markDeviceFormDirty(form);
  });
  form.addEventListener("change", (event) => {
    if (event.target.matches("[data-form-port-direction]")) return;
    markDeviceFormDirty(form);
  });
  modal.querySelector("[data-cancel-form]").addEventListener("click", () => closeModal());
  modal.querySelector("[data-add-port]").addEventListener("click", () => {
    portSearch.value = "";
    portDirFilter.value = "all";
    portList.insertAdjacentHTML("beforeend", renderPortRow({}, { editableId: true }));
    markDeviceFormDirty(form);
    bindPortRemoval(modal, form, applyFormPortFilter);
    applyFormPortFilter();
    portList.lastElementChild?.querySelector("input")?.focus();
  });
  bindPortRemoval(modal, form, applyFormPortFilter);
  applyFormPortFilter();
  if (duplicateSource) {
    form.elements.name.focus();
    form.elements.name.select();
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    for (const row of modal.querySelectorAll(".port-editor-row[hidden]")) row.hidden = false;
    const duplicateAnother = event.submitter?.dataset.saveMode === "duplicate-another";
    saveDeviceForm(form, device, placement, { duplicateAnother });
  });
}

function showBatchDeviceForm() {
  const selectedIds = [...state.selectedDeviceIds];
  const selectedDevices = setup.devices.filter((device) => state.selectedDeviceIds.has(device.id));
  if (!editorState.available || !selectedDevices.length) return;
  const zones = setup.site.zones ?? [...new Set(setup.devices.map((device) => device.zone))];
  const categories = getDeviceCategories(setup);
  const defaultRenameFrom = selectedDevices[0]?.category ?? categories[0] ?? "";
  const modal = showModal("Batch edit device groups", `
    <form class="device-form" data-batch-edit-form>
      <p class="form-intro">Apply only the fields you choose to ${selectedDevices.length} selected physical device group${selectedDevices.length === 1 ? "" : "s"}. You can assign an existing or new type, or rename an existing type across the configuration. IDs, names, ports, and quantities stay unchanged.</p>
      <ul class="changed-file-list">${selectedDevices.map((device) => `<li>${escapeHtml(device.name)}</li>`).join("")}</ul>
      <div class="form-grid">
        ${renderCategoryControlMarkup({
          label: "Device type",
          categories,
          selectedCategory: "",
          defaultRenameFrom,
          allowUnchanged: true
        })}
        <label class="form-span-2">Zone<select name="zone"><option value="">Leave unchanged</option>${zones.map((zone) => `<option value="${escapeHtml(zone)}">${escapeHtml(zone)}</option>`).join("")}</select></label>
      </div>
      <div class="form-error" id="device-form-errors" role="alert" hidden></div>
      <div class="form-actions"><button type="button" class="secondary-button" data-cancel-form>Cancel</button><button type="submit" class="primary-button">Apply to selected groups</button></div>
    </form>
  `);
  const form = modal.querySelector("[data-batch-edit-form]");
  bindCategoryControl(form, { allowUnchanged: true });
  form.addEventListener("input", () => markDeviceFormDirty(form));
  form.addEventListener("change", () => markDeviceFormDirty(form));
  modal.querySelector("[data-cancel-form]").addEventListener("click", () => closeModal());
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity() || editorState.saving) return;
    const categoryMode = form.querySelector("[data-category-control]")?.dataset.categoryMode ?? "existing";
    const changes = { zone: form.elements.zone.value };
    if (categoryMode === "existing") {
      changes.category = form.elements.category.value;
    } else if (categoryMode === "new") {
      changes.newCategory = form.elements.newCategory.value;
    } else if (categoryMode === "rename") {
      changes.renameCategory = {
        from: form.elements.renameCategoryFrom.value,
        to: form.elements.renameCategoryTo.value
      };
    }

    let nextSetup;
    try {
      nextSetup = applyDeviceBatchEdit(setup, selectedIds, changes);
    } catch (error) {
      showFormErrors(form, [error.message]);
      return;
    }

    const nextPhysical = structuredClone(state.physicalLayout);
    const nonPhysicalIds = new Set(
      nextSetup.devices.filter((item) => !isPhysicalFloorPlanDevice(item)).map((item) => item.id)
    );
    nextPhysical.placements = (nextPhysical.placements ?? []).filter((p) => !nonPhysicalIds.has(p.deviceId));
    const nextLogical = {
      ...structuredClone(logicalLayout),
      positions: { ...state.logicalPositions }
    };
    const saved = await persistConfiguration(nextSetup, nextLogical, nextPhysical, form);
    if (saved) {
      const afterSave = form._afterSave;
      form._afterSave = null;
      state.selectedDeviceIds.clear();
      state.selectionAnchorId = null;
      state.batchSelectMode = false;
      setCanvasSelection([]);
      if (afterSave) afterSave();
      else renderApp();
    }
  });
}

function renderPortRow(port = {}, { editableId = false } = {}) {
  return `
    <div class="port-editor-row" data-port-id="${escapeHtml(port.id ?? "")}">
      <label>Port ID<input name="port_id" data-port-field="id" value="${escapeHtml(port.id ?? "")}" required pattern="[a-zA-Z0-9_\\-]+" ${port.id && !editableId ? "readonly" : ""}></label>
      <label>Label<input name="port_label" data-port-field="label" value="${escapeHtml(port.label ?? "")}" required></label>
      <label>Direction<select name="port_direction" data-port-field="direction"><option value="input" ${port.direction === "input" ? "selected" : ""}>Input</option><option value="output" ${port.direction === "output" ? "selected" : ""}>Output</option><option value="bidirectional" ${port.direction === "bidirectional" ? "selected" : ""}>Bidirectional</option></select></label>
      <label>Medium<select name="port_medium" data-port-field="medium"><option value="analog" ${port.medium === "analog" ? "selected" : ""}>Analog</option><option value="digital" ${port.medium === "digital" ? "selected" : ""}>Digital</option><option value="ip" ${port.medium === "ip" ? "selected" : ""}>IP</option></select></label>
      <label>Protocol<input name="port_protocol" data-port-field="protocol" value="${escapeHtml(port.protocol ?? "")}" required></label>
      <label>Channel<input name="port_channel" data-port-field="channel" value="${escapeHtml(port.channel ?? "")}"></label>
      <label class="port-notes">Port notes<input name="port_notes" data-port-field="notes" value="${escapeHtml(port.notes ?? "")}"></label>
      <button type="button" class="text-button remove-port" data-remove-port aria-label="Remove port ${escapeHtml(port.label ?? port.id ?? "")}">Remove</button>
    </div>
  `;
}

function bindPortRemoval(modal, form, onPortRemoved = null) {
  modal.querySelectorAll("[data-remove-port]:not([data-bound])").forEach((button) => {
    button.dataset.bound = "true";
    button.addEventListener("click", () => {
      const row = button.closest(".port-editor-row");
      const portId = row.querySelector('[data-port-field="id"]').value;
      const deviceId = form.dataset.originalId || form.elements.id.value;
      const endpoint = `${deviceId}.${portId}`;
      const dependencies = setup.connections.filter((connection) =>
        connection.from === endpoint || connection.to === endpoint
      );
      if (dependencies.length) {
        showConfirmOverlay({
          title: `Remove port ${portId}?`,
          message: `Port "${portId}" is used by ${dependencies.length} connection${dependencies.length === 1 ? "" : "s"}. Removing this port will also remove the listed connections when you save.`,
          details: dependencies.map((connection) => `${connection.id} · ${connection.from} → ${connection.to}`),
          buttons: [
            { label: "Cancel", className: "secondary-button", testId: "cancel" },
            {
              label: "Remove port and connections",
              className: "danger-button",
              testId: "confirm-remove-port",
              onClick: () => {
                const removed = new Set(JSON.parse(form.dataset.removeConnectionIds ?? "[]"));
                dependencies.forEach((connection) => removed.add(connection.id));
                form.dataset.removeConnectionIds = JSON.stringify([...removed]);
                row.remove();
                markDeviceFormDirty(form);
                onPortRemoved?.();
              }
            }
          ]
        });
        return;
      }
      row.remove();
      markDeviceFormDirty(form);
      onPortRemoved?.();
    });
  });
}

function markDeviceFormDirty(form) {
  form.dataset.dirty = "true";
  editorState.pendingChanges = true;
  renderRepositoryStatus();
}

async function saveDeviceForm(form, existingDevice, placement, { duplicateAnother = false } = {}) {
  if (!form.reportValidity() || editorState.saving) return;
  const portRows = [...form.querySelectorAll(".port-editor-row")];
  const ports = portRows.map((row) => {
    const value = (name) => row.querySelector(`[data-port-field="${name}"]`).value.trim();
    const port = {
      id: value("id"),
      label: value("label"),
      direction: value("direction"),
      medium: value("medium"),
      protocol: value("protocol")
    };
    for (const field of ["channel", "notes"]) {
      if (value(field)) port[field] = value(field);
    }
    return port;
  });
  const name = form.elements.name.value.trim();
  const id = form.elements.id.value.trim() || createDeviceId(name);
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    showFormErrors(form, ["Device ID may contain only letters, numbers, underscores, and hyphens."]);
    return;
  }
  if (entityById.has(id) && id !== existingDevice?.id) {
    showFormErrors(form, [`Device ID "${id}" is already in use.`]);
    return;
  }

  let nextSetup = structuredClone(setup);
  const categoryMode = form.querySelector("[data-category-control]")?.dataset.categoryMode ?? "existing";
  let resolvedCategory = form.elements.category.value;
  try {
    if (categoryMode === "new") {
      const added = addDeviceCategory(nextSetup, form.elements.newCategory.value);
      nextSetup = added.setup;
      resolvedCategory = added.category;
    } else if (categoryMode === "rename") {
      const fromCategory = form.elements.renameCategoryFrom.value;
      const renamed = renameDeviceCategory(nextSetup, fromCategory, form.elements.renameCategoryTo.value);
      nextSetup = renamed.setup;
      resolvedCategory = !existingDevice || existingDevice.category === fromCategory
        ? renamed.category
        : existingDevice.category;
    }
  } catch (error) {
    showFormErrors(form, [error.message]);
    return;
  }

  const draftImage = !existingDevice && isValidDeviceImageName(form.dataset.draftImage)
    ? form.dataset.draftImage
    : "";
  const device = {
    ...(existingDevice ?? {}),
    ...(draftImage ? { image: draftImage } : {}),
    id: existingDevice?.id ?? id,
    name,
    zone: form.elements.zone.value,
    category: resolvedCategory,
    ports
  };
  for (const [field, value] of [
    ["model", form.elements.model.value.trim()],
    ["notes", form.elements.notes.value.trim()]
  ]) {
    if (value) device[field] = value;
    else delete device[field];
  }
  const quantity = form.elements.quantity.value.trim();
  if (quantity) device.quantity = Number(quantity);
  else delete device.quantity;
  const amplification = form.elements.amplification?.value?.trim() ?? "";
  if (isValidAmplification(amplification)) device.amplification = amplification;
  else delete device.amplification;
  const manualUrl = form.elements.manualUrl?.value?.trim() ?? "";
  if (manualUrl) {
    if (!isValidExternalHttpsUrl(manualUrl)) {
      errorBox.textContent = "Manual URL must be a valid HTTPS link (starting with https://).";
      errorBox.hidden = false;
      return;
    }
    device.manualUrl = manualUrl;
  } else {
    delete device.manualUrl;
  }
  if (form.elements.logicalOnly?.checked) device.logicalOnly = true;
  else delete device.logicalOnly;

  const removeConnectionIds = new Set(JSON.parse(form.dataset.removeConnectionIds ?? "[]"));
  nextSetup.connections = nextSetup.connections.filter((connection) => !removeConnectionIds.has(connection.id));
  if (existingDevice) {
    nextSetup.devices = nextSetup.devices.map((item) => item.id === existingDevice.id ? device : item);
  } else {
    nextSetup.devices.push(device);
  }
  let nextPhysical = structuredClone(state.physicalLayout);
  let nextLogicalPositions = { ...state.logicalPositions };
  if (existingDevice && id !== existingDevice.id) {
    const renamed = renameDeviceId(nextSetup, nextLogicalPositions, nextPhysical, existingDevice.id, id);
    nextSetup = renamed.setup;
    nextLogicalPositions = renamed.logicalPositions;
    nextPhysical = renamed.physicalLayout;
  }
  const shouldPlaceOnFloorPlan = Boolean(
    placement?.parentId &&
    (!form.elements.placeOnFloorPlan || form.elements.placeOnFloorPlan.checked)
  );
  let placedCoordinates = null;
  if (!isPhysicalFloorPlanDevice(device)) {
    nextPhysical.placements = (nextPhysical.placements ?? []).filter((p) => p.deviceId !== id);
  } else if (shouldPlaceOnFloorPlan) {
    const placementId = createPlacementId(nextPhysical.placements, id);
    const computed = computeZoneDevicePlacements(
      resolvePhysicalLayout(nextPhysical),
      placement.parentId,
      [placementId],
      { preferredPoint: { x: placement.x, y: placement.y } }
    );
    applyZonePlacementUpdates(nextPhysical, computed, { [placementId]: { deviceId: id } });
    placedCoordinates = computed[placementId] ?? null;
  }
  const nextLogical = {
    ...structuredClone(logicalLayout),
    positions: nextLogicalPositions
  };
  if (!existingDevice) {
    nextLogical.positions[id] = createLogicalPositions(
      getLogicalEntities(nextSetup),
      nextSetup.connections,
      state.logicalFlowDirection
    )[id];
  }
  const saved = await persistConfiguration(nextSetup, nextLogical, nextPhysical, form);
  if (saved) {
    const afterSave = form._afterSave;
    form._afterSave = null;
    setCanvasSelection([{ type: "device", id }]);
    state.contextMenu = null;
    state.placementCandidate = null;
    state.pendingPlacement = null;
    if (afterSave) {
      afterSave();
    } else if (duplicateAnother) {
      renderApp();
      const nextPlacement = shouldPlaceOnFloorPlan && placement?.parentId
        ? {
            parentId: placement.parentId,
            x: placedCoordinates?.x ?? placement.x,
            y: placedCoordinates?.y ?? placement.y,
            zone: device.zone
          }
        : null;
      showDeviceForm(null, nextPlacement, { duplicateFromId: id });
    } else {
      renderApp();
    }
  }
}

function showFormErrors(form, errors) {
  const target = form.querySelector("#device-form-errors");
  target.hidden = false;
  target.innerHTML = `<strong>Could not save:</strong><ul>${errors.map((error) => `<li>${escapeHtml(error)}</li>`).join("")}</ul>`;
}

function createDeviceId(name) {
  const base = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "new_device";
  let candidate = base;
  let suffix = 2;
  while (entityById.has(candidate)) candidate = `${base}_${suffix++}`;
  return candidate;
}

function deleteDevice(deviceId) {
  const device = deviceById.get(deviceId);
  if (!device) return;
  const hostedEndpoints = setup.softwareEndpoints.filter((endpoint) => endpoint.hostDeviceId === deviceId);
  const removedEntityIds = new Set([deviceId, ...hostedEndpoints.map((endpoint) => endpoint.id)]);
  const dependentConnections = setup.connections.filter((connection) =>
    removedEntityIds.has(endpointDeviceId(connection.from)) ||
    removedEntityIds.has(endpointDeviceId(connection.to))
  );
  const transportedConnections = setup.connections.filter((connection) =>
    connection.viaDeviceId === deviceId && !dependentConnections.includes(connection)
  );
  const placementCount = getPlacementsForDevice(deviceId).length;
  const placementText = placementCount > 1
    ? `, plus its ${placementCount} physical placements`
    : placementCount === 1
      ? ", plus its physical placement"
      : "";
  const modal = showModal(`Delete ${device.name}?`, `
    <p>This removes the device record${hostedEndpoints.length ? ` and ${hostedEndpoints.length} hosted software endpoint${hostedEndpoints.length === 1 ? "" : "s"}` : ""}${dependentConnections.length ? ` and ${dependentConnections.length} connected signal${dependentConnections.length === 1 ? "" : "s"}` : ""}${transportedConnections.length ? `, clears transport references on ${transportedConnections.length} signal${transportedConnections.length === 1 ? "" : "s"}` : ""}${placementText} from the local configuration.</p>
    ${hostedEndpoints.length ? `<ul class="changed-file-list">${hostedEndpoints.map((endpoint) => `<li>${escapeHtml(endpoint.name)} · hosted by this device</li>`).join("")}</ul>` : ""}
    ${dependentConnections.length ? `<ul class="changed-file-list">${dependentConnections.map((connection) => `<li>${escapeHtml(connection.id)} · ${escapeHtml(connection.from)} → ${escapeHtml(connection.to)}</li>`).join("")}</ul>` : ""}
    ${transportedConnections.length ? `<ul class="changed-file-list">${transportedConnections.map((connection) => `<li>${escapeHtml(connection.id)} · ${escapeHtml(connection.from)} → ${escapeHtml(connection.to)} · transport reference cleared</li>`).join("")}</ul>` : ""}
    <div class="form-actions"><button type="button" class="secondary-button" data-cancel-delete>Cancel</button><button type="button" class="danger-button" data-confirm-delete>Delete device and listed references</button></div>
  `);
  modal.querySelector("[data-cancel-delete]").addEventListener("click", () => closeModal());
  modal.querySelector("[data-confirm-delete]").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    const nextSetup = structuredClone(setup);
    nextSetup.devices = nextSetup.devices.filter((item) => item.id !== deviceId);
    nextSetup.softwareEndpoints = nextSetup.softwareEndpoints.filter((endpoint) =>
      !hostedEndpoints.some((hosted) => hosted.id === endpoint.id)
    );
    nextSetup.connections = nextSetup.connections
      .filter((connection) =>
        !removedEntityIds.has(endpointDeviceId(connection.from)) &&
        !removedEntityIds.has(endpointDeviceId(connection.to))
      )
      .map((connection) => {
        if (connection.viaDeviceId !== deviceId) return connection;
        const { viaDeviceId: _removed, ...rest } = connection;
        return rest;
      });
    for (const view of nextSetup.views ?? []) {
      if (Array.isArray(view.highlightDeviceIds)) {
        view.highlightDeviceIds = view.highlightDeviceIds.filter((id) => !removedEntityIds.has(id));
      }
    }
    const nextLogical = {
      ...structuredClone(logicalLayout),
      positions: { ...state.logicalPositions }
    };
    for (const entityId of removedEntityIds) delete nextLogical.positions[entityId];
    const nextPhysical = structuredClone(state.physicalLayout);
    nextPhysical.placements = (nextPhysical.placements ?? []).filter((p) => p.deviceId !== deviceId);
    const saved = await persistConfiguration(nextSetup, nextLogical, nextPhysical);
    if (saved) {
      setCanvasSelection([]);
      for (const entityId of removedEntityIds) state.selectedDeviceIds.delete(entityId);
      if (removedEntityIds.has(state.selectionAnchorId)) state.selectionAnchorId = null;
      renderApp();
    }
  });
}

function validateConfiguration(setupData, logicalData, physicalData) {
  const errors = [...validateSetup(setupData)];
  if (!setupData?.site || !Array.isArray(setupData.devices)) return errors;
  errors.push(...validateLogicalLayout(logicalData, getLogicalEntities(setupData), setupData.site.id, setupData.connections));
  const ids = new Set(setupData.devices.map((device) => device.id));
  try {
    const resolved = resolvePhysicalLayout(physicalData);
    for (const zone of resolved.zones) {
      if (zone.zone && !setupData.site.zones?.includes(zone.zone)) {
        errors.push(`/zones/${zone.id}/zone: unknown site zone "${zone.zone}"`);
      }
    }
    const nextDeviceById = new Map(setupData.devices.map((device) => [device.id, device]));
    for (const placement of resolved.resolvedPlacements) {
      const targetDevice = nextDeviceById.get(placement.deviceId);
      if (!targetDevice) errors.push(`/placements/${placement.id}: unknown device ID "${placement.deviceId}"`);
      else if (!isPhysicalFloorPlanDevice(targetDevice)) {
        errors.push(`/placements/${placement.id}: logical or inline device "${placement.deviceId}" cannot be placed on the physical floor plan`);
      }
    }
  } catch (error) {
    errors.push(`/physical-layout: ${error.message}`);
  }
  return errors;
}

async function persistConfiguration(nextSetup, nextLogical, nextPhysical, form = null, { rerender = true } = {}) {
  if (!editorState.available || !fileVersions) {
    if (form) showFormErrors(form, ["Local configuration saving is unavailable in this read-only preview."]);
    else showModal("Could not save", `<p>Local configuration saving is unavailable in this read-only preview.</p>`);
    return false;
  }
  const errors = validateConfiguration(nextSetup, nextLogical, nextPhysical);
  if (errors.length) {
    if (form) showFormErrors(form, errors);
    else showModal("Configuration validation failed", `<ul class="validation-errors">${errors.map((error) => `<li>${escapeHtml(error)}</li>`).join("")}</ul>`);
    return false;
  }

  editorState.saving = true;
  const submitButtons = [...(form?.querySelectorAll('[type="submit"]') ?? [])];
  for (const button of submitButtons) {
    button.dataset.originalLabel = button.textContent;
    button.disabled = true;
    if (button.classList.contains("primary-button")) {
      button.textContent = "Saving…";
    }
  }
  try {
    const response = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        setup: nextSetup,
        logicalLayout: nextLogical,
        physicalLayout: nextPhysical,
        expectedVersions: fileVersions
      })
    });
    const result = await response.json();
    if (!response.ok) {
      const errors = result.errors ?? [result.error ?? "The configuration files were not saved."];
      if (form) showFormErrors(form, errors);
      else showModal("Could not save configuration", `<p>${escapeHtml(result.error ?? "The configuration files were not saved.")}</p><ul>${errors.map((error) => `<li>${escapeHtml(error)}</li>`).join("")}</ul>`);
      return false;
    }
    setup = result.setup;
    logicalLayout = result.logicalLayout;
    physicalLayout = result.physicalLayout;
    fileVersions = result.versions;
    state.logicalFlowDirection = logicalLayout.flowDirection ?? "left-to-right";
    if (!queuedLayoutSave) {
      state.logicalPositions = structuredClone(logicalLayout.positions);
      state.physicalLayout = structuredClone(physicalLayout);
      editorState.pendingChanges = false;
    }
    let lastLogicalEdgeMidpoints = new Map();
let lastZoneLabelClick = { zoneId: null, time: 0 };
let historicalSnapshot = null;
let liveSnapshotBackup = null;

rebuildDeviceIndexes();
    if (form) form.dataset.dirty = "false";
    if (rerender) renderApp();
    await refreshRepositoryStatus();
    return true;
  } catch (error) {
    const message = error instanceof TypeError && error.message === "Failed to fetch"
      ? "The local editor server could not be reached. Restart it with `npm run dev` from audio-video/app, then retry saving. If this page opened in read-only mode, reload after the server is available."
      : error.message;
    if (form) showFormErrors(form, [message]);
    else showModal("Could not save configuration", `<p>${escapeHtml(message)}</p>`);
    return false;
  } finally {
    editorState.saving = false;
    for (const button of submitButtons) {
      if (!button.isConnected) continue;
      button.disabled = false;
      if (button.dataset.originalLabel) {
        button.textContent = button.dataset.originalLabel;
      }
    }
    if (queuedLayoutSave) {
      queuedLayoutSave = false;
      void saveCurrentLayouts({ rerender: false });
    }
  }
}

function saveCurrentLayouts({ rerender = true } = {}) {
  if (!editorState.available) return Promise.resolve(false);
  if (editorState.saving) {
    queuedLayoutSave = true;
    return Promise.resolve(false);
  }
  const flowDirection = state.logicalFlowDirection;
  const nextLogical = {
    ...structuredClone(logicalLayout),
    flowDirection,
    canvas: getLogicalCanvas(flowDirection),
    positions: { ...state.logicalPositions }
  };
  return persistConfiguration(setup, nextLogical, structuredClone(state.physicalLayout), null, { rerender });
}

function scheduleLayoutSave(delayMs = 500) {
  if (!editorState.available) return;
  editorState.pendingChanges = true;
  renderRepositoryStatus();
  if (layoutSaveTimer) window.clearTimeout(layoutSaveTimer);
  layoutSaveTimer = window.setTimeout(() => {
    layoutSaveTimer = null;
    void saveCurrentLayouts({ rerender: false });
  }, delayMs);
}

function flushLayoutSave() {
  if (!layoutSaveTimer) return;
  window.clearTimeout(layoutSaveTimer);
  layoutSaveTimer = null;
  void saveCurrentLayouts({ rerender: false });
}

window.addEventListener("beforeunload", (event) => {
  if (!editorState.pendingChanges) return;
  event.preventDefault();
  event.returnValue = "";
});

function renderInventory(workspace) {
  const showBatchSelect = editorState.available && state.batchSelectMode;
  if (state.inventorySort.field === "ports") {
    state.inventorySort = { field: "name", direction: 1 };
  }
  workspace.innerHTML = `
    <section class="filter-card">${deviceFilterControlsMarkup()}
      <button type="button" class="secondary-button" data-action="toggle-side-panel" aria-controls="inspector" aria-expanded="${state.showSidePanel}">${state.showSidePanel ? "Hide" : "Show"} details</button>
    </section>

    <div class="content-grid inventory-grid ${state.showSidePanel ? "" : "panel-hidden"}">
      <section class="surface table-surface">
        <div class="surface-heading">
          <div><p class="eyebrow">EQUIPMENT REGISTER</p><h2>All device groups</h2><span class="result-count" id="inventory-result-count"></span></div>
          ${editorState.available ? `
            <div class="surface-heading-actions">
              <button type="button" class="secondary-button ${showBatchSelect ? "active-toggle" : ""}" id="toggle-batch-select" aria-pressed="${showBatchSelect}">${showBatchSelect ? "Done batch edit" : "Batch edit"}</button>
              <button type="button" class="primary-button" id="add-device">＋ Add device</button>
            </div>
          ` : ""}
        </div>
        ${showBatchSelect ? `
          <div class="inventory-selection-bar" id="inventory-selection-bar">
            <span id="inventory-selection-summary">No device groups selected · use Shift-click to select a range.</span>
            <div><button type="button" class="primary-button" id="batch-edit-devices" disabled>Edit selected…</button><button type="button" class="text-button" id="clear-device-selection" hidden>Clear</button></div>
          </div>
        ` : ""}
        <div class="table-scroll">
          <table class="inventory-table">
            <thead>
              <tr>
                ${showBatchSelect ? `<th scope="col" class="selection-column"><input type="checkbox" id="select-visible-devices" name="selectVisibleDevices" aria-label="Select all visible device groups"></th>` : ""}
                ${[
                  ["name", "Device"],
                  ["category", "Type"],
                  ["zone", "Zone"],
                  ["quantity", "Qty"]
                ].map(([field, label]) => `
                  <th scope="col"><button type="button" class="sort-button" data-sort="${field}" aria-label="Sort by ${label}">${label}<span aria-hidden="true">${sortGlyph(field)}</span></button></th>
                `).join("")}
              </tr>
            </thead>
            <tbody id="inventory-body"></tbody>
          </table>
        </div>
        <div class="table-foot"><span>Names and counts come from the configuration file.</span><span>Choose a row to inspect ports and links.</span></div>
      </section>
      <aside class="surface inspector" id="inspector" aria-label="Selected device details"></aside>
    </div>
  `;

  bindDeviceFilters(workspace, () => renderInventoryTable(workspace));
  workspace.querySelector("#add-device")?.addEventListener("click", () => showDeviceForm());
  workspace.querySelector("#toggle-batch-select")?.addEventListener("click", () => {
    state.batchSelectMode = !state.batchSelectMode;
    if (!state.batchSelectMode) {
      state.selectedDeviceIds.clear();
      state.selectionAnchorId = null;
    }
    renderInventory(workspace);
  });
  workspace.querySelector("#batch-edit-devices")?.addEventListener("click", () => showBatchDeviceForm());
  workspace.querySelector("#clear-device-selection")?.addEventListener("click", () => {
    state.selectedDeviceIds.clear();
    state.selectionAnchorId = null;
    renderInventoryTable(workspace);
  });
  workspace.querySelector("#select-visible-devices")?.addEventListener("change", (event) => {
    const visibleIds = getVisibleDevices().map((device) => device.id);
    if (event.target.checked) visibleIds.forEach((id) => state.selectedDeviceIds.add(id));
    else visibleIds.forEach((id) => state.selectedDeviceIds.delete(id));
    state.selectionAnchorId = visibleIds.at(-1) ?? null;
    renderInventoryTable(workspace);
  });
  workspace.querySelectorAll("[data-sort]").forEach((button) => {
    button.addEventListener("click", () => {
      const field = button.dataset.sort;
      state.inventorySort = {
        field,
        direction: state.inventorySort.field === field ? -state.inventorySort.direction : 1
      };
      renderInventoryTable(workspace);
    });
  });
  renderInventoryTable(workspace);
  renderInspector(workspace.querySelector("#inspector"));
}

function deviceFilterControlsMarkup({ physicalOnly = false } = {}) {
  const sourceDevices = physicalOnly ? getPhysicalFloorPlanDevices(setup) : setup.devices;
  const physicalZones = new Set(sourceDevices.map((device) => device.zone));
  const zones = (setup.site.zones ?? [...physicalZones]).filter((zone) => physicalZones.has(zone));
  const selectedZone = physicalOnly && state.deviceZone !== "all" && !zones.includes(state.deviceZone)
    ? "all"
    : state.deviceZone;
  return `
    <div class="search-control">
      <label for="device-search">Find equipment</label>
      <div class="input-with-icon"><span aria-hidden="true">⌕</span><input id="device-search" name="deviceSearch" type="search" placeholder="Name, model, channel…" value="${escapeHtml(state.deviceSearch)}"></div>
    </div>
    <div class="domain-filter-group" role="group" aria-label="Signal domains">
      <span class="domain-group-label">Domains</span>
      <div class="domain-toggle-pills">
        ${SIGNAL_DOMAINS.map((domain) => `
          <label class="domain-toggle domain-${domain} ${state.activeDomains.has(domain) ? "active" : ""}">
            <input type="checkbox" id="device-domain-${domain}" name="deviceDomainFilter" value="${domain}" data-device-domain-filter="${domain}" ${state.activeDomains.has(domain) ? "checked" : ""}>
            <span>${escapeHtml(titleCase(domain))}</span>
          </label>
        `).join("")}
      </div>
    </div>
    <div class="select-control">
      <label for="device-zone">Zone</label>
      <select id="device-zone" name="deviceZone"><option value="all">All zones</option>${zones.map((zone) => `<option value="${escapeHtml(zone)}" ${selectedZone === zone ? "selected" : ""}>${escapeHtml(zone)}</option>`).join("")}</select>
    </div>
    <button type="button" class="text-button clear-filters" id="clear-device-filters">Clear filters <span aria-hidden="true">↺</span></button>
  `;
}

function bindDeviceFilters(workspace, onChange, { onZoneChange = null } = {}) {
  const search = workspace.querySelector("#device-search");
  const zone = workspace.querySelector("#device-zone");
  const domainCheckboxes = [...workspace.querySelectorAll("[data-device-domain-filter]")];
  search.addEventListener("input", () => {
    state.deviceSearch = search.value;
    onChange();
  });
  for (const checkbox of domainCheckboxes) {
    checkbox.addEventListener("change", () => {
      const domain = checkbox.dataset.deviceDomainFilter;
      if (checkbox.checked) state.activeDomains.add(domain);
      else state.activeDomains.delete(domain);
      checkbox.closest(".domain-toggle")?.classList.toggle("active", checkbox.checked);
      onChange();
    });
  }
  zone.addEventListener("change", () => {
    state.deviceZone = zone.value;
    onChange();
    onZoneChange?.(state.deviceZone);
  });
  workspace.querySelector("#clear-device-filters").addEventListener("click", () => {
    state.deviceSearch = "";
    state.activeDomains = new Set(SIGNAL_DOMAINS);
    state.deviceZone = "all";
    clearSignalTrace({ refit: false });
    search.value = "";
    zone.value = "all";
    for (const checkbox of domainCheckboxes) {
      checkbox.checked = true;
      checkbox.closest(".domain-toggle")?.classList.add("active");
    }
    onChange();
    onZoneChange?.("all");
  });
}

function renderInventoryTable(workspace) {
  const visible = getVisibleDevices();
  const body = workspace.querySelector("#inventory-body");
  const count = workspace.querySelector("#inventory-result-count");
  if (!body || !count) return;
  count.textContent = `${visible.length} of ${setup.devices.length} groups`;
  const selectionColumn = editorState.available && state.batchSelectMode;
  body.innerHTML = visible.length
    ? visible.map((device) => {
      const distinctModel = device.model &&
        !String(device.name ?? "").toLowerCase().includes(String(device.model).trim().toLowerCase())
        ? String(device.model).trim()
        : "";
      const rowTooltip = [distinctModel, device.notes].filter(Boolean).join(" · ");
      return `
      <tr class="${state.selectedDeviceId === device.id ? "selected" : ""} ${selectionColumn && state.selectedDeviceIds.has(device.id) ? "batch-selected" : ""}" data-device-row="${escapeHtml(device.id)}" tabindex="0" aria-label="Inspect ${escapeHtml(device.name)}"${rowTooltip ? ` title="${escapeHtml(rowTooltip)}"` : ""}>
        ${selectionColumn ? `<td class="selection-column"><input type="checkbox" id="select-device-${escapeHtml(device.id)}" name="selectedDevices" value="${escapeHtml(device.id)}" data-select-device="${escapeHtml(device.id)}" aria-label="Select ${escapeHtml(device.name)}" ${state.selectedDeviceIds.has(device.id) ? "checked" : ""}></td>` : ""}
        <td><span class="device-name-cell">${escapeHtml(device.name)}</span></td>
        <td><span class="category-pill category-${safeClass(device.category)}">${escapeHtml(getDeviceCategoryLabel(device.category))}</span></td>
        <td>${device.zone === "Inline"
          ? `<span class="inline-location">Inline</span>`
          : escapeHtml(device.zone)}</td>
        <td>${device.quantity ?? "—"}</td>
      </tr>
    `;
    }).join("")
    : `<tr><td class="empty-cell" colspan="${selectionColumn ? 5 : 4}"><strong>No matching equipment</strong><span>Try another name or clear the filters.</span></td></tr>`;

  body.querySelectorAll("[data-device-row]").forEach((row) => {
    const select = () => {
      const id = row.dataset.deviceRow;
      if (commentsUi.isCommentMode()) {
        const device = deviceById.get(id);
        commentsUi.openCommentComposer({
          view: "device",
          targetType: "device",
          targetId: id,
          snapshot: device ? `${device.name} (${device.zone})` : id
        });
        return;
      }
      selectDevice(id);
    };
    row.addEventListener("click", select);
    row.addEventListener("keydown", (event) => {
      if (event.target.matches("[data-select-device]")) {
        event.stopPropagation();
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select();
      }
    });
    row.querySelector("[data-select-device]")?.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleDeviceSelection(row.dataset.deviceRow, event.currentTarget.checked, event.shiftKey);
    });
  });
  commentsUi.decorateInventoryRows(body);
  renderInventorySelection(workspace, visible);
}

function renderInventorySelection(workspace, visible) {
  const summary = workspace.querySelector("#inventory-selection-summary");
  if (!summary) return;
  const selectedVisible = visible.filter((device) => state.selectedDeviceIds.has(device.id)).length;
  const hidden = state.selectedDeviceIds.size - selectedVisible;
  summary.textContent = state.selectedDeviceIds.size
    ? `${state.selectedDeviceIds.size} selected${hidden ? ` · ${hidden} outside this view` : ""}`
    : "No device groups selected · use Shift-click to select a range.";
  workspace.querySelector("#batch-edit-devices").disabled = state.selectedDeviceIds.size === 0;
  workspace.querySelector("#clear-device-selection").hidden = state.selectedDeviceIds.size === 0;

  const selectVisible = workspace.querySelector("#select-visible-devices");
  if (selectVisible) {
    selectVisible.checked = visible.length > 0 && selectedVisible === visible.length;
    selectVisible.indeterminate = selectedVisible > 0 && selectedVisible < visible.length;
  }
}

function toggleDeviceSelection(deviceId, selected, shiftKey) {
  const visibleIds = getVisibleDevices().map((device) => device.id);
  const targetIndex = visibleIds.indexOf(deviceId);
  const anchorIndex = visibleIds.indexOf(state.selectionAnchorId);
  if (shiftKey && anchorIndex >= 0 && targetIndex >= 0) {
    const start = Math.min(anchorIndex, targetIndex);
    const end = Math.max(anchorIndex, targetIndex);
    for (const id of visibleIds.slice(start, end + 1)) {
      if (selected) state.selectedDeviceIds.add(id);
      else state.selectedDeviceIds.delete(id);
    }
  } else if (selected) {
    state.selectedDeviceIds.add(deviceId);
  } else {
    state.selectedDeviceIds.delete(deviceId);
  }
  state.selectionAnchorId = deviceId;
  renderInventoryTable(app.querySelector("#workspace"));
}

function getVisibleDevices({ physicalOnly = false } = {}) {
  const query = state.deviceSearch.trim().toLowerCase();
  const allDomainsSelected = state.activeDomains.size === SIGNAL_DOMAINS.length;
  const baseDevices = physicalOnly ? getPhysicalFloorPlanDevices(setup) : setup.devices;
  const availableZones = new Set(baseDevices.map((device) => device.zone));
  const activeZone = physicalOnly && state.deviceZone !== "all" && !availableZones.has(state.deviceZone)
    ? "all"
    : state.deviceZone;
  const zoneById = physicalOnly
    ? new Map(state.physicalLayout.zones.map((zone) => [zone.id, zone]))
    : null;
  return baseDevices
    .filter((device) => {
      if (allDomainsSelected) return true;
      const domains = deviceDomainsById.get(device.id);
      if (!domains?.size) return false;
      return [...domains].some((domain) => state.activeDomains.has(domain));
    })
    .filter((device) => {
      if (activeZone === "all") return true;
      if (device.zone === activeZone) return true;
      if (physicalOnly) {
        const placements = getPlacementsForDevice(device.id);
        if (placements.some((placement) => zoneById.get(placement.parentId)?.zone === activeZone)) return true;
      }
      return false;
    })
    .filter((device) => {
      if (!query) return true;
      const values = [
        device.name,
        device.model,
        device.zone,
        device.category,
        getDeviceCategoryLabel(device.category),
        device.amplification,
        getAmplificationLabel(device.amplification),
        device.notes,
        ...device.ports.flatMap((port) => [port.label, port.channel, port.protocol, port.notes])
      ];
      return values.some((value) => String(value ?? "").toLowerCase().includes(query));
    })
    .sort((a, b) => {
      const field = state.inventorySort.field;
      const left = sortValue(a, field);
      const right = sortValue(b, field);
      return compareValues(left, right) * state.inventorySort.direction;
    });
}

function sortValue(device, field) {
  if (field === "ports") return device.ports.length;
  if (field === "quantity") return device.quantity ?? 0;
  if (field === "category") return getDeviceCategoryLabel(device.category).toLowerCase();
  return String(device[field] ?? "").toLowerCase();
}

const CANVAS_VIEW_CONTROLS_MARKUP = `
  <div class="canvas-view-controls" role="group" aria-label="Canvas zoom controls">
    <button type="button" class="icon-button" data-zoom="out" aria-label="Zoom out">−</button>
    <button type="button" class="zoom-readout" data-zoom="reset" aria-label="Reset zoom to 100%" title="Reset zoom to 100%">100%</button>
    <button type="button" class="icon-button" data-zoom="in" aria-label="Zoom in">+</button>
    <button type="button" class="secondary-button" data-action="fit">Fit</button>
  </div>
`;

function syncCanvasEmptyState(workspace, isEmpty, message) {
  const stage = workspace.querySelector(".canvas-stage");
  if (!stage) return;
  stage.querySelector(".canvas-empty-state")?.remove();
  if (!isEmpty) return;
  const box = document.createElement("div");
  box.className = "canvas-empty-state";
  box.setAttribute("role", "status");
  const text = document.createElement("p");
  text.textContent = message;
  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "secondary-button";
  reset.textContent = "Clear filters";
  reset.addEventListener("click", () => {
    state.deviceSearch = "";
    state.deviceZone = "all";
    state.activeDomains = new Set(SIGNAL_DOMAINS);
    clearSignalTrace({ refit: true });
    renderApp();
  });
  box.append(text, reset);
  stage.append(box);
}

function renderLogical(workspace) {
  const detailsOpen = state.logicalDetailsOpen;
  workspace.innerHTML = `
    <section class="canvas-toolbar logical-toolbar">
      <div class="toolbar-filters">
        <div class="flow-toggle-group" role="group" aria-label="Flow direction">
          <span class="domain-group-label">Flow</span>
          <div class="segmented-toggle" title="Switching direction transposes the current layout">
            <button type="button" class="segment-button ${state.logicalFlowDirection === "left-to-right" ? "active" : ""}" data-flow-direction="left-to-right" aria-pressed="${state.logicalFlowDirection === "left-to-right"}"><span aria-hidden="true">→</span> Left to right</button>
            <button type="button" class="segment-button ${state.logicalFlowDirection === "top-to-bottom" ? "active" : ""}" data-flow-direction="top-to-bottom" aria-pressed="${state.logicalFlowDirection === "top-to-bottom"}"><span aria-hidden="true">↓</span> Top to bottom</button>
          </div>
        </div>
        <div class="domain-filter-group" role="group" aria-label="Signal domains">
          <span class="domain-group-label">Domains</span>
          <div class="domain-toggle-pills">
            ${SIGNAL_DOMAINS.map((domain) => `
              <label class="domain-toggle domain-${domain} ${state.activeDomains.has(domain) ? "active" : ""}">
                <input type="checkbox" id="logical-domain-${domain}" name="logicalDomainFilter" value="${domain}" data-domain-filter="${domain}" ${state.activeDomains.has(domain) ? "checked" : ""}>
                <span>${escapeHtml(titleCase(domain))}</span>
              </label>
            `).join("")}
          </div>
        </div>
      </div>
      <div class="canvas-actions">
        <button type="button" class="secondary-button" data-action="reset-layout">Reset layout</button>
        <button type="button" class="secondary-button" data-action="toggle-side-panel" aria-controls="inspector" aria-expanded="${detailsOpen}">${detailsOpen ? "Hide" : "Show"} details</button>
      </div>
    </section>
    <div class="content-grid canvas-grid ${detailsOpen ? "" : "panel-hidden"}">
      <section class="surface canvas-surface">
        <div class="canvas-caption">
          <span><strong>Signal flow</strong> · ${state.logicalFlowDirection === "left-to-right" ? "Left to right" : "Top to bottom"} · Grouped by signal domain</span>
          <div class="caption-meta">
            ${state.traceConnectionIds.size ? `<span class="trace-pill">Tracing ${escapeHtml(state.traceDirection ?? "signal")} (${state.traceConnectionIds.size}) <button type="button" class="trace-pill-clear" data-action="clear-trace" aria-label="Clear signal trace">×</button></span>` : ""}
            <span id="logical-count"></span>
            ${CANVAS_VIEW_CONTROLS_MARKUP}
          </div>
        </div>
        <div class="canvas-stage">
          ${logicalCanvasMarkup()}
        </div>
        <div class="legend" id="logical-legend"></div>
        <p class="gesture-hint">Scroll or pinch to zoom · Drag background to pan · Drag nodes ${state.logicalFlowDirection === "left-to-right" ? "vertically" : "horizontally"} · Shift-drag select · Space + drag pan · F fit</p>
      </section>
      <aside class="surface inspector" id="inspector" aria-label="Selected object properties"></aside>
    </div>
  `;

  workspace.querySelectorAll("[data-flow-direction]").forEach((button) => {
    button.addEventListener("click", () => {
      const flowDirection = button.dataset.flowDirection;
      if (flowDirection === state.logicalFlowDirection) return;
      state.logicalPositions = transposeLogicalPositions(
        state.logicalPositions,
        state.logicalFlowDirection,
        flowDirection
      );
      state.logicalFlowDirection = flowDirection;
      logicalLayout = {
        ...logicalLayout,
        flowDirection,
        canvas: getLogicalCanvas(flowDirection),
        positions: { ...state.logicalPositions }
      };
      state.logicalCamera = { x: 0, y: 0, scale: 1 };
      state.logicalNeedsFit = true;
      renderLogical(workspace);
      if (editorState.available) void saveCurrentLayouts({ rerender: false });
    });
  });
  workspace.querySelectorAll("[data-domain-filter]").forEach((checkbox) => {
    checkbox.addEventListener("change", (event) => {
      const domain = event.target.dataset.domainFilter;
      if (event.target.checked) state.activeDomains.add(domain);
      else state.activeDomains.delete(domain);
      clearSignalTrace({ refit: true });
      renderLogical(workspace);
    });
  });
  workspace.querySelectorAll("[data-zoom]").forEach((button) => {
    button.addEventListener("click", () => zoomCanvas("logical", button.dataset.zoom));
  });
  workspace.querySelector('[data-action="fit"]').addEventListener("click", () => fitCanvas("logical"));
  workspace.querySelector('[data-action="reset-layout"]').addEventListener("click", () => {
    state.logicalPositions = createLogicalPositions(
      getLogicalEntities(setup),
      setup.connections,
      state.logicalFlowDirection
    );
    state.logicalNeedsFit = true;
    renderLogical(workspace);
    void saveCurrentLayouts();
  });
  workspace.querySelector('.canvas-caption [data-action="clear-trace"]')?.addEventListener("click", () => {
    clearSignalTrace({ refit: true });
    renderApp();
  });
  renderInspector(workspace.querySelector("#inspector"));
  renderLogicalScene(workspace);
  attachCanvasInteractions(workspace.querySelector("#logical-svg"), "logical", getLogicalDimensions(), workspace);
  if (state.logicalNeedsFit || isLogicalCameraAtFit()) {
    state.logicalNeedsFit = false;
    fitCanvas("logical");
  } else {
    const svg = workspace.querySelector("#logical-svg");
    if (svg) updateCamera(svg, "logical");
  }
}

function getCanvasDimensions(view) {
  if (view === "logical") return getLogicalDimensions(state.logicalFlowDirection);
  if (view === "network") return getNetworkDimensions();
  return getPhysicalDimensions();
}

function getLogicalDimensions(flowDirection = state.logicalFlowDirection) {
  const canvas = getLogicalCanvas(flowDirection);
  if (flowDirection === "top-to-bottom") {
    return {
      minX: 0,
      minY: -LOGICAL_LANE_HEADER_MARGIN,
      width: canvas.width,
      height: canvas.height + LOGICAL_LANE_HEADER_MARGIN
    };
  }
  return {
    minX: -LOGICAL_LANE_HEADER_MARGIN,
    minY: 0,
    width: canvas.width + LOGICAL_LANE_HEADER_MARGIN,
    height: canvas.height
  };
}

function logicalCanvasMarkup() {
  const camera = state.logicalCamera;
  const dims = getLogicalDimensions(state.logicalFlowDirection);
  return `<svg id="logical-svg" class="diagram-svg logical-svg" viewBox="${dims.minX} ${dims.minY} ${dims.width} ${dims.height}" role="application" aria-label="Interactive ${state.logicalFlowDirection} wiring diagram" tabindex="0">
    <g id="logical-viewport" transform="translate(${camera.x} ${camera.y}) scale(${camera.scale})"></g>
  </svg>`;
}

function getLogicalHostUnitId(entityId) {
  const entity = entityById.get(entityId);
  return entity?.hostDeviceId && deviceById.has(entity.hostDeviceId) ? entity.hostDeviceId : entityId;
}

function setLogicalUnitPosition(entityId, nextPos) {
  const unitId = getLogicalHostUnitId(entityId);
  state.logicalPositions[unitId] = { x: nextPos.x, y: nextPos.y };
  for (const endpoint of setup.softwareEndpoints ?? []) {
    if (endpoint.hostDeviceId === unitId) {
      state.logicalPositions[endpoint.id] = { x: nextPos.x, y: nextPos.y };
    }
  }
}

function getLogicalHostedAppsMap(visibleIds) {
  const hostedAppsByHost = new Map();
  for (const endpoint of setup.softwareEndpoints ?? []) {
    if (endpoint.hostDeviceId && visibleIds.has(endpoint.id) && visibleIds.has(endpoint.hostDeviceId)) {
      if (!hostedAppsByHost.has(endpoint.hostDeviceId)) hostedAppsByHost.set(endpoint.hostDeviceId, []);
      hostedAppsByHost.get(endpoint.hostDeviceId).push(endpoint);
    }
  }
  return hostedAppsByHost;
}

function getLogicalEntityFrame(entityId, hostedAppsByHost) {
  const entity = entityById.get(entityId);
  const unitId = getLogicalHostUnitId(entityId);
  const hostEntity = entityById.get(unitId) ?? entity;
  const pos = state.logicalPositions[unitId] ?? state.logicalPositions[entityId];
  const hostedApps = hostedAppsByHost?.get(unitId) ?? [];
  const box = getLogicalNodeBox(hostEntity, hostedApps.length);
  const isInsetApp = Boolean(entity?.hostDeviceId && hostedApps.some((app) => app.id === entityId));
  if (isInsetApp) {
    const hubSpec = getLogicalHubSpec(hostEntity, hostedApps);
    if (hubSpec?.appBox && hubSpec.appBox.entity?.id === entityId) {
      const ab = hubSpec.appBox;
      return {
        x: pos.x + ab.x + ab.width / 2,
        y: pos.y + ab.y + ab.height / 2,
        unitX: pos.x,
        unitY: pos.y,
        width: ab.width,
        height: ab.height,
        unitWidth: box.width,
        unitHeight: box.height,
        topEdge: pos.y + ab.y,
        bottomEdge: pos.y + ab.y + ab.height,
        unitTopEdge: pos.y - box.height / 2,
        unitBottomEdge: pos.y + box.height / 2,
        leftEdge: pos.x + ab.x,
        rightEdge: pos.x + ab.x + ab.width,
        unitId,
        isInsetApp: true
      };
    }
    const appIndex = hostedApps.findIndex((app) => app.id === entityId);
    const insetTop = -box.height / 2 + 67 + appIndex * 66;
    const insetHeight = 60;
    const insetHalfW = 102;
    return {
      x: pos.x,
      y: pos.y + insetTop + insetHeight / 2,
      unitX: pos.x,
      unitY: pos.y,
      width: insetHalfW * 2,
      height: insetHeight,
      unitWidth: box.width,
      unitHeight: box.height,
      topEdge: pos.y + insetTop,
      bottomEdge: pos.y + insetTop + insetHeight,
      unitTopEdge: pos.y - box.height / 2,
      unitBottomEdge: pos.y + box.height / 2,
      leftEdge: pos.x - insetHalfW,
      rightEdge: pos.x + insetHalfW,
      unitId,
      isInsetApp: true
    };
  }
  const hasHostedApps = hostedApps.length > 0;
  return {
    x: pos.x,
    y: hasHostedApps ? pos.y - box.height / 2 + 34 : pos.y,
    unitX: pos.x,
    unitY: pos.y,
    width: box.width,
    height: box.height,
    unitWidth: box.width,
    unitHeight: box.height,
    topEdge: pos.y - box.height / 2,
    bottomEdge: pos.y + box.height / 2,
    unitTopEdge: pos.y - box.height / 2,
    unitBottomEdge: pos.y + box.height / 2,
    leftEdge: pos.x - box.width / 2,
    rightEdge: pos.x + box.width / 2,
    unitId,
    isInsetApp: false
  };
}

function renderLogicalScene(workspace) {
  const viewport = workspace.querySelector("#logical-viewport");
  if (!viewport) return;
  const visibleConnections = getVisibleConnections();
  const visibleIds = new Set();
  for (const connection of visibleConnections) {
    visibleIds.add(endpointDeviceId(connection.from));
    visibleIds.add(endpointDeviceId(connection.to));
  }
  for (const endpoint of setup.softwareEndpoints) {
    if (visibleIds.has(endpoint.id) && endpoint.hostDeviceId) visibleIds.add(endpoint.hostDeviceId);
  }
  const allEntities = getLogicalEntities(setup);
  const visibleEntities = allEntities.filter((entity) => visibleIds.has(entity.id));
  const hostedAppsByHost = getLogicalHostedAppsMap(visibleIds);
  const enclosedAppIds = new Set([...hostedAppsByHost.values()].flat().map((app) => app.id));
  const topLevelEntities = visibleEntities.filter((entity) => !enclosedAppIds.has(entity.id));
  const horizontal = state.logicalFlowDirection === "left-to-right";
  const canvas = getLogicalCanvas(state.logicalFlowDirection);
  const laneById = classifyLogicalLanes(allEntities, setup.connections);
  const crossLength = horizontal ? canvas.height : canvas.width;

  workspace.querySelector("#logical-count").textContent = `${visibleEntities.length} nodes · ${visibleConnections.length} connections`;

  const laneBands = [];
  for (const lane of LOGICAL_LANES) {
    const laneEntities = topLevelEntities.filter((entity) => laneById.get(entity.id) === lane.id);
    if (!laneEntities.length) continue;
    let minCross = Infinity;
    let maxCross = -Infinity;
    for (const entity of laneEntities) {
      const pos = state.logicalPositions[entity.id];
      if (!pos) continue;
      const center = horizontal ? pos.y : pos.x;
      const hostedCount = hostedAppsByHost.get(entity.id)?.length ?? 0;
      const box = getLogicalNodeBox(entity, hostedCount);
      const isConverter = entity.entityType === "device" && entity.category === "converter";
      const half = isConverter ? 24 : (horizontal ? box.height / 2 : box.width / 2);
      minCross = Math.min(minCross, center - half);
      maxCross = Math.max(maxCross, center + half);
    }
    if (!Number.isFinite(minCross)) continue;
    laneBands.push({
      ...lane,
      start: Math.max(8, minCross - (horizontal ? 16 : 14)),
      end: Math.min(crossLength - 8, maxCross + (horizontal ? 16 : 14))
    });
  }
  for (let i = 0; i < laneBands.length - 1; i += 1) {
    const gap = 12;
    if (laneBands[i].end + gap > laneBands[i + 1].start) {
      const mid = (laneBands[i].end + laneBands[i + 1].start) / 2;
      laneBands[i].end = Math.max(laneBands[i].start + 60, mid - gap / 2);
      laneBands[i + 1].start = Math.min(laneBands[i + 1].end - 60, mid + gap / 2);
    }
  }
  const zones = laneBands.map((band) => {
    const labelText = band.label.toUpperCase();
    const labelSpan = labelText.length * 9.0;
    const dotOffset = -(labelSpan / 2 + 9);
    if (horizontal) {
      const bandHeight = Math.max(96, band.end - band.start);
      const hx = -44;
      const hw = 42;
      const hr = 14;
      const y0 = band.start;
      const y1 = band.start + bandHeight;
      const headerPath = `M${hx + hw} ${y0} H${hx + hr} Q${hx} ${y0} ${hx} ${y0 + hr} V${y1 - hr} Q${hx} ${y1} ${hx + hr} ${y1} H${hx + hw} Z`;
      return `<g class="swimlane lane-${band.id}">
        <rect class="swimlane-bg" x="${hx}" y="${y0}" width="${canvas.width - hx - 4}" height="${bandHeight}" rx="14"></rect>
        <path class="swimlane-header-bg" d="${headerPath}"></path>
        <line class="swimlane-header-divider" x1="${hx + hw}" y1="${y0}" x2="${hx + hw}" y2="${y1}"></line>
        <rect class="swimlane-outline" x="${hx}" y="${y0}" width="${canvas.width - hx - 4}" height="${bandHeight}" rx="14"></rect>
        <g class="swimlane-header-label" transform="translate(${hx + hw / 2} ${(y0 + y1) / 2}) rotate(-90)">
          <circle cx="${dotOffset.toFixed(1)}" cy="0" r="4.5"></circle>
          <text x="5" y="4.5">${escapeHtml(labelText)}</text>
        </g>
      </g>`;
    }
    const bandWidth = Math.max(110, band.end - band.start);
    const hy = -44;
    const hh = 42;
    const hr = 14;
    const x0 = band.start;
    const x1 = band.start + bandWidth;
    const headerPath = `M${x0} ${hy + hh} V${hy + hr} Q${x0} ${hy} ${x0 + hr} ${hy} H${x1 - hr} Q${x1} ${hy} ${x1} ${hy + hr} V${hy + hh} Z`;
    return `<g class="swimlane lane-${band.id}">
      <rect class="swimlane-bg" x="${x0}" y="${hy}" width="${bandWidth}" height="${canvas.height - hy - 4}" rx="14"></rect>
      <path class="swimlane-header-bg" d="${headerPath}"></path>
      <line class="swimlane-header-divider" x1="${x0}" y1="${hy + hh}" x2="${x1}" y2="${hy + hh}"></line>
      <rect class="swimlane-outline" x="${x0}" y="${hy}" width="${bandWidth}" height="${canvas.height - hy - 4}" rx="14"></rect>
      <g class="swimlane-header-label" transform="translate(${(x0 + x1) / 2} ${hy + hh / 2})">
        <circle cx="${dotOffset.toFixed(1)}" cy="0" r="4.5"></circle>
        <text x="5" y="4.5">${escapeHtml(labelText)}</text>
      </g>
    </g>`;
  }).join("");

  const logicalLoopIds = getLogicalLoopConnectionIds(allEntities, setup.connections);
  const pairGroups = new Map();
  for (const connection of visibleConnections) {
    const key = `${endpointDeviceId(connection.from)}->${endpointDeviceId(connection.to)}`;
    if (!pairGroups.has(key)) pairGroups.set(key, []);
    pairGroups.get(key).push(connection.id);
  }

  let hasBackwardLoop = false;
  lastLogicalEdgeMidpoints = new Map();
  const wireLabels = [];
  const routingContext = { hostedAppsByHost, topLevelEntities };
  const unitsWithAudio = new Set();
  for (const connection of setup.connections) {
    if ((connection.domains ?? []).includes("audio")) {
      unitsWithAudio.add(getLogicalHostUnitId(endpointDeviceId(connection.from)));
      unitsWithAudio.add(getLogicalHostUnitId(endpointDeviceId(connection.to)));
    }
  }
  const showPayloadHints = state.activeDomains.has("audio") && state.activeDomains.has("video");
  const renderedParallelPayloads = new Set();
  const shortViaLabel = (device) => {
    if (!device) return "";
    if (device.id === "yamaha_tio") return "StageBox";
    return truncate(device.name.replace(/^Dante\s+/i, ""), 14);
  };
  const edges = visibleConnections.map((connection) => {
    const sourceId = endpointDeviceId(connection.from);
    const destinationId = endpointDeviceId(connection.to);
    const source = state.logicalPositions[getLogicalHostUnitId(sourceId)] ?? state.logicalPositions[sourceId];
    const destination = state.logicalPositions[getLogicalHostUnitId(destinationId)] ?? state.logicalPositions[destinationId];
    const isLoop = logicalLoopIds.has(connection.id);
    const pairKey = `${sourceId}->${destinationId}`;
    const siblings = pairGroups.get(pairKey) ?? [connection.id];
    const parallelIndex = siblings.indexOf(connection.id);
    const parallelCount = siblings.length;
    const routed = connectionPath(
      source,
      destination,
      sourceId,
      destinationId,
      isLoop,
      state.logicalFlowDirection,
      parallelIndex,
      parallelCount,
      { ...routingContext, connection }
    );
    if (routed.isBackwardLoop) hasBackwardLoop = true;
    lastLogicalEdgeMidpoints.set(connection.id, { x: routed.labelX, y: routed.labelY });
    const selected = isCanvasObjectSelected("connection", connection.id) || state.selectedConnectionId === connection.id;
    const viaDevice = connection.viaDeviceId ? deviceById.get(connection.viaDeviceId) : null;
    const viaConverter = Boolean(viaDevice && viaDevice.category === "converter");
    const viaInDiagram = Boolean(viaDevice && !viaConverter && visibleIds.has(viaDevice.id));
    const related = state.traceConnectionIds.has(connection.id) ||
      selected ||
      state.selectedDeviceId === sourceId || state.selectedDeviceId === destinationId ||
      (viaDevice && state.selectedDeviceId === viaDevice.id) ||
      getLogicalHostUnitId(sourceId) === state.selectedDeviceId ||
      getLogicalHostUnitId(destinationId) === state.selectedDeviceId;
    const faded = (state.traceConnectionIds.size && !state.traceConnectionIds.has(connection.id)) ||
      (state.selectedConnectionId && state.selectedConnectionId !== connection.id);
    const tooltip = `${connection.id}: ${connection.from} → ${connection.to} · ${connection.protocol}${viaDevice ? ` · via ${viaDevice.name}` : ""} · ${connection.domains.join(", ")}${connection.notes ? ` · ${connection.notes}` : ""}`;
    const showFullBadge = (selected || (state.traceConnectionIds.size && state.traceConnectionIds.has(connection.id))) && !faded;
    if (viaConverter) {
      const convTag = converterConversionTag(viaDevice);
      const convSelected = isCanvasObjectSelected("device", viaDevice.id) || state.selectedDeviceId === viaDevice.id;
      const carriesBoth = showPayloadHints && connection.domains.includes("video") && connection.domains.includes("audio");
      const avBadge = carriesBoth
        ? `<g class="wire-payload-pill payload-av" transform="translate(0 -23)"><rect x="-15" y="-7.5" width="30" height="15" rx="7.5"></rect><text y="2.8">A/V</text></g>`
        : "";
      wireLabels.push(`
        <g class="device-node converter-node inline-wire-converter ${convSelected ? "selected-node" : ""} ${faded ? "faded" : ""}" data-device-id="${escapeHtml(viaDevice.id)}" data-payload-connection-id="${escapeHtml(connection.id)}" transform="translate(${routed.labelX} ${routed.labelY})" tabindex="-1" role="button" aria-label="${escapeHtml(`${viaDevice.name} · ${convTag}`)}">
          ${avBadge}
          <circle class="converter-node-disc" r="14"></circle>
          <text class="converter-node-glyph" y="4">↔</text>
          <text class="converter-node-label" y="25">${escapeHtml(convTag)}</text>
          <title>${escapeHtml(`${viaDevice.name} · ${convTag} · ${viaDevice.zone}`)}${viaDevice.quantity > 1 ? ` · Qty ${viaDevice.quantity}` : ""}${viaDevice.notes ? ` · ${escapeHtml(viaDevice.notes)}` : ""}</title>
        </g>
      `);
      if (showFullBadge) {
        const tag = shortConnectionLabel(connection);
        const pillWidth = Math.max(48, tag.length * 6.0 + 16);
        wireLabels.push(`
          <g class="wire-badge ${protocolClass(connection.protocol)}" data-badge-connection-id="${escapeHtml(connection.id)}" transform="translate(${routed.labelX} ${routed.labelY - (carriesBoth ? 42 : 28)})">
            <rect x="${-pillWidth / 2}" y="-11" width="${pillWidth}" height="22" rx="11"></rect>
            <text y="3.5">${escapeHtml(tag)}</text>
          </g>
        `);
      }
    } else if (showFullBadge) {
      const baseTag = shortConnectionLabel(connection);
      const tag = viaInDiagram ? truncate(`${baseTag} · ↺ ${shortViaLabel(viaDevice)}`, 30) : baseTag;
      const pillWidth = Math.max(48, tag.length * 6.0 + 16);
      wireLabels.push(`
        <g class="wire-badge ${protocolClass(connection.protocol)}" data-badge-connection-id="${escapeHtml(connection.id)}" transform="translate(${routed.labelX} ${routed.labelY})">
          <rect x="${-pillWidth / 2}" y="-11" width="${pillWidth}" height="22" rx="11"></rect>
          <text y="3.5">${escapeHtml(tag)}</text>
        </g>
      `);
    } else if (!faded && viaInDiagram) {
      const viaText = shortViaLabel(viaDevice);
      const pillWidth = Math.max(46, Math.round(viaText.length * 5.9 + 11));
      const pillX = routed.labelX;
      wireLabels.push(`
        <g class="wire-payload-pill payload-via-return" data-payload-connection-id="${escapeHtml(connection.id)}" transform="translate(${pillX} ${routed.labelY})">
          <rect x="${-pillWidth / 2}" y="-8" width="${pillWidth}" height="16" rx="8"></rect>
          <text y="3.6">${escapeHtml(viaText)}</text>
        </g>
      `);
    } else if (showPayloadHints && !faded) {
      const carriesVideo = connection.domains.includes("video");
      const carriesAudio = connection.domains.includes("audio");
      const isRtmp = String(connection.protocol ?? "").toLowerCase().includes("rtmp");
      let payloadText = null;
      let payloadClass = "";
      if (carriesVideo && carriesAudio && !isRtmp) {
        payloadText = "A/V";
        payloadClass = "payload-av";
      } else if (carriesVideo && !carriesAudio && !isRtmp && unitsWithAudio.has(getLogicalHostUnitId(sourceId))) {
        payloadText = "Video only";
        payloadClass = "payload-video-only";
      }
      const dedupeKey = payloadText ? `${pairKey}|${payloadText}` : null;
      if (payloadText && (!dedupeKey || !renderedParallelPayloads.has(dedupeKey))) {
        if (dedupeKey) renderedParallelPayloads.add(dedupeKey);
        const pillWidth = Math.max(30, payloadText.length * 5.6 + 12);
        const pillX = parallelCount > 1 && state.logicalFlowDirection === "left-to-right"
          ? routed.labelX
          : routed.labelX;
        const pillY = parallelCount > 1 && state.logicalFlowDirection === "left-to-right"
          ? routed.centerY ?? routed.labelY
          : routed.labelY;
        wireLabels.push(`
          <g class="wire-payload-pill ${payloadClass}" data-payload-connection-id="${escapeHtml(connection.id)}" transform="translate(${pillX} ${pillY})">
            <rect x="${-pillWidth / 2}" y="-8.5" width="${pillWidth}" height="17" rx="8.5"></rect>
            <text y="3">${escapeHtml(payloadText)}</text>
          </g>
        `);
      }
    }
    return `<g class="wire-group ${faded ? "faded" : ""}" data-connection-id="${escapeHtml(connection.id)}">
      <path class="wire-hit" d="${routed.d}"></path>
      <path class="wire ${protocolClass(connection.protocol)} ${routed.isBackwardLoop ? "loop-wire" : ""} ${related ? "related" : ""} ${selected ? "selected-wire" : ""}"
        d="${routed.d}" marker-end="url(#wire-arrow)"></path>
      <title>${escapeHtml(tooltip)}</title>
    </g>`;
  }).join("");

  const legendEl = workspace.querySelector("#logical-legend");
  legendEl.innerHTML = protocolLegend(
    visibleConnections,
    false,
    hasBackwardLoop,
    visibleIds
  );
  legendEl.querySelectorAll("[data-jump-physical-device]").forEach((button) => {
    button.addEventListener("click", () => {
      const targetId = button.dataset.jumpPhysicalDevice;
      if (!deviceById.has(targetId)) return;
      state.page = "physical";
      state.showSidePanel = true;
      state.physicalSidebarTab = "details";
      selectDevice(targetId);
      ensureCanvasPointVisible("physical", getCanvasPointForSelection("physical", { deviceId: targetId }));
    });
  });

  const activeViaDeviceIds = new Set(
    visibleConnections
      .filter((connection) =>
        connection.viaDeviceId &&
        (isCanvasObjectSelected("connection", connection.id) ||
          state.selectedConnectionId === connection.id ||
          state.traceConnectionIds.has(connection.id))
      )
      .map((connection) => connection.viaDeviceId)
  );

  const renderQuantityBadge = (qty, baselineY) => {
    if (!(qty > 1)) return "";
    const text = `×${qty}`;
    const pillW = qty >= 10 ? 32 : 28;
    const rightX = 103;
    return `<g class="svg-quantity-pill">
      <rect x="${rightX - pillW}" y="${(baselineY - 13).toFixed(1)}" width="${pillW}" height="18" rx="9"></rect>
      <text x="${(rightX - pillW / 2).toFixed(1)}" y="${baselineY}">${escapeHtml(text)}</text>
    </g>`;
  };

  const nodes = topLevelEntities.map((device) => {
    const position = state.logicalPositions[device.id];
    const hostedApps = hostedAppsByHost.get(device.id) ?? [];
    const selected = isCanvasObjectSelected("device", device.id) || state.selectedDeviceId === device.id;
    const viaRelated = !selected && activeViaDeviceIds.has(device.id);
    const anyAppSelected = hostedApps.some((app) => isCanvasObjectSelected("device", app.id) || state.selectedDeviceId === app.id);
    const isEntityRelated = (id) => state.traceConnectionIds.size && visibleConnections.some((connection) =>
      state.traceConnectionIds.has(connection.id) &&
      ([endpointDeviceId(connection.from), endpointDeviceId(connection.to)].includes(id) || connection.viaDeviceId === id)
    );
    const related = isEntityRelated(device.id) || hostedApps.some((app) => isEntityRelated(app.id));
    const faded = state.traceConnectionIds.size && !related && !selected && !viaRelated && !anyAppSelected;
    const categoryLabel = device.entityType === "device" ? getDeviceCategoryLabel(device.category) : titleCase(device.entityType);
    const inlineConverter = device.entityType === "device" && device.category === "converter";
    if (inlineConverter) {
      const tag = converterConversionTag(device);
      return `<g class="device-node converter-node ${selected ? "selected-node" : ""} ${faded ? "faded" : ""}" data-device-id="${escapeHtml(device.id)}" transform="translate(${position.x} ${position.y})" tabindex="-1" role="button" aria-label="${escapeHtml(`${device.name} · ${tag}`)}">
        <circle class="converter-node-disc" r="16"></circle>
        <text class="converter-node-glyph" y="4.5">↔</text>
        <text class="converter-node-label" y="30">${escapeHtml(tag)}</text>
        <title>${escapeHtml(`${device.name} · ${tag} · ${device.zone} · ${device.ports.length} ports`)}${device.notes ? ` · ${escapeHtml(device.notes)}` : ""}</title>
      </g>`;
    }
    const nodeLane = laneById.get(device.id) ?? "stream";
    const hubSpec = getLogicalHubSpec(device, hostedApps);
    if (hubSpec) {
      const halfW = hubSpec.width / 2;
      const halfH = hubSpec.height / 2;
      const topY = -halfH;
      const hdr = hubSpec.header;
      const isLeftToRight = state.logicalFlowDirection === "left-to-right";
      const activeEndpoints = new Set();
      for (const conn of visibleConnections) {
        activeEndpoints.add(conn.from);
        activeEndpoints.add(conn.to);
      }
      const modMarkup = hubSpec.modules.map((mod) => {
        const modActive = [...activeEndpoints].some((ep) => mod.matches(ep));
        const modSelected = mod.targetEntityId === state.selectedDeviceId && mod.targetEntityId !== device.id;
        const cx = mod.x + mod.width / 2;
        const cy = mod.y + mod.height / 2;
        const offsets = mod.portOffsets?.length ? mod.portOffsets : [0];
        const connectorLead = isLeftToRight
          ? offsets.map((offset) => {
              if (mod.anchorSide === "left") {
                const py = cy + offset;
                return `<line class="hub-port-lead" x1="${-halfW}" y1="${py}" x2="${mod.x}" y2="${py}"></line><circle class="hub-port-dot tone-${escapeHtml(mod.tone)}" cx="${-halfW}" cy="${py}" r="2.5"></circle>`;
              }
              if (mod.anchorSide === "right") {
                const py = cy + offset;
                return `<line class="hub-port-lead" x1="${mod.x + mod.width}" y1="${py}" x2="${halfW}" y2="${py}"></line><circle class="hub-port-dot tone-${escapeHtml(mod.tone)}" cx="${halfW}" cy="${py}" r="2.5"></circle>`;
              }
              if (mod.anchorSide === "top") {
                const px = cx + offset;
                return `<line class="hub-port-lead" x1="${px}" y1="${-halfH}" x2="${px}" y2="${mod.y}"></line><circle class="hub-port-dot tone-${escapeHtml(mod.tone)}" cx="${px}" cy="${-halfH}" r="2.5"></circle>`;
              }
              const px = cx + offset;
              return `<line class="hub-port-lead" x1="${px}" y1="${mod.y + mod.height}" x2="${px}" y2="${halfH}"></line><circle class="hub-port-dot tone-${escapeHtml(mod.tone)}" cx="${px}" cy="${halfH}" r="2.5"></circle>`;
            }).join("")
          : "";
        return `<g class="hub-submodule tone-${escapeHtml(mod.tone)} ${modActive ? "" : "is-dimmed"} ${modSelected ? "is-selected" : ""}" data-device-id="${escapeHtml(mod.targetEntityId)}" data-hub-module="${escapeHtml(mod.id)}">
          ${connectorLead}
          <rect class="hub-submodule-rect" x="${mod.x}" y="${mod.y}" width="${mod.width}" height="${mod.height}" rx="7.5"></rect>
          <text class="hub-submodule-label" x="${cx}" y="${cy - 2.5}">${escapeHtml(mod.label)}</text>
          <text class="hub-submodule-sub" x="${cx}" y="${cy + 11.5}">${escapeHtml(mod.sublabel)}</text>
          <title>${escapeHtml(mod.tooltip)}</title>
        </g>`;
      }).join("");
      const internalFlows = (hubSpec.internalLinks ?? []).map((seg) => {
        const d = seg.d ?? `M${seg.x1} ${seg.y1} L${seg.x2} ${seg.y2}`;
        return `<path class="hub-internal-flow ${seg.dashed ? "is-dashed" : ""}" d="${d}" marker-end="url(#hub-arrow)"></path>`;
      }).join("");
      const appInsetMarkup = hubSpec.appBox
        ? (() => {
            const ab = hubSpec.appBox;
            const app = ab.entity;
            const appSelected = isCanvasObjectSelected("device", app.id) || state.selectedDeviceId === app.id;
            const appFaded = state.traceConnectionIds.size && !isEntityRelated(app.id) && !appSelected;
            const isNarrowApp = ab.width <= 112;
            const rightDot = isLeftToRight && ab.matchesRightEdge
              ? `<line class="hub-port-lead" x1="${ab.x + ab.width}" y1="${ab.y + ab.height / 2}" x2="${halfW}" y2="${ab.y + ab.height / 2}"></line><circle class="hub-port-dot tone-rtmp" cx="${halfW}" cy="${ab.y + ab.height / 2}" r="2.7"></circle>`
              : "";
            return `<g class="hosted-app-band hub-app-inset ${appSelected ? "selected-app" : ""} ${appFaded ? "faded" : ""}" data-device-id="${escapeHtml(app.id)}" data-host-device-id="${escapeHtml(device.id)}" tabindex="-1" role="button" aria-label="${escapeHtml(`${app.name} · application on ${device.name}`)}">
              ${rightDot}
              <rect class="hosted-app-rect" x="${ab.x}" y="${ab.y}" width="${ab.width}" height="${ab.height}" rx="9"></rect>
              ${isNarrowApp
                ? `
                  <rect class="hosted-app-tag-bg" x="${ab.x + (ab.width - 32) / 2}" y="${ab.y + 11}" width="32" height="16" rx="4.5"></rect>
                  <text class="hosted-app-tag" x="${ab.x + ab.width / 2}" y="${ab.y + 22.5}">${escapeHtml(ab.tag)}</text>
                  <text class="hosted-app-name hub-app-name-centered" x="${ab.x + ab.width / 2}" y="${ab.y + 49}">${escapeHtml(ab.name)}</text>
                  <text class="hosted-app-ports hub-app-sub-centered" x="${ab.x + ab.width / 2}" y="${ab.y + 68}">${escapeHtml(ab.subtitle ?? "")}</text>
                `
                : `
                  <rect class="hosted-app-tag-bg" x="${ab.x + 10}" y="${ab.y + 15}" width="33" height="17" rx="4.5"></rect>
                  <text class="hosted-app-tag" x="${ab.x + 26.5}" y="${ab.y + 27}">${escapeHtml(ab.tag)}</text>
                  <text class="hosted-app-name" x="${ab.x + 49}" y="${ab.y + 29}">${escapeHtml(ab.name)}</text>
                  <text class="hosted-app-ports" x="${ab.x + 10}" y="${ab.y + 53}">${escapeHtml(ab.subtitle ?? "")}</text>
                `}
              <title>${escapeHtml(`${app.name} · Application · hosted on ${device.name} · ${app.ports.length} ports`)}${app.notes ? ` · ${escapeHtml(app.notes)}` : ""}</title>
            </g>`;
          })()
        : "";
      const rightMetaMarkup = hdr.rightMeta
        ? `<text class="hub-right-meta" x="${halfW - 12}" y="${hdr.eyebrowY}">${escapeHtml(hdr.rightMeta)}</text>`
        : "";
      return `<g class="device-node host-card hub-card lane-${nodeLane} ${selected ? "selected-node" : ""} ${viaRelated ? "via-related-node" : ""} ${faded ? "faded" : ""}" data-device-id="${escapeHtml(device.id)}" ${hostedApps.length ? 'data-compound-host="true"' : ""} transform="translate(${position.x} ${position.y})" tabindex="-1" role="button" aria-label="${escapeHtml(`${device.name} · ${categoryLabel}`)}">
        <rect class="node-card host-card-shell hub-card-shell" x="${-halfW}" y="${topY}" width="${hubSpec.width}" height="${hubSpec.height}" rx="14"></rect>
        <rect class="node-accent-bar" x="${-halfW + 7}" y="${hdr.accentY}" width="4" height="${hdr.accentHeight}" rx="2"></rect>
        <text class="node-zone-label" x="${-halfW + 19}" y="${hdr.eyebrowY}">${escapeHtml(truncate(hdr.eyebrow, 20))}</text>
        ${rightMetaMarkup}
        <text class="node-name hub-title" x="${-halfW + 19}" y="${hdr.titleY}">${escapeHtml(hdr.title)}</text>
        <title>${escapeHtml(`${device.name} · ${categoryLabel} · ${device.zone}${device.model ? ` · ${device.model}` : ""} · ${device.ports.length} ports`)}${device.notes ? ` · ${escapeHtml(device.notes)}` : ""}</title>
        ${internalFlows}
        ${appInsetMarkup}
        ${modMarkup}
      </g>`;
    }
    if (hostedApps.length > 0) {
      const box = getLogicalNodeBox(device, hostedApps.length);
      const halfW = box.width / 2;
      const topY = -box.height / 2;
      const hostSummary = getLogicalCardSummary(device, visibleConnections);
      const hostRightBadge = device.quantity > 1
        ? renderQuantityBadge(device.quantity, topY + 24)
        : hostSummary
          ? (() => {
            const label = truncate(hostSummary, 14);
            const pillW = Math.min(96, Math.max(50, Math.round(label.length * 6.0 + 14)));
            const rightX = halfW - 11;
            return `<g class="host-signal-pill">
              <rect x="${rightX - pillW}" y="${topY + 11}" width="${pillW}" height="18" rx="9"></rect>
              <text x="${(rightX - pillW / 2).toFixed(1)}" y="${topY + 23.5}">${escapeHtml(label)}</text>
            </g>`;
          })()
          : "";
      const appBands = hostedApps.map((app, index) => {
        const appTop = topY + 67 + index * 66;
        const appSelected = isCanvasObjectSelected("device", app.id) || state.selectedDeviceId === app.id;
        const appFaded = state.traceConnectionIds.size && !isEntityRelated(app.id) && !appSelected;
        const appSummary = getLogicalCardSummary(app, visibleConnections);
        return `<g class="hosted-app-band ${appSelected ? "selected-app" : ""} ${appFaded ? "faded" : ""}" data-device-id="${escapeHtml(app.id)}" data-host-device-id="${escapeHtml(device.id)}" transform="translate(0 ${appTop})" tabindex="-1" role="button" aria-label="${escapeHtml(`${app.name} · application on ${device.name}`)}">
          <rect class="hosted-app-rect" x="-102" y="0" width="204" height="60" rx="10"></rect>
          <rect class="hosted-app-tag-bg" x="-93" y="10" width="33" height="17" rx="4.5"></rect>
          <text class="hosted-app-tag" x="-76.5" y="22">APP</text>
          <text class="hosted-app-name" x="-53" y="24">${escapeHtml(truncate(app.name, 16))}</text>
          <text class="hosted-app-ports" x="-93" y="47">${escapeHtml(truncate(appSummary || `${app.ports.length} ports`, 26))}</text>
          <title>${escapeHtml(`${app.name} · Application · hosted on ${device.name} · ${app.ports.length} ports`)}${app.notes ? ` · ${escapeHtml(app.notes)}` : ""}</title>
        </g>`;
      }).join("");
      return `<g class="device-node host-card lane-${nodeLane} ${selected ? "selected-node" : ""} ${faded ? "faded" : ""}" data-device-id="${escapeHtml(device.id)}" data-compound-host="true" transform="translate(${position.x} ${position.y})" tabindex="-1" role="button" aria-label="${escapeHtml(`${device.name} · ${categoryLabel} · hosts ${hostedApps.map((app) => app.name).join(", ")}`)}">
        <rect class="node-card host-card-shell" x="${-halfW}" y="${topY}" width="${box.width}" height="${box.height}" rx="14"></rect>
        <rect class="node-accent-bar" x="${-halfW + 7}" y="${topY + 11}" width="4" height="44" rx="2"></rect>
        <text class="node-zone-label" x="${-halfW + 19}" y="${topY + 24}">${escapeHtml(truncate(device.logicalLocation, hostSummary ? 14 : 22))}</text>
        ${hostRightBadge}
        <text class="node-name" x="${-halfW + 19}" y="${topY + 50}">${escapeHtml(truncate(device.name, 20))}</text>
        <title>${escapeHtml(`${device.name} · ${categoryLabel} · ${device.zone}${device.model ? ` · ${device.model}` : ""} · ${device.ports.length} ports · hosts ${hostedApps.map((app) => app.name).join(", ")}`)}${device.notes ? ` · ${escapeHtml(device.notes)}` : ""}</title>
        ${appBands}
      </g>`;
    }
    const box = getLogicalNodeBox(device, 0);
    const halfW = box.width / 2;
    const halfH = box.height / 2;
    const summary = getLogicalCardSummary(device, visibleConnections);
    const titleLines = wrapLogicalCardTitle(device.name, 20, 2);
    const twoLineTitle = titleLines.length > 1;
    const zoneY = summary ? (twoLineTitle ? -28 : -24) : (twoLineTitle ? -20 : -13);
    const titleY1 = summary ? (twoLineTitle ? -7 : 5) : (twoLineTitle ? 5 : 16);
    const titleY2 = summary ? 12 : 25;
    const summaryY = twoLineTitle ? 34 : 30;
    const titleMarkup = twoLineTitle
      ? `<text class="node-name node-name-compact" x="${-halfW + 19}" y="${titleY1}">${escapeHtml(titleLines[0])}</text>
      <text class="node-name node-name-compact" x="${-halfW + 19}" y="${titleY2}">${escapeHtml(titleLines[1])}</text>`
      : `<text class="node-name" x="${-halfW + 19}" y="${titleY1}">${escapeHtml(titleLines[0])}</text>`;
    const summaryMarkup = summary
      ? `<text class="node-summary" x="${-halfW + 19}" y="${summaryY}">${escapeHtml(truncate(summary, 26))}</text>`
      : "";
    return `<g class="device-node lane-${nodeLane} ${device.entityType === "device" ? "" : "software-node"} ${selected ? "selected-node" : ""} ${viaRelated ? "via-related-node" : ""} ${faded ? "faded" : ""}" data-device-id="${escapeHtml(device.id)}" transform="translate(${position.x} ${position.y})" tabindex="-1" role="button" aria-label="${escapeHtml(`${device.name} · ${categoryLabel}`)}">
      <rect class="node-card" x="${-halfW}" y="${-halfH}" width="${box.width}" height="${box.height}" rx="14"></rect>
      <rect class="node-accent-bar" x="${-halfW + 7}" y="${-halfH + 11}" width="4" height="${box.height - 22}" rx="2"></rect>
      <text class="node-zone-label" x="${-halfW + 19}" y="${zoneY}">${escapeHtml(truncate(device.logicalLocation, device.quantity > 1 ? 16 : 22))}</text>
      ${renderQuantityBadge(device.quantity, zoneY)}
      ${titleMarkup}
      ${summaryMarkup}
      <title>${escapeHtml(`${device.name} · ${categoryLabel} · ${device.zone}${device.model ? ` · ${device.model}` : ""}${device.quantity > 1 ? ` · Qty ${device.quantity}` : ""} · ${device.ports.length} ports`)}${device.notes ? ` · ${escapeHtml(device.notes)}` : ""}</title>
    </g>`;
  }).join("");

  viewport.innerHTML = `
    <defs>
      <marker id="wire-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth">
        <path d="M0,0 L8,4 L0,8 z" fill="context-stroke"></path>
      </marker>
      <marker id="hub-arrow" markerWidth="5" markerHeight="5" refX="4.2" refY="2.5" orient="auto" markerUnits="strokeWidth">
        <path d="M0,0 L5,2.5 L0,5 z" fill="context-stroke"></path>
      </marker>
    </defs>
    ${zones}
    <g class="wire-layer">${edges}</g>
    <g class="node-layer">${nodes}</g>
    <g class="wire-label-layer">${wireLabels.join("")}</g>
  `;
  syncCanvasEmptyState(workspace, topLevelEntities.length === 0, "No signals to show. Turn on Audio or Video.");
  const visiblePinEntityIds = new Set(visibleIds);
  const visibleConnectionIds = new Set();
  for (const connection of visibleConnections) {
    visibleConnectionIds.add(connection.id);
    if (connection.viaDeviceId) visiblePinEntityIds.add(connection.viaDeviceId);
  }
  commentsUi.appendPinsToSvg(viewport, "logical", {
    entityIds: visiblePinEntityIds,
    connectionIds: visibleConnectionIds
  });
  viewport.setAttribute("transform", cameraTransform(state.logicalCamera));
}

function getVisibleConnections() {
  return setup.connections.filter((connection) => {
    const matchesDomain = connection.domains.some((domain) => state.activeDomains.has(domain));
    const matchesTrace = state.traceConnectionIds.size === 0 || state.traceConnectionIds.has(connection.id);
    return matchesDomain && matchesTrace;
  });
}

function getPhysicalDimensions() {
  const { width, height } = state.physicalLayout.canvas;
  return {
    minX: -width / 2 - PHYSICAL_VIEWBOX_MARGIN,
    minY: -height / 2 - PHYSICAL_VIEWBOX_MARGIN,
    width: width + PHYSICAL_VIEWBOX_MARGIN * 2,
    height: height + PHYSICAL_VIEWBOX_MARGIN * 2
  };
}

function getPlacementsForDevice(deviceId, layout = state.physicalLayout) {
  return (layout?.placements ?? []).filter((item) => item.deviceId === deviceId);
}

function getPlacementById(placementId, layout = state.physicalLayout) {
  return (layout?.placements ?? []).find((item) => item.id === placementId) ?? null;
}

function getPlacementBadgeLabel(device, placement, allForDevice = null) {
  const base = physicalShortLabel(device);
  const siblings = allForDevice ?? getPlacementsForDevice(device.id);
  if (siblings.length <= 1 || placement?.label?.trim()) return base;
  const idx = Math.max(1, siblings.findIndex((item) => item.id === placement.id) + 1);
  return `${base.slice(0, 3)}${idx}`;
}

function getPhysicalMarkerDomain(device) {
  const category = String(device?.category ?? "").trim().toLowerCase();
  if (category === "display" || category === "video_switcher" || category === "camera") return "video";
  if (
    category === "audio_input" ||
    category === "stage_box" ||
    category === "audio_mixer" ||
    category === "amplifier" ||
    category === "speaker"
  ) {
    return "audio";
  }
  if (category === "network_switch") return "stream";
  const hostsStreamingApp = (setup.softwareEndpoints ?? []).some((endpoint) =>
    endpoint.hostDeviceId === device?.id &&
    (endpoint.ports ?? []).some((port) => String(port.protocol ?? "").toLowerCase().includes("rtmp"))
  );
  if (hostsStreamingApp) return "stream";
  const domains = deviceDomainsById.get(device?.id);
  if (domains?.has("video")) return "video";
  if (domains?.has("audio")) return "audio";
  return "neutral";
}

function getPhysicalMarkerCanvasLabel(device, placement, siblings, kind) {
  if (kind === "display") {
    if (device.id === "stage_display_tv") return "STAGE";
    return placement?.label?.trim() ? "" : "TV";
  }
  return getPlacementBadgeLabel(device, placement, siblings);
}

function physicalMarkerShapeMarkup(kind, radius, label) {
  const r = radius;
  if (kind === "display") {
    const w = r * 2.4;
    const h = r * 1.38;
    const rx = r * 0.16;
    const top = -h / 2 - r * 0.12;
    const bottom = top + h;
    const footY = bottom + r * 0.24;
    const fontSize = (r * (label.length >= 5 ? 0.62 : 0.8)).toFixed(2);
    const labelY = (top + h * 0.48 + Number(fontSize) * 0.34).toFixed(2);
    return {
      shape: `
        <rect class="marker-body" x="${(-w / 2).toFixed(3)}" y="${top.toFixed(3)}" width="${w.toFixed(3)}" height="${h.toFixed(3)}" rx="${rx.toFixed(3)}"></rect>
        <line class="marker-accent-line" x1="${(-w / 2 + r * 0.18).toFixed(3)}" y1="${(bottom - r * 0.14).toFixed(3)}" x2="${(w / 2 - r * 0.18).toFixed(3)}" y2="${(bottom - r * 0.14).toFixed(3)}"></line>
        <line class="marker-detail" x1="0" y1="${bottom.toFixed(3)}" x2="0" y2="${footY.toFixed(3)}"></line>
        <line class="marker-detail marker-stand-foot" x1="${(-r * 0.44).toFixed(3)}" y1="${footY.toFixed(3)}" x2="${(r * 0.44).toFixed(3)}" y2="${footY.toFixed(3)}"></line>
      `,
      labelMarkup: label ? `<text class="marker-label" x="0" y="${labelY}" font-size="${fontSize}px">${escapeHtml(label)}</text>` : "",
      sublabelY: (footY + r * 0.78).toFixed(2)
    };
  }
  if (kind === "speaker") {
    const topHalf = r * 0.8;
    const botHalf = r * 1.12;
    const yTop = -r * 0.76;
    const yBot = r * 0.78;
    const grilleY = yBot - r * 0.2;
    const fontSize = (r * (label.length >= 4 ? 0.56 : 0.66)).toFixed(2);
    const labelY = (r * 0.14).toFixed(2);
    return {
      shape: `
        <polygon class="marker-body" points="${(-topHalf).toFixed(3)},${yTop.toFixed(3)} ${topHalf.toFixed(3)},${yTop.toFixed(3)} ${botHalf.toFixed(3)},${yBot.toFixed(3)} ${(-botHalf).toFixed(3)},${yBot.toFixed(3)}" stroke-linejoin="round"></polygon>
        <line class="marker-accent-line" x1="${(-botHalf + r * 0.22).toFixed(3)}" y1="${grilleY.toFixed(3)}" x2="${(botHalf - r * 0.22).toFixed(3)}" y2="${grilleY.toFixed(3)}"></line>
      `,
      labelMarkup: label ? `<text class="marker-label" x="0" y="${labelY}" font-size="${fontSize}px">${escapeHtml(label)}</text>` : "",
      sublabelY: (yBot + r * 0.86).toFixed(2)
    };
  }
  if (kind === "microphone") {
    const bodyR = r * 0.96;
    const footY = bodyR + r * 0.2;
    const fontSize = (r * (label.length >= 4 ? 0.62 : 0.7)).toFixed(2);
    const labelY = (Number(fontSize) * 0.35).toFixed(2);
    return {
      shape: `
        <circle class="marker-body" r="${bodyR.toFixed(3)}"></circle>
        <line class="marker-detail" x1="0" y1="${bodyR.toFixed(3)}" x2="0" y2="${footY.toFixed(3)}"></line>
        <line class="marker-detail marker-stand-foot" x1="${(-r * 0.32).toFixed(3)}" y1="${footY.toFixed(3)}" x2="${(r * 0.32).toFixed(3)}" y2="${footY.toFixed(3)}"></line>
      `,
      labelMarkup: label ? `<text class="marker-label" x="0" y="${labelY}" font-size="${fontSize}px">${escapeHtml(label)}</text>` : "",
      sublabelY: (footY + r * 0.77).toFixed(2)
    };
  }
  const w = r * 2.2;
  const h = r * 1.56;
  const rx = r * 0.22;
  const x = -w / 2;
  const top = -h / 2;
  const bottom = h / 2;
  const barH = r * 0.26;
  const barPath = `M${(x + rx).toFixed(3)} ${top.toFixed(3)} H${(x + w - rx).toFixed(3)} Q${(x + w).toFixed(3)} ${top.toFixed(3)} ${(x + w).toFixed(3)} ${(top + rx).toFixed(3)} V${(top + barH).toFixed(3)} H${x.toFixed(3)} V${(top + rx).toFixed(3)} Q${x.toFixed(3)} ${top.toFixed(3)} ${(x + rx).toFixed(3)} ${top.toFixed(3)} Z`;
  const fontSize = (r * (label.length >= 4 ? 0.68 : 0.84)).toFixed(2);
  const labelY = (r * 0.13 + Number(fontSize) * 0.35).toFixed(2);
  return {
    shape: `
      <rect class="marker-body" x="${x.toFixed(3)}" y="${top.toFixed(3)}" width="${w.toFixed(3)}" height="${h.toFixed(3)}" rx="${rx.toFixed(3)}"></rect>
      <path class="marker-accent-bar" d="${barPath}"></path>
    `,
    labelMarkup: label ? `<text class="marker-label" x="0" y="${labelY}" font-size="${fontSize}px">${escapeHtml(label)}</text>` : "",
    sublabelY: (bottom + r * 0.84).toFixed(2)
  };
}

function getPlacementDisplayTitle(device, placement, allForDevice = null) {
  if (!device) return placement?.label || placement?.id || "Marker";
  if (placement?.label) return `${device.name} · ${placement.label}`;
  const siblings = allForDevice ?? getPlacementsForDevice(device.id);
  if (siblings.length > 1) {
    const idx = Math.max(1, siblings.findIndex((item) => item.id === placement.id) + 1);
    return `${device.name} #${idx}`;
  }
  return device.name;
}

function getPlacingTargetMeta(target) {
  if (!target) return null;
  if (target.type === "new-placement") {
    const device = deviceById.get(target.deviceId);
    if (!device) return null;
    const existingCount = getPlacementsForDevice(device.id).length;
    return {
      verb: existingCount > 0 ? "place another unit of" : "place",
      label: device.name
    };
  }
  if (target.type === "placement") {
    const placement = getPlacementById(target.id);
    if (!placement) return null;
    const device = deviceById.get(placement.deviceId);
    return {
      verb: "move",
      label: getPlacementDisplayTitle(device, placement)
    };
  }
  if (target.type === "passive") {
    const item = (state.physicalLayout.passiveObjects ?? []).find((candidate) => candidate.id === target.id);
    return item ? { verb: "move", label: item.label } : null;
  }
  if (target.type === "zone") {
    const zone = state.physicalLayout.zones.find((candidate) => candidate.id === target.id);
    return isZoneMovable(zone, state.physicalLayout.zones) ? { verb: "move", label: zone.label } : null;
  }
  return null;
}

function isZoneMovable(zone, allZones) {
  if (!zone) return false;
  if (zone.parentId !== "canvas") return true;
  const hasChildren = (allZones ?? []).some((item) => item.parentId === zone.id);
  if (hasChildren) return false;
  const canvas = state.physicalLayout?.canvas;
  return Boolean(canvas && (zone.width < canvas.width - 0.5 || zone.height < canvas.height - 0.5));
}

function isPhysicalZoneDraggable(zone, allZones) {
  if (!state.physicalMoveUnlocked || !isZoneMovable(zone, allZones)) return false;
  if (zone.parentId === "canvas") return true;
  const parent = allZones.find((item) => item.id === zone.parentId);
  const isNestedSubZone = parent
    ? zone.width < parent.width - 0.5 && zone.height < parent.height - 0.5
    : false;
  return isNestedSubZone || state.selectedZoneId === zone.id;
}

function renderPhysical(workspace) {
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const placedCount = new Set(
    physical.resolvedPlacements
      .filter((placement) => isPhysicalFloorPlanDevice(deviceById.get(placement.deviceId)))
      .map((placement) => placement.deviceId)
  ).size;
  const hasSelection = state.selectedCanvasObjects.length > 0 || Boolean(state.selectedDeviceId || state.selectedPlacementId || state.selectedZoneId || state.selectedPassiveObjectId || state.selectedConnectionId);
  const placingMeta = getPlacingTargetMeta(state.placingTarget);
  const moveUnlocked = state.physicalMoveUnlocked;
  const auditoriumZone = physical.zones.find((zone) => zone.id === "auditorium");
  const hasExteriorZones = physical.zones.some((zone) => zone.parentId === "canvas" && zone.id !== "auditorium");
  const captionDims = auditoriumZone
    ? `${auditoriumZone.width} × ${auditoriumZone.height} ${escapeHtml(physical.coordinateSystem.units)}${hasExteriorZones ? " + exterior" : ""}`
    : `${physical.canvas.width} × ${physical.canvas.height} ${escapeHtml(physical.coordinateSystem.units)}`;
  workspace.innerHTML = `
    <section class="canvas-toolbar physical-toolbar">
      <div class="toolbar-filters">${deviceFilterControlsMarkup({ physicalOnly: true })}</div>
      <div class="canvas-actions">
        <button type="button" class="secondary-button move-lock-toggle ${moveUnlocked ? "active-toggle" : ""}" data-action="toggle-physical-move-lock" aria-pressed="${moveUnlocked}" title="${moveUnlocked ? "Lock layout to prevent accidental moves" : "Unlock drag and arrow-key moving for devices, objects, and zones"}">${moveUnlocked ? "🔓 Move: Unlocked" : "🔒 Move: Locked"}</button>
        ${editorState.available ? `
          <div class="toolbar-dropdown">
            <button type="button" class="secondary-button" data-action="toggle-add-menu" aria-haspopup="menu" aria-expanded="false">＋ Add ▾</button>
            <div class="toolbar-dropdown-menu" role="menu" hidden>
              <button type="button" role="menuitem" data-add-action="place-devices">Place devices in zone…</button>
              <button type="button" role="menuitem" data-add-action="zone">Add zone</button>
              <button type="button" role="menuitem" data-add-action="passive-object">Add passive object</button>
              <button type="button" role="menuitem" data-add-action="device">Create new device</button>
            </div>
          </div>
        ` : ""}
        <button type="button" class="secondary-button" data-action="reset-layout">Reset layout</button>
        <button type="button" class="secondary-button" data-action="toggle-side-panel" aria-controls="physical-sidebar" aria-expanded="${state.showSidePanel}">${state.showSidePanel ? "Hide" : "Show"} details</button>
      </div>
    </section>
    <div class="content-grid physical-grid ${state.showSidePanel ? "" : "panel-hidden"}">
      <section class="surface physical-surface">
        <div class="canvas-caption ${moveUnlocked ? "move-unlocked-caption" : ""}">
          <span><strong>Approximate floor plan</strong> · ${captionDims} · physical devices only</span>
          ${moveUnlocked
            ? `<span class="caption-meta"><span>🔓 Move unlocked · Drag devices, objects, or zones · Arrow keys nudge selection</span><button type="button" class="text-button" data-action="lock-physical-move">Lock (Esc)</button></span>`
            : `<span id="physical-caption-hint">Layout locked · Click any device to inspect & reveal immediate wiring · Unlock move to drag</span>`}
          ${CANVAS_VIEW_CONTROLS_MARKUP}
        </div>
        <div class="canvas-stage">
          ${placingMeta ? `<div class="placement-mode-banner" role="status"><span data-placing-banner-text>Click inside any floor-plan zone to ${placingMeta.verb} <strong>${escapeHtml(placingMeta.label)}</strong></span><button type="button" class="text-button" data-action="cancel-placement-mode">Cancel (Esc)</button></div>` : ""}
          <div class="live-coords-pill" id="physical-live-coords" aria-live="off" hidden></div>
          ${physicalCanvasMarkup()}
        </div>
        <div class="legend physical-legend">
          <span class="legend-item"><svg class="legend-shape-svg domain-video" width="20" height="15" viewBox="-10 -8 20 15" aria-hidden="true"><rect class="marker-body" x="-8" y="-6" width="16" height="9" rx="1.4"></rect><line class="marker-detail" x1="0" y1="3" x2="0" y2="5.2"></line><line class="marker-detail marker-stand-foot" x1="-3.5" y1="5.2" x2="3.5" y2="5.2"></line></svg>Display</span>
          <span class="legend-item"><svg class="legend-shape-svg domain-audio" width="18" height="15" viewBox="-9 -8 18 15" aria-hidden="true"><polygon class="marker-body" points="-4.8,-5.5 4.8,-5.5 7.4,5.5 -7.4,5.5" stroke-linejoin="round"></polygon><line class="marker-accent-line" x1="-5.6" y1="3.8" x2="5.6" y2="3.8"></line></svg>Speaker</span>
          <span class="legend-item"><svg class="legend-shape-svg domain-audio" width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true"><circle class="marker-body" cy="-1" r="5.5"></circle><line class="marker-detail" x1="0" y1="4.5" x2="0" y2="6.6"></line><line class="marker-detail marker-stand-foot" x1="-2.4" y1="6.6" x2="2.4" y2="6.6"></line></svg>Audio Input</span>
          <span class="legend-item"><svg class="legend-shape-svg domain-neutral" width="18" height="14" viewBox="-9 -7 18 14" aria-hidden="true"><rect class="marker-body" x="-7.5" y="-5.5" width="15" height="11" rx="1.8"></rect><path class="marker-accent-bar" d="M-5.7 -5.5 H5.7 Q7.5 -5.5 7.5 -3.7 V-3.4 H-7.5 V-3.7 Q-7.5 -5.5 -5.7 -5.5 Z"></path></svg>Gear / Rack</span>
          <span class="legend-divider" aria-hidden="true"></span>
          <span class="legend-item"><i class="domain-dot domain-video"></i>Video</span>
          <span class="legend-item"><i class="domain-dot domain-audio"></i>Audio</span>
          <span class="legend-item"><i class="domain-dot domain-stream"></i>Stream / LAN</span>
          <span class="legend-divider" aria-hidden="true"></span>
          <span class="legend-item"><i class="physical-swatch passive-swatch"></i>Passive</span>
          <span class="legend-item"><i class="physical-swatch bench-swatch"></i>AV Bench</span>
          <span class="legend-item"><i class="physical-swatch rack-swatch"></i>Rack</span>
        </div>
        <p class="gesture-hint">Scroll or pinch to zoom · Drag to pan · Click a device for immediate wiring · Toggle Move: Unlocked to drag or nudge items · Shift-drag to marquee select</p>
      </section>
      <aside class="surface physical-sidebar" id="physical-sidebar">
        <div class="sidebar-tabs" role="tablist" aria-label="Floor plan sidebar">
          <button type="button" role="tab" class="sidebar-tab ${state.physicalSidebarTab === "equipment" ? "active" : ""}" data-sidebar-tab="equipment" aria-selected="${state.physicalSidebarTab === "equipment"}">Equipment <span class="sidebar-tab-count" id="physical-device-count">${placedCount}</span></button>
          <button type="button" role="tab" class="sidebar-tab ${state.physicalSidebarTab === "details" ? "active" : ""}" data-sidebar-tab="details" aria-selected="${state.physicalSidebarTab === "details"}">Details ${hasSelection ? `<span class="sidebar-selection-dot" aria-hidden="true"></span>` : ""}</button>
        </div>
        <div class="sidebar-pane" data-sidebar-pane="equipment" ${state.physicalSidebarTab === "equipment" ? "" : "hidden"}>
          <div id="physical-device-list" class="physical-device-list"></div>
          <div class="unplaced-card" id="unplaced-card"></div>
        </div>
        <div class="sidebar-pane" data-sidebar-pane="details" ${state.physicalSidebarTab === "details" ? "" : "hidden"}>
          <div class="inspector physical-inspector" id="inspector" aria-label="Selected object properties"></div>
        </div>
      </aside>
    </div>
  `;

  bindDeviceFilters(workspace, () => refreshPhysicalView(workspace), {
    onZoneChange: (zone) => zoomToPhysicalZone(zone)
  });
  workspace.querySelectorAll("[data-sidebar-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      state.physicalSidebarTab = button.dataset.sidebarTab;
      renderPhysical(workspace);
    });
  });
  workspace.querySelector('[data-action="toggle-physical-move-lock"]')?.addEventListener("click", () => {
    if (state.physicalMoveUnlocked) flushLayoutSave();
    state.physicalMoveUnlocked = !state.physicalMoveUnlocked;
    state.placingTarget = null;
    renderPhysical(workspace);
    if (state.physicalMoveUnlocked) workspace.querySelector("#physical-svg")?.focus();
  });
  workspace.querySelector('[data-action="cancel-placement-mode"]')?.addEventListener("click", () => {
    state.placingTarget = null;
    renderPhysical(workspace);
  });
  workspace.querySelector('[data-action="lock-physical-move"]')?.addEventListener("click", () => {
    flushLayoutSave();
    state.physicalMoveUnlocked = false;
    renderPhysical(workspace);
  });
  workspace.querySelectorAll("[data-zoom]").forEach((button) => {
    button.addEventListener("click", () => zoomCanvas("physical", button.dataset.zoom));
  });
  workspace.querySelector('[data-action="fit"]').addEventListener("click", () => fitCanvas("physical"));
  const addMenuBtn = workspace.querySelector('[data-action="toggle-add-menu"]');
  const addMenu = workspace.querySelector(".toolbar-dropdown-menu");
  addMenuBtn?.addEventListener("click", () => {
    const nextOpen = addMenu.hidden;
    addMenu.hidden = !nextOpen;
    addMenuBtn.setAttribute("aria-expanded", String(nextOpen));
  });
  workspace.querySelectorAll("[data-add-action]").forEach((button) => {
    button.addEventListener("click", () => {
      if (addMenu) addMenu.hidden = true;
      addMenuBtn?.setAttribute("aria-expanded", "false");
      const action = button.dataset.addAction;
      if (action === "place-devices") openZoneDevicePicker(state.selectedZoneId);
      else if (action === "zone") showZoneForm();
      else if (action === "passive-object") showPassiveObjectForm();
      else if (action === "device") showDeviceForm();
    });
  });
  workspace.querySelector('[data-action="reset-layout"]').addEventListener("click", () => {
    state.physicalLayout = structuredClone(originalPhysicalLayout);
    state.lastZoomedZone = "all";
    renderPhysical(workspace);
    if (state.deviceZone && state.deviceZone !== "all") {
      zoomToPhysicalZone(state.deviceZone);
    } else {
      resetCamera("physical");
    }
    void saveCurrentLayouts();
  });
  renderPhysicalList(workspace, physical);
  renderInspector(workspace.querySelector("#inspector"));
  renderPhysicalScene(workspace);
  attachCanvasInteractions(workspace.querySelector("#physical-svg"), "physical", getPhysicalDimensions(), workspace);
  if (state.deviceZone !== state.lastZoomedZone) {
    zoomToPhysicalZone(state.deviceZone);
  }
}

function passiveObjectShapeMarkup(item) {
  const w = item.width;
  const h = item.height;
  if (item.shape === "ellipse") {
    return `<ellipse class="passive-shape" cx="0" cy="0" rx="${w / 2}" ry="${h / 2}"></ellipse>`;
  }
  if (item.shape === "piano") {
    return `
      <path class="passive-shape" d="M${-w / 2} ${h / 2} V${-h * 0.32} C${-w / 2} ${-h * 0.54}, ${w * 0.18} ${-h * 0.54}, ${w * 0.28} ${-h * 0.24} C${w * 0.34} ${-h * 0.02}, ${w * 0.5} ${h * 0.02}, ${w * 0.5} ${h * 0.24} V${h / 2} Z"></path>
      <rect class="passive-detail" x="${-w * 0.44}" y="${h * 0.32}" width="${w * 0.88}" height="${h * 0.13}" rx="0.06"></rect>
    `;
  }
  if (item.shape === "drums") {
    const minSide = Math.min(w, h);
    return `
      <ellipse class="passive-shape" cx="0" cy="0" rx="${w / 2}" ry="${h / 2}"></ellipse>
      <rect class="passive-detail" x="${-w * 0.13}" y="${-h * 0.24}" width="${w * 0.26}" height="${h * 0.28}" rx="0.1"></rect>
      <circle class="passive-detail" cx="${-w * 0.24}" cy="${h * 0.1}" r="${minSide * 0.12}"></circle>
      <circle class="passive-detail" cx="${w * 0.24}" cy="${h * 0.08}" r="${minSide * 0.13}"></circle>
      <circle class="passive-cymbal" cx="${-w * 0.31}" cy="${-h * 0.14}" r="${minSide * 0.13}"></circle>
      <circle class="passive-cymbal" cx="${w * 0.32}" cy="${-h * 0.12}" r="${minSide * 0.14}"></circle>
    `;
  }
  return `<rect class="passive-shape" x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="0.25"></rect>`;
}

function physicalCanvasMarkup() {
  const camera = state.physicalCamera;
  const dims = getPhysicalDimensions();
  const modeClass = state.placingTarget
    ? "placing-mode"
    : state.physicalMoveUnlocked
      ? "move-unlocked"
      : "move-locked";
  return `<svg id="physical-svg" class="diagram-svg physical-svg ${modeClass}" viewBox="${dims.minX} ${dims.minY} ${dims.width} ${dims.height}" role="application" aria-label="Interactive approximate auditorium floor plan" tabindex="0">
    <g id="physical-viewport" transform="${cameraTransform(camera)}"></g>
  </svg>`;
}

function renderPhysicalScene(workspace) {
  const viewport = workspace.querySelector("#physical-viewport");
  if (!viewport) return;
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const visibleDeviceIds = new Set(getVisibleDevices({ physicalOnly: true }).map((device) => device.id));
  const zoneById = new Map(physical.zones.map((zone) => [zone.id, zone]));
  const zoneDeviceCounts = new Map();
  for (const placement of physical.resolvedPlacements) {
    if (!isPhysicalFloorPlanDevice(deviceById.get(placement.deviceId))) continue;
    zoneDeviceCounts.set(placement.parentId, (zoneDeviceCounts.get(placement.parentId) ?? 0) + 1);
  }
  const { width: canvasWidth, height: canvasHeight } = physical.canvas;
  const units = physical.coordinateSystem.units;
  const zoneShapes = physical.zones.map((zone) => {
    const x = zone.center.x - zone.width / 2;
    const y = -zone.center.y - zone.height / 2;
    const isRoot = zone.parentId === "canvas";
    const isExterior = isRoot && zone.id !== "auditorium";
    const selected = isCanvasObjectSelected("zone", zone.id) || state.selectedZoneId === zone.id;
    const dropTarget = state.dragTargetZoneId === zone.id;
    const candidate = state.placementCandidate?.type === "zone" && state.placementCandidate.id === zone.id;
    const movable = isPhysicalZoneDraggable(zone, physical.zones);
    const showInlineLabel = (!isRoot || (isExterior && zone.width >= 12)) && !["av_bench", "front_rack", "seating"].includes(zone.id);
    const zoneLabelMarkup = showInlineLabel
      ? `<text x="${x + 0.65}" y="${y + 1.4}" class="plan-zone-label">${escapeHtml(zone.label)}</text>`
      : "";
    return `<g class="plan-zone zone-${safeClass(zone.id)} ${isRoot ? "root-zone" : "nested-zone"} ${isExterior ? "exterior-zone" : ""} ${selected ? "selected-zone" : ""} ${dropTarget ? "drop-target-zone" : ""} ${candidate ? "placement-candidate" : ""} ${movable ? "movable-zone" : ""}" data-zone-id="${escapeHtml(zone.id)}" tabindex="-1" role="button" aria-label="Select zone: ${escapeHtml(zone.label)}">
      <rect x="${x}" y="${y}" width="${zone.width}" height="${zone.height}" rx="${isRoot ? 0.3 : 0.25}"></rect>
      ${zoneLabelMarkup}
      <title>${escapeHtml(zone.label)}${zone.notes ? ` · ${escapeHtml(zone.notes)}` : ""}</title>
    </g>`;
  }).join("");

  const seating = physical.zones.find((zone) => zone.id === "seating");
  let rows = "";
  let aisleMarks = "";
  if (seating && physical.aisles && physical.seatingRows) {
    const seatingCx = seating.center.x;
    const seatingLeft = seatingCx - seating.width / 2;
    const seatingRight = seatingCx + seating.width / 2;
    const seatingTop = -seating.center.y - seating.height / 2;
    const sideAisle = physical.aisles.sideWidth;
    const centerHalf = physical.aisles.centerWidth / 2;
    const leftBankStart = seatingLeft + sideAisle;
    const leftBankEnd = seatingCx - centerHalf;
    const rightBankStart = seatingCx + centerHalf;
    const rightBankEnd = seatingRight - sideAisle;
    const rowPitch = physical.seatingRows.pitch;
    const rowCount = physical.seatingRows.count;
    const rowInset = Math.max(0, (seating.height - (rowCount - 1) * rowPitch) / 2);
    rows = Array.from({ length: rowCount }, (_, index) => {
      const y = seatingTop + rowInset + index * rowPitch;
      const leftBank = { x: leftBankStart, width: leftBankEnd - leftBankStart };
      const rightBank = { x: rightBankStart, width: rightBankEnd - rightBankStart };
      return [leftBank, rightBank].map((bank) =>
        `<path class="seat-row" d="M${bank.x} ${y} h${bank.width}"></path>`
      ).join("");
    }).join("");
    aisleMarks = `
      <rect class="aisle" x="${seatingCx - centerHalf}" y="${seatingTop}" width="${physical.aisles.centerWidth}" height="${seating.height}"></rect>
      <rect class="side-aisle" x="${seatingLeft}" y="${seatingTop}" width="${sideAisle}" height="${seating.height}"></rect>
      <rect class="side-aisle" x="${seatingRight - sideAisle}" y="${seatingTop}" width="${sideAisle}" height="${seating.height}"></rect>
    `;
  }

  const passiveObjectShapes = physical.passiveObjects.map((item) => {
    const selected = isCanvasObjectSelected("passive", item.id) || state.selectedPassiveObjectId === item.id;
    const candidate = state.placementCandidate?.type === "passive" && state.placementCandidate.id === item.id;
    const rotateAttr = item.rotation ? ` rotate(${item.rotation})` : "";
    const parentLabel = physical.zones.find((zone) => zone.id === item.parentId)?.label ?? item.parentId;
    return `<g class="passive-object ${selected ? "selected-passive" : ""} ${candidate ? "placement-candidate" : ""}" data-passive-id="${escapeHtml(item.id)}" transform="translate(${item.center.x} ${-item.center.y})${rotateAttr}" tabindex="-1" role="button" aria-label="Passive object: ${escapeHtml(item.label)}">
      ${passiveObjectShapeMarkup(item)}
      <text class="passive-label" x="0" y="${item.shape === "piano" ? -0.15 : 0.25}" ${item.rotation ? `transform="rotate(${-item.rotation})"` : ""}>${escapeHtml(truncate(item.label, 18))}</text>
      <title>${escapeHtml(`${item.label} · Passive object · ${parentLabel} · ${item.width} × ${item.height} ${units}`)}${item.notes ? ` · ${escapeHtml(item.notes)}` : ""}</title>
    </g>`;
  }).join("");

  const showPhysicalWiring =
    !state.physicalMoveUnlocked &&
    !state.placingTarget &&
    state.selectedCanvasObjects.length <= 1 &&
    !state.selectedZoneId &&
    !state.selectedPassiveObjectId &&
    Boolean(state.selectedPlacementId || state.selectedDeviceId);

  const physicalWiring = showPhysicalWiring
    ? resolvePhysicalImmediateWiring(setup, physical, {
        deviceId: state.selectedDeviceId,
        placementId: state.selectedPlacementId,
        activeDomains: state.activeDomains,
        visibleDeviceIds
      })
    : {
        selectedDeviceId: null,
        selectedPlacementIds: new Set(),
        upstreamDeviceIds: new Set(),
        downstreamDeviceIds: new Set(),
        viaDeviceIds: new Set(),
        links: []
      };

  const hasActiveWiring = physicalWiring.links.length > 0;
  const activeNeighborhoodIds = new Set([
    ...(physicalWiring.selectedDeviceId ? [physicalWiring.selectedDeviceId] : []),
    ...physicalWiring.upstreamDeviceIds,
    ...physicalWiring.downstreamDeviceIds,
    ...physicalWiring.viaDeviceIds
  ]);

  const placementRadiusById = new Map();
  for (const placement of physical.resolvedPlacements) {
    const parentZone = zoneById.get(placement.parentId);
    placementRadiusById.set(
      placement.id,
      getZoneMarkerRadius(parentZone, zoneDeviceCounts.get(placement.parentId) ?? 1)
    );
  }

  const arrowDefs = Object.entries(PHYSICAL_WIRE_COLORS).map(([key, color]) => `
    <marker id="phys-arrow-${key}" viewBox="0 0 10 10" refX="8.4" refY="5" markerWidth="4.3" markerHeight="4.3" orient="auto" markerUnits="strokeWidth">
      <path d="M 1 1.4 L 9 5 L 1 8.6 z" fill="${color}"></path>
    </marker>
  `).join("");

  const wiringPathPieces = [];
  const wiringPillPieces = [];
  for (const [wireIndex, link] of physicalWiring.links.entries()) {
    const x1 = link.from.x;
    const y1 = -link.from.y;
    const x2 = link.to.x;
    const y2 = -link.to.y;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.25) continue;
    const ux = dx / dist;
    const uy = dy / dist;
    const rSrc = placementRadiusById.get(link.fromPlacementId) ?? 0.76;
    const rDst = placementRadiusById.get(link.toPlacementId) ?? 0.76;
    let startTrim = rSrc * 1.1;
    let endTrim = rDst * 1.16 + 0.22;
    const maxTrim = dist * 0.68;
    if (startTrim + endTrim > maxTrim) {
      const ratio = maxTrim / (startTrim + endTrim);
      startTrim *= ratio;
      endTrim *= ratio;
    }
    const sx = x1 + ux * startTrim;
    const sy = y1 + uy * startTrim;
    const ex = x2 - ux * endTrim;
    const ey = y2 - uy * endTrim;
    const nx = -uy;
    const ny = ux;
    const bend = link.hasReverse
      ? clamp(dist * 0.26, 0.85, 3.6)
      : clamp(dist * 0.11, 0.45, 3.2);
    const pillW = Math.max(2.2, link.label.length * 0.38 + 0.7);
    const pillH = 0.95;
    const cx = (sx + ex) / 2 + nx * bend;
    const cy = (sy + ey) / 2 + ny * bend;
    const mx = 0.25 * sx + 0.5 * cx + 0.25 * ex;
    const my = 0.25 * sy + 0.5 * cy + 0.25 * ey;
    const fromDev = deviceById.get(link.fromDeviceId);
    const toDev = deviceById.get(link.toDeviceId);
    const viaNames = (link.viaDeviceIds ?? [])
      .map((id) => deviceById.get(id)?.name)
      .filter(Boolean)
      .join(", ");
    const wireTitle = `${fromDev?.name ?? link.fromDeviceId} → ${toDev?.name ?? link.toDeviceId} · ${link.label}${viaNames ? ` · via ${viaNames}` : ""} (${link.direction})`;
    const wireClasses = [
      "physical-wire",
      `pw-${link.protocolKey}`,
      `pw-${link.direction}`,
      link.isViaHop ? "pw-via-hop" : ""
    ].filter(Boolean).join(" ");
    const wirePathData = `M${sx.toFixed(2)} ${sy.toFixed(2)} Q${cx.toFixed(2)} ${cy.toFixed(2)} ${ex.toFixed(2)} ${ey.toFixed(2)}`;
    wiringPathPieces.push(`
      <g class="physical-wire-group" data-wire-index="${wireIndex}">
        <title>${escapeHtml(wireTitle)}</title>
        <path class="physical-wire-hit" d="${wirePathData}"></path>
        <path class="${wireClasses}" d="${wirePathData}" marker-end="url(#phys-arrow-${link.protocolKey})"></path>
      </g>
    `);
    wiringPillPieces.push(`
      <g class="physical-wire-pill pw-${link.protocolKey}" data-wire-label="${wireIndex}" transform="translate(${mx.toFixed(2)} ${my.toFixed(2)})">
          <rect x="${(-pillW / 2).toFixed(2)}" y="${(-pillH / 2).toFixed(2)}" width="${pillW.toFixed(2)}" height="${pillH.toFixed(2)}" rx="0.46"></rect>
          <text x="0" y="0.21">${escapeHtml(link.label)}</text>
        </g>
    `);
  }

  const captionHint = workspace.querySelector("#physical-caption-hint");
  if (captionHint) {
    if (hasActiveWiring) {
      const selectedName = deviceById.get(physicalWiring.selectedDeviceId)?.name ?? "Selected device";
      const upCount = physicalWiring.upstreamDeviceIds.size;
      const downCount = physicalWiring.downstreamDeviceIds.size;
      const viaCount = physicalWiring.viaDeviceIds.size;
      const summaryParts = [
        upCount ? `${upCount} upstream` : "",
        downCount ? `${downCount} downstream` : "",
        viaCount ? `${viaCount} via` : ""
      ].filter(Boolean).join(" · ");
      captionHint.textContent = `Immediate wiring for ${selectedName} (${summaryParts}) · Click any neighbor to trace`;
    } else {
      captionHint.textContent = "Layout locked · Click any device to inspect & reveal immediate wiring · Unlock move to drag";
    }
  }

  const markers = physical.resolvedPlacements.map((placement) => {
    const device = deviceById.get(placement.deviceId);
    if (!device || !isPhysicalFloorPlanDevice(device) || !visibleDeviceIds.has(placement.deviceId)) return "";
    const siblings = physical.placementsByDeviceId.get(placement.deviceId) ?? [placement];
    const selected = isCanvasObjectSelected("placement", placement.id) ||
      state.selectedPlacementId === placement.id ||
      (!state.selectedPlacementId && (isCanvasObjectSelected("device", placement.deviceId) || state.selectedDeviceId === placement.deviceId));
    const siblingSelected = !selected && Boolean(state.selectedPlacementId && state.selectedDeviceId === placement.deviceId);
    const candidate = state.placementCandidate?.type === "placement" && state.placementCandidate.id === placement.id;
    const isViaHop = hasActiveWiring && !selected && physicalWiring.viaDeviceIds.has(placement.deviceId);
    const isNeighbor = hasActiveWiring && !selected && (
      physicalWiring.upstreamDeviceIds.has(placement.deviceId) ||
      physicalWiring.downstreamDeviceIds.has(placement.deviceId)
    );
    const isDimmed = hasActiveWiring && !selected && !siblingSelected && !activeNeighborhoodIds.has(placement.deviceId);
    const kind = getPhysicalMarkerKind(device);
    const domain = getPhysicalMarkerDomain(device);
    const canvasLabel = getPhysicalMarkerCanvasLabel(device, placement, siblings, kind);
    const displayTitle = getPlacementDisplayTitle(device, placement, siblings);
    const parentZone = zoneById.get(placement.parentId);
    const radius = placementRadiusById.get(placement.id) ?? 1;
    const hitRadius = Math.max(radius + 0.18, 1);
    const { shape, labelMarkup, sublabelY } = physicalMarkerShapeMarkup(kind, radius, canvasLabel);
    const countMeta = device.quantity > 1
      ? `${siblings.length} of ${device.quantity} placed`
      : siblings.length > 1
        ? `${siblings.length} markers placed`
        : "";
    const sublabelMarkup = placement.label
      ? `<text class="marker-sublabel" x="0" y="${sublabelY}">${escapeHtml(truncate(placement.label, 14))}</text>`
      : "";
    const viaHaloMarkup = isViaHop
      ? `<circle class="marker-via-halo" r="${(radius * 1.38).toFixed(2)}"></circle>`
      : "";
    const isStageDisplay = device.id === "stage_display_tv";
    return `<g class="physical-marker marker-kind-${kind} domain-${domain} ${isStageDisplay ? "stage-display-marker" : ""} ${selected ? "selected-marker" : ""} ${siblingSelected ? "sibling-selected-marker" : ""} ${isNeighbor ? "physical-neighbor-marker" : ""} ${isViaHop ? "physical-via-hop" : ""} ${isDimmed ? "physical-marker-dimmed" : ""} ${candidate ? "placement-candidate" : ""}" data-placement-id="${escapeHtml(placement.id)}" data-device-id="${escapeHtml(placement.deviceId)}" transform="translate(${placement.center.x} ${-placement.center.y})" tabindex="-1" role="button" aria-label="${escapeHtml(displayTitle)}">
      <circle class="marker-hit-area" r="${hitRadius}"></circle>
      ${viaHaloMarkup}
      ${shape}
      ${labelMarkup}
      ${sublabelMarkup}
      <title>${escapeHtml(displayTitle)}${countMeta ? ` · ${escapeHtml(countMeta)}` : ""} · ${escapeHtml(parentZone?.label ?? device.zone)}${device.notes ? ` · ${escapeHtml(device.notes)}` : ""}${placement.note ? ` · ${escapeHtml(placement.note)}` : ""}</title>
    </g>`;
  }).join("");
  const frontRack = physical.zones.find((zone) => zone.id === "front_rack");
  const avBench = physical.zones.find((zone) => zone.id === "av_bench");
  const auditorium = physical.zones.find((zone) => zone.id === "auditorium");
  const rear = physical.zones.find((zone) => zone.id === "rear_foyer");
  const compactExteriorZones = physical.zones.filter((zone) =>
    zone.parentId === "canvas" && zone.id !== "auditorium" && zone.width < 12
  );
  const dimRoom = auditorium ?? { center: { x: 0, y: 0 }, width: canvasWidth, height: canvasHeight };
  const dimLeft = dimRoom.center.x - dimRoom.width / 2;
  const dimRight = dimRoom.center.x + dimRoom.width / 2;
  const dimTop = -dimRoom.center.y - dimRoom.height / 2;
  const dimBottom = -dimRoom.center.y + dimRoom.height / 2;
  const dimCenterY = -dimRoom.center.y;
  const hasRightExterior = physical.zones.some((zone) =>
    zone.parentId === "canvas" && zone.id !== "auditorium" && zone.center.x > dimRight - 0.1
  );
  const lengthDimMarkup = hasRightExterior
    ? `
      <path class="dimension-line" d="M${dimLeft - 1.1} ${dimTop + 2} V${dimBottom - 2}"></path>
      <text class="dimension-label" x="${dimLeft - 2.3}" y="${dimCenterY}" transform="rotate(-90 ${dimLeft - 2.3} ${dimCenterY})" text-anchor="middle">≈ ${dimRoom.height} ${escapeHtml(units)} total length</text>
    `
    : `
      <path class="dimension-line" d="M${dimRight + 1.1} ${dimTop + 2} V${dimBottom - 2}"></path>
      <text class="dimension-label" x="${dimRight + 2.3}" y="${dimCenterY}" transform="rotate(90 ${dimRight + 2.3} ${dimCenterY})" text-anchor="middle">≈ ${dimRoom.height} ${escapeHtml(units)} total length</text>
    `;

  viewport.innerHTML = `
    <defs>
      <pattern id="rear-grid" width="1" height="1" patternUnits="userSpaceOnUse">
        <path d="M1 0 H0 V1" fill="none" stroke="#e4e6df" stroke-width="0.05"></path>
      </pattern>
      ${arrowDefs}
    </defs>
    <rect class="plan-paper" x="${-canvasWidth / 2}" y="${-canvasHeight / 2}" width="${canvasWidth}" height="${canvasHeight}"></rect>
    ${zoneShapes}
    ${rear ? `<rect class="rear-grid" x="${rear.center.x - rear.width / 2}" y="${-rear.center.y - rear.height / 2}" width="${rear.width}" height="${rear.height}"></rect>` : ""}
    ${aisleMarks}
    ${rows ? `<g class="seating-rows">${rows}</g>` : ""}
    ${auditorium ? `<text class="map-label" x="${auditorium.center.x}" y="${dimTop + 1.9}" text-anchor="middle">FRONT · STAGE / CHANCEL</text><text class="map-label" x="${auditorium.center.x}" y="${dimBottom - 1}" text-anchor="middle">REAR WALL</text>` : ""}
    <path class="dimension-line" d="M${dimLeft + 1} ${dimTop - 1.1} H${dimRight - 1}"></path>
    <text class="dimension-label" x="${dimRoom.center.x}" y="${dimTop - 1.7}" text-anchor="middle">≈ ${dimRoom.width} ${escapeHtml(units)} wall-to-wall</text>
    ${lengthDimMarkup}
    <g class="special-zone-label">
      ${seating ? `<text class="plan-zone-label seating-zone-label special-zone-trigger" data-zone-id="seating" role="button" tabindex="-1" aria-label="Select zone label: ${escapeHtml(seating.label)}" x="${seating.center.x + seating.width / 2 - (physical.aisles?.sideWidth ?? 0) - 0.8}" y="${-seating.center.y - seating.height / 2 + 1.4}" text-anchor="end">${escapeHtml(seating.label)}</text>` : ""}
      ${frontRack ? `<text class="special-zone-trigger" data-zone-id="front_rack" role="button" tabindex="-1" aria-label="Select zone label: ${escapeHtml(frontRack.label)}" x="${frontRack.center.x}" y="${-frontRack.center.y - frontRack.height / 2 - 0.55}" text-anchor="middle">${escapeHtml(frontRack.label.toUpperCase())}</text>` : ""}
      ${avBench ? `<text class="special-zone-trigger av-label" data-zone-id="av_bench" role="button" tabindex="-1" aria-label="Select zone label: ${escapeHtml(avBench.label)}" x="${avBench.center.x}" y="${-avBench.center.y - avBench.height / 2 - 0.55}" text-anchor="middle">${escapeHtml(avBench.label.toUpperCase())}</text>` : ""}
      ${compactExteriorZones.map((zone) => {
        const top = -zone.center.y - zone.height / 2;
        const upper = zone.label.toUpperCase();
        const words = upper.split(/\s+/).filter(Boolean);
        const lines = zone.width < 10 && words.length > 1
          ? [words.slice(0, Math.ceil(words.length / 2)).join(" "), words.slice(Math.ceil(words.length / 2)).join(" ")]
          : [upper];
        const placeInside = zone.height >= 10;
        const firstY = placeInside ? top + 1.85 : top - 0.85 - (lines.length - 1) * 0.95;
        const content = lines.length > 1
          ? lines.map((line, idx) => `<tspan x="${zone.center.x}" dy="${idx === 0 ? 0 : 0.98}">${escapeHtml(line)}</tspan>`).join("")
          : escapeHtml(lines[0]);
        return `<text class="special-zone-trigger exterior-zone-label${placeInside ? " is-inside" : ""}" data-zone-id="${escapeHtml(zone.id)}" role="button" tabindex="-1" aria-label="Select zone label: ${escapeHtml(zone.label)}" x="${zone.center.x}" y="${firstY.toFixed(2)}" text-anchor="middle">${content}</text>`;
      }).join("")}
    </g>
    <g class="passive-object-layer">${passiveObjectShapes}</g>
    <g class="physical-wiring-layer">${wiringPathPieces.join("")}</g>
    <g class="marker-layer">${markers}</g>
    <g class="physical-wiring-pills">${wiringPillPieces.join("")}</g>
  `;
  viewport.querySelectorAll("[data-wire-index]").forEach((wire) => {
    const label = viewport.querySelector(`[data-wire-label="${wire.dataset.wireIndex}"]`);
    wire.addEventListener("pointerenter", () => label?.classList.add("is-visible"));
    wire.addEventListener("pointerleave", () => label?.classList.remove("is-visible"));
  });
  syncCanvasEmptyState(workspace, visibleDeviceIds.size === 0, "No equipment matches these filters.");
  commentsUi.appendPinsToSvg(viewport, "physical", { deviceIds: visibleDeviceIds });
  viewport.setAttribute("transform", cameraTransform(state.physicalCamera));
}

function openPhysicalContextMenu(event, svg, workspace, keyboardTarget = null) {
  event.preventDefault();
  const bounds = svg.getBoundingClientRect();
  const marker = event.target?.closest?.("[data-placement-id], [data-device-id]");
  const passiveNode = !marker ? event.target?.closest?.("[data-passive-id]") : null;
  const zoneNode = !marker && !passiveNode ? event.target?.closest?.("[data-zone-id]") : null;
  const placementId = (keyboardTarget?.type === "placement" ? keyboardTarget.id : null)
    ?? marker?.dataset.placementId
    ?? (keyboardTarget?.type === "device" ? getPlacementsForDevice(keyboardTarget.id)[0]?.id ?? null : null);
  const placementObj = placementId ? getPlacementById(placementId) : null;
  const deviceId = placementObj?.deviceId
    ?? (keyboardTarget?.type === "device" ? keyboardTarget.id : null)
    ?? marker?.dataset.deviceId
    ?? null;
  const passiveId = !deviceId
    ? ((keyboardTarget?.type === "passive" ? keyboardTarget.id : null) ?? passiveNode?.dataset.passiveId ?? null)
    : null;
  const zoneId = !deviceId && !passiveId
    ? ((keyboardTarget?.type === "zone" ? keyboardTarget.id : null) ?? zoneNode?.dataset.zoneId ?? null)
    : null;
  const targetElement = placementId
    ? [...svg.querySelectorAll(".physical-marker")].find((item) => item.dataset.placementId === placementId)
    : deviceId
      ? [...svg.querySelectorAll(".physical-marker")].find((item) => item.dataset.deviceId === deviceId)
      : passiveId
        ? [...svg.querySelectorAll(".passive-object")].find((item) => item.dataset.passiveId === passiveId)
        : zoneId
          ? [...svg.querySelectorAll(".plan-zone")].find((item) => item.dataset.zoneId === zoneId)
          : null;
  const targetBounds = targetElement?.getBoundingClientRect() ?? null;
  const clientX = Number.isFinite(event.clientX) && event.clientX > 0
    ? event.clientX
    : targetBounds
      ? targetBounds.left + targetBounds.width / 2
      : bounds.left + bounds.width / 2;
  const clientY = Number.isFinite(event.clientY) && event.clientY > 0
    ? event.clientY
    : targetBounds
      ? targetBounds.top + targetBounds.height / 2
      : bounds.top + bounds.height / 2;
  const point = pointerToViewBox({ clientX, clientY }, svg, getPhysicalDimensions());
  const worldX = (point.x - state.physicalCamera.x) / state.physicalCamera.scale;
  const worldY = -(point.y - state.physicalCamera.y) / state.physicalCamera.scale;
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const parent = findContainingPhysicalZone(physical, worldX, worldY);
  const insideCanvas = Math.abs(worldX) <= physical.canvas.width / 2 && Math.abs(worldY) <= physical.canvas.height / 2;
  state.contextMenu = {
    x: Math.min(clientX, window.innerWidth - 255),
    y: Math.min(clientY, window.innerHeight - 280),
    placementId,
    deviceId,
    passiveId,
    zoneId: zoneId ?? parent?.id ?? null,
    placement: parent
      ? {
          parentId: parent.id,
          x: roundToTenth(worldX - parent.center.x),
          y: roundToTenth(worldY - parent.center.y),
          worldX: roundToTenth(worldX),
          worldY: roundToTenth(worldY),
          zone: parent.zone
        }
      : null,
    canvasPlacement: !parent && insideCanvas
      ? {
          parentId: "canvas",
          x: roundToTenth(worldX),
          y: roundToTenth(worldY),
          worldX: roundToTenth(worldX),
          worldY: roundToTenth(worldY)
        }
      : null
  };
  renderPhysicalContextMenu(workspace);
}

function renderPhysicalContextMenu(workspace) {
  app.querySelector(".canvas-context-menu")?.remove();
  const context = state.contextMenu;
  if (!context) return;
  const placementObj = context.placementId ? getPlacementById(context.placementId) : null;
  const deviceObj = context.deviceId ? deviceById.get(context.deviceId) : null;
  const markerDisplay = deviceObj && placementObj
    ? getPlacementDisplayTitle(deviceObj, placementObj)
    : deviceObj?.name ?? "";
  const passiveObj = context.passiveId
    ? (state.physicalLayout.passiveObjects ?? []).find((item) => item.id === context.passiveId)
    : null;
  const zoneObj = !deviceObj && !passiveObj && context.zoneId
    ? state.physicalLayout.zones.find((item) => item.id === context.zoneId)
    : null;
  const targetZone = context.placement
    ? state.physicalLayout.zones.find((item) => item.id === context.placement.parentId)
    : null;
  const zoneCreationPlacement = context.placement ?? context.canvasPlacement;
  const movableZone = isZoneMovable(zoneObj, state.physicalLayout.zones);
  const hasMovableObjectsOrZones =
    (state.physicalLayout.passiveObjects ?? []).length > 0 ||
    state.physicalLayout.zones.some((item) => isZoneMovable(item, state.physicalLayout.zones));

  const itemActions = [
    deviceObj && editorState.available ? `<button type="button" role="menuitem" data-context-edit-device>Edit ${escapeHtml(deviceObj.name)}</button>` : "",
    placementObj && editorState.available ? `<button type="button" role="menuitem" data-context-label-placement>${placementObj.label ? "Edit marker label…" : "Label marker…"}</button>` : "",
    deviceObj && editorState.available ? `<button type="button" role="menuitem" data-context-place-another>＋ Place another ${escapeHtml(deviceObj.name)}…</button>` : "",
    deviceObj && editorState.available ? `<button type="button" role="menuitem" data-context-duplicate-device>Duplicate ${escapeHtml(deviceObj.name)}…</button>` : "",
    placementObj ? `<button type="button" role="menuitem" data-context-move-device>Move ${escapeHtml(markerDisplay)}…</button>` : "",
    placementObj && editorState.available ? `<button type="button" role="menuitem" data-context-unplace-device>Remove marker from floor plan</button>` : "",
    passiveObj && editorState.available ? `<button type="button" role="menuitem" data-context-edit-passive>Edit ${escapeHtml(passiveObj.label)}</button>` : "",
    passiveObj ? `<button type="button" role="menuitem" data-context-move-passive>Move ${escapeHtml(passiveObj.label)}…</button>` : "",
    passiveObj && editorState.available ? `<button type="button" role="menuitem" data-context-delete-passive>Delete ${escapeHtml(passiveObj.label)}</button>` : ""
  ].filter(Boolean).join("");

  const zoneActions = [
    zoneObj && editorState.available ? `<button type="button" role="menuitem" data-context-edit-zone>Edit zone: ${escapeHtml(zoneObj.label)}</button>` : "",
    movableZone ? `<button type="button" role="menuitem" data-context-move-zone>Move zone: ${escapeHtml(zoneObj.label)}…</button>` : "",
    !deviceObj && !passiveObj && hasMovableObjectsOrZones && context.placement
      ? `<button type="button" role="menuitem" data-context-move-item>Move object or zone here…</button>`
      : ""
  ].filter(Boolean).join("");

  const menu = document.createElement("div");
  menu.className = "canvas-context-menu";
  menu.setAttribute("role", "menu");
  menu.style.left = `${Math.max(8, context.x)}px`;
  menu.style.top = `${Math.max(8, context.y)}px`;
  menu.innerHTML = `
    ${itemActions ? `${itemActions}<hr class="context-menu-divider">` : ""}
    ${editorState.available ? `<button type="button" role="menuitem" data-context-place-devices ${context.placement ? "" : "disabled"}>Place devices in ${escapeHtml(targetZone?.label ?? "zone")}…</button>` : ""}
    ${editorState.available && !deviceObj && !passiveObj ? `<button type="button" role="menuitem" data-context-add-passive ${context.placement ? "" : "disabled"}>＋ Add passive object here</button>` : ""}
    ${editorState.available && !deviceObj && !passiveObj ? `<button type="button" role="menuitem" data-context-add-zone ${zoneCreationPlacement ? "" : "disabled"}>＋ Add zone here</button>` : ""}
    ${zoneActions ? `<hr class="context-menu-divider">${zoneActions}` : ""}
    ${targetZone ? `<small>Zone: ${escapeHtml(targetZone.label)}</small>` : context.canvasPlacement ? `<small>Exterior canvas (outside sanctuary)</small>` : `<small>Choose a spot inside the floor plan.</small>`}
  `;
  app.append(menu);
  menu.querySelector("[data-context-edit-device]")?.addEventListener("click", () => {
    const id = context.deviceId;
    closeContextMenu();
    showDeviceForm(id);
  });
  menu.querySelector("[data-context-label-placement]")?.addEventListener("click", () => {
    const pid = context.placementId;
    closeContextMenu();
    if (pid) showPlacementLabelForm(pid);
  });
  menu.querySelector("[data-context-place-another]")?.addEventListener("click", () => {
    const id = context.deviceId;
    closeContextMenu();
    state.moveNode = false;
    state.placingTarget = { type: "new-placement", deviceId: id };
    renderPhysical(workspace);
  });
  menu.querySelector("[data-context-duplicate-device]")?.addEventListener("click", () => {
    const id = context.deviceId;
    const sourceDevice = deviceById.get(id);
    const sourcePlacement = placementObj ?? context.placement;
    closeContextMenu();
    const dupPlacement = sourcePlacement?.parentId
      ? {
          parentId: sourcePlacement.parentId,
          x: sourcePlacement.x,
          y: sourcePlacement.y,
          zone: sourceDevice?.zone
        }
      : null;
    showDeviceForm(null, dupPlacement, { duplicateFromId: id });
  });
  menu.querySelector("[data-context-move-device]")?.addEventListener("click", () => {
    const pid = context.placementId;
    closeContextMenu();
    if (!pid) return;
    state.moveNode = false;
    state.placingTarget = { type: "placement", id: pid };
    renderPhysical(workspace);
  });
  menu.querySelector("[data-context-unplace-device]")?.addEventListener("click", () => {
    const pid = context.placementId;
    closeContextMenu();
    if (pid) void removePlacementById(pid);
  });
  menu.querySelector("[data-context-edit-passive]")?.addEventListener("click", () => {
    const id = context.passiveId;
    closeContextMenu();
    showPassiveObjectForm(id);
  });
  menu.querySelector("[data-context-move-passive]")?.addEventListener("click", () => {
    const id = context.passiveId;
    closeContextMenu();
    state.moveNode = false;
    state.placingTarget = { type: "passive", id };
    renderPhysical(workspace);
  });
  menu.querySelector("[data-context-delete-passive]")?.addEventListener("click", () => {
    const id = context.passiveId;
    closeContextMenu();
    deletePassiveObject(id);
  });
  menu.querySelector("[data-context-edit-zone]")?.addEventListener("click", () => {
    const id = context.zoneId;
    closeContextMenu();
    showZoneForm(id);
  });
  menu.querySelector("[data-context-move-zone]")?.addEventListener("click", () => {
    const id = context.zoneId;
    closeContextMenu();
    state.moveNode = false;
    state.placingTarget = { type: "zone", id };
    renderPhysical(workspace);
  });
  menu.querySelector("[data-context-place-devices]")?.addEventListener("click", () => {
    const placement = context.placement;
    closeContextMenu();
    openZoneDevicePicker(placement?.parentId ?? null, {
      preferredPoint: placement ? { x: placement.x, y: placement.y } : null
    });
  });
  menu.querySelector("[data-context-move-item]")?.addEventListener("click", () => {
    const placement = context.placement;
    closeContextMenu();
    openObjectOrZoneMovePicker(placement);
  });
  menu.querySelector("[data-context-add-passive]")?.addEventListener("click", () => {
    const placement = context.placement;
    closeContextMenu();
    showPassiveObjectForm(null, placement);
  });
  menu.querySelector("[data-context-add-zone]")?.addEventListener("click", () => {
    const placement = context.placement ?? context.canvasPlacement;
    closeContextMenu();
    showZoneForm(null, placement);
  });
}

function closeContextMenu() {
  state.contextMenu = null;
  app.querySelector(".canvas-context-menu")?.remove();
}

function openZoneDevicePicker(initialZoneId = null, { preferredPoint = null } = {}) {
  if (!editorState.available) return;
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const zones = physical.zones;
  const defaultZoneId = initialZoneId && zones.some((z) => z.id === initialZoneId)
    ? initialZoneId
    : state.selectedZoneId && zones.some((z) => z.id === state.selectedZoneId)
      ? state.selectedZoneId
      : zones.find((z) => z.id === "stage")?.id ?? zones[0]?.id;
  if (!defaultZoneId) return;

  let selectedZoneId = defaultZoneId;
  const checkedDeviceIds = new Set();
  const physicalDevices = getPhysicalFloorPlanDevices(setup);
  const units = state.physicalLayout.coordinateSystem.units;
  const zoneById = new Map(zones.map((z) => [z.id, z]));

  const modal = showModal("Place physical devices in zone", `
    <div class="zone-device-picker">
      <div class="zone-picker-top">
        <label class="zone-picker-select">Destination zone
          <select id="zone-picker-target" name="targetZone" data-target-zone>
            ${zones.map((zone) => `<option value="${escapeHtml(zone.id)}" ${zone.id === selectedZoneId ? "selected" : ""}>${escapeHtml(zone.label)} (${zone.width} × ${zone.height} ${escapeHtml(units)})</option>`).join("")}
          </select>
        </label>
        <p class="muted-copy zone-picker-note">Physical hardware only — software endpoints and inline/cloud items are skipped. Multiple devices arrange neatly without overlapping.</p>
      </div>
      <div class="zone-picker-controls">
        <input type="search" id="zone-device-search" name="zoneDeviceSearch" data-zone-device-search placeholder="Filter physical devices by name or zone…" autocomplete="off" aria-label="Filter physical devices">
        <button type="button" class="secondary-button" data-select-all-unplaced hidden>Select all unplaced</button>
      </div>
      <div class="placement-device-list zone-device-checklist" role="group" aria-label="Physical devices"></div>
      <div class="form-actions sticky-form-actions">
        <button type="button" class="secondary-button" data-create-device-in-zone>＋ New physical device</button>
        <div class="zone-picker-submit-group">
          <button type="button" class="secondary-button" data-cancel-placement>Cancel</button>
          <button type="button" class="primary-button" data-confirm-zone-devices disabled>Place in zone</button>
        </div>
      </div>
    </div>
  `);

  const zoneSelect = modal.querySelector("[data-target-zone]");
  const search = modal.querySelector("[data-zone-device-search]");
  const list = modal.querySelector(".zone-device-checklist");
  const selectAllUnplacedBtn = modal.querySelector("[data-select-all-unplaced]");
  const confirmBtn = modal.querySelector("[data-confirm-zone-devices]");

  const updateConfirmButton = () => {
    const targetZone = zoneById.get(selectedZoneId);
    const count = checkedDeviceIds.size;
    confirmBtn.disabled = count === 0;
    confirmBtn.textContent = count === 0
      ? `Select devices to place`
      : `Place ${count} device${count === 1 ? "" : "s"} in ${targetZone?.label ?? "zone"}`;
  };

  const renderChecklist = () => {
    const query = search.value.trim().toLowerCase();
    const targetZone = zoneById.get(selectedZoneId);
    const matching = physicalDevices.filter((device) =>
      !query ||
      device.name.toLowerCase().includes(query) ||
      device.id.toLowerCase().includes(query) ||
      device.zone.toLowerCase().includes(query) ||
      device.category.toLowerCase().includes(query) ||
      getDeviceCategoryLabel(device.category).toLowerCase().includes(query)
    );
    const placementsByDevice = new Map();
    for (const item of state.physicalLayout.placements ?? []) {
      if (!placementsByDevice.has(item.deviceId)) placementsByDevice.set(item.deviceId, []);
      placementsByDevice.get(item.deviceId).push(item);
    }
    const isMultiUnitEligible = (device, listForDevice) =>
      (device.quantity ?? 1) > 1 || listForDevice.length > 1;
    const unplaced = matching.filter((device) => (placementsByDevice.get(device.id)?.length ?? 0) === 0);
    const addAnother = matching.filter((device) => {
      const listForDevice = placementsByDevice.get(device.id) ?? [];
      return listForDevice.length > 0 && isMultiUnitEligible(device, listForDevice);
    });
    const inOtherZones = matching.filter((device) => {
      const listForDevice = placementsByDevice.get(device.id) ?? [];
      return listForDevice.length === 1 && !isMultiUnitEligible(device, listForDevice) && listForDevice[0].parentId !== selectedZoneId;
    });
    const alreadyHere = matching.filter((device) => {
      const listForDevice = placementsByDevice.get(device.id) ?? [];
      return listForDevice.length === 1 && !isMultiUnitEligible(device, listForDevice) && listForDevice[0].parentId === selectedZoneId;
    });
    const allUnplaced = physicalDevices.filter((device) => (placementsByDevice.get(device.id)?.length ?? 0) === 0);
    selectAllUnplacedBtn.hidden = allUnplaced.length < 2;
    if (allUnplaced.length >= 2) {
      const allChecked = allUnplaced.every((d) => checkedDeviceIds.has(d.id));
      selectAllUnplacedBtn.textContent = allChecked ? "Clear unplaced" : `Select all unplaced (${allUnplaced.length})`;
    }

    const rowMarkup = (device, { statusLabel, statusClass = "", disabled = false } = {}) => {
      const checked = !disabled && checkedDeviceIds.has(device.id);
      return `
        <label class="zone-device-option ${checked ? "checked" : ""} ${disabled ? "already-placed" : ""}">
          <input type="checkbox" id="pick-device-${escapeHtml(device.id)}" name="pickDevice" value="${escapeHtml(device.id)}" data-pick-device="${escapeHtml(device.id)}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""}>
          <span class="device-index">${escapeHtml(physicalShortLabel(device))}</span>
          <span class="zone-device-option-text">
            <strong>${escapeHtml(device.name)}${device.quantity > 1 ? ` ×${device.quantity}` : ""}</strong>
            <small>${escapeHtml(device.zone)} · ${escapeHtml(getDeviceCategoryLabel(device.category))}</small>
          </span>
          <span class="placement-kind-badge ${statusClass}">${escapeHtml(statusLabel)}</span>
        </label>
      `;
    };

    const sections = [];
    if (unplaced.length) {
      sections.push(`
        <div class="checklist-section-label">Not yet on floor plan (${unplaced.length})</div>
        ${unplaced.map((d) => rowMarkup(d, { statusLabel: "Unplaced", statusClass: "kind-unplaced" })).join("")}
      `);
    }
    if (addAnother.length) {
      sections.push(`
        <div class="checklist-section-label">Add another unit to ${escapeHtml(targetZone?.label ?? selectedZoneId)} (${addAnother.length})</div>
        ${addAnother.map((d) => {
          const count = placementsByDevice.get(d.id)?.length ?? 0;
          const badgeText = d.quantity > 1 ? `${count} of ${d.quantity} placed` : `${count} placed`;
          return rowMarkup(d, {
            statusLabel: badgeText,
            statusClass: "kind-unplaced"
          });
        }).join("")}
      `);
    }
    if (inOtherZones.length) {
      sections.push(`
        <div class="checklist-section-label">Move from another zone (${inOtherZones.length})</div>
        ${inOtherZones.map((d) => {
          const currentParentId = placementsByDevice.get(d.id)?.[0]?.parentId;
          const currentLabel = zoneById.get(currentParentId)?.label ?? currentParentId;
          return rowMarkup(d, {
            statusLabel: `In ${currentLabel}`,
            statusClass: "kind-device"
          });
        }).join("")}
      `);
    }
    if (alreadyHere.length) {
      sections.push(`
        <div class="checklist-section-label">Already in ${escapeHtml(targetZone?.label ?? selectedZoneId)} (${alreadyHere.length})</div>
        ${alreadyHere.map((d) => rowMarkup(d, { statusLabel: "Already here", statusClass: "kind-here", disabled: true })).join("")}
      `);
    }

    list.innerHTML = sections.join("") || `<p class="muted-copy padded-empty">No matching physical devices.</p>`;
    list.querySelectorAll("[data-pick-device]").forEach((input) => {
      input.addEventListener("change", () => {
        const id = input.dataset.pickDevice;
        if (input.checked) checkedDeviceIds.add(id);
        else checkedDeviceIds.delete(id);
        input.closest(".zone-device-option")?.classList.toggle("checked", input.checked);
        updateConfirmButton();
        if (allUnplaced.length >= 2) {
          const allChecked = allUnplaced.every((d) => checkedDeviceIds.has(d.id));
          selectAllUnplacedBtn.textContent = allChecked ? "Clear unplaced" : `Select all unplaced (${allUnplaced.length})`;
        }
      });
    });
    updateConfirmButton();
  };

  zoneSelect.addEventListener("change", () => {
    selectedZoneId = zoneSelect.value;
    for (const id of [...checkedDeviceIds]) {
      const device = deviceById.get(id);
      const listForDevice = getPlacementsForDevice(id);
      if (listForDevice.length === 1 && !((device?.quantity ?? 1) > 1) && listForDevice[0].parentId === selectedZoneId) {
        checkedDeviceIds.delete(id);
      }
    }
    renderChecklist();
  });
  search.addEventListener("input", renderChecklist);
  selectAllUnplacedBtn.addEventListener("click", () => {
    const allUnplaced = physicalDevices.filter((device) => getPlacementsForDevice(device.id).length === 0);
    const allChecked = allUnplaced.every((d) => checkedDeviceIds.has(d.id));
    for (const d of allUnplaced) {
      if (allChecked) checkedDeviceIds.delete(d.id);
      else checkedDeviceIds.add(d.id);
    }
    renderChecklist();
  });
  confirmBtn.addEventListener("click", () => {
    if (!checkedDeviceIds.size) return;
    const ids = [...checkedDeviceIds];
    const point = selectedZoneId === initialZoneId ? preferredPoint : null;
    void placeDevicesInZone(selectedZoneId, ids, { preferredPoint: point });
  });
  modal.querySelector("[data-create-device-in-zone]").addEventListener("click", () => {
    const targetZone = zoneById.get(selectedZoneId);
    closeModal(true);
    showDeviceForm(null, {
      parentId: selectedZoneId,
      x: selectedZoneId === initialZoneId && preferredPoint ? preferredPoint.x : 0,
      y: selectedZoneId === initialZoneId && preferredPoint ? preferredPoint.y : 0,
      zone: targetZone?.zone
    });
  });
  modal.querySelector("[data-cancel-placement]").addEventListener("click", () => closeModal());
  renderChecklist();
  search.focus();
}

function openObjectOrZoneMovePicker(placement) {
  if (!placement) {
    showModal("Choose a spot inside the floor plan", `<p>Choose a spot inside a defined floor-plan zone.</p>`);
    return;
  }
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const targetZone = physical.zones.find((zone) => zone.id === placement.parentId);
  const worldX = Number.isFinite(placement.worldX)
    ? placement.worldX
    : roundToTenth((targetZone?.center.x ?? 0) + placement.x);
  const worldY = Number.isFinite(placement.worldY)
    ? placement.worldY
    : roundToTenth((targetZone?.center.y ?? 0) + placement.y);
  const fullPlacement = { ...placement, worldX, worldY };
  state.pendingPlacement = fullPlacement;
  state.placementCandidate = null;

  const passiveItems = state.physicalLayout.passiveObjects ?? [];
  const movableZones = state.physicalLayout.zones.filter((zone) => zone.parentId !== "canvas");
  const units = state.physicalLayout.coordinateSystem.units;

  const modal = showModal("Move passive object or zone here", `
    <p>Destination: <strong>${escapeHtml(targetZone?.label ?? placement.parentId)}</strong> · offset (${placement.x}, ${placement.y}) ${escapeHtml(units)}.</p>
    <label class="picker-search">Find an object or zone<input type="search" id="placement-search" name="placementSearch" data-placement-search placeholder="Type a name…" autocomplete="off"></label>
    <div class="placement-device-list" role="listbox" aria-label="Passive objects and movable zones"></div>
    <div class="placement-selection" aria-live="polite"><p class="muted-copy">Click an object or zone above to preview moving it here.</p></div>
    <div class="form-actions"><button type="button" class="secondary-button" data-cancel-placement>Cancel</button></div>
  `);
  const list = modal.querySelector(".placement-device-list");
  const selection = modal.querySelector(".placement-selection");
  const search = modal.querySelector("[data-placement-search]");

  const entries = [
    ...passiveItems.map((item) => {
      const parentLabel = state.physicalLayout.zones.find((zone) => zone.id === item.parentId)?.label ?? item.parentId;
      return {
        type: "passive",
        id: item.id,
        label: item.label,
        kindLabel: "Object",
        meta: `Passive object · in ${parentLabel} · ${item.width} × ${item.height} ${units}`,
        searchText: `${item.label} ${item.id} ${parentLabel} passive object`.toLowerCase()
      };
    }),
    ...movableZones.map((zone) => {
      const parentLabel = state.physicalLayout.zones.find((item) => item.id === zone.parentId)?.label ?? zone.parentId;
      return {
        type: "zone",
        id: zone.id,
        label: zone.label,
        kindLabel: "Zone",
        meta: `Zone · in ${parentLabel} · ${zone.width} × ${zone.height} ${units}`,
        searchText: `${zone.label} ${zone.id} ${parentLabel} zone`.toLowerCase()
      };
    })
  ];

  const isSelectedCandidate = (entry) =>
    state.placementCandidate?.type === entry.type && state.placementCandidate?.id === entry.id;

  const selectCandidate = (candidate) => {
    state.placementCandidate = candidate;
    renderPhysicalScene(app.querySelector("#workspace"));
    list.querySelectorAll("[data-placement-id]").forEach((button) => {
      const selected = button.dataset.placementType === candidate.type && button.dataset.placementId === candidate.id;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-selected", String(selected));
    });

    if (candidate.type === "passive") {
      const item = passiveItems.find((entry) => entry.id === candidate.id);
      if (!item) return;
      const computed = computePassiveObjectPlacement(physical, candidate.id, worldX, worldY);
      if (!computed.ok) {
        selection.innerHTML = `<p class="placement-error">${escapeHtml(computed.reason)}</p><button type="button" class="primary-button" disabled>Move object here</button>`;
        return;
      }
      selection.innerHTML = `
        <p>Move <strong>${escapeHtml(item.label)}</strong> into <strong>${escapeHtml(computed.parentLabel)}</strong> at (${computed.x}, ${computed.y}) ${escapeHtml(units)}${computed.clamped ? " <small>(adjusted to fit bounds)</small>" : ""}.</p>
        <button type="button" class="primary-button" data-confirm-placement>Move object here</button>
      `;
      selection.querySelector("[data-confirm-placement]").addEventListener("click", () => {
        void moveExistingPassiveObject(candidate.id, computed);
      });
      return;
    }

    if (candidate.type === "zone") {
      const zone = movableZones.find((entry) => entry.id === candidate.id);
      if (!zone) return;
      const computed = computeZoneMovePlacement(physical, candidate.id, worldX, worldY);
      if (!computed.ok) {
        selection.innerHTML = `<p class="placement-error">${escapeHtml(computed.reason)}</p><button type="button" class="primary-button" disabled>Move zone here</button>`;
        return;
      }
      selection.innerHTML = `
        <p>Move zone <strong>${escapeHtml(zone.label)}</strong> inside <strong>${escapeHtml(computed.parentLabel)}</strong> at (${computed.x}, ${computed.y}) ${escapeHtml(units)}${computed.clamped ? " <small>(adjusted to fit bounds)</small>" : ""}. Nested devices, objects, and child zones move with it.</p>
        <button type="button" class="primary-button" data-confirm-placement>Move zone here</button>
      `;
      selection.querySelector("[data-confirm-placement]").addEventListener("click", () => {
        void moveExistingZone(candidate.id, computed);
      });
    }
  };

  const renderChoices = () => {
    const query = search.value.trim().toLowerCase();
    const visible = entries.filter((entry) => !query || entry.searchText.includes(query));
    list.innerHTML = visible.map((entry) => `
      <button type="button" class="placement-choice ${isSelectedCandidate(entry) ? "selected" : ""}" role="option" aria-selected="${isSelectedCandidate(entry)}" data-placement-type="${escapeHtml(entry.type)}" data-placement-id="${escapeHtml(entry.id)}">
        <span class="placement-choice-head"><strong>${escapeHtml(entry.label)}</strong><span class="placement-kind-badge kind-${escapeHtml(entry.type)}">${escapeHtml(entry.kindLabel)}</span></span>
        <small>${escapeHtml(entry.meta)}</small>
      </button>
    `).join("") || `<p class="muted-copy padded-empty">No matching objects or zones.</p>`;
    list.querySelectorAll("[data-placement-id]").forEach((button) => {
      button.addEventListener("click", () => selectCandidate({
        type: button.dataset.placementType,
        id: button.dataset.placementId
      }));
    });
  };

  search.addEventListener("input", renderChoices);
  modal.querySelector("[data-cancel-placement]").addEventListener("click", () => closeModal());
  renderChoices();
  search.focus();
}

async function placeDevicesInZone(zoneId, deviceIds, { preferredPoint = null } = {}) {
  const validIds = deviceIds.filter((id) => isPhysicalFloorPlanDevice(deviceById.get(id)));
  if (!validIds.length) return;
  const nextPhysical = structuredClone(state.physicalLayout);
  const resolved = resolvePhysicalLayout(nextPhysical);
  const placementIdsToPlace = [];
  const newPlacementMetaById = {};
  const virtualPlacements = [...nextPhysical.placements];
  for (const deviceId of validIds) {
    const device = deviceById.get(deviceId);
    const existing = nextPhysical.placements.filter((item) => item.deviceId === deviceId);
    const moveSingle = existing.length === 1 && !((device?.quantity ?? 1) > 1);
    if (moveSingle) {
      placementIdsToPlace.push(existing[0].id);
    } else {
      const nextId = createPlacementId(virtualPlacements, deviceId);
      virtualPlacements.push({ id: nextId, deviceId });
      placementIdsToPlace.push(nextId);
      newPlacementMetaById[nextId] = { deviceId };
    }
  }
  const updates = computeZoneDevicePlacements(resolved, zoneId, placementIdsToPlace, { preferredPoint });
  applyZonePlacementUpdates(nextPhysical, updates, newPlacementMetaById);
  try {
    resolvePhysicalLayout(nextPhysical);
  } catch (error) {
    showModal("Could not place devices", `<p>${escapeHtml(error.message)}</p>`);
    return;
  }
  const nextLogical = {
    ...structuredClone(logicalLayout),
    positions: { ...state.logicalPositions }
  };
  const saved = await persistConfiguration(setup, nextLogical, nextPhysical);
  if (saved) {
    closeModal(true);
    state.pendingPlacement = null;
    state.placementCandidate = null;
    state.placingTarget = null;
    state.dragTargetZoneId = null;
    setCanvasSelection([{ type: "zone", id: zoneId }]);
    state.physicalSidebarTab = "details";
    renderApp();
  }
}

async function placeNewDeviceMarker(zoneId, deviceId, { preferredPoint = null } = {}) {
  if (!isPhysicalFloorPlanDevice(deviceById.get(deviceId))) return;
  const nextPhysical = structuredClone(state.physicalLayout);
  const resolved = resolvePhysicalLayout(nextPhysical);
  const nextId = createPlacementId(nextPhysical.placements, deviceId);
  const updates = computeZoneDevicePlacements(resolved, zoneId, [nextId], { preferredPoint });
  applyZonePlacementUpdates(nextPhysical, updates, { [nextId]: { deviceId } });
  try {
    resolvePhysicalLayout(nextPhysical);
  } catch (error) {
    showModal("Could not place device", `<p>${escapeHtml(error.message)}</p>`);
    return;
  }
  const nextLogical = {
    ...structuredClone(logicalLayout),
    positions: { ...state.logicalPositions }
  };
  const saved = await persistConfiguration(setup, nextLogical, nextPhysical);
  if (saved) {
    closeModal(true);
    state.pendingPlacement = null;
    state.placementCandidate = null;
    state.placingTarget = null;
    state.dragTargetZoneId = null;
    setCanvasSelection([{ type: "placement", id: nextId }]);
    state.physicalSidebarTab = "details";
    renderApp();
  }
}

async function moveExistingPlacement(zoneId, placementId, { preferredPoint = null } = {}) {
  const nextPhysical = structuredClone(state.physicalLayout);
  if (!nextPhysical.placements.some((item) => item.id === placementId)) return;
  const resolved = resolvePhysicalLayout(nextPhysical);
  const updates = computeZoneDevicePlacements(resolved, zoneId, [placementId], { preferredPoint });
  applyZonePlacementUpdates(nextPhysical, updates);
  try {
    resolvePhysicalLayout(nextPhysical);
  } catch (error) {
    showModal("Could not move marker", `<p>${escapeHtml(error.message)}</p>`);
    return;
  }
  const nextLogical = {
    ...structuredClone(logicalLayout),
    positions: { ...state.logicalPositions }
  };
  const saved = await persistConfiguration(setup, nextLogical, nextPhysical);
  if (saved) {
    closeModal(true);
    state.pendingPlacement = null;
    state.placementCandidate = null;
    state.placingTarget = null;
    state.dragTargetZoneId = null;
    setCanvasSelection([{ type: "placement", id: placementId }]);
    state.physicalSidebarTab = "details";
    renderApp();
  }
}

function showPlacementLabelForm(placementId) {
  if (!editorState.available) return;
  const placement = getPlacementById(placementId);
  if (!placement) return;
  const device = deviceById.get(placement.deviceId);
  const zoneLabel = state.physicalLayout.zones.find((item) => item.id === placement.parentId)?.label ?? placement.parentId;
  const units = state.physicalLayout.coordinateSystem.units;
  const modal = showModal(`Label marker · ${device?.name ?? placement.deviceId}`, `
    <form class="device-form" data-placement-label-form>
      <p class="form-intro">Optional floor-plan label for this unit in <strong>${escapeHtml(zoneLabel)}</strong> (${placement.x}, ${placement.y} ${escapeHtml(units)}). Leave blank to use automatic numbering.</p>
      <div class="form-grid">
        <label class="form-span-2">Marker label<input name="label" maxlength="60" value="${escapeHtml(placement.label ?? "")}" placeholder="e.g. Front Left, Piano, Stage Right, Foyer"></label>
      </div>
      <label class="form-wide">Placement note<textarea name="note" rows="2" maxlength="300" placeholder="Optional mounting or floor-plan note">${escapeHtml(placement.note ?? "")}</textarea></label>
      <div class="form-error" id="device-form-errors" role="alert" hidden></div>
      <div class="form-actions"><button type="button" class="secondary-button" data-cancel-form>Cancel</button><button type="submit" class="primary-button">Save label</button></div>
    </form>
  `);
  const form = modal.querySelector("[data-placement-label-form]");
  modal.querySelector("[data-cancel-form]").addEventListener("click", () => closeModal(true));
  form.elements.label.focus();
  form.elements.label.select();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (editorState.saving) return;
    const nextPhysical = structuredClone(state.physicalLayout);
    const target = nextPhysical.placements.find((item) => item.id === placementId);
    if (!target) return;
    const label = form.elements.label.value.trim();
    const note = form.elements.note.value.trim();
    if (label) target.label = label;
    else delete target.label;
    if (note) target.note = note;
    else delete target.note;
    const nextLogical = {
      ...structuredClone(logicalLayout),
      positions: { ...state.logicalPositions }
    };
    const saved = await persistConfiguration(setup, nextLogical, nextPhysical, form);
    if (saved) {
      closeModal(true);
      setCanvasSelection([{ type: "placement", id: placementId }]);
      renderApp();
    }
  });
}

async function tidyZoneDevices(zoneId) {
  const nextPhysical = structuredClone(state.physicalLayout);
  const zone = nextPhysical.zones.find((item) => item.id === zoneId);
  if (!zone) return;
  const zonePlacementIds = nextPhysical.placements
    .filter((placement) => placement.parentId === zoneId && isPhysicalFloorPlanDevice(deviceById.get(placement.deviceId)))
    .map((placement) => placement.id);
  if (zonePlacementIds.length < 2) return;
  applyZonePlacementUpdates(nextPhysical, computeTidyZonePlacements(zone, zonePlacementIds));
  const nextLogical = {
    ...structuredClone(logicalLayout),
    positions: { ...state.logicalPositions }
  };
  const saved = await persistConfiguration(setup, nextLogical, nextPhysical);
  if (saved) {
    setCanvasSelection([{ type: "zone", id: zoneId }]);
    renderApp();
  }
}

async function removePlacementById(placementId) {
  const existing = getPlacementById(placementId);
  if (!existing) return;
  const nextPhysical = structuredClone(state.physicalLayout);
  const previousParentId = existing.parentId;
  const parentDeviceId = existing.deviceId;
  nextPhysical.placements = nextPhysical.placements.filter((item) => item.id !== placementId);
  const nextLogical = {
    ...structuredClone(logicalLayout),
    positions: { ...state.logicalPositions }
  };
  const saved = await persistConfiguration(setup, nextLogical, nextPhysical);
  if (saved) {
    const remainingForDevice = getPlacementsForDevice(parentDeviceId);
    if (state.selectedPlacementId === placementId) {
      if (remainingForDevice.length > 0) {
        setCanvasSelection([{ type: "device", id: parentDeviceId }]);
      } else {
        setCanvasSelection(previousParentId ? [{ type: "zone", id: previousParentId }] : []);
      }
    }
    renderApp();
  }
}

async function moveExistingPassiveObject(passiveId, target) {
  const nextPhysical = structuredClone(state.physicalLayout);
  const item = (nextPhysical.passiveObjects ?? []).find((entry) => entry.id === passiveId);
  if (!item) return;
  item.parentId = target.parentId;
  item.x = target.x;
  item.y = target.y;
  try {
    resolvePhysicalLayout(nextPhysical);
  } catch (error) {
    showModal("Could not move passive object", `<p>${escapeHtml(error.message)}</p>`);
    return;
  }
  const nextLogical = {
    ...structuredClone(logicalLayout),
    positions: { ...state.logicalPositions }
  };
  const saved = await persistConfiguration(setup, nextLogical, nextPhysical);
  if (saved) {
    closeModal(true);
    setCanvasSelection([{ type: "passive", id: passiveId }]);
    state.pendingPlacement = null;
    state.placementCandidate = null;
    state.placingTarget = null;
    state.dragTargetZoneId = null;
    state.physicalSidebarTab = "details";
    renderApp();
  }
}

async function moveExistingZone(zoneId, target) {
  const nextPhysical = structuredClone(state.physicalLayout);
  const zone = nextPhysical.zones.find((entry) => entry.id === zoneId);
  if (!zone) return;
  zone.parentId = target.parentId;
  zone.x = target.x;
  zone.y = target.y;
  try {
    resolvePhysicalLayout(nextPhysical);
  } catch (error) {
    showModal("Could not move zone", `<p>${escapeHtml(error.message)}</p>`);
    return;
  }
  const nextLogical = {
    ...structuredClone(logicalLayout),
    positions: { ...state.logicalPositions }
  };
  const saved = await persistConfiguration(setup, nextLogical, nextPhysical);
  if (saved) {
    closeModal(true);
    setCanvasSelection([{ type: "zone", id: zoneId }]);
    state.pendingPlacement = null;
    state.placementCandidate = null;
    state.placingTarget = null;
    state.dragTargetZoneId = null;
    state.physicalSidebarTab = "details";
    renderApp();
  }
}

function renderPhysicalList(workspace, physical) {
  const list = workspace.querySelector("#physical-device-list");
  if (!list) return;
  const physicalDevices = getPhysicalFloorPlanDevices(setup);
  const placedIds = new Set(
    physical.resolvedPlacements
      .filter((placement) => isPhysicalFloorPlanDevice(deviceById.get(placement.deviceId)))
      .map((placement) => placement.deviceId)
  );
  const visibleDevices = getVisibleDevices({ physicalOnly: true });
  const unplaced = visibleDevices.filter((device) => !placedIds.has(device.id));
  const placed = visibleDevices.filter((device) => placedIds.has(device.id));
  const countNode = workspace.querySelector("#physical-device-count");
  if (countNode) countNode.textContent = `${placed.length}/${physicalDevices.length}`;
  list.innerHTML = placed.length ? placed.map((device) => {
    const unitCount = physical.placementsByDeviceId.get(device.id)?.length ?? 0;
    const subtitle = device.quantity > 1
      ? `${unitCount} of ${device.quantity} placed · ${device.zone}`
      : unitCount > 1
        ? `${unitCount} markers · ${device.zone}`
        : device.zone;
    const isActive = state.selectedDeviceId === device.id || isCanvasObjectSelected("device", device.id);
    return `
      <button type="button" class="placed-device ${isActive ? "active" : ""}" data-focus-device="${escapeHtml(device.id)}"${device.notes ? ` title="${escapeHtml(device.notes)}"` : ""}>
        <span class="device-index">${escapeHtml(physicalShortLabel(device))}</span>
        <span class="placed-name">${escapeHtml(device.name)}<small>${escapeHtml(subtitle)}</small></span>
      </button>
    `;
  }).join("") : `<p class="physical-empty-state">No placed physical devices match these filters.</p>`;
  list.querySelectorAll("[data-focus-device]").forEach((button) => {
    button.addEventListener("click", () => {
      const targetId = button.dataset.focusDevice;
      state.showSidePanel = true;
      state.physicalSidebarTab = "details";
      selectDevice(targetId);
      ensureCanvasPointVisible("physical", getCanvasPointForSelection("physical", { deviceId: targetId }));
    });
  });
  const unplacedCard = workspace.querySelector("#unplaced-card");
  unplacedCard.hidden = !unplaced.length;
  unplacedCard.innerHTML = unplaced.length
    ? `<div class="unplaced-header">
        <p class="eyebrow">NOT PLACED ON FLOOR PLAN (${unplaced.length})</p>
        ${editorState.available ? `<button type="button" class="text-button unplaced-place-btn" data-place-unplaced-into-zone>Place in zone…</button>` : ""}
      </div>
      <div class="unplaced-device-list">${unplaced.map((device) => `
        <div class="unplaced-device-row">
          <button type="button" class="unplaced-device-chip" data-unplaced-inspect="${escapeHtml(device.id)}">${escapeHtml(device.name)}</button>
          ${editorState.available ? `<button type="button" class="text-button unplaced-place-btn" data-unplaced-place="${escapeHtml(device.id)}">Place</button>` : ""}
        </div>
      `).join("")}</div>`
    : "";
  unplacedCard.querySelector("[data-place-unplaced-into-zone]")?.addEventListener("click", () => {
    openZoneDevicePicker(state.selectedZoneId);
  });
  unplacedCard.querySelectorAll("[data-unplaced-inspect]").forEach((button) => {
    button.addEventListener("click", () => {
      state.physicalSidebarTab = "details";
      selectDevice(button.dataset.unplacedInspect);
    });
  });
  unplacedCard.querySelectorAll("[data-unplaced-place]").forEach((button) => {
    button.addEventListener("click", () => {
      state.moveNode = false;
      state.placingTarget = { type: "new-placement", deviceId: button.dataset.unplacedPlace };
      renderPhysical(workspace);
    });
  });
}

function refreshPhysicalView(workspace) {
  const physical = resolvePhysicalLayout(state.physicalLayout);
  renderPhysicalList(workspace, physical);
  renderPhysicalScene(workspace);
}

function showZoneForm(zoneId = null, initialParentOrPlacement = null) {
  if (!editorState.available) return;
  const zoneRecord = zoneId ? state.physicalLayout.zones.find((item) => item.id === zoneId) : null;
  if (zoneId && !zoneRecord) return;
  const resolved = resolvePhysicalLayout(state.physicalLayout);
  const descendants = zoneRecord ? getDescendantZoneIds(state.physicalLayout.zones, zoneRecord.id) : new Set();
  const parentOptions = resolved.zones.filter((item) => item.id !== zoneRecord?.id && !descendants.has(item.id));
  const initialPlacement = initialParentOrPlacement && typeof initialParentOrPlacement === "object"
    ? initialParentOrPlacement
    : null;
  const initialParentId = typeof initialParentOrPlacement === "string"
    ? initialParentOrPlacement
    : initialPlacement?.parentId ?? null;
  const parentId = zoneRecord?.parentId ?? initialParentId ?? state.selectedZoneId ?? "auditorium";
  const parent = resolved.zones.find((item) => item.id === parentId);
  const newDefaults = !zoneRecord
    ? initialPlacement
      ? computeNewZoneDefaults(resolved, parentId, initialPlacement.x ?? 0, initialPlacement.y ?? 0)
      : {
          parentId,
          x: 0,
          y: 0,
          width: roundToTenth((parent?.width ?? 10) / 2),
          height: roundToTenth((parent?.height ?? 10) / 2)
        }
    : null;
  const siteZones = setup.site.zones ?? [];
  const rootZone = zoneRecord?.parentId === "canvas";
  const modal = showModal(zoneRecord ? "Edit physical zone" : "Create physical zone", `
    <form class="device-form zone-form" data-zone-form>
    <p class="form-intro">Zones are nested floor-plan rectangles. Their x/y values locate the center relative to the selected parent zone's center; positive x is right and positive y is up.</p>
    <div class="form-grid">
      <label>Zone name<input name="label" required maxlength="100" value="${escapeHtml(zoneRecord?.label ?? "")}" placeholder="e.g. Camera platform"></label>
      ${rootZone
        ? `<label>Parent<input value="Canvas (root / exterior)" disabled><input type="hidden" name="parentId" value="canvas"></label>`
        : `<label>Parent zone<select name="parentId" required>${parentOptions.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === parentId ? "selected" : ""}>${escapeHtml(item.label)}</option>`).join("")}<option value="canvas" ${parentId === "canvas" ? "selected" : ""}>Canvas (outside rooms)</option></select></label>`}
      <label>Center x (${escapeHtml(state.physicalLayout.coordinateSystem.units)})<input name="x" type="number" step="0.1" required value="${zoneRecord?.x ?? newDefaults.x}"></label>
      <label>Center y (${escapeHtml(state.physicalLayout.coordinateSystem.units)})<input name="y" type="number" step="0.1" required value="${zoneRecord?.y ?? newDefaults.y}"></label>
      <label>Width (${escapeHtml(state.physicalLayout.coordinateSystem.units)})<input name="width" type="number" min="0.1" step="0.1" required value="${zoneRecord?.width ?? newDefaults.width}"></label>
      <label>Height (${escapeHtml(state.physicalLayout.coordinateSystem.units)})<input name="height" type="number" min="0.1" step="0.1" required value="${zoneRecord?.height ?? newDefaults.height}"></label>
      <label>Mapped site zone<select name="zone"><option value="">No zone filter mapping</option>${siteZones.map((item) => `<option value="${escapeHtml(item)}" ${item === zoneRecord?.zone ? "selected" : ""}>${escapeHtml(item)}</option>`).join("")}</select></label>
    </div>
    <p class="muted-copy">The full zone must fit inside its parent. Resizing or moving a parent is rejected if its child zones, passive objects, or device placements no longer fit.</p>
    <div class="form-error" id="device-form-errors" role="alert" hidden></div>
    <div class="form-actions"><button type="button" class="secondary-button" data-cancel-form>Cancel</button><button type="submit" class="primary-button">Save to local config</button></div>
    </form>
  `);
  const form = modal.querySelector("[data-zone-form]");
  form.addEventListener("input", () => markDeviceFormDirty(form));
  form.addEventListener("change", () => markDeviceFormDirty(form));
  modal.querySelector("[data-cancel-form]").addEventListener("click", () => closeModal());
  form.elements.label.focus();
  if (zoneRecord) form.elements.label.select();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (editorState.saving) return;
    const updated = {
      ...(zoneRecord ?? {}),
      id: zoneRecord?.id ?? createZoneId(form.elements.label.value),
      label: form.elements.label.value.trim(),
      parentId: form.elements.parentId.value,
      x: Number(form.elements.x.value),
      y: Number(form.elements.y.value),
      width: Number(form.elements.width.value),
      height: Number(form.elements.height.value)
    };
    const mappedZone = form.elements.zone.value;
    if (mappedZone) updated.zone = mappedZone;
    else delete updated.zone;

    const nextPhysical = structuredClone(state.physicalLayout);
    if (zoneRecord) {
      nextPhysical.zones = nextPhysical.zones.map((item) => item.id === zoneRecord.id ? updated : item);
    } else {
      nextPhysical.zones.push(updated);
    }
    try {
      resolvePhysicalLayout(nextPhysical);
    } catch (error) {
      showFormErrors(form, [error.message]);
      return;
    }

    const nextLogical = {
      ...structuredClone(logicalLayout),
      positions: { ...state.logicalPositions }
    };
    const saved = await persistConfiguration(setup, nextLogical, nextPhysical, form);
    if (saved) {
      const afterSave = form._afterSave;
      form._afterSave = null;
      setCanvasSelection([{ type: "zone", id: updated.id }]);
      if (afterSave) afterSave();
      else renderApp();
    }
  });
}

function showPassiveObjectForm(passiveId = null, initialPlacement = null) {
  if (!editorState.available) return;
  const existing = passiveId
    ? (state.physicalLayout.passiveObjects ?? []).find((item) => item.id === passiveId)
    : null;
  if (passiveId && !existing) return;
  const resolved = resolvePhysicalLayout(state.physicalLayout);
  const defaultParentId = existing?.parentId
    ?? initialPlacement?.parentId
    ?? state.selectedZoneId
    ?? (resolved.zones.some((zone) => zone.id === "stage") ? "stage" : resolved.zones[0]?.id);
  const defaultPreset = existing?.preset ?? (existing ? "custom" : PASSIVE_OBJECT_PRESETS[0].id);
  const starter = PASSIVE_OBJECT_PRESETS.find((item) => item.id === defaultPreset) ?? PASSIVE_OBJECT_PRESETS[0];
  const units = state.physicalLayout.coordinateSystem.units;
  const initialLabel = existing?.label ?? starter.label;
  const initialShape = existing?.shape ?? starter.shape;
  const initialWidth = existing?.width ?? starter.width;
  const initialHeight = existing?.height ?? starter.height;
  const initialRotation = existing?.rotation ?? 0;
  const initialParent = resolved.zones.find((zone) => zone.id === defaultParentId);
  const initialBounds = getRotatedBounds(initialWidth, initialHeight, initialRotation);
  const clampCoord = (value, maxHalf) => roundToTenth(clamp(value, -Math.max(0, maxHalf), Math.max(0, maxHalf)));
  const initialX = existing?.x ?? (initialPlacement && initialParent
    ? clampCoord(initialPlacement.x, initialParent.width / 2 - initialBounds.width / 2)
    : 0);
  const initialY = existing?.y ?? (initialPlacement && initialParent
    ? clampCoord(initialPlacement.y, initialParent.height / 2 - initialBounds.height / 2)
    : 0);

  const modal = showModal(existing ? "Edit passive object" : "Add passive physical object", `
    <form class="device-form passive-object-form" data-passive-object-form>
      <p class="form-intro">Passive objects (e.g., Piano, Drum Set, Pulpit) provide stage/room reference for mic placement. They live only on the Physical floor plan and have no signal ports.</p>
      ${!existing ? `
        <div class="preset-picker" role="group" aria-label="Quick object presets">
          <span class="field-label">Quick presets</span>
          <div class="preset-chip-row">
            ${PASSIVE_OBJECT_PRESETS.map((preset) => `
              <button type="button" class="preset-chip ${preset.id === defaultPreset ? "active" : ""}" data-passive-preset="${escapeHtml(preset.id)}">${escapeHtml(preset.label)}</button>
            `).join("")}
          </div>
        </div>
      ` : ""}
      <input type="hidden" name="preset" value="${escapeHtml(defaultPreset)}">
      <div class="form-grid">
        <label>Label<input name="label" required maxlength="80" value="${escapeHtml(initialLabel)}" placeholder="e.g. Grand Piano"></label>
        <label>Shape
          <select name="shape" required>
            <option value="piano" ${initialShape === "piano" ? "selected" : ""}>Grand Piano silhouette</option>
            <option value="drums" ${initialShape === "drums" ? "selected" : ""}>Drum Set silhouette</option>
            <option value="rect" ${initialShape === "rect" ? "selected" : ""}>Rectangle</option>
            <option value="ellipse" ${initialShape === "ellipse" ? "selected" : ""}>Ellipse / Circle</option>
          </select>
        </label>
        <label>Parent zone
          <select name="parentId" required>
            ${resolved.zones.map((zone) => `<option value="${escapeHtml(zone.id)}" ${zone.id === defaultParentId ? "selected" : ""}>${escapeHtml(zone.label)}</option>`).join("")}
          </select>
        </label>
        <label>Rotation (°)
          <div class="rotation-input-row">
            <input name="rotation" type="number" step="15" value="${initialRotation}">
            <button type="button" class="secondary-button" data-rotate-90 title="Rotate 90° clockwise">+90°</button>
          </div>
        </label>
        <label>Center x (${escapeHtml(units)})<input name="x" type="number" step="0.1" required value="${initialX}"></label>
        <label>Center y (${escapeHtml(units)})<input name="y" type="number" step="0.1" required value="${initialY}"></label>
        <label>Width (${escapeHtml(units)})<input name="width" type="number" min="0.5" step="0.1" required value="${initialWidth}"></label>
        <label>Height (${escapeHtml(units)})<input name="height" type="number" min="0.5" step="0.1" required value="${initialHeight}"></label>
      </div>
      <label class="form-wide">Notes<textarea name="notes" rows="2" placeholder="Optional stage/mic context (e.g. lid half-stick, drum shield)">${escapeHtml(existing?.notes ?? "")}</textarea></label>
      <div class="form-error" id="device-form-errors" role="alert" hidden></div>
      <div class="form-actions"><button type="button" class="secondary-button" data-cancel-form>Cancel</button><button type="submit" class="primary-button">${existing ? "Save changes" : "Add to floor plan"}</button></div>
    </form>
  `);
  const form = modal.querySelector("[data-passive-object-form]");
  form.addEventListener("input", () => markDeviceFormDirty(form));
  form.addEventListener("change", () => markDeviceFormDirty(form));
  modal.querySelector("[data-cancel-form]").addEventListener("click", () => closeModal());
  form.querySelector("[data-rotate-90]")?.addEventListener("click", () => {
    const current = Number(form.elements.rotation.value) || 0;
    form.elements.rotation.value = ((current + 90) % 360 + 360) % 360;
    markDeviceFormDirty(form);
  });
  form.querySelectorAll("[data-passive-preset]").forEach((button) => {
    button.addEventListener("click", () => {
      const preset = PASSIVE_OBJECT_PRESETS.find((item) => item.id === button.dataset.passivePreset);
      if (!preset) return;
      form.querySelectorAll("[data-passive-preset]").forEach((chip) => chip.classList.toggle("active", chip === button));
      form.elements.preset.value = preset.id;
      form.elements.label.value = preset.id === "custom" ? "" : preset.label;
      form.elements.shape.value = preset.shape;
      form.elements.width.value = preset.width;
      form.elements.height.value = preset.height;
      const parent = resolved.zones.find((zone) => zone.id === form.elements.parentId.value);
      if (parent) {
        const bounds = getRotatedBounds(preset.width, preset.height, Number(form.elements.rotation.value) || 0);
        form.elements.x.value = clampCoord(Number(form.elements.x.value) || 0, parent.width / 2 - bounds.width / 2);
        form.elements.y.value = clampCoord(Number(form.elements.y.value) || 0, parent.height / 2 - bounds.height / 2);
      }
      if (preset.id === "custom") form.elements.label.focus();
      markDeviceFormDirty(form);
    });
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (editorState.saving) return;
    const label = form.elements.label.value.trim();
    const notes = form.elements.notes.value.trim();
    const rotation = Number(form.elements.rotation.value) || 0;
    const updated = {
      id: existing?.id ?? createPassiveObjectId(label),
      label,
      parentId: form.elements.parentId.value,
      x: Number(form.elements.x.value),
      y: Number(form.elements.y.value),
      width: Number(form.elements.width.value),
      height: Number(form.elements.height.value),
      shape: form.elements.shape.value
    };
    const presetVal = form.elements.preset.value;
    if (presetVal && presetVal !== "custom") updated.preset = presetVal;
    if (rotation !== 0) updated.rotation = rotation;
    if (notes) updated.notes = notes;

    const nextPhysical = structuredClone(state.physicalLayout);
    nextPhysical.passiveObjects = Array.isArray(nextPhysical.passiveObjects) ? nextPhysical.passiveObjects : [];
    if (existing) {
      nextPhysical.passiveObjects = nextPhysical.passiveObjects.map((item) => item.id === existing.id ? updated : item);
    } else {
      nextPhysical.passiveObjects.push(updated);
    }
    try {
      resolvePhysicalLayout(nextPhysical);
    } catch (error) {
      showFormErrors(form, [error.message]);
      return;
    }

    const nextLogical = {
      ...structuredClone(logicalLayout),
      positions: { ...state.logicalPositions }
    };
    const saved = await persistConfiguration(setup, nextLogical, nextPhysical, form);
    if (saved) {
      const afterSave = form._afterSave;
      form._afterSave = null;
      setCanvasSelection([{ type: "passive", id: updated.id }]);
      if (afterSave) afterSave();
      else renderApp();
    }
  });
}

function deletePassiveObject(passiveId) {
  const existing = (state.physicalLayout.passiveObjects ?? []).find((item) => item.id === passiveId);
  if (!existing) return;
  const modal = showModal(`Delete ${existing.label}?`, `
    <p>This removes the passive object <strong>${escapeHtml(existing.label)}</strong> from the Physical floor plan. Active AV equipment and wiring topology are not affected.</p>
    <div class="form-actions"><button type="button" class="secondary-button" data-cancel-delete>Cancel</button><button type="button" class="danger-button" data-confirm-delete>Delete object</button></div>
  `);
  modal.querySelector("[data-cancel-delete]").addEventListener("click", () => closeModal());
  modal.querySelector("[data-confirm-delete]").addEventListener("click", async (event) => {
    event.currentTarget.disabled = true;
    const nextPhysical = structuredClone(state.physicalLayout);
    nextPhysical.passiveObjects = (nextPhysical.passiveObjects ?? []).filter((item) => item.id !== passiveId);
    const nextLogical = {
      ...structuredClone(logicalLayout),
      positions: { ...state.logicalPositions }
    };
    const saved = await persistConfiguration(setup, nextLogical, nextPhysical);
    if (saved) {
      setCanvasSelection([]);
      renderApp();
    }
  });
}

function createZoneId(label) {
  const base = label.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "new_zone";
  let candidate = base;
  let suffix = 2;
  while (candidate === "canvas" || state.physicalLayout.zones.some((zone) => zone.id === candidate)) {
    candidate = `${base}_${suffix++}`;
  }
  return candidate;
}

function createPassiveObjectId(label) {
  const base = label.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "passive_object";
  let candidate = base;
  let suffix = 2;
  while ((state.physicalLayout.passiveObjects ?? []).some((item) => item.id === candidate)) {
    candidate = `${base}_${suffix++}`;
  }
  return candidate;
}

function renderInspectorHeader(eyebrow, title, badgeMarkup = "") {
  return `
    <p class="eyebrow inspector-eyebrow">${escapeHtml(eyebrow)}</p>
    <div class="inspector-head">
      <h2>${escapeHtml(title)}</h2>
      ${badgeMarkup}
    </div>
  `;
}

function renderInspector(inspector) {
  if (!inspector) return;
  const selectionKey = state.selectedCanvasObjects.length > 1
    ? `multi:${state.selectedCanvasObjects.map((item) => `${item.type}:${item.id}`).join(",")}`
    : state.selectedZoneId
      ? `zone:${state.selectedZoneId}`
      : state.selectedPassiveObjectId
        ? `passive:${state.selectedPassiveObjectId}`
        : state.selectedConnectionId
          ? `conn:${state.selectedConnectionId}`
          : state.selectedDeviceId
            ? `device:${state.selectedDeviceId}:${state.selectedPlacementId ?? ""}`
            : "empty";
  if (inspector.dataset.inspectedKey !== selectionKey) {
    inspector.dataset.inspectedKey = selectionKey;
    inspector.scrollTop = 0;
  }
  if (state.selectedCanvasObjects.length > 1) {
    inspector.innerHTML = renderMultiObjectInspector(state.selectedCanvasObjects);
    bindInspectorActions(inspector);
    return;
  }
  if (state.selectedZoneId) {
    inspector.innerHTML = renderZoneInspector(state.selectedZoneId);
    bindInspectorActions(inspector);
    return;
  }
  if (state.selectedPassiveObjectId) {
    inspector.innerHTML = renderPassiveObjectInspector(state.selectedPassiveObjectId);
    bindInspectorActions(inspector);
    return;
  }
  const device = state.selectedDeviceId ? entityById.get(state.selectedDeviceId) : null;
  const connection = state.selectedConnectionId
    ? setup.connections.find((item) => item.id === state.selectedConnectionId)
    : null;

  if (connection) {
    inspector.innerHTML = renderConnectionInspector(connection);
    bindInspectorActions(inspector);
    return;
  }
  if (!device) {
    inspector.innerHTML = `
      <div class="inspector-empty"><span class="empty-orbit" aria-hidden="true">＋</span><p class="eyebrow">INSPECT DETAILS</p>
        <h2>Select a node</h2><p>Choose an inventory row or an item on either map to see ports, zones, host relationships, and connected signals.</p>
      </div>
    `;
    return;
  }

  const io = buildEntitySignalIoModel(setup, device.id);
  const directConnections = setup.connections.filter((item) =>
    endpointDeviceId(item.from) === device.id || endpointDeviceId(item.to) === device.id
  );
  const transportedConnections = setup.connections.filter((item) => item.viaDeviceId === device.id);
  const hostDevice = device.hostDeviceId ? deviceById.get(device.hostDeviceId) : null;
  const hostedApps = device.entityType === "device"
    ? (setup.softwareEndpoints ?? []).filter((endpoint) => endpoint.hostDeviceId === device.id)
    : [];
  const hostingLine = hostDevice
    ? `<div class="detail-line compact-detail-line"><span>Runs on</span><strong><button type="button" class="inline-jump-link" data-jump-entity="${escapeHtml(hostDevice.id)}">${escapeHtml(hostDevice.name)} ↗</button></strong></div>`
    : hostedApps.length
      ? `<div class="detail-line compact-detail-line"><span>Hosts</span><strong>${hostedApps.map((app) => `<button type="button" class="inline-jump-link" data-jump-entity="${escapeHtml(app.id)}">${escapeHtml(app.name)} ↗</button>`).join(", ")}</strong></div>`
      : "";
  const devicePlacements = device.entityType === "device" ? getPlacementsForDevice(device.id) : [];
  const units = state.physicalLayout.coordinateSystem.units;
  const singlePlacement = devicePlacements.length === 1 ? devicePlacements[0] : null;
  const placementLine = device.entityType === "device"
    ? devicePlacements.length === 0
      ? `<div class="detail-line compact-detail-line"><span>Floor plan</span><strong data-live-floor-plan="${escapeHtml(device.id)}">${isPhysicalFloorPlanDevice(device) ? "Not placed" : "Logical / inline only"}</strong></div>`
      : singlePlacement
        ? (() => {
            const p = singlePlacement;
            const pZone = state.physicalLayout.zones.find((item) => item.id === p.parentId);
            const qtySuffix = device.quantity > 1 ? ` · 1/${device.quantity}` : "";
            const labelPrefix = p.label ? `${p.label} · ` : "";
            return `<div class="detail-line compact-detail-line floor-plan-inline-row">
              <span>Floor plan</span>
              <span class="floor-plan-inline-value">
                <button type="button" class="inline-jump-link" data-jump-placement="${escapeHtml(p.id)}"${p.note ? ` title="${escapeHtml(p.note)}"` : ""}>
                  <span data-live-floor-plan="${escapeHtml(device.id)}" data-live-placement-coords="${escapeHtml(p.id)}">${escapeHtml(`${labelPrefix}${pZone?.label ?? p.parentId} (${p.x}, ${p.y} ${units})${qtySuffix}`)}</span> ↗
                </button>
                <span class="floor-plan-inline-btns">
                  ${editorState.available ? `<button type="button" class="zone-device-edit" data-edit-placement-label="${escapeHtml(p.id)}" title="Label this floor-plan marker">${p.label ? "Edit" : "Label"}</button>` : ""}
                  ${editorState.available ? `<button type="button" class="zone-device-remove" data-unplace-placement="${escapeHtml(p.id)}" title="Remove this marker from floor plan" aria-label="Remove marker from floor plan">×</button>` : ""}
                </span>
              </span>
            </div>`;
          })()
        : `<div class="detail-line compact-detail-line"><span>Floor plan</span><strong data-live-floor-plan="${escapeHtml(device.id)}">${device.quantity > 1 ? `${devicePlacements.length} of ${device.quantity} units placed` : `${devicePlacements.length} markers placed`}</strong></div>`
    : "";
  // Only show the multi-row Floor-plan markers list when a device has 2+ placements (single placement is inline above)
  const markerSectionMarkup = device.entityType === "device" && isPhysicalFloorPlanDevice(device) && devicePlacements.length > 1
    ? `<div class="inspector-section"><div class="section-title"><h3>Floor-plan markers</h3><span>${device.quantity > 1 ? `${devicePlacements.length} of ${device.quantity}` : devicePlacements.length}</span></div>
        <ul class="zone-device-list">${devicePlacements.map((p, index) => {
          const pZone = state.physicalLayout.zones.find((item) => item.id === p.parentId);
          const badge = getPlacementBadgeLabel(device, p, devicePlacements);
          const title = p.label || `Unit ${index + 1}`;
          const isFocused = state.selectedPlacementId === p.id;
          return `
            <li class="zone-device-row ${isFocused ? "active-marker-row" : ""}">
              <button type="button" class="zone-device-jump" data-jump-placement="${escapeHtml(p.id)}"${p.note ? ` title="${escapeHtml(p.note)}"` : ""}>
                <span class="device-index">${escapeHtml(badge)}</span>
                <span class="zone-device-jump-text">
                  <strong>${escapeHtml(title)}</strong>
                  <small data-live-placement-coords="${escapeHtml(p.id)}">${escapeHtml(pZone?.label ?? p.parentId)} (${p.x}, ${p.y} ${escapeHtml(units)})</small>
                </span>
              </button>
              ${editorState.available ? `<button type="button" class="zone-device-edit" data-edit-placement-label="${escapeHtml(p.id)}" title="Label this floor-plan marker">${p.label ? "Edit" : "Label"}</button>` : ""}
              ${editorState.available ? `<button type="button" class="zone-device-remove" data-unplace-placement="${escapeHtml(p.id)}" title="Remove this marker from floor plan" aria-label="Remove marker ${escapeHtml(title)} from floor plan">×</button>` : ""}
            </li>
          `;
        }).join("")}</ul>
      </div>`
    : "";
  const entityTitle = device.entityType === "device" ? "DEVICE GROUP" : `${titleCase(device.entityType)} ENDPOINT`;
  const distinctModel = device.model &&
    !String(device.name ?? "").toLowerCase().includes(String(device.model).trim().toLowerCase())
    ? String(device.model).trim()
    : "";
  const amplificationLabel = getAmplificationLabel(device.amplification);
  const metaChips = [
    `<span class="meta-chip meta-chip-zone">${escapeHtml(device.zone)}</span>`,
    distinctModel ? `<span class="meta-chip">${escapeHtml(distinctModel)}</span>` : "",
    amplificationLabel ? `<span class="meta-chip meta-chip-${safeClass(device.amplification)}" title="${device.amplification === "active" ? "Self-powered (built-in amplifier; takes line-level signal + AC power)" : "Passive (requires external amplifier; speaker-level input)"}">${escapeHtml(amplificationLabel)}</span>` : "",
    device.quantity > 1 ? `<span class="meta-chip meta-chip-qty">×${device.quantity} units</span>` : "",
    device.entityType === "service" ? `<span class="meta-chip">External service</span>` : ""
  ].filter(Boolean).join("");

  const hasManyPorts = io.totalPorts > 8;
  const effectivePortFilter = !hasManyPorts
    ? "all"
    : state.inspectorPortFilter === "connected" && io.connectedPortCount === 0
      ? "all"
      : state.inspectorPortFilter;
  const portQuery = state.inspectorPortSearch.trim().toLowerCase();
  const matchesIoSearch = (row) => {
    if (!portQuery) return true;
    const fields = [
      row.portId,
      row.label,
      row.displayLabel,
      row.channel,
      row.displayChannel,
      row.protocol,
      row.shortProtocol,
      row.notes,
      row.hostPortLabel,
      row.sharedViaApp?.name,
      row.sharedViaCompact?.shortLabel,
      row.sharedViaCompact?.fullName,
      ...row.links.flatMap((link) => [
        link.peerEntityName,
        link.peerPortLabel,
        link.peerPortSummary,
        link.peerPortChannel,
        link.protocol,
        link.shortProtocol,
        link.viaDevice?.name,
        link.viaCompact?.shortLabel,
        link.viaApp?.name,
        link.returnFrom?.entityName,
        link.returnFrom?.portLabel,
        link.notes
      ])
    ];
    return fields.some((value) => String(value ?? "").toLowerCase().includes(portQuery));
  };

  const filteredInputs = (effectivePortFilter === "all" || effectivePortFilter === "connected" || effectivePortFilter === "input")
    ? io.inputRows.filter(matchesIoSearch)
    : [];
  const filteredOutputs = (effectivePortFilter === "all" || effectivePortFilter === "connected" || effectivePortFilter === "output")
    ? io.outputRows.filter(matchesIoSearch)
    : [];
  const filteredUnused = (effectivePortFilter === "all" || effectivePortFilter === "unused")
    ? io.unusedRows.filter(matchesIoSearch)
    : [];

  let noteRowCounter = 0;
  const renderPortCell = (row, { showUnusedDir = false } = {}) => {
    const hasExpandableNote = Boolean(row.notes && !row.noteRedundant);
    const noteRowId = hasExpandableNote ? `io-note-${safeClass(device.id)}-${noteRowCounter += 1}` : null;
    const tags = [
      row.displayChannel ? `<span class="io-tag io-tag-ch">${escapeHtml(row.displayChannel)}</span>` : "",
      row.hostPortLabel ? `<span class="io-tag io-tag-host" title="${escapeHtml(`Bound to host port ${row.hostPortLabel}`)}">on ${escapeHtml(row.hostPortLabel)}</span>` : "",
      (row.sharedViaApp && !io.allViaApp)
        ? `<button type="button" class="io-tag io-tag-app" data-jump-entity="${escapeHtml(row.sharedViaApp.id)}" title="${escapeHtml(`Routed via ${row.sharedViaApp.name}`)}">${escapeHtml(row.sharedViaApp.name)}</button>`
        : "",
      row.sharedViaCompact
        ? `<button type="button" class="io-tag io-tag-via" data-jump-entity="${escapeHtml(row.sharedViaCompact.id)}" title="${escapeHtml(`Via ${row.sharedViaCompact.fullName}`)}">${escapeHtml(row.sharedViaCompact.shortLabel)}</button>`
        : "",
      (showUnusedDir && row.links.length === 0 && !row.displayLabel.toLowerCase().includes(row.direction.slice(0, 2)))
        ? `<span class="io-tag io-tag-ch">${escapeHtml(titleCase(row.direction))}</span>`
        : ""
    ].filter(Boolean).join("");
    const cellHtml = `
      <td class="io-port-cell"${row.notes ? ` title="${escapeHtml(row.notes)}"` : ""}>
        <div class="io-port-main">
          <strong>${escapeHtml(row.displayLabel)}</strong>
          ${hasExpandableNote ? `<button type="button" class="io-note-toggle" data-toggle-io-note="${escapeHtml(noteRowId)}" aria-expanded="false" aria-label="Show port note" title="${escapeHtml(row.notes)}">ⓘ</button>` : ""}
        </div>
        ${tags ? `<div class="io-tag-row">${tags}</div>` : ""}
      </td>
    `;
    return { cellHtml, noteRowId, noteText: hasExpandableNote ? row.notes : "" };
  };

  const renderPeerCell = (row) => {
    if (row.links.length === 0) {
      return `<td class="io-peer-cell is-unused-cell"><span class="io-unused-meta">Unused · ${escapeHtml(row.shortProtocol || row.protocol)}</span></td>`;
    }
    const groupsHtml = row.linkGroups.map((group) => {
      const isMulti = group.links.length > 1;
      const singleLink = group.links[0];
      const protoBadge = isMulti
        ? `<span class="io-proto-pill is-static" title="${escapeHtml(`${group.protocol} (${group.links.length} links)`)}"><span class="protocol-dot ${protocolClass(group.protocol)}"></span><span>${escapeHtml(group.shortProtocol || group.protocol)}</span></span>`
        : `<button type="button" class="io-proto-pill" data-connection-select="${escapeHtml(singleLink.connectionId)}" title="${escapeHtml(`Inspect ${singleLink.connectionId} · ${singleLink.protocol}${singleLink.notes ? ` · ${singleLink.notes}` : ""}`)}"><span class="protocol-dot ${protocolClass(singleLink.protocol)}"></span><span>${escapeHtml(singleLink.shortProtocol || singleLink.protocol)}</span></button>`;
      const subParts = [];
      if (isMulti) {
        subParts.push(`<span class="io-subwire-list">${group.links.map((link) => `<button type="button" class="io-subwire-btn" data-connection-select="${escapeHtml(link.connectionId)}" title="${escapeHtml(`Inspect ${link.connectionId} · ${link.protocol}${link.notes ? ` · ${link.notes}` : ""}`)}">${escapeHtml(link.peerPortSummary || link.peerPortLabel)}</button>`).join("")}</span>`);
      } else if (singleLink.showPeerPort && singleLink.peerPortSummary) {
        subParts.push(`<span class="io-peer-port">${escapeHtml(singleLink.peerPortSummary)}</span>`);
      }
      if (group.returnFrom) {
        subParts.push(`<button type="button" class="io-tag io-tag-return" data-jump-entity="${escapeHtml(group.returnFrom.entityId)}" title="${escapeHtml(`Return from ${group.returnFrom.entityName} · ${group.returnFrom.portLabel}`)}">↺ ${escapeHtml(group.returnFrom.shortEntityName)} · ${escapeHtml(group.returnFrom.portLabel)}</button>`);
      }
      if (group.viaApp && !row.sharedViaApp && !io.allViaApp) {
        subParts.push(`<button type="button" class="io-tag io-tag-app" data-jump-entity="${escapeHtml(group.viaApp.id)}" title="${escapeHtml(`Routed via ${group.viaApp.name}`)}">${escapeHtml(group.viaApp.name)}</button>`);
      }
      if (group.viaCompact && !row.sharedViaCompact) {
        subParts.push(`<button type="button" class="io-tag io-tag-via" data-jump-entity="${escapeHtml(group.viaCompact.id)}" title="${escapeHtml(`Via ${group.viaCompact.fullName}`)}">${escapeHtml(group.viaCompact.shortLabel)}</button>`);
      }
      return `
        <div class="io-peer-group">
          <div class="io-peer-head">
            <button type="button" class="io-peer-jump" data-jump-entity="${escapeHtml(group.peerEntityId)}" title="Jump to ${escapeHtml(group.peerEntityName)}">${escapeHtml(group.peerEntityName)}</button>
            ${protoBadge}
          </div>
          ${subParts.length ? `<div class="io-peer-sub">${subParts.join("")}</div>` : ""}
        </div>
      `;
    }).join("");
    return `<td class="io-peer-cell">${groupsHtml}</td>`;
  };

  const renderIoTableRow = (row, { flipColumns = false, showUnusedDir = false } = {}) => {
    const isUnused = row.links.length === 0;
    const { cellHtml: portCellHtml, noteRowId, noteText } = renderPortCell(row, { showUnusedDir });
    const peerCellHtml = renderPeerCell(row);
    const noteRow = noteRowId
      ? `<tr class="io-note-row" id="${escapeHtml(noteRowId)}" hidden><td colspan="2">${escapeHtml(noteText)}</td></tr>`
      : "";
    return `
      <tr class="io-tr ${isUnused ? "is-unused" : "is-wired"}">
        ${flipColumns ? `${peerCellHtml}${portCellHtml}` : `${portCellHtml}${peerCellHtml}`}
      </tr>
      ${noteRow}
    `;
  };

  const renderCarriedTable = (groups) => `
    <table class="io-table io-table-carried">
      <colgroup><col class="io-col-from"><col class="io-col-to"></colgroup>
      <thead><tr><th scope="col">From</th><th scope="col">To</th></tr></thead>
      <tbody>${groups.map((group) => {
        const isMulti = group.items.length > 1;
        const firstItem = group.items[0];
        const fromPorts = isMulti
          ? `<span class="io-subwire-list">${group.items.map((item) => `<button type="button" class="io-subwire-btn" data-connection-select="${escapeHtml(item.connectionId)}" title="${escapeHtml(`Inspect ${item.connectionId} · ${item.protocol}${item.notes ? ` · ${item.notes}` : ""}`)}">${escapeHtml(item.fromPortLabel || item.connectionId)}</button>`).join("")}</span>`
          : (firstItem.fromPortLabel ? `<span class="io-peer-port">${escapeHtml(firstItem.fromPortLabel)}</span>` : "");
        const uniqueToPorts = [...new Set(group.items.map((item) => item.toPortLabel).filter(Boolean))];
        const toPortHtml = uniqueToPorts.length
          ? `<span class="io-peer-port">${escapeHtml(uniqueToPorts.join(", "))}</span>`
          : "";
        const protoBadge = isMulti
          ? `<span class="io-proto-pill is-static" title="${escapeHtml(`${group.protocol} (${group.items.length} links)`)}"><span class="protocol-dot ${protocolClass(group.protocol)}"></span><span>${escapeHtml(group.shortProtocol || group.protocol)}</span></span>`
          : `<button type="button" class="io-proto-pill" data-connection-select="${escapeHtml(firstItem.connectionId)}" title="${escapeHtml(`Inspect ${firstItem.connectionId} · ${firstItem.protocol}${firstItem.notes ? ` · ${firstItem.notes}` : ""}`)}"><span class="protocol-dot ${protocolClass(firstItem.protocol)}"></span><span>${escapeHtml(firstItem.shortProtocol || firstItem.protocol)}</span></button>`;
        return `
          <tr class="io-tr is-wired">
            <td class="io-carried-cell">
              <button type="button" class="io-peer-jump" data-jump-entity="${escapeHtml(group.fromEntityId)}" title="Jump to ${escapeHtml(group.fromEntityName)}">${escapeHtml(group.fromEntityName)}</button>
              ${fromPorts ? `<div class="io-peer-sub">${fromPorts}</div>` : ""}
            </td>
            <td class="io-carried-cell">
              <div class="io-peer-head">
                <button type="button" class="io-peer-jump" data-jump-entity="${escapeHtml(group.toEntityId)}" title="Jump to ${escapeHtml(group.toEntityName)}">${escapeHtml(group.toEntityName)}</button>
                ${protoBadge}
              </div>
              ${toPortHtml ? `<div class="io-peer-sub">${toPortHtml}</div>` : ""}
            </td>
          </tr>
        `;
      }).join("")}</tbody>
    </table>
  `;

  let ioSectionMarkup = "";
  if (io.role === "converter" || io.role === "transport") {
    const carriedHeading = io.role === "converter" ? "Converted signals" : "Transported signals";
    const danteMatrixBtn = device.id === "sanctuary_lan"
      ? `<button type="button" class="io-patch-launch-btn" data-open-tf1-patch="dante" title="Open Dante Network Routing Matrix (StageBox ↔ Yamaha TF1 ↔ OBS Studio)">Dante matrix ↗</button>`
      : "";
    const portChips = io.unusedRows.map((row) => {
      const labelLower = row.displayLabel.toLowerCase();
      const showProto = row.shortProtocol && !labelLower.includes(row.shortProtocol.toLowerCase());
      return `<span class="io-spec-chip" title="${escapeHtml(`${row.label} (${titleCase(row.direction)}, ${row.protocol})${row.notes ? ` · ${row.notes}` : ""}`)}">${escapeHtml(row.displayLabel)}${showProto ? ` <small>${escapeHtml(row.shortProtocol)}</small>` : ""}</span>`;
    }).join("");
    ioSectionMarkup = `
      <div class="inspector-section">
        <div class="section-title"><h3>${escapeHtml(carriedHeading)}</h3><div class="section-title-right">${danteMatrixBtn}<span>${io.carriedConnections.length}</span></div></div>
        ${renderCarriedTable(io.carriedGroups)}
      </div>
      ${portChips ? `
        <div class="inspector-section io-compact-ports">
          <div class="section-title"><h3>Ports</h3><span>${io.totalPorts}</span></div>
          <div class="io-spec-chip-row">${portChips}</div>
        </div>
      ` : ""}
    `;
  } else {
    const isPureSource = io.role === "source" && io.unusedPortCount === 0 && io.carriedConnections.length === 0;
    const isPureDestination = io.role === "destination" && io.unusedPortCount === 0 && io.carriedConnections.length === 0;
    const sectionHeading = isPureSource
      ? "Outputs"
      : isPureDestination
        ? "Inputs"
        : io.role === "unconnected"
          ? "Ports"
          : "Signal I/O";
    const countsDifferFromRows = io.inputLinkCount !== io.inputRows.length || io.outputLinkCount !== io.outputRows.length;
    const baseMeta = isPureSource
      ? `${io.outputLinkCount}`
      : isPureDestination
        ? `${io.inputLinkCount}`
        : io.unusedPortCount > 0
          ? `${io.connectedPortCount} of ${io.totalPorts} wired`
          : countsDifferFromRows
            ? `${io.inputLinkCount} links in · ${io.outputLinkCount} out`
            : `${io.inputLinkCount} in · ${io.outputLinkCount} out`;
    const sectionMeta = io.allViaApp
      ? `${baseMeta} · via ${io.allViaApp.name}`
      : baseMeta;

    const visibleGroupsCount = [filteredInputs.length, filteredOutputs.length, filteredUnused.length].filter((n) => n > 0).length;
    const showGroupHeaders = visibleGroupsCount > 1 || (!isPureSource && !isPureDestination && (filteredInputs.length > 0 || filteredOutputs.length > 0));
    const tableBodyParts = [];
    if (filteredInputs.length) {
      if (showGroupHeaders) {
        tableBodyParts.push(`<tr class="io-table-group"><th colspan="2" scope="colgroup">Inputs <span>${filteredInputs.length}</span></th></tr>`);
      }
      tableBodyParts.push(...filteredInputs.map((row) => renderIoTableRow(row, { flipColumns: isPureDestination })));
    }
    if (filteredOutputs.length) {
      if (showGroupHeaders) {
        tableBodyParts.push(`<tr class="io-table-group"><th colspan="2" scope="colgroup">Outputs <span>${filteredOutputs.length}</span></th></tr>`);
      }
      tableBodyParts.push(...filteredOutputs.map((row) => renderIoTableRow(row)));
    }
    if (filteredUnused.length) {
      if (showGroupHeaders || io.connectedPortCount > 0) {
        tableBodyParts.push(`<tr class="io-table-group is-muted"><th colspan="2" scope="colgroup">Unused ports <span>${filteredUnused.length}</span></th></tr>`);
      }
      tableBodyParts.push(...filteredUnused.map((row) => renderIoTableRow(row, { showUnusedDir: io.role === "unconnected" })));
    }

    const colHeaderMarkup = isPureSource
      ? `<colgroup><col class="io-col-port"><col class="io-col-peer"></colgroup><thead><tr><th scope="col">Port</th><th scope="col">Downstream</th></tr></thead>`
      : isPureDestination
        ? `<colgroup><col class="io-col-peer"><col class="io-col-port"></colgroup><thead><tr><th scope="col">Upstream</th><th scope="col">Port</th></tr></thead>`
        : `<colgroup><col class="io-col-port"><col class="io-col-peer"></colgroup><thead><tr><th scope="col">Port</th><th scope="col">Connected</th></tr></thead>`;

    const filterControls = hasManyPorts ? `
      <div class="inspector-port-controls">
        <input type="search" id="inspector-port-search" name="inspectorPortSearch" class="inspector-port-search" data-inspector-port-search value="${escapeHtml(state.inspectorPortSearch)}" placeholder="Filter ${io.totalPorts} ports or peers…" aria-label="Filter device ports and signals">
        <div class="port-filter-pills" role="group" aria-label="Signal I/O filter">
          ${io.connectedPortCount ? `<button type="button" class="filter-pill ${effectivePortFilter === "connected" ? "active" : ""}" data-inspector-port-filter="connected">Wired (${io.connectedPortCount})</button>` : ""}
          ${io.inputRows.length ? `<button type="button" class="filter-pill ${effectivePortFilter === "input" ? "active" : ""}" data-inspector-port-filter="input">In (${io.inputRows.length})</button>` : ""}
          ${io.outputRows.length ? `<button type="button" class="filter-pill ${effectivePortFilter === "output" ? "active" : ""}" data-inspector-port-filter="output">Out (${io.outputRows.length})</button>` : ""}
          ${io.unusedPortCount ? `<button type="button" class="filter-pill ${effectivePortFilter === "unused" ? "active" : ""}" data-inspector-port-filter="unused">Unused (${io.unusedPortCount})</button>` : ""}
          <button type="button" class="filter-pill ${effectivePortFilter === "all" ? "active" : ""}" data-inspector-port-filter="all">All (${io.totalPorts})</button>
        </div>
      </div>
    ` : "";

    const tf1Patch = getTf1PatchData();
    const patchLaunchButton = device.id === tf1Patch.deviceId
      ? `<button type="button" class="io-patch-launch-btn" data-open-tf1-patch="yamaha_tf1" title="Open full Yamaha TF1 channel-by-channel Input & Output patch sheet with Dante StageBox/OBS routing">Patch sheet (${tf1Patch.inputs.length + tf1Patch.outputs.length}) ↗</button>`
      : device.id === tf1Patch.stageBox.deviceId
        ? `<button type="button" class="io-patch-launch-btn" data-open-tf1-patch="yamaha_tio" title="Open Yamaha TF1 & Dante StageBox channel patch sheet filtered to StageBox IN 01–08 & OUT 01–08">Dante patch ↗</button>`
        : device.id === tf1Patch.danteObs?.deviceId
          ? `<button type="button" class="io-patch-launch-btn" data-open-tf1-patch="dante" title="Open Dante Network Routing Matrix (StageBox ↔ Yamaha TF1 ↔ OBS Studio)">Dante matrix ↗</button>`
          : "";

    ioSectionMarkup = `
      <div class="inspector-section">
        <div class="section-title"><h3>${escapeHtml(sectionHeading)}</h3><div class="section-title-right">${patchLaunchButton}<span>${escapeHtml(sectionMeta)}</span></div></div>
        ${filterControls}
        ${tableBodyParts.length ? `<table class="io-table">${colHeaderMarkup}<tbody>${tableBodyParts.join("")}</tbody></table>` : `<p class="muted-copy">${io.totalPorts ? "No ports or signals match this filter." : "No ports configured."}</p>`}
      </div>
      ${io.carriedGroups.length ? `
        <div class="inspector-section">
          <div class="section-title"><h3>Return / pass-through</h3><span>${io.carriedConnections.length}</span></div>
          ${renderCarriedTable(io.carriedGroups)}
        </div>
      ` : ""}
    `;
  }

  const hasTransportOnlyTrace = transportedConnections.length > 0 && !directConnections.length && !hostedApps.length;
  const upstreamTraceCount = hasTransportOnlyTrace
    ? 0
    : computeSignalTrace(setup, { deviceId: device.id, direction: "upstream" }).size;
  const downstreamTraceCount = hasTransportOnlyTrace
    ? 0
    : computeSignalTrace(setup, { deviceId: device.id, direction: "downstream" }).size;
  const isTraceActiveFor = (dir) =>
    state.traceConnectionIds.size > 0 && state.traceDirection === dir && state.traceRootId === device.id;

  const traceBarMarkup = hasTransportOnlyTrace
    ? `<button type="button" class="secondary-button compact-action-btn ${isTraceActiveFor("transport") ? "active-toggle" : ""}" data-trace="transport" aria-pressed="${isTraceActiveFor("transport")}">${device.category === "converter" ? "Trace converted" : "Trace transported"}</button>`
    : `<div class="inspector-trace-group" role="group" aria-label="Trace signal direction">
        <button type="button" class="trace-seg-btn ${isTraceActiveFor("upstream") ? "active-toggle" : ""}" data-trace="upstream" aria-pressed="${isTraceActiveFor("upstream")}" ${upstreamTraceCount === 0 ? `disabled title="No upstream connections"` : ""}>← Upstream</button>
        <button type="button" class="trace-seg-btn ${isTraceActiveFor("downstream") ? "active-toggle" : ""}" data-trace="downstream" aria-pressed="${isTraceActiveFor("downstream")}" ${downstreamTraceCount === 0 ? `disabled title="No downstream connections"` : ""}>Downstream →</button>
      </div>`;

  const categoryBadgeMarkup = `<span class="category-pill category-${safeClass(device.category)}">${escapeHtml(device.entityType === "device" ? getDeviceCategoryLabel(device.category) : titleCase(device.entityType))}</span>`;
  const hasDevicePhoto = device.entityType === "device" && Boolean(resolveDeviceImageUrl(device.image));
  const headerAndMetaMarkup = hasDevicePhoto
    ? `
      <div class="inspector-hero">
        <div class="inspector-hero-main">
          <p class="eyebrow inspector-eyebrow">${escapeHtml(`${entityTitle} · ${device.id}`)}</p>
          <h2 class="inspector-hero-title">${escapeHtml(device.name)}</h2>
          <div class="inspector-meta-strip">
            ${categoryBadgeMarkup}
            ${metaChips}
          </div>
        </div>
        <div class="inspector-photo-slot" data-device-photo-slot></div>
      </div>
    `
    : `
      ${renderInspectorHeader(`${entityTitle} · ${device.id}`, device.name, categoryBadgeMarkup)}
      <div class="inspector-meta-strip">${metaChips}</div>
    `;

  const manualUrl = isValidExternalHttpsUrl(device.manualUrl) ? device.manualUrl.trim() : "";
  const manualLine = manualUrl
    ? `<div class="detail-line compact-detail-line"><span>Manual</span><strong><a class="inline-jump-link" href="${escapeHtml(manualUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(getManualLinkLabel(manualUrl))} ↗</a></strong></div>`
    : "";

  inspector.innerHTML = `
    ${headerAndMetaMarkup}
    ${(hostingLine || placementLine || manualLine) ? `<div class="detail-lines compact-detail-lines">${hostingLine}${placementLine}${manualLine}</div>` : ""}
    ${device.notes ? `<p class="notes-block compact-notes-block">${escapeHtml(device.notes)}</p>` : ""}
    <div class="inspector-actions compact-inspector-actions">
      <div class="inspector-action-row">
        ${traceBarMarkup}
        ${state.page === "logical" && !(device.category === "converter" && transportedConnections.length && !directConnections.length) ? `<button type="button" class="secondary-button compact-action-btn ${state.moveNode ? "active-toggle" : ""}" data-action="move-node" aria-pressed="${state.moveNode}">${state.moveNode ? "Finish move" : "Move"}</button>` : ""}
        ${state.traceConnectionIds.size ? `<button type="button" class="text-button" data-action="clear-trace">Clear</button>` : ""}
      </div>
      ${editorState.available && device.entityType === "device" ? `
        <div class="inspector-action-row">
          <button type="button" class="primary-button compact-action-btn" data-action="edit-device">Edit</button>
          <button type="button" class="secondary-button compact-action-btn" data-action="duplicate-device">Duplicate</button>
          ${isPhysicalFloorPlanDevice(device) && state.page === "physical" ? `<button type="button" class="secondary-button compact-action-btn" data-action="start-place-device">${devicePlacements.length ? "＋ Unit" : "Place"}</button>` : ""}
          <button type="button" class="danger-button compact-action-btn" data-action="delete-device">Delete</button>
        </div>
      ` : ""}
    </div>
    ${markerSectionMarkup}
    ${ioSectionMarkup}
  `;
  if (hasDevicePhoto) {
    mountDevicePhotoThumbnail(inspector.querySelector("[data-device-photo-slot]"), device);
  }
  bindInspectorActions(inspector);
}

function renderZoneInspector(zoneId) {
  const zoneRecord = state.physicalLayout.zones.find((item) => item.id === zoneId);
  if (!zoneRecord) return `<div class="inspector-empty"><h2>Zone not found</h2></div>`;
  const resolved = resolvePhysicalLayout(state.physicalLayout);
  const parent = zoneRecord.parentId === "canvas" ? null : resolved.zones.find((item) => item.id === zoneRecord.parentId);
  const childCount = state.physicalLayout.zones.filter((item) => item.parentId === zoneRecord.id).length;
  const zonePlacements = resolved.resolvedPlacements
    .filter((placement) => placement.parentId === zoneRecord.id && isPhysicalFloorPlanDevice(deviceById.get(placement.deviceId)))
    .map((placement) => {
      const device = deviceById.get(placement.deviceId);
      const siblings = resolved.placementsByDeviceId.get(placement.deviceId) ?? [placement];
      return {
        placement,
        device,
        badge: getPlacementBadgeLabel(device, placement, siblings),
        title: getPlacementDisplayTitle(device, placement, siblings)
      };
    })
    .sort((a, b) => a.title.localeCompare(b.title));
  const passiveCount = (state.physicalLayout.passiveObjects ?? []).filter((item) => item.parentId === zoneRecord.id).length;
  const units = state.physicalLayout.coordinateSystem.units;
  return `
    ${renderInspectorHeader(`PHYSICAL ZONE · ${zoneRecord.id}`, zoneRecord.label, `<span class="category-pill">Zone</span>`)}
    <div class="detail-lines">
      <div class="detail-line"><span>Parent zone</span><strong data-live-parent="zone:${escapeHtml(zoneRecord.id)}">${escapeHtml(parent?.label ?? "Canvas (root)")}</strong></div>
      <div class="detail-line"><span>Center relative to parent</span><strong data-live-coords="zone:${escapeHtml(zoneRecord.id)}">x ${zoneRecord.x}, y ${zoneRecord.y} ${escapeHtml(units)}</strong></div>
      <div class="detail-line"><span>Dimensions</span><strong>${zoneRecord.width} × ${zoneRecord.height} ${escapeHtml(units)}</strong></div>
      ${zoneRecord.zone ? `<div class="detail-line"><span>Mapped site zone</span><strong>${escapeHtml(zoneRecord.zone)}</strong></div>` : ""}
      <div class="detail-line"><span>Nested contents</span><strong>${childCount} child zones · ${zonePlacements.length} marker${zonePlacements.length === 1 ? "" : "s"}${passiveCount ? ` · ${passiveCount} passive` : ""}</strong></div>
    </div>
    <div class="inspector-actions">
      ${editorState.available ? `<button type="button" class="primary-button" data-action="place-devices-in-zone">＋ Place devices</button>` : ""}
      ${editorState.available && zonePlacements.length >= 2 ? `<button type="button" class="secondary-button" data-action="tidy-zone-devices">Tidy layout</button>` : ""}
      ${editorState.available ? `<button type="button" class="secondary-button" data-action="edit-zone">Edit zone</button>` : ""}
      ${editorState.available ? `<button type="button" class="secondary-button" data-action="add-child-zone">Add child zone</button><button type="button" class="secondary-button" data-action="add-passive-in-zone">＋ Add passive object</button>` : ""}
      <button type="button" class="text-button" data-action="clear-selection">Clear selection</button>
    </div>
    <div class="inspector-section">
      <div class="section-title"><h3>Devices in this zone</h3><span>${zonePlacements.length}</span></div>
      ${zonePlacements.length ? `<ul class="zone-device-list">${zonePlacements.map(({ placement, badge, title }) => `
        <li class="zone-device-row">
          <button type="button" class="zone-device-jump" data-jump-placement="${escapeHtml(placement.id)}">
            <span class="device-index">${escapeHtml(badge)}</span>
            <span class="zone-device-jump-text"><strong>${escapeHtml(title)}</strong><small>(${placement.x}, ${placement.y} ${escapeHtml(units)})</small></span>
          </button>
          ${editorState.available ? `<button type="button" class="zone-device-remove" data-unplace-placement="${escapeHtml(placement.id)}" title="Remove ${escapeHtml(title)} from floor plan" aria-label="Remove ${escapeHtml(title)} from floor plan">×</button>` : ""}
        </li>
      `).join("")}</ul>` : `<p class="muted-copy">No physical devices placed directly in this zone yet.</p>`}
    </div>
  `;
}

function renderPassiveObjectInspector(passiveId) {
  const item = (state.physicalLayout.passiveObjects ?? []).find((candidate) => candidate.id === passiveId);
  if (!item) return `<div class="inspector-empty"><h2>Object not found</h2></div>`;
  const parent = state.physicalLayout.zones.find((zone) => zone.id === item.parentId);
  const units = state.physicalLayout.coordinateSystem.units;
  const shapeLabel = {
    piano: "Grand Piano silhouette",
    drums: "Drum Set silhouette",
    rect: "Rectangle",
    ellipse: "Ellipse / Circle"
  }[item.shape ?? "rect"] ?? titleCase(item.shape ?? "rect");
  return `
    ${renderInspectorHeader(`PASSIVE OBJECT · ${item.id}`, item.label, `<span class="category-pill category-passive">Passive</span>`)}
    <div class="detail-lines">
      <div class="detail-line"><span>Parent zone</span><strong data-live-parent="passive:${escapeHtml(item.id)}">${escapeHtml(parent?.label ?? item.parentId)}</strong></div>
      <div class="detail-line"><span>Center relative to parent</span><strong data-live-coords="passive:${escapeHtml(item.id)}">x ${item.x}, y ${item.y} ${escapeHtml(units)}</strong></div>
      <div class="detail-line"><span>Dimensions</span><strong>${item.width} × ${item.height} ${escapeHtml(units)}</strong></div>
      <div class="detail-line"><span>Shape</span><strong>${escapeHtml(shapeLabel)}</strong></div>
      ${item.rotation ? `<div class="detail-line"><span>Rotation</span><strong>${item.rotation}°</strong></div>` : ""}
    </div>
    ${item.notes ? `<p class="notes-block">${escapeHtml(item.notes)}</p>` : ""}
    <p class="muted-copy">Physical floor-plan reference only · no signal ports or connections.</p>
    <div class="inspector-actions">
      ${editorState.available ? `<button type="button" class="primary-button" data-action="edit-passive-object">Edit object</button>` : ""}
      ${editorState.available ? `<button type="button" class="danger-button" data-action="delete-passive-object">Delete</button>` : ""}
      <button type="button" class="text-button" data-action="clear-selection">Clear selection</button>
    </div>
  `;
}

function renderMultiObjectInspector(objects) {
  const units = state.physicalLayout.coordinateSystem.units;
  const items = objects.map(({ type, id }) => {
    if (type === "zone") {
      const zoneRecord = state.physicalLayout.zones.find((item) => item.id === id);
      if (!zoneRecord) return "";
      const parent = zoneRecord.parentId === "canvas"
        ? "Canvas (root)"
        : state.physicalLayout.zones.find((item) => item.id === zoneRecord.parentId)?.label ?? zoneRecord.parentId;
      return `<li><strong>${escapeHtml(zoneRecord.label)}</strong><small>Zone · parent ${escapeHtml(parent)} · center (${zoneRecord.x}, ${zoneRecord.y}) ${escapeHtml(units)} · ${zoneRecord.width} × ${zoneRecord.height} ${escapeHtml(units)}${zoneRecord.zone ? ` · ${escapeHtml(zoneRecord.zone)}` : ""}</small></li>`;
    }
    if (type === "passive") {
      const item = (state.physicalLayout.passiveObjects ?? []).find((candidate) => candidate.id === id);
      if (!item) return "";
      const parent = state.physicalLayout.zones.find((zone) => zone.id === item.parentId)?.label ?? item.parentId;
      return `<li><strong>${escapeHtml(item.label)}</strong><small>Passive object · zone ${escapeHtml(parent)} · center (${item.x}, ${item.y}) ${escapeHtml(units)} · ${item.width} × ${item.height} ${escapeHtml(units)}${item.notes ? ` · ${escapeHtml(item.notes)}` : ""}</small></li>`;
    }
    if (type === "connection") {
      const connection = setup.connections.find((item) => item.id === id);
      if (!connection) return "";
      const viaName = connection.viaDeviceId ? deviceById.get(connection.viaDeviceId)?.name : null;
      return `<li><strong>${escapeHtml(connection.id)} · ${escapeHtml(connection.protocol)}</strong><small>Connection · ${escapeHtml(connection.from)} → ${escapeHtml(connection.to)} · ${escapeHtml(titleCase(connection.medium))}${viaName ? ` · via ${escapeHtml(viaName)}` : ""} · ${connection.domains.map((domain) => escapeHtml(domain)).join(", ")}${connection.notes ? ` · ${escapeHtml(connection.notes)}` : ""}</small></li>`;
    }
    if (type === "placement") {
      const placement = getPlacementById(id);
      if (!placement) return "";
      const device = deviceById.get(placement.deviceId);
      if (!device) return "";
      const parent = state.physicalLayout.zones.find((zone) => zone.id === placement.parentId)?.label ?? placement.parentId;
      const title = getPlacementDisplayTitle(device, placement);
      return `<li><strong>${escapeHtml(title)}</strong><small>${escapeHtml(getDeviceCategoryLabel(device.category))} · ${escapeHtml(parent)} (${placement.x}, ${placement.y} ${escapeHtml(units)})${placement.note ? ` · ${escapeHtml(placement.note)}` : ""}</small></li>`;
    }
    const device = entityById.get(id);
    if (!device) return "";
    const location = device.zone;
    const portProperties = device.ports.map((port) =>
      `${port.label} (${port.direction}, ${port.protocol})${port.hostPortId ? `, host port ${port.hostPortId}` : ""}`
    ).join("; ");
    const extraProperties = [
      device.model && `Model: ${device.model}`,
      device.quantity > 1 && `Quantity: ${device.quantity}`,
      device.hostName && `Runs on: ${device.hostName}`,
      device.notes && `Notes: ${device.notes}`
    ].filter(Boolean).join(" · ");
    return `<li><strong>${escapeHtml(device.name)}</strong><small>${escapeHtml(device.entityType === "device" ? getDeviceCategoryLabel(device.category) : titleCase(device.entityType))} · ${escapeHtml(location)} · Ports: ${escapeHtml(portProperties || "none")} · ${connectionCounts.get(id) ?? 0} connections${extraProperties ? ` · ${escapeHtml(extraProperties)}` : ""}</small></li>`;
  }).filter(Boolean).join("");
  return `
    ${renderInspectorHeader("MULTI-SELECTION", `${objects.length} objects selected`)}
    <p class="muted-copy">Properties are shown for every selected object.</p>
    <ul class="multi-object-list">${items}</ul>
    <div class="inspector-actions"><button type="button" class="text-button" data-action="clear-selection">Clear selection</button></div>
  `;
}

function renderConnectionInspector(connection) {
  const fromId = endpointDeviceId(connection.from);
  const toId = endpointDeviceId(connection.to);
  const viaDevice = connection.viaDeviceId ? deviceById.get(connection.viaDeviceId) : null;
  const viaIsLogicalNode = Boolean(
    viaDevice && setup.connections.some((item) =>
      endpointDeviceId(item.from) === viaDevice.id || endpointDeviceId(item.to) === viaDevice.id
    )
  );
  return `
    ${renderInspectorHeader(`CONNECTION · ${connection.id}`, connection.protocol, `<span class="protocol-dot ${protocolClass(connection.protocol)}"></span>`)}
    <div class="detail-lines">
      <div class="detail-line"><span>From</span><strong><button type="button" class="inline-jump-link" data-jump-entity="${escapeHtml(fromId)}" title="${escapeHtml(connection.from)}">${escapeHtml(formatEndpointDisplay(connection.from))} ↗</button></strong></div>
      <div class="detail-line"><span>To</span><strong><button type="button" class="inline-jump-link" data-jump-entity="${escapeHtml(toId)}" title="${escapeHtml(connection.to)}">${escapeHtml(formatEndpointDisplay(connection.to))} ↗</button></strong></div>
      ${viaDevice ? `<div class="detail-line"><span>${viaIsLogicalNode ? "Return via" : "Transport"}</span><strong><button type="button" class="inline-jump-link" ${viaIsLogicalNode ? `data-jump-entity="${escapeHtml(viaDevice.id)}"` : `data-jump-physical-device="${escapeHtml(viaDevice.id)}"`}>${viaIsLogicalNode ? "↺ " : ""}via ${escapeHtml(viaDevice.name)} ↗</button></strong></div>` : ""}
      <div class="detail-line"><span>Medium</span><strong>${escapeHtml(titleCase(connection.medium))}</strong></div>
      <div class="detail-line"><span>Status</span><strong>${escapeHtml(titleCase(connection.status ?? "active"))}</strong></div>
      <div class="detail-line"><span>Domains</span><strong class="domain-badges">${connection.domains.map((domain) => `<span class="domain-badge domain-${safeClass(domain)}">${escapeHtml(titleCase(domain))}</span>`).join("")}</strong></div>
    </div>
    ${connection.notes ? `<p class="notes-block">${escapeHtml(connection.notes)}</p>` : ""}
    <div class="inspector-actions">
      <button type="button" class="secondary-button ${state.traceConnectionIds.size > 0 && state.traceDirection === "upstream" && state.traceRootId === connection.id ? "active-toggle" : ""}" data-trace="upstream" aria-pressed="${state.traceConnectionIds.size > 0 && state.traceDirection === "upstream" && state.traceRootId === connection.id}">Trace upstream</button>
      <button type="button" class="secondary-button ${state.traceConnectionIds.size > 0 && state.traceDirection === "downstream" && state.traceRootId === connection.id ? "active-toggle" : ""}" data-trace="downstream" aria-pressed="${state.traceConnectionIds.size > 0 && state.traceDirection === "downstream" && state.traceRootId === connection.id}">Trace downstream</button>
      <button type="button" class="secondary-button" data-comment-connection="${escapeHtml(connection.id)}">Comment on link</button>
      ${state.traceConnectionIds.size ? `<button type="button" class="text-button" data-action="clear-trace">Clear trace</button>` : ""}
      <button type="button" class="text-button" data-action="clear-selection">Clear selection</button>
    </div>
  `;
}

function bindInspectorActions(inspector) {
  inspector.querySelectorAll("[data-comment-connection]").forEach((button) => {
    button.addEventListener("click", () => {
      const connId = button.dataset.commentConnection;
      const conn = setup.connections.find((item) => item.id === connId);
      if (!conn) return;
      commentsUi.openCommentComposer({
        view: "logical",
        targetType: "connection",
        targetId: conn.id,
        snapshot: `${formatEndpointDisplay(conn.from)} → ${formatEndpointDisplay(conn.to)} (${conn.protocol})`
      });
    });
  });
  inspector.querySelectorAll("[data-open-tf1-patch]").forEach((button) => {
    button.addEventListener("click", () => {
      launchTf1PatchSheet(button.dataset.openTf1Patch);
    });
  });
  inspector.querySelectorAll("[data-jump-entity]").forEach((button) => {
    button.addEventListener("click", () => {
      const targetId = button.dataset.jumpEntity;
      const target = entityById.get(targetId);
      if (!target) return;
      if (target.entityType !== "device" && state.page !== "logical") {
        state.page = "logical";
        state.logicalDetailsOpen = true;
      }
      selectDevice(targetId, { keepActiveTrace: state.page === "logical" && isEntityInActiveTrace(targetId) });
      if (state.page === "logical" || state.page === "physical") {
        ensureCanvasPointVisible(state.page, getCanvasPointForSelection(state.page, { deviceId: targetId }));
      } else if (state.page === "inventory") {
        scrollInventoryRowIntoContainer(targetId);
      }
    });
  });
  inspector.querySelectorAll("[data-jump-physical-device]").forEach((button) => {
    button.addEventListener("click", () => {
      const targetId = button.dataset.jumpPhysicalDevice;
      if (!deviceById.has(targetId)) return;
      state.page = "physical";
      state.showSidePanel = true;
      state.physicalSidebarTab = "details";
      selectDevice(targetId);
      ensureCanvasPointVisible("physical", getCanvasPointForSelection("physical", { deviceId: targetId }));
    });
  });
  inspector.querySelectorAll("[data-connection-select]").forEach((button) => {
    button.addEventListener("click", () => {
      const connectionId = button.dataset.connectionSelect;
      setCanvasSelection([{ type: "connection", id: connectionId }]);
      if (state.page === "logical") {
        if (state.traceConnectionIds.size > 0 && !state.traceConnectionIds.has(connectionId)) {
          clearSignalTrace({ refit: true });
        }
        renderApp();
        ensureCanvasPointVisible("logical", getCanvasPointForSelection("logical", { connectionId }));
      } else if (state.page === "physical") {
        const workspace = app.querySelector("#workspace");
        renderPhysicalScene(workspace);
        renderPhysicalList(workspace, resolvePhysicalLayout(state.physicalLayout));
        renderInspector(inspector);
      } else {
        const workspace = app.querySelector("#workspace");
        renderInventoryTable(workspace);
        renderInspector(inspector);
      }
    });
  });
  inspector.querySelector("[data-inspector-port-search]")?.addEventListener("input", (event) => {
    const caret = event.target.selectionStart;
    state.inspectorPortSearch = event.target.value;
    renderInspector(inspector);
    const input = inspector.querySelector("[data-inspector-port-search]");
    if (input) {
      input.focus();
      if (caret !== null) input.setSelectionRange(caret, caret);
    }
  });
  inspector.querySelectorAll("[data-toggle-io-note]").forEach((button) => {
    button.addEventListener("click", () => {
      const targetId = button.dataset.toggleIoNote;
      const noteRow = targetId ? inspector.querySelector(`#${CSS.escape(targetId)}`) : null;
      if (!noteRow) return;
      const expanded = noteRow.hidden;
      noteRow.hidden = !expanded;
      button.setAttribute("aria-expanded", String(expanded));
      button.classList.toggle("active", expanded);
    });
  });
  inspector.querySelectorAll("[data-inspector-port-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      state.inspectorPortFilter = button.dataset.inspectorPortFilter;
      renderInspector(inspector);
    });
  });
  inspector.querySelectorAll("[data-trace]").forEach((button) => {
    button.addEventListener("click", () => traceSignal(button.dataset.trace));
  });
  inspector.querySelector('[data-action="clear-trace"]')?.addEventListener("click", () => {
    clearSignalTrace({ refit: true });
    renderApp();
  });
  inspector.querySelector('[data-action="clear-selection"]')?.addEventListener("click", () => {
    setCanvasSelection([]);
    renderApp();
  });
  inspector.querySelector('[data-action="place-devices-in-zone"]')?.addEventListener("click", () => {
    openZoneDevicePicker(state.selectedZoneId);
  });
  inspector.querySelector('[data-action="tidy-zone-devices"]')?.addEventListener("click", () => {
    void tidyZoneDevices(state.selectedZoneId);
  });
  inspector.querySelectorAll("[data-jump-placement]").forEach((button) => {
    button.addEventListener("click", () => {
      const pid = button.dataset.jumpPlacement;
      if (!getPlacementById(pid)) return;
      state.page = "physical";
      state.showSidePanel = true;
      state.physicalSidebarTab = "details";
      setCanvasSelection([{ type: "placement", id: pid }]);
      renderApp();
      ensureCanvasPointVisible("physical", getCanvasPointForSelection("physical", { placementId: pid }));
    });
  });
  inspector.querySelectorAll("[data-edit-placement-label]").forEach((button) => {
    button.addEventListener("click", () => {
      showPlacementLabelForm(button.dataset.editPlacementLabel);
    });
  });
  inspector.querySelectorAll("[data-unplace-placement]").forEach((button) => {
    button.addEventListener("click", () => {
      void removePlacementById(button.dataset.unplacePlacement);
    });
  });
  inspector.querySelector('[data-action="edit-zone"]')?.addEventListener("click", () => {
    showZoneForm(state.selectedZoneId);
  });
  inspector.querySelector('[data-action="add-child-zone"]')?.addEventListener("click", () => {
    showZoneForm(null, state.selectedZoneId);
  });
  inspector.querySelector('[data-action="add-passive-in-zone"]')?.addEventListener("click", () => {
    showPassiveObjectForm(null, { parentId: state.selectedZoneId, x: 0, y: 0 });
  });
  inspector.querySelector('[data-action="edit-passive-object"]')?.addEventListener("click", () => {
    showPassiveObjectForm(state.selectedPassiveObjectId);
  });
  inspector.querySelector('[data-action="delete-passive-object"]')?.addEventListener("click", () => {
    deletePassiveObject(state.selectedPassiveObjectId);
  });
  inspector.querySelector('[data-action="start-place-device"]')?.addEventListener("click", () => {
    if (!state.selectedDeviceId) return;
    state.moveNode = false;
    state.placingTarget = { type: "new-placement", deviceId: state.selectedDeviceId };
    renderApp();
  });
  inspector.querySelector('[data-action="move-node"]')?.addEventListener("click", () => {
    state.moveNode = !state.moveNode;
    if (!state.moveNode) flushLayoutSave();
    renderInspector(inspector);
    const svg = document.querySelector("#logical-svg, #physical-svg");
    svg?.focus();
  });
  inspector.querySelector('[data-action="edit-device"]')?.addEventListener("click", () => {
    showDeviceForm(state.selectedDeviceId);
  });
  inspector.querySelector('[data-action="duplicate-device"]')?.addEventListener("click", () => {
    const id = state.selectedDeviceId;
    const sourceDevice = deviceById.get(id);
    if (!sourceDevice) return;
    const sourcePlacement = state.page === "physical"
      ? (state.selectedPlacementId ? getPlacementById(state.selectedPlacementId) : getPlacementsForDevice(id)[0] ?? null)
      : null;
    const dupPlacement = sourcePlacement?.parentId
      ? {
          parentId: sourcePlacement.parentId,
          x: sourcePlacement.x,
          y: sourcePlacement.y,
          zone: sourceDevice.zone
        }
      : null;
    showDeviceForm(null, dupPlacement, { duplicateFromId: id });
  });
  inspector.querySelector('[data-action="delete-device"]')?.addEventListener("click", () => {
    deleteDevice(state.selectedDeviceId);
  });
}

function clearSignalTrace({ refit = true } = {}) {
  const hadTrace = state.traceConnectionIds.size > 0 || state.traceDirection !== null || state.traceRootId !== null;
  state.traceConnectionIds.clear();
  state.traceDirection = null;
  state.traceRootId = null;
  if (refit && hadTrace && state.page === "logical") {
    state.logicalNeedsFit = true;
  }
}

function isEntityInActiveTrace(entityId) {
  if (!entityId || state.traceConnectionIds.size === 0) return false;
  const hostedIds = (setup.softwareEndpoints ?? [])
    .filter((endpoint) => endpoint.hostDeviceId === entityId)
    .map((endpoint) => endpoint.id);
  const candidateIds = new Set([entityId, ...hostedIds]);
  for (const connection of setup.connections) {
    if (!state.traceConnectionIds.has(connection.id)) continue;
    if (
      candidateIds.has(endpointDeviceId(connection.from)) ||
      candidateIds.has(endpointDeviceId(connection.to)) ||
      (connection.viaDeviceId && candidateIds.has(connection.viaDeviceId))
    ) {
      return true;
    }
  }
  return false;
}

function reconcileSelectionForPage(targetPage) {
  const nextObjects = [];
  for (const item of state.selectedCanvasObjects) {
    if (targetPage === "physical") {
      if (item.type === "connection") continue;
      if (item.type === "device") {
        const entity = entityById.get(item.id);
        if (!entity || entity.entityType !== "device") continue;
      }
      nextObjects.push(item);
    } else if (targetPage === "logical") {
      if (item.type === "zone" || item.type === "passive") continue;
      if (item.type === "placement") {
        const placement = getPlacementById(item.id);
        if (placement?.deviceId) nextObjects.push({ type: "device", id: placement.deviceId });
      } else {
        nextObjects.push(item);
      }
    } else if (targetPage === "inventory") {
      if (item.type === "zone" || item.type === "passive" || item.type === "connection") continue;
      if (item.type === "placement") {
        const placement = getPlacementById(item.id);
        if (placement?.deviceId) nextObjects.push({ type: "device", id: placement.deviceId });
      } else if (item.type === "device" && deviceById.has(item.id)) {
        nextObjects.push(item);
      }
    }
  }
  setCanvasSelection(nextObjects);
}

function selectDevice(deviceId, { keepActiveTrace = false } = {}) {
  setCanvasSelection([{ type: "device", id: deviceId }]);
  if (!keepActiveTrace) {
    clearSignalTrace({ refit: state.page === "logical" });
  }
  if (state.page === "inventory") {
    const wasHidden = !state.showSidePanel;
    state.showSidePanel = true;
    if (wasHidden) {
      renderApp();
      return;
    }
    const workspace = app.querySelector("#workspace");
    renderInventoryTable(workspace);
    renderInspector(workspace.querySelector("#inspector"));
  } else {
    renderApp();
  }
}

function setCanvasSelection(objects) {
  const unique = [];
  const keys = new Set();
  for (const object of objects) {
    const key = `${object.type}:${object.id}`;
    if (keys.has(key)) continue;
    keys.add(key);
    unique.push(object);
  }
  const previousDeviceId = state.selectedDeviceId;
  const previousPlacementId = state.selectedPlacementId;
  const previousPassiveId = state.selectedPassiveObjectId;
  const previousZoneId = state.selectedZoneId;
  state.selectedCanvasObjects = unique;
  const single = unique.length === 1 ? unique[0] : null;
  if (single?.type === "placement") {
    const placement = getPlacementById(single.id);
    state.selectedPlacementId = placement ? placement.id : null;
    state.selectedDeviceId = placement?.deviceId ?? null;
  } else {
    state.selectedPlacementId = null;
    state.selectedDeviceId = single?.type === "device" ? single.id : null;
  }
  state.selectedConnectionId = single?.type === "connection" ? single.id : null;
  state.selectedZoneId = single?.type === "zone" ? single.id : null;
  state.selectedPassiveObjectId = single?.type === "passive" ? single.id : null;
  if (
    state.selectedDeviceId !== previousDeviceId ||
    state.selectedPlacementId !== previousPlacementId ||
    state.selectedPassiveObjectId !== previousPassiveId ||
    state.selectedZoneId !== previousZoneId
  ) {
    if (state.selectedDeviceId !== previousDeviceId) {
      state.inspectorPortSearch = "";
      state.inspectorPortFilter = "connected";
    }
    state.moveNode = false;
  }
  if (unique.length > 0 && state.page === "physical") {
    state.physicalSidebarTab = "details";
  }
  if (state.page === "logical") {
    state.logicalDetailsOpen = unique.length > 0;
  }
}

function isCanvasObjectSelected(type, id) {
  return state.selectedCanvasObjects.some((object) => object.type === type && object.id === id);
}

function toggleCanvasObject(object) {
  const exists = state.selectedCanvasObjects.some((item) => item.type === object.type && item.id === object.id);
  setCanvasSelection(exists
    ? state.selectedCanvasObjects.filter((item) => item.type !== object.type || item.id !== object.id)
    : [...state.selectedCanvasObjects, object]);
}

function traceSignal(direction) {
  const isConnectionTrace = !state.selectedDeviceId && Boolean(state.selectedConnectionId);
  const rootDeviceId = state.selectedDeviceId ?? null;
  const rootConnectionId = isConnectionTrace ? state.selectedConnectionId : null;
  if (!rootDeviceId && !rootConnectionId) return;

  const edges = computeSignalTrace(setup, {
    deviceId: rootDeviceId,
    connectionId: rootConnectionId,
    direction
  });
  if (!edges.size) return;

  state.traceDirection = direction;
  state.traceRootId = rootDeviceId ?? rootConnectionId;
  state.traceConnectionIds = edges;
  state.activeDomains = new Set(SIGNAL_DOMAINS);
  state.page = "logical";
  setCanvasSelection(
    isConnectionTrace
      ? [{ type: "connection", id: rootConnectionId }]
      : [{ type: "device", id: rootDeviceId }]
  );
  state.logicalDetailsOpen = true;
  state.logicalNeedsFit = true;
  renderApp();
}

function svgUnitsPerPixel(svg, dimensions) {
  const ctm = svg.getScreenCTM();
  if (ctm && ctm.a > 0) return 1 / ctm.a;
  const bounds = svg.getBoundingClientRect();
  if (bounds.width <= 0 || bounds.height <= 0) return 1;
  return Math.max(dimensions.width / bounds.width, dimensions.height / bounds.height);
}

function prepareLogicalNodeDrag(svg, entityId) {
  const unitId = getLogicalHostUnitId(entityId);
  const visibleConnections = getVisibleConnections();
  const visibleIds = new Set();
  for (const connection of visibleConnections) {
    visibleIds.add(endpointDeviceId(connection.from));
    visibleIds.add(endpointDeviceId(connection.to));
  }
  for (const endpoint of setup.softwareEndpoints) {
    if (visibleIds.has(endpoint.id) && endpoint.hostDeviceId) visibleIds.add(endpoint.hostDeviceId);
  }
  const allEntities = getLogicalEntities(setup);
  const hostedAppsByHost = getLogicalHostedAppsMap(visibleIds);
  const enclosedAppIds = new Set([...hostedAppsByHost.values()].flat().map((app) => app.id));
  const topLevelEntities = allEntities.filter((entity) => visibleIds.has(entity.id) && !enclosedAppIds.has(entity.id));
  const logicalLoopIds = getLogicalLoopConnectionIds(allEntities, setup.connections);
  const pairGroups = new Map();
  for (const connection of visibleConnections) {
    const key = `${endpointDeviceId(connection.from)}->${endpointDeviceId(connection.to)}`;
    if (!pairGroups.has(key)) pairGroups.set(key, []);
    pairGroups.get(key).push(connection.id);
  }

  const nodeEl = svg.querySelector(`.device-node[data-device-id="${CSS.escape(unitId)}"]`);
  const wires = [];
  for (const connection of visibleConnections) {
    const sourceId = endpointDeviceId(connection.from);
    const destinationId = endpointDeviceId(connection.to);
    if (getLogicalHostUnitId(sourceId) !== unitId && getLogicalHostUnitId(destinationId) !== unitId) continue;
    const groupEl = svg.querySelector(`.wire-group[data-connection-id="${CSS.escape(connection.id)}"]`);
    if (!groupEl) continue;
    const pairKey = `${sourceId}->${destinationId}`;
    const siblings = pairGroups.get(pairKey) ?? [connection.id];
    wires.push({
      sourceId,
      destinationId,
      isLoop: logicalLoopIds.has(connection.id),
      parallelIndex: siblings.indexOf(connection.id),
      parallelCount: siblings.length,
      hitPath: groupEl.querySelector(".wire-hit"),
      wirePath: groupEl.querySelector(".wire"),
      badgeEl: svg.querySelector(`.wire-badge[data-badge-connection-id="${CSS.escape(connection.id)}"]`),
      payloadEl: svg.querySelector(`[data-payload-connection-id="${CSS.escape(connection.id)}"]`)
    });
  }

  return { deviceId: unitId, nodeEl, wires, routingContext: { hostedAppsByHost, topLevelEntities } };
}

function applyLogicalNodeDrag(dragState) {
  const position = state.logicalPositions[dragState.deviceId];
  if (!position) return;
  if (dragState.nodeEl) {
    dragState.nodeEl.setAttribute("transform", `translate(${position.x} ${position.y})`);
  }
  const flowDirection = state.logicalFlowDirection;
  for (const wire of dragState.wires) {
    const source = state.logicalPositions[getLogicalHostUnitId(wire.sourceId)] ?? state.logicalPositions[wire.sourceId];
    const destination = state.logicalPositions[getLogicalHostUnitId(wire.destinationId)] ?? state.logicalPositions[wire.destinationId];
    if (!source || !destination) continue;
    const routed = connectionPath(
      source,
      destination,
      wire.sourceId,
      wire.destinationId,
      wire.isLoop,
      flowDirection,
      wire.parallelIndex,
      wire.parallelCount,
      dragState.routingContext
    );
    if (wire.hitPath) wire.hitPath.setAttribute("d", routed.d);
    if (wire.wirePath) wire.wirePath.setAttribute("d", routed.d);
    if (wire.badgeEl) wire.badgeEl.setAttribute("transform", `translate(${routed.labelX} ${routed.labelY})`);
    if (wire.payloadEl) wire.payloadEl.setAttribute("transform", `translate(${routed.labelX} ${routed.labelY})`);
  }
}

function showLivePhysicalCoords(workspace, {
  type = null,
  id = null,
  label = "",
  parentLabel = "",
  x = null,
  y = null,
  clientX = null,
  clientY = null,
  invalidReason = null
} = {}) {
  const pill = workspace?.querySelector("#physical-live-coords");
  const units = state.physicalLayout.coordinateSystem.units;
  if (pill) {
    pill.hidden = false;
    pill.classList.toggle("is-invalid", Boolean(invalidReason));
    if (invalidReason) {
      pill.textContent = invalidReason;
    } else {
      const parts = [label, parentLabel, `x ${x}, y ${y} ${units}`].filter(Boolean);
      pill.textContent = parts.join(" · ");
    }
    const stage = pill.parentElement;
    if (stage && Number.isFinite(clientX) && Number.isFinite(clientY)) {
      const stageRect = stage.getBoundingClientRect();
      const pillWidth = pill.offsetWidth || 210;
      const pillHeight = pill.offsetHeight || 28;
      const left = clamp(clientX - stageRect.left + 16, 10, Math.max(10, stageRect.width - pillWidth - 10));
      const top = clamp(clientY - stageRect.top - pillHeight - 12, 10, Math.max(10, stageRect.height - pillHeight - 10));
      pill.style.left = `${Math.round(left)}px`;
      pill.style.top = `${Math.round(top)}px`;
    }
  }
  if (!invalidReason && type && id && Number.isFinite(x) && Number.isFinite(y)) {
    const inspector = workspace?.querySelector("#inspector");
    if (!inspector) return;
    if (type === "placement") {
      const markerCoords = inspector.querySelector(`[data-live-placement-coords="${CSS.escape(id)}"]`);
      if (markerCoords) markerCoords.textContent = `${parentLabel} (${x}, ${y} ${units})`;
      const placement = getPlacementById(id);
      if (placement) {
        const siblings = getPlacementsForDevice(placement.deviceId);
        if (siblings.length === 1) {
          const dev = deviceById.get(placement.deviceId);
          const qtySuffix = dev?.quantity > 1 ? ` · 1 of ${dev.quantity} placed` : "";
          const target = inspector.querySelector(`[data-live-floor-plan="${CSS.escape(placement.deviceId)}"]`);
          if (target) target.textContent = `${parentLabel} (${x}, ${y} ${units})${qtySuffix}`;
        }
      }
    } else if (type === "device" || type === "new-placement") {
      const target = inspector.querySelector(`[data-live-floor-plan="${CSS.escape(id)}"]`);
      if (target) target.textContent = `${parentLabel} (${x}, ${y} ${units})`;
    } else {
      const key = `${type}:${id}`;
      const parentEl = inspector.querySelector(`[data-live-parent="${CSS.escape(key)}"]`);
      const coordsEl = inspector.querySelector(`[data-live-coords="${CSS.escape(key)}"]`);
      if (parentEl && parentLabel) parentEl.textContent = parentLabel;
      if (coordsEl) coordsEl.textContent = `x ${x}, y ${y} ${units}`;
    }
  }
}

function hideLivePhysicalCoords(workspace) {
  const pill = workspace?.querySelector("#physical-live-coords");
  if (!pill) return;
  pill.hidden = true;
  pill.classList.remove("is-invalid");
}

function attachCanvasInteractions(svg, view, dimensions, workspace) {
  if (!svg) return;
  const cameraKey = `${view}Camera`;
  const camera = state[cameraKey];
  let gesture = null;
  let moveRafId = null;
  let pendingMoveEvent = null;

  const clientToViewBox = (clientX, clientY, inverseCtm = null) => {
    const inv = inverseCtm ?? svg.getScreenCTM()?.inverse();
    if (!inv) return pointerToViewBox({ clientX, clientY }, svg, dimensions);
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const local = point.matrixTransform(inv);
    return { x: local.x, y: local.y };
  };

  const processMove = (event) => {
    if (!gesture) return;
    if (gesture.type === "pan" || gesture.type === "zone") {
      if (!gesture.moved && Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 3) return;
      if (!gesture.moved && gesture.type === "pan") svg.classList.add("is-panning");
      gesture.moved = true;
      camera.x = gesture.cameraX + (event.clientX - gesture.startX) * gesture.unitsPerPx;
      camera.y = gesture.cameraY + (event.clientY - gesture.startY) * gesture.unitsPerPx;
      updateCamera(svg, view);
      return;
    }
    if (gesture.type === "marquee") {
      if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 3) return;
      gesture.moved = true;
      gesture.bounds = updateSelectionMarquee(svg, view, dimensions, gesture, event);
      return;
    }
    if (gesture.type !== "device" && gesture.type !== "placement" && gesture.type !== "passive" && gesture.type !== "zone-drag") return;
    if (!gesture.moved && Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 3) return;
    gesture.moved = true;
    const point = clientToViewBox(event.clientX, event.clientY, gesture.inverseCtm);
    const worldX = (point.x - camera.x) / camera.scale + gesture.grabOffsetX;
    const worldY = (point.y - camera.y) / camera.scale + gesture.grabOffsetY;
    if (gesture.type === "zone-drag") {
      setPhysicalZonePosition(gesture.id, worldX, -worldY);
      renderPhysicalScene(workspace);
      const zone = state.physicalLayout.zones.find((item) => item.id === gesture.id);
      if (zone) {
        const parentLabel = state.physicalLayout.zones.find((item) => item.id === zone.parentId)?.label ?? zone.parentId;
        showLivePhysicalCoords(workspace, {
          type: "zone",
          id: zone.id,
          label: zone.label,
          parentLabel,
          x: zone.x,
          y: zone.y,
          clientX: event.clientX,
          clientY: event.clientY
        });
      }
      return;
    }
    if (gesture.type === "passive") {
      setPassiveObjectPosition(gesture.id, worldX, -worldY);
      renderPhysicalScene(workspace);
      const item = (state.physicalLayout.passiveObjects ?? []).find((candidate) => candidate.id === gesture.id);
      if (item) {
        const parentLabel = state.physicalLayout.zones.find((zone) => zone.id === item.parentId)?.label ?? item.parentId;
        showLivePhysicalCoords(workspace, {
          type: "passive",
          id: item.id,
          label: item.label,
          parentLabel,
          x: item.x,
          y: item.y,
          clientX: event.clientX,
          clientY: event.clientY
        });
      }
      return;
    }
    if (view === "logical") {
      const unitId = getLogicalHostUnitId(gesture.id);
      const current = state.logicalPositions[unitId] ?? state.logicalPositions[gesture.id];
      setLogicalUnitPosition(
        unitId,
        state.logicalFlowDirection === "left-to-right"
          ? { x: current.x, y: worldY }
          : { x: worldX, y: current.y }
      );
      applyLogicalNodeDrag(gesture.logicalDrag);
    } else if (gesture.type === "placement") {
      setPhysicalPlacementPosition(gesture.id, worldX, -worldY);
      renderPhysicalScene(workspace);
      const placement = getPlacementById(gesture.id);
      if (placement) {
        const parentLabel = state.physicalLayout.zones.find((zone) => zone.id === placement.parentId)?.label ?? placement.parentId;
        const device = deviceById.get(placement.deviceId);
        showLivePhysicalCoords(workspace, {
          type: "placement",
          id: gesture.id,
          label: getPlacementDisplayTitle(device, placement),
          parentLabel,
          x: placement.x,
          y: placement.y,
          clientX: event.clientX,
          clientY: event.clientY
        });
      }
    }
  };

  const flushPendingMove = () => {
    if (moveRafId !== null) {
      window.cancelAnimationFrame(moveRafId);
      moveRafId = null;
    }
    if (pendingMoveEvent) {
      const event = pendingMoveEvent;
      pendingMoveEvent = null;
      processMove(event);
    }
  };

  if (view === "physical") {
    svg.addEventListener("contextmenu", (event) => {
      openPhysicalContextMenu(event, svg, workspace);
    });
    svg.addEventListener("pointermove", (event) => {
      if (gesture || !state.placingTarget) return;
      const point = pointerToViewBox(event, svg, dimensions);
      const worldX = (point.x - camera.x) / camera.scale;
      const worldY = -(point.y - camera.y) / camera.scale;
      const physical = resolvePhysicalLayout(state.physicalLayout);
      const units = state.physicalLayout.coordinateSystem.units;
      const meta = getPlacingTargetMeta(state.placingTarget);
      let hoverZone = null;
      let hoverParentLabel = "";
      let liveX = null;
      let liveY = null;
      let invalidReason = null;
      if (state.placingTarget.type === "zone") {
        const computed = computeZoneMovePlacement(physical, state.placingTarget.id, worldX, worldY);
        if (computed.ok) {
          hoverZone = physical.zones.find((z) => z.id === computed.parentId) ?? null;
          hoverParentLabel = hoverZone?.label ?? computed.parentLabel ?? "";
          liveX = computed.x;
          liveY = computed.y;
        } else {
          invalidReason = computed.reason;
        }
      } else if (state.placingTarget.type === "passive") {
        const computed = computePassiveObjectPlacement(physical, state.placingTarget.id, worldX, worldY);
        if (computed.ok) {
          hoverZone = physical.zones.find((z) => z.id === computed.parentId) ?? null;
          hoverParentLabel = hoverZone?.label ?? "";
          liveX = computed.x;
          liveY = computed.y;
        } else {
          invalidReason = computed.reason;
        }
      } else {
        hoverZone = findContainingPhysicalZone(physical, worldX, worldY);
        hoverParentLabel = hoverZone?.label ?? "";
        if (hoverZone) {
          const movingPlacementId = state.placingTarget.type === "placement" ? state.placingTarget.id : null;
          const existingInZone = (state.physicalLayout.placements ?? [])
            .filter((item) => item.parentId === hoverZone.id && item.id !== movingPlacementId && isPhysicalFloorPlanDevice(deviceById.get(item.deviceId)))
            .length;
          const countInZone = existingInZone + 1;
          const radius = getZoneMarkerRadius(hoverZone, countInZone);
          const padX = Math.min(radius, Math.max(0.1, hoverZone.width / 2 - 0.1));
          const padY = Math.min(radius, Math.max(0.1, hoverZone.height / 2 - 0.1));
          const maxX = Math.max(0, Math.floor((hoverZone.width / 2 - padX + 1e-6) * 10) / 10);
          const maxY = Math.max(0, Math.floor((hoverZone.height / 2 - padY + 1e-6) * 10) / 10);
          liveX = clamp(roundToTenth(worldX - hoverZone.center.x), -maxX, maxX);
          liveY = clamp(roundToTenth(worldY - hoverZone.center.y), -maxY, maxY);
        } else {
          invalidReason = "Move inside a floor-plan zone";
        }
      }

      const nextTargetZoneId = hoverZone?.id ?? null;
      if (nextTargetZoneId !== state.dragTargetZoneId) {
        state.dragTargetZoneId = nextTargetZoneId;
        svg.querySelectorAll(".plan-zone[data-zone-id]").forEach((node) => {
          node.classList.toggle("drop-target-zone", node.dataset.zoneId === nextTargetZoneId);
        });
      }
      const bannerText = workspace.querySelector("[data-placing-banner-text]");
      if (bannerText && meta) {
        bannerText.innerHTML = hoverParentLabel
          ? `Click to ${meta.verb} <strong>${escapeHtml(meta.label)}</strong> in <strong>${escapeHtml(hoverParentLabel)}</strong> (x ${liveX}, y ${liveY} ${escapeHtml(units)})`
          : `Click inside any floor-plan zone to ${meta.verb} <strong>${escapeHtml(meta.label)}</strong>`;
      }
      showLivePhysicalCoords(workspace, {
        type: state.placingTarget.type,
        id: state.placingTarget.id ?? state.placingTarget.deviceId,
        label: meta?.label ?? "",
        parentLabel: hoverParentLabel,
        x: liveX,
        y: liveY,
        clientX: event.clientX,
        clientY: event.clientY,
        invalidReason
      });
    });
    svg.addEventListener("pointerleave", () => {
      if (state.placingTarget) {
        hideLivePhysicalCoords(workspace);
        if (state.dragTargetZoneId) {
          state.dragTargetZoneId = null;
          svg.querySelectorAll(".plan-zone.drop-target-zone").forEach((node) => {
            node.classList.remove("drop-target-zone");
          });
        }
      }
    });
  }

  svg.addEventListener("wheel", (event) => {
    event.preventDefault();
    const point = pointerToViewBox(event, svg, dimensions);
    const lineScale = event.deltaMode === 1 ? 28 : event.deltaMode === 2 ? 240 : 1;
    const clampedDelta = clamp(event.deltaY * lineScale, -140, 140);
    const sensitivity = event.ctrlKey ? 0.0065 : 0.0022;
    zoomAt(view, point.x, point.y, Math.exp(-clampedDelta * sensitivity));
  }, { passive: false });

  svg.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (view === "physical" && state.placingTarget) {
      event.preventDefault();
      const point = pointerToViewBox(event, svg, dimensions);
      const worldX = (point.x - camera.x) / camera.scale;
      const worldY = -(point.y - camera.y) / camera.scale;
      const physical = resolvePhysicalLayout(state.physicalLayout);
      const target = state.placingTarget;
      state.dragTargetZoneId = null;
      hideLivePhysicalCoords(workspace);

      if (target.type === "new-placement") {
        const parent = findContainingPhysicalZone(physical, worldX, worldY);
        if (!parent) {
          showModal("Choose a spot inside the floor plan", `<p>Click inside a defined floor-plan zone to place this device.</p>`);
          return;
        }
        state.placingTarget = null;
        void placeNewDeviceMarker(parent.id, target.deviceId, {
          preferredPoint: {
            x: roundToTenth(worldX - parent.center.x),
            y: roundToTenth(worldY - parent.center.y)
          }
        });
        return;
      }

      if (target.type === "placement") {
        const parent = findContainingPhysicalZone(physical, worldX, worldY);
        if (!parent) {
          showModal("Choose a spot inside the floor plan", `<p>Click inside a defined floor-plan zone to move this marker.</p>`);
          return;
        }
        state.placingTarget = null;
        void moveExistingPlacement(parent.id, target.id, {
          preferredPoint: {
            x: roundToTenth(worldX - parent.center.x),
            y: roundToTenth(worldY - parent.center.y)
          }
        });
        return;
      }

      if (target.type === "passive") {
        const computed = computePassiveObjectPlacement(physical, target.id, worldX, worldY);
        if (!computed.ok) {
          showModal("Cannot move object here", `<p>${escapeHtml(computed.reason)}</p>`);
          return;
        }
        state.placingTarget = null;
        void moveExistingPassiveObject(target.id, computed);
        return;
      }

      if (target.type === "zone") {
        const computed = computeZoneMovePlacement(physical, target.id, worldX, worldY);
        if (!computed.ok) {
          showModal("Cannot move zone here", `<p>${escapeHtml(computed.reason)}</p>`);
          return;
        }
        state.placingTarget = null;
        void moveExistingZone(target.id, computed);
        return;
      }
      return;
    }
    if (commentsUi.isCommentMode() && !state.spaceDown) {
      if (event.target.closest("[data-feedback-pin-id]")) return;

      const resolveCommentAnchor = () => {
        if (view === "physical") {
          const marker = event.target.closest("[data-placement-id], [data-device-id]");
          const passive = !marker ? event.target.closest("[data-passive-id]") : null;
          const zoneLabelTrigger = !marker && !passive ? event.target.closest(".special-zone-trigger[data-zone-id]") : null;
          const physical = resolvePhysicalLayout(state.physicalLayout);
          if (marker?.dataset.placementId) {
            const p = physical.placementsById.get(marker.dataset.placementId);
            const dev = p ? deviceById.get(p.deviceId) : null;
            const parentZone = p ? physical.zones.find((z) => z.id === p.parentId) : null;
            return {
              view: "physical",
              targetType: "placement",
              targetId: marker.dataset.placementId,
              fallbackDeviceId: p?.deviceId ?? marker.dataset.deviceId ?? null,
              snapshot: `${dev?.name ?? p?.deviceId ?? "Device"}${p?.label ? ` · ${p.label}` : ""}${parentZone ? ` @ ${parentZone.label}` : ""}`
            };
          }
          if (passive?.dataset.passiveId) {
            const item = (physical.passiveObjects ?? []).find((o) => o.id === passive.dataset.passiveId);
            return {
              view: "physical",
              targetType: "passive",
              targetId: passive.dataset.passiveId,
              snapshot: item ? `${item.label} (fixture)` : passive.dataset.passiveId
            };
          }
          if (zoneLabelTrigger?.dataset.zoneId) {
            const zone = physical.zones.find((z) => z.id === zoneLabelTrigger.dataset.zoneId);
            return {
              view: "physical",
              targetType: "zone",
              targetId: zoneLabelTrigger.dataset.zoneId,
              snapshot: zone ? `${zone.label} zone` : zoneLabelTrigger.dataset.zoneId
            };
          }
          const pt = pointerToViewBox(event, svg, dimensions);
          const worldX = (pt.x - camera.x) / camera.scale;
          const worldY = -(pt.y - camera.y) / camera.scale;
          const parentZone = findContainingPhysicalZone(physical, worldX, worldY);
          if (parentZone) {
            const rx = roundToTenth(worldX - parentZone.center.x);
            const ry = roundToTenth(worldY - parentZone.center.y);
            return {
              view: "physical",
              targetType: "spot",
              targetId: parentZone.id,
              zoneId: parentZone.id,
              x: rx,
              y: ry,
              snapshot: `${parentZone.label} (${rx}, ${ry} ft)`
            };
          }
          return {
            view: "general",
            targetType: "general",
            targetId: "site",
            snapshot: "Physical floor plan (general)"
          };
        }

        const connEl = event.target.closest("[data-connection-id], [data-payload-connection-id], [data-badge-connection-id]");
        const appEl = event.target.closest(".hosted-app-band[data-device-id]");
        const nodeEl = event.target.closest(".device-node[data-device-id]");
        if (nodeEl?.classList.contains("inline-wire-converter")) {
          const dev = deviceById.get(nodeEl.dataset.deviceId);
          return {
            view: "logical",
            targetType: "device",
            targetId: nodeEl.dataset.deviceId,
            snapshot: dev ? `${dev.name} (inline)` : nodeEl.dataset.deviceId
          };
        }
        if (connEl) {
          const cid = connEl.dataset.connectionId || connEl.dataset.payloadConnectionId || connEl.dataset.badgeConnectionId;
          const conn = setup.connections.find((c) => c.id === cid);
          return {
            view: "logical",
            targetType: "connection",
            targetId: cid,
            snapshot: conn ? `${conn.id}: ${conn.from} → ${conn.to} (${conn.protocol})` : cid
          };
        }
        if (appEl) {
          const appEntity = entityById.get(appEl.dataset.deviceId);
          return {
            view: "logical",
            targetType: "software",
            targetId: appEl.dataset.deviceId,
            snapshot: appEntity ? `${appEntity.name} (app)` : appEl.dataset.deviceId
          };
        }
        if (nodeEl) {
          const entity = entityById.get(nodeEl.dataset.deviceId);
          const isSw = entity && entity.entityType !== "device";
          return {
            view: "logical",
            targetType: isSw ? "software" : "device",
            targetId: nodeEl.dataset.deviceId,
            snapshot: entity ? entity.name : nodeEl.dataset.deviceId
          };
        }
        return {
          view: "general",
          targetType: "general",
          targetId: "site",
          snapshot: "Logical diagram (general)"
        };
      };

      const unitsPerPx = svgUnitsPerPixel(svg, dimensions);
      gesture = {
        type: "pan",
        commentAnchorOnClick: resolveCommentAnchor(),
        startX: event.clientX,
        startY: event.clientY,
        cameraX: camera.x,
        cameraY: camera.y,
        unitsPerPx,
        moved: false
      };
      event.preventDefault();
      try {
        svg.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events in tests may not have an active pointer ID
      }
      return;
    }
    const deviceNode = event.target.closest("[data-placement-id], [data-device-id]");
    const connectionNode = event.target.closest("[data-connection-id]");
    const passiveNode = view === "physical" && !deviceNode ? event.target.closest("[data-passive-id]") : null;
    const zoneNode = view === "physical" && !deviceNode && !passiveNode ? event.target.closest("[data-zone-id]") : null;
    const targetObject = deviceNode
      ? view === "physical" && deviceNode.dataset.placementId
        ? { type: "placement", id: deviceNode.dataset.placementId }
        : { type: "device", id: deviceNode.dataset.deviceId }
      : connectionNode
        ? { type: "connection", id: connectionNode.dataset.connectionId }
        : passiveNode
          ? { type: "passive", id: passiveNode.dataset.passiveId }
          : zoneNode
            ? { type: "zone", id: zoneNode.dataset.zoneId }
            : null;
    const unitsPerPx = svgUnitsPerPixel(svg, dimensions);
    const inverseCtm = svg.getScreenCTM()?.inverse() ?? null;
    if (state.spaceDown) {
      gesture = { type: "pan", startX: event.clientX, startY: event.clientY, cameraX: camera.x, cameraY: camera.y, unitsPerPx, moved: false };
      svg.classList.add("is-panning");
    } else if (event.shiftKey) {
      gesture = {
        type: "marquee",
        startX: event.clientX,
        startY: event.clientY,
        targetObject,
        moved: false
      };
    } else if (deviceNode) {
      const id = deviceNode.dataset.deviceId;
      const placementId = view === "physical" ? deviceNode.dataset.placementId : null;
      if (
        (view === "physical" && !state.physicalMoveUnlocked) ||
        (view === "logical" && deviceNode.classList.contains("inline-wire-converter"))
      ) {
        gesture = {
          type: "pan",
          selectOnClick: placementId ? { type: "placement", id: placementId } : { type: "device", id },
          startX: event.clientX,
          startY: event.clientY,
          cameraX: camera.x,
          cameraY: camera.y,
          unitsPerPx,
          moved: false
        };
      } else {
        const startPoint = clientToViewBox(event.clientX, event.clientY, inverseCtm);
        const pointerWorldX = (startPoint.x - camera.x) / camera.scale;
        const pointerWorldY = (startPoint.y - camera.y) / camera.scale;
        let grabOffsetX = 0;
        let grabOffsetY = 0;
        if (view === "logical") {
          const pos = state.logicalPositions[getLogicalHostUnitId(id)] ?? state.logicalPositions[id];
          if (pos) {
            grabOffsetX = pos.x - pointerWorldX;
            grabOffsetY = pos.y - pointerWorldY;
          }
          gesture = {
            type: "device",
            id,
            startX: event.clientX,
            startY: event.clientY,
            grabOffsetX,
            grabOffsetY,
            inverseCtm,
            logicalDrag: prepareLogicalNodeDrag(svg, id),
            moved: false
          };
        } else {
          const resolved = resolvePhysicalLayout(state.physicalLayout).placementsById.get(placementId);
          if (resolved) {
            grabOffsetX = resolved.center.x - pointerWorldX;
            grabOffsetY = (-resolved.center.y) - pointerWorldY;
          }
          gesture = {
            type: "placement",
            id: placementId,
            deviceId: id,
            startX: event.clientX,
            startY: event.clientY,
            grabOffsetX,
            grabOffsetY,
            inverseCtm,
            moved: false
          };
        }
      }
    } else if (passiveNode) {
      const id = passiveNode.dataset.passiveId;
      if (!state.physicalMoveUnlocked) {
        gesture = {
          type: "pan",
          selectOnClick: { type: "passive", id },
          startX: event.clientX,
          startY: event.clientY,
          cameraX: camera.x,
          cameraY: camera.y,
          unitsPerPx,
          moved: false
        };
      } else {
        const startPoint = clientToViewBox(event.clientX, event.clientY, inverseCtm);
        const pointerWorldX = (startPoint.x - camera.x) / camera.scale;
        const pointerWorldY = (startPoint.y - camera.y) / camera.scale;
        const resolved = resolvePhysicalLayout(state.physicalLayout).passiveObjects.find((item) => item.id === id);
        gesture = {
          type: "passive",
          id,
          startX: event.clientX,
          startY: event.clientY,
          grabOffsetX: resolved ? resolved.center.x - pointerWorldX : 0,
          grabOffsetY: resolved ? (-resolved.center.y) - pointerWorldY : 0,
          inverseCtm,
          moved: false
        };
      }
    } else if (connectionNode) {
      gesture = { type: "connection", id: connectionNode.dataset.connectionId };
    } else if (zoneNode) {
      const zoneId = zoneNode.dataset.zoneId;
      const zoneRecord = state.physicalLayout.zones.find((item) => item.id === zoneId);
      if (isPhysicalZoneDraggable(zoneRecord, state.physicalLayout.zones)) {
        const startPoint = clientToViewBox(event.clientX, event.clientY, inverseCtm);
        const pointerWorldX = (startPoint.x - camera.x) / camera.scale;
        const pointerWorldY = (startPoint.y - camera.y) / camera.scale;
        const resolvedZone = resolvePhysicalLayout(state.physicalLayout).zones.find((item) => item.id === zoneId);
        gesture = {
          type: "zone-drag",
          id: zoneId,
          startX: event.clientX,
          startY: event.clientY,
          grabOffsetX: resolvedZone ? resolvedZone.center.x - pointerWorldX : 0,
          grabOffsetY: resolvedZone ? (-resolvedZone.center.y) - pointerWorldY : 0,
          inverseCtm,
          moved: false
        };
      } else {
        gesture = {
          type: "zone",
          id: zoneId,
          isZoneLabel: Boolean(event.target.closest(".plan-zone-label, .special-zone-trigger")),
          startX: event.clientX,
          startY: event.clientY,
          cameraX: camera.x,
          cameraY: camera.y,
          unitsPerPx,
          moved: false
        };
      }
    } else {
      gesture = { type: "pan", startX: event.clientX, startY: event.clientY, cameraX: camera.x, cameraY: camera.y, unitsPerPx, moved: false };
      svg.classList.add("is-panning");
    }
    if (gesture) {
      event.preventDefault();
      try {
        svg.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events in tests may not have an active pointer ID
      }
    }
  });

  svg.addEventListener("pointermove", (event) => {
    if (!gesture) return;
    pendingMoveEvent = { clientX: event.clientX, clientY: event.clientY };
    if (moveRafId === null) {
      moveRafId = window.requestAnimationFrame(() => {
        moveRafId = null;
        if (!pendingMoveEvent) return;
        const latest = pendingMoveEvent;
        pendingMoveEvent = null;
        processMove(latest);
      });
    }
  });

  svg.addEventListener("pointerup", (event) => {
    if (!gesture) return;
    flushPendingMove();
    if (view === "physical") hideLivePhysicalCoords(workspace);
    svg.classList.remove("is-panning");
    if (gesture.type === "placement") {
      if (state.dragTargetZoneId) {
        state.dragTargetZoneId = null;
        renderPhysicalScene(workspace);
      }
      if (!gesture.moved) {
        setCanvasSelection([{ type: "placement", id: gesture.id }]);
        clearSignalTrace({ refit: false });
        renderApp();
      } else {
        setCanvasSelection([{ type: "placement", id: gesture.id }]);
        renderInspector(workspace.querySelector("#inspector"));
        renderPhysicalList(workspace, resolvePhysicalLayout(state.physicalLayout));
        void saveCurrentLayouts({ rerender: false });
      }
    } else if (gesture.type === "device") {
      if (state.dragTargetZoneId) {
        state.dragTargetZoneId = null;
        if (view === "physical") renderPhysicalScene(workspace);
      }
      if (!gesture.moved) {
        setCanvasSelection([{ type: "device", id: gesture.id }]);
        if (view !== "logical" || !isEntityInActiveTrace(gesture.id)) {
          clearSignalTrace({ refit: view === "logical" });
        }
        renderApp();
      } else {
        setCanvasSelection([{ type: "device", id: gesture.id }]);
        if (view === "logical") {
          const grid = workspace.querySelector(".canvas-grid");
          if (grid) grid.classList.toggle("panel-hidden", !state.logicalDetailsOpen);
          const toggle = workspace.querySelector("[data-action='toggle-side-panel']");
          if (toggle) {
            toggle.setAttribute("aria-expanded", String(state.logicalDetailsOpen));
            toggle.textContent = `${state.logicalDetailsOpen ? "Hide" : "Show"} details`;
          }
          renderLogicalScene(workspace);
        }
        renderInspector(workspace.querySelector("#inspector"));
        if (view === "physical") renderPhysicalList(workspace, resolvePhysicalLayout(state.physicalLayout));
        void saveCurrentLayouts({ rerender: false });
      }
    } else if (gesture.type === "passive") {
      if (state.dragTargetZoneId) {
        state.dragTargetZoneId = null;
        renderPhysicalScene(workspace);
      }
      setCanvasSelection([{ type: "passive", id: gesture.id }]);
      if (!gesture.moved) {
        renderApp();
      } else {
        renderInspector(workspace.querySelector("#inspector"));
        void saveCurrentLayouts({ rerender: false });
      }
    } else if (gesture.type === "pan" && !gesture.moved && gesture.commentAnchorOnClick) {
      commentsUi.openCommentComposer(gesture.commentAnchorOnClick);
    } else if (gesture.type === "pan" && !gesture.moved && gesture.selectOnClick) {
      setCanvasSelection([gesture.selectOnClick]);
      if (gesture.selectOnClick.type === "placement") {
        clearSignalTrace({ refit: false });
      } else if (gesture.selectOnClick.type === "device" && (view !== "logical" || !isEntityInActiveTrace(gesture.selectOnClick.id))) {
        clearSignalTrace({ refit: view === "logical" });
      }
      renderApp();
    } else if (gesture.type === "pan" && !gesture.moved && !state.spaceDown && state.selectedCanvasObjects.length > 0) {
      setCanvasSelection([]);
      renderApp();
    } else if (gesture.type === "connection") {
      setCanvasSelection([{ type: "connection", id: gesture.id }]);
      renderApp();
    } else if (gesture.type === "zone-drag") {
      if (state.dragTargetZoneId) {
        state.dragTargetZoneId = null;
        renderPhysicalScene(workspace);
      }
      setCanvasSelection([{ type: "zone", id: gesture.id }]);
      if (!gesture.moved) {
        renderApp();
      } else {
        renderInspector(workspace.querySelector("#inspector"));
        void saveCurrentLayouts({ rerender: false });
      }
    } else if (gesture.type === "zone" && !gesture.moved) {
      const now = Date.now();
      const isDoubleClickLabel = Boolean(
        gesture.isZoneLabel &&
        editorState.available &&
        !commentsUi.isCommentMode() &&
        lastZoneLabelClick.zoneId === gesture.id &&
        now - lastZoneLabelClick.time < 450
      );
      lastZoneLabelClick = gesture.isZoneLabel
        ? { zoneId: isDoubleClickLabel ? null : gesture.id, time: isDoubleClickLabel ? 0 : now }
        : { zoneId: null, time: 0 };
      setCanvasSelection([{ type: "zone", id: gesture.id }]);
      renderApp();
      if (isDoubleClickLabel) {
        showZoneForm(gesture.id);
      }
    } else if (gesture.type === "marquee") {
      removeSelectionMarquee(svg);
      if (gesture.moved) {
        setCanvasSelection(collectCanvasObjects(svg, view, gesture.bounds));
        renderApp();
      } else if (gesture.targetObject) {
        toggleCanvasObject(gesture.targetObject);
        renderApp();
      }
    }
    gesture = null;
  });

  svg.addEventListener("pointercancel", () => {
    if (moveRafId !== null) {
      window.cancelAnimationFrame(moveRafId);
      moveRafId = null;
    }
    pendingMoveEvent = null;
    if (view === "physical") hideLivePhysicalCoords(workspace);
    svg.classList.remove("is-panning");
    removeSelectionMarquee(svg);
    if (state.dragTargetZoneId) {
      state.dragTargetZoneId = null;
      if (view === "physical") renderPhysicalScene(workspace);
    }
    gesture = null;
  });
  svg.addEventListener("keydown", (event) => handleCanvasKeydown(event, view, svg, workspace, dimensions));
  svg.addEventListener("focus", () => svg.classList.add("canvas-focused"));
  svg.addEventListener("blur", () => svg.classList.remove("canvas-focused"));
  updateCamera(svg, view);
}

function updateSelectionMarquee(svg, view, dimensions, gesture, event) {
  const start = pointerToCanvasWorld(gesture.startX, gesture.startY, svg, view, dimensions);
  const end = pointerToCanvasWorld(event.clientX, event.clientY, svg, view, dimensions);
  const bounds = {
    minX: Math.min(start.x, end.x),
    maxX: Math.max(start.x, end.x),
    minY: Math.min(start.y, end.y),
    maxY: Math.max(start.y, end.y)
  };
  const viewport = svg.querySelector("g[id$='viewport']");
  let marquee = viewport.querySelector(":scope > .selection-marquee");
  if (!marquee) {
    marquee = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "rect");
    marquee.setAttribute("class", "selection-marquee");
    viewport.append(marquee);
  }
  marquee.setAttribute("x", bounds.minX);
  marquee.setAttribute("y", bounds.minY);
  marquee.setAttribute("width", Math.max(0.1, bounds.maxX - bounds.minX));
  marquee.setAttribute("height", Math.max(0.1, bounds.maxY - bounds.minY));
  return bounds;
}

function removeSelectionMarquee(svg) {
  svg.querySelector(".selection-marquee")?.remove();
}

function pointerToCanvasWorld(clientX, clientY, svg, view, dimensions) {
  const point = pointerToViewBox({ clientX, clientY }, svg, dimensions);
  const camera = state[`${view}Camera`];
  return {
    x: (point.x - camera.x) / camera.scale,
    y: (point.y - camera.y) / camera.scale
  };
}

function collectCanvasObjects(svg, view, bounds) {
  if (!bounds) return [];
  const inside = (x, y) => x >= bounds.minX && x <= bounds.maxX && y >= bounds.minY && y <= bounds.maxY;
  const objects = [];
  if (view === "logical") {
    for (const node of svg.querySelectorAll(".device-node[data-device-id]")) {
      const id = node.dataset.deviceId;
      const position = state.logicalPositions[id];
      if (position && inside(position.x, position.y)) {
        objects.push({ type: "device", id });
        for (const appBand of node.querySelectorAll(".hosted-app-band[data-device-id]")) {
          objects.push({ type: "device", id: appBand.dataset.deviceId });
        }
      }
    }
    for (const group of svg.querySelectorAll(".wire-group[data-connection-id]")) {
      const path = group.querySelector(".wire");
      if (!path) continue;
      const box = path.getBBox();
      if (box.x <= bounds.maxX && box.x + box.width >= bounds.minX &&
          box.y <= bounds.maxY && box.y + box.height >= bounds.minY) {
        objects.push({ type: "connection", id: group.dataset.connectionId });
      }
    }
    return objects;
  }

  const physical = resolvePhysicalLayout(state.physicalLayout);
  for (const node of svg.querySelectorAll(".physical-marker[data-placement-id]")) {
    const id = node.dataset.placementId;
    const placement = physical.placementsById.get(id);
    if (placement && inside(placement.center.x, -placement.center.y)) objects.push({ type: "placement", id });
  }
  for (const node of svg.querySelectorAll(".passive-object[data-passive-id]")) {
    const id = node.dataset.passiveId;
    const item = physical.passiveObjects.find((candidate) => candidate.id === id);
    if (item && inside(item.center.x, -item.center.y)) objects.push({ type: "passive", id: item.id });
  }
  for (const node of svg.querySelectorAll(".plan-zone[data-zone-id]")) {
    const zoneRecord = physical.zones.find((item) => item.id === node.dataset.zoneId);
    if (zoneRecord && inside(zoneRecord.center.x, -zoneRecord.center.y)) objects.push({ type: "zone", id: zoneRecord.id });
  }
  return objects;
}

function setPhysicalPlacementPosition(placementId, worldX, worldY, { highlightTarget = true } = {}) {
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const placement = getPlacementById(placementId);
  if (!placement) return;
  const containing = findContainingPhysicalZone(physical, worldX, worldY);
  const parent = containing ?? physical.zones.find((zone) => zone.id === placement.parentId);
  if (!parent) return;
  const countInParent = (state.physicalLayout.placements ?? [])
    .filter((item) => (item.id === placementId || item.parentId === parent.id) && isPhysicalFloorPlanDevice(deviceById.get(item.deviceId)))
    .length;
  const radius = getZoneMarkerRadius(parent, countInParent);
  const padX = Math.min(radius, Math.max(0.1, parent.width / 2 - 0.1));
  const padY = Math.min(radius, Math.max(0.1, parent.height / 2 - 0.1));
  const maxX = Math.max(0, Math.floor((parent.width / 2 - padX + 1e-6) * 10) / 10);
  const maxY = Math.max(0, Math.floor((parent.height / 2 - padY + 1e-6) * 10) / 10);
  placement.parentId = parent.id;
  placement.x = clamp(roundToTenth(worldX - parent.center.x), -maxX, maxX);
  placement.y = clamp(roundToTenth(worldY - parent.center.y), -maxY, maxY);
  if (highlightTarget) state.dragTargetZoneId = parent.id;
}

function setPassiveObjectPosition(passiveId, worldX, worldY, { highlightTarget = true } = {}) {
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const item = (state.physicalLayout.passiveObjects ?? []).find((candidate) => candidate.id === passiveId);
  if (!item) return;
  const computed = computePassiveObjectPlacement(physical, passiveId, worldX, worldY);
  if (computed.ok) {
    item.parentId = computed.parentId;
    item.x = computed.x;
    item.y = computed.y;
    if (highlightTarget) state.dragTargetZoneId = computed.parentId;
    return;
  }
  const parent = physical.zones.find((zone) => zone.id === item.parentId);
  if (!parent) return;
  const bounds = getRotatedBounds(item.width, item.height, item.rotation ?? 0);
  const maxX = Math.max(0, Math.floor((parent.width / 2 - bounds.width / 2 + 1e-6) * 10) / 10);
  const maxY = Math.max(0, Math.floor((parent.height / 2 - bounds.height / 2 + 1e-6) * 10) / 10);
  item.x = clamp(roundToTenth(worldX - parent.center.x), -maxX, maxX);
  item.y = clamp(roundToTenth(worldY - parent.center.y), -maxY, maxY);
  if (highlightTarget) state.dragTargetZoneId = parent.id;
}

function setPhysicalZonePosition(zoneId, worldX, worldY, { highlightTarget = true } = {}) {
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const zone = state.physicalLayout.zones.find((candidate) => candidate.id === zoneId);
  if (!isZoneMovable(zone, state.physicalLayout.zones)) return;
  const computed = computeZoneMovePlacement(physical, zoneId, worldX, worldY);
  if (computed.ok) {
    zone.parentId = computed.parentId;
    zone.x = computed.x;
    zone.y = computed.y;
    if (highlightTarget) state.dragTargetZoneId = computed.parentId === "canvas" ? null : computed.parentId;
    return;
  }
  const parent = physical.zones.find((candidate) => candidate.id === zone.parentId);
  if (!parent) return;
  const maxX = Math.max(0, Math.floor((parent.width / 2 - zone.width / 2 + 1e-6) * 10) / 10);
  const maxY = Math.max(0, Math.floor((parent.height / 2 - zone.height / 2 + 1e-6) * 10) / 10);
  zone.x = clamp(roundToTenth(worldX - parent.center.x), -maxX, maxX);
  zone.y = clamp(roundToTenth(worldY - parent.center.y), -maxY, maxY);
  if (highlightTarget) state.dragTargetZoneId = parent.id;
}

function handleCanvasKeydown(event, view, svg, workspace, dimensions) {
  if (event.target.closest("input,select,textarea,button")) return;
  if (view === "physical" && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
    const keyboardTarget = state.selectedPlacementId
      ? { type: "placement", id: state.selectedPlacementId }
      : state.selectedDeviceId
        ? { type: "device", id: state.selectedDeviceId }
        : state.selectedPassiveObjectId
          ? { type: "passive", id: state.selectedPassiveObjectId }
          : state.selectedZoneId
            ? { type: "zone", id: state.selectedZoneId }
            : null;
    openPhysicalContextMenu(event, svg, workspace, keyboardTarget);
    return;
  }
  const step = event.shiftKey ? 5 : 1;
  const camera = state[`${view}Camera`];
  if (event.key === " ") {
    state.spaceDown = true;
    event.preventDefault();
    return;
  }
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
    event.preventDefault();
    const canArrowMove = view === "logical"
      ? state.moveNode && Boolean(state.selectedDeviceId)
      : state.physicalMoveUnlocked && Boolean(state.selectedDeviceId || state.selectedPassiveObjectId || state.selectedZoneId);
    if (canArrowMove) {
      moveSelectedNode(view, event.key, step);
      view === "logical" ? renderLogicalScene(workspace) : renderPhysicalScene(workspace);
      renderInspector(workspace.querySelector("#inspector"));
      scheduleLayoutSave(500);
    } else {
      const multiplier = event.shiftKey ? 2.5 : 1;
      const panX = Math.max(1, dimensions.width * 0.06) * multiplier;
      const panY = Math.max(1, dimensions.height * 0.06) * multiplier;
      camera.x += event.key === "ArrowLeft" ? panX : event.key === "ArrowRight" ? -panX : 0;
      camera.y += event.key === "ArrowUp" ? panY : event.key === "ArrowDown" ? -panY : 0;
      updateCamera(svg, view);
    }
  }
}

function moveSelectedNode(view, key, step) {
  const horizontal = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
  const vertical = key === "ArrowUp" ? step : key === "ArrowDown" ? -step : 0;
  if (view === "logical") {
    const unitId = getLogicalHostUnitId(state.selectedDeviceId);
    const position = state.logicalPositions[unitId];
    if (!position) return;
    setLogicalUnitPosition(
      unitId,
      state.logicalFlowDirection === "left-to-right"
        ? { x: position.x, y: position.y - vertical * 20 }
        : { x: position.x + horizontal * 20, y: position.y }
    );
    return;
  }
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const delta = step === 5 ? 2 : 0.5;
  if (state.selectedPassiveObjectId) {
    const resolvedPassive = physical.passiveObjects.find((item) => item.id === state.selectedPassiveObjectId);
    if (!resolvedPassive) return;
    setPassiveObjectPosition(
      state.selectedPassiveObjectId,
      resolvedPassive.center.x + Math.sign(horizontal) * delta,
      resolvedPassive.center.y + Math.sign(vertical) * delta,
      { highlightTarget: false }
    );
    return;
  }
  if (state.selectedZoneId) {
    const resolvedZone = physical.zones.find((item) => item.id === state.selectedZoneId);
    if (!isZoneMovable(resolvedZone, state.physicalLayout.zones)) return;
    setPhysicalZonePosition(
      state.selectedZoneId,
      resolvedZone.center.x + Math.sign(horizontal) * delta,
      resolvedZone.center.y + Math.sign(vertical) * delta,
      { highlightTarget: false }
    );
    return;
  }
  const targetPlacementId = state.selectedPlacementId
    ?? (state.selectedDeviceId && getPlacementsForDevice(state.selectedDeviceId).length === 1
      ? getPlacementsForDevice(state.selectedDeviceId)[0].id
      : null);
  const resolved = targetPlacementId ? physical.placementsById.get(targetPlacementId) : null;
  if (!resolved) return;
  const nextWorldX = resolved.center.x + Math.sign(horizontal) * delta;
  const nextWorldY = resolved.center.y + Math.sign(vertical) * delta;
  setPhysicalPlacementPosition(targetPlacementId, nextWorldX, nextWorldY, { highlightTarget: false });
}

function updateCamera(svg, view) {
  const camera = state[`${view}Camera`];
  const viewport = svg.querySelector("g");
  if (viewport) viewport.setAttribute("transform", cameraTransform(camera));
  const readout = app.querySelector(".zoom-readout");
  if (readout && state.page === view) readout.textContent = `${Math.round(camera.scale * 100)}%`;
}

function cameraTransform(camera) {
  return `translate(${camera.x} ${camera.y}) scale(${camera.scale})`;
}

function zoomCanvas(view, direction) {
  const camera = state[`${view}Camera`];
  if (direction === "reset") {
    camera.x = 0;
    camera.y = 0;
    camera.scale = 1;
  } else {
    const factor = direction === "in" ? 1.2 : 1 / 1.2;
    const dimensions = getCanvasDimensions(view);
    zoomAt(
      view,
      dimensions.minX + dimensions.width / 2,
      dimensions.minY + dimensions.height / 2,
      factor
    );
  }
  const svg = document.querySelector(`#${view}-svg`);
  if (svg) updateCamera(svg, view);
}

function zoomAt(view, anchorX, anchorY, factor) {
  const camera = state[`${view}Camera`];
  const maxScale = view === "physical" ? 8 : 4;
  const nextScale = Math.min(maxScale, Math.max(0.35, camera.scale * factor));
  const worldX = (anchorX - camera.x) / camera.scale;
  const worldY = (anchorY - camera.y) / camera.scale;
  camera.scale = nextScale;
  camera.x = anchorX - worldX * nextScale;
  camera.y = anchorY - worldY * nextScale;
  const svg = document.querySelector(`#${view}-svg`);
  if (svg) updateCamera(svg, view);
}

function zoomToPhysicalZone(zone) {
  const svg = document.querySelector("#physical-svg");
  state.lastZoomedZone = zone ?? "all";
  if (!zone || zone === "all") {
    resetCamera("physical");
    return;
  }
  if (!svg) return;
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const parentIdsWithChildren = new Set(physical.zones.map((item) => item.parentId));
  const matchingZones = physical.zones.filter((item) =>
    item.zone === zone && !(item.parentId === "canvas" && parentIdsWithChildren.has(item.id))
  );
  const matchingZoneIds = new Set(matchingZones.map((item) => item.id));
  const matchingPlacements = physical.resolvedPlacements.filter((placement) =>
    deviceById.get(placement.deviceId)?.zone === zone || matchingZoneIds.has(placement.parentId)
  );

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const item of matchingZones) {
    const rx = item.center.x;
    const ry = -item.center.y;
    minX = Math.min(minX, rx - item.width / 2);
    maxX = Math.max(maxX, rx + item.width / 2);
    minY = Math.min(minY, ry - item.height / 2);
    maxY = Math.max(maxY, ry + item.height / 2);
  }
  for (const placement of matchingPlacements) {
    const px = placement.center.x;
    const py = -placement.center.y;
    minX = Math.min(minX, px - 1.2);
    maxX = Math.max(maxX, px + 1.2);
    minY = Math.min(minY, py - 1.2);
    maxY = Math.max(maxY, py + 1.2);
  }

  if (!Number.isFinite(minX)) {
    resetCamera("physical");
    return;
  }

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  // Ensure single-marker zones (e.g. Streaming Booth) keep a comfortable minimum framing box
  const contentWidth = Math.max(maxX - minX, 7);
  const contentHeight = Math.max(maxY - minY, 4.5);

  const dims = getPhysicalDimensions();
  const rect = svg.getBoundingClientRect();
  const pxPerUnit = rect.width > 0 && rect.height > 0
    ? Math.min(rect.width / dims.width, rect.height / dims.height)
    : 1;
  const visibleWidth = rect.width > 0 ? rect.width / pxPerUnit : dims.width;
  const visibleHeight = rect.height > 0 ? rect.height / pxPerUnit : dims.height;

  // Fill up to 2/3 of the viewport with the selected zone so ~1/3 shows surrounding context,
  // while capping auto-zoom so small zones (e.g. Front Rack, AV bench) keep surrounding room context and full labels visible.
  const targetFraction = 2 / 3;
  const scale = clamp(
    Math.min(
      (visibleWidth * targetFraction) / contentWidth,
      (visibleHeight * targetFraction) / contentHeight
    ),
    0.35,
    4.2
  );

  const camera = state.physicalCamera;
  camera.scale = scale;
  camera.x = (dims.minX + dims.width / 2) - centerX * scale;
  camera.y = (dims.minY + dims.height / 2) - centerY * scale;
  updateCamera(svg, "physical");
}

function resetCamera(view) {
  const camera = state[`${view}Camera`];
  camera.x = 0;
  camera.y = 0;
  camera.scale = 1;
  const svg = document.querySelector(`#${view}-svg`);
  if (svg) updateCamera(svg, view);
}

function isLogicalCameraAtFit() {
  const fitted = state.logicalFittedCamera;
  const camera = state.logicalCamera;
  return Boolean(fitted) && fitted.x === camera.x && fitted.y === camera.y && fitted.scale === camera.scale;
}

function fitCanvas(view) {
  const svg = document.querySelector(`#${view}-svg`);
  if (!svg) return;
  const camera = state[`${view}Camera`];
  const dimensions = getCanvasDimensions(view);
  const isTracingLogical = view === "logical" && state.traceConnectionIds.size > 0;
  let bounds;
  if (view === "logical") {
    const connections = getVisibleConnections();
    const ids = new Set(connections.flatMap((connection) => [
      endpointDeviceId(connection.from), endpointDeviceId(connection.to)
    ]));
    for (const endpoint of setup.softwareEndpoints) {
      if (ids.has(endpoint.id) && endpoint.hostDeviceId) ids.add(endpoint.hostDeviceId);
    }
    const hostedAppsByHost = getLogicalHostedAppsMap(ids);
    const enclosedAppIds = new Set([...hostedAppsByHost.values()].flat().map((app) => app.id));
    const visibleNodes = getLogicalEntities(setup)
      .filter((entity) => ids.has(entity.id) && !enclosedAppIds.has(entity.id))
      .map((entity) => ({
        entity,
        point: state.logicalPositions[entity.id],
        box: getLogicalNodeBox(entity, hostedAppsByHost.get(entity.id)?.length ?? 0)
      }))
      .filter(({ point }) => Boolean(point));
    if (!visibleNodes.length) return resetCamera(view);
    const edgeMidpoints = isTracingLogical
      ? connections.map((connection) => lastLogicalEdgeMidpoints.get(connection.id)).filter(Boolean)
      : [];
    bounds = computeLogicalFitBounds({
      visibleNodes,
      flowDirection: state.logicalFlowDirection,
      includeLaneHeaderMargin: !isTracingLogical,
      laneHeaderMargin: LOGICAL_LANE_HEADER_MARGIN,
      edgeMidpoints
    });
    if (!bounds) return resetCamera(view);
  } else {
    bounds = {
      minX: dimensions.minX,
      maxX: dimensions.minX + dimensions.width,
      minY: dimensions.minY,
      maxY: dimensions.minY + dimensions.height
    };
  }

  const rect = svg.getBoundingClientRect();
  const pxPerUnit = rect.width > 0 && rect.height > 0
    ? Math.min(rect.width / dimensions.width, rect.height / dimensions.height)
    : 1;
  const visibleWidth = rect.width > 0 && pxPerUnit > 0 ? rect.width / pxPerUnit : dimensions.width;
  const visibleHeight = rect.height > 0 && pxPerUnit > 0 ? rect.height / pxPerUnit : dimensions.height;
  const paddingRatio = view === "physical" ? 0 : isTracingLogical ? 0.045 : 0.012;
  const paddingX = visibleWidth * paddingRatio;
  const paddingY = visibleHeight * paddingRatio;
  const contentWidth = Math.max(1, bounds.maxX - bounds.minX);
  const contentHeight = Math.max(1, bounds.maxY - bounds.minY);
  const maxFitScale = isTracingLogical ? 2.4 : 4;
  const scale = Math.min(
    (visibleWidth - paddingX * 2) / contentWidth,
    (visibleHeight - paddingY * 2) / contentHeight,
    maxFitScale
  );
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  camera.scale = Math.max(0.35, scale);
  camera.x = dimensions.minX + dimensions.width / 2 - centerX * camera.scale;
  camera.y = dimensions.minY + dimensions.height / 2 - centerY * camera.scale;
  if (view === "logical") state.logicalFittedCamera = { ...camera };
  if (view === "network") state.networkFittedCamera = { ...camera };
  updateCamera(svg, view);
}

function pointerToViewBox(event, svg, dimensions) {
  const point = svg.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  const local = point.matrixTransform(svg.getScreenCTM().inverse());
  return {
    x: local.x,
    y: local.y
  };
}

function protocolLegend(connections, hasHostingRelations = false, hasBackwardLoop = false, visibleIds = new Set()) {
  const protocols = [...new Set(connections.map((connection) => connection.protocol))];
  const swatch = (cls) => `<svg class="protocol-swatch" width="26" height="10" viewBox="0 0 26 10" aria-hidden="true"><line x1="1" y1="5" x2="25" y2="5" class="${cls}" /></svg>`;
  const items = protocols.map((protocol) =>
    `<span class="legend-item">${swatch(`wire legend-wire ${protocolClass(protocol)}`)}${escapeHtml(protocol)}</span>`
  );
  if (hasBackwardLoop) items.push(`<span class="legend-item">${swatch("wire legend-wire dante loop-wire")}Signal loop return</span>`);
  if (hasHostingRelations) items.push(`<span class="legend-item">${swatch("hosting-link")}Runs on · not a signal</span>`);
  const transportDevices = [...new Set(connections.map((connection) => connection.viaDeviceId).filter(Boolean))]
    .filter((id) => !visibleIds.has(id))
    .map((id) => deviceById.get(id))
    .filter((device) => device && device.category !== "converter");
  for (const device of transportDevices) {
    items.push(`<span class="legend-item legend-transport"><span class="transport-badge-dot" aria-hidden="true"></span>IP transport: <button type="button" class="legend-transport-link" data-jump-physical-device="${escapeHtml(device.id)}">${escapeHtml(device.name)} ↗</button></span>`);
  }
  return items.join("");
}

function cubicMidpoint(x0, y0, cx1, cy1, cx2, cy2, x1, y1) {
  return {
    labelX: 0.125 * (x0 + x1) + 0.375 * (cx1 + cx2),
    labelY: 0.125 * (y0 + y1) + 0.375 * (cy1 + cy2)
  };
}

function connectionPath(
  source,
  destination,
  sourceId,
  destinationId,
  isLoop = false,
  flowDirection = "left-to-right",
  parallelIndex = 0,
  parallelCount = 1,
  routingContext = null
) {
  const hostedAppsByHost = routingContext?.hostedAppsByHost ?? null;
  const topLevelEntities = routingContext?.topLevelEntities ?? [];
  const connection = routingContext?.connection ?? null;
  const srcFrame = hostedAppsByHost
    ? getLogicalEntityFrame(sourceId, hostedAppsByHost)
    : (() => {
        const size = getLogicalNodeBox(entityById.get(sourceId), 0);
        return {
          x: source.x, y: source.y, unitX: source.x, unitY: source.y,
          width: size.width, height: size.height, unitWidth: size.width, unitHeight: size.height,
          topEdge: source.y - size.height / 2, bottomEdge: source.y + size.height / 2,
          unitTopEdge: source.y - size.height / 2, unitBottomEdge: source.y + size.height / 2,
          leftEdge: source.x - size.width / 2, rightEdge: source.x + size.width / 2,
          unitId: sourceId, isInsetApp: false
        };
      })();
  const dstFrame = hostedAppsByHost
    ? getLogicalEntityFrame(destinationId, hostedAppsByHost)
    : (() => {
        const size = getLogicalNodeBox(entityById.get(destinationId), 0);
        return {
          x: destination.x, y: destination.y, unitX: destination.x, unitY: destination.y,
          width: size.width, height: size.height, unitWidth: size.width, unitHeight: size.height,
          topEdge: destination.y - size.height / 2, bottomEdge: destination.y + size.height / 2,
          unitTopEdge: destination.y - size.height / 2, unitBottomEdge: destination.y + size.height / 2,
          leftEdge: destination.x - size.width / 2, rightEdge: destination.x + size.width / 2,
          unitId: destinationId, isInsetApp: false
        };
      })();

  const srcHostEntity = entityById.get(srcFrame.unitId);
  const dstHostEntity = entityById.get(dstFrame.unitId);
  const srcAnchor = resolveHubEndpointAnchor(
    srcHostEntity,
    hostedAppsByHost?.get(srcFrame.unitId) ?? [],
    { x: srcFrame.unitX, y: srcFrame.unitY },
    connection?.from,
    flowDirection
  );
  const dstAnchor = resolveHubEndpointAnchor(
    dstHostEntity,
    hostedAppsByHost?.get(dstFrame.unitId) ?? [],
    { x: dstFrame.unitX, y: dstFrame.unitY },
    connection?.to,
    flowDirection
  );

  const slot = parallelIndex - (parallelCount - 1) / 2;
  const isSameUnit = srcFrame.unitId === dstFrame.unitId;
  const isBackwardLoop = isLoop && (
    isSameUnit ||
    (flowDirection === "top-to-bottom" ? srcFrame.unitY >= dstFrame.unitY : srcFrame.unitX >= dstFrame.unitX)
  );

  if (
    flowDirection === "left-to-right" &&
    !isSameUnit &&
    srcAnchor &&
    dstAnchor &&
    ((srcAnchor.side === "bottom" && dstAnchor.side === "top" && dstFrame.unitY > srcFrame.unitY) ||
      (srcAnchor.side === "top" && dstAnchor.side === "bottom" && dstFrame.unitY < srcFrame.unitY))
  ) {
    const xSpread = parallelCount > 1 ? slot * 14 : 0;
    const startX = srcAnchor.x + xSpread;
    const endX = dstAnchor.x + xSpread;
    const startY = srcAnchor.y;
    const endY = dstAnchor.y;
    const t = parallelCount > 1 ? 0.5 + (slot / parallelCount) * 0.42 : 0.5;
    if (Math.abs(startX - endX) < 1) {
      return {
        d: `M${startX} ${startY} L${endX} ${endY}`,
        labelX: startX,
        labelY: startY + (endY - startY) * t,
        isBackwardLoop: false
      };
    }
    const midY = (startY + endY) / 2;
    const d = `M${startX} ${startY} C${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`;
    return {
      d,
      ...cubicMidpoint(startX, startY, startX, midY, endX, midY, endX, endY),
      isBackwardLoop: false
    };
  }

  if (isBackwardLoop) {
    if (isSameUnit) {
      const startX = srcFrame.rightEdge;
      const loopX = startX + 74 + Math.abs(slot) * 20;
      const d = `M${startX} ${srcFrame.y - 14} C${loopX} ${srcFrame.y - 78}, ${loopX} ${srcFrame.y + 78}, ${startX} ${srcFrame.y + 14}`;
      return { d, labelX: loopX - 10, labelY: srcFrame.y, isBackwardLoop: true };
    }
    if (flowDirection === "top-to-bottom") {
      if (Math.abs(srcFrame.unitY - dstFrame.unitY) < Math.max(srcFrame.unitHeight, dstFrame.unitHeight)) {
        const minX = Math.min(srcFrame.unitX, dstFrame.unitX);
        const maxX = Math.max(srcFrame.unitX, dstFrame.unitX);
        const corridorBlocked = topLevelEntities.some((entity) => {
          if (entity.id === srcFrame.unitId || entity.id === dstFrame.unitId) return false;
          const pos = state.logicalPositions[entity.id];
          return pos && Math.abs(pos.y - srcFrame.unitY) < 90 && pos.x > minX + 10 && pos.x < maxX - 10;
        });
        if (!corridorBlocked && maxX - minX > (srcFrame.unitWidth + dstFrame.unitWidth) / 2 + 24) {
          const dir = dstFrame.unitX >= srcFrame.unitX ? 1 : -1;
          const startX = dir > 0 ? srcFrame.rightEdge : srcFrame.leftEdge;
          const endX = dir > 0 ? dstFrame.leftEdge : dstFrame.rightEdge;
          const baseY = (srcFrame.unitY + dstFrame.unitY) / 2 + (dir > 0 ? -18 : 22);
          const laneY = baseY + slot * 13;
          const d = `M${startX} ${laneY} L${endX} ${laneY}`;
          const t = parallelCount > 1 ? 0.5 + (slot / parallelCount) * 0.42 : 0.5;
          return { d, labelX: startX + (endX - startX) * t, labelY: laneY, isBackwardLoop: false };
        }
        const side = srcFrame.unitX > dstFrame.unitX ? -1 : 1;
        const startY = side < 0 ? srcFrame.unitTopEdge : srcFrame.unitBottomEdge;
        const endY = side < 0 ? dstFrame.unitTopEdge : dstFrame.unitBottomEdge;
        const laneOffset = 46 + parallelIndex * 18;
        const laneY = side < 0 ? Math.min(startY, endY) - laneOffset : Math.max(startY, endY) + laneOffset;
        const xOffset = slot * 14;
        const d = `M${srcFrame.unitX + xOffset} ${startY} C${srcFrame.unitX + xOffset} ${laneY}, ${dstFrame.unitX + xOffset} ${laneY}, ${dstFrame.unitX + xOffset} ${endY}`;
        return { d, ...cubicMidpoint(srcFrame.unitX + xOffset, startY, srcFrame.unitX + xOffset, laneY, dstFrame.unitX + xOffset, laneY, dstFrame.unitX + xOffset, endY), isBackwardLoop: true };
      }
      const routeLeft = Math.min(srcFrame.unitX, dstFrame.unitX) <= 450;
      const startX = routeLeft ? srcFrame.leftEdge : srcFrame.rightEdge;
      const endX = routeLeft ? dstFrame.leftEdge : dstFrame.rightEdge;
      const laneOffset = 68 + parallelIndex * 24;
      const laneX = routeLeft ? Math.min(startX, endX) - laneOffset : Math.max(startX, endX) + laneOffset;
      const yOffset = slot * 12;
      const d = `M${startX} ${srcFrame.y + yOffset} C${laneX} ${srcFrame.y + yOffset}, ${laneX} ${dstFrame.y + yOffset}, ${endX} ${dstFrame.y + yOffset}`;
      return { d, ...cubicMidpoint(startX, srcFrame.y + yOffset, laneX, srcFrame.y + yOffset, laneX, dstFrame.y + yOffset, endX, dstFrame.y + yOffset), isBackwardLoop: true };
    }
    if (Math.abs(srcFrame.unitX - dstFrame.unitX) < Math.max(srcFrame.unitWidth, dstFrame.unitWidth)) {
      const minY = Math.min(srcFrame.unitY, dstFrame.unitY);
      const maxY = Math.max(srcFrame.unitY, dstFrame.unitY);
      const corridorBlocked = topLevelEntities.some((entity) => {
        if (entity.id === srcFrame.unitId || entity.id === dstFrame.unitId) return false;
        const pos = state.logicalPositions[entity.id];
        return pos && Math.abs(pos.x - srcFrame.unitX) < 120 && pos.y > minY + 10 && pos.y < maxY - 10;
      });
      if (!corridorBlocked && maxY - minY > (srcFrame.unitHeight + dstFrame.unitHeight) / 2 + 24) {
        const goingDown = dstFrame.unitY >= srcFrame.unitY;
        const startY = goingDown ? srcFrame.unitBottomEdge : srcFrame.unitTopEdge;
        const endY = goingDown ? dstFrame.unitTopEdge : (dstFrame.isInsetApp ? dstFrame.bottomEdge : dstFrame.unitBottomEdge);
        const baseX = (srcFrame.unitX + dstFrame.unitX) / 2 + (goingDown ? -26 : 26);
        const laneX = baseX + slot * 14;
        const d = `M${laneX} ${startY} L${laneX} ${endY}`;
        const t = parallelCount > 1 ? 0.5 + (slot / parallelCount) * 0.42 : 0.5;
        return { d, labelX: laneX, labelY: startY + (endY - startY) * t, isBackwardLoop: false };
      }
      const side = srcFrame.unitY > dstFrame.unitY ? -1 : 1;
      const startX = side < 0 ? srcFrame.leftEdge : srcFrame.rightEdge;
      const endX = side < 0 ? dstFrame.leftEdge : dstFrame.rightEdge;
      const laneOffset = 48 + parallelIndex * 18;
      const laneX = side < 0 ? Math.min(startX, endX) - laneOffset : Math.max(startX, endX) + laneOffset;
      const yOffset = slot * 12;
      const d = `M${startX} ${srcFrame.y + yOffset} C${laneX} ${srcFrame.y + yOffset}, ${laneX} ${dstFrame.y + yOffset}, ${endX} ${dstFrame.y + yOffset}`;
      return { d, ...cubicMidpoint(startX, srcFrame.y + yOffset, laneX, srcFrame.y + yOffset, laneX, dstFrame.y + yOffset, endX, dstFrame.y + yOffset), isBackwardLoop: true };
    }
    const routeAbove = Math.min(srcFrame.unitY, dstFrame.unitY) <= 450;
    const startY = routeAbove ? srcFrame.unitTopEdge : srcFrame.unitBottomEdge;
    const endY = routeAbove ? dstFrame.unitTopEdge : dstFrame.unitBottomEdge;
    const laneOffset = 68 + parallelIndex * 24;
    const laneY = routeAbove ? Math.min(startY, endY) - laneOffset : Math.max(startY, endY) + laneOffset;
    const xOffset = slot * 16;
    const d = `M${srcFrame.unitX + xOffset} ${startY} C${srcFrame.unitX + xOffset} ${laneY}, ${dstFrame.unitX + xOffset} ${laneY}, ${dstFrame.unitX + xOffset} ${endY}`;
    return { d, ...cubicMidpoint(srcFrame.unitX + xOffset, startY, srcFrame.unitX + xOffset, laneY, dstFrame.unitX + xOffset, laneY, dstFrame.unitX + xOffset, endY), isBackwardLoop: true };
  }

  if (flowDirection === "top-to-bottom") {
    if (Math.abs(dstFrame.unitY - srcFrame.unitY) < (srcFrame.unitHeight + dstFrame.unitHeight) / 2) {
      const direction = dstFrame.unitX >= srcFrame.unitX ? 1 : -1;
      const startX = direction > 0 ? srcFrame.rightEdge : srcFrame.leftEdge;
      const endX = direction > 0 ? dstFrame.leftEdge : dstFrame.rightEdge;
      const ySpread = parallelCount > 1 ? slot * Math.min(11, 44 / (parallelCount - 1)) : 0;
      const startY = srcFrame.y + (srcFrame.height > 30 ? ySpread : 0);
      const endY = dstFrame.y + (dstFrame.height > 30 ? ySpread : 0);
      const bend = Math.max(35, Math.abs(endX - startX) * 0.35);
      const cY1 = startY + slot * 14;
      const cY2 = endY + slot * 14;
      const d = `M${startX} ${startY} C${startX + bend * direction} ${cY1}, ${endX - bend * direction} ${cY2}, ${endX} ${endY}`;
      return { d, ...cubicMidpoint(startX, startY, startX + bend * direction, cY1, endX - bend * direction, cY2, endX, endY), isBackwardLoop: false };
    }
    const direction = dstFrame.unitY >= srcFrame.unitY ? 1 : -1;
    const startY = direction > 0 ? (srcFrame.isInsetApp ? srcFrame.bottomEdge : srcFrame.unitBottomEdge) : srcFrame.unitTopEdge;
    const endY = direction > 0 ? dstFrame.unitTopEdge : (dstFrame.isInsetApp ? dstFrame.bottomEdge : dstFrame.unitBottomEdge);
    const xSpread = parallelCount > 1 ? slot * Math.min(22, 130 / (parallelCount - 1)) : 0;
    const startX = srcFrame.unitX + (srcFrame.width > 30 ? xSpread : 0);
    const endX = dstFrame.unitX + (dstFrame.width > 30 ? xSpread : 0);
    const bend = Math.max(40, Math.abs(endY - startY) * 0.42);
    const cX1 = startX + slot * 16;
    const cX2 = endX + slot * 16;
    const d = `M${startX} ${startY} C${cX1} ${startY + bend * direction}, ${cX2} ${endY - bend * direction}, ${endX} ${endY}`;
    return { d, ...cubicMidpoint(startX, startY, cX1, startY + bend * direction, cX2, endY - bend * direction, endX, endY), isBackwardLoop: false };
  }

  if (Math.abs(dstFrame.unitX - srcFrame.unitX) < (srcFrame.unitWidth + dstFrame.unitWidth) / 2) {
    const direction = dstFrame.unitY >= srcFrame.unitY ? 1 : -1;
    const startY = direction > 0 ? (srcFrame.isInsetApp ? srcFrame.bottomEdge : srcFrame.unitBottomEdge) : srcFrame.unitTopEdge;
    const endY = direction > 0 ? dstFrame.unitTopEdge : (dstFrame.isInsetApp ? dstFrame.bottomEdge : dstFrame.unitBottomEdge);
    const xSpread = parallelCount > 1 ? slot * Math.min(22, 130 / (parallelCount - 1)) : 0;
    const startX = srcFrame.unitX + (srcFrame.width > 30 ? xSpread : 0);
    const endX = dstFrame.unitX + (dstFrame.width > 30 ? xSpread : 0);
    const bend = Math.max(35, Math.abs(endY - startY) * 0.35);
    const cX1 = startX + slot * 14;
    const cX2 = endX + slot * 14;
    const d = `M${startX} ${startY} C${cX1} ${startY + bend * direction}, ${cX2} ${endY - bend * direction}, ${endX} ${endY}`;
    return { d, ...cubicMidpoint(startX, startY, cX1, startY + bend * direction, cX2, endY - bend * direction, endX, endY), isBackwardLoop: false };
  }
  const direction = dstFrame.unitX >= srcFrame.unitX ? 1 : -1;
  const useSrcAnchor = srcAnchor && (srcAnchor.side === "left" || srcAnchor.side === "right");
  const useDstAnchor = dstAnchor && (dstAnchor.side === "left" || dstAnchor.side === "right");
  const startX = useSrcAnchor ? srcAnchor.x : (direction > 0 ? srcFrame.rightEdge : srcFrame.leftEdge);
  const endX = useDstAnchor ? dstAnchor.x : (direction > 0 ? dstFrame.leftEdge : dstFrame.rightEdge);
  const maxParallelSpan = (useSrcAnchor || useDstAnchor) ? 22 : 56;
  const ySpread = parallelCount > 1 ? slot * Math.min(11, maxParallelSpan / (parallelCount - 1)) : 0;
  const startY = useSrcAnchor ? srcAnchor.y + ySpread : srcFrame.y + (srcFrame.height > 30 ? ySpread : 0);
  const endY = useDstAnchor ? dstAnchor.y + ySpread : dstFrame.y + (dstFrame.height > 30 ? ySpread : 0);
  const bend = Math.max(40, Math.abs(endX - startX) * 0.42);
  const cY1 = startY + slot * 10;
  const cY2 = endY + slot * 10;
  const d = `M${startX} ${startY} C${startX + bend * direction} ${cY1}, ${endX - bend * direction} ${cY2}, ${endX} ${endY}`;
  const mid = cubicMidpoint(startX, startY, startX + bend * direction, cY1, endX - bend * direction, cY2, endX, endY);
  const centerY = (startY + endY) / 2;
  const labelY = parallelCount > 1 ? centerY + slot * 26 : mid.labelY;
  return { d, labelX: mid.labelX, labelY, centerY, isBackwardLoop: false };
}

function physicalShortLabel(device) {
  const labels = {
    stage_laptop: "LAP",
    yamaha_tio: "TIO",
    hdmi_to_sdi_converter: "SDI",
    sdi_to_hdmi_converters: "SDI",
    propresenter_pc: "PP",
    blackmagic_switcher: "SW",
    camera_switcher: "V1HD",
    camera_controller: "PTZ",
    sanctuary_cameras: "CAM",
    sanctuary_lan: "LAN",
    sanctuary_tvs: "TV",
    stage_display_tv: "STV",
    yamaha_tf1: "TF1",
    dante_dynamic_mics: "DYN",
    dante_condenser_mics: "CND",
    dante_guitars: "GTR",
    direct_mics: "DIR",
    wireless_mics: "WLM",
    wireless_receivers: "RX",
    monitor_amp: "AMP1",
    rear_side_amp: "AMP2",
    furman_power: "PWR",
    speakers_switch: "SSW",
    main_speakers: "MAIN",
    rear_speakers: "REAR",
    backhall_speakers: "HALL",
    entrance_hall_speakers: "FOY",
    stage_monitors: "MON",
    obs_pc: "OBS"
  };
  return labels[device.id] ?? device.id.slice(0, 4).toUpperCase();
}

function endpointDeviceId(endpoint) {
  return endpoint.slice(0, endpoint.lastIndexOf("."));
}

function endpointPortId(endpoint) {
  return endpoint.slice(endpoint.lastIndexOf(".") + 1);
}

function formatEndpointDisplay(endpoint) {
  const entityId = endpointDeviceId(endpoint);
  const portId = endpointPortId(endpoint);
  const entity = entityById.get(entityId);
  const port = entity?.ports.find((candidate) => candidate.id === portId);
  if (!entity) return endpoint;
  return `${entity.name} · ${port?.label ?? portId}`;
}

function shortConverterProtocol(protocol) {
  const raw = String(protocol ?? "").trim();
  const ipMatch = raw.match(/^IP \((.+)\)$/i);
  const label = ipMatch ? ipMatch[1] : raw;
  if (/^ndi\b/i.test(label)) return "NDI";
  if (/^dante\b/i.test(label)) return "Dante";
  if (/^analog\b/i.test(label)) return "Analog";
  if (/^usb\b/i.test(label)) return "USB";
  return label;
}

function converterConversionTag(device) {
  const inputs = [...new Set((device.ports ?? [])
    .filter((port) => port.direction === "input")
    .map((port) => shortConverterProtocol(port.protocol))
    .filter(Boolean))];
  const outputs = [...new Set((device.ports ?? [])
    .filter((port) => port.direction === "output")
    .map((port) => shortConverterProtocol(port.protocol))
    .filter(Boolean))];
  if (inputs.length && outputs.length) {
    return `${inputs.join("/")} → ${outputs.join("/")}`;
  }
  return truncate(device.name, 16);
}

function shortConnectionLabel(connection) {
  const toEntity = entityById.get(endpointDeviceId(connection.to));
  const toPort = toEntity?.ports.find((port) => port.id === endpointPortId(connection.to));
  const fromEntity = entityById.get(endpointDeviceId(connection.from));
  const fromPort = fromEntity?.ports.find((port) => port.id === endpointPortId(connection.from));
  const channel = toPort?.channel ?? fromPort?.channel;
  const proto = connection.protocol.replace(/^IP \((.+)\)$/, "$1");
  return channel ? truncate(`${proto} · ${channel}`, 24) : truncate(proto, 20);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function protocolClass(protocol) {
  const normalized = protocol.toLowerCase();
  if (normalized.includes("ndi")) return "ndi";
  if (normalized.includes("dante")) return "dante";
  if (normalized.includes("sdi")) return "sdi";
  if (normalized.includes("hdmi")) return "hdmi";
  if (normalized.includes("usb")) return "usb";
  if (normalized.includes("rf") || normalized.includes("wireless")) return "rf";
  if (normalized.includes("analog") || normalized.includes("speaker")) return "analog";
  if (normalized.includes("rtmp")) return "rtmp";
  if (normalized.includes("serial")) return "serial";
  return "other";
}

function titleCase(value) {
  const formatted = String(value ?? "").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  return formatted === "Ip" ? "IP" : formatted;
}

function sortGlyph(field) {
  return state.inventorySort.field === field ? (state.inventorySort.direction === 1 ? "↑" : "↓") : "↕";
}

function compareValues(a, b) {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

function truncate(value, limit) {
  const text = String(value ?? "");
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function safeClass(value) {
  return String(value ?? "").replace(/[^a-z0-9_-]/gi, "-").toLowerCase();
}

function roundToTenth(value) {
  return Math.round(value * 10) / 10;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function getNetworkDimensions() {
  const { width, height } = bundledNetworkLayout.canvas;
  return { minX: -LOGICAL_LANE_HEADER_MARGIN, minY: 0, width: width + LOGICAL_LANE_HEADER_MARGIN, height };
}

function isNetworkCameraAtFit() {
  const fitted = state.networkFittedCamera;
  const camera = state.networkCamera;
  return !fitted || (fitted.x === camera.x && fitted.y === camera.y && fitted.scale === camera.scale);
}

function getNetworkModel() {
  return buildNetworkModel(bundledNetworkLayout, entityById, state.networkTraffic);
}

function getNetworkAnchor({ nodeId = null, linkId = null }) {
  const model = getNetworkModel();
  if (linkId) {
    const link = model.allLinks.find((item) => item.id === linkId);
    return { view: "network", targetType: "connection", targetId: linkId, snapshot: `${link.fromNode.name} → ${link.toNode.name}` };
  }
  return { view: "network", targetType: "device", targetId: nodeId, snapshot: model.nodesById.get(nodeId).name };
}

// Accepts a comment-style target, or null to clear.
function selectNetworkItem(target) {
  state.selectedNetworkLinkId = target?.targetType === "connection" ? target.targetId : null;
  state.selectedNetworkNodeId = target && target.targetType !== "connection" ? target.targetId : null;
  state.networkDetailsOpen = Boolean(target);
  renderApp();
}

function appendNetworkPins(model = getNetworkModel()) {
  commentsUi.appendPinsToSvg(app.querySelector("#network-viewport"), "network", {
    targetKeys: new Set([
      ...model.nodes.map((node) => `device:${node.id}`),
      ...model.links.map((link) => `connection:${link.id}`)
    ])
  });
}

function renderNetwork(workspace) {
  const layout = bundledNetworkLayout;
  const model = getNetworkModel();
  const detailsOpen = state.networkDetailsOpen;
  const dimensions = getNetworkDimensions();
  const wasAtFit = isNetworkCameraAtFit();
  const checked = model.verifiedCount === model.links.length
    ? "Checked on site"
    : `Provisional, ${model.verifiedCount} of ${model.links.length} checked on site`;
  workspace.innerHTML = `
    <section class="canvas-toolbar logical-toolbar">
      <div class="toolbar-filters">
        <div class="domain-filter-group" role="group" aria-label="Network traffic">
          <span class="domain-group-label">Traffic</span>
          <div class="domain-toggle-pills">
            ${layout.trafficTypes.map((type) => `
              <label class="domain-toggle domain-${type.pill} ${state.networkTraffic.has(type.id) ? "active" : ""}">
                <input type="checkbox" id="network-traffic-${type.id}" name="networkTrafficFilter" value="${type.id}" data-net-traffic ${state.networkTraffic.has(type.id) ? "checked" : ""}>
                <span>${escapeHtml(type.label)}</span>
              </label>
            `).join("")}
          </div>
        </div>
      </div>
      <div class="canvas-actions">
        <button type="button" class="secondary-button" data-action="toggle-side-panel" aria-controls="inspector" aria-expanded="${detailsOpen}">${detailsOpen ? "Hide" : "Show"} details</button>
      </div>
    </section>
    <div class="content-grid canvas-grid ${detailsOpen ? "" : "panel-hidden"}">
      <section class="surface canvas-surface">
        <div class="canvas-caption">
          <span><strong>Network cables</strong> · ${escapeHtml(checked)}</span>
          <div class="caption-meta">
            <span>${model.nodes.length} nodes · ${model.links.length} cables</span>
            ${CANVAS_VIEW_CONTROLS_MARKUP}
          </div>
        </div>
        <div class="canvas-stage">
          <svg id="network-svg" class="diagram-svg network-svg" viewBox="${dimensions.minX} ${dimensions.minY} ${dimensions.width} ${dimensions.height}" role="application" aria-label="Interactive network diagram" tabindex="0">
            <g id="network-viewport">${networkSceneMarkup({
              layout,
              model,
              selectedNodeId: state.selectedNetworkNodeId,
              selectedLinkId: state.selectedNetworkLinkId
            })}</g>
          </svg>
        </div>
        <div class="legend">${networkLegendMarkup(layout, model)}</div>
        <p class="gesture-hint">Scroll or pinch to zoom · Drag background to pan · Click a device or cable for details · F fit · Esc clear</p>
      </section>
      <aside class="surface inspector" id="inspector" aria-label="Selected object properties">${networkInspectorMarkup({
        layout,
        model,
        selectedNodeId: state.selectedNetworkNodeId,
        selectedLinkId: state.selectedNetworkLinkId,
        renderHeader: renderInspectorHeader
      })}</aside>
    </div>
  `;

  workspace.querySelectorAll("[data-net-traffic]").forEach((input) => {
    input.addEventListener("change", () => {
      if (input.checked) state.networkTraffic.add(input.value);
      else state.networkTraffic.delete(input.value);
      renderNetwork(workspace);
      workspace.querySelector(`#${input.id}`)?.focus();
    });
  });
  workspace.querySelectorAll("[data-zoom]").forEach((button) => {
    button.addEventListener("click", () => zoomCanvas("network", button.dataset.zoom));
  });
  workspace.querySelector('[data-action="fit"]').addEventListener("click", () => fitCanvas("network"));

  const inspector = workspace.querySelector("#inspector");
  inspector.querySelectorAll("[data-net-select-node], [data-net-select-link]").forEach((button) => {
    button.addEventListener("click", () => selectNetworkItem(getNetworkAnchor({
      nodeId: button.dataset.netSelectNode,
      linkId: button.dataset.netSelectLink
    })));
  });
  inspector.querySelector("[data-net-clear]")?.addEventListener("click", () => selectNetworkItem(null));
  inspector.querySelector("[data-net-comment]")?.addEventListener("click", () => {
    commentsUi.openCommentComposer(getNetworkAnchor({ nodeId: state.selectedNetworkNodeId, linkId: state.selectedNetworkLinkId }));
  });
  inspector.querySelector("[data-net-open-dante]")?.addEventListener("click", () => launchTf1PatchSheet("dante"));
  inspector.querySelector("[data-net-open-device]")?.addEventListener("click", (event) => {
    const deviceId = event.currentTarget.dataset.netOpenDevice;
    state.page = "inventory";
    state.showSidePanel = true;
    renderApp();
    selectDevice(deviceId);
    scrollInventoryRowIntoContainer(deviceId);
  });

  syncCanvasEmptyState(workspace, model.nodes.length === 0, "No cables to show. Turn on Dante, NDI, or Internet & control.");
  attachNetworkInteractions(workspace.querySelector("#network-svg"), dimensions);
  if (wasAtFit) fitCanvas("network");
  appendNetworkPins(model);
}

function attachNetworkInteractions(svg, dimensions) {
  const camera = state.networkCamera;
  let pan = null;
  const targetAt = (element) => {
    const nodeId = element.closest?.("[data-net-node]")?.dataset.netNode;
    const linkId = element.closest?.("[data-net-link]")?.dataset.netLink;
    return nodeId || linkId ? getNetworkAnchor({ nodeId, linkId }) : null;
  };
  const activate = (target) => {
    if (commentsUi.isCommentMode()) {
      commentsUi.openCommentComposer(target ?? {
        view: "general", targetType: "general", targetId: "site", snapshot: "Network diagram (general)"
      });
    } else if (target || state.selectedNetworkNodeId || state.selectedNetworkLinkId) {
      selectNetworkItem(target);
    }
  };
  svg.addEventListener("wheel", (event) => {
    event.preventDefault();
    const point = pointerToViewBox(event, svg, dimensions);
    const lineScale = event.deltaMode === 1 ? 28 : event.deltaMode === 2 ? 240 : 1;
    const delta = clamp(event.deltaY * lineScale, -140, 140);
    zoomAt("network", point.x, point.y, Math.exp(-delta * (event.ctrlKey ? 0.0065 : 0.0022)));
  }, { passive: false });
  svg.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target.closest(".feedback-pin")) return;
    pan = {
      target: targetAt(event.target),
      startX: event.clientX,
      startY: event.clientY,
      cameraX: camera.x,
      cameraY: camera.y,
      unitsPerPx: svgUnitsPerPixel(svg, dimensions),
      moved: false
    };
    try {
      svg.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events may not have an active pointer ID
    }
  });
  svg.addEventListener("pointermove", (event) => {
    if (!pan) return;
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    if (!pan.moved && Math.hypot(dx, dy) < 3) return;
    pan.moved = true;
    svg.classList.add("is-panning");
    camera.x = pan.cameraX + dx * pan.unitsPerPx;
    camera.y = pan.cameraY + dy * pan.unitsPerPx;
    updateCamera(svg, "network");
  });
  svg.addEventListener("pointerup", () => {
    const finished = pan;
    pan = null;
    svg.classList.remove("is-panning");
    if (finished && !finished.moved) activate(finished.target);
  });
  svg.addEventListener("pointercancel", () => {
    pan = null;
    svg.classList.remove("is-panning");
  });
  svg.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (step) {
      event.preventDefault();
      const multiplier = event.shiftKey ? 0.15 : 0.06;
      camera.x += step[0] * dimensions.width * multiplier;
      camera.y += step[1] * dimensions.height * multiplier;
      updateCamera(svg, "network");
    } else if (event.key === "Enter" || event.key === " ") {
      const target = targetAt(event.target);
      if (!target) return;
      event.preventDefault();
      activate(target);
    }
  });
  svg.addEventListener("focus", () => svg.classList.add("canvas-focused"));
  svg.addEventListener("blur", () => svg.classList.remove("canvas-focused"));
  updateCamera(svg, "network");
}

// Must stay last: hosted builds render immediately, so every top-level const has to be initialized first.
initializeApp();
