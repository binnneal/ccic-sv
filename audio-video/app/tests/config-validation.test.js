import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import {
  addDeviceCategory,
  applyDeviceBatchEdit,
  createDuplicateDeviceDraft,
  renameDeviceCategory,
  renameDeviceId
} from "../src/configuration-editing.js";
import {
  PASSIVE_OBJECT_PRESETS,
  PASSIVE_OBJECT_SHAPES,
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
  getLogicalLoopConnectionIds,
  getLogicalCanvas,
  getLogicalNodeBox,
  getLogicalUnitMap,
  getRotatedBounds,
  getZoneMarkerRadius,
  logicalCanvas,
  resolvePhysicalImmediateWiring,
  resolvePhysicalLayout,
  transposeLogicalPositions,
  validateLogicalLayout
} from "../src/layouts.js";
import { validateSetupData, validateTf1PatchData } from "../src/validation-core.js";
import { buildDanteMatrixModel, filterTf1PatchRows } from "../src/tf1-patch-modal.js";
import { getLogicalHubSpec, resolveHubEndpointAnchor } from "../src/logical-submodules.js";
import {
  buildEntitySignalIoModel,
  DEVICE_CATEGORIES,
  DEVICE_STARTER_TEMPLATES,
  getAmplificationLabel,
  getDeviceCategories,
  getDeviceCategoryLabel,
  getManualLinkLabel,
  isValidAmplification,
  isValidExternalHttpsUrl,
  getLogicalCardSummary,
  getLogicalEntities,
  getPhysicalFloorPlanDevices,
  getPhysicalMarkerKind,
  isPhysicalFloorPlanDevice,
  isValidDeviceImageName,
  wrapLogicalCardTitle
} from "../src/configuration-model.js";

const [setupText, schemaText, logicalText, physicalText, tf1PatchText, tf1PatchSchemaText] = await Promise.all([
  readFile(new URL("../../configuration/ccic-sv-setup.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/setup.schema.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/logical-layout.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/physical-layout.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/tf1-patch.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/tf1-patch.schema.json", import.meta.url), "utf8")
]);
const setup = JSON.parse(setupText);
const schema = JSON.parse(schemaText);
const logicalLayout = JSON.parse(logicalText);
const physicalLayout = JSON.parse(physicalText);
const tf1Patch = JSON.parse(tf1PatchText);
const tf1PatchSchema = JSON.parse(tf1PatchSchemaText);

test("canonical setup is schema-valid and all endpoints resolve", () => {
  assert.deepEqual(validateSetupData(setup, schema), []);

  // Schema strictly allows only audio and video domains
  const invalidDomainSetup = structuredClone(setup);
  invalidDomainSetup.connections[0].domains = ["control"];
  assert.ok(validateSetupData(invalidDomainSetup, schema).length > 0);
  invalidDomainSetup.connections[0].domains = ["stream"];
  assert.ok(validateSetupData(invalidDomainSetup, schema).length > 0);
});

test("sanctuary TVs and independent Stage Display TV use unified SDI-to-HDMI Converters instead of NDI decoders", () => {
  const sdiToHdmi = setup.devices.find((device) => device.id === "sdi_to_hdmi_converters");
  const hdmiToSdi = setup.devices.find((device) => device.id === "hdmi_to_sdi_converter");
  const mainTvs = setup.devices.find((device) => device.id === "sanctuary_tvs");
  const stageTv = setup.devices.find((device) => device.id === "stage_display_tv");
  const switcher = setup.devices.find((device) => device.id === "blackmagic_switcher");
  const networkSwitch = setup.devices.find((device) => device.id === "sanctuary_lan");
  assert.equal(sdiToHdmi.name, "SDI-to-HDMI Converters");
  assert.equal(sdiToHdmi.quantity, 6);
  assert.equal(hdmiToSdi.name, "HDMI-to-SDI Converter");
  assert.equal(setup.devices.some((device) => device.id === "sdi_conv_back"), false);
  assert.equal(setup.devices.filter((device) => device.category === "converter").length, 2);
  assert.equal(mainTvs.quantity, 5);
  assert.ok(stageTv && stageTv.category === "display");
  assert.equal(setup.devices.some((device) => device.name.includes("NDI-to-HDMI Decoder")), false);
  assert.equal(setup.devices.some((device) => /\b[x×]\d+\b/i.test(device.name)), false);
  assert.ok(switcher.ports.some((port) => port.id === "sdi_out" && port.protocol === "SDI"));
  assert.ok(switcher.ports.some((port) => port.id === "sdi_out_stage_display" && port.protocol === "SDI"));
  assert.equal(networkSwitch.ports.some((port) => port.id === "ndi_tv_out"), false);
  assert.ok(setup.connections.some((connection) =>
    connection.from === "blackmagic_switcher.sdi_out" &&
    connection.to === "sanctuary_tvs.hdmi_in" &&
    connection.viaDeviceId === "sdi_to_hdmi_converters" &&
    connection.protocol === "SDI → HDMI"
  ));
  assert.ok(setup.connections.some((connection) =>
    connection.from === "blackmagic_switcher.sdi_out_stage_display" &&
    connection.to === "stage_display_tv.hdmi_in" &&
    connection.viaDeviceId === "sdi_to_hdmi_converters" &&
    connection.protocol === "SDI → HDMI"
  ));
});

test("Stage Laptop carries HDMI/SDI/NDI A/V to OBS Studio while Blackmagic to TVs remains video-only by design", () => {
  const propresenterPc = setup.devices.find((device) => device.id === "propresenter_pc");
  const propresenterApp = setup.softwareEndpoints.find((endpoint) => endpoint.id === "propresenter_app");
  const switcher = setup.devices.find((device) => device.id === "blackmagic_switcher");
  const streamingPc = setup.devices.find((device) => device.id === "obs_pc");
  const obs = setup.softwareEndpoints.find((endpoint) => endpoint.id === "obs_studio");
  const byId = new Map(setup.connections.map((connection) => [connection.id, connection]));
  const routes = new Set(setup.connections.map(({ from, to }) => `${from} -> ${to}`));
  assert.equal(setup.devices.some((device) => device.id === "propresenter_sdi_conv"), false);
  assert.equal(setup.devices.some((device) => device.id === "sdi_hdmi_magewell_conv"), false);
  assert.equal(setup.devices.some((device) => device.id === "ndi_encoder"), false);
  assert.equal(propresenterPc.ports.some((port) => port.id === "hdmi_out" || port.protocol === "HDMI"), false);
  assert.ok(propresenterPc.ports.some((port) => port.id === "sdi_in" && port.direction === "input" && port.protocol === "SDI"));
  assert.ok(propresenterPc.ports.some((port) => port.id === "sdi_out" && port.direction === "output" && port.protocol === "SDI"));
  assert.ok(propresenterPc.ports.some((port) => port.id === "sdi_out_stage" && port.direction === "output" && port.protocol === "SDI"));
  assert.ok(propresenterPc.ports.some((port) => port.id === "ethernet" && port.protocol === "Ethernet"));
  assert.equal(propresenterApp.ports.find((port) => port.id === "sdi_in").hostPortId, "sdi_in");
  assert.equal(propresenterApp.ports.find((port) => port.id === "sdi_out").hostPortId, "sdi_out");
  assert.equal(propresenterApp.ports.find((port) => port.id === "sdi_out_stage").hostPortId, "sdi_out_stage");
  assert.equal(propresenterApp.ports.find((port) => port.id === "ndi_out").hostPortId, "ethernet");
  assert.ok(switcher.ports.filter((port) => port.direction === "input").every((port) => port.protocol === "SDI"));
  assert.equal(switcher.ports.some((port) => port.id === "hdmi_out"), false);
  assert.ok(routes.has("stage_laptop.hdmi_out -> propresenter_app.sdi_in"));
  assert.equal(byId.get("c1").viaDeviceId, "hdmi_to_sdi_converter");
  assert.equal(byId.get("c1").protocol, "HDMI → SDI");
  assert.ok(routes.has("propresenter_app.sdi_out -> blackmagic_switcher.in_slides"));
  assert.ok(routes.has("propresenter_app.sdi_out_stage -> blackmagic_switcher.in_stage_display"));
  assert.ok(routes.has("propresenter_app.ndi_out -> obs_studio.ndi_in"));
  assert.deepEqual([...byId.get("c1").domains].sort(), ["audio", "video"]);
  assert.deepEqual([...byId.get("c6").domains].sort(), ["audio", "video"]);
  assert.equal(byId.get("c6").protocol, "IP (NDI A/V)");
  assert.equal(byId.get("c6").viaDeviceId, "sanctuary_lan");
  assert.deepEqual(byId.get("c4").domains, ["video"]);
  assert.deepEqual(byId.get("c4b").domains, ["video"]);
  assert.deepEqual(byId.get("c7").domains, ["video"]);
  assert.deepEqual(byId.get("c7b").domains, ["video"]);
  assert.ok(routes.has("yamaha_tf1.matrix_1 -> obs_studio.dante_rx"));
  assert.ok(routes.has("yamaha_tf1.matrix_2 -> obs_studio.dante_rx"));
  assert.equal(
    setup.connections.some((connection) =>
      connection.from.startsWith("sanctuary_lan.") || connection.to.startsWith("sanctuary_lan.")
    ),
    false
  );
  assert.deepEqual(
    [...getLogicalLoopConnectionIds(getLogicalEntities(setup), setup.connections)].sort(),
    ["c10", "c10b", "c21a", "c21b"]
  );
  assert.equal(
    setup.connections.some((connection) =>
      connection.from.startsWith("blackmagic_switcher.") &&
      !connection.to.startsWith("sanctuary_tvs.") &&
      !connection.to.startsWith("stage_display_tv.")
    ),
    false
  );
  assert.equal(streamingPc.ports.some((port) => port.id === "ndi_in"), false);
  assert.equal(obs.ports.find((port) => port.id === "ndi_in").hostPortId, "ethernet");
  assert.equal(obs.ports.find((port) => port.id === "ndi_in").protocol, "IP (NDI A/V)");
});

test("two sanctuary IP cameras feed OBS Studio via 4-input Camera Switcher and provisional Magewell capture", () => {
  const cameras = setup.devices.find((device) => device.id === "sanctuary_cameras");
  const switcher = setup.devices.find((device) => device.id === "camera_switcher");
  const streamingPc = setup.devices.find((device) => device.id === "obs_pc");
  const obs = setup.softwareEndpoints.find((endpoint) => endpoint.id === "obs_studio");
  const byId = new Map(setup.connections.map((connection) => [connection.id, connection]));

  assert.equal(cameras.category, "camera");
  assert.equal(cameras.quantity, 2);
  assert.equal(switcher.category, "video_switcher");
  assert.ok(streamingPc.ports.some((port) => port.id === "magewell_in" && port.direction === "input"));
  assert.equal(obs.ports.find((port) => port.id === "magewell_in").hostPortId, "magewell_in");

  assert.equal(byId.get("c25").from, "sanctuary_cameras.video_out");
  assert.equal(byId.get("c25").to, "camera_switcher.in_cameras");
  assert.deepEqual(byId.get("c25").domains, ["video"]);
  const control = setup.connections.find((connection) => connection.from === "camera_controller.visca_out");
  assert.equal(control.to, "sanctuary_cameras.visca_in");
  assert.equal(control.status, "unconfirmed");
  assert.equal(byId.get("c26").from, "camera_switcher.pgm_out");
  assert.equal(byId.get("c26").to, "obs_studio.magewell_in");
  assert.deepEqual(byId.get("c26").domains, ["video"]);
});

test("Streaming PC feeds TF1 CH 1/2 over USB while Stage Laptop carries embedded HDMI A/V only", () => {
  const laptop = setup.devices.find((device) => device.id === "stage_laptop");
  const streamingPc = setup.devices.find((device) => device.id === "obs_pc");
  const mixer = setup.devices.find((device) => device.id === "yamaha_tf1");
  assert.deepEqual(laptop.ports.map((port) => port.id), ["hdmi_out"]);
  assert.ok(streamingPc.ports.some((port) => port.id === "usb_audio_out" && port.protocol === "USB Audio"));
  for (const channelId of ["ch_1", "ch_2"]) {
    assert.ok(mixer.ports.some((port) => port.id === channelId && port.protocol === "USB Audio"));
    assert.ok(setup.connections.some((connection) =>
      connection.from === "obs_pc.usb_audio_out" &&
      connection.to === `yamaha_tf1.${channelId}` &&
      connection.protocol === "USB Audio"
    ));
  }
  assert.ok(setup.views.find((view) => view.id === "audio").media.includes("digital"));
});

