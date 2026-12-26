import { readFile } from "node:fs/promises";
import { resolvePhysicalLayout, validateLogicalLayout } from "../src/layouts.js";
import { validateSetupData, validateTf1PatchData } from "../src/validation-core.js";
import { getLogicalEntities, isPhysicalFloorPlanDevice } from "../src/configuration-model.js";

const [setupText, schemaText, physicalText, logicalText, tf1PatchText, tf1PatchSchemaText] = await Promise.all([
  readFile(new URL("../../configuration/ccic-sv-setup.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/setup.schema.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/physical-layout.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/logical-layout.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/tf1-patch.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/tf1-patch.schema.json", import.meta.url), "utf8")
]);

const setup = JSON.parse(setupText);
const schema = JSON.parse(schemaText);
const physicalLayout = JSON.parse(physicalText);
const logicalLayout = JSON.parse(logicalText);
const tf1Patch = JSON.parse(tf1PatchText);
const tf1PatchSchema = JSON.parse(tf1PatchSchemaText);
const errors = validateSetupData(setup, schema);
errors.push(...validateLogicalLayout(logicalLayout, getLogicalEntities(setup), setup.site.id, setup.connections));
errors.push(...validateTf1PatchData(tf1Patch, tf1PatchSchema, setup));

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
