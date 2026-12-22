import assert from "node:assert/strict";
import test from "node:test";
import { loadTsxModule } from "./helpers/react-harness.mjs";

const { outcomeUnknown, RetryKey } = loadTsxModule(
  "packages/api-client/src/retry.ts",
);

test("only an answer that proves nothing was stored settles a command", () => {
  for (const status of [0, 408, 429, 500, 502, 503, 504])
    assert.equal(outcomeUnknown(status), true, String(status));
  for (const status of [400, 401, 403, 404, 409, 413, 422])
    assert.equal(outcomeUnknown(status), false, String(status));
});

test("a retry key belongs to one content until it is settled", () => {
  const retry = new RetryKey();
  const first = retry.for({ level: 3 });
  assert.equal(retry.for({ level: 3 }), first);
  const changed = retry.for({ level: 4 });
  assert.notEqual(changed, first);
  retry.settle();
  assert.notEqual(retry.for({ level: 4 }), changed);
});
