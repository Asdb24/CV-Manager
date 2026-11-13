import assert from "node:assert/strict";
import {
  readPresentation,
  readExampleState,
  readPreviewProfile,
} from "../packages/ui/src/presentation.ts";

assert.deepEqual(readPresentation({ theme: "light", density: "comfortable" }), {
  theme: "light",
  density: "comfortable",
});
assert.deepEqual(readPresentation({ theme: "dark", density: "compact" }), {
  theme: "dark",
  density: "compact",
});
for (const invalid of [
  undefined,
  null,
  [],
  {},
  { theme: "light" },
  { density: "compact" },
  { theme: "unknown", density: "comfortable" },
  { theme: "dark", density: "unsafe" },
  { theme: "dark", density: "compact", realm: "server" },
])
  assert.throws(() => readPresentation(invalid));
assert.equal(readExampleState("denied"), "denied");
assert.equal(readExampleState("conflict"), "conflict");
assert.equal(readPreviewProfile("development"), "development");
assert.equal(readPreviewProfile("test"), "test");
assert.equal(readPreviewProfile("server"), "server");
for (const invalid of [undefined, "", "standalone", "connected", "unsafe"])
  assert.throws(() => readPreviewProfile(invalid));
for (const invalid of [undefined, null, "forged", {}, 1])
  assert.throws(() => readExampleState(invalid));
console.log(
  "DESIGN_PRESENTATION_CONFIG: PASS; two valid profiles, missing/invalid/extra choices rejected",
);