test("ingested Yamaha Tio1608-D stage-box inventory, TF1 audio input groups, and Dante routing validate", () => {
  const stageBox = setup.devices.find((device) => device.id === "yamaha_tio");
  assert.equal(stageBox.category, "stage_box");
  assert.equal(stageBox.model, "Yamaha Tio1608-D");
  assert.ok(stageBox.notes.includes("Y002-aStageBox1"));
  assert.ok(stageBox.ports.some((port) => port.id === "out_mtrx_3" && port.direction === "output"));
  assert.ok(stageBox.ports.some((port) => port.id === "out_aux_1_5" && port.direction === "output"));

  // 5 audio input groups (3 via Dante StageBox + Direct Mics + 2-node Wireless Mics -> Wireless Receivers)
  const routes = new Set(setup.connections.map((c) => `${c.from} -> ${c.to}`));
  assert.ok(routes.has("dante_dynamic_mics.xlr_out -> yamaha_tio.in_vox"));
  assert.ok(routes.has("dante_guitars.xlr_out -> yamaha_tio.in_acc"));
  assert.ok(routes.has("dante_condenser_mics.xlr_out -> yamaha_tio.in_keys"));
  assert.ok(routes.has("direct_mics.xlr_out -> yamaha_tf1.direct_analog_in"));
  assert.ok(routes.has("wireless_mics.rf_out -> wireless_receivers.rf_in"));
  assert.ok(routes.has("wireless_receivers.xlr_out -> yamaha_tf1.wireless_analog_in"));

  // StageBox upstream Dante link, return-via-StageBox amp outputs, and Speakers Switch + AUX 1 Amp routing
  assert.ok(setup.connections.some((connection) =>
    connection.from === "yamaha_tio.dante_primary" &&
    connection.to === "yamaha_tf1.dante_in" &&
    connection.viaDeviceId === "sanctuary_lan"
  ));
  assert.ok(setup.connections.some((connection) =>
    connection.from === "yamaha_tf1.matrix_3" &&
    connection.to === "rear_side_amp.in" &&
    connection.viaDeviceId === "yamaha_tio"
  ));
  assert.ok(routes.has("monitor_amp.zone_spk_out -> speakers_switch.amp_in"));
  assert.ok(routes.has("rear_side_amp.spk_out -> main_speakers.in"));
  assert.ok(!routes.has("speakers_switch.out_main -> main_speakers.in"));
  assert.ok(routes.has("speakers_switch.out_rear -> rear_speakers.in"));
  assert.ok(routes.has("speakers_switch.out_backhall -> backhall_speakers.in"));
  assert.ok(routes.has("speakers_switch.out_entrance -> entrance_hall_speakers.in"));
  assert.ok(setup.connections.some((connection) =>
    connection.from === "yamaha_tf1.aux_1" &&
    connection.to === "monitor_amp.in" &&
    connection.viaDeviceId === "yamaha_tio"
  ));
  assert.ok(setup.connections.some((connection) =>
    connection.from === "yamaha_tf1.matrix_3" &&
    connection.to === "monitor_amp.zone_in" &&
    connection.viaDeviceId === "yamaha_tio"
  ));
  assert.ok(routes.has("monitor_amp.spk_out -> stage_monitors.in"));
  assert.equal(setup.devices.find((d) => d.id === "monitor_amp").category, "amplifier");
  assert.equal(setup.devices.find((d) => d.id === "monitor_amp").model, "Gemini XGA-4000");
  assert.equal(setup.devices.find((d) => d.id === "stage_monitors").quantity, 2);
  assert.ok(setup.ingestionMetadata.pendingConfirmations.some((item) => item.includes("CH 22")));
});

test("connection viaDeviceId references must resolve and update on device rename", () => {
  const invalidSetup = structuredClone(setup);
  invalidSetup.connections.find((connection) => connection.id === "c6").viaDeviceId = "missing_switch";
  assert.ok(validateSetupData(invalidSetup, schema).some((error) =>
    error.includes('unknown transport device "missing_switch"')
  ));

  const renamed = renameDeviceId(setup, logicalLayout.positions, physicalLayout, "sanctuary_lan", "core_switch");
  assert.equal(renamed.setup.connections.find((connection) => connection.id === "c6").viaDeviceId, "core_switch");
  assert.equal(renamed.setup.connections.find((connection) => connection.id === "c24").viaDeviceId, "core_switch");
  assert.deepEqual(validateSetupData(renamed.setup, schema), []);
});

test("invalid connection references are reported", () => {
  const invalidSetup = structuredClone(setup);
  invalidSetup.connections[0].to = "missing_device.missing_port";
  assert.ok(validateSetupData(invalidSetup, schema).some((error) =>
    error.includes('/connections/0/to: unknown entity "missing_device"')
  ));
});

test("physical and software endpoint IDs share one unique namespace", () => {
  const invalidSetup = structuredClone(setup);
  invalidSetup.softwareEndpoints[0].id = setup.devices[0].id;
  assert.ok(validateSetupData(invalidSetup, schema).some((error) =>
    error.includes('/softwareEndpoints/0/id: duplicate entity ID "stage_laptop"')
  ));
});

test("connections cannot originate from input-only ports", () => {
  const invalidSetup = structuredClone(setup);
  const input = setup.devices.flatMap((device) =>
    device.ports.filter((port) => port.direction === "input").map((port) => ({ device, port }))
  )[0];
  invalidSetup.connections[0].from = `${input.device.id}.${input.port.id}`;
  assert.ok(validateSetupData(invalidSetup, schema).some((error) =>
    error.includes("/connections/0/from:") && error.includes("incompatible direction")
  ));
});

test("logical positions must cover devices and software endpoints and reject unknown IDs", () => {
  const invalidLayout = structuredClone(logicalLayout);
  const entities = getLogicalEntities(setup);
  delete invalidLayout.positions[entities[0].id];
  invalidLayout.positions.retired_device = { x: 10, y: 20 };

  const errors = validateLogicalLayout(invalidLayout, entities, setup.site.id, setup.connections);
  assert.ok(errors.includes(`/positions/${entities[0].id}: missing or invalid position`));
  assert.ok(errors.includes("/positions/retired_device: unknown device ID"));
});

test("logical default layout places every non-loop connection left to right", () => {
  const entities = getLogicalEntities(setup);
  const positions = createLogicalPositions(entities, setup.connections);
  const loopIds = getLogicalLoopConnectionIds(entities, setup.connections);

  for (const connection of setup.connections) {
    if (loopIds.has(connection.id)) continue;
    const sourceId = connection.from.slice(0, connection.from.lastIndexOf("."));
    const destinationId = connection.to.slice(0, connection.to.lastIndexOf("."));
    assert.ok(positions[sourceId].x < positions[destinationId].x, connection.id);
  }
  assert.deepEqual(validateLogicalLayout({
    siteId: setup.site.id,
    canvas: logicalCanvas,
    positions
  }, entities, setup.site.id, setup.connections), []);
});

test("control lines may share a column with the device they control but never point backward", () => {
  const entities = getLogicalEntities(setup);
  const errorsFor = (x) => validateLogicalLayout({
    ...logicalLayout,
    positions: { ...logicalLayout.positions, camera_controller: { ...logicalLayout.positions.camera_controller, x } }
  }, entities, setup.site.id, setup.connections);
  const camerasX = logicalLayout.positions.sanctuary_cameras.x;
  assert.deepEqual(errorsFor(camerasX), []);
  assert.ok(errorsFor(camerasX + 1).some((error) => error.startsWith("/connections/c27")));
});

test("logical layout validation rejects a backward non-loop connection", () => {
  const entities = getLogicalEntities(setup);
  const positions = structuredClone(logicalLayout.positions);
  const connection = setup.connections[0];
  const sourceId = connection.from.slice(0, connection.from.lastIndexOf("."));
  const destinationId = connection.to.slice(0, connection.to.lastIndexOf("."));
  positions[sourceId].x = positions[destinationId].x + 1;

  assert.ok(validateLogicalLayout({
    ...logicalLayout,
    positions
  }, entities, setup.site.id, setup.connections).includes(
    `/connections/${connection.id}: logical signal flow must follow the selected direction`
  ));
});

test("top-to-bottom logical layout places every non-loop connection downward", () => {
  const entities = getLogicalEntities(setup);
  const flowDirection = "top-to-bottom";
  const positions = createLogicalPositions(entities, setup.connections, flowDirection);
  const loopIds = getLogicalLoopConnectionIds(entities, setup.connections);

  for (const connection of setup.connections) {
    if (loopIds.has(connection.id)) continue;
    const sourceId = connection.from.slice(0, connection.from.lastIndexOf("."));
    const destinationId = connection.to.slice(0, connection.to.lastIndexOf("."));
    assert.ok(positions[sourceId].y < positions[destinationId].y, connection.id);
  }
  assert.deepEqual(validateLogicalLayout({
    siteId: setup.site.id,
    flowDirection,
    canvas: getLogicalCanvas(flowDirection),
    positions
  }, entities, setup.site.id, setup.connections), []);
});

test("logical layout allows backward edges only when they are part of a signal loop", () => {
  const entities = [{ id: "device_a" }, { id: "device_b" }];
  const connections = [
    { id: "a_to_b", from: "device_a.out", to: "device_b.in" },
    { id: "b_to_a", from: "device_b.out", to: "device_a.in" }
  ];
  const positions = createLogicalPositions(entities, connections);
  assert.deepEqual([...getLogicalLoopConnectionIds(entities, connections)].sort(), ["a_to_b", "b_to_a"]);
  assert.equal(positions.device_a.x, positions.device_b.x);
  assert.deepEqual(validateLogicalLayout({
    siteId: "test",
    canvas: logicalCanvas,
    positions
  }, entities, "test", connections), []);
});

test("inline converter devices use Inline as their canonical location", () => {
  const entities = getLogicalEntities(setup);
  const converters = setup.devices.filter((device) => device.category === "converter");
  assert.ok(converters.length > 0);
  assert.ok(setup.site.zones.includes("Inline"));
  for (const device of converters) {
    const logical = entities.find((entity) => entity.id === device.id);
    assert.equal(device.zone, "Inline");
    assert.equal(logical.logicalLocation, "Inline");
  }
});

test("renaming a device updates connection, layout, and highlighted-device references", () => {
  const setupWithHighlight = structuredClone(setup);
  setupWithHighlight.views[0].highlightDeviceIds = ["stage_laptop", "yamaha_tf1"];
  const oldConnections = setup.connections.filter((connection) =>
    connection.from.startsWith("stage_laptop.") || connection.to.startsWith("stage_laptop.")
  );
  const result = renameDeviceId(
    setupWithHighlight,
    logicalLayout.positions,
    physicalLayout,
    "stage_laptop",
    "stage_laptop_renamed"
  );

  assert.ok(result.setup.devices.some((device) => device.id === "stage_laptop_renamed"));
  assert.equal(result.setup.connections.filter((connection) =>
    connection.from.startsWith("stage_laptop_renamed.") || connection.to.startsWith("stage_laptop_renamed.")
  ).length, oldConnections.length);
  assert.equal(result.setup.connections.some((connection) =>
    connection.from.startsWith("stage_laptop.") || connection.to.startsWith("stage_laptop.")
  ), false);
  assert.deepEqual(result.logicalPositions.stage_laptop_renamed, logicalLayout.positions.stage_laptop);
  assert.equal(Object.hasOwn(result.logicalPositions, "stage_laptop"), false);
  const renamedPlacement = result.physicalLayout.placements.find((p) => p.deviceId === "stage_laptop_renamed");
  const originalPlacement = physicalLayout.placements.find((p) => p.deviceId === "stage_laptop");
  assert.ok(renamedPlacement);
  assert.equal(renamedPlacement.id, "stage_laptop_renamed");
  assert.equal(renamedPlacement.parentId, originalPlacement.parentId);
  assert.equal(renamedPlacement.x, originalPlacement.x);
  assert.equal(renamedPlacement.y, originalPlacement.y);
  assert.equal(result.physicalLayout.placements.some((p) => p.deviceId === "stage_laptop"), false);
  assert.deepEqual(result.setup.views[0].highlightDeviceIds, ["stage_laptop_renamed", "yamaha_tf1"]);
  assert.throws(() => renameDeviceId(
    setup,
    logicalLayout.positions,
    physicalLayout,
    "stage_laptop",
    "yamaha_tf1"
  ), /already in use/);
  assert.throws(() => renameDeviceId(
    setup,
    logicalLayout.positions,
    physicalLayout,
    "stage_laptop",
    "obs_studio"
  ), /already in use/);
});

