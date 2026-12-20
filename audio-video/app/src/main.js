import "./styles.css";
import { setup as bundledSetup, validateSetup } from "./validation.js";
import bundledLogicalLayout from "../../configuration/logical-layout.json";
import bundledPhysicalLayout from "../../configuration/physical-layout.json";
import {
  createLogicalPositions,
  getLogicalLoopConnectionIds,
  getLogicalCanvas,
  resolvePhysicalLayout,
  validateLogicalLayout
} from "./layouts.js";
import { applyDeviceBatchEdit, renameDeviceId } from "./configuration-editing.js";
import { getLogicalEntities } from "./configuration-model.js";

const app = document.querySelector("#app");
let setup = structuredClone(bundledSetup);
let logicalLayout = structuredClone(bundledLogicalLayout);
let physicalLayout = structuredClone(bundledPhysicalLayout);
let deviceById = new Map();
let entityById = new Map();
let connectionCounts = new Map();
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
  selectedConnectionId: null,
  selectedRegionId: null,
  selectedCanvasObjects: [],
  traceConnectionIds: new Set(),
  traceDirection: null,
  deviceSearch: "",
  deviceCategory: "all",
  deviceZone: "all",
  inventorySort: { field: "name", direction: 1 },
  selectedDeviceIds: new Set(),
  selectionAnchorId: null,
  inventoryPageSize: 25,
  activePresetId: setup.views.find((view) => view.id === "all")?.id ?? setup.views[0]?.id,
  activeMedium: "all",
  activeProtocol: "all",
  showUnconnected: false,
  logicalPositions: structuredClone(logicalLayout.positions),
  physicalLayout: structuredClone(originalPhysicalLayout),
  logicalCamera: { x: 0, y: 0, scale: 1 },
  physicalCamera: { x: 0, y: 0, scale: 1 },
  moveNode: false,
  spaceDown: false,
  contextMenu: null,
  placementCandidateId: null,
  pendingPlacement: null,
  showSidePanel: true
};

rebuildDeviceIndexes();

window.addEventListener("keyup", (event) => {
  if (event.key === " ") state.spaceDown = false;
});
window.addEventListener("blur", () => { state.spaceDown = false; });
document.addEventListener("pointerdown", (event) => {
  const menu = app.querySelector(".canvas-context-menu");
  if (menu && !menu.contains(event.target)) closeContextMenu();
});

app.innerHTML = `<main class="boot-screen"><span class="brand-mark" aria-hidden="true">AV</span><p>Loading configuration…</p></main>`;
initializeApp();

function rebuildDeviceIndexes() {
  deviceById = new Map(setup.devices.map((device) => [device.id, device]));
  entityById = new Map(getLogicalEntities(setup).map((entity) => [entity.id, entity]));
  connectionCounts = new Map();
  for (const connection of setup.connections) {
    for (const endpoint of [connection.from, connection.to]) {
      const deviceId = endpointDeviceId(endpoint);
      connectionCounts.set(deviceId, (connectionCounts.get(deviceId) ?? 0) + 1);
    }
  }
}

async function initializeApp() {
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
      editorState.available = true;
      editorState.message = "Local editor connected · changes save to this checkout.";
    } else {
      editorState.message = "Read-only preview · local configuration editing is unavailable.";
    }
  } catch (error) {
    editorState.message = `Read-only preview · local editor unavailable: ${error.message}`;
  }

  rebuildDeviceIndexes();
  const errors = [...validateSetup(setup), ...validateLogicalLayout(logicalLayout, getLogicalEntities(setup), setup.site.id, setup.connections)];
  try {
    const resolved = resolvePhysicalLayout(state.physicalLayout);
    for (const region of resolved.regions) {
      if (region.zone && !setup.site.zones?.includes(region.zone)) {
        errors.push(`/regions/${region.id}/zone: unknown site zone "${region.zone}"`);
      }
    }
    for (const deviceId of Object.keys(resolved.resolvedPlacements)) {
      if (!deviceById.has(deviceId)) errors.push(`/placements/${deviceId}: unknown device ID`);
    }
  } catch (error) {
    errors.push(`/physical-layout: ${error.message}`);
  }
  if (errors.length) {
    renderFatal("Configuration validation failed", errors);
    return;
  }

  renderApp();
  await refreshRepositoryStatus();
  window.setInterval(refreshRepositoryStatus, 5000);
}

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

function renderApp() {
  app.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <a class="brand-lockup" href="./" aria-label="CCIC-SV AV system map home">
          <span class="brand-mark" aria-hidden="true">AV</span>
          <span><strong>CCIC-SV</strong><small>Audio &amp; video system map</small></span>
        </a>
        <div class="header-meta">
          <div class="repo-status" id="repo-status" role="status" aria-live="polite"></div>
          <a class="source-link" href="https://github.com/binnneal/ccic-sv/tree/main/audio-video/configuration">Configuration source <span aria-hidden="true">↗</span></a>
        </div>
      </header>

      <main class="main-content">
        <nav class="mode-tabs" aria-label="System map views">
          ${[
            ["physical", "01", "Physical"],
            ["logical", "02", "Logical"],
            ["inventory", "03", "Device"]
          ].map(([id, number, label]) => `
            <button type="button" class="mode-tab ${state.page === id ? "active" : ""}" data-page="${id}" aria-current="${state.page === id ? "page" : "false"}">
              <span class="tab-number">${number}</span><span>${label}</span>
            </button>
          `).join("")}
        </nav>

        <section id="workspace" class="workspace" aria-live="polite"></section>
      </main>
    </div>
  `;

  for (const tab of app.querySelectorAll("[data-page]")) {
    tab.addEventListener("click", () => {
      state.page = tab.dataset.page;
      state.moveNode = false;
      renderApp();
    });
  }

  const workspace = app.querySelector("#workspace");
  if (state.page === "inventory") renderInventory(workspace);
  if (state.page === "logical") renderLogical(workspace);
  if (state.page === "physical") renderPhysical(workspace);
  workspace.querySelector("[data-action='toggle-side-panel']")?.addEventListener("click", () => {
    state.showSidePanel = !state.showSidePanel;
    renderApp();
  });
  renderRepositoryStatus();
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
  closeModal(true);
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <section class="app-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <header class="modal-header"><h2 id="modal-title">${escapeHtml(title)}</h2><button type="button" class="modal-close" aria-label="Close dialog">×</button></header>
      <div class="modal-body">${content}</div>
    </section>
  `;
  app.append(backdrop);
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

function closeModal(force = false) {
  const backdrop = app.querySelector(".modal-backdrop");
  if (!backdrop) return;
  const form = backdrop.querySelector("[data-device-form], [data-batch-edit-form], [data-region-form]");
  const placementPicker = backdrop.querySelector(".placement-device-list");
  if (!force && form?.dataset.dirty === "true" &&
      !window.confirm("Discard the unsaved configuration edits?")) return;
  backdrop.remove();
  if (form) {
    editorState.pendingChanges = false;
    renderRepositoryStatus();
  }
  if (placementPicker) {
    state.pendingPlacement = null;
    state.placementCandidateId = null;
    if (state.page === "physical") renderPhysicalScene(app.querySelector("#workspace"));
  }
}

function showDeviceForm(deviceId = null, placement = null) {
  if (!editorState.available) {
    showModal("Local editing unavailable", `<p>This view is read-only. Run the viewer from the repository checkout to edit configuration files locally.</p>`);
    return;
  }
  const device = deviceId ? deviceById.get(deviceId) : null;
  const zones = setup.site.zones ?? [...new Set(setup.devices.map((item) => item.zone))];
  const categories = ["source", "converter", "mixer", "switcher", "amplifier", "speaker", "network", "streaming", "display"];
  const portRows = device?.ports.map(renderPortRow).join("") ?? "";
  const zone = device?.zone ?? placement?.zone ?? zones[0] ?? "";
  const modal = showModal(device ? "Edit device group" : "Create device group", `
    <form class="device-form" data-device-form>
      <p class="form-intro">Changes are validated and saved to the local repository configuration. They are not submitted automatically.</p>
      <div class="form-grid">
        <label>Device ID<input name="id" value="${escapeHtml(device?.id ?? "")}" placeholder="generated_from_name" pattern="[a-zA-Z0-9_\\-]+"></label>
        <label>Device name<input name="name" value="${escapeHtml(device?.name ?? "")}" required maxlength="120"></label>
        <label>Type<select name="category" required>${categories.map((item) => `<option value="${item}" ${item === device?.category ? "selected" : ""}>${escapeHtml(titleCase(item))}</option>`).join("")}</select></label>
        <label>Location / zone<select name="zone" required>${zones.map((item) => `<option value="${escapeHtml(item)}" ${item === zone ? "selected" : ""}>${escapeHtml(item)}</option>`).join("")}</select></label>
        <label>Model<input name="model" value="${escapeHtml(device?.model ?? "")}" maxlength="120"></label>
        <label>Grouped quantity<input name="quantity" type="number" min="1" step="1" value="${device?.quantity ?? ""}" placeholder="Optional"></label>
      </div>
      <label class="form-wide">Notes<textarea name="notes" rows="3" maxlength="1000">${escapeHtml(device?.notes ?? "")}</textarea></label>
      <section class="port-editor-section">
        <div class="form-section-heading"><div><h3>Ports</h3><p>Keep existing IDs for ports used by connections.</p></div><button type="button" class="secondary-button" data-add-port>＋ Add port</button></div>
        <div class="port-editor-list">${portRows}</div>
      </section>
      <div class="form-error" id="device-form-errors" role="alert" hidden></div>
      <div class="form-actions"><button type="button" class="secondary-button" data-cancel-form>Cancel</button><button type="submit" class="primary-button">${editorState.saving ? "Saving…" : "Save to local config"}</button></div>
    </form>
  `);
  const form = modal.querySelector("[data-device-form]");
  form.dataset.originalId = device?.id ?? "";
  form.addEventListener("input", () => markDeviceFormDirty(form));
  form.addEventListener("change", () => markDeviceFormDirty(form));
  modal.querySelector("[data-cancel-form]").addEventListener("click", () => closeModal());
  modal.querySelector("[data-add-port]").addEventListener("click", () => {
    modal.querySelector(".port-editor-list").insertAdjacentHTML("beforeend", renderPortRow());
    markDeviceFormDirty(form);
    bindPortRemoval(modal, form);
  });
  bindPortRemoval(modal, form);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    saveDeviceForm(form, device, placement);
  });
}

function showBatchDeviceForm() {
  const selectedIds = [...state.selectedDeviceIds];
  const selectedDevices = setup.devices.filter((device) => state.selectedDeviceIds.has(device.id));
  if (!editorState.available || !selectedDevices.length) return;
  const zones = setup.site.zones ?? [...new Set(setup.devices.map((device) => device.zone))];
  const categories = ["source", "converter", "mixer", "switcher", "amplifier", "speaker", "network", "streaming", "display"];
  const modal = showModal("Batch edit device groups", `
    <form class="device-form" data-batch-edit-form>
      <p class="form-intro">Apply only the fields you choose to ${selectedDevices.length} selected physical device group${selectedDevices.length === 1 ? "" : "s"}. IDs, names, ports, and quantities stay unchanged.</p>
      <ul class="changed-file-list">${selectedDevices.map((device) => `<li>${escapeHtml(device.name)}</li>`).join("")}</ul>
      <div class="form-grid">
        <label>Device type<select name="category"><option value="">Leave unchanged</option>${categories.map((category) => `<option value="${category}">${escapeHtml(titleCase(category))}</option>`).join("")}</select></label>
        <label>Location<select name="zone"><option value="">Leave unchanged</option>${zones.map((zone) => `<option value="${escapeHtml(zone)}">${escapeHtml(zone)}</option>`).join("")}</select></label>
      </div>
      <div class="form-error" id="device-form-errors" role="alert" hidden></div>
      <div class="form-actions"><button type="button" class="secondary-button" data-cancel-form>Cancel</button><button type="submit" class="primary-button">Apply to selected groups</button></div>
    </form>
  `);
  const form = modal.querySelector("[data-batch-edit-form]");
  form.addEventListener("input", () => markDeviceFormDirty(form));
  form.addEventListener("change", () => markDeviceFormDirty(form));
  modal.querySelector("[data-cancel-form]").addEventListener("click", () => closeModal());
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (editorState.saving) return;
    let nextSetup;
    try {
      nextSetup = applyDeviceBatchEdit(setup, selectedIds, {
        category: form.elements.category.value,
        zone: form.elements.zone.value
      });
    } catch (error) {
      showFormErrors(form, [error.message]);
      return;
    }

    const nextLogical = {
      ...structuredClone(logicalLayout),
      positions: { ...state.logicalPositions }
    };
    const saved = await persistConfiguration(nextSetup, nextLogical, structuredClone(state.physicalLayout), form);
    if (saved) {
      state.selectedDeviceIds.clear();
      state.selectionAnchorId = null;
      setCanvasSelection([]);
      renderApp();
    }
  });
}

