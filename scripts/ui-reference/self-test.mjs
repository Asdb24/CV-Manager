// Tool-logic checks only. These do not establish UI/browser/API acceptance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareRgba } from "./pixels.mjs";
import { recipes, validateManifest, prepareReferenceState } from "./states.mjs";

const image = (width, height, values) => ({
  width,
  height,
  data: new Uint8ClampedArray(values),
});
test("exact RGBA equality accepts only identical dimensions/channels", () => {
  const value = image(1, 1, [10, 20, 30, 255]);
  const result = compareRgba(value, value);
  assert.equal(result.exactMatch, true);
  assert.equal(result.differentPixels, 0);
  assert.equal(result.differenceBounds, null);
  assert.deepEqual([...result.diff], [255, 255, 255, 255]);
});
test("one changed RGB channel remains a mismatch with no tolerance", () => {
  const result = compareRgba(
    image(2, 1, [1, 2, 3, 255, 4, 5, 6, 255]),
    image(2, 1, [1, 2, 3, 255, 4, 5, 7, 255]),
  );
  assert.equal(result.exactMatch, false);
  assert.equal(result.differentPixels, 1);
  assert.equal(result.overlappingDifferentPixels, 1);
  assert.deepEqual(result.differenceBounds, {
    left: 1,
    top: 0,
    right: 1,
    bottom: 0,
  });
});
test("alpha differences are counted even when RGB is identical", () => {
  const result = compareRgba(
    image(1, 1, [10, 20, 30, 254]),
    image(1, 1, [10, 20, 30, 255]),
  );
  assert.equal(result.differentPixels, 1);
  assert.deepEqual([...result.diff], [255, 0, 0, 255]);
});
test("dimension changes count every missing pixel and cannot pass", () => {
  const result = compareRgba(
    image(1, 1, [0, 0, 0, 255]),
    image(2, 1, [0, 0, 0, 255, 0, 0, 0, 255]),
  );
  assert.equal(result.dimensionsMatch, false);
  assert.equal(result.exactMatch, false);
  assert.equal(result.missingPixels, 1);
  assert.deepEqual([...result.diff.slice(4)], [255, 0, 255, 255]);
});
test("crossed image extents do not count an area outside both images", () => {
  const result = compareRgba(
    image(2, 1, [0, 0, 0, 255, 0, 0, 0, 255]),
    image(1, 2, [0, 0, 0, 255, 0, 0, 0, 255]),
  );
  assert.equal(result.differentPixels, 2);
  assert.equal(result.missingPixels, 2);
  assert.deepEqual([...result.diff.slice(12)], [235, 235, 235, 255]);
});
test("invalid/truncated RGBA image cannot be compared", () => {
  assert.throws(
    () => compareRgba(image(2, 1, [0, 0, 0, 255]), image(1, 1, [0, 0, 0, 255])),
    /INVALID_RGBA_IMAGE/,
  );
});
const manifest = () => ({
  snapshotDate: "2026-10-31",
  browser: "156.0.8078.4",
  locale: "vi-VN",
  colorScheme: "light",
  reducedMotion: "reduce",
  entries: recipes.map((row) => ({
    file: row.file,
    viewport: row.viewport,
    dpr: 1,
  })),
});
test("all64 recipes are distinct and match the exact image order", () => {
  assert.equal(recipes.length, 64);
  assert.equal(new Set(recipes.map((row) => row.file)).size, 64);
  assert.equal(validateManifest(manifest()), recipes);
  assert.deepEqual(
    Object.fromEntries(
      ["software", "website", "software-mobile", "website-mobile"].map(
        (group) => [
          group,
          recipes.filter((row) => row.file.split("/")[0] === group).length,
        ],
      ),
    ),
    { software: 36, website: 12, "software-mobile": 12, "website-mobile": 4 },
  );
});
test("missing/reordered/duplicate images and renderer mismatch are refused", () => {
  for (const mutate of [
    (value) => value.entries.pop(),
    (value) => value.entries.reverse(),
    (value) => {
      value.entries[1] = value.entries[0];
    },
    (value) => {
      value.browser = "155.0.0.0";
    },
    (value) => {
      value.entries[0].dpr = 2;
    },
  ]) {
    const value = manifest();
    mutate(value);
    assert.throws(() => validateManifest(value));
  }
});
test("state histories retain non-default rights, criterion and receipt transitions", () => {
  const find = (file) => recipes.find((row) => row.file === file);
  assert.equal(
    find("software/dialog-edit.png").steps.some(
      (step) => step.op === "cssClick" && step.index === 1,
    ),
    true,
  );
  assert.equal(find("software/dialog-assign.png").start_hash, "settings");
  assert.equal(
    find("software/review-offline-expired.png").steps.some(
      (step) => step.value === "expired",
    ),
    true,
  );
  assert.equal(find("software/review-keyboard-focus.png").keep_focus, true);
  assert.equal(
    find("website/receipt-after-application.png").start_hash,
    "apply",
  );
  assert.equal(
    find("website/receipt-after-application.png").steps.at(-1).name,
    "Xem biên nhận mẫu",
  );
  const operations = new Set([
    "nav",
    "click",
    "focus",
    "fill",
    "select",
    "check",
    "cssClick",
    "cssCheck",
    "key",
    "file",
  ]);
  assert.equal(
    recipes.every((row) => row.steps.every((step) => operations.has(step.op))),
    true,
  );
});