test("renaming a host updates software endpoint references", () => {
  const result = renameDeviceId(setup, logicalLayout.positions, physicalLayout, "propresenter_pc", "presentation_pc");
  assert.equal(result.setup.softwareEndpoints.find((endpoint) => endpoint.id === "propresenter_app").hostDeviceId, "presentation_pc");
  assert.deepEqual(result.logicalPositions.presentation_pc, logicalLayout.positions.propresenter_pc);
  assert.equal(Object.hasOwn(result.logicalPositions, "propresenter_pc"), false);
});

test("batch editing patches only specified fields on selected physical groups", () => {
  const result = applyDeviceBatchEdit(setup, ["stage_laptop", "yamaha_tf1"], {
    category: "audio_mixer",
    zone: "AV Bench"
  });
  const source = result.devices.find((device) => device.id === "stage_laptop");
  const mixer = result.devices.find((device) => device.id === "yamaha_tf1");
  const unselected = result.devices.find((device) => device.id === "obs_pc");
  assert.equal(source.category, "audio_mixer");
  assert.equal(source.zone, "AV Bench");
  assert.deepEqual(source.ports, setup.devices.find((device) => device.id === "stage_laptop").ports);
  assert.equal(mixer.zone, "AV Bench");
  assert.deepEqual(unselected, setup.devices.find((device) => device.id === "obs_pc"));
  assert.deepEqual(validateSetupData(result, schema), []);
  assert.throws(() => applyDeviceBatchEdit(setup, ["stage_laptop"], {}), /Choose a device type or zone/);
  assert.throws(() => applyDeviceBatchEdit(setup, ["missing"], { zone: "Stage" }), /no longer exist/);
});

test("application host and host-port references must resolve", () => {
  const invalidSetup = structuredClone(setup);
  const app = invalidSetup.softwareEndpoints.find((endpoint) => endpoint.id === "obs_studio");
  app.hostDeviceId = "missing_host";
  assert.ok(validateSetupData(invalidSetup, schema).some((error) =>
    error.includes("/softwareEndpoints/1/hostDeviceId: unknown physical device")
  ));

  app.hostDeviceId = "obs_pc";
  app.ports[0].hostPortId = "missing_port";
  assert.ok(validateSetupData(invalidSetup, schema).some((error) =>
    error.includes("/softwareEndpoints/1/ports/0/hostPortId: unknown host port")
  ));

  invalidSetup.softwareEndpoints.find((endpoint) => endpoint.id === "youtube_studio").hostDeviceId = "obs_pc";
  assert.ok(validateSetupData(invalidSetup, schema).some((error) =>
    error.includes("/softwareEndpoints/2/hostDeviceId: services cannot be hosted")
  ));
});

test("physical zones cannot extend beyond their parent and legacy regions-only layouts are rejected", () => {
  const invalidLayout = structuredClone(physicalLayout);
  invalidLayout.zones.find((zone) => zone.id === "stage").x = 30;
  assert.throws(() => resolvePhysicalLayout(invalidLayout), /extends outside its parent/);

  const legacyLayout = structuredClone(physicalLayout);
  legacyLayout.regions = legacyLayout.zones;
  delete legacyLayout.zones;
  assert.throws(() => resolvePhysicalLayout(legacyLayout), /zones must be an array/);
});

test("nested zones resolve centers relative to their parent and require positive dimensions", () => {
  const nestedLayout = structuredClone(physicalLayout);
  nestedLayout.zones.push({
    id: "camera_platform",
    label: "Camera platform",
    parentId: "seating",
    x: 4,
    y: 3,
    width: 6,
    height: 4
  });
  const resolved = resolvePhysicalLayout(nestedLayout);
  const parent = resolved.zones.find((zone) => zone.id === "seating");
  const child = resolved.zones.find((zone) => zone.id === "camera_platform");
  assert.deepEqual(child.center, { x: parent.center.x + 4, y: parent.center.y + 3 });

  nestedLayout.zones.at(-1).width = 0;
  assert.throws(() => resolvePhysicalLayout(nestedLayout), /positive width and height/);
});

test("passive physical objects resolve centers relative to their parent zone and validate containment and schema", () => {
  assert.ok(PASSIVE_OBJECT_PRESETS.every((preset) => PASSIVE_OBJECT_SHAPES.includes(preset.shape)));
  const layoutWithPassive = structuredClone(physicalLayout);
  layoutWithPassive.passiveObjects = [
    {
      id: "grand_piano",
      label: "Grand Piano",
      parentId: "stage",
      x: -14,
      y: 2,
      width: 5,
      height: 6,
      shape: "piano",
      rotation: 0,
      notes: "Acoustic reference for piano mic placement."
    },
    {
      id: "drum_set",
      label: "Drum Set",
      parentId: "stage",
      x: 11,
      y: 2,
      width: 6,
      height: 5,
      shape: "drums",
      rotation: 90
    },
    {
      id: "pulpit",
      label: "Pulpit",
      parentId: "stage",
      x: 0,
      y: -3,
      width: 3,
      height: 2
    }
  ];

  const resolved = resolvePhysicalLayout(layoutWithPassive);
  const stage = resolved.zones.find((zone) => zone.id === "stage");
  const piano = resolved.passiveObjects.find((item) => item.id === "grand_piano");
  const drums = resolved.passiveObjects.find((item) => item.id === "drum_set");
  const pulpit = resolved.passiveObjects.find((item) => item.id === "pulpit");
  assert.deepEqual(piano.center, { x: stage.center.x - 14, y: stage.center.y + 2 });
  assert.deepEqual(drums.center, { x: stage.center.x + 11, y: stage.center.y + 2 });
  assert.equal(pulpit.shape, "rect");
  assert.equal(pulpit.rotation, 0);
  assert.deepEqual(getRotatedBounds(6, 5, 90), { width: 5, height: 6 });

  const outsidePosition = structuredClone(layoutWithPassive);
  outsidePosition.passiveObjects[0].x = stage.width / 2;
  assert.throws(() => resolvePhysicalLayout(outsidePosition), /extends outside its parent zone/);

  const outsideAfterRotation = structuredClone(layoutWithPassive);
  outsideAfterRotation.passiveObjects = [{
    id: "rotated_riser",
    label: "Choir Risers",
    parentId: "stage",
    x: 0,
    y: 0,
    width: stage.height + 4,
    height: 4,
    shape: "rect",
    rotation: 90
  }];
  assert.throws(() => resolvePhysicalLayout(outsideAfterRotation), /extends outside its parent zone/);

  const duplicateId = structuredClone(layoutWithPassive);
  duplicateId.passiveObjects.push({ ...duplicateId.passiveObjects[0] });
  assert.throws(() => resolvePhysicalLayout(duplicateId), /duplicate passive object ID/);

  const unknownParent = structuredClone(layoutWithPassive);
  unknownParent.passiveObjects[0].parentId = "nonexistent_zone";
  assert.throws(() => resolvePhysicalLayout(unknownParent), /references unknown zone/);

  const badDimension = structuredClone(layoutWithPassive);
  badDimension.passiveObjects[0].width = 0;
  assert.throws(() => resolvePhysicalLayout(badDimension), /positive width and height/);

  const badShape = structuredClone(layoutWithPassive);
  badShape.passiveObjects[0].shape = "triangle";
  assert.throws(() => resolvePhysicalLayout(badShape), /unsupported shape/);

  const shrunkParent = structuredClone(layoutWithPassive);
  shrunkParent.zones = shrunkParent.zones.filter((zone) => zone.parentId !== "stage");
  shrunkParent.placements = [];
  shrunkParent.zones.find((zone) => zone.id === "stage").width = 20;
  assert.throws(() => resolvePhysicalLayout(shrunkParent), /Passive object "grand_piano" extends outside its parent zone/);
});

test("zone and passive object place/move helpers compute valid parents, clamp edges, and reject invalid moves", () => {
  const layout = structuredClone(physicalLayout);
  layout.passiveObjects = [
    {
      id: "grand_piano",
      label: "Grand Piano",
      parentId: "stage",
      x: -14,
      y: 2,
      width: 5,
      height: 6,
      shape: "piano",
      rotation: 0
    }
  ];
  const resolved = resolvePhysicalLayout(layout);
  const stage = resolved.zones.find((zone) => zone.id === "stage");
  const seating = resolved.zones.find((zone) => zone.id === "seating");
  const frontRack = resolved.zones.find((zone) => zone.id === "front_rack");

  // Moving AV bench (16x4) to right side of Seating succeeds and stays inside Seating
  const avMove = computeZoneMovePlacement(resolved, "av_bench", seating.center.x + 10, seating.center.y - 10);
  assert.equal(avMove.ok, true);
  assert.equal(avMove.parentId, "seating");
  assert.equal(avMove.x, 10);
  assert.equal(avMove.y, -10);

  // Moving AV bench slightly inside its own old footprint excludes av_bench itself and picks parent Seating
  const avBench = resolved.zones.find((zone) => zone.id === "av_bench");
  const avNudge = computeZoneMovePlacement(resolved, "av_bench", avBench.center.x + 1, avBench.center.y);
  assert.equal(avNudge.ok, true);
  assert.equal(avNudge.parentId, "seating");

  // Moving AV bench onto Stage reparents it into Stage cleanly and keeps all nested AV bench devices valid
  const avToStage = computeZoneMovePlacement(resolved, "av_bench", stage.center.x, stage.center.y);
  assert.equal(avToStage.ok, true);
  assert.equal(avToStage.parentId, "stage");
  const movedLayout = structuredClone(layout);
  Object.assign(movedLayout.zones.find((z) => z.id === "av_bench"), {
    parentId: avToStage.parentId,
    x: avToStage.x,
    y: avToStage.y
  });
  assert.doesNotThrow(() => resolvePhysicalLayout(movedLayout));

  // Root container zone (auditorium) cannot be moved inside another zone
  const rootMove = computeZoneMovePlacement(resolved, "auditorium", 0, 0);
  assert.equal(rootMove.ok, false);
  assert.match(rootMove.reason, /Root zone/);

  // Compact exterior sibling zone (entrance_hall) sits outside auditorium and can be moved along canvas
  const auditorium = resolved.zones.find((zone) => zone.id === "auditorium");
  const entranceHall = resolved.zones.find((zone) => zone.id === "entrance_hall");
  assert.equal(entranceHall.parentId, "canvas");
  assert.equal(entranceHall.zone, "Entrance Hall");
  assert.ok(entranceHall.center.x - entranceHall.width / 2 >= auditorium.center.x + auditorium.width / 2 - 0.001);
  assert.equal(setup.devices.find((d) => d.id === "entrance_hall_speakers").zone, "Entrance Hall");
  assert.equal(resolved.placementsById.get("entrance_hall_speakers").parentId, "entrance_hall");
  const entranceMove = computeZoneMovePlacement(resolved, "entrance_hall", entranceHall.center.x, 0);
  assert.equal(entranceMove.ok, true);
  assert.equal(entranceMove.parentId, "canvas");
  assert.equal(entranceMove.y, 0);
  const canvasZoneDefault = computeNewZoneDefaults(resolved, "canvas", 22, 10);
  assert.equal(canvasZoneDefault.parentId, "canvas");

  // Moving Grand Piano (5x6) onto Front Rack (7x5, too short) falls back to enclosing Auditorium/Seating that fits
  const pianoOverRack = computePassiveObjectPlacement(resolved, "grand_piano", frontRack.center.x, frontRack.center.y);
  assert.equal(pianoOverRack.ok, true);
  assert.notEqual(pianoOverRack.parentId, "front_rack");
  const movedPianoLayout = structuredClone(layout);
  Object.assign(movedPianoLayout.passiveObjects[0], {
    parentId: pianoOverRack.parentId,
    x: pianoOverRack.x,
    y: pianoOverRack.y
  });
  assert.doesNotThrow(() => resolvePhysicalLayout(movedPianoLayout));

  // Moving Grand Piano right near the edge of Stage clamps cleanly inside Stage bounds
  const pianoEdge = computePassiveObjectPlacement(resolved, "grand_piano", stage.center.x + stage.width / 2 - 0.2, stage.center.y + stage.height / 2 - 0.2);
  assert.equal(pianoEdge.ok, true);
  assert.equal(pianoEdge.parentId, "stage");
  assert.equal(pianoEdge.clamped, true);
  assert.ok(Math.abs(pianoEdge.x) + 2.5 <= stage.width / 2 + 0.001);
  assert.ok(Math.abs(pianoEdge.y) + 3 <= stage.height / 2 + 0.001);

  // Creating a new zone near the edge of Stage yields valid clamped defaults
  const newZoneDefaults = computeNewZoneDefaults(resolved, "stage", 22, 8.5);
  const withNewZone = structuredClone(layout);
  withNewZone.zones.push({ id: "corner_booth", label: "Corner Booth", ...newZoneDefaults });
  assert.doesNotThrow(() => resolvePhysicalLayout(withNewZone));
});

