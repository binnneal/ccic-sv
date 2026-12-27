import { resolveDeviceImageUrl } from "./device-images.js";

let activePhotoBackdrop = null;
let activeKeyHandler = null;
let activeReturnFocus = null;

function closeDevicePhotoModal() {
  if (activeKeyHandler) {
    document.removeEventListener("keydown", activeKeyHandler);
    activeKeyHandler = null;
  }
  if (activePhotoBackdrop) {
    activePhotoBackdrop.remove();
    activePhotoBackdrop = null;
  }
  if (activeReturnFocus && typeof activeReturnFocus.focus === "function" && activeReturnFocus.isConnected) {
    activeReturnFocus.focus();
  }
  activeReturnFocus = null;
}

export function openDevicePhotoModal(device, imageUrl = null, returnFocusEl = null) {
  const resolvedUrl = imageUrl || resolveDeviceImageUrl(device?.image);
  if (!resolvedUrl) return false;

  closeDevicePhotoModal();
  activeReturnFocus = returnFocusEl ?? document.activeElement;

  const displayName = String(device?.name ?? "Device").trim();
  const modelText = String(device?.model ?? "").trim();
  const zoneText = String(device?.zone ?? "").trim();
  const notesText = String(device?.notes ?? "").trim();
  const showDistinctModel = Boolean(modelText && !displayName.toLowerCase().includes(modelText.toLowerCase()));

  const backdrop = document.createElement("div");
  backdrop.className = "device-photo-backdrop";
  backdrop.setAttribute("role", "presentation");

  const dialog = document.createElement("div");
  dialog.className = "device-photo-dialog";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "device-photo-modal-title");

  const header = document.createElement("div");
  header.className = "device-photo-header";

  const titleGroup = document.createElement("div");
  titleGroup.className = "device-photo-title-group";

  const eyebrowParts = ["HARDWARE PHOTO"];
  if (zoneText) eyebrowParts.push(zoneText);
  const eyebrow = document.createElement("p");
  eyebrow.className = "eyebrow device-photo-eyebrow";
  eyebrow.textContent = eyebrowParts.join(" · ");
  titleGroup.appendChild(eyebrow);

  const title = document.createElement("h2");
  title.id = "device-photo-modal-title";
  title.textContent = displayName;
  titleGroup.appendChild(title);

  if (showDistinctModel) {
    const modelChip = document.createElement("span");
    modelChip.className = "meta-chip device-photo-model-chip";
    modelChip.textContent = modelText;
    titleGroup.appendChild(modelChip);
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "device-photo-close";
  closeBtn.setAttribute("aria-label", "Close product photo");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", closeDevicePhotoModal);

  header.appendChild(titleGroup);
  header.appendChild(closeBtn);
  dialog.appendChild(header);

  const stage = document.createElement("div");
  stage.className = "device-photo-stage";

  const img = document.createElement("img");
  img.className = "device-photo-stage-img";
  img.src = resolvedUrl;
  img.alt = modelText || displayName;
  img.decoding = "async";
  stage.appendChild(img);
  dialog.appendChild(stage);

  if (notesText) {
    const caption = document.createElement("p");
    caption.className = "device-photo-caption";
    caption.textContent = notesText;
    dialog.appendChild(caption);
  }

  backdrop.appendChild(dialog);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) closeDevicePhotoModal();
  });

  activeKeyHandler = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeDevicePhotoModal();
    }
  };
  document.addEventListener("keydown", activeKeyHandler);

  document.body.appendChild(backdrop);
  activePhotoBackdrop = backdrop;
  closeBtn.focus();
  return true;
}

export function mountDevicePhotoThumbnail(slotElement, device) {
  if (!slotElement) return false;
  const imageUrl = resolveDeviceImageUrl(device?.image);
  if (!imageUrl) {
    slotElement.remove();
    return false;
  }

  const label = String(device?.model || device?.name || "Device").trim();

  const button = document.createElement("button");
  button.type = "button";
  button.className = "inspector-photo-thumb";
  button.setAttribute("aria-label", `Enlarge product photo of ${label}`);
  button.setAttribute("title", `Click to enlarge product photo (${label})`);

  const img = document.createElement("img");
  img.src = imageUrl;
  img.alt = label;
  img.loading = "lazy";
  img.decoding = "async";

  const zoomHint = document.createElement("span");
  zoomHint.className = "inspector-photo-zoom-hint";
  zoomHint.setAttribute("aria-hidden", "true");
  zoomHint.textContent = "⤢";

  button.appendChild(img);
  button.appendChild(zoomHint);
  button.addEventListener("click", () => {
    openDevicePhotoModal(device, imageUrl, button);
  });

  slotElement.replaceChildren(button);
  return true;
}
