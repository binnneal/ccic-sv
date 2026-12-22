import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
  computeNewZoneDefaults,
  computePassiveObjectPlacement,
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
  resolvePhysicalLayout,
  validateLogicalLayout
} from "../src/layouts.js";
import { validateSetupData } from "../src/validation-core.js";
import {
  DEVICE_CATEGORIES,
  DEVICE_STARTER_TEMPLATES,
  getDeviceCategories,
  getDeviceCategoryLabel,
  getLogicalEntities,
  getPhysicalFloorPlanDevices,
  isPhysicalFloorPlanDevice
} from "../src/configuration-model.js";

const [setupText, schemaText, logicalText, physicalText] = await Promise.all([
  readFile(new URL("../../configuration/ccic-sv-setup.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/setup.schema.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/logical-layout.json", import.meta.url), "utf8"),
  readFile(new URL("../../configuration/physical-layout.json", import.meta.url), "utf8")
]);
const setup = JSON.parse(setupText);
const schema = JSON.parse(schemaText);
const logicalLayout = JSON.parse(logicalText);
const physicalLayout = JSON.parse(physicalText);

test("canonical setup is schema-valid and all endpoints resolve", () => {
  assert.deepEqual(validateSetupData(setup, schema), []);
});

test("sanctuary TVs use grouped SDI-to-HDMI adapters instead of NDI decoders", () => {
  const adapters = setup.devices.find((device) => device.id === "sdi_hdmi_adapters_6tv");
  const switcher = setup.devices.find((device) => device.id === "blackmagic_switcher");
  const networkSwitch = setup.devices.find((device) => device.id === "sanctuary_lan");
  assert.equal(adapters.quantity, 6);
  assert.equal(setup.devices.some((device) => device.name.includes("NDI-to-HDMI Decoder")), false);
  assert.ok(switcher.ports.some((port) => port.id === "sdi_out" && port.protocol === "SDI"));
  assert.equal(networkSwitch.ports.some((port) => port.id === "ndi_tv_out"), false);
  assert.ok(setup.connections.some((connection) =>
    connection.from === "blackmagic_switcher.sdi_out" &&
    connection.to === "sdi_hdmi_adapters_6tv.sdi_in" &&
    connection.protocol === "SDI"
  ));
  assert.ok(setup.connections.some((connection) =>
    connection.from === "sdi_hdmi_adapters_6tv.hdmi_out" &&
    connection.to === "sanctuary_tvs.hdmi_in" &&
    connection.protocol === "HDMI"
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
  assert.ok(propresenterPc.ports.some((port) => port.id === "ethernet" && port.protocol === "Ethernet"));
  assert.equal(propresenterApp.ports.find((port) => port.id === "sdi_in").hostPortId, "sdi_in");
  assert.equal(propresenterApp.ports.find((port) => port.id === "sdi_out").hostPortId, "sdi_out");
  assert.equal(propresenterApp.ports.find((port) => port.id === "ndi_out").hostPortId, "ethernet");
  assert.ok(switcher.ports.filter((port) => port.direction === "input").every((port) => port.protocol === "SDI"));
  assert.equal(switcher.ports.some((port) => port.id === "hdmi_out"), false);
  assert.ok(routes.has("stage_laptop.hdmi_out -> sdi_conv_front.hdmi_in"));
  assert.ok(routes.has("sdi_conv_front.sdi_out -> propresenter_app.sdi_in"));
  assert.ok(routes.has("propresenter_app.sdi_out -> blackmagic_switcher.in_slides"));
  assert.ok(routes.has("propresenter_app.ndi_out -> obs_studio.ndi_in"));
  assert.deepEqual([...byId.get("c1").domains].sort(), ["audio", "video"]);
  assert.deepEqual([...byId.get("c2").domains].sort(), ["audio", "video"]);
  assert.deepEqual([...byId.get("c6").domains].sort(), ["audio", "video"]);
  assert.equal(byId.get("c6").protocol, "IP (NDI A/V)");
  assert.equal(byId.get("c6").viaDeviceId, "sanctuary_lan");
  assert.deepEqual(byId.get("c4").domains, ["video"]);
  assert.deepEqual(byId.get("c7").domains, ["video"]);
  assert.deepEqual(byId.get("c8").domains, ["video"]);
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
      connection.from.startsWith("blackmagic_switcher.") && !connection.to.startsWith("sdi_hdmi_adapters_6tv.")
    ),
    false
  );
  assert.equal(streamingPc.ports.some((port) => port.id === "ndi_in"), false);
  assert.equal(obs.ports.find((port) => port.id === "ndi_in").hostPortId, "ethernet");
  assert.equal(obs.ports.find((port) => port.id === "ndi_in").protocol, "IP (NDI A/V)");
  assert.equal(setup.connections.some((connection) => connection.to === "sdi_conv_back.sdi_in"), false);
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

test("ingested Yamaha Tio1608-D stage-box inventory and Dante routing validate", () => {
  const stageBox = setup.devices.find((device) => device.id === "stage_box");
  assert.equal(stageBox.category, "stage_box");
  assert.ok(stageBox.notes.includes("Yamaha Tio1608-D"));
  assert.ok(setup.connections.some((connection) =>
    connection.from === "stage_box.dante_primary" &&
    connection.to === "yamaha_tf1.dante_in" &&
    connection.viaDeviceId === "sanctuary_lan"
  ));
  assert.ok(setup.ingestionMetadata.pendingConfirmations.some((item) => item.includes("exact channel patch")));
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
    category: "mixer",
    zone: "Control Booth"
  });
  const source = result.devices.find((device) => device.id === "stage_laptop");
  const mixer = result.devices.find((device) => device.id === "yamaha_tf1");
  const unselected = result.devices.find((device) => device.id === "obs_pc");
  assert.equal(source.category, "mixer");
  assert.equal(source.zone, "Control Booth");
  assert.deepEqual(source.ports, setup.devices.find((device) => device.id === "stage_laptop").ports);
  assert.equal(mixer.zone, "Control Booth");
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

  // Moving AV bench (8x4) to right side of Seating succeeds and stays inside Seating
  const avMove = computeZoneMovePlacement(resolved, "av_bench", 10, seating.center.y - 10);
  assert.equal(avMove.ok, true);
  assert.equal(avMove.parentId, "seating");
  assert.equal(avMove.x, 10);
  assert.equal(avMove.y, -10);

  // Moving AV bench slightly inside its own old footprint excludes av_bench itself and picks parent Seating
  const avBench = resolved.zones.find((zone) => zone.id === "av_bench");
  const avNudge = computeZoneMovePlacement(resolved, "av_bench", avBench.center.x + 1, avBench.center.y);
  assert.equal(avNudge.ok, true);
  assert.equal(avNudge.parentId, "seating");

  // Moving AV bench (8x4) onto Stage reparents it into Stage cleanly and keeps all nested AV bench devices valid
  const avToStage = computeZoneMovePlacement(resolved, "av_bench", 0, stage.center.y);
  assert.equal(avToStage.ok, true);
  assert.equal(avToStage.parentId, "stage");
  const movedLayout = structuredClone(layout);
  Object.assign(movedLayout.zones.find((z) => z.id === "av_bench"), {
    parentId: avToStage.parentId,
    x: avToStage.x,
    y: avToStage.y
  });
  assert.doesNotThrow(() => resolvePhysicalLayout(movedLayout));

  // Root zone cannot be moved inside another zone
  const rootMove = computeZoneMovePlacement(resolved, "auditorium", 0, 0);
  assert.equal(rootMove.ok, false);
  assert.match(rootMove.reason, /Root zone/);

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
  const pianoEdge = computePassiveObjectPlacement(resolved, "grand_piano", stage.width / 2 - 0.2, stage.center.y + stage.height / 2 - 0.2);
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
  assert.ok(DEVICE_CATEGORIES.includes("microphone"));
  assert.ok(DEVICE_CATEGORIES.includes("camera"));
  assert.ok(DEVICE_CATEGORIES.includes("stage_box"));
  assert.ok(DEVICE_CATEGORIES.includes("video_switcher"));
  assert.equal(DEVICE_CATEGORIES.includes("source"), false);
  assert.equal(DEVICE_CATEGORIES.includes("streaming"), false);
  assert.deepEqual(getDeviceCategories(setup), DEVICE_CATEGORIES);
  assert.equal(getDeviceCategoryLabel("computer"), "Computer / PC");
  assert.equal(getDeviceCategoryLabel("microphone"), "Microphone / Stage Input");
  assert.equal(getDeviceCategoryLabel("stage_box"), "Stage Box (I/O)");
  assert.equal(getDeviceCategoryLabel("video_switcher"), "Video Switcher");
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
  assert.equal(renamed.setup.devices.find((device) => device.id === "stage_box").category, "io_box");
  assert.equal(getDeviceCategories(renamed.setup).includes("stage_box"), false);
  assert.ok(getDeviceCategories(renamed.setup).includes("io_box"));
  assert.deepEqual(validateSetupData(renamed.setup, schema), []);
  assert.throws(() => renameDeviceCategory(renamed.setup, "io_box", "mixer"), /already exists/);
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
  assert.equal(withRename.devices.find((device) => device.id === "yamaha_tf1").zone, "Control Booth");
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
  assert.equal(lanes.get("sanctuary_tvs"), "video");
  assert.equal(lanes.get("sanctuary_lan"), "stream");
  assert.equal(lanes.get("obs_pc"), "stream");
  assert.equal(lanes.get("obs_studio"), "stream");
  assert.equal(lanes.get("youtube_studio"), "stream");
  assert.equal(lanes.get("stage_mics"), "audio");
  assert.equal(lanes.get("stage_box"), "audio");
  assert.equal(lanes.get("yamaha_tf1"), "audio");
  assert.equal(lanes.get("main_speakers"), "audio");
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
  const transposed = Object.fromEntries(
    Object.entries(logicalLayout.positions).map(([id, position]) => [id, { x: position.y, y: position.x }])
  );
  assertNoOverlaps(transposed, "committed top-to-bottom");
  assertNoOverlaps(createLogicalPositions(entities, setup.connections, "left-to-right"), "generated left-to-right");
  assertNoOverlaps(createLogicalPositions(entities, setup.connections, "top-to-bottom"), "generated top-to-bottom");
});