test("UI device category list includes revised starter types, friendly labels, and supports adding and renaming types", () => {
  assert.ok(DEVICE_CATEGORIES.includes("computer"));
  assert.ok(DEVICE_CATEGORIES.includes("audio_input"));
  assert.ok(DEVICE_CATEGORIES.includes("camera"));
  assert.ok(DEVICE_CATEGORIES.includes("stage_box"));
  assert.ok(DEVICE_CATEGORIES.includes("audio_mixer"));
  assert.ok(DEVICE_CATEGORIES.includes("video_switcher"));
  assert.ok(DEVICE_CATEGORIES.includes("network_switch"));
  assert.equal(DEVICE_CATEGORIES.includes("microphone"), false);
  assert.equal(DEVICE_CATEGORIES.includes("mixer"), false);
  assert.equal(DEVICE_CATEGORIES.includes("network"), false);
  assert.deepEqual(getDeviceCategories(setup), DEVICE_CATEGORIES);
  assert.equal(getDeviceCategoryLabel("computer"), "Computer");
  assert.equal(getDeviceCategoryLabel("audio_input"), "Audio Input");
  assert.equal(getDeviceCategoryLabel("stage_box"), "Stage Box");
  assert.equal(getDeviceCategoryLabel("audio_mixer"), "Audio Mixer");
  assert.equal(getDeviceCategoryLabel("video_switcher"), "Video Switcher");
  assert.equal(getDeviceCategoryLabel("display"), "Display");
  assert.equal(getDeviceCategoryLabel("converter"), "Converter");
  assert.equal(getDeviceCategoryLabel("network_switch"), "Network Switch");
  assert.equal(getDeviceCategoryLabel("ptz_camera"), "PTZ Camera");
  assert.equal(getDeviceCategoryLabel("io_box"), "I/O Box");

  const added = addDeviceCategory(setup, "Wireless Mic");
  assert.equal(added.category, "wireless_mic");
  assert.ok(getDeviceCategories(added.setup).includes("wireless_mic"));
  added.setup.devices[0].category = added.category;
  assert.deepEqual(validateSetupData(added.setup, schema), []);
  assert.throws(() => addDeviceCategory(added.setup, "wireless_mic"), /already exists/);
  assert.throws(() => addDeviceCategory(setup, "   "), /valid device type/);

  const renamed = renameDeviceCategory(added.setup, "stage_box", "IO Box");
  assert.equal(renamed.category, "io_box");
  assert.equal(renamed.updatedCount, 1);
  assert.equal(renamed.setup.devices.find((device) => device.id === "yamaha_tio").category, "io_box");
  assert.equal(getDeviceCategories(renamed.setup).includes("stage_box"), false);
  assert.ok(getDeviceCategories(renamed.setup).includes("io_box"));
  assert.deepEqual(validateSetupData(renamed.setup, schema), []);
  assert.throws(() => renameDeviceCategory(renamed.setup, "io_box", "audio_mixer"), /already exists/);
  assert.throws(() => renameDeviceCategory(renamed.setup, "io_box", "io_box"), /already named/);

  const invalidTypeSetup = structuredClone(renamed.setup);
  invalidTypeSetup.devices[0].category = "unlisted_type";
  assert.ok(validateSetupData(invalidTypeSetup, schema).some((error) =>
    error.includes('/devices/0/category: unknown device type "unlisted_type"')
  ));
});

test("batch edit supports creating a new device type or renaming an existing type", () => {
  const withNew = applyDeviceBatchEdit(setup, ["stage_laptop", "yamaha_tf1"], {
    newCategory: "PTZ Camera"
  });
  assert.equal(withNew.devices.find((device) => device.id === "stage_laptop").category, "ptz_camera");
  assert.equal(withNew.devices.find((device) => device.id === "yamaha_tf1").category, "ptz_camera");
  assert.ok(withNew.site.deviceTypes.includes("ptz_camera"));
  assert.deepEqual(validateSetupData(withNew, schema), []);

  const withRename = applyDeviceBatchEdit(withNew, ["stage_laptop"], {
    renameCategory: { from: "ptz_camera", to: "Overhead Cam" },
    zone: "Sanctuary"
  });
  assert.equal(withRename.devices.find((device) => device.id === "stage_laptop").category, "overhead_cam");
  assert.equal(withRename.devices.find((device) => device.id === "stage_laptop").zone, "Sanctuary");
  assert.equal(withRename.devices.find((device) => device.id === "yamaha_tf1").category, "overhead_cam");
  assert.equal(withRename.devices.find((device) => device.id === "yamaha_tf1").zone, "AV Bench");
  assert.equal(getDeviceCategories(withRename).includes("ptz_camera"), false);
  assert.deepEqual(validateSetupData(withRename, schema), []);
});

test("logical swimlane classifier separates video, network/stream, and audio paths", () => {
  const entities = getLogicalEntities(setup);
  const lanes = classifyLogicalLanes(entities, setup.connections);
  assert.equal(lanes.get("stage_laptop"), "video");
  assert.equal(lanes.get("propresenter_pc"), "video");
  assert.equal(lanes.get("propresenter_app"), "video");
  assert.equal(lanes.get("blackmagic_switcher"), "video");
  assert.equal(lanes.get("hdmi_to_sdi_converter"), "video");
  assert.equal(lanes.get("sdi_to_hdmi_converters"), "video");
  assert.equal(lanes.get("sanctuary_tvs"), "video");
  assert.equal(lanes.get("stage_display_tv"), "video");
  assert.equal(lanes.get("sanctuary_lan"), "stream");
  assert.equal(lanes.get("sanctuary_cameras"), "stream");
  assert.equal(lanes.get("camera_switcher"), "stream");
  assert.equal(lanes.get("obs_pc"), "stream");
  assert.equal(lanes.get("obs_studio"), "stream");
  assert.equal(lanes.get("youtube_studio"), "stream");
  assert.equal(lanes.get("dante_dynamic_mics"), "audio");
  assert.equal(lanes.get("dante_condenser_mics"), "audio");
  assert.equal(lanes.get("dante_guitars"), "audio");
  assert.equal(lanes.get("direct_mics"), "audio");
  assert.equal(lanes.get("wireless_mics"), "audio");
  assert.equal(lanes.get("wireless_receivers"), "audio");
  assert.equal(lanes.get("yamaha_tio"), "audio");
  assert.equal(lanes.get("yamaha_tf1"), "audio");
  assert.equal(lanes.get("speakers_switch"), "audio");
  assert.equal(lanes.get("main_speakers"), "audio");
  assert.equal(lanes.get("backhall_speakers"), "audio");
  assert.equal(lanes.get("entrance_hall_speakers"), "audio");
  assert.equal(lanes.get("stage_monitors"), "audio");
});

test("committed and generated logical layouts have zero overlapping cards in both flow directions", () => {
  const entities = getLogicalEntities(setup);
  const entityById = new Map(entities.map((entity) => [entity.id, entity]));
  const unitById = getLogicalUnitMap(entities);
  const hostedCounts = new Map();
  for (const entity of entities) {
    if (entity.hostDeviceId) {
      hostedCounts.set(entity.hostDeviceId, (hostedCounts.get(entity.hostDeviceId) ?? 0) + 1);
    }
  }
  const nodeSize = (id) => getLogicalNodeBox(entityById.get(id), hostedCounts.get(id) ?? 0);

  function assertNoOverlaps(positions, label) {
    const ids = Object.keys(positions).filter((id) => unitById.get(id) === id);
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        const a = positions[ids[i]];
        const b = positions[ids[j]];
        const sa = nodeSize(ids[i]);
        const sb = nodeSize(ids[j]);
        const overlapX = (sa.width + sb.width) / 2 - Math.abs(a.x - b.x);
        const overlapY = (sa.height + sb.height) / 2 - Math.abs(a.y - b.y);
        assert.equal(
          overlapX > 0 && overlapY > 0,
          false,
          `${label}: ${ids[i]} overlaps ${ids[j]} by ${overlapX.toFixed(1)}x${overlapY.toFixed(1)}px`
        );
      }
    }
  }

  for (const entity of entities) {
    if (entity.hostDeviceId) {
      assert.deepEqual(logicalLayout.positions[entity.id], logicalLayout.positions[entity.hostDeviceId]);
    }
  }
  assertNoOverlaps(logicalLayout.positions, "committed left-to-right");
  const transposed = transposeLogicalPositions(logicalLayout.positions, "left-to-right", "top-to-bottom");
  assertNoOverlaps(transposed, "committed top-to-bottom");
  assertNoOverlaps(createLogicalPositions(entities, setup.connections, "left-to-right"), "generated left-to-right");
  assertNoOverlaps(createLogicalPositions(entities, setup.connections, "top-to-bottom"), "generated top-to-bottom");

  // Round-trip transposition preserves orientation cleanly without drift
  const roundTrip = transposeLogicalPositions(transposed, "top-to-bottom", "left-to-right");
  assertNoOverlaps(roundTrip, "round-trip left-to-right");

  // Swimlanes (Video, Stream, Audio) have non-overlapping vertical spans in both committed and generated layouts
  const lanes = classifyLogicalLanes(entities, setup.connections);
  const connectedIds = new Set(setup.connections.flatMap((c) => [c.from.split(".")[0], c.to.split(".")[0]]));
  for (const ep of setup.softwareEndpoints ?? []) {
    if (connectedIds.has(ep.id) && ep.hostDeviceId) connectedIds.add(ep.hostDeviceId);
  }
  const assertSeparateSwimlanes = (positions, label) => {
    const laneBounds = new Map();
    for (const entity of entities) {
      if (unitById.get(entity.id) !== entity.id || !connectedIds.has(entity.id)) continue;
      const lane = lanes.get(entity.id);
      const pos = positions[entity.id];
      const halfH = nodeSize(entity.id).height / 2;
      const prev = laneBounds.get(lane) ?? { minY: Infinity, maxY: -Infinity };
      laneBounds.set(lane, { minY: Math.min(prev.minY, pos.y - halfH), maxY: Math.max(prev.maxY, pos.y + halfH) });
    }
    assert.ok(laneBounds.get("video").maxY + 24 < laneBounds.get("stream").minY, `${label}: Video and Stream swimlanes must not overlap`);
    assert.ok(laneBounds.get("stream").maxY + 24 < laneBounds.get("audio").minY, `${label}: Stream and Audio swimlanes must not overlap`);
  };
  assertSeparateSwimlanes(logicalLayout.positions, "committed");
  assertSeparateSwimlanes(createLogicalPositions(entities, setup.connections, "left-to-right"), "generated");

  // c24 (yamaha_tio -> yamaha_tf1) connects adjacent columns directly with zero cards between them
  const pTio = logicalLayout.positions.yamaha_tio;
  const pTf1 = logicalLayout.positions.yamaha_tf1;
  const cardsBetween = entities.filter((entity) => {
    if (unitById.get(entity.id) !== entity.id || !connectedIds.has(entity.id)) return false;
    const p = logicalLayout.positions[entity.id];
    return p.x > pTio.x + 10 && p.x < pTf1.x - 10;
  });
  assert.equal(cardsBetween.length, 0);
});

