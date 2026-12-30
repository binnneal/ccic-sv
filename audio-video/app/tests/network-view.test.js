import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { getLogicalEntities } from "../src/configuration-model.js";
import { buildNetworkModel, getNetworkPoints, networkSceneMarkup, validateNetworkLayout } from "../src/network-view.js";

const readConfig = async (name) => JSON.parse(await readFile(new URL(`../../configuration/${name}`, import.meta.url), "utf8"));
const setup = await readConfig("ccic-sv-setup.json");
const layout = await readConfig("network-layout.json");
const entityById = new Map(getLogicalEntities(setup).map((entity) => [entity.id, entity]));
const modelFor = (...traffic) => buildNetworkModel(layout, entityById, new Set(traffic));

test("network layout is valid and takes device names from the Device list", () => {
  assert.deepEqual(validateNetworkLayout(layout, setup), []);
  const { nodesById } = modelFor("dante", "ndi", "mgmt");
  assert.equal(nodesById.get("yamaha_tf1").name, setup.devices.find((device) => device.id === "yamaha_tf1").name);
  assert.equal(nodesById.get("church_gateway").entityId, undefined);
});

test("network layout agrees with the Logical view about what crosses the switch", () => {
  const hostOf = (endpoint) => {
    const id = endpoint.split(".")[0];
    return setup.softwareEndpoints.find((item) => item.id === id)?.hostDeviceId ?? id;
  };
  const { allLinks } = modelFor("dante", "ndi", "mgmt");
  const reachesSwitch = (deviceId, traffic) => allLinks.some((link) =>
    link.kind === "switch" && link.toNode.id === deviceId && link.traffic.includes(traffic)
  );
  const routed = setup.connections.filter((connection) => connection.viaDeviceId === "sanctuary_lan");
  assert.ok(routed.length > 0);
  for (const connection of routed) {
    const traffic = connection.protocol.includes("Dante") ? "dante" : "ndi";
    assert.ok(reachesSwitch(hostOf(connection.from), traffic), `${connection.id} source should reach the switch`);
    assert.ok(reachesSwitch(hostOf(connection.to), traffic), `${connection.id} destination should reach the switch`);
  }
});

test("traffic filters hide unrelated devices and keep unconfirmed cables with their devices", () => {
  const names = (model) => model.links.map((link) => link.id).sort();
  assert.equal(modelFor("dante", "ndi", "mgmt").links.length, 7);
  assert.deepEqual(names(modelFor("dante")), ["n_obs_sw", "n_tf1_obs_direct", "n_tf1_sw", "n_tio_sw"]);
  assert.deepEqual(names(modelFor("ndi")), ["n_obs_sw", "n_pp_sw"]);
  assert.equal(modelFor().nodes.length, 0);
});

test("shared cables draw one line per traffic type, and every item has a comment point", () => {
  const model = modelFor("dante", "ndi", "mgmt");
  const markup = networkSceneMarkup({ layout, model });
  const obsCable = markup.slice(markup.indexOf('data-net-link="n_obs_sw"')).split("</g>")[0];
  assert.equal((obsCable.match(/class="wire /g) ?? []).length, 3);
  const points = getNetworkPoints(layout, entityById);
  assert.equal(points.size, layout.nodes.length + layout.links.length);
  assert.ok([...points.values()].every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
});

test("network validation rejects unknown entities, broken endpoints, and IP addresses", () => {
  const bad = structuredClone(layout);
  bad.nodes[2].entityId = "ghost_switch";
  bad.nodes[2].notes = "Static address 192.168.1.10";
  bad.links[0].to = "missing.port";
  const errors = validateNetworkLayout(bad, setup).join("\n");
  assert.match(errors, /unknown entity "ghost_switch"/);
  assert.match(errors, /unknown endpoint "missing\.port"/);
  assert.match(errors, /IPv4 address detected/);
});
