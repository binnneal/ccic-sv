import "./styles.css";
import { setup as bundledSetup, validateSetup } from "./validation.js";
import bundledLogicalLayout from "../../configuration/logical-layout.json";
import bundledPhysicalLayout from "../../configuration/physical-layout.json";
import {
  classifyLogicalLanes,
  createLogicalPositions,
  getLogicalLoopConnectionIds,
  getLogicalCanvas,
  LOGICAL_LANES,
  resolvePhysicalLayout,
  validateLogicalLayout
} from "./layouts.js";
import {
  addDeviceCategory,
  applyDeviceBatchEdit,
  renameDeviceCategory,
  renameDeviceId
} from "./configuration-editing.js";
import {
  getDeviceCategories,
  getLogicalEntities,
  normalizeDeviceCategory
} from "./configuration-model.js";

const PHYSICAL_VIEWBOX_MARGIN = 4;
const SIGNAL_DOMAINS = ["audio", "video", "control", "stream"];
let layoutSaveTimer = null;
let queuedLayoutSave = false;

function zoomModifierLabel() {
  const platform = navigator.userAgentData?.platform ?? navigator.platform ?? navigator.userAgent ?? "";
  return /mac|iphone|ipad|ipod/i.test(platform) ? "⌘" : "Ctrl";
}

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
  selectedConnectionId: null,
  selectedRegionId: null,
  selectedCanvasObjects: [],
  traceConnectionIds: new Set(),
  traceDirection: null,
  deviceSearch: "",
  deviceZone: "all",
  lastZoomedZone: "all",
  inventorySort: { field: "name", direction: 1 },
  selectedDeviceIds: new Set(),
  selectionAnchorId: null,
  inventoryPageSize: 25,
  activeDomains: new Set(SIGNAL_DOMAINS),
  logicalPositions: structuredClone(logicalLayout.positions),
  physicalLayout: structuredClone(originalPhysicalLayout),
  logicalCamera: { x: 0, y: 0, scale: 1 },
  physicalCamera: { x: 0, y: 0, scale: 1 },
  moveNode: false,
  spaceDown: false,
  contextMenu: null,
  placementCandidateId: null,
  pendingPlacement: null,
  placingDeviceId: null,
  dragTargetRegionId: null,
  physicalSidebarTab: "equipment",
  inspectorPortSearch: "",
  inspectorPortFilter: "connected",
  showSidePanel: true,
  logicalDetailsOpen: false,
  logicalNeedsFit: true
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

