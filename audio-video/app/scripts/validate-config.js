import { readFile } from "node:fs/promises";
import { resolvePhysicalLayout, validateLogicalLayout } from "../src/layouts.js";
import { validateSetupData } from "../src/validation-core.js";
import { getLogicalEntities } from "../src/configuration-model.js";

const [setupText, schemaText, physicalText, logicalText] = await Promise.all([
  readFile(new URL("../../configuration/ccic-sv-setup.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/setup.schema.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/physical-layout.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/logical-layout.json", import.meta.url), "utf8")
]);

const setup = JSON.parse(setupText);
const schema = JSON.parse(schemaText);
const physicalLayout = JSON.parse(physicalText);
const logicalLayout = JSON.parse(logicalText);
const errors = validateSetupData(setup, schema);
errors.push(...validateLogicalLayout(logicalLayout, getLogicalEntities(setup), setup.site.id, setup.connections));

try {
  const resolved = resolvePhysicalLayout(physicalLayout);
  for (const region of resolved.regions) {
    if (region.zone && !setup.site.zones?.includes(region.zone)) {
      errors.push(`/regions/${region.id}/zone: unknown site zone "${region.zone}"`);
    }
  }
  const deviceIds = new Set(setup.devices.map((device) => device.id));
  for (const deviceId of Object.keys(resolved.resolvedPlacements)) {
    if (!deviceIds.has(deviceId)) {
      errors.push(`/placements/${deviceId}: unknown device ID`);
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