function renderPortRow(port = {}) {
  return `
    <div class="port-editor-row" data-port-id="${escapeHtml(port.id ?? "")}">
      <label>Port ID<input data-port-field="id" value="${escapeHtml(port.id ?? "")}" required pattern="[a-zA-Z0-9_\\-]+" ${port.id ? "readonly" : ""}></label>
      <label>Label<input data-port-field="label" value="${escapeHtml(port.label ?? "")}" required></label>
      <label>Direction<select data-port-field="direction"><option value="input" ${port.direction === "input" ? "selected" : ""}>Input</option><option value="output" ${port.direction === "output" ? "selected" : ""}>Output</option><option value="bidirectional" ${port.direction === "bidirectional" ? "selected" : ""}>Bidirectional</option></select></label>
      <label>Medium<select data-port-field="medium"><option value="analog" ${port.medium === "analog" ? "selected" : ""}>Analog</option><option value="digital" ${port.medium === "digital" ? "selected" : ""}>Digital</option><option value="ip" ${port.medium === "ip" ? "selected" : ""}>IP</option></select></label>
      <label>Protocol<input data-port-field="protocol" value="${escapeHtml(port.protocol ?? "")}" required></label>
      <label>Channel<input data-port-field="channel" value="${escapeHtml(port.channel ?? "")}"></label>
      <label class="port-notes">Port notes<input data-port-field="notes" value="${escapeHtml(port.notes ?? "")}"></label>
      <button type="button" class="text-button remove-port" data-remove-port aria-label="Remove port ${escapeHtml(port.label ?? port.id ?? "")}">Remove</button>
    </div>
  `;
}

function bindPortRemoval(modal, form) {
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
        const detail = dependencies.map((connection) => connection.id).join(", ");
        if (!window.confirm(`Port ${portId} is used by ${dependencies.length} connection(s): ${detail}. Removing it will also remove those connections. Continue?`)) return;
        const removed = new Set(JSON.parse(form.dataset.removeConnectionIds ?? "[]"));
        dependencies.forEach((connection) => removed.add(connection.id));
        form.dataset.removeConnectionIds = JSON.stringify([...removed]);
      }
      row.remove();
      markDeviceFormDirty(form);
    });
  });
}

function markDeviceFormDirty(form) {
  form.dataset.dirty = "true";
  editorState.pendingChanges = true;
  renderRepositoryStatus();
}