function inferPortDomains(ports = []) {
  const inferred = new Set();
  for (const port of ports) {
    const protocol = String(port.protocol ?? "").toLowerCase();
    if (protocol.includes("rtmp")) {
      inferred.add("audio");
      inferred.add("video");
      inferred.add("stream");
    } else if (protocol.includes("hdmi") || protocol.includes("sdi") || protocol.includes("ndi")) {
      inferred.add("video");
    } else if (protocol.includes("audio") || protocol.includes("dante") || protocol.includes("speaker")) {
      inferred.add("audio");
    } else if (protocol.includes("control") || protocol.includes("midi") || protocol.includes("dmx")) {
      inferred.add("control");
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
      const targetPage = tab.dataset.page;
      const navigate = () => {
        flushLayoutSave();
        state.page = targetPage;
        state.moveNode = false;
        state.placingDeviceId = null;
        renderApp();
      };
      const dirtyForm = app.querySelector(".modal-backdrop [data-device-form][data-dirty='true'], .modal-backdrop [data-batch-edit-form][data-dirty='true'], .modal-backdrop [data-region-form][data-dirty='true']");
      if (dirtyForm) {
        closeModal(false, navigate);
        return;
      }
      navigate();
    });
  }

  const workspace = app.querySelector("#workspace");
  if (state.page === "inventory") renderInventory(workspace);
  if (state.page === "logical") renderLogical(workspace);
  if (state.page === "physical") renderPhysical(workspace);
  workspace.querySelector("[data-action='toggle-side-panel']")?.addEventListener("click", () => {
    if (state.page === "logical") {
      state.logicalDetailsOpen = !state.logicalDetailsOpen;
    } else {
      state.showSidePanel = !state.showSidePanel;
    }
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
  const form = backdrop.querySelector("[data-device-form], [data-batch-edit-form], [data-region-form]");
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
  if (form) {
    editorState.pendingChanges = false;
    renderRepositoryStatus();
  }
  if (placementPicker) {
    state.pendingPlacement = null;
    state.placementCandidateId = null;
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
          ${categories.map((item) => `<option value="${escapeHtml(item)}" ${item === selectedCategory ? "selected" : ""}>${escapeHtml(titleCase(item))}</option>`).join("")}
        </select>
      </div>
      <div class="category-mode-panel" data-category-panel="new" hidden>
        <input type="text" name="newCategory" maxlength="64" placeholder="e.g. Camera, Wireless Mic" aria-label="New device type name">
        <small class="category-hint" data-new-category-preview>Enter a new type name (saved as lowercase key, e.g. wireless_mic).</small>
      </div>
      <div class="category-mode-panel category-rename-grid" data-category-panel="rename" hidden>
        <label>Existing type<select name="renameCategoryFrom">${categories.map((item) => `<option value="${escapeHtml(item)}" ${item === renameDefault ? "selected" : ""}>${escapeHtml(titleCase(item))}</option>`).join("")}</select></label>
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
    newPreview.textContent = `Saved as "${normalized}" · shown as "${titleCase(normalized)}".`;
  };

  const updateRenamePreview = () => {
    const fromCat = renameFromSelect.value;
    const count = setup.devices.filter((device) => device.category === fromCat).length;
    const normalized = normalizeDeviceCategory(renameToInput.value);
    const targetText = normalized ? ` → "${titleCase(normalized)}" (${normalized})` : "";
    const converterNote = fromCat === "converter"
      ? ' Note: inline converter map styling applies specifically to "converter".'
      : "";
    renamePreview.textContent = `Renames "${titleCase(fromCat)}"${targetText} across ${count} device group${count === 1 ? "" : "s"}.${converterNote}`;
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

function showDeviceForm(deviceId = null, placement = null) {
  if (!editorState.available) {
    showModal("Local editing unavailable", `<p>This view is read-only. Run the viewer from the repository checkout to edit configuration files locally.</p>`);
    return;
  }
  const device = deviceId ? deviceById.get(deviceId) : null;
  const zones = setup.site.zones ?? [...new Set(setup.devices.map((item) => item.zone))];
  const categories = getDeviceCategories(setup);
  const portRows = device?.ports.map(renderPortRow).join("") ?? "";
  const zone = device?.zone ?? placement?.zone ?? zones[0] ?? "";
  const showPortFilter = (device?.ports.length ?? 0) > 6;
  const modal = showModal(device ? "Edit device group" : "Create device group", `
    <form class="device-form" data-device-form>
      <p class="form-intro">Changes are validated and saved to the local repository configuration. They are not submitted automatically.</p>
      <div class="form-grid">
        <label>Device ID<input name="id" value="${escapeHtml(device?.id ?? "")}" placeholder="generated_from_name" pattern="[a-zA-Z0-9_\\-]+"></label>
        <label>Device name<input name="name" value="${escapeHtml(device?.name ?? "")}" required maxlength="120"></label>
        ${renderCategoryControlMarkup({
          label: "Type",
          categories,
          selectedCategory: device?.category ?? categories[0] ?? "source",
          defaultRenameFrom: device?.category ?? categories[0] ?? "source",
          allowUnchanged: false
        })}
        <label>Location / zone<select name="zone" required>${zones.map((item) => `<option value="${escapeHtml(item)}" ${item === zone ? "selected" : ""}>${escapeHtml(item)}</option>`).join("")}</select></label>
        <label>Model<input name="model" value="${escapeHtml(device?.model ?? "")}" maxlength="120"></label>
        <label>Grouped quantity<input name="quantity" type="number" min="1" step="1" value="${device?.quantity ?? ""}" placeholder="Optional"></label>
      </div>
      <label class="form-wide">Notes<textarea name="notes" rows="3" maxlength="1000">${escapeHtml(device?.notes ?? "")}</textarea></label>
      <section class="port-editor-section">
        <div class="form-section-heading"><div><h3>Ports (<span data-port-count>${device?.ports.length ?? 0}</span>)</h3><p>Keep existing IDs for ports used by connections.</p></div><button type="button" class="secondary-button" data-add-port>＋ Add port</button></div>
        <div class="port-filter-bar" data-port-filter-bar ${showPortFilter ? "" : "hidden"}>
          <input type="search" data-form-port-search placeholder="Filter ports by ID, label, channel, protocol…" aria-label="Filter editable ports">
          <select data-form-port-direction aria-label="Filter ports by direction">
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
      <div class="form-actions sticky-form-actions"><button type="button" class="secondary-button" data-cancel-form>Cancel</button><button type="submit" class="primary-button">${editorState.saving ? "Saving…" : "Save to local config"}</button></div>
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
    modal.querySelector(".port-editor-list").insertAdjacentHTML("beforeend", renderPortRow());
    markDeviceFormDirty(form);
    bindPortRemoval(modal, form, applyFormPortFilter);
    applyFormPortFilter();
    modal.querySelector(".port-editor-list").lastElementChild?.querySelector("input")?.focus();
  });
  bindPortRemoval(modal, form, applyFormPortFilter);
  applyFormPortFilter();
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    for (const row of modal.querySelectorAll(".port-editor-row[hidden]")) row.hidden = false;
    saveDeviceForm(form, device, placement);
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
        <label class="form-span-2">Location<select name="zone"><option value="">Leave unchanged</option>${zones.map((zone) => `<option value="${escapeHtml(zone)}">${escapeHtml(zone)}</option>`).join("")}</select></label>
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

    const nextLogical = {
      ...structuredClone(logicalLayout),
      positions: { ...state.logicalPositions }
    };
    const saved = await persistConfiguration(nextSetup, nextLogical, structuredClone(state.physicalLayout), form);
    if (saved) {
      const afterSave = form._afterSave;
      form._afterSave = null;
      state.selectedDeviceIds.clear();
      state.selectionAnchorId = null;
      setCanvasSelection([]);
      if (afterSave) afterSave();
      else renderApp();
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

  const device = {
    ...(existingDevice ?? {}),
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
    const afterSave = form._afterSave;
    form._afterSave = null;
    setCanvasSelection([{ type: "device", id }]);
    state.contextMenu = null;
    state.placementCandidateId = null;
    state.pendingPlacement = null;
    if (afterSave) afterSave();
    else renderApp();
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
    if (!queuedLayoutSave) {
      state.logicalPositions = structuredClone(logicalLayout.positions);
      state.physicalLayout = structuredClone(physicalLayout);
      editorState.pendingChanges = false;
    }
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
    if (submitButton?.isConnected) {
      submitButton.disabled = false;
      submitButton.textContent = "Save to local config";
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
  workspace.innerHTML = `
    <section class="filter-card">${deviceFilterControlsMarkup()}
      <button type="button" class="secondary-button" data-action="toggle-side-panel" aria-controls="inspector" aria-expanded="${state.showSidePanel}">${state.showSidePanel ? "Hide" : "Show"} details</button>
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
  const physicalZones = new Set(setup.devices.map((device) => device.zone));
  const zones = (setup.site.zones ?? [...physicalZones]).filter((zone) => physicalZones.has(zone));
  return `
    <div class="search-control">
      <label for="device-search">Find equipment</label>
      <div class="input-with-icon"><span aria-hidden="true">⌕</span><input id="device-search" type="search" placeholder="Name, model, channel, notes…" value="${escapeHtml(state.deviceSearch)}"></div>
    </div>
    <div class="domain-filter-group" role="group" aria-label="Signal domains">
      <span class="domain-group-label">Domains</span>
      <div class="domain-toggle-pills">
        ${SIGNAL_DOMAINS.map((domain) => `
          <label class="domain-toggle domain-${domain} ${state.activeDomains.has(domain) ? "active" : ""}">
            <input type="checkbox" data-device-domain-filter="${domain}" ${state.activeDomains.has(domain) ? "checked" : ""}>
            <span>${escapeHtml(titleCase(domain))}</span>
          </label>
        `).join("")}
      </div>
    </div>
    <div class="select-control">
      <label for="device-zone">Location</label>
      <select id="device-zone"><option value="all">All locations</option>${zones.map((zone) => `<option value="${escapeHtml(zone)}" ${state.deviceZone === zone ? "selected" : ""}>${escapeHtml(zone)}</option>`).join("")}</select>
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
  const allDomainsSelected = state.activeDomains.size === SIGNAL_DOMAINS.length;
  return setup.devices
    .filter((device) => {
      if (allDomainsSelected) return true;
      const domains = deviceDomainsById.get(device.id);
      if (!domains?.size) return false;
      return [...domains].some((domain) => state.activeDomains.has(domain));
    })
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
  const zoomKey = zoomModifierLabel();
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
                <input type="checkbox" data-domain-filter="${domain}" ${state.activeDomains.has(domain) ? "checked" : ""}>
                <span>${escapeHtml(titleCase(domain))}</span>
              </label>
            `).join("")}
          </div>
        </div>
      </div>
      <div class="canvas-actions">
        <button type="button" class="secondary-button" data-action="reset-layout">Reset layout</button>
        <button type="button" class="secondary-button" data-action="export-layout">Export layout</button>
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
          </div>
        </div>
        <div class="canvas-stage">
          ${logicalCanvasMarkup()}
          <div class="canvas-floating-controls" role="group" aria-label="Canvas zoom controls">
            <button type="button" class="icon-button" data-zoom="out" aria-label="Zoom out">−</button>
            <button type="button" class="zoom-readout" data-zoom="reset" aria-label="Reset zoom to 100%">100%</button>
            <button type="button" class="icon-button" data-zoom="in" aria-label="Zoom in">+</button>
            <button type="button" class="secondary-button" data-action="fit">Fit</button>
          </div>
        </div>
        <div class="legend" id="logical-legend"></div>
        <p class="gesture-hint">Drag nodes ${state.logicalFlowDirection === "left-to-right" ? "vertically" : "horizontally"} · Shift-drag select · Scroll pan · ${escapeHtml(zoomKey)} + scroll zoom · Space + drag pan · F fit</p>
      </section>
      <aside class="surface inspector" id="inspector" aria-label="Selected object properties"></aside>
    </div>
  `;

  workspace.querySelectorAll("[data-flow-direction]").forEach((button) => {
    button.addEventListener("click", () => {
      const flowDirection = button.dataset.flowDirection;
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
      state.traceConnectionIds.clear();
      state.logicalNeedsFit = true;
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
  workspace.querySelector('[data-action="export-layout"]').addEventListener("click", () => downloadLayout("logical"));
  workspace.querySelector('.canvas-caption [data-action="clear-trace"]')?.addEventListener("click", () => {
    state.traceConnectionIds.clear();
    state.traceDirection = null;
    state.logicalNeedsFit = true;
    renderApp();
  });
  renderInspector(workspace.querySelector("#inspector"));
  renderLogicalScene(workspace);
  attachCanvasInteractions(workspace.querySelector("#logical-svg"), "logical", getLogicalCanvas(state.logicalFlowDirection), workspace);
  if (state.logicalNeedsFit) {
    state.logicalNeedsFit = false;
    fitCanvas("logical");
  } else {
    const svg = workspace.querySelector("#logical-svg");
    if (svg) updateCamera(svg, "logical");
  }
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
  const horizontal = state.logicalFlowDirection === "left-to-right";
  const canvas = getLogicalCanvas(state.logicalFlowDirection);
  const laneById = classifyLogicalLanes(allEntities, setup.connections);
  const crossLength = horizontal ? canvas.height : canvas.width;

  workspace.querySelector("#logical-count").textContent = `${visibleEntities.length} nodes · ${visibleConnections.length} connections`;

  const laneBands = [];
  for (const lane of LOGICAL_LANES) {
    const laneEntities = visibleEntities.filter((entity) => laneById.get(entity.id) === lane.id);
    if (!laneEntities.length) continue;
    let minCross = Infinity;
    let maxCross = -Infinity;
    for (const entity of laneEntities) {
      const pos = state.logicalPositions[entity.id];
      if (!pos) continue;
      const center = horizontal ? pos.y : pos.x;
      const isConverter = entity.entityType === "device" && entity.category === "converter";
      const half = isConverter ? 24 : (horizontal ? 43 : 96);
      minCross = Math.min(minCross, center - half);
      maxCross = Math.max(maxCross, center + half);
    }
    if (!Number.isFinite(minCross)) continue;
    laneBands.push({
      ...lane,
      start: Math.max(10, minCross - (horizontal ? 24 : 14)),
      end: Math.min(crossLength - 10, maxCross + (horizontal ? 20 : 14))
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
    const pillWidth = Math.max(70, labelText.length * 7.2 + 28);
    if (horizontal) {
      const bandHeight = Math.max(80, band.end - band.start);
      return `<g class="swimlane lane-${band.id}">
        <rect class="swimlane-bg" x="12" y="${band.start}" width="${canvas.width - 24}" height="${bandHeight}" rx="16"></rect>
        <g class="swimlane-badge" transform="translate(26 ${band.start + 12})">
          <rect x="0" y="0" width="${pillWidth}" height="24" rx="12"></rect>
          <circle cx="12" cy="12" r="4"></circle>
          <text x="22" y="15.5">${escapeHtml(labelText)}</text>
        </g>
      </g>`;
    }
    const bandWidth = Math.max(110, band.end - band.start);
    return `<g class="swimlane lane-${band.id}">
      <rect class="swimlane-bg" x="${band.start}" y="12" width="${bandWidth}" height="${canvas.height - 24}" rx="16"></rect>
      <g class="swimlane-badge" transform="translate(${band.start + 12} 22)">
        <rect x="0" y="0" width="${pillWidth}" height="24" rx="12"></rect>
        <circle cx="12" cy="12" r="4"></circle>
        <text x="22" y="15.5">${escapeHtml(labelText)}</text>
      </g>
    </g>`;
  }).join("");

  const logicalLoopIds = getLogicalLoopConnectionIds(getLogicalEntities(setup), setup.connections);
  const pairGroups = new Map();
  for (const connection of visibleConnections) {
    const key = `${endpointDeviceId(connection.from)}->${endpointDeviceId(connection.to)}`;
    if (!pairGroups.has(key)) pairGroups.set(key, []);
    pairGroups.get(key).push(connection.id);
  }

  let hasBackwardLoop = false;
  const wireLabels = [];
  const edges = visibleConnections.map((connection) => {
    const sourceId = endpointDeviceId(connection.from);
    const destinationId = endpointDeviceId(connection.to);
    const source = state.logicalPositions[sourceId];
    const destination = state.logicalPositions[destinationId];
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
      parallelCount
    );
    if (routed.isBackwardLoop) hasBackwardLoop = true;
    const selected = isCanvasObjectSelected("connection", connection.id) || state.selectedConnectionId === connection.id;
    const related = state.traceConnectionIds.has(connection.id) ||
      selected ||
      state.selectedDeviceId === sourceId || state.selectedDeviceId === destinationId;
    const faded = (state.traceConnectionIds.size && !state.traceConnectionIds.has(connection.id)) ||
      (state.selectedConnectionId && state.selectedConnectionId !== connection.id);
    const tooltip = `${connection.id}: ${connection.from} → ${connection.to} · ${connection.protocol} · ${connection.domains.join(", ")}${connection.notes ? ` · ${connection.notes}` : ""}`;
    if ((selected || (state.traceConnectionIds.size && state.traceConnectionIds.has(connection.id))) && !faded) {
      const tag = shortConnectionLabel(connection);
      const pillWidth = Math.max(48, tag.length * 6.2 + 16);
      wireLabels.push(`
        <g class="wire-badge ${protocolClass(connection.protocol)}" data-badge-connection-id="${escapeHtml(connection.id)}" transform="translate(${routed.labelX} ${routed.labelY})">
          <rect x="${-pillWidth / 2}" y="-11" width="${pillWidth}" height="22" rx="11"></rect>
          <text y="3.5">${escapeHtml(tag)}</text>
        </g>
      `);
    }
    return `<g class="wire-group ${faded ? "faded" : ""}" data-connection-id="${escapeHtml(connection.id)}">
      <path class="wire-hit" d="${routed.d}"></path>
      <path class="wire ${protocolClass(connection.protocol)} ${routed.isBackwardLoop ? "loop-wire" : ""} ${related ? "related" : ""} ${selected ? "selected-wire" : ""}"
        d="${routed.d}" marker-end="url(#wire-arrow)"></path>
      <title>${escapeHtml(tooltip)}</title>
    </g>`;
  }).join("");

  workspace.querySelector("#logical-legend").innerHTML = protocolLegend(
    visibleConnections,
    visibleEntities.some((entity) => entity.hostDeviceId),
    hasBackwardLoop
  );

  const hostingRelations = setup.softwareEndpoints
    .filter((endpoint) => endpoint.hostDeviceId && visibleIds.has(endpoint.id))
    .map((endpoint) => {
      const host = state.logicalPositions[endpoint.hostDeviceId];
      const software = state.logicalPositions[endpoint.id];
      const routed = connectionPath(host, software, endpoint.hostDeviceId, endpoint.id, false, state.logicalFlowDirection);
      return `<path class="hosting-link" data-host-id="${escapeHtml(endpoint.hostDeviceId)}" data-software-id="${escapeHtml(endpoint.id)}" d="${routed.d}"><title>${escapeHtml(`${endpoint.name} runs on ${entityById.get(endpoint.hostDeviceId)?.name ?? endpoint.hostDeviceId}`)}</title></path>`;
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
    const nodeLane = laneById.get(device.id) ?? "stream";
    return `<g class="device-node lane-${nodeLane} ${device.entityType === "device" ? "" : "software-node"} ${selected ? "selected-node" : ""} ${faded ? "faded" : ""}" data-device-id="${escapeHtml(device.id)}" transform="translate(${position.x} ${position.y})" tabindex="-1" role="button" aria-label="${escapeHtml(device.name)}">
      <rect class="node-card" x="-96" y="-43" width="192" height="86" rx="13"></rect>
      <circle class="node-category" cx="-78" cy="-19" r="5"></circle>
      <text class="node-category-label" x="-67" y="-15">${escapeHtml(truncate(`${nodeType} · ${device.logicalLocation}`, 26))}</text>
      ${quantity}
      <text class="node-name" x="-83" y="7">${escapeHtml(truncate(device.name, 24))}</text>
      <text class="node-ports" x="-83" y="27">${escapeHtml(truncate(ports || "No ports configured", 29))}</text>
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
    <g class="wire-label-layer">${wireLabels.join("")}</g>
  `;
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

function renderPhysical(workspace) {
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const placedCount = Object.keys(physical.resolvedPlacements).length;
  const hasSelection = state.selectedCanvasObjects.length > 0 || Boolean(state.selectedDeviceId || state.selectedRegionId || state.selectedConnectionId);
  const placingDevice = state.placingDeviceId ? deviceById.get(state.placingDeviceId) : null;
  workspace.innerHTML = `
    <section class="canvas-toolbar physical-toolbar">
      <div class="toolbar-filters">${deviceFilterControlsMarkup()}</div>
      <div class="canvas-actions">
        ${editorState.available ? `<button type="button" class="secondary-button" data-action="add-region">＋ Add region</button>` : ""}
        <button type="button" class="secondary-button" data-action="reset-layout">Reset layout</button>
        <button type="button" class="secondary-button" data-action="export-layout">Export layout</button>
        <button type="button" class="secondary-button" data-action="toggle-side-panel" aria-controls="physical-sidebar" aria-expanded="${state.showSidePanel}">${state.showSidePanel ? "Hide" : "Show"} details</button>
      </div>
    </section>
    <div class="content-grid physical-grid ${state.showSidePanel ? "" : "panel-hidden"}">
      <section class="surface physical-surface">
        <div class="canvas-caption"><span><strong>Approximate floor plan</strong> · ${physical.canvas.width} × ${physical.canvas.height} ${escapeHtml(physical.coordinateSystem.units)} · provisional</span><span>↑ Stage/front · right is audience-right · Drag a marker to adjust · Right-click to place</span></div>
        <div class="canvas-stage">
          ${placingDevice ? `<div class="placement-mode-banner" role="status"><span>Click inside any floor-plan region to place <strong>${escapeHtml(placingDevice.name)}</strong></span><button type="button" class="text-button" data-action="cancel-placement-mode">Cancel (Esc)</button></div>` : ""}
          ${physicalCanvasMarkup()}
          <div class="canvas-floating-controls" role="group" aria-label="Canvas zoom controls">
            <button type="button" class="icon-button" data-zoom="out" aria-label="Zoom out">−</button>
            <button type="button" class="zoom-readout" data-zoom="reset" aria-label="Reset zoom to 100%">100%</button>
            <button type="button" class="icon-button" data-zoom="in" aria-label="Zoom in">+</button>
            <button type="button" class="secondary-button" data-action="fit">Fit</button>
          </div>
        </div>
        <div class="legend physical-legend">
          <span class="legend-item"><i class="physical-swatch marker-swatch"></i>Device group</span>
          <span class="legend-item"><i class="physical-swatch converter-swatch"></i>Inline converter</span>
          <span class="legend-item"><i class="physical-swatch bench-swatch"></i>Provisional AV bench</span>
          <span class="legend-item"><i class="physical-swatch rack-swatch"></i>Provisional rack</span>
        </div>
        <p class="gesture-hint">Click a region or device to inspect · Drag markers across regions to reparent · Shift-drag to marquee select · Scroll to pan · ${escapeHtml(zoomModifierLabel())} + scroll or pinch to zoom · Space + drag to pan</p>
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
    onZoneChange: (zone) => zoomToPhysicalLocation(zone)
  });
  workspace.querySelectorAll("[data-sidebar-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      state.physicalSidebarTab = button.dataset.sidebarTab;
      renderPhysical(workspace);
    });
  });
  workspace.querySelector('[data-action="cancel-placement-mode"]')?.addEventListener("click", () => {
    state.placingDeviceId = null;
    renderPhysical(workspace);
  });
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
  attachCanvasInteractions(workspace.querySelector("#physical-svg"), "physical", getPhysicalDimensions(), workspace);
  if (state.deviceZone !== state.lastZoomedZone) {
    zoomToPhysicalLocation(state.deviceZone);
  }
}

