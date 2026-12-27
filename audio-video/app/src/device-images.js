import { isValidDeviceImageName } from "./configuration-model.js";

const bundledDeviceImages = import.meta.glob("./assets/devices/*.{webp,png,jpg,jpeg}", {
  eager: true,
  import: "default"
});

const DEVICE_IMAGE_URLS = new Map(
  Object.entries(bundledDeviceImages).map(([relativePath, resolvedUrl]) => {
    const fileName = relativePath.slice(relativePath.lastIndexOf("/") + 1);
    return [fileName, resolvedUrl];
  })
);

export function resolveDeviceImageUrl(imageName) {
  if (!isValidDeviceImageName(imageName)) return null;
  return DEVICE_IMAGE_URLS.get(imageName) ?? null;
}

export function getBundledDeviceImageNames() {
  return [...DEVICE_IMAGE_URLS.keys()].sort();
}