test("physical floor plan skips logical, software, Inline, and Cloud devices and keeps all markers non-overlapping", () => {
  const physicalDevices = getPhysicalFloorPlanDevices(setup);
  assert.equal(physicalDevices.some((device) => device.zone === "Inline" || device.zone === "Cloud"), false);
  assert.equal(isPhysicalFloorPlanDevice({ id: "inline_x", zone: "Inline", category: "converter" }), false);
  assert.equal(isPhysicalFloorPlanDevice({ id: "cloud_x", zone: "Cloud", category: "network_switch" }), false);
  assert.equal(isPhysicalFloorPlanDevice({ id: "virt_x", zone: "Stage", category: "computer", logicalOnly: true }), false);
  assert.equal(isPhysicalFloorPlanDevice({ id: "app_x", entityType: "application", zone: "AV Bench" }), false);
  assert.equal(isPhysicalFloorPlanDevice(setup.devices.find((d) => d.id === "yamaha_tio")), true);
  assert.equal(getPhysicalMarkerKind(setup.devices.find((d) => d.id === "sanctuary_tvs")), "display");
  assert.equal(getPhysicalMarkerKind(setup.devices.find((d) => d.id === "stage_display_tv")), "display");
  assert.equal(getPhysicalMarkerKind(setup.devices.find((d) => d.id === "main_speakers")), "speaker");
  assert.equal(getPhysicalMarkerKind(setup.devices.find((d) => d.id === "stage_monitors")), "speaker");
  assert.equal(getPhysicalMarkerKind(setup.devices.find((d) => d.id === "speakers_switch")), "gear");
  assert.equal(getPhysicalMarkerKind(setup.devices.find((d) => d.id === "dante_dynamic_mics")), "microphone");
  assert.equal(getPhysicalMarkerKind(setup.devices.find((d) => d.id === "wireless_receivers")), "gear");
  assert.equal(getPhysicalMarkerKind(setup.devices.find((d) => d.id === "yamaha_tf1")), "gear");

  const resolved = resolvePhysicalLayout(physicalLayout);
  const deviceById = new Map(setup.devices.map((device) => [device.id, device]));
  const zoneById = new Map(resolved.zones.map((zone) => [zone.id, zone]));
  const countsByZone = new Map();
  for (const placement of resolved.resolvedPlacements) {
    const device = deviceById.get(placement.deviceId);
    assert.ok(device, `placed device ${placement.deviceId} exists`);
    assert.equal(
      isPhysicalFloorPlanDevice(device),
      true,
      `logical/inline device ${placement.deviceId} must not be placed in physical-layout.json`
    );
    countsByZone.set(placement.parentId, (countsByZone.get(placement.parentId) ?? 0) + 1);
  }

  const points = resolved.resolvedPlacements.map((placement) => {
    const zone = zoneById.get(placement.parentId);
    return {
      id: placement.id,
      r: getZoneMarkerRadius(zone, countsByZone.get(placement.parentId) ?? 1),
      x: placement.center.x,
      y: placement.center.y
    };
  });
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const dist = Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y);
      assert.ok(
        dist >= points[i].r + points[j].r,
        `physical markers ${points[i].id} and ${points[j].id} overlap (dist=${dist.toFixed(2)})`
      );
    }
  }
});

test("physical immediate wiring resolves inline converters, hosted apps, multi-unit fan-out, loops, and via hops", () => {
  const resolved = resolvePhysicalLayout(physicalLayout);

  // Hub click (Blackmagic Switcher): steps through Inline SDI-to-HDMI adapters to all 5 Sanctuary TVs + Stage Display TV
  const switcherWiring = resolvePhysicalImmediateWiring(setup, resolved, { deviceId: "blackmagic_switcher" });
  assert.deepEqual([...switcherWiring.upstreamDeviceIds], ["propresenter_pc"]);
  assert.deepEqual([...switcherWiring.downstreamDeviceIds].sort(), ["sanctuary_tvs", "stage_display_tv"]);
  assert.equal(
    switcherWiring.links.find((l) => l.fromDeviceId === "propresenter_pc" && l.toDeviceId === "blackmagic_switcher").label,
    "SDI ×2"
  );
  const tvDownstream = switcherWiring.links.filter((l) => l.toDeviceId === "sanctuary_tvs");
  assert.equal(tvDownstream.length, 5);
  assert.ok(tvDownstream.every((l) => l.label === "SDI → HDMI" && l.protocolKey === "sdi"));
  const stageTvDownstream = switcherWiring.links.filter((l) => l.toDeviceId === "stage_display_tv");
  assert.equal(stageTvDownstream.length, 1);
  assert.equal(stageTvDownstream[0].label, "SDI → HDMI");

  // Single-unit click (Front Left TV): scopes wiring strictly to that single TV marker
  const singleTvWiring = resolvePhysicalImmediateWiring(setup, resolved, { placementId: "sanctuary_tvs_1" });
  assert.equal(singleTvWiring.links.length, 1);
  assert.equal(singleTvWiring.links[0].fromDeviceId, "blackmagic_switcher");
  assert.equal(singleTvWiring.links[0].toPlacementId, "sanctuary_tvs_1");
  assert.equal(singleTvWiring.links[0].label, "SDI → HDMI");

  // Hosted software resolution + bidirectional loop + Cloud exclusion (Live Streaming PC / OBS)
  const obsWiring = resolvePhysicalImmediateWiring(setup, resolved, { deviceId: "obs_pc" });
  assert.deepEqual([...obsWiring.upstreamDeviceIds].sort(), ["camera_switcher", "propresenter_pc", "yamaha_tf1"]);
  assert.deepEqual([...obsWiring.downstreamDeviceIds], ["yamaha_tf1"]);
  assert.ok(obsWiring.viaDeviceIds.has("sanctuary_lan"));
  assert.equal(obsWiring.links.some((l) => l.toDeviceId === "youtube_studio"), false);
  const usbLink = obsWiring.links.find((l) => l.fromDeviceId === "obs_pc" && l.toDeviceId === "yamaha_tf1");
  const danteLink = obsWiring.links.find((l) => l.fromDeviceId === "yamaha_tf1" && l.toDeviceId === "obs_pc");
  assert.equal(usbLink.label, "USB ×2");
  assert.equal(danteLink.label, "Dante ×2");
  assert.equal(usbLink.hasReverse, true);
  assert.equal(danteLink.hasReverse, true);

  // Camera Switcher fans in from both Sanctuary Cameras and outputs directly to Live Streaming PC (OBS Magewell)
  const camSwitcherWiring = resolvePhysicalImmediateWiring(setup, resolved, { deviceId: "camera_switcher" });
  assert.deepEqual([...camSwitcherWiring.upstreamDeviceIds], ["sanctuary_cameras"]);
  assert.deepEqual([...camSwitcherWiring.downstreamDeviceIds], ["obs_pc"]);
  assert.equal(camSwitcherWiring.links.filter((l) => l.fromDeviceId === "sanctuary_cameras").length, 2);

  // Speakers Switch fans out across sanctuary & exterior Entrance Hall
  const switchWiring = resolvePhysicalImmediateWiring(setup, resolved, { deviceId: "speakers_switch" });
  assert.deepEqual([...switchWiring.upstreamDeviceIds], ["monitor_amp"]);
  assert.deepEqual(
    [...switchWiring.downstreamDeviceIds].sort(),
    ["backhall_speakers", "entrance_hall_speakers", "rear_speakers"]
  );
  const monitorAmpWiring = resolvePhysicalImmediateWiring(setup, resolved, { deviceId: "monitor_amp" });
  assert.equal(monitorAmpWiring.links.filter((l) => l.toDeviceId === "stage_monitors").length, 2);

  // Yamaha TF1 highlights viaDeviceIds (StageBox + Network Switch) and respects active domain filters
  const tf1Wiring = resolvePhysicalImmediateWiring(setup, resolved, { deviceId: "yamaha_tf1" });
  assert.ok(tf1Wiring.viaDeviceIds.has("yamaha_tio"));
  assert.ok(tf1Wiring.viaDeviceIds.has("sanctuary_lan"));
  const tf1VideoOnly = resolvePhysicalImmediateWiring(setup, resolved, {
    deviceId: "yamaha_tf1",
    activeDomains: new Set(["video"])
  });
  assert.equal(tf1VideoOnly.links.length, 0);

  // Clicking Dante StageBox itself reveals both stage inputs AND Front Rack via-return feeds
  const tioWiring = resolvePhysicalImmediateWiring(setup, resolved, { deviceId: "yamaha_tio" });
  assert.ok(tioWiring.upstreamDeviceIds.has("dante_dynamic_mics"));
  assert.ok(tioWiring.upstreamDeviceIds.has("yamaha_tf1"));
  assert.ok(tioWiring.downstreamDeviceIds.has("yamaha_tf1"));
  assert.ok(tioWiring.downstreamDeviceIds.has("rear_side_amp"));
  assert.ok(tioWiring.downstreamDeviceIds.has("monitor_amp"));
});

test("multi-device zone placement arranges compact racks cleanly and avoids overlaps in large zones", () => {
  const layout = structuredClone(physicalLayout);
  const resolved = resolvePhysicalLayout(layout);
  const frontRack = resolved.zones.find((zone) => zone.id === "front_rack");

  // Place 1 more device into Front Rack (5 devices total) -> tidy grid inside border with zero overlap
  const rackUpdates = computeZoneDevicePlacements(resolved, "front_rack", ["yamaha_tio", "stage_laptop"]);
  assert.equal(Object.keys(rackUpdates).length, 5);
  const rackRadius = getZoneMarkerRadius(frontRack, 5);
  const rackCoords = Object.values(rackUpdates);
  for (const pt of rackCoords) {
    assert.equal(pt.parentId, "front_rack");
    assert.ok(Math.abs(pt.x) + rackRadius <= frontRack.width / 2 + 0.05);
    assert.ok(Math.abs(pt.y) + rackRadius <= frontRack.height / 2 + 0.05);
  }
  for (let i = 0; i < rackCoords.length; i += 1) {
    for (let j = i + 1; j < rackCoords.length; j += 1) {
      assert.ok(Math.hypot(rackCoords[i].x - rackCoords[j].x, rackCoords[i].y - rackCoords[j].y) >= rackRadius * 2);
    }
  }

  // Place 2 devices into large Stage zone -> preserves existing Stage devices and assigns open non-overlapping slots
  const stageUpdates = computeZoneDevicePlacements(resolved, "stage", ["yamaha_tio", "sanctuary_lan"]);
  assert.deepEqual(Object.keys(stageUpdates).sort(), ["sanctuary_lan", "yamaha_tio"]);
  const nextStageLayout = structuredClone(layout);
  applyZonePlacementUpdates(nextStageLayout, stageUpdates);
  const nextStageResolved = resolvePhysicalLayout(nextStageLayout);
  assert.deepEqual(
    nextStageLayout.placements.find((p) => p.id === "stage_laptop"),
    layout.placements.find((p) => p.id === "stage_laptop")
  );
  const stageDevices = nextStageResolved.resolvedPlacements
    .filter((p) => p.parentId === "stage");
  for (let i = 0; i < stageDevices.length; i += 1) {
    for (let j = i + 1; j < stageDevices.length; j += 1) {
      const a = stageDevices[i].center;
      const b = stageDevices[j].center;
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 1.5);
    }
  }

  // Direct single-click on top of an existing Stage marker automatically shifts to a nearby clear spot
  const laptopPos = layout.placements.find((p) => p.id === "stage_laptop");
  const clickOverlap = computeZoneDevicePlacements(resolved, "stage", ["yamaha_tio"], {
    preferredPoint: { x: laptopPos.x, y: laptopPos.y }
  });
  assert.ok(
    Math.hypot(clickOverlap.yamaha_tio.x - laptopPos.x, clickOverlap.yamaha_tio.y - laptopPos.y) >= 1.5
  );

  // Tidy helper lays out 6 devices inside 4x4 Front Rack with scaled radius and zero overlap
  const tidySix = computeTidyZonePlacements(frontRack, ["d1", "d2", "d3", "d4", "d5", "d6"]);
  const rSix = getZoneMarkerRadius(frontRack, 6);
  const sixPts = Object.values(tidySix);
  for (let i = 0; i < sixPts.length; i += 1) {
    for (let j = i + 1; j < sixPts.length; j += 1) {
      assert.ok(Math.hypot(sixPts[i].x - sixPts[j].x, sixPts[i].y - sixPts[j].y) >= rSix * 2);
    }
  }
});

