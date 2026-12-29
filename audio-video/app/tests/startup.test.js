import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("app starts only after every top-level constant is initialized", () => {
  const source = readFileSync(new URL("../src/main.js", import.meta.url), "utf8").trimEnd();
  assert.equal(source.match(/^initializeApp\(\);$/gm)?.length, 1);
  assert.ok(source.endsWith("\ninitializeApp();"), "initializeApp() must be the last statement in main.js");
});