function physicalCanvasMarkup() {
  const camera = state.physicalCamera;
  const dims = getPhysicalDimensions();
  return `<svg id="physical-svg" class="diagram-svg physical-svg ${state.placingDeviceId ? "placing-mode" : ""}" viewBox="${dims.minX} ${dims.minY} ${dims.width} ${dims.height}" role="application" aria-label="Interactive approximate auditorium floor plan" tabindex="0">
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
    const isRoot = region.parentId === "canvas";
    const selected = isCanvasObjectSelected("region", region.id) || state.selectedRegionId === region.id;
    const dropTarget = state.dragTargetRegionId === region.id;
    const regionLabelMarkup = !isRoot && !["av_bench", "front_rack", "seating"].includes(region.id)
      ? `<text x="${x + 0.65}" y="${y + 1.4}" class="region-label">${escapeHtml(region.label)}</text>`
      : "";
    return `<g class="plan-region region-${safeClass(region.id)} ${isRoot ? "root-region" : "nested-region"} ${selected ? "selected-region" : ""} ${dropTarget ? "drop-target-region" : ""}" data-region-id="${escapeHtml(region.id)}" tabindex="-1" role="button" aria-label="Select region: ${escapeHtml(region.label)}">
      <rect x="${x}" y="${y}" width="${region.width}" height="${region.height}" rx="${isRoot ? 0.3 : 0.25}"></rect>
      ${regionLabelMarkup}
      <title>${escapeHtml(region.label)}${region.notes ? ` · ${escapeHtml(region.notes)}` : ""}</title>
    </g>`;
  }).join("");

  const seating = physical.regions.find((region) => region.id === "seating");
  let rows = "";
  let aisleMarks = "";
  if (seating && physical.aisles && physical.seatingRows) {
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
    rows = Array.from({ length: rowCount }, (_, index) => {
      const y = seatingTop + rowInset + index * rowPitch;
      const leftBank = { x: leftBankStart, width: leftBankEnd - leftBankStart };
      const rightBank = { x: rightBankStart, width: rightBankEnd - rightBankStart };
      return [leftBank, rightBank].map((bank) =>
        `<path class="seat-row" d="M${bank.x} ${y} h${bank.width}"></path>`
      ).join("");
    }).join("");
    aisleMarks = `
      <rect class="aisle" x="${-centerHalf}" y="${seatingTop}" width="${physical.aisles.centerWidth}" height="${seating.height}"></rect>
      <rect class="side-aisle" x="${-canvasWidth / 2}" y="${seatingTop}" width="${sideAisle}" height="${seating.height}"></rect>
      <rect class="side-aisle" x="${canvasWidth / 2 - sideAisle}" y="${seatingTop}" width="${sideAisle}" height="${seating.height}"></rect>
    `;
  }

  const markers = Object.entries(physical.resolvedPlacements).map(([deviceId, placement]) => {
    const device = deviceById.get(deviceId);
    if (!device || !visibleDeviceIds.has(deviceId)) return "";
    const selected = isCanvasObjectSelected("device", deviceId) || state.selectedDeviceId === deviceId;
    const candidate = state.placementCandidateId === deviceId;
    const quantity = device.quantity > 1 ? ` ×${device.quantity}` : "";
    const label = physicalShortLabel(device);
    const converter = device.category === "converter";
    return `<g class="physical-marker ${converter ? "converter-marker" : ""} ${selected ? "selected-marker" : ""} ${candidate ? "placement-candidate" : ""}" data-device-id="${escapeHtml(deviceId)}" transform="translate(${placement.center.x} ${-placement.center.y})" tabindex="-1" role="button" aria-label="${escapeHtml(`${device.name}${quantity}`)}">
      <circle class="marker-hit-area" r="${converter ? "0.75" : "0.88"}"></circle>
      <circle class="marker-disc" r="${converter ? "0.5" : "0.76"}"></circle>
      ${converter ? "" : `<text class="marker-label" x="0" y="0.22">${escapeHtml(label)}</text>`}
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
    ${rear ? `<rect class="rear-grid" x="${rear.center.x - rear.width / 2}" y="${-rear.center.y - rear.height / 2}" width="${rear.width}" height="${rear.height}"></rect>` : ""}
    ${aisleMarks}
    ${rows ? `<g class="seating-rows">${rows}</g>` : ""}
    ${auditorium ? `<text class="map-label" x="0" y="${-auditorium.height / 2 + 1.9}" text-anchor="middle">FRONT · STAGE / CHANCEL</text><text class="map-label" x="0" y="${auditorium.height / 2 - 1}" text-anchor="middle">REAR WALL</text>` : ""}
    <path class="dimension-line" d="M${-canvasWidth / 2 + 1} ${-canvasHeight / 2 - 1.1} H${canvasWidth / 2 - 1}"></path>
    <text class="dimension-label" x="0" y="${-canvasHeight / 2 - 1.7}" text-anchor="middle">≈ ${canvasWidth} ${escapeHtml(units)} wall-to-wall</text>
    <path class="dimension-line" d="M${canvasWidth / 2 + 1.1} ${-canvasHeight / 2 + 2} V${canvasHeight / 2 - 2}"></path>
    <text class="dimension-label" x="${canvasWidth / 2 + 2.3}" y="0" transform="rotate(90 ${canvasWidth / 2 + 2.3} 0)" text-anchor="middle">≈ ${canvasHeight} ${escapeHtml(units)} total length</text>
    <g class="special-region-label">
      ${seating ? `<text class="region-label seating-region-label" x="${seating.center.x + seating.width / 2 - (physical.aisles?.sideWidth ?? 0) - 0.8}" y="${-seating.center.y - seating.height / 2 + 1.4}" text-anchor="end">${escapeHtml(seating.label)}</text>` : ""}
      ${frontRack ? `<text class="special-region-trigger" data-region-id="front_rack" role="button" tabindex="-1" aria-label="Select region label: ${escapeHtml(frontRack.label)}" x="${frontRack.center.x - frontRack.width / 2}" y="${-frontRack.center.y - frontRack.height / 2 - 0.55}">${escapeHtml(frontRack.label.toUpperCase())}</text>` : ""}
      ${avBench ? `<text class="special-region-trigger av-label" data-region-id="av_bench" role="button" tabindex="-1" aria-label="Select region label: ${escapeHtml(avBench.label)}" x="${avBench.center.x}" y="${-avBench.center.y - avBench.height / 2 - 0.55}" text-anchor="middle">${escapeHtml(avBench.label.toUpperCase())}</text>` : ""}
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
  const point = pointerToViewBox({ clientX, clientY }, svg, getPhysicalDimensions());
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
  const targetRegion = state.physicalLayout.regions.find((region) => region.id === placement.parentId);
  const units = state.physicalLayout.coordinateSystem.units;
  const modal = showModal("Place or move a device", `
    <p>Destination: <strong>${escapeHtml(targetRegion?.label ?? placement.parentId)}</strong> (<code>${escapeHtml(placement.parentId)}</code>) · center offset (${placement.x}, ${placement.y}) ${escapeHtml(units)} <small>(+x right, +y up from parent center)</small>.</p>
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
    state.placingDeviceId = null;
    state.physicalSidebarTab = "details";
    renderApp();
  }
}

function renderPhysicalList(workspace, physical) {
  const list = workspace.querySelector("#physical-device-list");
  if (!list) return;
  const placedIds = new Set(Object.keys(physical.resolvedPlacements));
  const visibleDevices = getVisibleDevices();
  const unplaced = visibleDevices.filter((device) => !placedIds.has(device.id));
  const placed = visibleDevices.filter((device) => placedIds.has(device.id));
  const countNode = workspace.querySelector("#physical-device-count");
  if (countNode) countNode.textContent = `${placed.length}/${placedIds.size}`;
  list.innerHTML = placed.length ? placed.map((device) => `
    <button type="button" class="placed-device ${isCanvasObjectSelected("device", device.id) ? "active" : ""}" data-focus-device="${escapeHtml(device.id)}"${device.notes ? ` title="${escapeHtml(device.notes)}"` : ""}>
      <span class="device-index">${escapeHtml(physicalShortLabel(device))}</span>
      <span class="placed-name">${escapeHtml(device.name)}${device.quantity > 1 ? `<small>×${device.quantity} · ${escapeHtml(device.zone)}</small>` : `<small>${escapeHtml(device.zone)}</small>`}</span>
    </button>
  `).join("") : `<p class="physical-empty-state">No placed groups match these filters.</p>`;
  list.querySelectorAll("[data-focus-device]").forEach((button) => {
    button.addEventListener("click", () => {
      state.physicalSidebarTab = "details";
      selectDevice(button.dataset.focusDevice);
    });
  });
  const unplacedCard = workspace.querySelector("#unplaced-card");
  unplacedCard.hidden = !unplaced.length;
  unplacedCard.innerHTML = unplaced.length
    ? `<p class="eyebrow">NOT PLACED ON FLOOR PLAN (${unplaced.length})</p>
      <div class="unplaced-device-list">${unplaced.map((device) => `
        <div class="unplaced-device-row">
          <button type="button" class="unplaced-device-chip" data-unplaced-inspect="${escapeHtml(device.id)}">${escapeHtml(device.name)}</button>
          ${editorState.available ? `<button type="button" class="text-button unplaced-place-btn" data-unplaced-place="${escapeHtml(device.id)}">Place</button>` : ""}
        </div>
      `).join("")}</div>`
    : "";
  unplacedCard.querySelectorAll("[data-unplaced-inspect]").forEach((button) => {
    button.addEventListener("click", () => {
      state.physicalSidebarTab = "details";
      selectDevice(button.dataset.unplacedInspect);
    });
  });
  unplacedCard.querySelectorAll("[data-unplaced-place]").forEach((button) => {
    button.addEventListener("click", () => {
      state.placingDeviceId = button.dataset.unplacedPlace;
      renderPhysical(workspace);
    });
  });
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
    const afterSave = form._afterSave;
    form._afterSave = null;
    setCanvasSelection([{ type: "region", id: updated.id }]);
    if (afterSave) afterSave();
    else renderApp();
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
  const connectedPortIds = new Set(
    connections.flatMap((item) => {
      const ids = [];
      if (endpointDeviceId(item.from) === device.id) ids.push(endpointPortId(item.from));
      if (endpointDeviceId(item.to) === device.id) ids.push(endpointPortId(item.to));
      return ids;
    })
  );
  const quantityLine = device.quantity > 1
    ? `<div class="detail-line"><span>Grouped quantity</span><strong>${device.quantity} units</strong></div>`
    : "";
  const hostDevice = device.hostDeviceId ? deviceById.get(device.hostDeviceId) : null;
  const hostPortById = new Map((hostDevice?.ports ?? []).map((port) => [port.id, port]));
  const hostingLines = hostDevice
    ? `<div class="detail-line"><span>Runs on</span><strong><button type="button" class="inline-jump-link" data-jump-entity="${escapeHtml(hostDevice.id)}">${escapeHtml(hostDevice.name)} ↗</button></strong></div>`
    : device.entityType === "service"
      ? `<div class="detail-line"><span>Endpoint type</span><strong>External service</strong></div>`
      : "";
  const placement = device.entityType === "device" ? state.physicalLayout.placements[device.id] : null;
  const placementRegion = placement ? state.physicalLayout.regions.find((item) => item.id === placement.parentId) : null;
  const placementLine = device.entityType === "device"
    ? placement
      ? `<div class="detail-line"><span>Floor plan</span><strong>${escapeHtml(placementRegion?.label ?? placement.parentId)} (${placement.x}, ${placement.y} ${escapeHtml(state.physicalLayout.coordinateSystem.units)})</strong></div>`
      : `<div class="detail-line"><span>Floor plan</span><strong>Not placed</strong></div>`
    : "";
  const entityTitle = device.entityType === "device" ? "DEVICE GROUP" : `${titleCase(device.entityType)} ENDPOINT`;
  const hasManyPorts = device.ports.length > 8;
  const effectivePortFilter = !hasManyPorts
    ? "all"
    : state.inspectorPortFilter === "connected" && connectedPortIds.size === 0
      ? "all"
      : state.inspectorPortFilter;
  const portQuery = state.inspectorPortSearch.trim().toLowerCase();
  const visiblePorts = device.ports.filter((port) => {
    if (effectivePortFilter === "connected" && !connectedPortIds.has(port.id)) return false;
    if (effectivePortFilter === "input" && port.direction !== "input" && port.direction !== "bidirectional") return false;
    if (effectivePortFilter === "output" && port.direction !== "output" && port.direction !== "bidirectional") return false;
    if (!portQuery) return true;
    return [port.id, port.label, port.channel, port.protocol, port.notes]
      .some((value) => String(value ?? "").toLowerCase().includes(portQuery));
  });
  inspector.innerHTML = `
    <div class="inspector-head"><div><p class="eyebrow">${escapeHtml(entityTitle)} · ${escapeHtml(device.id)}</p><h2>${escapeHtml(device.name)}</h2></div><span class="category-pill category-${safeClass(device.category)}">${escapeHtml(titleCase(device.category))}</span></div>
    <div class="detail-lines">
      <div class="detail-line"><span>Location</span><strong>${device.category === "converter" ? `Inline · ${escapeHtml(device.zone)}` : escapeHtml(device.zone)}</strong></div>
      ${device.model ? `<div class="detail-line"><span>Model</span><strong>${escapeHtml(device.model)}</strong></div>` : ""}
      ${quantityLine}
      ${hostingLines}
      ${placementLine}
    </div>
    ${device.notes ? `<p class="notes-block">${escapeHtml(device.notes)}</p>` : ""}
    <div class="inspector-actions">
      ${editorState.available && device.entityType === "device" ? `<button type="button" class="primary-button" data-action="edit-device">Edit device</button>` : ""}
      ${editorState.available && device.entityType === "device" && state.page === "physical" && !placement ? `<button type="button" class="secondary-button" data-action="start-place-device">Place on map</button>` : ""}
      <button type="button" class="secondary-button" data-trace="upstream">Trace upstream</button>
      <button type="button" class="secondary-button" data-trace="downstream">Trace downstream</button>
      ${state.page !== "inventory" && (state.page === "logical" || placement) ? `<button type="button" class="secondary-button ${state.moveNode ? "active-toggle" : ""}" data-action="move-node" aria-pressed="${state.moveNode}">${state.moveNode ? "Finish move" : "Move node"}</button>` : ""}
      ${editorState.available && device.entityType === "device" ? `<button type="button" class="danger-button" data-action="delete-device">Delete</button>` : ""}
      ${state.traceConnectionIds.size ? `<button type="button" class="text-button" data-action="clear-trace">Clear trace</button>` : ""}
    </div>
    <div class="inspector-section"><div class="section-title"><h3>Connected signals</h3><span>${connections.length}</span></div>
      ${connections.length ? `<ul class="connection-list">${connections.map((item) => `
        <li><button type="button" data-connection-select="${escapeHtml(item.id)}"${item.notes ? ` title="${escapeHtml(item.notes)}"` : ""}><span class="protocol-dot ${protocolClass(item.protocol)}"></span>
          <span><strong>${escapeHtml(item.protocol)}</strong><small>${escapeHtml(formatEndpointDisplay(item.from))} → ${escapeHtml(formatEndpointDisplay(item.to))}</small></span><span class="arrow">↗</span></button></li>
      `).join("")}</ul>` : `<p class="muted-copy">No connections configured.</p>`}
    </div>
    <div class="inspector-section"><div class="section-title"><h3>Ports</h3><span>${visiblePorts.length === device.ports.length ? device.ports.length : `${visiblePorts.length} of ${device.ports.length}`}</span></div>
      ${hasManyPorts ? `
        <div class="inspector-port-controls">
          <input type="search" class="inspector-port-search" data-inspector-port-search value="${escapeHtml(state.inspectorPortSearch)}" placeholder="Filter ${device.ports.length} ports…" aria-label="Filter device ports">
          <div class="port-filter-pills" role="group" aria-label="Port filter">
            ${connectedPortIds.size ? `<button type="button" class="filter-pill ${effectivePortFilter === "connected" ? "active" : ""}" data-inspector-port-filter="connected">Connected (${connectedPortIds.size})</button>` : ""}
            <button type="button" class="filter-pill ${effectivePortFilter === "all" ? "active" : ""}" data-inspector-port-filter="all">All (${device.ports.length})</button>
            <button type="button" class="filter-pill ${effectivePortFilter === "input" ? "active" : ""}" data-inspector-port-filter="input">In</button>
            <button type="button" class="filter-pill ${effectivePortFilter === "output" ? "active" : ""}" data-inspector-port-filter="output">Out</button>
          </div>
        </div>
      ` : ""}
      ${visiblePorts.length ? `<ul class="port-list">${visiblePorts.map((port) => `
        <li class="${connectedPortIds.has(port.id) ? "connected-port" : ""}"${port.notes ? ` title="${escapeHtml(port.notes)}"` : ""}><div><strong>${escapeHtml(port.label)}</strong><small>${escapeHtml(port.channel ?? port.id)}${port.hostPortId ? ` · Host port: ${escapeHtml(hostPortById.get(port.hostPortId)?.label ?? port.hostPortId)}` : ""}${port.notes ? ` · ${escapeHtml(port.notes)}` : ""}</small></div>
          <span class="port-meta">${escapeHtml(titleCase(port.direction))}<br>${escapeHtml(port.protocol)}</span></li>
      `).join("")}</ul>` : `<p class="muted-copy">${device.ports.length ? "No ports match this filter." : "No ports have been defined."}</p>`}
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
  const fromId = endpointDeviceId(connection.from);
  const toId = endpointDeviceId(connection.to);
  return `
    <div class="inspector-head"><div><p class="eyebrow">CONNECTION · ${escapeHtml(connection.id)}</p><h2>${escapeHtml(connection.protocol)}</h2></div><span class="protocol-dot ${protocolClass(connection.protocol)}"></span></div>
    <div class="detail-lines">
      <div class="detail-line"><span>From</span><strong><button type="button" class="inline-jump-link" data-jump-entity="${escapeHtml(fromId)}" title="${escapeHtml(connection.from)}">${escapeHtml(formatEndpointDisplay(connection.from))} ↗</button></strong></div>
      <div class="detail-line"><span>To</span><strong><button type="button" class="inline-jump-link" data-jump-entity="${escapeHtml(toId)}" title="${escapeHtml(connection.to)}">${escapeHtml(formatEndpointDisplay(connection.to))} ↗</button></strong></div>
      <div class="detail-line"><span>Medium</span><strong>${escapeHtml(titleCase(connection.medium))}</strong></div>
      <div class="detail-line"><span>Status</span><strong>${escapeHtml(titleCase(connection.status ?? "active"))}</strong></div>
      <div class="detail-line"><span>Domains</span><strong class="domain-badges">${connection.domains.map((domain) => `<span class="domain-badge domain-${safeClass(domain)}">${escapeHtml(titleCase(domain))}</span>`).join("")}</strong></div>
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
  inspector.querySelectorAll("[data-jump-entity]").forEach((button) => {
    button.addEventListener("click", () => {
      const targetId = button.dataset.jumpEntity;
      const target = entityById.get(targetId);
      if (!target) return;
      if (target.entityType !== "device" && state.page !== "logical") state.page = "logical";
      selectDevice(targetId);
    });
  });
  inspector.querySelectorAll("[data-connection-select]").forEach((button) => {
    button.addEventListener("click", () => {
      setCanvasSelection([{ type: "connection", id: button.dataset.connectionSelect }]);
      state.page === "logical" ? renderApp() : renderInspector(inspector);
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
  inspector.querySelector('[data-action="start-place-device"]')?.addEventListener("click", () => {
    if (!state.selectedDeviceId) return;
    state.placingDeviceId = state.selectedDeviceId;
    renderApp();
  });
  inspector.querySelector('[data-action="move-node"]')?.addEventListener("click", () => {
    state.moveNode = !state.moveNode;
    if (!state.moveNode) flushLayoutSave();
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
  const previousDeviceId = state.selectedDeviceId;
  state.selectedCanvasObjects = unique;
  const single = unique.length === 1 ? unique[0] : null;
  state.selectedDeviceId = single?.type === "device" ? single.id : null;
  state.selectedConnectionId = single?.type === "connection" ? single.id : null;
  state.selectedRegionId = single?.type === "region" ? single.id : null;
  if (state.selectedDeviceId !== previousDeviceId) {
    state.inspectorPortSearch = "";
    state.inspectorPortFilter = "connected";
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
  state.activeDomains = new Set(SIGNAL_DOMAINS);
  const switchedToLogical = state.page !== "logical";
  state.page = "logical";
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

function prepareLogicalNodeDrag(svg, deviceId) {
  const visibleConnections = getVisibleConnections();
  const logicalLoopIds = getLogicalLoopConnectionIds(getLogicalEntities(setup), setup.connections);
  const pairGroups = new Map();
  for (const connection of visibleConnections) {
    const key = `${endpointDeviceId(connection.from)}->${endpointDeviceId(connection.to)}`;
    if (!pairGroups.has(key)) pairGroups.set(key, []);
    pairGroups.get(key).push(connection.id);
  }

  const nodeEl = svg.querySelector(`.device-node[data-device-id="${CSS.escape(deviceId)}"]`);
  const wires = [];
  for (const connection of visibleConnections) {
    const sourceId = endpointDeviceId(connection.from);
    const destinationId = endpointDeviceId(connection.to);
    if (sourceId !== deviceId && destinationId !== deviceId) continue;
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
      badgeEl: svg.querySelector(`.wire-badge[data-badge-connection-id="${CSS.escape(connection.id)}"]`)
    });
  }

  const hostingLinks = [];
  for (const path of svg.querySelectorAll(".hosting-link[data-host-id][data-software-id]")) {
    const hostId = path.dataset.hostId;
    const softwareId = path.dataset.softwareId;
    if (hostId !== deviceId && softwareId !== deviceId) continue;
    hostingLinks.push({ hostId, softwareId, path });
  }

  return { deviceId, nodeEl, wires, hostingLinks };
}

function applyLogicalNodeDrag(dragState) {
  const position = state.logicalPositions[dragState.deviceId];
  if (!position) return;
  if (dragState.nodeEl) {
    dragState.nodeEl.setAttribute("transform", `translate(${position.x} ${position.y})`);
  }
  const flowDirection = state.logicalFlowDirection;
  for (const wire of dragState.wires) {
    const source = state.logicalPositions[wire.sourceId];
    const destination = state.logicalPositions[wire.destinationId];
    if (!source || !destination) continue;
    const routed = connectionPath(
      source,
      destination,
      wire.sourceId,
      wire.destinationId,
      wire.isLoop,
      flowDirection,
      wire.parallelIndex,
      wire.parallelCount
    );
    if (wire.hitPath) wire.hitPath.setAttribute("d", routed.d);
    if (wire.wirePath) wire.wirePath.setAttribute("d", routed.d);
    if (wire.badgeEl) wire.badgeEl.setAttribute("transform", `translate(${routed.labelX} ${routed.labelY})`);
  }
  for (const link of dragState.hostingLinks) {
    const host = state.logicalPositions[link.hostId];
    const software = state.logicalPositions[link.softwareId];
    if (!host || !software) continue;
    const routed = connectionPath(host, software, link.hostId, link.softwareId, false, flowDirection);
    link.path.setAttribute("d", routed.d);
  }
}

function attachCanvasInteractions(svg, view, dimensions, workspace) {
  if (!svg) return;
  const cameraKey = view === "logical" ? "logicalCamera" : "physicalCamera";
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
    if (gesture.type === "pan" || gesture.type === "region") {
      if (!gesture.moved && Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 3) return;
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
    if (gesture.type !== "device") return;
    if (!gesture.moved && Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 3) return;
    gesture.moved = true;
    const point = clientToViewBox(event.clientX, event.clientY, gesture.inverseCtm);
    const worldX = (point.x - camera.x) / camera.scale + gesture.grabOffsetX;
    const worldY = (point.y - camera.y) / camera.scale + gesture.grabOffsetY;
    if (view === "logical") {
      state.logicalPositions[gesture.id] = state.logicalFlowDirection === "left-to-right"
        ? { x: state.logicalPositions[gesture.id].x, y: worldY }
        : { x: worldX, y: state.logicalPositions[gesture.id].y };
      applyLogicalNodeDrag(gesture.logicalDrag);
    } else {
      setPhysicalDevicePosition(gesture.id, worldX, -worldY);
      renderPhysicalScene(workspace);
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
  }

  svg.addEventListener("wheel", (event) => {
    event.preventDefault();
    const point = pointerToViewBox(event, svg, dimensions);
    if (event.ctrlKey || event.metaKey) {
      zoomAt(view, point.x, point.y, Math.exp(-event.deltaY * 0.002));
    } else {
      const unitsPerPx = svgUnitsPerPixel(svg, dimensions);
      camera.x -= event.deltaX * unitsPerPx;
      camera.y -= event.deltaY * unitsPerPx;
      updateCamera(svg, view);
    }
  }, { passive: false });

  svg.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (view === "physical" && state.placingDeviceId) {
      event.preventDefault();
      const point = pointerToViewBox(event, svg, dimensions);
      const worldX = (point.x - camera.x) / camera.scale;
      const worldY = -(point.y - camera.y) / camera.scale;
      const physical = resolvePhysicalLayout(state.physicalLayout);
      const parent = findContainingPhysicalRegion(physical, worldX, worldY);
      const targetDeviceId = state.placingDeviceId;
      state.placingDeviceId = null;
      if (parent) {
        openPlacementPicker({
          parentId: parent.id,
          x: roundToTenth(worldX - parent.center.x),
          y: roundToTenth(worldY - parent.center.y),
          zone: parent.zone
        }, targetDeviceId);
      } else {
        showModal("Choose a spot inside the floor plan", `<p>Click inside a defined room or region to place this device group.</p>`);
        renderPhysical(workspace);
      }
      return;
    }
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
      const startPoint = clientToViewBox(event.clientX, event.clientY, inverseCtm);
      const pointerWorldX = (startPoint.x - camera.x) / camera.scale;
      const pointerWorldY = (startPoint.y - camera.y) / camera.scale;
      let grabOffsetX = 0;
      let grabOffsetY = 0;
      if (view === "logical") {
        const pos = state.logicalPositions[id];
        if (pos) {
          grabOffsetX = pos.x - pointerWorldX;
          grabOffsetY = pos.y - pointerWorldY;
        }
      } else {
        const resolved = resolvePhysicalLayout(state.physicalLayout).resolvedPlacements[id];
        if (resolved) {
          grabOffsetX = resolved.center.x - pointerWorldX;
          grabOffsetY = (-resolved.center.y) - pointerWorldY;
        }
      }
      gesture = {
        type: "device",
        id,
        startX: event.clientX,
        startY: event.clientY,
        grabOffsetX,
        grabOffsetY,
        inverseCtm,
        logicalDrag: view === "logical" ? prepareLogicalNodeDrag(svg, id) : null,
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
        unitsPerPx,
        moved: false
      };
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
    svg.classList.remove("is-panning");
    if (gesture.type === "device") {
      if (state.dragTargetRegionId) {
        state.dragTargetRegionId = null;
        if (view === "physical") renderPhysicalScene(workspace);
      }
      if (!gesture.moved) {
        setCanvasSelection([{ type: "device", id: gesture.id }]);
        state.traceConnectionIds.clear();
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
    } else if (gesture.type === "pan" && !gesture.moved && !state.spaceDown && state.selectedCanvasObjects.length > 0) {
      setCanvasSelection([]);
      renderApp();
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
    if (moveRafId !== null) {
      window.cancelAnimationFrame(moveRafId);
      moveRafId = null;
    }
    pendingMoveEvent = null;
    svg.classList.remove("is-panning");
    removeSelectionMarquee(svg);
    if (state.dragTargetRegionId) {
      state.dragTargetRegionId = null;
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

function setPhysicalDevicePosition(deviceId, worldX, worldY, { highlightTarget = true } = {}) {
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const placement = state.physicalLayout.placements[deviceId];
  if (!placement) return;
  const containing = findContainingPhysicalRegion(physical, worldX, worldY);
  const parent = containing ?? physical.regions.find((region) => region.id === placement.parentId);
  if (!parent) return;
  const maxX = Math.max(0, parent.width / 2 - 0.05);
  const maxY = Math.max(0, parent.height / 2 - 0.05);
  placement.parentId = parent.id;
  placement.x = clamp(roundToTenth(worldX - parent.center.x), -maxX, maxX);
  placement.y = clamp(roundToTenth(worldY - parent.center.y), -maxY, maxY);
  if (highlightTarget) state.dragTargetRegionId = parent.id;
}

function handleCanvasKeydown(event, view, svg, workspace, dimensions) {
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
      scheduleLayoutSave(500);
    } else {
      const multiplier = event.shiftKey ? 2.5 : 1;
      const panX = Math.max(1, dimensions.width * 0.06) * multiplier;
      const panY = Math.max(1, dimensions.height * 0.06) * multiplier;
      camera.x += event.key === "ArrowLeft" ? panX : event.key === "ArrowRight" ? -panX : 0;
      camera.y += event.key === "ArrowUp" ? panY : event.key === "ArrowDown" ? -panY : 0;
      updateCamera(svg, view);
    }
  } else if (event.key === "Escape") {
    if (state.placingDeviceId) {
      state.placingDeviceId = null;
      if (view === "physical") renderPhysical(workspace);
      return;
    }
    if (state.moveNode) flushLayoutSave();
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
    if (!position) return;
    if (state.logicalFlowDirection === "left-to-right") {
      position.y -= vertical * 20;
    } else {
      position.x += horizontal * 20;
    }
    return;
  }
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const resolved = physical.resolvedPlacements[state.selectedDeviceId];
  if (!resolved) return;
  const delta = step === 5 ? 2 : 0.5;
  const nextWorldX = resolved.center.x + Math.sign(horizontal) * delta;
  const nextWorldY = resolved.center.y + Math.sign(vertical) * delta;
  setPhysicalDevicePosition(state.selectedDeviceId, nextWorldX, nextWorldY, { highlightTarget: false });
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
      : getPhysicalDimensions();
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
  const maxScale = view === "physical" ? 8 : 4;
  const nextScale = Math.min(maxScale, Math.max(0.35, camera.scale * factor));
  const worldX = (anchorX - camera.x) / camera.scale;
  const worldY = (anchorY - camera.y) / camera.scale;
  camera.scale = nextScale;
  camera.x = anchorX - worldX * nextScale;
  camera.y = anchorY - worldY * nextScale;
  const svg = document.querySelector(view === "logical" ? "#logical-svg" : "#physical-svg");
  if (svg) updateCamera(svg, view);
}

function zoomToPhysicalLocation(zone) {
  const svg = document.querySelector("#physical-svg");
  state.lastZoomedZone = zone ?? "all";
  if (!zone || zone === "all") {
    resetCamera("physical");
    return;
  }
  if (!svg) return;
  const physical = resolvePhysicalLayout(state.physicalLayout);
  const matchingRegions = physical.regions.filter((region) =>
    region.parentId !== "canvas" && region.zone === zone
  );
  const matchingPlacements = Object.entries(physical.resolvedPlacements)
    .filter(([deviceId]) => deviceById.get(deviceId)?.zone === zone)
    .map(([, placement]) => placement);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const region of matchingRegions) {
    const rx = region.center.x;
    const ry = -region.center.y;
    minX = Math.min(minX, rx - region.width / 2);
    maxX = Math.max(maxX, rx + region.width / 2);
    minY = Math.min(minY, ry - region.height / 2);
    maxY = Math.max(maxY, ry + region.height / 2);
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

  // Fill up to 2/3 of the viewport with the selected location so ~1/3 shows surrounding context,
  // while capping auto-zoom so small regions (e.g. Front Rack, AV bench) keep surrounding room context and full labels visible.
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
    : getPhysicalDimensions();
  let bounds;
  if (view === "logical") {
    const connections = getVisibleConnections();
    const ids = new Set(connections.flatMap((connection) => [
      endpointDeviceId(connection.from), endpointDeviceId(connection.to)
    ]));
    for (const endpoint of setup.softwareEndpoints) {
      if (ids.has(endpoint.id) && endpoint.hostDeviceId) ids.add(endpoint.hostDeviceId);
    }
    const visibleNodes = getLogicalEntities(setup)
      .filter((entity) => ids.has(entity.id))
      .map((entity) => ({ entity, point: state.logicalPositions[entity.id] }))
      .filter(({ point }) => Boolean(point));
    if (!visibleNodes.length) return resetCamera(view);
    const horizontal = state.logicalFlowDirection === "left-to-right";
    bounds = {
      minX: Math.min(...visibleNodes.map(({ entity, point }) => point.x - (entity.category === "converter" ? 28 : 104))),
      maxX: Math.max(...visibleNodes.map(({ entity, point }) => point.x + (entity.category === "converter" ? 28 : 104))),
      minY: Math.min(...visibleNodes.map(({ entity, point }) => point.y - (entity.category === "converter" ? 36 : (horizontal ? 68 : 54)))),
      maxY: Math.max(...visibleNodes.map(({ entity, point }) => point.y + (entity.category === "converter" ? 36 : (horizontal ? 62 : 54))))
    };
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
  const paddingX = visibleWidth * 0.03;
  const paddingY = visibleHeight * 0.03;
  const contentWidth = Math.max(1, bounds.maxX - bounds.minX);
  const contentHeight = Math.max(1, bounds.maxY - bounds.minY);
  const scale = Math.min(
    (visibleWidth - paddingX * 2) / contentWidth,
    (visibleHeight - paddingY * 2) / contentHeight,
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

function protocolLegend(connections, hasHostingRelations = false, hasBackwardLoop = false) {
  const protocols = [...new Set(connections.map((connection) => connection.protocol))];
  const swatch = (cls) => `<svg class="protocol-swatch" width="26" height="10" viewBox="0 0 26 10" aria-hidden="true"><line x1="1" y1="5" x2="25" y2="5" class="${cls}" /></svg>`;
  const items = protocols.map((protocol) =>
    `<span class="legend-item">${swatch(`wire legend-wire ${protocolClass(protocol)}`)}${escapeHtml(protocol)}</span>`
  );
  if (hasBackwardLoop) items.push(`<span class="legend-item">${swatch("wire legend-wire dante loop-wire")}Signal loop return</span>`);
  if (hasHostingRelations) items.push(`<span class="legend-item">${swatch("hosting-link")}Runs on · not a signal</span>`);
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
  parallelCount = 1
) {
  const nodeSize = (entityId) => entityById.get(entityId)?.category === "converter"
    ? { width: 30, height: 30 }
    : { width: 192, height: 86 };
  const sourceSize = nodeSize(sourceId);
  const destinationSize = nodeSize(destinationId);
  const slot = parallelIndex - (parallelCount - 1) / 2;
  const isBackwardLoop = isLoop && (
    sourceId === destinationId ||
    (flowDirection === "top-to-bottom" ? source.y >= destination.y : source.x >= destination.x)
  );

  if (isBackwardLoop) {
    if (sourceId === destinationId) {
      const startX = source.x + sourceSize.width / 2;
      const loopX = startX + 74 + Math.abs(slot) * 20;
      const d = `M${startX} ${source.y - 14} C${loopX} ${source.y - 78}, ${loopX} ${source.y + 78}, ${startX} ${source.y + 14}`;
      return { d, labelX: loopX - 10, labelY: source.y, isBackwardLoop: true };
    }
    if (flowDirection === "top-to-bottom") {
      if (Math.abs(source.y - destination.y) < sourceSize.height) {
        const side = source.x > destination.x ? -1 : 1;
        const startY = source.y + side * sourceSize.height / 2;
        const endY = destination.y + side * destinationSize.height / 2;
        const laneOffset = 46 + parallelIndex * 18;
        const laneY = side < 0
          ? Math.min(startY, endY) - laneOffset
          : Math.max(startY, endY) + laneOffset;
        const xOffset = slot * 14;
        const d = `M${source.x + xOffset} ${startY} C${source.x + xOffset} ${laneY}, ${destination.x + xOffset} ${laneY}, ${destination.x + xOffset} ${endY}`;
        return { d, ...cubicMidpoint(source.x + xOffset, startY, source.x + xOffset, laneY, destination.x + xOffset, laneY, destination.x + xOffset, endY), isBackwardLoop: true };
      }
      const routeLeft = Math.min(source.x, destination.x) <= 450;
      const side = routeLeft ? -1 : 1;
      const startX = source.x + side * sourceSize.width / 2;
      const endX = destination.x + side * destinationSize.width / 2;
      const laneOffset = 68 + parallelIndex * 24;
      const laneX = routeLeft
        ? Math.min(startX, endX) - laneOffset
        : Math.max(startX, endX) + laneOffset;
      const yOffset = slot * 12;
      const d = `M${startX} ${source.y + yOffset} C${laneX} ${source.y + yOffset}, ${laneX} ${destination.y + yOffset}, ${endX} ${destination.y + yOffset}`;
      return { d, ...cubicMidpoint(startX, source.y + yOffset, laneX, source.y + yOffset, laneX, destination.y + yOffset, endX, destination.y + yOffset), isBackwardLoop: true };
    }
    if (Math.abs(source.x - destination.x) < sourceSize.width) {
      const side = source.y > destination.y ? -1 : 1;
      const startX = source.x + side * sourceSize.width / 2;
      const endX = destination.x + side * destinationSize.width / 2;
      const laneOffset = 48 + parallelIndex * 18;
      const laneX = side < 0
        ? Math.min(startX, endX) - laneOffset
        : Math.max(startX, endX) + laneOffset;
      const yOffset = slot * 12;
      const d = `M${startX} ${source.y + yOffset} C${laneX} ${source.y + yOffset}, ${laneX} ${destination.y + yOffset}, ${endX} ${destination.y + yOffset}`;
      return { d, ...cubicMidpoint(startX, source.y + yOffset, laneX, source.y + yOffset, laneX, destination.y + yOffset, endX, destination.y + yOffset), isBackwardLoop: true };
    }
    const routeAbove = Math.min(source.y, destination.y) <= 450;
    const side = routeAbove ? -1 : 1;
    const startY = source.y + side * sourceSize.height / 2;
    const endY = destination.y + side * destinationSize.height / 2;
    const laneOffset = 68 + parallelIndex * 24;
    const laneY = routeAbove
      ? Math.min(startY, endY) - laneOffset
      : Math.max(startY, endY) + laneOffset;
    const xOffset = slot * 16;
    const d = `M${source.x + xOffset} ${startY} C${source.x + xOffset} ${laneY}, ${destination.x + xOffset} ${laneY}, ${destination.x + xOffset} ${endY}`;
    return { d, ...cubicMidpoint(source.x + xOffset, startY, source.x + xOffset, laneY, destination.x + xOffset, laneY, destination.x + xOffset, endY), isBackwardLoop: true };
  }

  if (flowDirection === "top-to-bottom") {
    if (Math.abs(destination.y - source.y) < (sourceSize.height + destinationSize.height) / 2) {
      const direction = destination.x >= source.x ? 1 : -1;
      const startX = source.x + direction * sourceSize.width / 2;
      const endX = destination.x - direction * destinationSize.width / 2;
      const ySpread = parallelCount > 1 ? slot * Math.min(11, 56 / (parallelCount - 1)) : 0;
      const startY = source.y + (sourceSize.height > 30 ? ySpread : 0);
      const endY = destination.y + (destinationSize.height > 30 ? ySpread : 0);
      const bend = Math.max(35, Math.abs(endX - startX) * 0.35);
      const cY1 = startY + slot * 14;
      const cY2 = endY + slot * 14;
      const d = `M${startX} ${startY} C${startX + bend * direction} ${cY1}, ${endX - bend * direction} ${cY2}, ${endX} ${endY}`;
      return { d, ...cubicMidpoint(startX, startY, startX + bend * direction, cY1, endX - bend * direction, cY2, endX, endY), isBackwardLoop: false };
    }
    const direction = destination.y >= source.y ? 1 : -1;
    const startY = source.y + direction * sourceSize.height / 2;
    const endY = destination.y - direction * destinationSize.height / 2;
    const xSpread = parallelCount > 1 ? slot * Math.min(22, 130 / (parallelCount - 1)) : 0;
    const startX = source.x + (sourceSize.width > 30 ? xSpread : 0);
    const endX = destination.x + (destinationSize.width > 30 ? xSpread : 0);
    const bend = Math.max(40, Math.abs(endY - startY) * 0.42);
    const cX1 = startX + slot * 16;
    const cX2 = endX + slot * 16;
    const d = `M${startX} ${startY} C${cX1} ${startY + bend * direction}, ${cX2} ${endY - bend * direction}, ${endX} ${endY}`;
    return { d, ...cubicMidpoint(startX, startY, cX1, startY + bend * direction, cX2, endY - bend * direction, endX, endY), isBackwardLoop: false };
  }

  if (Math.abs(destination.x - source.x) < (sourceSize.width + destinationSize.width) / 2) {
    const direction = destination.y >= source.y ? 1 : -1;
    const startY = source.y + direction * sourceSize.height / 2;
    const endY = destination.y - direction * destinationSize.height / 2;
    const xSpread = parallelCount > 1 ? slot * Math.min(22, 130 / (parallelCount - 1)) : 0;
    const startX = source.x + (sourceSize.width > 30 ? xSpread : 0);
    const endX = destination.x + (destinationSize.width > 30 ? xSpread : 0);
    const bend = Math.max(35, Math.abs(endY - startY) * 0.35);
    const cX1 = startX + slot * 14;
    const cX2 = endX + slot * 14;
    const d = `M${startX} ${startY} C${cX1} ${startY + bend * direction}, ${cX2} ${endY - bend * direction}, ${endX} ${endY}`;
    return { d, ...cubicMidpoint(startX, startY, cX1, startY + bend * direction, cX2, endY - bend * direction, endX, endY), isBackwardLoop: false };
  }
  const direction = destination.x >= source.x ? 1 : -1;
  const startX = source.x + direction * sourceSize.width / 2;
  const endX = destination.x - direction * destinationSize.width / 2;
  const ySpread = parallelCount > 1 ? slot * Math.min(12, 62 / (parallelCount - 1)) : 0;
  const startY = source.y + (sourceSize.height > 30 ? ySpread : 0);
  const endY = destination.y + (destinationSize.height > 30 ? ySpread : 0);
  const bend = Math.max(40, Math.abs(endX - startX) * 0.42);
  const cY1 = startY + slot * 12;
  const cY2 = endY + slot * 12;
  const d = `M${startX} ${startY} C${startX + bend * direction} ${cY1}, ${endX - bend * direction} ${cY2}, ${endX} ${endY}`;
  return { d, ...cubicMidpoint(startX, startY, startX + bend * direction, cY1, endX - bend * direction, cY2, endX, endY), isBackwardLoop: false };
}

function physicalShortLabel(device) {
  const labels = {
    stage_laptop: "LAP",
    stage_box: "BOX",
    sdi_conv_front: "SDI-F",
    sdi_conv_back: "SDI-B",
    propresenter_pc: "PP",
    blackmagic_switcher: "SW",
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
