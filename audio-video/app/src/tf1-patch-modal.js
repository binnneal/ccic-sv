import tf1PatchData from "../../configuration/tf1-patch.json" with { type: "json" };

const TF_COLOR_MAP = {
  purple: { hex: "#7e3fa8", label: "Purple" },
  pink: { hex: "#d82898", label: "Pink" },
  red: { hex: "#d92626", label: "Red" },
  orange: { hex: "#f27405", label: "Orange" },
  yellow: { hex: "#d4b800", label: "Yellow" },
  blue: { hex: "#1f40d6", label: "Blue" },
  cyan: { hex: "#00a0e3", label: "Cyan" },
  green: { hex: "#12995a", label: "Green" },
  off: { hex: "#c9d0cc", label: "Off" }
};

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS = {
  laptop: [
    { tag: "rect", attrs: { x: "3", y: "4", width: "10", height: "6.8", rx: "1" } },
    { tag: "path", attrs: { d: "M1.5 12.2 H14.5" } }
  ],
  mic: [
    { tag: "circle", attrs: { cx: "10.6", cy: "5.2", r: "2.3" } },
    { tag: "path", attrs: { d: "M8.8 7.0 L4.0 11.8 M3.2 12.6 L4.8 11.0" } }
  ],
  condenser_mic: [
    { tag: "rect", attrs: { x: "6.4", y: "2.5", width: "3.2", height: "6.5", rx: "1.6" } },
    { tag: "path", attrs: { d: "M4.8 7.5 A3.2 3.2 0 0 0 11.2 7.5 M8 10.7 V13.5 M5.8 13.5 H10.2" } }
  ],
  wireless_mic: [
    { tag: "circle", attrs: { cx: "10.2", cy: "5.4", r: "2.0" } },
    { tag: "path", attrs: { d: "M8.6 7.0 L4.5 11.1 M4.2 3.4 A3.5 3.5 0 0 1 7.2 2.4 M3.0 5.4 A5 5 0 0 1 5.0 2.6" } }
  ],
  acoustic_guitar: [
    { tag: "circle", attrs: { cx: "5.5", cy: "10.5", r: "3.0" } },
    { tag: "circle", attrs: { cx: "5.5", cy: "10.5", r: "0.8" } },
    { tag: "path", attrs: { d: "M7.7 8.3 L12.4 3.6 M11.4 2.6 L13.4 4.6" } }
  ],
  electric_guitar: [
    { tag: "path", attrs: { d: "M3.2 10.2 L6.0 7.4 L8.4 9.8 L5.6 12.6 Z M7.5 8.5 L12.6 3.4 M11.6 2.6 L13.4 4.2" } }
  ],
  bass_guitar: [
    { tag: "path", attrs: { d: "M2.8 10.5 L5.6 7.7 L8.0 10.1 L5.2 12.9 Z M7.0 8.8 L13.0 2.8 M12.2 2.2 L13.6 3.6" } }
  ],
  keyboard: [
    { tag: "rect", attrs: { x: "2.2", y: "4.0", width: "11.6", height: "8.0", rx: "1" } },
    { tag: "path", attrs: { d: "M5.1 4.0 V8.8 M8.0 4.0 V8.8 M10.9 4.0 V8.8 M5.1 8.8 V12.0 M10.9 8.8 V12.0" } }
  ],
  violin: [
    { tag: "ellipse", attrs: { cx: "6.0", cy: "10.2", rx: "2.4", ry: "3.0", transform: "rotate(-35 6 10.2)" } },
    { tag: "path", attrs: { d: "M7.8 8.2 L12.6 3.4 M3.2 7.2 L10.8 13.0" } }
  ],
  kick_drum: [
    { tag: "circle", attrs: { cx: "8", cy: "8.2", r: "4.6" } },
    { tag: "circle", attrs: { cx: "8", cy: "8.2", r: "1.6" } },
    { tag: "path", attrs: { d: "M4.5 11.8 L3.2 13.6 M11.5 11.8 L12.8 13.6" } }
  ],
  aux_in: [
    { tag: "rect", attrs: { x: "4.2", y: "2.6", width: "7.6", height: "10.8", rx: "1.2" } },
    { tag: "circle", attrs: { cx: "8", cy: "5.8", r: "1.2" } },
    { tag: "circle", attrs: { cx: "8", cy: "10.2", r: "1.2" } }
  ],
  monitor: [
    { tag: "polygon", attrs: { points: "2.5,11.5 6.0,5.0 13.5,8.0 11.5,12.2" } },
    { tag: "circle", attrs: { cx: "8.4", cy: "8.8", r: "1.3" } }
  ],
  fx: [
    { tag: "path", attrs: { d: "M3.0 12.2 V3.8 M6.0 12.2 V5.6 M9.0 12.2 V7.4 M12.0 12.2 V9.4" } }
  ],
  matrix: [
    { tag: "path", attrs: { d: "M3.0 5.0 H13.0 M3.0 11.0 H13.0 M5.5 3.0 V13.0 M10.5 3.0 V13.0" } }
  ],
  speaker: [
    { tag: "rect", attrs: { x: "4.2", y: "2.4", width: "7.6", height: "11.2", rx: "1.2" } },
    { tag: "circle", attrs: { cx: "8", cy: "5.5", r: "1.1" } },
    { tag: "circle", attrs: { cx: "8", cy: "10.0", r: "2.0" } }
  ],
  sub: [
    { tag: "rect", attrs: { x: "2.8", y: "3.6", width: "10.4", height: "8.8", rx: "1.2" } },
    { tag: "circle", attrs: { cx: "8", cy: "8.0", r: "2.6" } }
  ]
};

function createEl(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== "") node.textContent = text;
  return node;
}

function createChannelIconSvg(iconKey) {
  const specs = ICON_PATHS[iconKey];
  if (!specs) return createEl("span", "tf-icon-empty", "");
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("class", "tf-ch-icon");
  svg.setAttribute("aria-hidden", "true");
  for (const item of specs) {
    const child = document.createElementNS(SVG_NS, item.tag);
    for (const [k, v] of Object.entries(item.attrs)) child.setAttribute(k, v);
    svg.append(child);
  }
  return svg;
}

export function isStageBoxInputRow(row) {
  return row.source?.kind === "stagebox_dante";
}

export function isStageBoxOutputRow(row) {
  return (row.destinations ?? []).some((d) => d.kind === "stagebox_dante");
}

export function isActiveInputRow(row) {
  return Boolean(row.source);
}

export function isActiveOutputRow(row) {
  return (row.destinations ?? []).length > 0 || (row.omniOuts ?? []).length > 0;
}

