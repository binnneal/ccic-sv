import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { applyDeviceBatchEdit, renameDeviceId } from "../src/configuration-editing.js";
import {
  createLogicalPositions,
  getLogicalLoopConnectionIds,
  getLogicalCanvas,
  logicalCanvas,
  resolvePhysicalLayout,
  validateLogicalLayout
} from "../src/layouts.js";
import { validateSetupData } from "../src/validation-core.js";
import { getLogicalEntities } from "../src/configuration-model.js";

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

test("SDI-only Blackmagic routes ProPresenter through conversion and Magewell NDI to the Streaming PC", () => {
  const switcher = setup.devices.find((device) => device.id === "blackmagic_switcher");
  const streamingPc = setup.devices.find((device) => device.id === "obs_pc");
  const obs = setup.softwareEndpoints.find((endpoint) => endpoint.id === "obs_studio");
  const routes = new Set(setup.connections.map(({ from, to }) => `${from} -> ${to}`));
  assert.ok(switcher.ports.filter((port) => port.direction === "input").every((port) => port.protocol === "SDI"));
  assert.equal(switcher.ports.some((port) => port.id === "hdmi_out"), false);
  assert.ok(routes.has("sdi_conv_front.sdi_out -> blackmagic_switcher.in_stage"));
  assert.ok(routes.has("propresenter_app.hdmi_out -> propresenter_sdi_conv.hdmi_in"));
  assert.ok(routes.has("propresenter_sdi_conv.sdi_out -> blackmagic_switcher.in_slides"));
  assert.ok(routes.has("blackmagic_switcher.sdi_out -> sdi_hdmi_magewell_conv.sdi_in"));
  assert.ok(routes.has("sdi_hdmi_magewell_conv.hdmi_out -> ndi_encoder.hdmi_in"));
  assert.ok(routes.has("ndi_encoder.ndi_out -> sanctuary_lan.ndi_in"));
  assert.ok(routes.has("sanctuary_lan.ndi_obs_out -> obs_pc.ndi_in"));
  assert.ok(streamingPc.ports.some((port) => port.id === "ndi_in" && port.protocol === "IP (NDI Video)"));
  assert.equal(obs.ports.find((port) => port.id === "ndi_in").hostPortId, "ndi_in");
  assert.equal(setup.connections.some((connection) => connection.to === "sdi_conv_back.sdi_in"), false);
});

test("Streaming PC feeds TF1 CH 1/2 over USB while the Stage Laptop remains video-only", () => {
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
  assert.equal(stageBox.category, "stagebox");
  assert.ok(stageBox.notes.includes("Yamaha Tio1608-D"));
  assert.ok(setup.connections.some((connection) =>
    connection.from === "stage_box.dante_primary" &&
    connection.to === "sanctuary_lan.dante_primary"
  ));
  assert.ok(setup.ingestionMetadata.pendingConfirmations.some((item) => item.includes("exact channel patch")));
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

test("converter logical locations are inline while physical zones remain available", () => {
  const entities = getLogicalEntities(setup);
  const converter = entities.find((entity) => entity.id === "ndi_encoder");
  const physicalDevice = setup.devices.find((device) => device.id === "ndi_encoder");
  assert.equal(converter.logicalLocation, "Inline");
  assert.equal(converter.zone, physicalDevice.zone);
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
  assert.deepEqual(result.physicalLayout.placements.stage_laptop_renamed, physicalLayout.placements.stage_laptop);
  assert.equal(Object.hasOwn(result.physicalLayout.placements, "stage_laptop"), false);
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
  assert.throws(() => applyDeviceBatchEdit(setup, ["stage_laptop"], {}), /Choose a device type or location/);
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

test("physical regions cannot extend beyond their parent", () => {
  const invalidLayout = structuredClone(physicalLayout);
  invalidLayout.regions.find((region) => region.id === "stage").x = 30;
  assert.throws(() => resolvePhysicalLayout(invalidLayout), /extends outside its parent/);
});

test("nested regions resolve centers relative to their parent and require positive dimensions", () => {
  const nestedLayout = structuredClone(physicalLayout);
  nestedLayout.regions.push({
    id: "camera_platform",
    label: "Camera platform",
    parentId: "seating",
    x: 4,
    y: 3,
    width: 6,
    height: 4
  });
  const resolved = resolvePhysicalLayout(nestedLayout);
  const parent = resolved.regions.find((region) => region.id === "seating");
  const child = resolved.regions.find((region) => region.id === "camera_platform");
  assert.deepEqual(child.center, { x: parent.center.x + 4, y: parent.center.y + 3 });

  nestedLayout.regions.at(-1).width = 0;
  assert.throws(() => resolvePhysicalLayout(nestedLayout), /positive width and height/);
});
