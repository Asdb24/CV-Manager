import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

// Render the real wrapper with the installed React and Radix implementations.
const sourceUrl = new URL(
  "../packages/ui/src/reference/components/ui/progress.tsx",
  import.meta.url,
);
const compiled = ts.transpileModule(readFileSync(sourceUrl, "utf8"), {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
    esModuleInterop: true,
  },
}).outputText;
const loaded = { exports: {} };
new Function("require", "module", "exports", compiled)(
  createRequire(sourceUrl),
  loaded,
  loaded.exports,
);
const { Progress } = loaded.exports;

function render(props) {
  const html = renderToStaticMarkup(React.createElement(Progress, props));
  const elements = [...html.matchAll(/<div\b([^>]*)>/gu)].map((match) =>
    Object.fromEntries(
      [...match[1].matchAll(/([\w:-]+)="([^"]*)"/gu)].map((attribute) => [
        attribute[1],
        attribute[2],
      ]),
    ),
  );
  assert.equal(elements.length, 2);
  const [root, indicator] = elements;
  assert.equal(root.role, "progressbar");
  assert.equal(root["aria-valuemin"], "0");
  assert.equal(indicator["data-state"], root["data-state"]);
  assert.equal(indicator["data-value"], root["data-value"]);
  assert.equal(indicator["data-max"], root["data-max"]);
  assert.match(
    indicator.class,
    /transition-transform motion-reduce:transition-none/u,
  );
  assert.doesNotMatch(indicator.style, /NaN|Infinity/u);
  return { root, indicator };
}

for (const { name, props, value, max, label, state, offset } of [
  {
    name: "zero remains determinate",
    props: { value: 0 },
    value: 0,
    max: 100,
    label: "0%",
    state: "loading",
    offset: 100,
  },
  {
    name: "50 of the default 100",
    props: { value: 50 },
    value: 50,
    max: 100,
    label: "50%",
    state: "loading",
    offset: 50,
  },
  {
    name: "100 completes the default range",
    props: { value: 100 },
    value: 100,
    max: 100,
    label: "100%",
    state: "complete",
    offset: 0,
  },
  {
    name: "50 of 200 fills one quarter",
    props: { value: 50, max: 200 },
    value: 50,
    max: 200,
    label: "25%",
    state: "loading",
    offset: 75,
  },
  {
    name: "100 of 200 is still loading",
    props: { value: 100, max: 200 },
    value: 100,
    max: 200,
    label: "50%",
    state: "loading",
    offset: 50,
  },
  {
    name: "200 completes the custom range",
    props: { value: 200, max: 200 },
    value: 200,
    max: 200,
    label: "100%",
    state: "complete",
    offset: 0,
  },
  {
    name: "fractional ranges remain proportional",
    props: { value: 0.25, max: 0.5 },
    value: 0.25,
    max: 0.5,
    label: "50%",
    state: "loading",
    offset: 50,
  },
  {
    name: "large finite ranges do not overflow the fill calculation",
    props: { value: Number.MAX_VALUE, max: Number.MAX_VALUE },
    value: Number.MAX_VALUE,
    max: Number.MAX_VALUE,
    label: "100%",
    state: "complete",
    offset: 0,
  },
]) {
  test(name, () => {
    const { root, indicator } = render(props);
    assert.equal(root["aria-valuemax"], String(max));
    assert.equal(root["aria-valuenow"], String(value));
    assert.equal(root["aria-valuetext"], label);
    assert.equal(root["data-state"], state);
    assert.equal(root["data-value"], String(value));
    assert.equal(indicator.style, `transform:translateX(-${offset}%)`);
  });
}

for (const { name, props, max = 100 } of [
  { name: "null", props: { value: null } },
  { name: "omitted value", props: {} },
  {
    name: "null with a custom max",
    props: { value: null, max: 200 },
    max: 200,
  },
  { name: "negative value", props: { value: -1 } },
  { name: "value above default max", props: { value: 101 } },
  { name: "value above custom max", props: { value: 201, max: 200 }, max: 200 },
  { name: "NaN value", props: { value: NaN } },
  { name: "positive infinite value", props: { value: Infinity } },
  { name: "negative infinite value", props: { value: -Infinity } },
  { name: "infinite value and max", props: { value: Infinity, max: Infinity } },
]) {
  test(`${name} remains indeterminate without an invalid fill`, () => {
    const { root, indicator } = render(props);
    assert.equal(root["aria-valuemax"], String(max));
    assert.equal(root["aria-valuenow"], undefined);
    assert.equal(root["aria-valuetext"], undefined);
    assert.equal(root["data-value"], undefined);
    assert.equal(root["data-state"], "indeterminate");
    assert.equal(indicator.style, "transform:translateX(-100%)");
  });
}

for (const max of [0, -1, NaN, Infinity, -Infinity]) {
  test(`nonpositive or nonfinite max ${String(max)} falls back to 100`, () => {
    const { root, indicator } = render({ value: 50, max });
    assert.equal(root["aria-valuemax"], "100");
    assert.equal(root["aria-valuenow"], "50");
    assert.equal(root["aria-valuetext"], "50%");
    assert.equal(root["data-state"], "loading");
    assert.equal(indicator.style, "transform:translateX(-50%)");
  });
}

test("the existing Radix value-label callback and root props still work", () => {
  const calls = [];
  const { root } = render({
    value: 50,
    max: 200,
    id: "upload-progress",
    "aria-label": "Upload",
    getValueLabel(value, max) {
      calls.push([value, max]);
      return `${value} / ${max}`;
    },
  });
  assert.deepEqual(calls, [[50, 200]]);
  assert.equal(root["aria-valuetext"], "50 / 200");
  assert.equal(root.id, "upload-progress");
  assert.equal(root["aria-label"], "Upload");
});