export function hasInputMismatch(row) {
  return row.source?.danteStatus === "mismatch";
}

export function filterTf1PatchRows(patch = tf1PatchData, { filter = "all", query = "" } = {}) {
  const q = String(query ?? "").trim().toLowerCase();
  const matchesQuery = (fields) => {
    if (!q) return true;
    return fields.some((value) => String(value ?? "").toLowerCase().includes(q));
  };

  const inputs = (patch.inputs ?? []).filter((row) => {
    if (filter === "stagebox" && !isStageBoxInputRow(row)) return false;
    if (filter === "active" && !isActiveInputRow(row)) return false;
    if (filter === "phantom" && row.phantom48v !== true) return false;
    if (filter === "mismatch" && !hasInputMismatch(row)) return false;
    if (filter === "omni") return false;
    return matchesQuery([
      row.ch,
      row.portId,
      row.name,
      row.color,
      row.inputSelect?.mode,
      row.inputSelect?.inputLabel ? `input ${row.inputSelect.inputLabel}` : "",
      row.inputSelect?.usbLabel ? `usb ${row.inputSelect.usbLabel}` : "",
      row.inputSelect?.slotLabel ? `slot ${row.inputSelect.slotLabel}` : "",
      row.phantom48v ? "+48v phantom" : "",
      row.source?.label,
      row.source?.peerLabel,
      row.source?.stageBoxChannel,
      row.source?.detail
    ]);
  });

  const outputs = (patch.outputs ?? []).filter((row) => {
    if (filter === "stagebox" && !isStageBoxOutputRow(row)) return false;
    if (filter === "active" && !isActiveOutputRow(row)) return false;
    if (filter === "phantom" || filter === "mismatch") return false;
    if (filter === "omni" && !(row.omniOuts ?? []).length) return false;
    return matchesQuery([
      row.ch,
      row.portId,
      row.name,
      row.color,
      `slot ${row.slot}`,
      ...(row.omniOuts ?? []).map((n) => `omni ${n}`),
      row.fedBy,
      ...(row.destinations ?? []).flatMap((d) => [d.label, d.peerLabel, d.detail, ...(d.stageBoxChannels ?? [])])
    ]);
  });

  return { inputs, outputs };
}

export function getTf1PatchData() {
  return tf1PatchData;
}