test("grouped devices support multiple individual physical placements across zones with labels and clean rename", () => {
  const layout = structuredClone(physicalLayout);

  // Legacy object-map placements are rejected cleanly
  const legacyMapLayout = structuredClone(layout);
  legacyMapLayout.placements = { stage_laptop: { parentId: "stage", x: 0, y: 0 } };
  assert.throws(() => resolvePhysicalLayout(legacyMapLayout), /placements must be an array/);

  // Committed layout places 5 Sanctuary TVs, 1 Stage Display TV (Center Front), 2 Main Speakers (L/R), and 2 Stage Floor Monitors individually
  const initialResolved = resolvePhysicalLayout(layout);
  const committedTvs = initialResolved.placementsByDeviceId.get("sanctuary_tvs") ?? [];
  assert.equal(committedTvs.length, 5);
  assert.ok(committedTvs.every((p) => typeof p.label === "string" && p.label.trim().length > 0));
  assert.equal(createPlacementId(layout.placements, "sanctuary_tvs"), "sanctuary_tvs_6");
  const stageDisplayTvPlacements = initialResolved.placementsByDeviceId.get("stage_display_tv") ?? [];
  assert.equal(stageDisplayTvPlacements.length, 1);
  assert.equal(stageDisplayTvPlacements[0].label, "Center Front");
  assert.equal(initialResolved.placementsByDeviceId.get("main_speakers").length, 2);
  assert.equal(initialResolved.placementsByDeviceId.get("stage_monitors").length, 2);
  const committedCams = initialResolved.placementsByDeviceId.get("sanctuary_cameras") ?? [];
  assert.equal(committedCams.length, 2);
  assert.deepEqual(committedCams.map((p) => p.label), ["Camera 1", "Camera 2"]);

  // Uncounted group (backhall_speakers) can span Seating and Rear Foyer simultaneously
  const existingBackhallParent = initialResolved.placementsByDeviceId.get("backhall_speakers")[0].parentId;
  const secondBackhallZone = existingBackhallParent === "rear_foyer" ? "seating" : "rear_foyer";
  const backhall2Id = createPlacementId(layout.placements, "backhall_speakers");
  assert.equal(backhall2Id, "backhall_speakers_2");
  applyZonePlacementUpdates(
    layout,
    computeZoneDevicePlacements(initialResolved, secondBackhallZone, [backhall2Id], {
      preferredPoint: { x: -10, y: 0 }
    }),
    { [backhall2Id]: { deviceId: "backhall_speakers", label: "Rear Fill" } }
  );

  // Adding a 3rd Main Speaker unit works cleanly with custom label
  const spk3Id = createPlacementId(layout.placements, "main_speakers");
  assert.equal(spk3Id, "main_speakers_3");
  applyZonePlacementUpdates(
    layout,
    computeZoneDevicePlacements(resolvePhysicalLayout(layout), "seating", [spk3Id], {
      preferredPoint: { x: -14, y: -10 }
    }),
    { [spk3Id]: { deviceId: "main_speakers", label: "Center Fill" } }
  );

  const resolved = resolvePhysicalLayout(layout);
  assert.equal(resolved.placementsByDeviceId.get("main_speakers").length, 3);
  assert.equal(resolved.placementsById.get("main_speakers_3").label, "Center Fill");
  assert.equal(resolved.placementsByDeviceId.get("backhall_speakers").length, 2);
  assert.deepEqual(
    resolved.placementsByDeviceId.get("backhall_speakers").map((p) => p.parentId).sort(),
    ["rear_foyer", "seating"]
  );

  // Duplicate placement IDs are rejected
  const dupIdLayout = structuredClone(layout);
  dupIdLayout.placements.push({ ...dupIdLayout.placements[0] });
  assert.throws(() => resolvePhysicalLayout(dupIdLayout), /duplicate placement ID/);

  // Renaming a multi-placed grouped device updates ALL 5 of its placement records atomically
  const renamed = renameDeviceId(setup, logicalLayout.positions, layout, "sanctuary_tvs", "auditorium_tvs");
  assert.equal(renamed.physicalLayout.placements.filter((p) => p.deviceId === "auditorium_tvs").length, 5);
  assert.equal(renamed.physicalLayout.placements.some((p) => p.deviceId === "sanctuary_tvs"), false);
  assert.equal(renamed.physicalLayout.placements.find((p) => p.id === "sanctuary_tvs_1").label, "Front Left");
  assert.doesNotThrow(() => resolvePhysicalLayout(renamed.physicalLayout));
});

test("device duplication copies metadata and ports with smart numbering without copying connections", () => {
  // Copy existing unnumbered device -> "(Copy)" suffix and unique ID
  const dupAmp = createDuplicateDeviceDraft(setup, "monitor_amp");
  assert.equal(dupAmp.id, "monitor_amp_2");
  assert.equal(dupAmp.name, "Monitor & Zone Amp (Copy)");
  assert.equal(dupAmp.category, "amplifier");
  assert.equal(dupAmp.zone, "Front Rack");
  assert.deepEqual(dupAmp.ports, setup.devices.find((d) => d.id === "monitor_amp").ports);

  // Deep copy guarantee: mutating draft ports does not mutate source device
  dupAmp.ports[0].label = "Modified Input";
  assert.notEqual(setup.devices.find((d) => d.id === "monitor_amp").ports[0].label, "Modified Input");

  // Resulting device validates cleanly and does not clone connections or softwareEndpoints
  const withDup = structuredClone(setup);
  withDup.devices.push(dupAmp);
  assert.deepEqual(validateSetupData(withDup, schema), []);
  assert.equal(withDup.connections.length, setup.connections.length);
  assert.equal(withDup.softwareEndpoints.length, setup.softwareEndpoints.length);

  // Duplicating a "(Copy)" increments to "(Copy 2)" and unique ID
  const dupAmpAgain = createDuplicateDeviceDraft(withDup, "monitor_amp_2");
  assert.equal(dupAmpAgain.id, "monitor_amp_3");
  assert.equal(dupAmpAgain.name, "Monitor & Zone Amp (Copy 2)");

  // Smart trailing number increment (e.g., Wireless Mic 1 -> Wireless Mic 2 -> skips taken 2 -> Wireless Mic 3)
  const micSetup = structuredClone(setup);
  micSetup.devices.push({
    id: "wireless_mic_1",
    name: "Wireless Mic 1",
    zone: "Stage",
    category: "audio_input",
    model: "Shure ULXD",
    notes: "Handheld",
    ports: [{ id: "xlr_out", label: "XLR Out", direction: "output", medium: "analog", protocol: "Analog Audio" }]
  });
  const mic2 = createDuplicateDeviceDraft(micSetup, "wireless_mic_1");
  assert.equal(mic2.id, "wireless_mic_2");
  assert.equal(mic2.name, "Wireless Mic 2");
  assert.equal(mic2.model, "Shure ULXD");
  assert.equal(mic2.notes, "Handheld");
  micSetup.devices.push(mic2);

  const mic3 = createDuplicateDeviceDraft(micSetup, "wireless_mic_1");
  assert.equal(mic3.id, "wireless_mic_3");
  assert.equal(mic3.name, "Wireless Mic 3");

  // Starter templates all produce valid devices under setup.schema.json
  for (const template of DEVICE_STARTER_TEMPLATES) {
    assert.ok(DEVICE_CATEGORIES.includes(template.category), `template ${template.id} uses valid starter category`);
    const candidateSetup = structuredClone(setup);
    candidateSetup.devices.push({
      id: `test_${template.id}`,
      name: `Test ${template.label}`,
      zone: template.zone,
      category: template.category,
      ports: structuredClone(template.ports)
    });
    assert.deepEqual(validateSetupData(candidateSetup, schema), []);
  }
});

test("logical card summaries surface channels, +48V, model, active I/O, optional override, and clean 2-line titles", () => {
  const entities = new Map(getLogicalEntities(setup).map((entity) => [entity.id, entity]));
  const summaryOf = (id) => getLogicalCardSummary(entities.get(id), setup.connections);

  assert.equal(summaryOf("stage_laptop"), "HDMI (A/V)");
  assert.equal(summaryOf("propresenter_app"), "SDI → SDI ×2, NDI");
  assert.equal(summaryOf("blackmagic_switcher"), "Smart Videohub 12×12");
  assert.equal(summaryOf("sanctuary_cameras"), "HDMI video");
  assert.equal(summaryOf("camera_switcher"), "Roland V-1HD · HDMI → HDMI");
  assert.equal(summaryOf("obs_pc"), "CH 1/2 · USB");
  assert.equal(summaryOf("obs_studio"), "NDI, Dante, HDMI → RTMP");
  assert.equal(summaryOf("youtube_studio"), "RTMP ingest");
  assert.equal(summaryOf("dante_dynamic_mics"), "IN 01–04 · Analog");
  assert.equal(summaryOf("dante_condenser_mics"), "IN 07–08 · +48V");
  assert.equal(summaryOf("dante_guitars"), "IN 05 · Analog");
  assert.equal(summaryOf("direct_mics"), "INPUT 11–12, 15–16");
  assert.equal(summaryOf("wireless_mics"), "WL1, RX1–3 · RF");
  assert.equal(summaryOf("wireless_receivers"), "RF → Analog");
  assert.equal(summaryOf("yamaha_tio"), "Tio1608-D · Analog → Dante");
  assert.equal(summaryOf("yamaha_tf1"), "USB, Analog, Dante → Dante");
  assert.equal(summaryOf("monitor_amp"), "Gemini XGA-4000");
  assert.equal(summaryOf("rear_side_amp"), "GTD Audio Q-3000");
  assert.equal(summaryOf("speakers_switch"), "Speaker · 1 → 3 out");

  // Single-input leaf sinks suppress redundant "HDMI In" / "Speaker In" noise
  assert.equal(summaryOf("sanctuary_tvs"), "");
  assert.equal(summaryOf("stage_display_tv"), "");
  assert.equal(summaryOf("main_speakers"), "");
  assert.equal(summaryOf("stage_monitors"), "");

  // Optional summary override takes priority and validates against setup.schema.json
  const customSetup = structuredClone(setup);
  customSetup.devices.find((d) => d.id === "blackmagic_switcher").summary = "Smart Videohub 12×12 · 2 SDI";
  customSetup.softwareEndpoints.find((s) => s.id === "obs_studio").summary = "Main Stream Mixer";
  assert.deepEqual(validateSetupData(customSetup, schema), []);
  assert.equal(
    getLogicalCardSummary(customSetup.devices.find((d) => d.id === "blackmagic_switcher"), customSetup.connections),
    "Smart Videohub 12×12 · 2 SDI"
  );

  // Long titles wrap cleanly across 2 lines without mid-word clipping
  assert.deepEqual(wrapLogicalCardTitle("Stage Display / Confidence TV", 23, 2), [
    "Stage Display /",
    "Confidence TV"
  ]);
  assert.deepEqual(wrapLogicalCardTitle("Yamaha TF1 Digital Mixing Console", 23, 2), [
    "Yamaha TF1 Digital",
    "Mixing Console"
  ]);
  assert.deepEqual(wrapLogicalCardTitle("Camera Switcher (4-Input)", 23, 2), [
    "Camera Switcher",
    "(4-Input)"
  ]);
  assert.deepEqual(wrapLogicalCardTitle("Blackmagic Switcher", 23, 2), ["Blackmagic Switcher"]);
});