test("producer boundaries preserve page history and inherit only the immediately prior state", () => {
  for (const [index, recipe] of recipes.entries()) {
    assert.equal(typeof recipe.producer.navigate, "boolean");
    if (!recipe.producer.navigate)
      assert.equal(recipe.producer.previous_file, recipes[index - 1].file);
  }
  assert.equal(recipes[18].producer.navigate, true);
  assert.equal(recipes[19].producer.navigate, false);
  assert.equal(recipes[20].producer.navigate, true);
  assert.equal(recipes[22].producer.navigate, false);
  assert.deepEqual(
    recipes[22].producer.steps.map((step) => step.op),
    ["nav", "click", "click"],
  );
  assert.equal(recipes[47].producer.navigate, false);
  assert.equal(recipes[48].producer.navigate, true);
});

test("nested select label recipes use producer partial label matching only where needed", () => {
  const labels = new Set(["Vai trò mẫu", "Trạng thái kết nối"]);
  const steps = recipes
    .flatMap((recipe) => recipe.producer.steps)
    .filter((step) => labels.has(step.label));
  assert.equal(steps.length, 3);
  assert.equal(
    steps.every((step) => step.exact === false),
    true,
  );
  assert.equal(recipes[18].steps[0].label, "Chọn hồ sơ đánh giá");
  assert.equal(recipes[18].steps[0].exact, undefined);
});

test("all64 producer recipes dispatch44 resets and20 continuations with source-matched labels", async () => {
  const calls = [];
  let sequence = 0;
  const locator = (kind, name, options) => ({
    waitFor: async () => {},
    click: async () =>
      calls.push({ kind, name, options, sequence, action: "click" }),
    focus: async () => {},
    fill: async () => {},
    setChecked: async () => {},
    setInputFiles: async () => {},
    selectOption: async (value) => calls.push({ kind, name, options, value }),
    nth: () => locator(kind, name, options),
    getByRole: (role, value) => locator(role, value.name, value),
  });
  const page = {
    goto: async (url) => calls.push({ kind: "goto", url }),
    reload: async () => calls.push({ kind: "reload" }),
    evaluate: async () => {},
    locator: (selector) => locator("css", selector),
    getByRole: (role, options = {}) => locator(role, options.name, options),
    getByLabel: (name, options) => locator("label", name, options),
    keyboard: { press: async () => {} },
  };
  // Non-network sentinels verify URL construction only; no service is contacted.
  const origins = {
    software: "https://software.invalid/base/",
    website: "https://website.invalid/web.html",
  };
  for (const recipe of recipes) {
    sequence += 1;
    await prepareReferenceState(page, recipe, origins, { producer: true });
  }
  assert.equal(calls.filter((call) => call.kind === "goto").length, 44);
  assert.equal(calls.filter((call) => call.kind === "reload").length, 44);
  assert.deepEqual(
    calls
      .filter((call) => call.kind === "label" && call.options.exact === false)
      .map((call) => [call.name, call.value]),
    [
      ["Vai trò mẫu", "admin"],
      ["Trạng thái kết nối", "expired"],
      ["Trạng thái kết nối", "offline"],
    ],
  );
  assert.equal(
    calls.find((call) => call.kind === "goto").url,
    "https://software.invalid/base/#login",
  );
  assert.equal(
    calls.find(
      (call) => call.kind === "goto" && call.url.includes("website.invalid"),
    ).url,
    "https://website.invalid/web.html#jobs",
  );
  assert.equal(
    calls
      .filter(
        (call) => call.kind === "label" && call.name === "Chọn hồ sơ đánh giá",
      )
      .every((call) => call.options.exact === true),
    true,
  );
  assert.deepEqual(
    calls
      .filter(
        (call) =>
          call.action === "click" &&
          call.kind === "button" &&
          [23, 24, 25].includes(call.sequence) &&
          ["Ứng viên", "Đánh giá hồ sơ"].includes(call.name),
      )
      .map((call) => ({
        sequence: call.sequence,
        name: call.name,
        exact: call.options.exact,
      })),
    [
      { sequence: 23, name: "Ứng viên", exact: true },
      { sequence: 24, name: "Đánh giá hồ sơ", exact: false },
      { sequence: 25, name: "Đánh giá hồ sơ", exact: false },
    ],
  );
});

test("nav dispatch defaults to producer partial matching and honors explicit exact flags", async () => {
  for (const [flags, expected] of [
    [{}, false],
    [{ exact: false }, false],
    [{ exact: true }, true],
  ]) {
    const calls = [];
    const page = {
      getByRole: (role, options) => {
        assert.equal(role, "navigation");
        assert.equal(options.name, "Điều hướng phần mềm");
        return {
          getByRole: (childRole, childOptions) => {
            calls.push({ role: childRole, ...childOptions });
            return { click: async () => {} };
          },
        };
      },
      evaluate: async () => {},
    };
    await prepareReferenceState(
      page,
      {
        ...recipes[23],
        producer: {
          navigate: false,
          steps: [{ op: "nav", name: "Đánh giá hồ sơ", ...flags }],
        },
      },
      {},
      { producer: true },
    );
    assert.deepEqual(calls, [
      { role: "button", name: "Đánh giá hồ sơ", exact: expected },
    ]);
  }
});
