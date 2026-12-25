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
    .replace(/^export /gmu, "");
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
  (node) => ts.isFunctionDeclaration(node) && node.name?.text === "parseRoute",
);
// parseRoute reads the comparison deep link with the comparison's own parser.
const compareParser = declaration(
  "apps/desktop/src/compare/model.ts",
  (node) =>
    (ts.isFunctionDeclaration(node) &&
      ["decode", "parseCompareTarget"].includes(node.name?.text ?? "")) ||
    (ts.isVariableStatement(node) &&
      node.declarationList.declarations.some(
        (value) => value.name.getText() === "MAX_COMPARED",
      )),
);
assert(
  labels && parser && compareParser,
  "Actual route definitions must remain discoverable",
);
const context = vm.createContext({});
vm.runInContext(
  ts.transpileModule(
    `${labels}\n${compareParser}\n${parser}\nglobalThis.read = parseRoute; globalThis.labels = staffLabels;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText,
  context,
);
const { read } = context;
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
test("comparison links keep the position and two to four applications", () => {
  // Values come from the vm realm: compare them as plain data.
  const compare = (hash) => JSON.parse(JSON.stringify(read(hash).compare));
  // The old bare link still opens the page, with nothing chosen yet.
  assert.deepEqual(compare("#compare"), {
    positionId: null,
    applicationIds: [],
  });
  assert.equal(read("#compare").page, "compare");
  const value = read("#compare/vi%20tri/a,b,a,c,d,e");
  assert.equal(value.page, "compare");
  assert.deepEqual(compare("#compare/vi%20tri/a,b,a,c,d,e"), {
    positionId: "vi tri",
    applicationIds: ["a", "b", "c", "d"],
  });
  assert.equal(value.applicationId, null);
  // Other pages never carry a comparison.
  assert.deepEqual(compare("#review/a").applicationIds, []);
});
test("a review link may carry the run it came from", () => {
  const withRun = read("#review/a%20b/r1");
  assert.equal(withRun.page, "review");
  assert.equal(withRun.applicationId, "a b");
  assert.equal(withRun.reviewRunId, "r1");
  assert.equal(withRun.runId, null);

  const plain = read("#review/a");
  assert.equal(plain.page, "review");
  assert.equal(plain.applicationId, "a");
  assert.equal(plain.reviewRunId, null);
  assert.equal(plain.runId, null);

  const malformedRun = read("#review/a/%E0%A4%A");
  assert.equal(malformedRun.page, "review");
  assert.equal(malformedRun.applicationId, "a");
  assert.equal(malformedRun.reviewRunId, null);
  assert.equal(malformedRun.runId, null);

  const screening = read("#screening/r1");
  assert.equal(screening.page, "screening");
  assert.equal(screening.runId, "r1");
  assert.equal(screening.reviewRunId, null);
});
test("support chat deep links decode thread id and guard malformed escaping", () => {
  assert.deepEqual(read("#support").page, "support");
  assert.equal(read("#support").supportThreadId, null);
  const target = read("#support/user-abc%2F1");
  assert.equal(target.page, "support");
  assert.equal(target.supportThreadId, "user-abc/1");
  const malformed = read("#support/%E0%A4%A");
  assert.equal(malformed.page, "support");
  assert.equal(malformed.supportThreadId, null);
  assert.equal(read("#announcements").page, "announcements");
  for (const h of [
    "#overview/ignored",
    "#companies/c-1",
    "#candidates/cand-1",
    "#review/app-1",
    "#announcements/ann-1",
  ]) {
    assert.equal(read(h).supportThreadId, null);
  }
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

test("AppShell reuses StaffFrame StaffRoute, staffLabels, and skipToContent without re-declaring routes", () => {
  const typesSource = readFileSync(
    new URL(
      "../packages/ui/src/components/app-shell/types.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const shellSource = readFileSync(
    new URL("../packages/ui/src/components/AppShell.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    typesSource,
    /import type \{ StaffRoute \} from "\.\.\/\.\.\/reference\/StaffFrame"/u,
    "app-shell/types.ts must import StaffRoute from StaffFrame.tsx",
  );
  assert.doesNotMatch(
    typesSource,
    /\btype\s+StaffRoute\s*=/u,
    "app-shell/types.ts must not re-declare StaffRoute",
  );
  assert.doesNotMatch(
    shellSource,
    /operations-staff/u,
    "AppShell.tsx must not reference removed operations-staff route",
  );
  assert.match(
    shellSource,
    /export const STAFF_NAV_LABELS: Record<StaffRoute, string> = staffLabels;/u,
    "AppShell.tsx must bind STAFF_NAV_LABELS directly to staffLabels",
  );
  assert.match(
    shellSource,
    /import \{ skipToContent \} from "\.\.\/reference\/skip-to-content"/u,
    "AppShell.tsx must reuse skipToContent",
  );
  assert.match(
    shellSource,
    /onClick=\{skipToContent\}/u,
    "AppShell.tsx skip link must call skipToContent",
  );
});