export function buildDanteMatrixModel(patch = tf1PatchData, { showSpare = false, query = "" } = {}) {
  const q = String(query ?? "").trim().toLowerCase();
  const stageBoxId = patch.stageBox?.danteDevice ?? "Y002-aStageBox1";
  const tf1Id = patch.danteDevice ?? "Y000-aTF1";
  const obsHostId = patch.danteObs?.danteHost ?? "DESKTOP-NDK9AQJ";

  // 1. Build Transmitters (columns)
  const stageBoxTxByNum = new Map();
  for (const row of patch.inputs ?? []) {
    if (row.source?.kind !== "stagebox_dante") continue;
    const match = String(row.source.stageBoxChannel ?? "").match(/(\d+)/);
    const num = match ? Number(match[1]) : null;
    if (!num) continue;
    const numStr = String(num).padStart(2, "0");
    stageBoxTxByNum.set(num, {
      id: `stagebox:${numStr}`,
      groupId: "stagebox",
      shortLabel: numStr,
      detailLabel: row.name,
      entityId: row.source.entityId ?? patch.stageBox?.deviceId,
      peerLabel: row.source.peerLabel ?? "",
      active: true
    });
  }
  const stageBoxTxChannels = [];
  const sbCap = patch.stageBox?.inputCapacity ?? 16;
  for (let n = 1; n <= sbCap; n += 1) {
    if (stageBoxTxByNum.has(n)) {
      stageBoxTxChannels.push(stageBoxTxByNum.get(n));
    } else if (showSpare) {
      const numStr = String(n).padStart(2, "0");
      stageBoxTxChannels.push({
        id: `stagebox:${numStr}`,
        groupId: "stagebox",
        shortLabel: numStr,
        detailLabel: "Spare",
        entityId: patch.stageBox?.deviceId,
        peerLabel: "",
        active: false
      });
    }
  }

  const tf1TxChannels = [];
  for (const row of patch.outputs ?? []) {
    const hasDanteDest = (row.destinations ?? []).some(
      (d) => d.kind === "stagebox_dante" || d.kind === "obs_dante"
    );
    if (!hasDanteDest && !showSpare) continue;
    tf1TxChannels.push({
      id: `tf1:${row.portId}`,
      groupId: "tf1",
      shortLabel: row.ch,
      detailLabel: row.name || row.ch,
      slot: row.slot,
      entityId: patch.deviceId,
      active: hasDanteDest
    });
  }

  // 2. Build Receivers (rows) & crosspoint subscriptions
  const tf1RxChannels = [];
  for (const row of patch.inputs ?? []) {
    if (row.source?.kind === "stagebox_dante") {
      const match = String(row.source.stageBoxChannel ?? "").match(/(\d+)/);
      const numStr = match ? String(Number(match[1])).padStart(2, "0") : null;
      tf1RxChannels.push({
        id: `tf1-rx:${row.portId}`,
        groupId: "tf1",
        ch: row.ch,
        name: row.name,
        peerLabel: row.source.peerLabel ?? "",
        entityId: row.source.entityId ?? null,
        txId: numStr ? `stagebox:${numStr}` : null,
        status: row.source.danteStatus === "mismatch" ? "mismatch" : "ok",
        detail: row.source.detail ?? `${stageBoxId}:${numStr} → ${tf1Id}:${row.ch} (${row.name})`,
        active: true
      });
    } else if (showSpare && row.inputSelect?.mode === "slot") {
      tf1RxChannels.push({
        id: `tf1-rx:${row.portId}`,
        groupId: "tf1",
        ch: row.ch,
        name: row.name,
        peerLabel: "",
        entityId: null,
        txId: null,
        status: "unsubscribed",
        detail: `${tf1Id}:${row.ch} (${row.name}) — SLOT ${row.inputSelect.slotLabel} unsubscribed`,
        active: false
      });
    }
  }

  const stageBoxRxByNum = new Map();
  for (const row of patch.outputs ?? []) {
    for (const dest of row.destinations ?? []) {
      if (dest.kind !== "stagebox_dante") continue;
      for (const chStr of dest.stageBoxChannels ?? []) {
        const match = String(chStr).match(/(\d+)/);
        if (!match) continue;
        const num = Number(match[1]);
        const numStr = String(num).padStart(2, "0");
        stageBoxRxByNum.set(num, {
          id: `stagebox-rx:${numStr}`,
          groupId: "stagebox",
          ch: `OUT ${numStr}`,
          name: dest.peerLabel || row.ch,
          peerLabel: dest.peerLabel ?? "",
          entityId: dest.entityId ?? null,
          txId: `tf1:${row.portId}`,
          status: dest.danteStatus === "mismatch" ? "mismatch" : "ok",
          detail: `${tf1Id}:${row.ch} (SLOT ${row.slot}) → ${stageBoxId}:OUT ${numStr}${dest.peerLabel ? ` → ${dest.peerLabel}` : ""}`,
          active: true
        });
      }
    }
  }
  const stageBoxRxChannels = [];
  const sbOutCap = patch.stageBox?.outputCapacity ?? 8;
  for (let n = 1; n <= sbOutCap; n += 1) {
    if (stageBoxRxByNum.has(n)) {
      stageBoxRxChannels.push(stageBoxRxByNum.get(n));
    } else if (showSpare) {
      const numStr = String(n).padStart(2, "0");
      stageBoxRxChannels.push({
        id: `stagebox-rx:${numStr}`,
        groupId: "stagebox",
        ch: `OUT ${numStr}`,
        name: "Spare",
        peerLabel: "",
        entityId: null,
        txId: null,
        status: "unsubscribed",
        detail: `${stageBoxId}:OUT ${numStr} — unpatched`,
        active: false
      });
    }
  }

  const obsRxChannels = [];
  for (const row of patch.outputs ?? []) {
    for (const dest of row.destinations ?? []) {
      if (dest.kind !== "obs_dante") continue;
      obsRxChannels.push({
        id: `obs-rx:${dest.label}`,
        groupId: "obs",
        ch: dest.label,
        name: row.name,
        peerLabel: dest.peerLabel ?? "OBS Studio",
        entityId: dest.entityId ?? patch.danteObs?.deviceId ?? null,
        txId: `tf1:${row.portId}`,
        status: "ok",
        detail: `${tf1Id}:${row.ch} (SLOT ${row.slot}) → ${obsHostId}:${dest.label}${row.delayMeters ? ` · ${row.delayMeters} m delay` : ""}`,
        active: true
      });
    }
  }
  for (const chLabel of patch.danteObs?.unpatchedChannels ?? []) {
    obsRxChannels.push({
      id: `obs-rx:${chLabel}`,
      groupId: "obs",
      ch: chLabel,
      name: "Unpatched",
      peerLabel: "",
      entityId: patch.danteObs?.deviceId ?? null,
      txId: null,
      status: "unpatched",
      detail: `${obsHostId}:${chLabel} — no Dante transmitter subscribed (warning in Dante Controller)`,
      active: false
    });
  }

  const txGroupsRaw = [
    {
      id: "stagebox",
      label: stageBoxId,
      shortName: "StageBox",
      entityId: patch.stageBox?.deviceId,
      channels: stageBoxTxChannels
    },
    {
      id: "tf1",
      label: tf1Id,
      shortName: "Yamaha TF1",
      entityId: patch.deviceId,
      channels: tf1TxChannels
    }
  ];

  const rxGroupsRaw = [
    {
      id: "tf1",
      label: tf1Id,
      shortName: "Yamaha TF1",
      entityId: patch.deviceId,
      channels: tf1RxChannels
    },
    {
      id: "stagebox",
      label: stageBoxId,
      shortName: "StageBox",
      entityId: patch.stageBox?.deviceId,
      channels: stageBoxRxChannels
    },
    {
      id: "obs",
      label: obsHostId,
      shortName: "OBS Studio",
      entityId: patch.danteObs?.deviceId,
      channels: obsRxChannels
    }
  ];

  // Apply search query across rows (keeping matching Rx rows and any Tx connected to them or matching query)
  const matchesText = (fields) =>
    !q || fields.some((v) => String(v ?? "").toLowerCase().includes(q));

  const rxGroups = rxGroupsRaw
    .map((group) => {
      const channels = group.channels.filter((r) =>
        matchesText([group.label, group.shortName, r.ch, r.name, r.peerLabel, r.detail, r.status])
      );
      return { ...group, channels };
    })
    .filter((group) => group.channels.length > 0);

  const referencedTxIds = new Set(
    rxGroups.flatMap((g) => g.channels.map((r) => r.txId).filter(Boolean))
  );
  const txGroups = txGroupsRaw
    .map((group) => {
      const channels = q
        ? group.channels.filter(
            (c) =>
              referencedTxIds.has(c.id) ||
              matchesText([group.label, group.shortName, c.shortLabel, c.detailLabel, c.peerLabel, c.slot ? `slot ${c.slot}` : ""])
          )
        : group.channels;
      return { ...group, channels };
    })
    .filter((group) => group.channels.length > 0);

  const allRx = rxGroups.flatMap((g) => g.channels);
  const activeRouteCount = allRx.filter((r) => Boolean(r.txId)).length;
  const mismatchCount = allRx.filter((r) => r.status === "mismatch").length;
  const unpatchedWarningCount = allRx.filter((r) => r.status === "unpatched").length;

  return {
    txGroups,
    rxGroups,
    activeRouteCount,
    mismatchCount,
    unpatchedWarningCount
  };
}