test("physical floor plan skips logical, software, Inline, and Cloud devices and keeps all markers non-overlapping", () => {
  const physicalDevices = getPhysicalFloorPlanDevices(setup);
  assert.equal(physicalDevices.some((device) => device.zone === "Inline" || device.zone === "Cloud"), false);
  assert.equal(isPhysicalFloorPlanDevice({ id: "inline_x", zone: "Inline", category: "converter" }), false);
  assert.equal(isPhysicalFloorPlanDevice({ id: "cloud_x", zone: "Cloud", category: "network" }), false);
  assert.equal(isPhysicalFloorPlanDevice({ id: "virt_x", zone: "Stage", category: "computer", logicalOnly: true }), false);
  assert.equal(isPhysicalFloorPlanDevice({ id: "app_x", entityType: "application", zone: "Control Booth" }), false);
  assert.equal(isPhysicalFloorPlanDevice(setup.devices.find((d) => d.id === "stage_box")), true);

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

test("multi-device zone placement arranges compact racks cleanly and avoids overlaps in large zones", () => {
  const layout = structuredClone(physicalLayout);
  const resolved = resolvePhysicalLayout(layout);
  const frontRack = resolved.zones.find((zone) => zone.id === "front_rack");

  // Place 2 more devices into compact 4x4 Front Rack (4 devices total) -> tidy 2x2 inside border with zero overlap
  const rackUpdates = computeZoneDevicePlacements(resolved, "front_rack", ["stage_box", "stage_laptop"]);
  assert.equal(Object.keys(rackUpdates).length, 4);
  const rackRadius = getZoneMarkerRadius(frontRack, 4);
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
  const stageUpdates = computeZoneDevicePlacements(resolved, "stage", ["stage_box", "sanctuary_lan"]);
  assert.deepEqual(Object.keys(stageUpdates).sort(), ["sanctuary_lan", "stage_box"]);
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
  const clickOverlap = computeZoneDevicePlacements(resolved, "stage", ["stage_box"], {
    preferredPoint: { x: laptopPos.x, y: laptopPos.y }
  });
  assert.ok(
    Math.hypot(clickOverlap.stage_box.x - laptopPos.x, clickOverlap.stage_box.y - laptopPos.y) >= 1.5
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

  // Committed layout backfills all 6 Sanctuary TVs individually while keeping 1 grouped device in setup
  const initialResolved = resolvePhysicalLayout(layout);
  const committedTvs = initialResolved.placementsByDeviceId.get("sanctuary_tvs") ?? [];
  assert.equal(committedTvs.length, 6);
  assert.ok(committedTvs.every((p) => typeof p.label === "string" && p.label.trim().length > 0));
  assert.equal(createPlacementId(layout.placements, "sanctuary_tvs"), "sanctuary_tvs_7");

  // Uncounted group (stage_speakers) can span Stage and Rear Foyer simultaneously
  const foyerSpeakerId = createPlacementId(layout.placements, "stage_speakers");
  assert.equal(foyerSpeakerId, "stage_speakers_2");
  applyZonePlacementUpdates(
    layout,
    computeZoneDevicePlacements(initialResolved, "rear_foyer", [foyerSpeakerId], {
      preferredPoint: { x: -10, y: 0 }
    }),
    { [foyerSpeakerId]: { deviceId: "stage_speakers", label: "Foyer" } }
  );

  // Adding another speaker unit in Seating works cleanly with custom label
  const spk2Id = createPlacementId(layout.placements, "main_speakers");
  assert.equal(spk2Id, "main_speakers_2");
  applyZonePlacementUpdates(
    layout,
    computeZoneDevicePlacements(resolvePhysicalLayout(layout), "seating", [spk2Id], {
      preferredPoint: { x: -18, y: 0 }
    }),
    { [spk2Id]: { deviceId: "main_speakers", label: "Main Left" } }
  );

  const resolved = resolvePhysicalLayout(layout);
  assert.equal(resolved.placementsByDeviceId.get("main_speakers").length, 2);
  assert.equal(resolved.placementsById.get("main_speakers_2").label, "Main Left");
  assert.equal(resolved.placementsByDeviceId.get("stage_speakers").length, 2);
  assert.deepEqual(
    resolved.placementsByDeviceId.get("stage_speakers").map((p) => p.parentId).sort(),
    ["rear_foyer", "stage"]
  );

  // Duplicate placement IDs are rejected
  const dupIdLayout = structuredClone(layout);
  dupIdLayout.placements.push({ ...dupIdLayout.placements[0] });
  assert.throws(() => resolvePhysicalLayout(dupIdLayout), /duplicate placement ID/);

  // Renaming a multi-placed grouped device updates ALL 6 of its placement records atomically
  const renamed = renameDeviceId(setup, logicalLayout.positions, layout, "sanctuary_tvs", "auditorium_tvs");
  assert.equal(renamed.physicalLayout.placements.filter((p) => p.deviceId === "auditorium_tvs").length, 6);
  assert.equal(renamed.physicalLayout.placements.some((p) => p.deviceId === "sanctuary_tvs"), false);
  assert.equal(renamed.physicalLayout.placements.find((p) => p.id === "sanctuary_tvs_1").label, "Front Left");
  assert.doesNotThrow(() => resolvePhysicalLayout(renamed.physicalLayout));
});

test("device duplication copies metadata and ports with smart numbering without copying connections", () => {
  // Copy existing unnumbered device -> "(Copy)" suffix and unique ID
  const dupAmp = createDuplicateDeviceDraft(setup, "main_amp");
  assert.equal(dupAmp.id, "main_amp_2");
  assert.equal(dupAmp.name, "Main Amplifier (Front Rack) (Copy)");
  assert.equal(dupAmp.category, "amplifier");
  assert.equal(dupAmp.zone, "Front Rack");
  assert.deepEqual(dupAmp.ports, setup.devices.find((d) => d.id === "main_amp").ports);

  // Deep copy guarantee: mutating draft ports does not mutate source device
  dupAmp.ports[0].label = "Modified Input";
  assert.notEqual(setup.devices.find((d) => d.id === "main_amp").ports[0].label, "Modified Input");

  // Resulting device validates cleanly and does not clone connections or softwareEndpoints
  const withDup = structuredClone(setup);
  withDup.devices.push(dupAmp);
  assert.deepEqual(validateSetupData(withDup, schema), []);
  assert.equal(withDup.connections.length, setup.connections.length);
  assert.equal(withDup.softwareEndpoints.length, setup.softwareEndpoints.length);

  // Duplicating a "(Copy)" increments to "(Copy 2)" and unique ID
  const dupAmpAgain = createDuplicateDeviceDraft(withDup, "main_amp_2");
  assert.equal(dupAmpAgain.id, "main_amp_3");
  assert.equal(dupAmpAgain.name, "Main Amplifier (Front Rack) (Copy 2)");

  // Smart trailing number increment (e.g., Wireless Mic 1 -> Wireless Mic 2 -> skips taken 2 -> Wireless Mic 3)
  const micSetup = structuredClone(setup);
  micSetup.devices.push({
    id: "wireless_mic_1",
    name: "Wireless Mic 1",
    zone: "Stage",
    category: "microphone",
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