test("signal trace resolves upstream, downstream, host PCs, connections without sibling bleed, and transport devices", () => {
  // Mid-stream device traces both directions
  const tf1Up = computeSignalTrace(setup, { deviceId: "yamaha_tf1", direction: "upstream" });
  const tf1Down = computeSignalTrace(setup, { deviceId: "yamaha_tf1", direction: "downstream" });
  assert.ok(tf1Up.size >= 8, "TF1 should trace all upstream audio sources");
  assert.ok(tf1Down.size >= 8, "TF1 should trace downstream speakers and stream path");

  // Host PCs (propresenter_pc, obs_pc) include their hosted software endpoints as trace seeds
  const ppUp = computeSignalTrace(setup, { deviceId: "propresenter_pc", direction: "upstream" });
  const ppDown = computeSignalTrace(setup, { deviceId: "propresenter_pc", direction: "downstream" });
  assert.ok(ppUp.size >= 1, "ProPresenter PC should trace upstream feeds entering ProPresenter app");
  assert.ok(ppDown.size >= 4, "ProPresenter PC should trace downstream outputs leaving ProPresenter app");

  const obsPcUp = computeSignalTrace(setup, { deviceId: "obs_pc", direction: "upstream" });
  const obsPcDown = computeSignalTrace(setup, { deviceId: "obs_pc", direction: "downstream" });
  assert.ok(obsPcUp.size >= 10, "Streaming PC should trace upstream video and audio feeds entering OBS Studio");
  assert.ok(
    [...obsPcDown].some((id) => setup.connections.find((c) => c.id === id)?.to.startsWith("youtube_studio.")),
    "Streaming PC downstream trace should include OBS Studio -> YouTube Studio"
  );
  assert.ok(
    [...obsPcDown].some((id) => setup.connections.find((c) => c.id === id)?.from.startsWith("obs_pc.")),
    "Streaming PC downstream trace should include Streaming PC -> Yamaha TF1 USB audio"
  );

  // Leaf sources / sinks return empty set for nonexistent directions so UI disables dead buttons
  assert.equal(computeSignalTrace(setup, { deviceId: "dante_dynamic_mics", direction: "upstream" }).size, 0);
  assert.equal(computeSignalTrace(setup, { deviceId: "main_speakers", direction: "downstream" }).size, 0);
  assert.equal(computeSignalTrace(setup, { deviceId: "youtube_studio", direction: "downstream" }).size, 0);

  // Transport-only device traces viaDeviceId edges cleanly
  const lanTransport = computeSignalTrace(setup, { deviceId: "sanctuary_lan", direction: "transport" });
  assert.ok(lanTransport.size >= 1, "Sanctuary LAN should trace transported NDI/Dante signals");

  // Connection tracing follows ONLY the selected wire's side without bleeding into unrelated sibling edges
  const atemToTv = setup.connections.find(
    (c) => c.from.startsWith("blackmagic_switcher.") && c.to.startsWith("sanctuary_tvs.")
  );
  assert.ok(atemToTv, "Expected Blackmagic Switcher -> Sanctuary TVs connection");
  const atemToTvDown = computeSignalTrace(setup, { connectionId: atemToTv.id, direction: "downstream" });
  assert.deepEqual([...atemToTvDown], [atemToTv.id], "Downstream trace of a leaf wire must not pull sibling outputs from Blackmagic Switcher");

  const camToObs = setup.connections.find(
    (c) => c.from.startsWith("camera_switcher.") && c.to.startsWith("obs_studio.")
  );
  assert.ok(camToObs, "Expected Camera Switcher -> OBS Studio connection");
  const camToObsUp = computeSignalTrace(setup, { connectionId: camToObs.id, direction: "upstream" });
  assert.ok(camToObsUp.has(camToObs.id), "Upstream trace of a connection must include the connection itself");
  assert.ok(
    [...camToObsUp].every((id) => {
      const conn = setup.connections.find((c) => c.id === id);
      return !conn.from.startsWith("yamaha_tf1.");
    }),
    "Upstream trace of Camera Switcher -> OBS must not pull unrelated audio edges entering OBS"
  );
});

test("logical fit bounds frame downstream traces tightly without pulling empty lane-header margin", () => {
  const entities = getLogicalEntities(setup);
  const entityMap = new Map(entities.map((e) => [e.id, e]));
  const endpointDev = (ep) => ep.split(".")[0];

  function buildNodes(edgeIds, positions) {
    const conns = edgeIds.size
      ? setup.connections.filter((c) => edgeIds.has(c.id))
      : setup.connections;
    const ids = new Set(conns.flatMap((c) => [endpointDev(c.from), endpointDev(c.to)]));
    for (const sw of setup.softwareEndpoints) {
      if (ids.has(sw.id) && sw.hostDeviceId) ids.add(sw.hostDeviceId);
    }
    const hosted = new Map();
    for (const sw of setup.softwareEndpoints) {
      if (ids.has(sw.id) && sw.hostDeviceId && ids.has(sw.hostDeviceId)) {
        if (!hosted.has(sw.hostDeviceId)) hosted.set(sw.hostDeviceId, []);
        hosted.get(sw.hostDeviceId).push(sw);
      }
    }
    const enclosed = new Set([...hosted.values()].flat().map((a) => a.id));
    return [...ids]
      .filter((id) => !enclosed.has(id) && positions[id])
      .map((id) => {
        const entity = entityMap.get(id);
        return {
          entity,
          point: positions[id],
          box: getLogicalNodeBox(entity, hosted.get(id)?.length ?? 0)
        };
      });
  }

  // Full diagram (not tracing) includes left lane-header margin in L->R mode
  const fullBounds = computeLogicalFitBounds({
    visibleNodes: buildNodes(new Set(), logicalLayout.positions),
    flowDirection: "left-to-right",
    includeLaneHeaderMargin: true,
    laneHeaderMargin: 54
  });
  assert.equal(fullBounds.minX, -54);

  // Downstream traces omit the far-left lane-header margin so right-side subgraphs zoom in tightly
  for (const deviceId of ["blackmagic_switcher", "yamaha_tf1", "rear_side_amp", "monitor_amp", "speakers_switch", "obs_studio"]) {
    const downEdges = computeSignalTrace(setup, { deviceId, direction: "downstream" });
    assert.ok(downEdges.size > 0, `${deviceId} should have downstream edges`);
    const downBounds = computeLogicalFitBounds({
      visibleNodes: buildNodes(downEdges, logicalLayout.positions),
      flowDirection: "left-to-right",
      includeLaneHeaderMargin: false,
      laneHeaderMargin: 54
    });
    assert.ok(
      downBounds.minX > 400,
      `${deviceId} downstream fit minX (${downBounds.minX}) should frame the traced nodes rather than anchoring at -54`
    );
    assert.ok(
      (downBounds.maxX - downBounds.minX) < (fullBounds.maxX - fullBounds.minX) * 0.75,
      `${deviceId} downstream fit width should be substantially tighter than the full canvas`
    );
  }

  // Top-to-bottom mode symmetrically omits the top lane-header margin for downstream traces
  const tbPositions = transposeLogicalPositions(logicalLayout.positions, "left-to-right", "top-to-bottom");
  const fullTb = computeLogicalFitBounds({
    visibleNodes: buildNodes(new Set(), tbPositions),
    flowDirection: "top-to-bottom",
    includeLaneHeaderMargin: true,
    laneHeaderMargin: 48
  });
  assert.equal(fullTb.minY, -48);

  const ampDownTb = computeLogicalFitBounds({
    visibleNodes: buildNodes(
      computeSignalTrace(setup, { deviceId: "rear_side_amp", direction: "downstream" }),
      tbPositions
    ),
    flowDirection: "top-to-bottom",
    includeLaneHeaderMargin: false,
    laneHeaderMargin: 48
  });
  assert.ok(ampDownTb.minY > 350, "top-to-bottom downstream trace should frame traced nodes without pulling minY to -48");

  // Edge midpoints expand bounds so curved wires and inline badges stay inside the frame
  const withMidpoint = computeLogicalFitBounds({
    visibleNodes: buildNodes(computeSignalTrace(setup, { deviceId: "monitor_amp", direction: "downstream" }), logicalLayout.positions),
    flowDirection: "left-to-right",
    includeLaneHeaderMargin: false,
    edgeMidpoints: [{ x: 1400, y: 20 }]
  });
  assert.ok(withMidpoint.minY <= -12, "edge midpoint should expand vertical fit bounds");
});

test("unified device Signal I/O model adapts by device role, deduplicates labels/notes, and groups parallel links", () => {
  // Pure source device (Acoustic Guitar): redundant port note & echoed channel/Acc 1 stripped
  const guitars = buildEntitySignalIoModel(setup, "dante_guitars");
  assert.equal(guitars.role, "source");
  assert.equal(guitars.inputRows.length, 0);
  assert.equal(guitars.outputRows.length, 1);
  assert.equal(guitars.unusedRows.length, 0);
  assert.equal(guitars.outputRows[0].displayLabel, "DI / XLR Out");
  assert.equal(guitars.outputRows[0].displayChannel, "IN 05");
  assert.equal(guitars.outputRows[0].noteRedundant, true);
  assert.equal(guitars.outputRows[0].links[0].peerEntityId, "yamaha_tio");
  assert.equal(guitars.outputRows[0].links[0].peerPortSummary, "Acc 1 In");

  // Pure destination device (Main Speakers, driven directly by the GTD amp): 1-port peer suppression
  const speakers = buildEntitySignalIoModel(setup, "main_speakers");
  assert.equal(speakers.role, "destination");
  assert.equal(speakers.inputRows.length, 1);
  assert.equal(speakers.outputRows.length, 0);
  assert.equal(speakers.inputRows[0].links[0].peerEntityId, "rear_side_amp");

  const tvs = buildEntitySignalIoModel(setup, "sanctuary_tvs");
  assert.equal(tvs.role, "destination");
  assert.equal(tvs.inputRows[0].links[0].viaCompact, null); // SDI→HDMI pill already indicates converter

  const laptop = buildEntitySignalIoModel(setup, "stage_laptop");
  assert.equal(laptop.outputRows[0].links[0].viaCompact, null); // HDMI→SDI pill already indicates converter

  // Complex mixer hub (Yamaha TF1: wired In + Out + unused spare channels + non-redundant pinout notes)
  const tf1 = buildEntitySignalIoModel(setup, "yamaha_tf1");
  assert.equal(tf1.role, "hub");
  assert.equal(tf1.connectedPortCount, 9);
  assert.equal(tf1.inputRows.length, 5);
  assert.equal(tf1.outputRows.length, 4);
  assert.equal(tf1.unusedPortCount, tf1.totalPorts - 9);
  assert.equal(tf1.inputRows.find((r) => r.portId === "direct_analog_in").links[0].showPeerPort, false);
  assert.equal(tf1.inputRows.find((r) => r.portId === "ch_1").links[0].peerPortSummary, "USB Audio Out (L/R)");
  assert.equal(tf1.outputRows.find((r) => r.portId === "matrix_1").noteRedundant, false);

  // Host PC (ProPresenter PC: all 4 physical ports wired via ProPresenter -> hoisted to allViaApp)
  const proPc = buildEntitySignalIoModel(setup, "propresenter_pc");
  assert.equal(proPc.role, "hub");
  assert.equal(proPc.connectedPortCount, 4);
  assert.equal(proPc.unusedPortCount, 0);
  assert.equal(proPc.allViaApp?.id, "propresenter_app");
  assert.equal(proPc.inputRows.length, 1);
  assert.equal(proPc.outputRows.length, 3);
  assert.equal(proPc.inputRows[0].links[0].peerEntityId, "stage_laptop");
  assert.equal(proPc.inputRows[0].links[0].showPeerPort, false);
  assert.equal(proPc.outputRows[0].links[0].peerPortSummary, "Input 2");

  // Host PC with mixed OBS + direct USB ports: parallel links grouped, shared app & LAN hoisted
  const obsPc = buildEntitySignalIoModel(setup, "obs_pc");
  assert.equal(obsPc.role, "hub");
  assert.equal(obsPc.connectedPortCount, 3);
  assert.equal(obsPc.allViaApp, null);
  const usbRow = obsPc.outputRows.find((r) => r.portId === "usb_audio_out");
  assert.equal(usbRow.links.length, 2);
  assert.equal(usbRow.linkGroups.length, 1);
  assert.deepEqual(usbRow.linkGroups[0].links.map((l) => l.peerPortSummary), ["PC L", "PC R"]);
  const ethIn = obsPc.inputRows.find((r) => r.portId === "ethernet");
  assert.equal(ethIn.sharedViaApp?.id, "obs_studio");
  assert.equal(ethIn.sharedViaCompact?.shortLabel, "LAN");
  assert.equal(ethIn.linkGroups.length, 2); // ProPresenter + grouped TF1 (MTRX 1, MTRX 2)
  const tf1Group = ethIn.linkGroups.find((g) => g.peerEntityId === "yamaha_tf1");
  assert.deepEqual(tf1Group.links.map((l) => l.peerPortSummary), ["MTRX 1", "MTRX 2"]);
  const ethOut = obsPc.outputRows.find((r) => r.portId === "ethernet");
  assert.equal(ethOut.links[0].peerEntityId, "youtube_studio");
  assert.equal(ethOut.links[0].showPeerPort, false);

  // Transport & inline converter devices: parallel carried links grouped
  const lan = buildEntitySignalIoModel(setup, "sanctuary_lan");
  assert.equal(lan.role, "transport");
  assert.equal(lan.carriedConnections.length, 4);
  assert.equal(lan.carriedGroups.length, 3); // TF1 MTRX 1 & 2 -> OBS collapsed into 1 group

  const conv = buildEntitySignalIoModel(setup, "sdi_to_hdmi_converters");
  assert.equal(conv.role, "converter");
  assert.equal(conv.carriedConnections.length, 2);
  assert.equal(conv.carriedGroups.length, 2);

  // Dante StageBox: return-via-StageBox connections matched directly onto analog output ports (0 unused, 0 duplicate carried section)
  const tio = buildEntitySignalIoModel(setup, "yamaha_tio");
  assert.equal(tio.role, "hub");
  assert.equal(tio.inputRows.length, 3);
  assert.equal(tio.outputRows.length, 3);
  assert.equal(tio.unusedPortCount, 0);
  assert.equal(tio.carriedConnections.length, 0);
  const auxOut = tio.outputRows.find((r) => r.portId === "out_aux_1_5");
  const mtrxOut = tio.outputRows.find((r) => r.portId === "out_mtrx_3");
  assert.equal(auxOut.linkGroups[0].peerEntityId, "monitor_amp");
  assert.equal(auxOut.linkGroups[0].returnFrom?.entityId, "yamaha_tf1");
  assert.equal(auxOut.linkGroups[0].returnFrom?.portLabel, "AUX 1");
  assert.equal(mtrxOut.linkGroups[0].peerEntityId, "rear_side_amp");
  assert.equal(mtrxOut.linkGroups[0].returnFrom?.portLabel, "MTRX 3");
});

