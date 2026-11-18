import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

// Exercise the actual source functions, not a copied route implementation.
function declaration(file, predicate) {
  const source = ts.createSourceFile(
    file,
    readFileSync(new URL(`../${file}`, import.meta.url), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  return source.statements
    .filter(predicate)
    .map((node) => node.getText(source))
    .join("\n")
    .replace(/^export /u, "");
}
const labels = declaration(
  "packages/ui/src/reference/StaffFrame.tsx",
  (node) =>
    ts.isVariableStatement(node) &&
    node.declarationList.declarations.some(
      (value) => value.name.getText() === "staffLabels",
    ),
);
const parser = declaration(
  "apps/desktop/src/main.tsx",
  (node) =>
    ts.isFunctionDeclaration(node) &&
    ["parseRoute", "readRoute"].includes(node.name?.text ?? ""),
);
assert(labels && parser, "Actual route definitions must remain discoverable");
const context = vm.createContext({ window: { location: { hash: "" } } });
vm.runInContext(
  ts.transpileModule(
    `${labels}\n${parser}\nglobalThis.read = readRoute; globalThis.labels = staffLabels;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText,
  context,
);
function read(hash) {
  context.window.location.hash = hash;
  return context.read();
}
test("all declared routes and the connection alias remain usable", () => {
  for (const route of Object.keys(context.labels)) {
    assert.equal(read(`#${route}`).page, route);
  }
  assert.equal(read("#connection").page, "settings");
});
test("inherited and unknown route names never enter the render state", () => {
  for (const route of [
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
    "valueOf",
    "prototype",
    "unknown",
    "workspace-main",
    "",
    "%00",
    "Candidates",
  ]) {
    const result = read(`#${route}`);
    assert.equal(result.page, "overview", route);
    assert.equal(typeof context.labels[result.page], "string");
    assert.equal(result.companyId, null);
    assert.equal(result.candidateId, null);
  }
});
test("deep-link IDs stay scoped and malformed escaping stays on the list", () => {
  for (const route of ["companies", "positions", "candidates", "profile"]) {
    const value = read(`#${route}/${encodeURIComponent("Hồ sơ / thử")}`);
    const candidate = route === "candidates" || route === "profile";
    assert.equal(value.companyId, candidate ? null : "Hồ sơ / thử");
    assert.equal(value.candidateId, candidate ? "Hồ sơ / thử" : null);
    const malformed = read(`#${route}/%E0%A4%A`);
    assert.equal(malformed.page, route);
    assert.equal(malformed.companyId, null);
    assert.equal(malformed.candidateId, null);
  }
  assert.equal(read("#reports/ignored").candidateId, null);
  // One source: a selected candidate is always the profile view.
  assert.equal(read("#candidates/synthetic-id").page, "profile");
  assert.equal(read("#candidates").page, "candidates");
});
test("skip link focuses the current main without changing the route", () => {
  const code = declaration(
    "packages/ui/src/reference/skip-to-content.tsx",
    (node) =>
      ts.isFunctionDeclaration(node) && node.name?.text === "skipToContent",
  );
  const sandbox = vm.createContext({});
  vm.runInContext(
    `${ts.transpileModule(code, {}).outputText}\nglobalThis.skip = skipToContent;`,
    sandbox,
  );
  for (const id of ["workspace-main", "public-content"]) {
    const actions = [];
    const target = {
      focus: () => actions.push("focus"),
      scrollIntoView: () => actions.push("scroll"),
    };
    sandbox.skip({
      preventDefault: () => actions.push("prevent"),
      currentTarget: {
        hash: `#${id}`,
        ownerDocument: {
          getElementById: (selected) => (selected === id ? target : null),
        },
      },
    });
    assert.deepEqual(actions, ["prevent", "focus", "scroll"]);
  }
});
