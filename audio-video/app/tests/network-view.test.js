import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { getNetworkTrafficSummary, validateNetworkLayout } from "../src/network-view.js";

const setup = JSON.parse(await readFile(new URL("../../configuration/ccic-sv-setup.json", import.meta.url), "utf8"));
const networkLayout = JSON.parse(await readFile(new URL("../../configuration/network-layout.json", import.meta.url), "utf8"));

test("provisional network-layout.json validates against setup entities and omits IPv4 addresses", () => {
  assert.deepEqual(validateNetworkLayout(networkLayout, setup), []);
  assert.equal(networkLayout.status, "provisional");

  // Both dual-homed candidates from Danny's note are modeled with 2 ports
  const tf1 = networkLayout.nodes.find((n) => n.id === "yamaha_tf1");
  const obs = networkLayout.nodes.find((n) => n.id === "obs_pc");
  assert.equal(tf1.dualHomed, true);
  assert.equal(tf1.ports.length, 2);
  assert.equal(obs.dualHomed, true);
  assert.equal(obs.ports.length, 2);

  // Tree hierarchy includes Church Network Gateway (external, not in device list)
  const gateway = networkLayout.nodes.find((n) => n.id === "church_gateway");
  assert.ok(gateway);
  assert.equal(gateway.external, true);
  assert.equal(gateway.notInInventory, true);
  assert.equal(gateway.entityId, undefined);
  assert.equal(networkLayout.segments.length, 4);

  // Dual point-to-point Dante links: StageBox <-> TF1 NIC 1 and TF1 NIC 2 <-> OBS NIC 2
  assert.ok(networkLayout.links.some((l) => l.from === "yamaha_tio.dante_primary" && l.to === "yamaha_tf1.nic_1"));
  assert.ok(networkLayout.links.some((l) => l.from === "yamaha_tf1.nic_2" && l.to === "obs_pc.nic_2"));
});

test("network traffic filtering counts visible provisional links accurately", () => {
  const all = getNetworkTrafficSummary(networkLayout, new Set(["dante", "ndi", "mgmt"]));
  assert.equal(all.totalLinks, 6);
  assert.equal(all.provisionalLinks, 6);
  assert.equal(all.verifiedLinks, 0);

  const danteOnly = getNetworkTrafficSummary(networkLayout, new Set(["dante"]));
  assert.equal(danteOnly.totalLinks, 2); // tio-tf1-direct, tf1-obs-direct

  const ndiOnly = getNetworkTrafficSummary(networkLayout, new Set(["ndi"]));
  assert.equal(ndiOnly.totalLinks, 2); // pp-sw, obs-sw

  const mgmtOnly = getNetworkTrafficSummary(networkLayout, new Set(["mgmt"]));
  assert.equal(mgmtOnly.totalLinks, 4); // yt-gw, gw-sw, pp-sw, obs-sw
});

test("validateNetworkLayout rejects unknown entities, broken endpoints, and IPv4 addresses", () => {
  const bad = structuredClone(networkLayout);
  bad.nodes[0].entityId = "ghost_switch";
  bad.links[0].to = "missing.port";
  bad.nodes[0].notes = "Static address 192.168.1.10";
  const errs = validateNetworkLayout(bad, setup);
  assert.ok(errs.some((e) => e.includes('unknown entity "ghost_switch"')));
  assert.ok(errs.some((e) => e.includes('unknown endpoint "missing.port"')));
  assert.ok(errs.some((e) => e.includes("IPv4 address detected")));
});