async function saveDeviceForm(form, existingDevice, placement) {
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

  const device = {
    ...(existingDevice ?? {}),
    id: existingDevice?.id ?? id,
    name,
    zone: form.elements.zone.value,
    category: form.elements.category.value,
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

  let nextSetup = structuredClone(setup);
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
  if (placement) {
    nextPhysical.placements[id] = {
      parentId: placement.parentId,
      x: roundToTenth(placement.x),
      y: roundToTenth(placement.y)
    };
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
    setCanvasSelection([{ type: "device", id }]);
    state.contextMenu = null;
    state.placementCandidateId = null;
    state.pendingPlacement = null;
    renderApp();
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
  const hasPlacement = Boolean(state.physicalLayout.placements[deviceId]);
  const modal = showModal(`Delete ${device.name}?`, `
    <p>This removes the device record${hostedEndpoints.length ? ` and ${hostedEndpoints.length} hosted software endpoint${hostedEndpoints.length === 1 ? "" : "s"}` : ""}${dependentConnections.length ? ` and ${dependentConnections.length} connected signal${dependentConnections.length === 1 ? "" : "s"}` : ""}${hasPlacement ? ", plus its physical placement" : ""} from the local configuration.</p>
    ${hostedEndpoints.length ? `<ul class="changed-file-list">${hostedEndpoints.map((endpoint) => `<li>${escapeHtml(endpoint.name)} · hosted by this device</li>`).join("")}</ul>` : ""}
    ${dependentConnections.length ? `<ul class="changed-file-list">${dependentConnections.map((connection) => `<li>${escapeHtml(connection.id)} · ${escapeHtml(connection.from)} → ${escapeHtml(connection.to)}</li>`).join("")}</ul>` : ""}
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
    nextSetup.connections = nextSetup.connections.filter((connection) =>
      !removedEntityIds.has(endpointDeviceId(connection.from)) &&
      !removedEntityIds.has(endpointDeviceId(connection.to))
    );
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
    delete nextPhysical.placements[deviceId];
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
    for (const region of resolved.regions) {
      if (region.zone && !setupData.site.zones?.includes(region.zone)) {
        errors.push(`/regions/${region.id}/zone: unknown site zone "${region.zone}"`);
      }
    }
    for (const deviceId of Object.keys(resolved.resolvedPlacements)) {
      if (!ids.has(deviceId)) errors.push(`/placements/${deviceId}: unknown device ID`);
    }
  } catch (error) {
    errors.push(`/physical-layout: ${error.message}`);
  }
  return errors;
}

async function persistConfiguration(nextSetup, nextLogical, nextPhysical, form = null) {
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
  const submitButton = form?.querySelector('[type="submit"]');
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Saving…";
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
    state.logicalPositions = structuredClone(logicalLayout.positions);
    state.physicalLayout = structuredClone(physicalLayout);
    editorState.pendingChanges = false;
    rebuildDeviceIndexes();
    if (form) form.dataset.dirty = "false";
    renderApp();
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
    if (submitButton?.isConnected) {
      submitButton.disabled = false;
      submitButton.textContent = "Save to local config";
    }
  }
}

function saveCurrentLayouts() {
  const flowDirection = state.logicalFlowDirection;
  const nextLogical = {
    ...structuredClone(logicalLayout),
    flowDirection,
    canvas: getLogicalCanvas(flowDirection),
    positions: { ...state.logicalPositions }
  };
  return persistConfiguration(setup, nextLogical, structuredClone(state.physicalLayout));
}

window.addEventListener("beforeunload", (event) => {
  if (!editorState.pendingChanges) return;
  event.preventDefault();
  event.returnValue = "";
});

function renderInventory(workspace) {
  workspace.innerHTML = `
    <section class="filter-card">${deviceFilterControlsMarkup()}
      <button type="button" class="secondary-button" data-action="toggle-side-panel" aria-controls="inspector" aria-expanded="${state.showSidePanel}">${state.showSidePanel ? "Hide" : "Show"} details panel</button>
    </section>

    <div class="content-grid inventory-grid ${state.showSidePanel ? "" : "panel-hidden"}">
      <section class="surface table-surface">
        <div class="surface-heading">
          <div><p class="eyebrow">EQUIPMENT REGISTER</p><h2>All device groups</h2><span class="result-count" id="inventory-result-count"></span></div>
          ${editorState.available ? `<button type="button" class="primary-button" id="add-device">＋ Add device</button>` : ""}
        </div>
        ${editorState.available ? `
          <div class="inventory-selection-bar" id="inventory-selection-bar">
            <span id="inventory-selection-summary">No device groups selected · use Shift-click to select a range.</span>
            <div><button type="button" class="secondary-button" id="batch-edit-devices" disabled>Batch edit</button><button type="button" class="text-button" id="clear-device-selection" hidden>Clear selection</button></div>
          </div>
        ` : ""}
        <div class="table-scroll">
          <table class="inventory-table">
            <thead>
              <tr>
                ${editorState.available ? `<th scope="col" class="selection-column"><input type="checkbox" id="select-visible-devices" aria-label="Select all visible device groups"></th>` : ""}
                ${[
                  ["name", "Device"],
                  ["category", "Type"],
                  ["zone", "Location"],
                  ["quantity", "Qty"],
                  ["ports", "Ports"],
                  ["connections", "Links"]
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

function deviceFilterControlsMarkup() {
  const categories = [...new Set(setup.devices.map((device) => device.category))].sort();
  const zones = setup.site.zones ?? [...new Set(setup.devices.map((device) => device.zone))];
  return `
    <div class="search-control">
      <label for="device-search">Find equipment</label>
      <div class="input-with-icon"><span aria-hidden="true">⌕</span><input id="device-search" type="search" placeholder="Name, model, channel, notes…" value="${escapeHtml(state.deviceSearch)}"></div>
    </div>
    <div class="select-control">
      <label for="device-category">Device type</label>
      <select id="device-category"><option value="all">All types</option>${categories.map((category) => `<option value="${escapeHtml(category)}" ${state.deviceCategory === category ? "selected" : ""}>${escapeHtml(titleCase(category))}</option>`).join("")}</select>
    </div>
    <div class="select-control">
      <label for="device-zone">Location</label>
      <select id="device-zone"><option value="all">All locations</option>${zones.map((zone) => `<option value="${escapeHtml(zone)}" ${state.deviceZone === zone ? "selected" : ""}>${escapeHtml(zone)}</option>`).join("")}</select>
    </div>
    <button type="button" class="text-button clear-filters" id="clear-device-filters">Clear filters <span aria-hidden="true">↺</span></button>
  `;
}

function bindDeviceFilters(workspace, onChange) {
  const search = workspace.querySelector("#device-search");
  const category = workspace.querySelector("#device-category");
  const zone = workspace.querySelector("#device-zone");
  search.addEventListener("input", () => {
    state.deviceSearch = search.value;
    onChange();
  });
  category.addEventListener("change", () => {
    state.deviceCategory = category.value;
    onChange();
  });
  zone.addEventListener("change", () => {
    state.deviceZone = zone.value;
    onChange();
  });
  workspace.querySelector("#clear-device-filters").addEventListener("click", () => {
    state.deviceSearch = "";
    state.deviceCategory = "all";
    state.deviceZone = "all";
    search.value = "";
    category.value = "all";
    zone.value = "all";
    onChange();
  });
}

function renderInventoryTable(workspace) {
  const visible = getVisibleDevices();
  const body = workspace.querySelector("#inventory-body");
  const count = workspace.querySelector("#inventory-result-count");
  if (!body || !count) return;
  count.textContent = `${visible.length} of ${setup.devices.length} groups`;
  const selectionColumn = editorState.available;
  body.innerHTML = visible.length
    ? visible.map((device) => `
      <tr class="${state.selectedDeviceId === device.id ? "selected" : ""} ${state.selectedDeviceIds.has(device.id) ? "batch-selected" : ""}" data-device-row="${escapeHtml(device.id)}" tabindex="0" aria-label="Inspect ${escapeHtml(device.name)}"${device.notes ? ` title="${escapeHtml(device.notes)}"` : ""}>
        ${selectionColumn ? `<td class="selection-column"><input type="checkbox" data-select-device="${escapeHtml(device.id)}" aria-label="Select ${escapeHtml(device.name)}" ${state.selectedDeviceIds.has(device.id) ? "checked" : ""}></td>` : ""}
        <td><span class="device-name-cell">${escapeHtml(device.name)}${device.quantity > 1 ? `<span class="quantity-chip">×${device.quantity}</span>` : ""}</span><small>${escapeHtml(device.model ?? "Equipment group")}</small></td>
        <td><span class="category-pill category-${safeClass(device.category)}">${escapeHtml(titleCase(device.category))}</span></td>
        <td>${device.category === "converter"
          ? `<span class="inline-location">Inline</span><small>${escapeHtml(device.zone)}</small>`
          : escapeHtml(device.zone)}</td>
        <td>${device.quantity ?? "—"}</td>
        <td>${device.ports.length}</td>
        <td>${connectionCounts.get(device.id) ?? 0}</td>
      </tr>
    `).join("")
    : `<tr><td class="empty-cell" colspan="${selectionColumn ? 7 : 6}"><strong>No matching equipment</strong><span>Try another name or clear the filters.</span></td></tr>`;

  body.querySelectorAll("[data-device-row]").forEach((row) => {
    const select = () => selectDevice(row.dataset.deviceRow);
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

function getVisibleDevices() {
  const query = state.deviceSearch.trim().toLowerCase();
  return setup.devices
    .filter((device) => state.deviceCategory === "all" || device.category === state.deviceCategory)
    .filter((device) => state.deviceZone === "all" || device.zone === state.deviceZone)
    .filter((device) => {
      if (!query) return true;
      const values = [
        device.name,
        device.model,
        device.zone,
        device.category,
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
  if (field === "connections") return connectionCounts.get(device.id) ?? 0;
  if (field === "quantity") return device.quantity ?? 0;
  return String(device[field] ?? "").toLowerCase();
}

function renderLogical(workspace) {
  workspace.innerHTML = `
    <section class="canvas-toolbar">
      <div class="toolbar-filters">
        <div class="select-control">
          <label for="logical-flow-direction">Flow direction</label>
          <select id="logical-flow-direction" title="Switching direction transposes the current layout">
            <option value="left-to-right" ${state.logicalFlowDirection === "left-to-right" ? "selected" : ""}>Left to right</option>
            <option value="top-to-bottom" ${state.logicalFlowDirection === "top-to-bottom" ? "selected" : ""}>Top to bottom</option>
          </select>
        </div>
        <div class="select-control">
          <label for="signal-preset">Signal view</label>
          <select id="signal-preset">${setup.views.map((view) => `<option value="${escapeHtml(view.id)}" ${view.id === state.activePresetId ? "selected" : ""}>${escapeHtml(view.label)}</option>`).join("")}</select>
        </div>
        <div class="select-control">
          <label for="medium-filter">Medium</label>
          <select id="medium-filter">
            <option value="all">All media</option>
            ${[...new Set(setup.connections.map((connection) => connection.medium))].sort().map((medium) => `<option value="${escapeHtml(medium)}" ${medium === state.activeMedium ? "selected" : ""}>${escapeHtml(titleCase(medium))}</option>`).join("")}
          </select>
        </div>
        <div class="select-control">
          <label for="protocol-filter">Protocol</label>
          <select id="protocol-filter">
            <option value="all">All protocols</option>
            ${[...new Set(setup.connections.map((connection) => connection.protocol))].sort().map((protocol) => `<option value="${escapeHtml(protocol)}" ${protocol === state.activeProtocol ? "selected" : ""}>${escapeHtml(protocol)}</option>`).join("")}
          </select>
        </div>
        <label class="checkbox-control"><input id="show-unconnected" type="checkbox" ${state.showUnconnected ? "checked" : ""}> Show unconnected</label>
        <button type="button" class="text-button clear-filters" id="clear-logical-filters">Clear filters <span aria-hidden="true">↺</span></button>
      </div>
      <div class="canvas-actions">
        <button type="button" class="icon-button" data-zoom="out" aria-label="Zoom out">−</button>
        <button type="button" class="zoom-readout" data-zoom="reset" aria-label="Reset zoom to 100%">100%</button>
        <button type="button" class="icon-button" data-zoom="in" aria-label="Zoom in">+</button>
        <button type="button" class="secondary-button" data-action="fit">Fit</button>
        <button type="button" class="secondary-button" data-action="reset-layout">Reset layout</button>
        <button type="button" class="secondary-button" data-action="export-layout">Export layout</button>
        <button type="button" class="secondary-button" data-action="toggle-side-panel" aria-controls="inspector" aria-expanded="${state.showSidePanel}">${state.showSidePanel ? "Hide" : "Show"} details panel</button>
      </div>
    </section>
    <div class="content-grid canvas-grid ${state.showSidePanel ? "" : "panel-hidden"}">
      <section class="surface canvas-surface">
        <div class="canvas-caption"><span><strong>Signal flow</strong> · ${state.logicalFlowDirection === "left-to-right" ? "Left-to-right" : "Top-to-bottom"} DAG layers</span><span id="logical-count"></span></div>
        ${logicalCanvasMarkup()}
        <div class="legend" id="logical-legend"></div>
        <p class="gesture-hint">Drag nodes ${state.logicalFlowDirection === "left-to-right" ? "vertically within their flow column" : "horizontally within their flow row"} · Shift-drag to select · Shift-click to add/remove · Scroll to pan · Ctrl/⌘ + scroll or pinch to zoom · Space + drag to pan · + / − zoom, 0 reset, F fit, arrows pan or move across flow</p>
      </section>
      <aside class="surface inspector" id="inspector" aria-label="Selected object properties"></aside>
    </div>
  `;

  workspace.querySelector("#logical-flow-direction").addEventListener("change", (event) => {
    const flowDirection = event.target.value;
    if (flowDirection === state.logicalFlowDirection) return;
    state.logicalPositions = Object.fromEntries(
      Object.entries(state.logicalPositions).map(([id, position]) => [id, { x: position.y, y: position.x }])
    );
    state.logicalFlowDirection = flowDirection;
    logicalLayout = {
      ...logicalLayout,
      flowDirection,
      canvas: getLogicalCanvas(flowDirection),
      positions: { ...state.logicalPositions }
    };
    state.logicalCamera = { x: 0, y: 0, scale: 1 };
    renderLogical(workspace);
    fitCanvas("logical");
    if (editorState.available) void saveCurrentLayouts();
  });
  workspace.querySelector("#signal-preset").addEventListener("change", (event) => {
    state.activePresetId = event.target.value;
    state.traceConnectionIds.clear();
    renderLogical(workspace);
  });
  workspace.querySelector("#medium-filter").addEventListener("change", (event) => {
    state.activeMedium = event.target.value;
    state.traceConnectionIds.clear();
    renderLogical(workspace);
  });
  workspace.querySelector("#protocol-filter").addEventListener("change", (event) => {
    state.activeProtocol = event.target.value;
    state.traceConnectionIds.clear();
    renderLogical(workspace);
  });
  workspace.querySelector("#show-unconnected").addEventListener("change", (event) => {
    state.showUnconnected = event.target.checked;
    renderLogical(workspace);
  });
  workspace.querySelector("#clear-logical-filters").addEventListener("click", () => {
    state.activePresetId = setup.views.find((view) => view.id === "all")?.id ?? setup.views[0]?.id;
    state.activeMedium = "all";
    state.activeProtocol = "all";
    state.showUnconnected = false;
    state.traceConnectionIds.clear();
    state.traceDirection = null;
    renderLogical(workspace);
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
    renderLogical(workspace);
    void saveCurrentLayouts();
  });
  workspace.querySelector('[data-action="export-layout"]').addEventListener("click", () => downloadLayout("logical"));
  renderInspector(workspace.querySelector("#inspector"));
  renderLogicalScene(workspace);
  attachCanvasInteractions(workspace.querySelector("#logical-svg"), "logical", getLogicalCanvas(state.logicalFlowDirection), workspace);
}

function logicalCanvasMarkup() {
  const camera = state.logicalCamera;
  const canvas = getLogicalCanvas(state.logicalFlowDirection);
  return `<svg id="logical-svg" class="diagram-svg logical-svg" viewBox="0 0 ${canvas.width} ${canvas.height}" role="application" aria-label="Interactive ${state.logicalFlowDirection} wiring diagram" tabindex="0">
    <g id="logical-viewport" transform="translate(${camera.x} ${camera.y}) scale(${camera.scale})"></g>
  </svg>`;
}

function renderLogicalScene(workspace) {
  const viewport = workspace.querySelector("#logical-viewport");
  if (!viewport) return;
  const preset = setup.views.find((view) => view.id === state.activePresetId) ?? setup.views[0];
  const visibleConnections = getVisibleConnections(preset);
  const visibleIds = new Set();
  for (const connection of visibleConnections) {
    visibleIds.add(endpointDeviceId(connection.from));
    visibleIds.add(endpointDeviceId(connection.to));
  }
  for (const endpoint of setup.softwareEndpoints) {
    if (visibleIds.has(endpoint.id) && endpoint.hostDeviceId) visibleIds.add(endpoint.hostDeviceId);
  }
  const visibleEntities = getLogicalEntities(setup).filter((entity) =>
    state.showUnconnected || visibleIds.has(entity.id)
  );
  const horizontal = state.logicalFlowDirection === "left-to-right";
  const canvas = getLogicalCanvas(state.logicalFlowDirection);
  const defaultPositions = createLogicalPositions(getLogicalEntities(setup), setup.connections, state.logicalFlowDirection);
  const flowColumns = [...new Set(Object.values(defaultPositions).map((position) => horizontal ? position.x : position.y))]
    .sort((a, b) => a - b);

  workspace.querySelector("#logical-count").textContent = `${visibleEntities.length} nodes · ${visibleConnections.length} connections`;
  workspace.querySelector("#logical-legend").innerHTML = protocolLegend(
    visibleConnections,
    visibleEntities.some((entity) => entity.hostDeviceId)
  );

  const zones = flowColumns.map((coordinate, index) => horizontal
    ? `<g class="zone-column">
        <rect x="${coordinate - 90}" y="42" width="180" height="${canvas.height - 122}" rx="18"></rect>
        <text x="${coordinate - 74}" y="76" class="zone-label">FLOW ${index + 1}</text>
      </g>`
    : `<g class="zone-column">
        <rect x="42" y="${coordinate - 90}" width="${canvas.width - 84}" height="180" rx="18"></rect>
        <text x="64" y="${coordinate - 64}" class="zone-label">FLOW ${index + 1}</text>
      </g>`
  ).join("");

  const logicalLoopIds = getLogicalLoopConnectionIds(getLogicalEntities(setup), setup.connections);
  const edges = visibleConnections.map((connection) => {
    const sourceId = endpointDeviceId(connection.from);
    const destinationId = endpointDeviceId(connection.to);
    const source = state.logicalPositions[sourceId];
    const destination = state.logicalPositions[destinationId];
    const isLoop = logicalLoopIds.has(connection.id);
    const path = connectionPath(source, destination, sourceId, destinationId, isLoop, state.logicalFlowDirection);
    const related = state.traceConnectionIds.has(connection.id) ||
      isCanvasObjectSelected("connection", connection.id) ||
      state.selectedDeviceId === sourceId || state.selectedDeviceId === destinationId;
    const faded = (state.traceConnectionIds.size && !state.traceConnectionIds.has(connection.id)) ||
      (state.selectedConnectionId && state.selectedConnectionId !== connection.id);
    return `<path class="wire ${protocolClass(connection.protocol)} ${isLoop ? "loop-wire" : ""} ${related ? "related" : ""} ${faded ? "faded" : ""} ${isCanvasObjectSelected("connection", connection.id) || state.selectedConnectionId === connection.id ? "selected-wire" : ""}"
      data-connection-id="${escapeHtml(connection.id)}" d="${path}" marker-end="url(#wire-arrow)">
      <title>${escapeHtml(`${connection.id}: ${connection.from} → ${connection.to} · ${connection.protocol} · ${connection.domains.join(", ")}`)}${connection.notes ? ` · ${escapeHtml(connection.notes)}` : ""}</title>
    </path>`;
  }).join("");

  const hostingRelations = setup.softwareEndpoints
    .filter((endpoint) => endpoint.hostDeviceId && visibleIds.has(endpoint.id))
    .map((endpoint) => {
      const host = state.logicalPositions[endpoint.hostDeviceId];
      const software = state.logicalPositions[endpoint.id];
      const path = connectionPath(host, software, endpoint.hostDeviceId, endpoint.id, false, state.logicalFlowDirection);
      return `<path class="hosting-link" d="${path}"><title>${escapeHtml(`${endpoint.name} runs on ${entityById.get(endpoint.hostDeviceId)?.name ?? endpoint.hostDeviceId}`)}</title></path>`;
    }).join("");

  const nodes = visibleEntities.map((device) => {
    const position = state.logicalPositions[device.id];
    const selected = isCanvasObjectSelected("device", device.id) || state.selectedDeviceId === device.id;
    const related = state.traceConnectionIds.size && visibleConnections.some((connection) =>
      state.traceConnectionIds.has(connection.id) &&
      [endpointDeviceId(connection.from), endpointDeviceId(connection.to)].includes(device.id)
    );
    const faded = state.traceConnectionIds.size && !related && !selected;
    const ports = device.ports.slice(0, 3).map((port) => port.label).join(" · ");
    const quantity = device.quantity > 1 ? `<text class="svg-quantity" x="78" y="-25">×${device.quantity}</text>` : "";
    const nodeType = device.entityType === "device" ? titleCase(device.category) : titleCase(device.entityType);
    const hostingNote = device.hostName ? ` · hosted on ${device.hostName}` : "";
      const inlineConverter = device.entityType === "device" && device.category === "converter";
      if (inlineConverter) {
        return `<g class="device-node converter-node ${selected ? "selected-node" : ""} ${faded ? "faded" : ""}" data-device-id="${escapeHtml(device.id)}" transform="translate(${position.x} ${position.y})" tabindex="-1" role="button" aria-label="${escapeHtml(`${device.name} · inline converter`)}">
          <circle class="converter-node-disc" r="15"></circle>
          <text class="converter-node-glyph" y="4">↔</text>
          <text class="converter-node-label" y="27">Inline</text>
          <title>${escapeHtml(`${device.name} · Inline · physical zone ${device.zone} · ${device.ports.length} ports`)}${device.notes ? ` · ${escapeHtml(device.notes)}` : ""}</title>
        </g>`;
      }
    return `<g class="device-node ${device.entityType === "device" ? "" : "software-node"} ${selected ? "selected-node" : ""} ${faded ? "faded" : ""}" data-device-id="${escapeHtml(device.id)}" transform="translate(${position.x} ${position.y})" tabindex="-1" role="button" aria-label="${escapeHtml(device.name)}">
      <rect class="node-card" x="-96" y="-43" width="192" height="86" rx="13"></rect>
      <circle class="node-category" cx="-75" cy="-19" r="6"></circle>
      <text class="node-category-label" x="-61" y="-15">${escapeHtml(nodeType)} · ${escapeHtml(device.logicalLocation)}</text>
      ${quantity}
      <text class="node-name" x="-79" y="7">${escapeHtml(truncate(device.name, 24))}</text>
      <text class="node-ports" x="-79" y="28">${escapeHtml(truncate(ports || "No ports configured", 29))}</text>
      <title>${escapeHtml(`${device.name} · ${device.zone} · ${device.ports.length} ports${hostingNote}`)}${device.notes ? ` · ${escapeHtml(device.notes)}` : ""}</title>
    </g>`;
  }).join("");

  viewport.innerHTML = `
    <defs>
      <marker id="wire-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth">
        <path d="M0,0 L8,4 L0,8 z" fill="context-stroke"></path>
      </marker>
    </defs>
    ${zones}
    <g class="hosting-layer">${hostingRelations}</g>
    <g class="wire-layer">${edges}</g>
    <g class="node-layer">${nodes}</g>
  `;
  viewport.setAttribute("transform", cameraTransform(state.logicalCamera));
}

function getVisibleConnections(preset) {
  return setup.connections.filter((connection) => {
    const matchesDomain = connection.domains.some((domain) => preset.domains.includes(domain));
    const matchesMedium = preset.media.includes(connection.medium);
    const matchesActiveMedium = state.activeMedium === "all" || connection.medium === state.activeMedium;
    const matchesProtocol = state.activeProtocol === "all" || connection.protocol === state.activeProtocol;
    const matchesTrace = state.traceConnectionIds.size === 0 || state.traceConnectionIds.has(connection.id);
    return matchesDomain && matchesMedium && matchesActiveMedium && matchesProtocol && matchesTrace;
  });
}

function renderPhysical(workspace) {
  const physical = resolvePhysicalLayout(state.physicalLayout);
  workspace.innerHTML = `
    <section class="canvas-toolbar physical-toolbar">
      <div class="toolbar-filters">${deviceFilterControlsMarkup()}</div>
      <div class="canvas-actions">
        <button type="button" class="icon-button" data-zoom="out" aria-label="Zoom out">−</button>
        <button type="button" class="zoom-readout" data-zoom="reset" aria-label="Reset zoom to 100%">100%</button>
        <button type="button" class="icon-button" data-zoom="in" aria-label="Zoom in">+</button>
        <button type="button" class="secondary-button" data-action="fit">Fit</button>
        ${editorState.available ? `<button type="button" class="secondary-button" data-action="add-region">＋ Add region</button>` : ""}
        <button type="button" class="secondary-button" data-action="reset-layout">Reset layout</button>
        <button type="button" class="secondary-button" data-action="export-layout">Export layout</button>
        <button type="button" class="secondary-button" data-action="toggle-side-panel" aria-controls="physical-sidebar" aria-expanded="${state.showSidePanel}">${state.showSidePanel ? "Hide" : "Show"} details panel</button>
      </div>
    </section>
    <div class="content-grid physical-grid ${state.showSidePanel ? "" : "panel-hidden"}">
      <section class="surface physical-surface">
        <div class="canvas-caption"><span><strong>Approximate floor plan</strong> · ${physical.canvas.width} × ${physical.canvas.height} ${escapeHtml(physical.coordinateSystem.units)} · provisional</span><span>↑ Stage/front · right is audience-right · Drag a marker to adjust · Right-click to place</span></div>
        ${physicalCanvasMarkup()}
        <p class="gesture-hint">Click a region or device to inspect · Shift-drag to select objects · Shift-click to add/remove · Scroll to pan · Ctrl/⌘ + scroll or pinch to zoom · Space + drag to pan</p>
      </section>
      <aside class="surface physical-sidebar" id="physical-sidebar">
        <div class="surface-heading compact"><div><p class="eyebrow">PLACED EQUIPMENT</p><h2>Device groups</h2></div><span id="physical-device-count"></span></div>
        <div id="physical-device-list" class="physical-device-list"></div>
        <div class="unplaced-card" id="unplaced-card"></div>
        <div class="inspector physical-inspector" id="inspector" aria-label="Selected object properties"></div>
      </aside>
    </div>
  `;

  bindDeviceFilters(workspace, () => refreshPhysicalView(workspace));
  workspace.querySelectorAll("[data-zoom]").forEach((button) => {
    button.addEventListener("click", () => zoomCanvas("physical", button.dataset.zoom));
  });
  workspace.querySelector('[data-action="fit"]').addEventListener("click", () => fitCanvas("physical"));
  workspace.querySelector('[data-action="add-region"]')?.addEventListener("click", () => showRegionForm());
  workspace.querySelector('[data-action="reset-layout"]').addEventListener("click", () => {
    state.physicalLayout = structuredClone(originalPhysicalLayout);
    renderPhysical(workspace);
    void saveCurrentLayouts();
  });
  workspace.querySelector('[data-action="export-layout"]').addEventListener("click", () => downloadLayout("physical"));
  renderPhysicalList(workspace, physical);
  renderInspector(workspace.querySelector("#inspector"));
  renderPhysicalScene(workspace);
  attachCanvasInteractions(workspace.querySelector("#physical-svg"), "physical", {
    width: physical.canvas.width,
    height: physical.canvas.height,
    minX: -physical.canvas.width / 2,
    minY: -physical.canvas.height / 2
  }, workspace);
}

function physicalCanvasMarkup() {
  const camera = state.physicalCamera;
  const { width, height } = state.physicalLayout.canvas;
  return `<svg id="physical-svg" class="diagram-svg physical-svg" viewBox="${-width / 2} ${-height / 2} ${width} ${height}" role="application" aria-label="Interactive approximate auditorium floor plan" tabindex="0">
    <g id="physical-viewport" transform="${cameraTransform(camera)}"></g>
  </svg>`;
}

function renderPhysicalScene(workspace) {
  const viewport = workspace.querySelector("#physical-viewport");
  if (!viewport) return;
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const visibleDeviceIds = new Set(getVisibleDevices().map((device) => device.id));
  const { width: canvasWidth, height: canvasHeight } = physical.canvas;
  const units = physical.coordinateSystem.units;
  const regionShapes = physical.regions.map((region) => {
    const x = region.center.x - region.width / 2;
    const y = -region.center.y - region.height / 2;
    const isRoot = region.id === "auditorium";
    const selected = isCanvasObjectSelected("region", region.id) || state.selectedRegionId === region.id;
    return `<g class="plan-region region-${safeClass(region.id)} ${selected ? "selected-region" : ""}" data-region-id="${escapeHtml(region.id)}" tabindex="-1" role="button" aria-label="Select region: ${escapeHtml(region.label)}">
      <rect x="${x}" y="${y}" width="${region.width}" height="${region.height}" rx="${isRoot ? 0.3 : 0.25}"></rect>
      ${!["auditorium", "av_bench", "front_rack"].includes(region.id) ? `<text x="${x + 0.65}" y="${y + 1.4}" class="region-label">${escapeHtml(region.label)}</text>` : ""}
      <title>${escapeHtml(region.label)}${region.notes ? ` · ${escapeHtml(region.notes)}` : ""}</title>
    </g>`;
  }).join("");

  const seating = physical.regions.find((region) => region.id === "seating");
  const seatingTop = -seating.center.y - seating.height / 2;
  const sideAisle = physical.aisles.sideWidth;
  const centerHalf = physical.aisles.centerWidth / 2;
  const leftBankStart = -canvasWidth / 2 + sideAisle;
  const leftBankEnd = -centerHalf;
  const rightBankStart = centerHalf;
  const rightBankEnd = canvasWidth / 2 - sideAisle;
  const rowPitch = physical.seatingRows.pitch;
  const rowCount = physical.seatingRows.count;
  const rowInset = Math.max(0, (seating.height - (rowCount - 1) * rowPitch) / 2);
  const rows = Array.from({ length: rowCount }, (_, index) => {
    const y = seatingTop + rowInset + index * rowPitch;
    const leftBank = { x: leftBankStart, width: leftBankEnd - leftBankStart };
    const rightBank = { x: rightBankStart, width: rightBankEnd - rightBankStart };
    return [leftBank, rightBank].map((bank) =>
      `<path class="seat-row" d="M${bank.x} ${y} h${bank.width}"></path>`
    ).join("");
  }).join("");

  const aisleMarks = `
    <rect class="aisle" x="${-centerHalf}" y="${seatingTop}" width="${physical.aisles.centerWidth}" height="${seating.height}"></rect>
    <rect class="side-aisle" x="${-canvasWidth / 2}" y="${seatingTop}" width="${sideAisle}" height="${seating.height}"></rect>
    <rect class="side-aisle" x="${canvasWidth / 2 - sideAisle}" y="${seatingTop}" width="${sideAisle}" height="${seating.height}"></rect>
  `;
  const markers = Object.entries(physical.resolvedPlacements).map(([deviceId, placement]) => {
    const device = deviceById.get(deviceId);
    if (!device || !visibleDeviceIds.has(deviceId)) return "";
    const selected = isCanvasObjectSelected("device", deviceId) || state.selectedDeviceId === deviceId;
    const candidate = state.placementCandidateId === deviceId;
    const quantity = device.quantity > 1 ? ` ×${device.quantity}` : "";
    const label = physicalShortLabel(device);
    const converter = device.category === "converter";
    return `<g class="physical-marker ${converter ? "converter-marker" : ""} ${selected ? "selected-marker" : ""} ${candidate ? "placement-candidate" : ""}" data-device-id="${escapeHtml(deviceId)}" transform="translate(${placement.center.x} ${-placement.center.y})" tabindex="-1" role="button" aria-label="${escapeHtml(`${device.name}${quantity}`)}">
      ${converter ? `<circle class="marker-hit-area" r="1.2"></circle>` : ""}
      <circle class="marker-disc" r="${converter ? "0.58" : "0.9"}"></circle>
      ${converter ? "" : `<text class="marker-label" x="0" y="0.3">${escapeHtml(label)}</text>`}
      <title>${escapeHtml(`${device.name}${quantity} · ${device.zone}`)}${device.notes ? ` · ${escapeHtml(device.notes)}` : ""}${placement.note ? ` · ${escapeHtml(placement.note)}` : ""}</title>
    </g>`;
  }).join("");
  const frontRack = physical.regions.find((region) => region.id === "front_rack");
  const avBench = physical.regions.find((region) => region.id === "av_bench");
  const auditorium = physical.regions.find((region) => region.id === "auditorium");
  const rear = physical.regions.find((region) => region.id === "rear_foyer");

  viewport.innerHTML = `
    <defs>
      <pattern id="rear-grid" width="1" height="1" patternUnits="userSpaceOnUse">
        <path d="M1 0 H0 V1" fill="none" stroke="#e4e6df" stroke-width="0.05"></path>
      </pattern>
    </defs>
    <rect class="plan-paper" x="${-canvasWidth / 2}" y="${-canvasHeight / 2}" width="${canvasWidth}" height="${canvasHeight}"></rect>
    ${regionShapes}
    <rect class="rear-grid" x="${-canvasWidth / 2}" y="${-rear.center.y - rear.height / 2}" width="${canvasWidth}" height="${rear.height}"></rect>
    ${aisleMarks}
    <g class="seating-rows">${rows}</g>
    <text class="map-label" x="0" y="${-auditorium.height / 2 + 1.9}" text-anchor="middle">FRONT · STAGE / CHANCEL</text>
    <text class="map-label" x="0" y="${auditorium.height / 2 - 1}" text-anchor="middle">REAR WALL</text>
    <path class="dimension-line" d="M${-canvasWidth / 2 + 1} ${-canvasHeight / 2 - 0.7} H${canvasWidth / 2 - 1}"></path>
    <text class="dimension-label" x="0" y="${-canvasHeight / 2 - 1}" text-anchor="middle">≈ ${canvasWidth} ${escapeHtml(units)} wall-to-wall</text>
    <path class="dimension-line" d="M${canvasWidth / 2 + 0.6} ${-canvasHeight / 2 + 2} V${canvasHeight / 2 - 2}"></path>
    <text class="dimension-label" x="${canvasWidth / 2 + 1.6}" y="0" transform="rotate(90 ${canvasWidth / 2 + 1.6} 0)" text-anchor="middle">≈ ${canvasHeight} ${escapeHtml(units)} total length</text>
    <g class="special-region-label">
      <text x="${frontRack.center.x - frontRack.width / 2}" y="${-frontRack.center.y - frontRack.height / 2 - 0.5}">FRONT RACK · APPROX.</text>
      <text x="${avBench.center.x}" y="${-avBench.center.y - avBench.height / 2 - 0.5}" text-anchor="middle" class="av-label">AV BENCH · LEFT OF AISLE</text>
    </g>
    <g class="marker-layer">${markers}</g>
  `;
  viewport.setAttribute("transform", cameraTransform(state.physicalCamera));
}

function openPhysicalContextMenu(event, svg, workspace, keyboardDeviceId = null) {
  event.preventDefault();
  const bounds = svg.getBoundingClientRect();
  const marker = event.target?.closest?.("[data-device-id]");
  const deviceId = keyboardDeviceId ?? marker?.dataset.deviceId ?? null;
  const markerBounds = deviceId
    ? [...svg.querySelectorAll(".physical-marker")].find((item) => item.dataset.deviceId === deviceId)?.getBoundingClientRect()
    : null;
  const clientX = Number.isFinite(event.clientX) && event.clientX > 0
    ? event.clientX
    : markerBounds
      ? markerBounds.left + markerBounds.width / 2
      : bounds.left + bounds.width / 2;
  const clientY = Number.isFinite(event.clientY) && event.clientY > 0
    ? event.clientY
    : markerBounds
      ? markerBounds.top + markerBounds.height / 2
      : bounds.top + bounds.height / 2;
  const point = pointerToViewBox({ clientX, clientY }, svg, {
    minX: -state.physicalLayout.canvas.width / 2,
    minY: -state.physicalLayout.canvas.height / 2,
    width: state.physicalLayout.canvas.width,
    height: state.physicalLayout.canvas.height
  });
  const worldX = (point.x - state.physicalCamera.x) / state.physicalCamera.scale;
  const worldY = -(point.y - state.physicalCamera.y) / state.physicalCamera.scale;
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const parent = findContainingPhysicalRegion(physical, worldX, worldY);
  state.contextMenu = {
    x: Math.min(clientX, window.innerWidth - 235),
    y: Math.min(clientY, window.innerHeight - (deviceId ? 108 : 60)),
    deviceId,
    placement: parent
      ? {
          parentId: parent.id,
          x: roundToTenth(worldX - parent.center.x),
          y: roundToTenth(worldY - parent.center.y),
          zone: parent.zone
        }
      : null
  };
  renderPhysicalContextMenu(workspace);
}

function findContainingPhysicalRegion(physical, worldX, worldY) {
  const candidates = physical.regions.filter((region) =>
    Math.abs(worldX - region.center.x) <= region.width / 2 &&
    Math.abs(worldY - region.center.y) <= region.height / 2
  );
  const depth = (region) => {
    let value = 0;
    let current = region;
    while (current.parentId && current.parentId !== "canvas") {
      value += 1;
      current = physical.regions.find((item) => item.id === current.parentId);
      if (!current) break;
    }
    return value;
  };
  return candidates.sort((a, b) => depth(b) - depth(a))[0] ?? null;
}

function renderPhysicalContextMenu(workspace) {
  app.querySelector(".canvas-context-menu")?.remove();
  const context = state.contextMenu;
  if (!context) return;
  const menu = document.createElement("div");
  menu.className = "canvas-context-menu";
  menu.setAttribute("role", "menu");
  menu.style.left = `${Math.max(8, context.x)}px`;
  menu.style.top = `${Math.max(8, context.y)}px`;
  menu.innerHTML = `
    ${context.deviceId ? `<button type="button" role="menuitem" data-context-edit>Edit ${escapeHtml(deviceById.get(context.deviceId)?.name ?? "device")}</button><button type="button" role="menuitem" data-context-move>Move this device here</button>` : ""}
    <button type="button" role="menuitem" data-context-place ${context.placement ? "" : "disabled"}>${context.deviceId ? "Place another device here" : "Place / move device here"}</button>
    ${context.placement ? `<small>Destination: ${escapeHtml(context.placement.parentId)}</small>` : `<small>Choose a spot inside the floor plan.</small>`}
  `;
  app.append(menu);
  menu.querySelector("[data-context-edit]")?.addEventListener("click", () => {
    const id = context.deviceId;
    closeContextMenu();
    showDeviceForm(id);
  });
  menu.querySelector("[data-context-move]")?.addEventListener("click", () => {
    closeContextMenu();
    openPlacementPicker(context.placement, context.deviceId);
  });
  menu.querySelector("[data-context-place]")?.addEventListener("click", () => {
    closeContextMenu();
    openPlacementPicker(context.placement);
  });
}

function closeContextMenu() {
  state.contextMenu = null;
  app.querySelector(".canvas-context-menu")?.remove();
}

function openPlacementPicker(placement, initialDeviceId = null) {
  if (!placement) {
    showModal("Choose a spot inside the floor plan", `<p>Device groups must be placed inside a defined room or region.</p>`);
    return;
  }
  state.pendingPlacement = placement;
  state.placementCandidateId = initialDeviceId;
  const modal = showModal("Place or move a device", `
    <p>Destination: <strong>${escapeHtml(placement.parentId)}</strong> · center offset (${placement.x}, ${placement.y}) ${escapeHtml(state.physicalLayout.coordinateSystem.units)}.</p>
    <label class="picker-search">Find a device<input type="search" data-placement-search placeholder="Type a device name…" autocomplete="off"></label>
    <div class="placement-device-list" role="listbox" aria-label="Existing device groups"></div>
    <div class="placement-selection" aria-live="polite"></div>
    <div class="form-actions"><button type="button" class="secondary-button" data-create-at-location>＋ Create new device</button><button type="button" class="secondary-button" data-cancel-placement>Cancel</button></div>
  `);
  const list = modal.querySelector(".placement-device-list");
  const selection = modal.querySelector(".placement-selection");
  const search = modal.querySelector("[data-placement-search]");

  const renderChoices = () => {
    const query = search.value.trim().toLowerCase();
    const candidates = setup.devices.filter((device) =>
      device.name.toLowerCase().includes(query) || device.id.toLowerCase().includes(query)
    );
    list.innerHTML = candidates.map((device) => {
      const current = state.physicalLayout.placements[device.id];
      return `<button type="button" class="placement-choice ${state.placementCandidateId === device.id ? "selected" : ""}" role="option" aria-selected="${state.placementCandidateId === device.id}" data-placement-candidate="${escapeHtml(device.id)}">
        <strong>${escapeHtml(device.name)}</strong><small>${escapeHtml(device.zone)}${current ? " · already placed" : " · not placed"}</small>
      </button>`;
    }).join("") || `<p class="muted-copy">No matching devices.</p>`;
    list.querySelectorAll("[data-placement-candidate]").forEach((button) => {
      const choose = () => selectPlacementCandidate(button.dataset.placementCandidate);
      button.addEventListener("mouseenter", choose);
      button.addEventListener("focus", choose);
      button.addEventListener("click", choose);
    });
  };
  const selectPlacementCandidate = (deviceId) => {
    state.placementCandidateId = deviceId;
    renderPhysicalScene(app.querySelector("#workspace"));
    list.querySelectorAll("[data-placement-candidate]").forEach((button) => {
      const selected = button.dataset.placementCandidate === deviceId;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-selected", String(selected));
    });
    const device = deviceById.get(deviceId);
    const current = state.physicalLayout.placements[deviceId];
    selection.innerHTML = `
      <p><strong>${escapeHtml(device.name)}</strong>${current ? " is already on this map. Its marker is highlighted." : " has no placement on this map."} Saving will place this single device group at the selected point.</p>
      <button type="button" class="primary-button" data-confirm-placement>${current ? "Move here" : "Place here"}</button>
    `;
    selection.querySelector("[data-confirm-placement]").addEventListener("click", () => {
      placeExistingDevice(deviceId, placement);
    });
  };
  search.addEventListener("input", renderChoices);
  modal.querySelector("[data-create-at-location]").addEventListener("click", () => {
    state.placementCandidateId = null;
    renderPhysicalScene(app.querySelector("#workspace"));
    showDeviceForm(null, placement);
  });
  modal.querySelector("[data-cancel-placement]").addEventListener("click", () => closeModal());
  renderChoices();
  if (initialDeviceId) selectPlacementCandidate(initialDeviceId);
  else search.focus();
}

async function placeExistingDevice(deviceId, placement) {
  const nextPhysical = structuredClone(state.physicalLayout);
  nextPhysical.placements[deviceId] = {
    parentId: placement.parentId,
    x: placement.x,
    y: placement.y
  };
  const nextLogical = {
    ...structuredClone(logicalLayout),
    positions: { ...state.logicalPositions }
  };
  const saved = await persistConfiguration(setup, nextLogical, nextPhysical);
  if (saved) {
    setCanvasSelection([{ type: "device", id: deviceId }]);
    state.pendingPlacement = null;
    state.placementCandidateId = null;
    renderApp();
  }
}

function renderPhysicalList(workspace, physical) {
  const list = workspace.querySelector("#physical-device-list");
  const placedIds = new Set(Object.keys(physical.resolvedPlacements));
  const visibleDevices = getVisibleDevices();
  const unplaced = visibleDevices.filter((device) => !placedIds.has(device.id));
  const placed = visibleDevices.filter((device) => placedIds.has(device.id));
  workspace.querySelector("#physical-device-count").textContent = `${placed.length} / ${placedIds.size}`;
  list.innerHTML = placed.length ? placed.map((device) => `
    <button type="button" class="placed-device ${isCanvasObjectSelected("device", device.id) ? "active" : ""}" data-focus-device="${escapeHtml(device.id)}"${device.notes ? ` title="${escapeHtml(device.notes)}"` : ""}>
      <span class="device-index">${escapeHtml(physicalShortLabel(device))}</span>
      <span class="placed-name">${escapeHtml(device.name)}${device.quantity > 1 ? `<small>×${device.quantity}</small>` : ""}<small>${escapeHtml(device.zone)}</small></span>
    </button>
  `).join("") : `<p class="physical-empty-state">No placed groups match these filters.</p>`;
  list.querySelectorAll("[data-focus-device]").forEach((button) => {
    button.addEventListener("click", () => selectDevice(button.dataset.focusDevice));
  });
  const unplacedCard = workspace.querySelector("#unplaced-card");
  unplacedCard.hidden = !unplaced.length;
  unplacedCard.innerHTML = unplaced.length
    ? `<p class="eyebrow">NOT PLACED ON FLOOR PLAN</p><strong>${unplaced.map((device) => escapeHtml(device.name)).join(", ")}</strong><small>These device groups do not have a physical placement yet.</small>`
    : "";
}

function refreshPhysicalView(workspace) {
  const physical = resolvePhysicalLayout(state.physicalLayout);
  renderPhysicalList(workspace, physical);
  renderPhysicalScene(workspace);
}

function showRegionForm(regionId = null, initialParentId = null) {
  if (!editorState.available) return;
  const region = regionId ? state.physicalLayout.regions.find((item) => item.id === regionId) : null;
  if (regionId && !region) return;
  const resolved = resolvePhysicalLayout(state.physicalLayout);
  const descendants = region ? getDescendantRegionIds(state.physicalLayout, region.id) : new Set();
  const parentOptions = resolved.regions.filter((item) => item.id !== region?.id && !descendants.has(item.id));
  const parentId = region?.parentId ?? initialParentId ?? state.selectedRegionId ?? "auditorium";
  const parent = resolved.regions.find((item) => item.id === parentId);
  const zones = setup.site.zones ?? [];
  const rootRegion = region?.parentId === "canvas";
  const modal = showModal(region ? "Edit physical region" : "Create physical region", `
    <form class="device-form region-form" data-region-form>
    <p class="form-intro">Regions are nested rectangles. Their x/y values locate the center relative to the selected parent region's center; positive x is right and positive y is up.</p>
    <div class="form-grid">
      <label>Region name<input name="label" required maxlength="100" value="${escapeHtml(region?.label ?? "")}" placeholder="e.g. Camera platform"></label>
      ${rootRegion
        ? `<label>Parent<input value="Canvas (root region)" disabled><input type="hidden" name="parentId" value="canvas"></label>`
        : `<label>Parent region<select name="parentId" required>${parentOptions.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === parentId ? "selected" : ""}>${escapeHtml(item.label)}</option>`).join("")}</select></label>`}
      <label>Center x (${escapeHtml(state.physicalLayout.coordinateSystem.units)})<input name="x" type="number" step="0.1" required value="${region?.x ?? 0}"></label>
      <label>Center y (${escapeHtml(state.physicalLayout.coordinateSystem.units)})<input name="y" type="number" step="0.1" required value="${region?.y ?? 0}"></label>
      <label>Width (${escapeHtml(state.physicalLayout.coordinateSystem.units)})<input name="width" type="number" min="0.1" step="0.1" required value="${region?.width ?? roundToTenth((parent?.width ?? 10) / 2)}"></label>
      <label>Height (${escapeHtml(state.physicalLayout.coordinateSystem.units)})<input name="height" type="number" min="0.1" step="0.1" required value="${region?.height ?? roundToTenth((parent?.height ?? 10) / 2)}"></label>
      <label>Site zone<select name="zone"><option value="">No zone assignment</option>${zones.map((zone) => `<option value="${escapeHtml(zone)}" ${zone === region?.zone ? "selected" : ""}>${escapeHtml(zone)}</option>`).join("")}</select></label>
    </div>
    <p class="muted-copy">The full region must fit inside its parent. Resizing or moving a parent is rejected if its child regions or device placements no longer fit.</p>
    <div class="form-error" id="device-form-errors" role="alert" hidden></div>
    <div class="form-actions"><button type="button" class="secondary-button" data-cancel-form>Cancel</button><button type="submit" class="primary-button">Save to local config</button></div>
    </form>
  `);
  const form = modal.querySelector("[data-region-form]");
  form.addEventListener("input", () => markDeviceFormDirty(form));
  form.addEventListener("change", () => markDeviceFormDirty(form));
  modal.querySelector("[data-cancel-form]").addEventListener("click", () => closeModal());
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (editorState.saving) return;
    const updated = {
      ...(region ?? {}),
      id: region?.id ?? createRegionId(form.elements.label.value),
      label: form.elements.label.value.trim(),
      parentId: form.elements.parentId.value,
      x: Number(form.elements.x.value),
      y: Number(form.elements.y.value),
      width: Number(form.elements.width.value),
      height: Number(form.elements.height.value)
    };
    const zone = form.elements.zone.value;
    if (zone) updated.zone = zone;
    else delete updated.zone;

    const nextPhysical = structuredClone(state.physicalLayout);
    if (region) {
      nextPhysical.regions = nextPhysical.regions.map((item) => item.id === region.id ? updated : item);
    } else {
      nextPhysical.regions.push(updated);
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
    setCanvasSelection([{ type: "region", id: updated.id }]);
    renderApp();
    }
  });
}

function getDescendantRegionIds(layout, parentId) {
  const descendants = new Set();
  const pending = [parentId];
  while (pending.length) {
    const currentId = pending.pop();
    for (const region of layout.regions) {
    if (region.parentId !== currentId || descendants.has(region.id)) continue;
    descendants.add(region.id);
    pending.push(region.id);
    }
  }
  return descendants;
}

function createRegionId(label) {
  const base = label.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "new_region";
  let candidate = base;
  let suffix = 2;
  while (candidate === "canvas" || state.physicalLayout.regions.some((region) => region.id === candidate)) {
    candidate = `${base}_${suffix++}`;
  }
  return candidate;
}

function renderInspector(inspector) {
  if (!inspector) return;
  if (state.selectedCanvasObjects.length > 1) {
    inspector.innerHTML = renderMultiObjectInspector(state.selectedCanvasObjects);
    bindInspectorActions(inspector);
    return;
  }
  if (state.selectedRegionId) {
    inspector.innerHTML = renderRegionInspector(state.selectedRegionId);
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
        <h2>Select a node</h2><p>Choose an inventory row or a node on either map to see ports, host relationships, and connected signals.</p>
      </div>
    `;
    return;
  }

  const connections = setup.connections.filter((item) =>
    endpointDeviceId(item.from) === device.id || endpointDeviceId(item.to) === device.id
  );
  const quantityLine = device.quantity > 1
    ? `<div class="detail-line"><span>Grouped quantity</span><strong>${device.quantity} units</strong></div>`
    : "";
  const hostDevice = device.hostDeviceId ? deviceById.get(device.hostDeviceId) : null;
  const hostPortById = new Map((hostDevice?.ports ?? []).map((port) => [port.id, port]));
  const hostingLines = hostDevice
    ? `<div class="detail-line"><span>Runs on</span><strong>${escapeHtml(hostDevice.name)}</strong></div>`
    : device.entityType === "service"
      ? `<div class="detail-line"><span>Endpoint type</span><strong>External service</strong></div>`
      : "";
  const entityTitle = device.entityType === "device" ? "DEVICE GROUP" : `${titleCase(device.entityType)} ENDPOINT`;
  inspector.innerHTML = `
    <div class="inspector-head"><div><p class="eyebrow">${escapeHtml(entityTitle)}</p><h2>${escapeHtml(device.name)}</h2></div><span class="category-pill category-${safeClass(device.category)}">${escapeHtml(titleCase(device.category))}</span></div>
    <div class="detail-lines">
      <div class="detail-line"><span>Location</span><strong>${device.category === "converter" ? `Inline · ${escapeHtml(device.zone)}` : escapeHtml(device.zone)}</strong></div>
      ${device.model ? `<div class="detail-line"><span>Model</span><strong>${escapeHtml(device.model)}</strong></div>` : ""}
      ${quantityLine}
      ${hostingLines}
    </div>
    ${device.notes ? `<p class="notes-block">${escapeHtml(device.notes)}</p>` : ""}
    <div class="inspector-section"><div class="section-title"><h3>Ports</h3><span>${device.ports.length}</span></div>
      ${device.ports.length ? `<ul class="port-list">${device.ports.map((port) => `
        <li${port.notes ? ` title="${escapeHtml(port.notes)}"` : ""}><div><strong>${escapeHtml(port.label)}</strong><small>${escapeHtml(port.channel ?? port.id)}${port.hostPortId ? ` · Host port: ${escapeHtml(hostPortById.get(port.hostPortId)?.label ?? port.hostPortId)}` : ""}${port.notes ? ` · ${escapeHtml(port.notes)}` : ""}</small></div>
          <span class="port-meta">${escapeHtml(titleCase(port.direction))}<br>${escapeHtml(port.protocol)}</span></li>
      `).join("")}</ul>` : `<p class="muted-copy">No ports have been defined.</p>`}
    </div>
    <div class="inspector-section"><div class="section-title"><h3>Connected signals</h3><span>${connections.length}</span></div>
      ${connections.length ? `<ul class="connection-list">${connections.map((item) => `
        <li><button type="button" data-connection-select="${escapeHtml(item.id)}"${item.notes ? ` title="${escapeHtml(item.notes)}"` : ""}><span class="protocol-dot ${protocolClass(item.protocol)}"></span>
          <span><strong>${escapeHtml(item.protocol)}</strong><small>${escapeHtml(item.from)} → ${escapeHtml(item.to)}</small></span><span class="arrow">↗</span></button></li>
      `).join("")}</ul>` : `<p class="muted-copy">No connections configured.</p>`}
    </div>
    <div class="inspector-actions">
      ${editorState.available && device.entityType === "device" ? `<button type="button" class="primary-button" data-action="edit-device">Edit device</button><button type="button" class="danger-button" data-action="delete-device">Delete device</button>` : ""}
      <button type="button" class="secondary-button" data-trace="upstream">Trace upstream</button>
      <button type="button" class="secondary-button" data-trace="downstream">Trace downstream</button>
      ${state.page !== "inventory" ? `<button type="button" class="secondary-button" data-action="move-node">${state.moveNode ? "Finish move" : "Move node"}</button>` : ""}
      ${state.traceConnectionIds.size ? `<button type="button" class="text-button" data-action="clear-trace">Clear trace</button>` : ""}
    </div>
  `;
  bindInspectorActions(inspector);
}

function renderRegionInspector(regionId) {
  const region = state.physicalLayout.regions.find((item) => item.id === regionId);
  if (!region) return `<div class="inspector-empty"><h2>Region not found</h2></div>`;
  const resolved = resolvePhysicalLayout(state.physicalLayout);
  const parent = region.parentId === "canvas" ? null : resolved.regions.find((item) => item.id === region.parentId);
  const childCount = state.physicalLayout.regions.filter((item) => item.parentId === region.id).length;
  const placementCount = Object.values(state.physicalLayout.placements).filter((placement) => placement.parentId === region.id).length;
  const units = state.physicalLayout.coordinateSystem.units;
  return `
    <div class="inspector-head"><div><p class="eyebrow">PHYSICAL REGION · ${escapeHtml(region.id)}</p><h2>${escapeHtml(region.label)}</h2></div><span class="category-pill">Region</span></div>
    <div class="detail-lines">
      <div class="detail-line"><span>Parent region</span><strong>${escapeHtml(parent?.label ?? "Canvas (root)")}</strong></div>
      <div class="detail-line"><span>Center relative to parent</span><strong>x ${region.x}, y ${region.y} ${escapeHtml(units)}</strong></div>
      <div class="detail-line"><span>Dimensions</span><strong>${region.width} × ${region.height} ${escapeHtml(units)}</strong></div>
      ${region.zone ? `<div class="detail-line"><span>Site zone</span><strong>${escapeHtml(region.zone)}</strong></div>` : ""}
      <div class="detail-line"><span>Nested contents</span><strong>${childCount} child regions · ${placementCount} device groups</strong></div>
    </div>
    <div class="inspector-actions">
      ${editorState.available ? `<button type="button" class="primary-button" data-action="edit-region">Edit region</button><button type="button" class="secondary-button" data-action="add-child-region">Add child region</button>` : ""}
      <button type="button" class="text-button" data-action="clear-selection">Clear selection</button>
    </div>
  `;
}

function renderMultiObjectInspector(objects) {
  const units = state.physicalLayout.coordinateSystem.units;
  const items = objects.map(({ type, id }) => {
    if (type === "region") {
      const region = state.physicalLayout.regions.find((item) => item.id === id);
      if (!region) return "";
      const parent = region.parentId === "canvas"
        ? "Canvas (root)"
        : state.physicalLayout.regions.find((item) => item.id === region.parentId)?.label ?? region.parentId;
      return `<li><strong>${escapeHtml(region.label)}</strong><small>Region · parent ${escapeHtml(parent)} · center (${region.x}, ${region.y}) ${escapeHtml(units)} · ${region.width} × ${region.height} ${escapeHtml(units)}${region.zone ? ` · ${escapeHtml(region.zone)}` : ""}</small></li>`;
    }
    if (type === "connection") {
      const connection = setup.connections.find((item) => item.id === id);
      if (!connection) return "";
      return `<li><strong>${escapeHtml(connection.id)} · ${escapeHtml(connection.protocol)}</strong><small>Connection · ${escapeHtml(connection.from)} → ${escapeHtml(connection.to)} · ${escapeHtml(titleCase(connection.medium))} · ${connection.domains.map((domain) => escapeHtml(domain)).join(", ")}${connection.notes ? ` · ${escapeHtml(connection.notes)}` : ""}</small></li>`;
    }
    const device = entityById.get(id);
    if (!device) return "";
    const location = device.category === "converter" ? `Inline · ${device.zone}` : device.zone;
    const portProperties = device.ports.map((port) =>
      `${port.label} (${port.direction}, ${port.protocol})${port.hostPortId ? `, host port ${port.hostPortId}` : ""}`
    ).join("; ");
    const extraProperties = [
      device.model && `Model: ${device.model}`,
      device.quantity > 1 && `Quantity: ${device.quantity}`,
      device.hostName && `Runs on: ${device.hostName}`,
      device.notes && `Notes: ${device.notes}`
    ].filter(Boolean).join(" · ");
    return `<li><strong>${escapeHtml(device.name)}</strong><small>${escapeHtml(titleCase(device.entityType === "device" ? device.category : device.entityType))} · ${escapeHtml(location)} · Ports: ${escapeHtml(portProperties || "none")} · ${connectionCounts.get(id) ?? 0} connections${extraProperties ? ` · ${escapeHtml(extraProperties)}` : ""}</small></li>`;
  }).filter(Boolean).join("");
  return `
    <div class="inspector-head"><div><p class="eyebrow">MULTI-SELECTION</p><h2>${objects.length} objects selected</h2></div></div>
    <p class="muted-copy">Properties are shown for every selected object.</p>
    <ul class="multi-object-list">${items}</ul>
    <div class="inspector-actions"><button type="button" class="text-button" data-action="clear-selection">Clear selection</button></div>
  `;
}

function renderConnectionInspector(connection) {
  return `
    <div class="inspector-head"><div><p class="eyebrow">CONNECTION · ${escapeHtml(connection.id)}</p><h2>${escapeHtml(connection.protocol)}</h2></div><span class="protocol-dot ${protocolClass(connection.protocol)}"></span></div>
    <div class="detail-lines">
      <div class="detail-line"><span>From</span><strong>${escapeHtml(connection.from)}</strong></div>
      <div class="detail-line"><span>To</span><strong>${escapeHtml(connection.to)}</strong></div>
      <div class="detail-line"><span>Medium</span><strong>${escapeHtml(titleCase(connection.medium))}</strong></div>
      <div class="detail-line"><span>Domains</span><strong>${connection.domains.map((domain) => `<span class="domain-badge">${escapeHtml(domain)}</span>`).join(" ")}</strong></div>
    </div>
    ${connection.notes ? `<p class="notes-block">${escapeHtml(connection.notes)}</p>` : ""}
    <div class="inspector-actions">
      <button type="button" class="secondary-button" data-trace="upstream">Trace upstream</button>
      <button type="button" class="secondary-button" data-trace="downstream">Trace downstream</button>
      <button type="button" class="text-button" data-action="clear-selection">Clear selection</button>
    </div>
  `;
}

function bindInspectorActions(inspector) {
  inspector.querySelectorAll("[data-connection-select]").forEach((button) => {
    button.addEventListener("click", () => {
      setCanvasSelection([{ type: "connection", id: button.dataset.connectionSelect }]);
      state.page === "logical" ? renderApp() : renderInspector(inspector);
    });
  });
  inspector.querySelectorAll("[data-trace]").forEach((button) => {
    button.addEventListener("click", () => traceSignal(button.dataset.trace));
  });
  inspector.querySelector('[data-action="clear-trace"]')?.addEventListener("click", () => {
    state.traceConnectionIds.clear();
    state.traceDirection = null;
    renderApp();
  });
  inspector.querySelector('[data-action="clear-selection"]')?.addEventListener("click", () => {
    setCanvasSelection([]);
    renderApp();
  });
  inspector.querySelector('[data-action="edit-region"]')?.addEventListener("click", () => {
    showRegionForm(state.selectedRegionId);
  });
  inspector.querySelector('[data-action="add-child-region"]')?.addEventListener("click", () => {
    showRegionForm(null, state.selectedRegionId);
  });
  inspector.querySelector('[data-action="move-node"]')?.addEventListener("click", () => {
    state.moveNode = !state.moveNode;
    const svg = document.querySelector("#logical-svg, #physical-svg");
    svg?.focus();
    renderInspector(inspector);
  });
  inspector.querySelector('[data-action="edit-device"]')?.addEventListener("click", () => {
    showDeviceForm(state.selectedDeviceId);
  });
  inspector.querySelector('[data-action="delete-device"]')?.addEventListener("click", () => {
    deleteDevice(state.selectedDeviceId);
  });
}

function selectDevice(deviceId) {
  setCanvasSelection([{ type: "device", id: deviceId }]);
  state.traceConnectionIds.clear();
  state.traceDirection = null;
  if (state.page === "inventory") {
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
  state.selectedCanvasObjects = unique;
  const single = unique.length === 1 ? unique[0] : null;
  state.selectedDeviceId = single?.type === "device" ? single.id : null;
  state.selectedConnectionId = single?.type === "connection" ? single.id : null;
  state.selectedRegionId = single?.type === "region" ? single.id : null;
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
  const rootDeviceId = state.selectedDeviceId ??
    (state.selectedConnectionId
      ? endpointDeviceId(setup.connections.find((item) => item.id === state.selectedConnectionId)[direction === "upstream" ? "to" : "from"])
      : null);
  if (!rootDeviceId) return;

  const visited = new Set([rootDeviceId]);
  const edges = new Set();
  const queue = [rootDeviceId];
  while (queue.length) {
    const current = queue.shift();
    for (const connection of setup.connections) {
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
  state.traceDirection = direction;
  state.traceConnectionIds = edges;
  state.activeMedium = "all";
  state.activeProtocol = "all";
  renderApp();
}

function attachCanvasInteractions(svg, view, dimensions, workspace) {
  if (!svg) return;
  const cameraKey = view === "logical" ? "logicalCamera" : "physicalCamera";
  const camera = state[cameraKey];
  const minX = dimensions.minX ?? 0;
  const minY = dimensions.minY ?? 0;
  let gesture = null;

  if (view === "physical") {
    svg.addEventListener("contextmenu", (event) => {
      openPhysicalContextMenu(event, svg, workspace);
    });
  }

  svg.addEventListener("wheel", (event) => {
    event.preventDefault();
    const point = pointerToViewBox(event, svg, dimensions);
    if (event.ctrlKey || event.metaKey) {
      zoomAt(view, point.x, point.y, Math.exp(-event.deltaY * 0.002));
    } else {
      const bounds = svg.getBoundingClientRect();
      camera.x -= event.deltaX * dimensions.width / bounds.width / camera.scale;
      camera.y -= event.deltaY * dimensions.height / bounds.height / camera.scale;
      updateCamera(svg, view);
    }
  }, { passive: false });

  svg.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const deviceNode = event.target.closest("[data-device-id]");
    const connectionNode = event.target.closest("[data-connection-id]");
    const regionNode = view === "physical" ? event.target.closest("[data-region-id]") : null;
    const targetObject = deviceNode
      ? { type: "device", id: deviceNode.dataset.deviceId }
      : connectionNode
        ? { type: "connection", id: connectionNode.dataset.connectionId }
        : regionNode
          ? { type: "region", id: regionNode.dataset.regionId }
          : null;
    if (state.spaceDown) {
      gesture = { type: "pan", startX: event.clientX, startY: event.clientY, cameraX: camera.x, cameraY: camera.y };
    } else if (event.shiftKey) {
      gesture = {
        type: "marquee",
        startX: event.clientX,
        startY: event.clientY,
        targetObject,
        moved: false
      };
    } else if (deviceNode) {
      gesture = {
        type: "device",
        id: deviceNode.dataset.deviceId,
        startX: event.clientX,
        startY: event.clientY,
        moved: false
      };
    } else if (connectionNode) {
      gesture = { type: "connection", id: connectionNode.dataset.connectionId };
    } else if (regionNode) {
      gesture = {
        type: "region",
        id: regionNode.dataset.regionId,
        startX: event.clientX,
        startY: event.clientY,
        cameraX: camera.x,
        cameraY: camera.y,
        moved: false
      };
    } else {
      gesture = { type: "pan", startX: event.clientX, startY: event.clientY, cameraX: camera.x, cameraY: camera.y };
    }
    if (gesture) {
      event.preventDefault();
      svg.setPointerCapture(event.pointerId);
    }
  });

  svg.addEventListener("pointermove", (event) => {
    if (!gesture) return;
    if (gesture.type === "pan" || gesture.type === "region") {
      if (gesture.type === "region") {
        if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 3) return;
        gesture.moved = true;
      }
      const bounds = svg.getBoundingClientRect();
      camera.x = gesture.cameraX + (event.clientX - gesture.startX) * dimensions.width / bounds.width / camera.scale;
      camera.y = gesture.cameraY + (event.clientY - gesture.startY) * dimensions.height / bounds.height / camera.scale;
      updateCamera(svg, view);
      return;
    }
    if (gesture.type === "marquee") {
      if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 3) return;
      gesture.moved = true;
      gesture.bounds = updateSelectionMarquee(svg, view, dimensions, gesture, event);
      return;
    }
    if (gesture.type !== "device") return;
    if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 3) return;
    gesture.moved = true;
    const point = pointerToViewBox(event, svg, dimensions);
    const worldX = (point.x - camera.x) / camera.scale;
    const worldY = (point.y - camera.y) / camera.scale;
    if (view === "logical") {
      state.logicalPositions[gesture.id] = state.logicalFlowDirection === "left-to-right"
        ? { x: state.logicalPositions[gesture.id].x, y: worldY }
        : { x: worldX, y: state.logicalPositions[gesture.id].y };
      renderLogicalScene(workspace);
    } else {
      setPhysicalDevicePosition(gesture.id, worldX, -worldY);
      renderPhysicalScene(workspace);
    }
  });

  svg.addEventListener("pointerup", (event) => {
    if (!gesture) return;
    if (gesture.type === "device") {
      if (!gesture.moved) {
        setCanvasSelection([{ type: "device", id: gesture.id }]);
        state.traceConnectionIds.clear();
        renderApp();
      } else {
        setCanvasSelection([{ type: "device", id: gesture.id }]);
        renderInspector(workspace.querySelector("#inspector"));
        if (view === "physical") renderPhysicalList(workspace, resolvePhysicalLayout(state.physicalLayout));
        void saveCurrentLayouts();
      }
    } else if (gesture.type === "connection") {
      setCanvasSelection([{ type: "connection", id: gesture.id }]);
      renderApp();
    } else if (gesture.type === "region" && !gesture.moved) {
      setCanvasSelection([{ type: "region", id: gesture.id }]);
      renderApp();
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
    removeSelectionMarquee(svg);
    gesture = null;
  });
  svg.addEventListener("keydown", (event) => handleCanvasKeydown(event, view, svg, workspace));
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
  const camera = state[view === "logical" ? "logicalCamera" : "physicalCamera"];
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
      if (position && inside(position.x, position.y)) objects.push({ type: "device", id });
    }
    for (const path of svg.querySelectorAll(".wire[data-connection-id]")) {
      const box = path.getBBox();
      if (box.x <= bounds.maxX && box.x + box.width >= bounds.minX &&
          box.y <= bounds.maxY && box.y + box.height >= bounds.minY) {
        objects.push({ type: "connection", id: path.dataset.connectionId });
      }
    }
    return objects;
  }

  const physical = resolvePhysicalLayout(state.physicalLayout);
  for (const node of svg.querySelectorAll(".physical-marker[data-device-id]")) {
    const id = node.dataset.deviceId;
    const placement = physical.resolvedPlacements[id];
    if (placement && inside(placement.center.x, -placement.center.y)) objects.push({ type: "device", id });
  }
  for (const node of svg.querySelectorAll(".plan-region[data-region-id]")) {
    const region = physical.regions.find((item) => item.id === node.dataset.regionId);
    if (region && inside(region.center.x, -region.center.y)) objects.push({ type: "region", id: region.id });
  }
  return objects;
}

function setPhysicalDevicePosition(deviceId, worldX, worldY) {
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const placement = state.physicalLayout.placements[deviceId];
  if (!placement) return;
  const parent = physical.regions.find((region) => region.id === placement.parentId);
  if (!parent) return;
  placement.x = roundToTenth(worldX - parent.center.x);
  placement.y = roundToTenth(worldY - parent.center.y);
}

function handleCanvasKeydown(event, view, svg, workspace) {
  if (event.target.closest("input,select,textarea,button")) return;
  if (view === "physical" && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
    openPhysicalContextMenu(event, svg, workspace, state.selectedDeviceId);
    return;
  }
  const step = event.shiftKey ? 5 : 1;
  const camera = state[view === "logical" ? "logicalCamera" : "physicalCamera"];
  if (event.key === " ") {
    state.spaceDown = true;
    event.preventDefault();
    return;
  }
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
  } else if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
    event.preventDefault();
    if (state.moveNode && state.selectedDeviceId) {
      moveSelectedNode(view, event.key, step);
      view === "logical" ? renderLogicalScene(workspace) : renderPhysicalScene(workspace);
      renderInspector(workspace.querySelector("#inspector"));
      void saveCurrentLayouts();
    } else {
      camera.x += event.key === "ArrowLeft" ? step * 3 : event.key === "ArrowRight" ? -step * 3 : 0;
      camera.y += event.key === "ArrowUp" ? step * 3 : event.key === "ArrowDown" ? -step * 3 : 0;
      updateCamera(svg, view);
    }
  } else if (event.key === "Escape") {
    state.moveNode = false;
    state.spaceDown = false;
    renderInspector(workspace.querySelector("#inspector"));
  }
}

function moveSelectedNode(view, key, step) {
  const horizontal = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
  const vertical = key === "ArrowUp" ? step : key === "ArrowDown" ? -step : 0;
  if (view === "logical") {
    const position = state.logicalPositions[state.selectedDeviceId];
    if (state.logicalFlowDirection === "left-to-right") {
      position.y -= vertical * 20;
    } else {
      position.x += horizontal * 20;
    }
    return;
  }
  const placement = state.physicalLayout.placements[state.selectedDeviceId];
  if (!placement) return;
  placement.x += horizontal;
  placement.y += vertical;
}

function updateCamera(svg, view) {
  const camera = state[view === "logical" ? "logicalCamera" : "physicalCamera"];
  const viewport = svg.querySelector("g");
  if (viewport) viewport.setAttribute("transform", cameraTransform(camera));
  const readout = app.querySelector(".zoom-readout");
  if (readout && state.page === view) readout.textContent = `${Math.round(camera.scale * 100)}%`;
}

function cameraTransform(camera) {
  return `translate(${camera.x} ${camera.y}) scale(${camera.scale})`;
}

function zoomCanvas(view, direction) {
  const camera = state[view === "logical" ? "logicalCamera" : "physicalCamera"];
  if (direction === "reset") {
    camera.x = 0;
    camera.y = 0;
    camera.scale = 1;
  } else {
    const factor = direction === "in" ? 1.2 : 1 / 1.2;
    const dimensions = view === "logical"
      ? { minX: 0, minY: 0, ...getLogicalCanvas(state.logicalFlowDirection) }
      : {
          minX: -state.physicalLayout.canvas.width / 2,
          minY: -state.physicalLayout.canvas.height / 2,
          width: state.physicalLayout.canvas.width,
          height: state.physicalLayout.canvas.height
        };
    zoomAt(
      view,
      dimensions.minX + dimensions.width / 2,
      dimensions.minY + dimensions.height / 2,
      factor
    );
  }
  const svg = document.querySelector(view === "logical" ? "#logical-svg" : "#physical-svg");
  if (svg) updateCamera(svg, view);
}

function zoomAt(view, anchorX, anchorY, factor) {
  const camera = state[view === "logical" ? "logicalCamera" : "physicalCamera"];
  const nextScale = Math.min(4, Math.max(0.35, camera.scale * factor));
  const worldX = (anchorX - camera.x) / camera.scale;
  const worldY = (anchorY - camera.y) / camera.scale;
  camera.scale = nextScale;
  camera.x = anchorX - worldX * nextScale;
  camera.y = anchorY - worldY * nextScale;
  const svg = document.querySelector(view === "logical" ? "#logical-svg" : "#physical-svg");
  if (svg) updateCamera(svg, view);
}

function resetCamera(view) {
  const camera = state[view === "logical" ? "logicalCamera" : "physicalCamera"];
  camera.x = 0;
  camera.y = 0;
  camera.scale = 1;
  const svg = document.querySelector(view === "logical" ? "#logical-svg" : "#physical-svg");
  if (svg) updateCamera(svg, view);
}

function fitCanvas(view) {
  const svg = document.querySelector(view === "logical" ? "#logical-svg" : "#physical-svg");
  if (!svg) return;
  const camera = state[view === "logical" ? "logicalCamera" : "physicalCamera"];
  const dimensions = view === "logical"
    ? { minX: 0, minY: 0, ...getLogicalCanvas(state.logicalFlowDirection) }
    : {
        minX: -state.physicalLayout.canvas.width / 2,
        minY: -state.physicalLayout.canvas.height / 2,
        width: state.physicalLayout.canvas.width,
        height: state.physicalLayout.canvas.height
      };
  let bounds;
  if (view === "logical") {
    const preset = setup.views.find((item) => item.id === state.activePresetId) ?? setup.views[0];
    const connections = getVisibleConnections(preset);
    const ids = new Set(connections.flatMap((connection) => [
      endpointDeviceId(connection.from), endpointDeviceId(connection.to)
    ]));
    for (const endpoint of setup.softwareEndpoints) {
      if (ids.has(endpoint.id) && endpoint.hostDeviceId) ids.add(endpoint.hostDeviceId);
    }
    const points = getLogicalEntities(setup)
      .filter((entity) => state.showUnconnected || ids.has(entity.id))
      .map((entity) => state.logicalPositions[entity.id]);
    if (!points.length) return resetCamera(view);
    bounds = {
      minX: Math.min(...points.map((point) => point.x - 100)),
      maxX: Math.max(...points.map((point) => point.x + 100)),
      minY: Math.min(...points.map((point) => point.y - 48)),
      maxY: Math.max(...points.map((point) => point.y + 48))
    };
  } else {
    bounds = {
      minX: dimensions.minX,
      maxX: dimensions.minX + dimensions.width,
      minY: dimensions.minY,
      maxY: dimensions.minY + dimensions.height
    };
  }

  const padding = Math.min(dimensions.width, dimensions.height) * 0.06;
  const contentWidth = Math.max(1, bounds.maxX - bounds.minX);
  const contentHeight = Math.max(1, bounds.maxY - bounds.minY);
  const scale = Math.min(
    (dimensions.width - padding * 2) / contentWidth,
    (dimensions.height - padding * 2) / contentHeight,
    4
  );
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  camera.scale = Math.max(0.35, scale);
  camera.x = dimensions.minX + dimensions.width / 2 - centerX * camera.scale;
  camera.y = dimensions.minY + dimensions.height / 2 - centerY * camera.scale;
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

function downloadLayout(view) {
  const payload = view === "physical"
    ? state.physicalLayout
    : {
        layoutVersion: "1.0.0",
        siteId: setup.site.id,
        layoutType: "logical",
        flowDirection: state.logicalFlowDirection,
        coordinateSystem: { units: "diagram", origin: "top-left", xAxis: "right", yAxis: "down" },
        canvas: getLogicalCanvas(state.logicalFlowDirection),
        positions: state.logicalPositions
      };
  downloadFile(`${setup.site.id}-${view}-layout.json`, JSON.stringify(payload, null, 2), "application/json");
}

function protocolLegend(connections, hasHostingRelations = false) {
  const protocols = [...new Set(connections.map((connection) => connection.protocol))];
  const items = protocols.map((protocol) => `<span class="legend-item"><i class="protocol-line ${protocolClass(protocol)}"></i>${escapeHtml(protocol)}</span>`);
  if (hasHostingRelations) items.push(`<span class="legend-item"><i class="protocol-line hosting-line"></i>Runs on · not a signal</span>`);
  return items.join("");
}

function connectionPath(source, destination, sourceId, destinationId, isLoop = false, flowDirection = "left-to-right") {
  const nodeSize = (entityId) => entityById.get(entityId)?.category === "converter"
    ? { width: 30, height: 30 }
    : { width: 192, height: 86 };
  const sourceSize = nodeSize(sourceId);
  const destinationSize = nodeSize(destinationId);
  if (isLoop) {
    const startX = source.x + sourceSize.width / 2;
    const endX = destination.x + destinationSize.width / 2;
    const loopX = Math.max(startX, endX) + 70;
    if (sourceId === destinationId) {
      return `M${startX} ${source.y - 14} C${loopX} ${source.y - 78}, ${loopX} ${source.y + 78}, ${startX} ${source.y + 14}`;
    }
    return `M${startX} ${source.y} C${loopX} ${source.y}, ${loopX} ${destination.y}, ${endX} ${destination.y}`;
  }
  if (flowDirection === "top-to-bottom") {
    if (Math.abs(destination.y - source.y) < (sourceSize.height + destinationSize.height) / 2) {
      const direction = destination.x >= source.x ? 1 : -1;
      const startX = source.x + direction * sourceSize.width / 2;
      const endX = destination.x - direction * destinationSize.width / 2;
      const bend = Math.max(35, Math.abs(endX - startX) * 0.35);
      return `M${startX} ${source.y} C${startX + bend * direction} ${source.y}, ${endX - bend * direction} ${destination.y}, ${endX} ${destination.y}`;
    }
    const direction = destination.y >= source.y ? 1 : -1;
    const startY = source.y + direction * sourceSize.height / 2;
    const endY = destination.y - direction * destinationSize.height / 2;
    const bend = Math.max(40, Math.abs(endY - startY) * 0.42);
    return `M${source.x} ${startY} C${source.x} ${startY + bend * direction}, ${destination.x} ${endY - bend * direction}, ${destination.x} ${endY}`;
  }
  if (Math.abs(destination.x - source.x) < (sourceSize.width + destinationSize.width) / 2) {
    const startY = source.y + (destination.y >= source.y ? sourceSize.height / 2 : -sourceSize.height / 2);
    const endY = destination.y + (destination.y >= source.y ? -destinationSize.height / 2 : destinationSize.height / 2);
    const bend = Math.max(35, Math.abs(endY - startY) * 0.35);
    const direction = destination.y >= source.y ? 1 : -1;
    return `M${source.x} ${startY} C${source.x} ${startY + bend * direction}, ${destination.x} ${endY - bend * direction}, ${destination.x} ${endY}`;
  }
  const direction = destination.x >= source.x ? 1 : -1;
  const startX = source.x + direction * sourceSize.width / 2;
  const endX = destination.x - direction * destinationSize.width / 2;
  const bend = Math.max(40, Math.abs(endX - startX) * 0.42);
  return `M${startX} ${source.y} C${startX + bend * direction} ${source.y}, ${endX - bend * direction} ${destination.y}, ${endX} ${destination.y}`;
}

function physicalShortLabel(device) {
  const labels = {
    stage_pc: "PC",
    sdi_conv_front: "SDI-F",
    sdi_conv_back: "SDI-B",
    propresenter_pc: "PP",
    blackmagic_switcher: "SW",
    ndi_encoder: "NDI",
    sanctuary_lan: "LAN",
    sdi_hdmi_adapters_6tv: "SDI",
    sanctuary_tvs: "TV",
    yamaha_tf1: "TF1",
    stage_mics: "MIC",
    main_amp: "AMP",
    monitor_amp: "MON",
    main_speakers: "SPK",
    stage_speakers: "STG",
    obs_pc: "OBS"
  };
  return labels[device.id] ?? device.id.slice(0, 4).toUpperCase();
}

function endpointDeviceId(endpoint) {
  return endpoint.slice(0, endpoint.lastIndexOf("."));
}

function protocolClass(protocol) {
  const normalized = protocol.toLowerCase();
  if (normalized.includes("ndi")) return "ndi";
  if (normalized.includes("dante")) return "dante";
  if (normalized.includes("sdi")) return "sdi";
  if (normalized.includes("hdmi")) return "hdmi";
  if (normalized.includes("usb")) return "usb";
  if (normalized.includes("analog") || normalized.includes("speaker")) return "analog";
  if (normalized.includes("rtmp")) return "rtmp";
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

function downloadFile(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