export function openTf1PatchModal({
  container,
  patch = tf1PatchData,
  initialTab = "inputs",
  initialFilter = "all",
  onJumpEntity = null,
  onClose = null
}) {
  container.querySelector(".tf-patch-backdrop")?.remove();

  const modalState = {
    tab: initialTab, // "inputs" | "outputs" | "dante" | "both"
    filter: initialFilter, // "all" | "stagebox" | "active" | "phantom" | "omni" | "mismatch"
    danteShowSpare: false,
    collapsedTxGroups: new Set(),
    collapsedRxGroups: new Set(),
    query: ""
  };

  const backdrop = createEl("div", "modal-backdrop tf-patch-backdrop");
  const dialog = createEl("section", "app-modal tf-patch-modal");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "tf-patch-title");

  // Header
  const header = createEl("header", "tf-patch-header");
  const titleWrap = createEl("div", "tf-patch-title-wrap");
  titleWrap.append(createEl("p", "eyebrow", "YAMAHA TF1 · CHANNEL PATCH & DANTE ROUTING"));
  const titleRow = createEl("div", "tf-patch-title-row");
  const h2 = createEl("h2", "", `Scene "${patch.scene}"`);
  h2.id = "tf-patch-title";
  titleRow.append(h2);

  const metaPills = createEl("div", "tf-patch-meta-pills");
  metaPills.append(
    createEl("span", "tf-meta-pill is-dante", `${patch.danteDevice}${patch.clockLeader ? " · Leader Clock" : ""}`),
    createEl("span", "tf-meta-pill is-stagebox", `StageBox: ${patch.stageBox.danteDevice} (${patch.stageBox.inputCapacity}×${patch.stageBox.outputCapacity})`)
  );
  if (patch.danteObs?.danteHost) {
    metaPills.append(createEl("span", "tf-meta-pill", `OBS: ${patch.danteObs.danteHost}`));
  }
  titleRow.append(metaPills);
  titleWrap.append(titleRow);

  const headerActions = createEl("div", "tf-patch-header-actions");
  const printBtn = createEl("button", "secondary-button compact-action-btn", "Print");
  printBtn.type = "button";
  printBtn.addEventListener("click", () => window.print());
  const closeBtn = createEl("button", "modal-close", "×");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close patch sheet");
  headerActions.append(printBtn, closeBtn);
  header.append(titleWrap, headerActions);

  // Toolbar (Tabs + Filters + Search)
  const toolbar = createEl("div", "tf-patch-toolbar");
  const tabGroup = createEl("div", "segmented-toggle tf-tab-group");
  tabGroup.setAttribute("role", "tablist");
  tabGroup.setAttribute("aria-label", "TF1 patch sections");

  const filterGroup = createEl("div", "tf-filter-pills");
  filterGroup.setAttribute("role", "group");
  filterGroup.setAttribute("aria-label", "Filter channels");

  const searchInput = createEl("input", "tf-patch-search");
  searchInput.id = "tf-patch-search";
  searchInput.name = "tfPatchSearch";
  searchInput.type = "search";
  searchInput.placeholder = "Filter ch, name, slot, StageBox, OBS…";
  searchInput.setAttribute("aria-label", "Filter TF1 patch channels");
  searchInput.addEventListener("input", () => {
    modalState.query = searchInput.value;
    renderBody();
  });

  toolbar.append(tabGroup, filterGroup, searchInput);

  // Scrollable body & footer
  const body = createEl("div", "tf-patch-body");
  const footer = createEl("footer", "tf-patch-footer");

  const stageBoxNote = createEl(
    "span",
    "tf-footer-item",
    `${patch.stageBox.model} (${patch.stageBox.danteDevice}): IN 01–08 patched · ${patch.stageBox.spareInputs} spare · OUT 01–08 patched`
  );
  footer.append(stageBoxNote);
  if (patch.danteObs?.unpatchedChannels?.length) {
    footer.append(
      createEl(
        "span",
        "tf-footer-item",
        `${patch.danteObs.driver ?? "Dante"}: OBS Studio:1–2 active · ${patch.danteObs.unpatchedChannels.join(", ")} unpatched`
      )
    );
  }

  dialog.append(header, toolbar, body, footer);
  backdrop.append(dialog);
  container.append(backdrop);

  const opener = document.activeElement;
  const dismiss = () => {
    if (!backdrop.isConnected) return;
    backdrop.remove();
    if (opener?.isConnected) opener.focus();
    document.removeEventListener("keydown", onKeyDown);
    onClose?.();
  };
  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      dismiss();
    }
  };
  closeBtn.addEventListener("click", dismiss);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) dismiss();
  });
  document.addEventListener("keydown", onKeyDown);

  const stageBoxTotal =
    (patch.inputs ?? []).filter(isStageBoxInputRow).length +
    (patch.outputs ?? []).filter(isStageBoxOutputRow).length;
  const mismatchCount = (patch.inputs ?? []).filter(hasInputMismatch).length;
  const phantomCount = (patch.inputs ?? []).filter((r) => r.phantom48v === true).length;
  const omniCount = (patch.outputs ?? []).filter((r) => (r.omniOuts ?? []).length > 0).length;

  const danteBase = buildDanteMatrixModel(patch, { showSpare: false });

  const renderControls = () => {
    tabGroup.replaceChildren();
    const tabs = [
      ["inputs", `Inputs (${patch.inputs.length})`],
      ["outputs", `Outputs (${patch.outputs.length})`],
      ["dante", `Dante Matrix (${danteBase.activeRouteCount})`],
      ["both", `All (${patch.inputs.length + patch.outputs.length})`]
    ];
    for (const [id, label] of tabs) {
      const btn = createEl("button", `segment-button${modalState.tab === id ? " active" : ""}`, label);
      btn.type = "button";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(modalState.tab === id));
      btn.dataset.patchTab = id;
      btn.addEventListener("click", () => {
        modalState.tab = id;
        // Clear incompatible filters when switching between Inputs and Outputs
        if (id === "inputs" && modalState.filter === "omni") modalState.filter = "all";
        if (id === "outputs" && (modalState.filter === "phantom" || modalState.filter === "mismatch")) {
          modalState.filter = "all";
        }
        renderControls();
        renderBody({ resetScroll: true });
      });
      tabGroup.append(btn);
    }

    filterGroup.replaceChildren();
    if (modalState.tab === "dante") {
      const activeBtn = createEl(
        "button",
        `filter-pill${!modalState.danteShowSpare ? " active" : ""}`,
        `Active routes (${danteBase.activeRouteCount})`
      );
      activeBtn.type = "button";
      activeBtn.dataset.danteScope = "active";
      activeBtn.setAttribute("aria-pressed", String(!modalState.danteShowSpare));
      activeBtn.addEventListener("click", () => {
        modalState.danteShowSpare = false;
        renderControls();
        renderBody({ resetScroll: true });
      });

      const spareBtn = createEl(
        "button",
        `filter-pill${modalState.danteShowSpare ? " active" : ""}`,
        "Show spare channels"
      );
      spareBtn.type = "button";
      spareBtn.dataset.danteScope = "spare";
      spareBtn.setAttribute("aria-pressed", String(modalState.danteShowSpare));
      spareBtn.addEventListener("click", () => {
        modalState.danteShowSpare = true;
        renderControls();
        renderBody({ resetScroll: true });
      });

      filterGroup.append(activeBtn, spareBtn);
      return;
    }

    const filters = [
      { id: "all", label: "All" },
      { id: "stagebox", label: `StageBox (${stageBoxTotal})` },
      { id: "active", label: "Patched" },
      ...(modalState.tab !== "outputs" ? [{ id: "phantom", label: `+48V (${phantomCount})` }] : []),
      ...(modalState.tab !== "inputs" ? [{ id: "omni", label: `OMNI (${omniCount})` }] : []),
      ...(modalState.tab !== "outputs" && mismatchCount > 0
        ? [{ id: "mismatch", label: `⚠ Mismatch (${mismatchCount})`, warn: true }]
        : [])
    ];
    for (const item of filters) {
      const btn = createEl(
        "button",
        `filter-pill${modalState.filter === item.id ? " active" : ""}${item.warn ? " is-warn" : ""}`,
        item.label
      );
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(modalState.filter === item.id));
      btn.dataset.patchFilter = item.id;
      btn.addEventListener("click", () => {
        modalState.filter = item.id;
        // If user clicks StageBox while on Inputs/Outputs, show Both so they see IN 01-08 + OUT 01-08 together
        if (item.id === "stagebox" && modalState.tab !== "both" && initialFilter !== "stagebox") {
          modalState.tab = "both";
        }
        renderControls();
        renderBody({ resetScroll: true });
      });
      filterGroup.append(btn);
    }
  };

  const makePeerJump = (entityId, label) => {
    if (!entityId || !onJumpEntity) {
      return createEl("span", "tf-peer-plain", label);
    }
    const btn = createEl("button", "tf-peer-jump", label);
    btn.type = "button";
    btn.title = `Inspect ${label}`;
    btn.addEventListener("click", () => {
      dismiss();
      onJumpEntity(entityId);
    });
    return btn;
  };

  const makeChCell = (row, visiblePortIds) => {
    const td = createEl("td", "tf-ch-cell");
    const colorInfo = TF_COLOR_MAP[row.color] ?? TF_COLOR_MAP.off;
    td.style.setProperty("--tf-stripe", colorInfo.hex);

    const hasLinkedPartner = row.stereoPair && visiblePortIds.has(row.portId);
    if (hasLinkedPartner) {
      td.classList.add(row.stereoPair.position === "start" ? "is-stereo-start" : "is-stereo-end");
      if (row.stereoPair.position === "start") {
        const badge = createEl("span", "tf-stereo-s", "S");
        badge.title = "Stereo-linked pair";
        td.append(badge);
      }
    }
    td.append(createEl("span", "tf-ch-code", row.ch));
    return td;
  };

  const makeColorCell = (colorKey) => {
    const td = createEl("td", "tf-color-cell");
    if (colorKey === "off") {
      td.append(createEl("span", "tf-dash", "–"));
      return td;
    }
    const info = TF_COLOR_MAP[colorKey] ?? TF_COLOR_MAP.off;
    const dot = createEl("span", "tf-color-dot");
    dot.style.backgroundColor = info.hex;
    dot.title = `TF1 Color: ${info.label}`;
    td.append(dot);
    return td;
  };

  const makeDotToggleCell = (value, { safetyTint = false, title = "" } = {}) => {
    const td = createEl("td", `tf-dot-cell${safetyTint && value === true ? " is-phantom-on" : ""}`);
    if (value === null || value === undefined) {
      td.append(createEl("span", "tf-dash", "–"));
      return td;
    }
    const dot = createEl("span", `tf-dot ${value ? "is-on" : "is-off"}`);
    if (title) dot.title = title;
    td.append(dot);
    return td;
  };

  const makeInputSelectCell = (label, isActive, modeLabel) => {
    const td = createEl("td", `tf-sel-cell${isActive ? " is-active" : ""}`);
    if (!label) {
      td.append(createEl("span", "tf-dash", ""));
      return td;
    }
    const wrap = createEl("span", "tf-sel-wrap");
    wrap.append(createEl("span", `tf-dot ${isActive ? "is-on" : "is-off"}`));
    wrap.append(createEl("span", "tf-sel-num", label));
    if (isActive) wrap.title = `${modeLabel} ${label} (selected)`;
    td.append(wrap);
    return td;
  };

  const buildInputsSection = (rows) => {
    const section = createEl("section", "tf-table-section");
    const secHead = createEl("div", "tf-section-head");
    secHead.append(
      createEl("h3", "", "Inputs"),
      createEl("span", "tf-section-count", `${rows.length} of ${patch.inputs.length} channels`)
    );
    section.append(secHead);

    if (!rows.length) {
      section.append(createEl("p", "muted-copy tf-empty-msg", "No input channels match this filter."));
      return section;
    }

    // Track stereo pairs where BOTH members are currently visible so the "S" badge only shows on intact pairs
    const pairCounts = new Map();
    for (const r of rows) {
      if (r.stereoPair) pairCounts.set(r.stereoPair.id, (pairCounts.get(r.stereoPair.id) ?? 0) + 1);
    }
    const intactStereoPortIds = new Set(
      rows.filter((r) => r.stereoPair && pairCounts.get(r.stereoPair.id) === 2).map((r) => r.portId)
    );

    const scroll = createEl("div", "tf-table-scroll");
    const table = createEl("table", "tf-patch-table tf-inputs-table");

    const thead = document.createElement("thead");
    const tr1 = document.createElement("tr");
    const addTh = (label, { rowSpan = 1, colSpan = 1, cls = "" } = {}) => {
      const th = createEl("th", cls, label);
      th.scope = colSpan > 1 ? "colgroup" : "col";
      if (rowSpan > 1) th.rowSpan = rowSpan;
      if (colSpan > 1) th.colSpan = colSpan;
      return th;
    };
    tr1.append(
      addTh("CH", { rowSpan: 2, cls: "tf-col-ch" }),
      addTh("ICON", { rowSpan: 2, cls: "tf-col-icon" }),
      addTh("NAME", { rowSpan: 2, cls: "tf-col-name" }),
      addTh("Color", { rowSpan: 2, cls: "tf-col-color" }),
      addTh("Input Select", { colSpan: 3, cls: "tf-group-th" }),
      addTh("+48V", { rowSpan: 2, cls: "tf-col-flag" }),
      addTh("HPF", { rowSpan: 2, cls: "tf-col-flag" }),
      addTh("Dante / Source", { rowSpan: 2, cls: "tf-col-route" })
    );
    const tr2 = document.createElement("tr");
    tr2.append(
      addTh("INPUT", { cls: "tf-sub-th" }),
      addTh("USB", { cls: "tf-sub-th" }),
      addTh("SLOT", { cls: "tf-sub-th" })
    );
    thead.append(tr1, tr2);

    const tbody = document.createElement("tbody");
    for (const row of rows) {
      const tr = createEl("tr", `tf-row${hasInputMismatch(row) ? " is-mismatch" : ""}${!row.source ? " is-unsubscribed" : ""}`);
      tr.append(makeChCell(row, intactStereoPortIds));

      const iconTd = createEl("td", "tf-icon-cell");
      iconTd.append(createChannelIconSvg(row.icon));
      tr.append(iconTd);

      tr.append(createEl("td", "tf-name-cell", row.name));
      tr.append(makeColorCell(row.color));
      tr.append(
        makeInputSelectCell(row.inputSelect.inputLabel, row.inputSelect.mode === "input", "Local INPUT"),
        makeInputSelectCell(row.inputSelect.usbLabel, row.inputSelect.mode === "usb", "USB"),
        makeInputSelectCell(row.inputSelect.slotLabel, row.inputSelect.mode === "slot", "Dante SLOT")
      );
      tr.append(
        makeDotToggleCell(row.phantom48v, {
          safetyTint: true,
          title: row.phantom48v ? "+48V Phantom Power ON" : "+48V OFF"
        }),
        makeDotToggleCell(row.hpf, {
          title: row.hpf ? "High-Pass Filter ON" : "HPF OFF"
        })
      );

      // Joined Dante / Source cell
      const srcTd = createEl("td", "tf-route-cell");
      if (!row.source) {
        srcTd.append(createEl("span", "tf-unpatched-note", "— (no Dante Tx)"));
      } else {
        const line = createEl("div", "tf-route-line");
        if (row.source.kind === "stagebox_dante") {
          const isMismatch = row.source.danteStatus === "mismatch";
          const pill = createEl(
            "span",
            `tf-route-badge ${isMismatch ? "is-warn" : "is-dante-ok"}`,
            isMismatch ? `⚠ ${row.source.label} (SLOT ${row.inputSelect.slotLabel})` : `✓ ${row.source.label}`
          );
          if (row.source.detail) pill.title = row.source.detail;
          line.append(pill);
        } else if (row.source.kind === "usb") {
          line.append(createEl("span", "tf-route-badge is-usb", row.source.label));
        } else if (row.source.kind === "local_xlr") {
          line.append(createEl("span", "tf-route-badge is-local", row.source.label));
        } else {
          line.append(createEl("span", "tf-route-badge is-muted", row.source.label));
        }
        if (row.source.peerLabel) {
          line.append(makePeerJump(row.source.entityId, row.source.peerLabel));
        }
        srcTd.append(line);
        if (row.source.danteStatus === "mismatch" && row.source.detail) {
          srcTd.append(createEl("div", "tf-mismatch-caption", "Input Select set to local INPUT 6 · verify on site"));
        }
      }
      tr.append(srcTd);
      tbody.append(tr);
    }

    table.append(thead, tbody);
    scroll.append(table);
    section.append(scroll);
    return section;
  };

  const buildOutputsSection = (rows) => {
    const section = createEl("section", "tf-table-section");
    const secHead = createEl("div", "tf-section-head");
    secHead.append(
      createEl("h3", "", "Outputs"),
      createEl("span", "tf-section-count", `${rows.length} of ${patch.outputs.length} buses`)
    );
    section.append(secHead);

    if (!rows.length) {
      section.append(createEl("p", "muted-copy tf-empty-msg", "No output buses match this filter."));
      return section;
    }

    const pairCounts = new Map();
    for (const r of rows) {
      if (r.stereoPair) pairCounts.set(r.stereoPair.id, (pairCounts.get(r.stereoPair.id) ?? 0) + 1);
    }
    const intactStereoPortIds = new Set(
      rows.filter((r) => r.stereoPair && pairCounts.get(r.stereoPair.id) === 2).map((r) => r.portId)
    );

    const scroll = createEl("div", "tf-table-scroll");
    const table = createEl("table", "tf-patch-table tf-outputs-table");

    const thead = document.createElement("thead");
    const tr1 = document.createElement("tr");
    const addTh = (label, { rowSpan = 1, colSpan = 1, cls = "" } = {}) => {
      const th = createEl("th", cls, label);
      th.scope = colSpan > 1 ? "colgroup" : "col";
      if (rowSpan > 1) th.rowSpan = rowSpan;
      if (colSpan > 1) th.colSpan = colSpan;
      return th;
    };
    tr1.append(
      addTh("CH", { rowSpan: 2, cls: "tf-col-ch" }),
      addTh("ICON", { rowSpan: 2, cls: "tf-col-icon" }),
      addTh("NAME", { rowSpan: 2, cls: "tf-col-name" }),
      addTh("Color", { rowSpan: 2, cls: "tf-col-color" }),
      addTh("OMNI OUT", { colSpan: 16, cls: "tf-group-th" }),
      addTh("SLOT", { rowSpan: 2, cls: "tf-col-slot" }),
      addTh("Dante / Destination", { rowSpan: 2, cls: "tf-col-route" })
    );
    const tr2 = document.createElement("tr");
    for (let i = 1; i <= 16; i += 1) {
      tr2.append(addTh(String(i), { cls: "tf-omni-th" }));
    }
    thead.append(tr1, tr2);

    const tbody = document.createElement("tbody");
    for (const row of rows) {
      const hasDanteTx = (row.destinations ?? []).some((d) => d.kind === "stagebox_dante" || d.kind === "obs_dante");
      const tr = createEl("tr", `tf-row${!isActiveOutputRow(row) ? " is-unsubscribed" : ""}`);
      tr.append(makeChCell(row, intactStereoPortIds));

      const iconTd = createEl("td", "tf-icon-cell");
      iconTd.append(createChannelIconSvg(row.icon));
      tr.append(iconTd);

      tr.append(createEl("td", "tf-name-cell", row.name));
      tr.append(makeColorCell(row.color));

      const omniSet = new Set(row.omniOuts ?? []);
      for (let i = 1; i <= 16; i += 1) {
        const isPatched = omniSet.has(i);
        const td = createEl("td", `tf-omni-cell${isPatched ? " is-patched" : ""}`);
        const dot = createEl("span", `tf-dot ${isPatched ? "is-on" : "is-off"}`);
        if (isPatched) dot.title = `${row.ch} → Local OMNI OUT ${i}`;
        td.append(dot);
        tr.append(td);
      }

      const slotTd = createEl("td", `tf-slot-cell${hasDanteTx ? " is-dante-tx" : ""}`, String(row.slot));
      slotTd.title = hasDanteTx ? `Dante Tx SLOT ${row.slot}` : `Dante SLOT ${row.slot} (unsubscribed)`;
      tr.append(slotTd);

      // Joined Dante / Destination cell
      const destTd = createEl("td", "tf-route-cell");
      const dests = row.destinations ?? [];
      if (!dests.length) {
        destTd.append(createEl("span", "tf-unpatched-note", "—"));
      } else {
        for (const dest of dests) {
          const line = createEl("div", "tf-route-line");
          if (dest.kind === "stagebox_dante" || dest.kind === "obs_dante") {
            const pill = createEl(
              "span",
              `tf-route-badge ${dest.kind === "obs_dante" ? "is-obs-ok" : "is-dante-ok"}`,
              `✓ ${dest.label}`
            );
            if (dest.detail) pill.title = dest.detail;
            line.append(pill);
            if (dest.peerLabel) {
              line.append(makePeerJump(dest.entityId, dest.peerLabel));
            } else if (dest.entityId) {
              // Still make StageBox pill clickable? Keep clean text if no separate peer
            }
          } else {
            line.append(createEl("span", "tf-route-badge is-muted", dest.label));
          }
          destTd.append(line);
        }
        if (row.delayMeters || row.fedBy) {
          const bits = [
            row.delayMeters ? `${row.delayMeters} m delay` : "",
            row.fedBy ? `← ${row.fedBy}` : ""
          ].filter(Boolean);
          destTd.append(createEl("div", "tf-route-submeta", bits.join(" · ")));
        }
      }
      tr.append(destTd);
      tbody.append(tr);
    }

    table.append(thead, tbody);
    scroll.append(table);
    section.append(scroll);
    return section;
  };

  const buildDanteMatrixSection = () => {
    const model = buildDanteMatrixModel(patch, {
      showSpare: modalState.danteShowSpare,
      query: modalState.query
    });
    const section = createEl("section", "tf-table-section dm-section");
    const secHead = createEl("div", "tf-section-head");
    const summaryBits = [
      `${model.activeRouteCount} active subscriptions`,
      model.mismatchCount ? `${model.mismatchCount} TF1 input mismatch` : "",
      model.unpatchedWarningCount ? `${model.unpatchedWarningCount} unpatched OBS warnings` : ""
    ].filter(Boolean);
    secHead.append(
      createEl("h3", "", "Dante Network Routing Matrix (Transmitters → Receivers)"),
      createEl("span", "tf-section-count", summaryBits.join(" · "))
    );
    section.append(secHead);

    if (!model.rxGroups.length || !model.txGroups.length) {
      section.append(createEl("p", "muted-copy tf-empty-msg", "No Dante routes match this filter."));
      return section;
    }

    // Build flattened visible Tx columns (collapsing any collapsed Tx group into 1 summary col)
    const txColumns = [];
    for (const group of model.txGroups) {
      if (modalState.collapsedTxGroups.has(group.id)) {
        txColumns.push({ isGroupSummary: true, group, txIds: new Set(group.channels.map((c) => c.id)), isGroupEnd: true });
      } else {
        for (const [idx, ch] of group.channels.entries()) {
          txColumns.push({ isGroupSummary: false, group, channel: ch, isGroupEnd: idx === group.channels.length - 1 });
        }
      }
    }

    const scroll = createEl("div", `tf-table-scroll dm-table-scroll${modalState.danteShowSpare ? " is-wide" : ""}`);
    const table = createEl("table", "tf-patch-table dm-table");

    const thead = document.createElement("thead");
    const trGroup = document.createElement("tr");
    const cornerTh = createEl("th", "dm-corner-th");
    cornerTh.rowSpan = 2;
    cornerTh.colSpan = 2;
    const cornerInner = createEl("div", "dm-corner-inner");
    cornerInner.append(
      createEl("span", "dm-axis-tx", "Transmitters →"),
      createEl("span", "dm-axis-rx", "↓ Receivers")
    );
    cornerTh.append(cornerInner);
    trGroup.append(cornerTh);

    for (const group of model.txGroups) {
      const collapsed = modalState.collapsedTxGroups.has(group.id);
      const th = createEl("th", `dm-tx-group-th${collapsed ? " is-collapsed" : ""}`);
      th.colSpan = collapsed ? 1 : group.channels.length;
      th.scope = "colgroup";
      const wrap = createEl("div", "dm-group-head");
      const toggle = createEl("button", "dm-collapse-btn", collapsed ? "+" : "−");
      toggle.type = "button";
      toggle.title = collapsed ? `Expand ${group.label} transmitters` : `Collapse ${group.label} transmitters`;
      toggle.setAttribute("aria-expanded", String(!collapsed));
      toggle.addEventListener("click", () => {
        if (collapsed) modalState.collapsedTxGroups.delete(group.id);
        else modalState.collapsedTxGroups.add(group.id);
        renderBody();
      });
      const labelEl = createEl("span", "dm-group-name", collapsed ? group.shortName : `${group.label} (${group.channels.length})`);
      wrap.append(toggle, labelEl);
      th.append(wrap);
      trGroup.append(th);
    }

    const trCols = document.createElement("tr");
    for (const col of txColumns) {
      const th = createEl(
        "th",
        `dm-tx-col-th${col.isGroupSummary ? " is-summary-col" : ""}${col.channel && !col.channel.active ? " is-spare-col" : ""}${col.isGroupEnd ? " is-group-end" : ""}`
      );
      th.scope = "col";
      if (col.isGroupSummary) {
        th.append(createEl("span", "dm-vlabel", `${col.group.channels.length} Tx`));
        th.title = `${col.group.label} (${col.group.channels.length} transmitters collapsed)`;
      } else {
        const ch = col.channel;
        const vWrap = createEl("div", "dm-vlabel");
        vWrap.append(createEl("strong", "", ch.shortLabel));
        const normShort = String(ch.shortLabel ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "").replace(/^mtrx/, "matrix");
        const normDetail = String(ch.detailLabel ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "").replace(/^mtrx/, "matrix");
        if (ch.detailLabel && normDetail !== normShort) {
          vWrap.append(createEl("span", "dm-vsub", ch.detailLabel));
        }
        th.append(vWrap);
        th.title = `${col.group.label}:${ch.shortLabel}${ch.detailLabel ? ` (${ch.detailLabel})` : ""}${ch.slot ? ` · SLOT ${ch.slot}` : ""}`;
      }
      trCols.append(th);
    }
    thead.append(trGroup, trCols);

    const tbody = document.createElement("tbody");

    const makeCrosspointCell = (status, tooltip, { isSummary = false, isSpare = false, isGroupEnd = false } = {}) => {
      const td = createEl(
        "td",
        `dm-cell${isSummary ? " is-summary-cell" : ""}${isSpare ? " is-spare-cell" : ""}${isGroupEnd ? " is-group-end" : ""}${status ? ` is-${status}` : ""}`
      );
      if (tooltip) td.title = tooltip;
      if (status === "ok") {
        td.append(createEl("span", "dm-mark is-ok", "✓"));
      } else if (status === "mismatch") {
        td.append(createEl("span", "dm-mark is-warn", "⚠"));
      }
      return td;
    };

    for (const rxGroup of model.rxGroups) {
      const collapsed = modalState.collapsedRxGroups.has(rxGroup.id);
      const groupHasActive = rxGroup.channels.some((r) => Boolean(r.txId));
      const groupHasWarn = rxGroup.channels.some((r) => r.status === "mismatch" || r.status === "unpatched");

      // Receiver device group summary row (just like Dante Controller's device header row!)
      const gTr = createEl("tr", `dm-rx-group-row${collapsed ? " is-collapsed" : ""}`);
      const gLabelTd = createEl("td", "dm-rx-group-td");
      const gWrap = createEl("div", "dm-group-head");
      const gToggle = createEl("button", "dm-collapse-btn", collapsed ? "+" : "−");
      gToggle.type = "button";
      gToggle.title = collapsed ? `Expand ${rxGroup.label} receivers` : `Collapse ${rxGroup.label} receivers`;
      gToggle.setAttribute("aria-expanded", String(!collapsed));
      gToggle.addEventListener("click", () => {
        if (collapsed) modalState.collapsedRxGroups.delete(rxGroup.id);
        else modalState.collapsedRxGroups.add(rxGroup.id);
        renderBody();
      });
      gWrap.append(
        gToggle,
        createEl("strong", "dm-group-name", rxGroup.label),
        createEl("span", "dm-group-sub", `${rxGroup.shortName} · ${rxGroup.channels.length}`)
      );
      gLabelTd.append(gWrap);

      const gStatusTd = createEl("td", "dm-status-cell");
      if (groupHasWarn && !groupHasActive) {
        gStatusTd.append(createEl("span", "dm-mark is-warn", "⚠"));
      } else if (groupHasActive) {
        gStatusTd.append(createEl("span", `dm-mark ${groupHasWarn ? "is-mixed" : "is-ok"}`, groupHasWarn ? "✓!" : "✓"));
        gStatusTd.title = groupHasWarn
          ? `${rxGroup.label}: active Dante subscriptions with warning/mismatch`
          : `${rxGroup.label}: active Dante subscriptions`;
      }
      gTr.append(gLabelTd, gStatusTd);

      for (const col of txColumns) {
        const matchingRows = col.isGroupSummary
          ? rxGroup.channels.filter((r) => r.txId && col.txIds.has(r.txId))
          : rxGroup.channels.filter((r) => r.txId === col.channel.id);
        const status = matchingRows.length
          ? (matchingRows.some((r) => r.status === "mismatch") ? "mismatch" : "ok")
          : "";
        const tip = matchingRows.length
          ? `${col.group.label}${col.channel ? `:${col.channel.shortLabel}` : ""} → ${rxGroup.label} (${matchingRows.map((r) => r.ch).join(", ")})`
          : "";
        gTr.append(makeCrosspointCell(status, tip, {
          isSummary: true,
          isSpare: Boolean(col.channel && !col.channel.active),
          isGroupEnd: col.isGroupEnd
        }));
      }
      tbody.append(gTr);

      if (collapsed) continue;

      for (const rx of rxGroup.channels) {
        const rTr = createEl(
          "tr",
          `dm-rx-row${rx.status === "mismatch" ? " is-mismatch" : ""}${rx.status === "unpatched" ? " is-unpatched-warn" : ""}${rx.status === "unsubscribed" ? " is-unsubscribed" : ""}`
        );
        const labelTd = createEl("td", "dm-rx-label-td");
        const labelWrap = createEl("div", "dm-rx-label-wrap");
        labelWrap.append(createEl("span", "dm-rx-ch", rx.ch));
        if (rx.peerLabel && rx.entityId) {
          labelWrap.append(makePeerJump(rx.entityId, rx.name !== rx.peerLabel ? `${rx.name} · ${rx.peerLabel}` : rx.peerLabel));
        } else if (rx.name) {
          labelWrap.append(createEl("span", "dm-rx-name", rx.name));
        }
        labelTd.append(labelWrap);
        if (rx.status === "mismatch") {
          labelTd.append(createEl("div", "tf-mismatch-caption", "TF1 set to local INPUT 6 (verify)"));
        }

        const statusTd = createEl("td", "dm-status-cell");
        if (rx.status === "ok") {
          statusTd.append(createEl("span", "dm-mark is-ok", "✓"));
          statusTd.title = rx.detail;
        } else if (rx.status === "mismatch" || rx.status === "unpatched") {
          statusTd.append(createEl("span", "dm-mark is-warn", "⚠"));
          statusTd.title = rx.detail;
        } else {
          statusTd.append(createEl("span", "tf-dash", "–"));
        }
        rTr.append(labelTd, statusTd);

        for (const col of txColumns) {
          const hit = col.isGroupSummary
            ? Boolean(rx.txId && col.txIds.has(rx.txId))
            : rx.txId === col.channel.id;
          const cellStatus = hit ? (rx.status === "mismatch" ? "mismatch" : "ok") : "";
          rTr.append(makeCrosspointCell(cellStatus, hit ? rx.detail : "", {
            isSummary: col.isGroupSummary,
            isSpare: Boolean(col.channel && !col.channel.active),
            isGroupEnd: col.isGroupEnd
          }));
        }
        tbody.append(rTr);
      }
    }

    table.append(thead, tbody);
    scroll.append(table);
    section.append(scroll);

    const legend = createEl("div", "dm-legend");
    const addLegend = (markClass, glyph, text) => {
      const item = createEl("span", "dm-legend-item");
      item.append(createEl("span", `dm-mark ${markClass}`, glyph), createEl("span", "", text));
      legend.append(item);
    };
    addLegend("is-ok", "✓", "Active Dante subscription");
    addLegend("is-warn", "⚠", "Mismatch / unpatched warning (CH 22 local INPUT 6; OBS Studio:3–4)");
    section.append(legend);
    return section;
  };

  const renderBody = ({ resetScroll = false } = {}) => {
    body.replaceChildren();
    if (resetScroll) body.scrollTop = 0;
    if (modalState.tab === "dante") {
      body.append(buildDanteMatrixSection());
      return;
    }
    const { inputs, outputs } = filterTf1PatchRows(patch, modalState);
    if (modalState.tab === "inputs" || modalState.tab === "both") {
      body.append(buildInputsSection(inputs));
    }
    if (modalState.tab === "outputs" || modalState.tab === "both") {
      body.append(buildOutputsSection(outputs));
    }
  };

  renderControls();
  renderBody();
  closeBtn.focus();

  return { close: dismiss };
}