test("Yamaha TF1 & Dante StageBox channel patch sheet validates against schema, ports, entities, and filters accurately", () => {
  assert.deepEqual(validateTf1PatchData(tf1Patch, tf1PatchSchema, setup), []);
  assert.equal(tf1Patch.inputs.length, 34);
  assert.equal(tf1Patch.outputs.length, 29);

  // StageBox filter joins IN 01-08 (8 TF1 inputs) + OUT 01-08 (6 TF1 buses: AUX 1-5 & MTRX 3)
  const stageBox = filterTf1PatchRows(tf1Patch, { filter: "stagebox" });
  assert.equal(stageBox.inputs.length, 8);
  assert.equal(stageBox.outputs.length, 6);
  assert.deepEqual(stageBox.inputs.map((r) => r.ch), ["CH 17", "CH 18", "CH 19", "CH 20", "CH 21", "CH 22", "CH 23", "CH 24"]);
  assert.deepEqual(stageBox.outputs.map((r) => r.ch), ["AUX 1", "AUX 2", "AUX 3", "AUX 4", "AUX 5", "MTRX3"]);

  // CH 22 Acc 2 mismatch (local INPUT 6 vs Dante Rx StageBox IN 06 -> SLOT 22) is surfaced
  const mismatch = filterTf1PatchRows(tf1Patch, { filter: "mismatch" });
  assert.deepEqual(mismatch.inputs.map((r) => r.portId), ["ch_22"]);
  assert.equal(mismatch.outputs.length, 0);

  // +48V ON, OMNI OUT, and OBS search filters
  const phantom = filterTf1PatchRows(tf1Patch, { filter: "phantom" });
  assert.deepEqual(phantom.inputs.map((r) => r.ch), ["CH 11", "CH 21", "CH 23", "CH 24"]);

  const omni = filterTf1PatchRows(tf1Patch, { filter: "omni" });
  assert.equal(omni.inputs.length, 0);
  assert.equal(omni.outputs.length, 14);

  const obsSearch = filterTf1PatchRows(tf1Patch, { query: "obs" });
  assert.deepEqual(obsSearch.outputs.map((r) => r.ch), ["MTRX1", "MTRX2"]);

  // Validator catches invalid portId, unknown entityId, and broken stereo pairs
  const badPort = structuredClone(tf1Patch);
  badPort.inputs[0].portId = "nonexistent_port";
  assert.ok(validateTf1PatchData(badPort, tf1PatchSchema, setup).some((e) => e.includes("unknown yamaha_tf1 port")));

  const badEntity = structuredClone(tf1Patch);
  badEntity.outputs[0].destinations[0].entityId = "ghost_amp";
  assert.ok(validateTf1PatchData(badEntity, tf1PatchSchema, setup).some((e) => e.includes('unknown entity "ghost_amp"')));

  const badStereo = structuredClone(tf1Patch);
  delete badStereo.inputs[1].stereoPair;
  assert.ok(validateTf1PatchData(badStereo, tf1PatchSchema, setup).some((e) => e.includes("stereo pair")));

  // Dante Routing Matrix derived directly from tf1-patch.json (active vs showSpare)
  const dmActive = buildDanteMatrixModel(tf1Patch, { showSpare: false });
  assert.equal(dmActive.activeRouteCount, 18); // 8 StageBox->TF1 + 8 TF1->StageBox + 2 TF1->OBS
  assert.equal(dmActive.mismatchCount, 1); // CH 22 Acc 2
  assert.equal(dmActive.unpatchedWarningCount, 2); // OBS Studio:3 & :4
  assert.deepEqual(dmActive.txGroups.map((g) => [g.id, g.channels.length]), [["stagebox", 8], ["tf1", 8]]);
  assert.deepEqual(dmActive.rxGroups.map((g) => [g.id, g.channels.length]), [["tf1", 8], ["stagebox", 8], ["obs", 4]]);

  // Verify MTRX 3 fans out to StageBox OUT 06, 07, 08
  const sbRx = dmActive.rxGroups.find((g) => g.id === "stagebox").channels;
  assert.deepEqual(
    sbRx.filter((r) => r.txId === "tf1:matrix_3").map((r) => r.ch),
    ["OUT 06", "OUT 07", "OUT 08"]
  );

  // Show spare exposes StageBox IN 09-16 and unsubscribed TF1 SLOT 3-16
  const dmSpare = buildDanteMatrixModel(tf1Patch, { showSpare: true });
  assert.equal(dmSpare.txGroups.find((g) => g.id === "stagebox").channels.length, 16);
  assert.equal(dmSpare.rxGroups.find((g) => g.id === "tf1").channels.length, 22); // 8 StageBox + 14 unsubscribed SLOT 3-16
});

test("device product images validate safely, exist in bundled assets, and preserve across duplication", async () => {
  const imagedDevices = setup.devices.filter((d) => d.image);
  assert.deepEqual(
    imagedDevices.map((d) => d.id).sort(),
    [
      "blackmagic_switcher",
      "camera_controller",
      "camera_switcher",
      "furman_power",
      "monitor_amp",
      "rear_side_amp",
      "speakers_switch",
      "yamaha_tf1",
      "yamaha_tio"
    ]
  );
  for (const device of imagedDevices) {
    assert.equal(isValidDeviceImageName(device.image), true, `${device.id} image name valid`);
    await access(new URL(`../src/assets/devices/${device.image}`, import.meta.url));
  }

  // Reject path traversal, remote URLs, and SVG files
  for (const unsafe of ["../secret.webp", "https://example.com/a.jpg", "xss.svg", "sub/dir.png"]) {
    assert.equal(isValidDeviceImageName(unsafe), false, `reject unsafe image "${unsafe}"`);
    const bad = structuredClone(setup);
    bad.devices[0].image = unsafe;
    assert.ok(validateSetupData(bad, schema).some((e) => e.includes("/devices/0/image")));
  }

  // Duplicating preserves device product photo
  const dup = createDuplicateDeviceDraft(setup, "yamaha_tf1");
  assert.equal(dup.image, "yamaha-tf1.webp");
});

test("expanded logical hub submodules anchor every TF1, Streaming PC, and ProPresenter PC signal cleanly", () => {
  const entities = getLogicalEntities(setup);
  const entityById = new Map(entities.map((e) => [e.id, e]));
  const hostedApps = {
    propresenter_pc: [entityById.get("propresenter_app")],
    obs_pc: [entityById.get("obs_studio")],
    yamaha_tf1: []
  };

  for (const hubId of ["propresenter_pc", "obs_pc", "yamaha_tf1"]) {
    const spec = getLogicalHubSpec(entityById.get(hubId), hostedApps[hubId]);
    assert.ok(spec, `${hubId} returns expanded hub spec`);
    assert.equal(spec.width, 280);
    assert.ok(spec.modules.length >= 3, `${hubId} exposes distinct interface submodules`);
  }

  // Streaming PC USB Out and TF1 USB In share exact X anchor; TF1 MTRX 1/2 and Dante Via share exact X anchor
  const obsPos = logicalLayout.positions.obs_pc;
  const tf1Pos = logicalLayout.positions.yamaha_tf1;
  const usbOut = resolveHubEndpointAnchor(entityById.get("obs_pc"), hostedApps.obs_pc, obsPos, "obs_pc.usb_audio_out");
  const usbIn = resolveHubEndpointAnchor(entityById.get("yamaha_tf1"), [], tf1Pos, "yamaha_tf1.ch_1");
  assert.equal(usbOut.side, "bottom");
  assert.equal(usbIn.side, "top");
  assert.equal(usbOut.x, usbIn.x);

  const mtrxOut = resolveHubEndpointAnchor(entityById.get("yamaha_tf1"), [], tf1Pos, "yamaha_tf1.matrix_1");
  const danteVia = resolveHubEndpointAnchor(entityById.get("obs_pc"), hostedApps.obs_pc, obsPos, "obs_studio.dante_rx");
  assert.equal(mtrxOut.side, "top");
  assert.equal(danteVia.side, "bottom");
  assert.equal(mtrxOut.x, danteVia.x);
  assert.ok(mtrxOut.x > usbOut.x, "Dante Rx and USB Out occupy distinct non-crossing vertical lanes");

  // ProPresenter PC anchors SDI Capture on left and SDI Out / NDI Out on right
  const ppPos = logicalLayout.positions.propresenter_pc;
  const ppSdiIn = resolveHubEndpointAnchor(entityById.get("propresenter_pc"), hostedApps.propresenter_pc, ppPos, "propresenter_app.sdi_in");
  const ppSdiOut = resolveHubEndpointAnchor(entityById.get("propresenter_pc"), hostedApps.propresenter_pc, ppPos, "propresenter_app.sdi_out");
  const ppNdiOut = resolveHubEndpointAnchor(entityById.get("propresenter_pc"), hostedApps.propresenter_pc, ppPos, "propresenter_app.ndi_out");
  assert.equal(ppSdiIn.side, "left");
  assert.equal(ppSdiOut.side, "right");
  assert.equal(ppNdiOut.side, "right");
  assert.ok(ppNdiOut.y > ppSdiOut.y, "NDI Out sits below SDI Out to flow cleanly down toward Stream lane");
});

test("speaker amplification (active/passive) validates against schema, formats labels, and preserves on duplicate", () => {
  const byId = new Map(setup.devices.map((d) => [d.id, d]));
  for (const passiveId of ["main_speakers", "stage_monitors", "rear_speakers", "backhall_speakers", "entrance_hall_speakers", "speakers_switch"]) {
    assert.equal(byId.get(passiveId).amplification, "passive", `${passiveId} should be tagged passive`);
  }

  assert.equal(isValidAmplification("active"), true);
  assert.equal(isValidAmplification("passive"), true);
  assert.equal(isValidAmplification("powered"), false);
  assert.equal(getAmplificationLabel("active"), "Active (Powered)");
  assert.equal(getAmplificationLabel("passive"), "Passive");
  assert.equal(getAmplificationLabel(""), "");

  const bad = structuredClone(setup);
  bad.devices.find((d) => d.id === "main_speakers").amplification = "powered";
  assert.ok(validateSetupData(bad, schema).some((e) => e.includes("/amplification")));

  const dup = createDuplicateDeviceDraft(setup, "main_speakers");
  assert.equal(dup.amplification, "passive");
});

test("device manual URLs enforce strict HTTPS allowlist, label PDFs, and preserve on duplicate", () => {
  const manualDevices = setup.devices.filter((d) => d.manualUrl);
  assert.deepEqual(
    manualDevices.map((d) => d.id).sort(),
    [
      "blackmagic_switcher",
      "camera_controller",
      "camera_switcher",
      "furman_power",
      "monitor_amp",
      "rear_side_amp",
      "yamaha_tf1",
      "yamaha_tio"
    ]
  );
  for (const device of manualDevices) {
    assert.equal(isValidExternalHttpsUrl(device.manualUrl), true, `${device.id} manualUrl is valid HTTPS`);
  }
  assert.equal(getManualLinkLabel(setup.devices.find((d) => d.id === "yamaha_tf1").manualUrl), "User Manual (PDF)");
  assert.equal(getManualLinkLabel(setup.devices.find((d) => d.id === "rear_side_amp").manualUrl), "Product Specs & Guide");

  // Reject unsafe schemes (XSS / non-HTTPS / malformed)
  for (const unsafe of ["javascript:alert(1)", "http://example.com/manual.pdf", "data:text/html,hi", "file:///etc/passwd", "not a url"]) {
    assert.equal(isValidExternalHttpsUrl(unsafe), false, `reject unsafe URL "${unsafe}"`);
    const bad = structuredClone(setup);
    bad.devices[0].manualUrl = unsafe;
    assert.ok(validateSetupData(bad, schema).some((e) => e.includes("/manualUrl")));
  }

  const dup = createDuplicateDeviceDraft(setup, "yamaha_tf1");
  assert.equal(dup.manualUrl, setup.devices.find((d) => d.id === "yamaha_tf1").manualUrl);
});
