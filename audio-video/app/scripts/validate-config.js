import { access, readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolvePhysicalLayout, validateLogicalLayout } from "../src/layouts.js";
import { validateSetupData, validateTf1PatchData } from "../src/validation-core.js";
import { getLogicalEntities, isPhysicalFloorPlanDevice, isValidDeviceImageName } from "../src/configuration-model.js";
import { validateNetworkLayout } from "../src/network-view.js";

const deviceImagesDir = fileURLToPath(new URL("../src/assets/devices/", import.meta.url));

const [setupText, schemaText, physicalText, logicalText, tf1PatchText, tf1PatchSchemaText, networkText] = await Promise.all([
  readFile(new URL("../../configuration/ccic-sv-setup.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/setup.schema.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/physical-layout.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/logical-layout.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/tf1-patch.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/tf1-patch.schema.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/network-layout.json", import.meta.url), "utf8")
]);

const setup = JSON.parse(setupText);
const schema = JSON.parse(schemaText);
const physicalLayout = JSON.parse(physicalText);
const logicalLayout = JSON.parse(logicalText);
const tf1Patch = JSON.parse(tf1PatchText);
const tf1PatchSchema = JSON.parse(tf1PatchSchemaText);
const networkLayout = JSON.parse(networkText);
const errors = validateSetupData(setup, schema);
errors.push(...validateLogicalLayout(logicalLayout, getLogicalEntities(setup), setup.site.id, setup.connections));
errors.push(...validateTf1PatchData(tf1Patch, tf1PatchSchema, setup));
errors.push(...validateNetworkLayout(networkLayout, setup));

for (const [index, device] of (setup.devices ?? []).entries()) {
  if (!device.image) continue;
  if (!isValidDeviceImageName(device.image)) {
    errors.push(`/devices/${index}/image: invalid device image filename "${device.image}"`);
    continue;
  }
  const safeName = basename(device.image);
  const candidatePath = resolve(deviceImagesDir, safeName);
  if (!candidatePath.startsWith(resolve(deviceImagesDir) + "/")) {
    errors.push(`/devices/${index}/image: image path escapes devices directory "${device.image}"`);
    continue;
  }
  try {
    await access(candidatePath);
  } catch {
    errors.push(`/devices/${index}/image: bundled image file not found at src/assets/devices/${safeName}`);
  }
}

try {
  const resolved = resolvePhysicalLayout(physicalLayout);
  for (const zone of resolved.zones) {
    if (zone.zone && !setup.site.zones?.includes(zone.zone)) {
      errors.push(`/zones/${zone.id}/zone: unknown site zone "${zone.zone}"`);
    }
  }
  const devicesById = new Map(setup.devices.map((device) => [device.id, device]));
  for (const placement of resolved.resolvedPlacements) {
    const device = devicesById.get(placement.deviceId);
    if (!device) {
      errors.push(`/placements/${placement.id}: unknown device ID "${placement.deviceId}"`);
    } else if (!isPhysicalFloorPlanDevice(device)) {
      errors.push(`/placements/${placement.id}: logical or inline device "${placement.deviceId}" cannot be placed on the physical floor plan`);
    }
  }
} catch (error) {
  errors.push(`/physical-layout: ${error.message}`);
}

if (errors.length) {
  console.error("Configuration validation failed:");
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log(`Configuration valid: ${setup.devices.length} physical device groups, ${setup.softwareEndpoints.length} software endpoints, ${setup.connections.length} connections.`);
}
