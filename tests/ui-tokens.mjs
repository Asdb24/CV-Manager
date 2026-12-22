import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readRepoFile(relPath) {
  return readFileSync(path.join(ROOT, relPath), "utf8");
}

function stripCssComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//gu, "");
}

function splitTopLevelComma(input) {
  const parts = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < input.length) {
        if (input[i] === "\\") i += 2;
        else if (input[i] === quote) break;
        else i += 1;
      }
      continue;
    }
    if (ch === "(") parenDepth += 1;
    else if (ch === ")") parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      const segment = input.slice(start, i).replace(/\s+/gu, " ").trim();
      if (segment) parts.push(segment);
      start = i + 1;
    }
  }
  const tail = input.slice(start).replace(/\s+/gu, " ").trim();
  if (tail) parts.push(tail);
  return parts;
}

/**
 * Parse top-level CSS rules and nested blocks (such as @media) after stripping
 * comments. Tracks string literals so braces inside data-URI strings are safe.
 */
function parseCssRules(source, atContext = null) {
  const rules = [];
  let i = 0;
  const len = source.length;

  function skipString(quote) {
    i += 1;
    while (i < len) {
      if (source[i] === "\\") {
        i += 2;
        continue;
      }
      if (source[i] === quote) {
        i += 1;
        return;
      }
      i += 1;
    }
  }

  while (i < len) {
    while (i < len && /\s/u.test(source[i])) i += 1;
    if (i >= len) break;

    const preludeStart = i;
    while (i < len && source[i] !== "{" && source[i] !== ";") {
      if (source[i] === '"' || source[i] === "'") skipString(source[i]);
      else i += 1;
    }
    if (i >= len) break;

    const prelude = source.slice(preludeStart, i).replace(/\s+/gu, " ").trim();
    if (source[i] === ";") {
      i += 1;
      continue;
    }

    // Found '{': find its matching '}'.
    i += 1;
    const bodyStart = i;
    let depth = 1;
    while (i < len && depth > 0) {
      if (source[i] === '"' || source[i] === "'") {
        skipString(source[i]);
        continue;
      }
      if (source[i] === "{") depth += 1;
      else if (source[i] === "}") depth -= 1;
      i += 1;
    }
    assert.equal(depth, 0, `Unbalanced braces in CSS rule "${prelude}"`);
    const body = source.slice(bodyStart, i - 1);

    if (prelude.startsWith("@media") || prelude.startsWith("@supports")) {
      const nextContext = atContext ? `${atContext} > ${prelude}` : prelude;
      rules.push(...parseCssRules(body, nextContext));
    } else if (!prelude.startsWith("@")) {
      const selectors = splitTopLevelComma(prelude);
      rules.push({ prelude, selectors, body, atContext });
    }
  }

  return rules;
}

function parseDeclarations(body) {
  const declarations = [];
  let i = 0;
  const len = body.length;

  while (i < len) {
    const start = i;
    while (i < len && body[i] !== ";") {
      if (body[i] === '"' || body[i] === "'") {
        const quote = body[i];
        i += 1;
        while (i < len) {
          if (body[i] === "\\") i += 2;
          else if (body[i] === quote) {
            i += 1;
            break;
          } else i += 1;
        }
      } else {
        i += 1;
      }
    }
    const raw = body.slice(start, i).trim();
    i += 1;
    if (!raw) continue;
    const colon = raw.indexOf(":");
    if (colon < 1) continue;
    const property = raw.slice(0, colon).trim();
    const value = raw
      .slice(colon + 1)
      .replace(/\s+/gu, " ")
      .trim();
    declarations.push({ property, value });
  }

  return declarations;
}

function parseCustomProperties(body) {
  const props = new Map();
  for (const { property, value } of parseDeclarations(body)) {
    if (property.startsWith("--")) props.set(property, value);
  }
  return props;
}

function splitShadowLayers(value) {
  return splitTopLevelComma(value);
}

function resolveVars(value, scopes, seen = new Set()) {
  return value.replace(
    /var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)/gu,
    (full, name, fallback) => {
      if (seen.has(name)) {
        throw new Error(`Circular CSS variable reference: ${name}`);
      }
      for (const scope of scopes) {
        if (scope.has(name)) {
          const nextSeen = new Set(seen);
          nextSeen.add(name);
          return resolveVars(scope.get(name), scopes, nextSeen);
        }
      }
      if (fallback !== undefined) {
        return resolveVars(fallback.trim(), scopes, seen);
      }
      return full;
    },
  );
}

function parseCssColor(raw) {
  const value = raw.trim().toLowerCase();
  const hex3 = /^#([0-9a-f]{3})$/u.exec(value);
  if (hex3) {
    const [r, g, b] = hex3[1];
    return [
      Number.parseInt(r + r, 16),
      Number.parseInt(g + g, 16),
      Number.parseInt(b + b, 16),
    ];
  }
  const hex6 = /^#([0-9a-f]{6})$/u.exec(value);
  if (hex6) {
    const num = Number.parseInt(hex6[1], 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  }
  const rgb =
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/u.exec(
      value,
    );
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  throw new Error(`Unsupported or unresolved CSS color value: "${raw}"`);
}

function relativeLuminance([r, g, b]) {
  const linearize = (channel) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function contrastRatio(colorA, colorB) {
  const lumA = relativeLuminance(parseCssColor(colorA));
  const lumB = relativeLuminance(parseCssColor(colorB));
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function resolveTokenColor(tokenOrColor, scopes) {
  if (tokenOrColor.startsWith("--")) {
    const resolved = resolveVars(`var(${tokenOrColor})`, scopes);
    assert(
      !resolved.includes("var("),
      `Expected token ${tokenOrColor} to resolve to a concrete color, got "${resolved}"`,
    );
    return resolved;
  }
  return tokenOrColor;
}

function assertContrastAtLeast(label, fg, bg, minRatio, scopes) {
  const fgColor = resolveTokenColor(fg, scopes);
  const bgColor = resolveTokenColor(bg, scopes);
  const ratio = contrastRatio(fgColor, bgColor);
  assert(
    ratio >= minRatio,
    `${label}: ${fg} (${fgColor}) on ${bg} (${bgColor}) contrast ${ratio.toFixed(2)}:1 is below ${minRatio}:1`,
  );
}

function extractColorFromShadowLayer(layer) {
  const rgbMatch = /rgba?\([^)]+\)/u.exec(layer);
  if (rgbMatch) return rgbMatch[0];
  const hexMatch = /#[0-9a-fA-F]{3,8}\b/u.exec(layer);
  if (hexMatch) return hexMatch[0];
  return null;
}

function parseShadowLengths(layer) {
  const withoutFunctionsAndColors = layer
    .replace(/\binset\b/gu, " ")
    .replace(/rgba?\([^)]+\)/gu, " ")
    .replace(/hsla?\([^)]+\)/gu, " ")
    .replace(/oklch\([^)]+\)/gu, " ")
    .replace(/#[0-9a-fA-F]{3,8}\b/gu, " ");
  return [
    ...withoutFunctionsAndColors.matchAll(/-?\d+(?:\.\d+)?(?:px|rem|em)?/gu),
  ].map((match) => Number.parseFloat(match[0]));
}

function parsePx(value) {
  const match = /^(\d+(?:\.\d+)?)px$/u.exec(String(value).trim());
  assert(match, `Expected a px token value, got "${value}"`);
  return Number.parseFloat(match[1]);
}

/**
 * Transpile and execute real TS/TSX modules from packages/ui/src using
 * TypeScript's compiler API and the installed React + Fluent UI packages
 * (matching tests/ui-progress.mjs with zero extra npm dependencies).
 */
function loadTsModule(entryAbsPath, cache = new Map()) {
  const normalized = path.resolve(entryAbsPath);
  if (cache.has(normalized)) return cache.get(normalized).exports;

  const moduleUrl = pathToFileURL(normalized);
  const nodeRequire = createRequire(moduleUrl);
  const source = readFileSync(normalized, "utf8");
  const compiled = ts.transpileModule(source, {
    fileName: normalized,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;

  const loaded = { exports: {} };
  cache.set(normalized, loaded);

  function localRequire(specifier) {
    if (specifier.startsWith(".")) {
      const base = path.resolve(path.dirname(normalized), specifier);
      for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        path.join(base, "index.ts"),
        path.join(base, "index.tsx"),
      ]) {
        if (existsSync(candidate)) {
          return loadTsModule(candidate, cache);
        }
      }
    }
    return nodeRequire(specifier);
  }

  new Function("require", "module", "exports", compiled)(
    localRequire,
    loaded,
    loaded.exports,
  );
  return loaded.exports;
}

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

function withMockWindow(mockWindow, fn) {
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    value: mockWindow,
    configurable: true,
    writable: true,
  });
  try {
    return fn();
  } finally {
    if (hadWindow && prevDescriptor) {
      Object.defineProperty(globalThis, "window", prevDescriptor);
    } else {
      delete globalThis.window;
    }
  }
}

const stylesRaw = readRepoFile("packages/ui/src/styles.css");
const tokensRaw = readRepoFile("packages/ui/src/tokens.css");
const designRaw = readRepoFile("packages/ui/src/design.css");
const referenceIndexRaw = readRepoFile("packages/ui/src/reference/index.css");
const referenceTokensRaw = readRepoFile(
  "packages/ui/src/reference/styles/tokens.css",
);
const uiPkg = JSON.parse(readRepoFile("packages/ui/package.json"));

const stylesCss = stripCssComments(stylesRaw);
const tokensCss = stripCssComments(tokensRaw);
const referenceIndexCss = stripCssComments(referenceIndexRaw);
const referenceTokensCss = stripCssComments(referenceTokensRaw);

const stylesRules = parseCssRules(stylesCss);
const tokenRules = parseCssRules(tokensCss);
const referenceIndexRules = parseCssRules(referenceIndexCss);
const referenceTokenRules = parseCssRules(referenceTokensCss);

function findTopLevelTokenRule(predicate, label) {
  const match = tokenRules.find(
    (rule) => rule.atContext === null && predicate(rule),
  );
  assert(match, `Missing top-level CSS block for ${label}`);
  return match;
}

const lightRule = findTopLevelTokenRule(
  (rule) => rule.selectors.includes('html[data-ui="v2"]'),
  'Light mode v2 (html[data-ui="v2"])',
);
const darkRule = findTopLevelTokenRule(
  (rule) => rule.selectors.includes('html[data-ui="v2"].dark'),
  'Dark mode v2 (html[data-ui="v2"].dark)',
);
const highContrastLightRule = findTopLevelTokenRule(
  (rule) => rule.selectors.includes('html[data-ui="v2"].high-contrast'),
  'High contrast light mode v2 (html[data-ui="v2"].high-contrast)',
);
const highContrastDarkRule = findTopLevelTokenRule(
  (rule) => rule.selectors.includes('html[data-ui="v2"].dark.high-contrast'),
  'High contrast dark mode v2 (html[data-ui="v2"].dark.high-contrast)',
);

const lightTokens = parseCustomProperties(lightRule.body);
const darkTokens = parseCustomProperties(darkRule.body);
const highContrastLightTokens = parseCustomProperties(
  highContrastLightRule.body,
);
const highContrastDarkTokens = parseCustomProperties(highContrastDarkRule.body);

const uiModule = loadTsModule(path.join(ROOT, "packages/ui/src/index.tsx"));

test("vendored shadcn-tailwind.css matches SOURCE.json SHA-256 byte-for-byte", () => {
  const expectedPinnedSha =
    "4c371f7a1ff5d219ae2f7ff28bd256b4346fd546fe46fbae22092e57db2f0fae";
  const sourceMeta = JSON.parse(
    readRepoFile("packages/ui/src/reference/vendor/SOURCE.json"),
  );
  assert.equal(
    sourceMeta.sha256,
    expectedPinnedSha,
    "SOURCE.json sha256 must match pinned upstream shadcn-tailwind.css hash",
  );

  const vendoredPath = path.join(
    ROOT,
    "packages/ui/src/reference/vendor/shadcn-tailwind.css",
  );
  assert(existsSync(vendoredPath), "vendored shadcn-tailwind.css must exist");
  const actualSha = createHash("sha256")
    .update(readFileSync(vendoredPath))
    .digest("hex");
  assert.equal(
    actualSha,
    sourceMeta.sha256,
    `vendored shadcn-tailwind.css SHA-256 mismatch: expected ${sourceMeta.sha256}, got ${actualSha}`,
  );
});

test("zero non-opt-in legacy token overrides in tokens.css; origin/main tokens remain untouched", () => {
  const refIndexRoot = referenceIndexRules.find(
    (rule) => rule.atContext === null && rule.selectors.includes(":root"),
  );
  const refIndexDark = referenceIndexRules.find(
    (rule) => rule.atContext === null && rule.selectors.includes(".dark"),
  );
  const refTokensRoot = referenceTokenRules.find(
    (rule) => rule.atContext === null && rule.selectors.includes(":root"),
  );
  assert(refIndexRoot, "reference/index.css must define :root");
  assert(refIndexDark, "reference/index.css must define .dark");
  assert(refTokensRoot, "reference/styles/tokens.css must define :root");

  const refIndexRootProps = parseCustomProperties(refIndexRoot.body);
  const refIndexDarkProps = parseCustomProperties(refIndexDark.body);
  const refTokensRootProps = parseCustomProperties(refTokensRoot.body);

  // Exact origin/main reference token values must remain untouched.
  assert.equal(
    refTokensRootProps.get("--readable-muted"),
    "rgb(69, 69, 91)",
    "reference/styles/tokens.css must keep --readable-muted: rgb(69, 69, 91)",
  );
  assert.equal(
    refIndexRootProps.get("--radius"),
    "1.4rem",
    "reference/index.css must keep --radius: 1.4rem",
  );
  assert.equal(
    refIndexRootProps.get("--primary"),
    "rgb(15, 98, 254)",
    "reference/index.css must keep --primary: rgb(15, 98, 254)",
  );
  assert.equal(
    refTokensRootProps.get("--action-background"),
    "rgb(0, 62, 184)",
    "reference/styles/tokens.css must keep --action-background: rgb(0, 62, 184)",
  );
  assert.equal(
    refTokensRootProps.get("--focus-color"),
    "rgb(0, 62, 184)",
    "reference/styles/tokens.css must keep --focus-color: rgb(0, 62, 184)",
  );
  assert.equal(
    refTokensRootProps.get("--control-border"),
    "rgb(104, 104, 128)",
    "reference/styles/tokens.css must keep --control-border: rgb(104, 104, 128)",
  );
  assert.equal(
    refIndexRootProps.get("--background"),
    "rgb(253, 253, 255)",
    "reference/index.css must keep --background: rgb(253, 253, 255)",
  );
  assert.equal(
    refIndexRootProps.get("--foreground"),
    "rgb(13, 13, 18)",
    "reference/index.css must keep --foreground: rgb(13, 13, 18)",
  );
  assert.equal(
    refIndexRootProps.get("--border"),
    "rgb(226, 226, 238)",
    "reference/index.css must keep --border: rgb(226, 226, 238)",
  );
  assert.equal(
    refIndexRootProps.get("--input"),
    "rgb(226, 226, 238)",
    "reference/index.css must keep --input: rgb(226, 226, 238)",
  );

  const legacyTokens = new Set([
    ...refIndexRootProps.keys(),
    ...refIndexDarkProps.keys(),
    ...refTokensRootProps.keys(),
  ]);
  assert(
    legacyTokens.size >= 40,
    "Expected at least 40 legacy reference custom properties",
  );

  // Every rule in tokens.css that declares ANY custom property (especially any
  // legacy token) MUST be strictly scoped under html[data-ui="v2"].
  const isV2OptInSelector = (sel) =>
    /^html\[data-ui="v2"\](?:$|[\s.#:[])/u.test(sel);
  for (const rule of tokenRules) {
    const customProps = parseCustomProperties(rule.body);
    if (customProps.size === 0) continue;

    const nonOptInSelectors = rule.selectors.filter(
      (sel) => !isV2OptInSelector(sel),
    );
    assert.deepEqual(
      nonOptInSelectors,
      [],
      `tokens.css must not define custom properties (${[...customProps.keys()].slice(0, 5).join(", ")}) on non-opt-in selectors: ${nonOptInSelectors.join(", ")}`,
    );

    const redefinedLegacy = [...customProps.keys()].filter((name) =>
      legacyTokens.has(name),
    );
    for (const sel of rule.selectors) {
      assert(
        isV2OptInSelector(sel),
        `Selector "${sel}" in tokens.css overrides legacy tokens (${redefinedLegacy.join(", ")}) without html[data-ui="v2"] opt-in`,
      );
    }
  }
});

test("opt-in [data-ui='v2'] scoping, cascade hygiene, focus-visible, and prefers-contrast: more", () => {
  // Confirm exact opt-in v2 root selectors (no bare :root, html:root, .dark, or .cv-theme[data-theme="dark"]).
  assert.deepEqual(lightRule.selectors, ['html[data-ui="v2"]']);
  assert.deepEqual(darkRule.selectors, ['html[data-ui="v2"].dark']);
  assert.deepEqual(highContrastLightRule.selectors, [
    'html[data-ui="v2"].high-contrast',
  ]);
  assert.deepEqual(highContrastDarkRule.selectors, [
    'html[data-ui="v2"].dark.high-contrast',
  ]);

  // .cv-theme[data-theme="dark"] (and any .cv-theme override) must be absent from tokens.css.
  for (const rule of tokenRules) {
    for (const sel of rule.selectors) {
      assert(
        !sel.includes(".cv-theme"),
        `tokens.css must not target .cv-theme (found "${sel}"); FluentProvider resolveFluentTheme is the single source of truth`,
      );
    }
  }

  // Every :focus-visible rule in tokens.css must be scoped under html[data-ui="v2"].
  const focusVisibleRules = tokenRules.filter((rule) =>
    rule.selectors.some((sel) => sel.includes(":focus-visible")),
  );
  assert(
    focusVisibleRules.length >= 2,
    "tokens.css must define scoped :focus-visible rules under html[data-ui='v2']",
  );
  const whereFocusRule = focusVisibleRules.find(
    (rule) =>
      rule.atContext === null &&
      rule.selectors.some((sel) => sel.includes(":where(")),
  );
  assert(
    whereFocusRule,
    "tokens.css must define a top-level :where(...):focus-visible rule",
  );
  for (const rule of focusVisibleRules) {
    for (const sel of rule.selectors) {
      assert(
        /^html\[data-ui="v2"\](?:[\s.#:[]|$)/u.test(sel),
        `Focus-visible selector "${sel}" must be strictly scoped under html[data-ui="v2"]`,
      );
    }
  }
  // The rules that set outline-offset skip the redesign primitives marked data-cv-primitive,
  // which draw their own 3px --ring outline (some of them inset); tests/ui-components.mjs
  // proves unmarked elements match them as before. The forced-colors rule sets only the
  // colour and width, so it still reaches them.
  for (const rule of focusVisibleRules) {
    const setsOffset = /outline-offset\s*:/u.test(rule.body);
    for (const sel of rule.selectors) {
      assert.equal(
        sel.includes(":where(:not([data-cv-primitive])):focus-visible"),
        setsOffset,
        `Focus-visible selector "${sel}" must skip data-cv-primitive exactly when it sets outline-offset`,
      );
    }
  }

  // @media (prefers-contrast: more) under html[data-ui="v2"] must define full Light & Dark HC palettes.
  const prefersContrastRules = tokenRules.filter((rule) =>
    rule.atContext?.includes("prefers-contrast: more"),
  );
  assert(
    prefersContrastRules.length > 0,
    "tokens.css must define @media (prefers-contrast: more)",
  );
  for (const rule of prefersContrastRules) {
    for (const sel of rule.selectors) {
      assert(
        /^html\[data-ui="v2"\](?:[\s.#:[]|$)/u.test(sel),
        `@media (prefers-contrast: more) selector "${sel}" must be scoped under html[data-ui="v2"]`,
      );
    }
  }
  const prefersContrastLight = prefersContrastRules.find((rule) =>
    rule.selectors.includes('html[data-ui="v2"]'),
  );
  const prefersContrastDark = prefersContrastRules.find((rule) =>
    rule.selectors.includes('html[data-ui="v2"].dark'),
  );
  assert(
    prefersContrastLight,
    '@media (prefers-contrast: more) must define html[data-ui="v2"] light high-contrast tokens',
  );
  assert(
    prefersContrastDark,
    '@media (prefers-contrast: more) must define html[data-ui="v2"].dark high-contrast tokens',
  );
  const pcLightTokens = parseCustomProperties(prefersContrastLight.body);
  const pcDarkTokens = parseCustomProperties(prefersContrastDark.body);
  const requiredHcPaletteTokens = [
    "--background",
    "--foreground",
    "--card",
    "--card-foreground",
    "--primary",
    "--primary-foreground",
    "--destructive",
    "--success",
    "--warning",
    "--border",
    "--input",
    "--ring",
    "--readable-muted",
    "--action-background",
    "--focus-color",
    "--control-border",
  ];
  for (const token of requiredHcPaletteTokens) {
    assert(
      pcLightTokens.has(token),
      `@media (prefers-contrast: more) html[data-ui="v2"] missing ${token}`,
    );
    assert(
      pcDarkTokens.has(token),
      `@media (prefers-contrast: more) html[data-ui="v2"].dark missing ${token}`,
    );
  }
  assert.equal(pcLightTokens.get("--background"), "#ffffff");
  assert.equal(pcLightTokens.get("--foreground"), "#000000");
  assert.equal(pcDarkTokens.get("--background"), "#000000");
  assert.equal(pcDarkTokens.get("--foreground"), "#ffffff");
  assertContrastAtLeast(
    "prefers-contrast:more light body",
    "--foreground",
    "--background",
    7,
    [pcLightTokens],
  );
  assertContrastAtLeast(
    "prefers-contrast:more light primary",
    "--primary",
    "--background",
    7,
    [pcLightTokens],
  );
  assertContrastAtLeast(
    "prefers-contrast:more dark body",
    "--foreground",
    "--background",
    7,
    [pcDarkTokens],
  );
  assertContrastAtLeast(
    "prefers-contrast:more dark primary",
    "--primary",
    "--background",
    7,
    [pcDarkTokens],
  );

  // @media (forced-colors: active) rules in tokens.css must be scoped under html[data-ui="v2"].
  const forcedColorsRules = tokenRules.filter((rule) =>
    rule.atContext?.includes("forced-colors: active"),
  );
  assert(
    forcedColorsRules.length > 0,
    "tokens.css must support @media (forced-colors: active)",
  );
  for (const rule of forcedColorsRules) {
    for (const sel of rule.selectors) {
      assert(
        /^html\[data-ui="v2"\](?:[\s.#:[]|$)/u.test(sel),
        `@media (forced-colors: active) selector "${sel}" must be scoped under html[data-ui="v2"]`,
      );
    }
  }

  // Font-scale rules must exist and appear after html[data-ui="v2"].
  const lightRuleIndex = tokenRules.indexOf(lightRule);
  for (const [scale, expectedSize] of [
    ["normal", "100%"],
    ["large", "112.5%"],
    ["xlarge", "125%"],
  ]) {
    const ruleIdx = tokenRules.findIndex(
      (candidate) =>
        candidate.atContext === null &&
        candidate.selectors.some((sel) =>
          sel.includes(`[data-font-scale="${scale}"]`),
        ),
    );
    assert(
      ruleIdx > lightRuleIndex,
      `data-font-scale="${scale}" must appear after html[data-ui="v2"]`,
    );
    const fontSize = parseDeclarations(tokenRules[ruleIdx].body).find(
      (decl) => decl.property === "font-size",
    );
    assert.equal(
      fontSize?.value,
      expectedSize,
      `data-font-scale="${scale}" must set font-size: ${expectedSize}`,
    );
  }

  // Reduced motion media query & attribute rules.
  const reducedMotionMediaRules = tokenRules.filter((rule) =>
    rule.atContext?.includes("prefers-reduced-motion: reduce"),
  );
  assert(
    reducedMotionMediaRules.length > 0,
    "tokens.css must define @media (prefers-reduced-motion: reduce)",
  );
  assert(
    reducedMotionMediaRules.some((rule) =>
      parseDeclarations(rule.body).some(
        (decl) =>
          decl.property === "transform" &&
          /^none\s*!important$/u.test(decl.value),
      ),
    ),
    "@media (prefers-reduced-motion: reduce) must set transform: none !important on lifted elements",
  );

  const reducedMotionAttrRules = tokenRules.filter((rule) =>
    rule.selectors.some((sel) => sel.includes('[data-reduced-motion="true"]')),
  );
  assert(
    reducedMotionAttrRules.length > 0,
    'tokens.css must define [data-reduced-motion="true"] rules',
  );
  assert(
    reducedMotionAttrRules.some((rule) =>
      parseDeclarations(rule.body).some(
        (decl) =>
          decl.property === "transition-duration" ||
          decl.property === "animation-duration",
      ),
    ),
    '[data-reduced-motion="true"] must disable transition/animation durations',
  );
  assert(
    reducedMotionAttrRules.some((rule) =>
      parseDeclarations(rule.body).some(
        (decl) =>
          decl.property === "transform" &&
          /^none\s*!important$/u.test(decl.value),
      ),
    ),
    '[data-reduced-motion="true"] must set transform: none !important on lifted elements',
  );

  // The !important reduced-motion rules (universal selector, button:active) stay inside v2;
  // reference/styles/base.css and design.css already cover the OS setting on current screens.
  const importantRules = tokenRules.filter((rule) =>
    parseDeclarations(rule.body).some((decl) =>
      /!important$/u.test(decl.value),
    ),
  );
  assert(importantRules.length > 0);
  for (const rule of importantRules) {
    for (const sel of rule.selectors) {
      assert(
        /^html\[data-ui="v2"\](?:[\s.#:[]|$)/u.test(sel),
        `!important selector "${sel}" in tokens.css must be scoped under html[data-ui="v2"]`,
      );
    }
  }
});

test("styles.css and tokens.css add no fonts of their own and stay standard CSS", () => {
  assert.match(
    stylesCss,
    /@import\s+["']\.\/design\.css["']\s*;/u,
    "packages/ui/src/styles.css must import ./design.css",
  );
  assert.match(
    stylesCss,
    /@import\s+["']\.\/tokens\.css["']\s*;/u,
    "packages/ui/src/styles.css must import ./tokens.css",
  );
  // Importing tokens.css must add no font to current screens: v2 names the faces that
  // reference/fonts/*.css already bundles offline from the same @fontsource-variable files.
  for (const [label, css] of [
    ["styles.css", stylesCss],
    ["tokens.css", tokensCss],
  ]) {
    assert.doesNotMatch(
      css,
      /@import\s+["']@fontsource/u,
      `${label} must not import @fontsource packages (fonts come from reference/fonts/*.css)`,
    );
    assert.doesNotMatch(
      css,
      /@font-face/u,
      `${label} must not declare @font-face`,
    );
  }
  for (const [family, file] of [
    ["Inter", "packages/ui/src/reference/fonts/inter.css"],
    ["JetBrains Mono", "packages/ui/src/reference/fonts/jetbrains-mono.css"],
  ]) {
    const fontCss = readRepoFile(file);
    assert.match(fontCss, new RegExp(`font-family:\\s*"${family}"`, "u"));
    assert.match(fontCss, /url\(@fontsource-variable\//u);
  }
  assert.match(
    readRepoFile("packages/ui/src/reference/index.css"),
    /@import\s+["']\.\/fonts\/inter\.css["']\s*;/u,
  );
  assert.match(lightTokens.get("--font-sans") ?? "", /^"Inter",/u);
  assert.match(lightTokens.get("--font-mono") ?? "", /^"JetBrains Mono",/u);
  assert.ok(
    uiPkg.dependencies?.["@fontsource-variable/inter"],
    "packages/ui/package.json must declare @fontsource-variable/inter",
  );
  assert.ok(
    uiPkg.dependencies?.["@fontsource-variable/jetbrains-mono"],
    "packages/ui/package.json must declare @fontsource-variable/jetbrains-mono",
  );

  for (const [label, css] of [
    ["styles.css", stylesCss],
    ["tokens.css", tokensCss],
  ]) {
    const firstRuleIdx = css.indexOf("{");
    for (const match of css.matchAll(/@import\b[^;]*;/gu)) {
      assert(
        firstRuleIdx < 0 || match.index < firstRuleIdx,
        `${label} @import "${match[0]}" must precede all style rules`,
      );
    }
  }

  for (const forbidden of [
    /@theme\b/u,
    /@custom-variant\b/u,
    /@utility\b/u,
    /@source\b/u,
  ]) {
    assert.doesNotMatch(
      tokensCss,
      forbidden,
      `tokens.css must stay standard CSS (matched ${forbidden})`,
    );
  }
});

test("refined 3px 3D selected-surface tokens and utility classes are defined", () => {
  const requiredTokens = [
    "--selected-surface",
    "--selected-border",
    "--selected-edge",
    "--selected-shadow",
    "--selected-shadow-hover",
    "--selected-dither-color",
    "--selected-dither-opacity",
    "--selected-lift",
    "--selected-ink",
  ];
  for (const token of requiredTokens) {
    assert(lightTokens.has(token), `Light mode v2 missing token ${token}`);
    assert(darkTokens.has(token), `Dark mode v2 missing token ${token}`);
  }

  for (const [mode, tokens] of [
    ["Light", lightTokens],
    ["Dark", darkTokens],
  ]) {
    assert.match(
      tokens.get("--selected-shadow"),
      /\b0\s+3px\s+0\s+0\b/u,
      `${mode} --selected-shadow must include a crisp 3px 3D bevel edge`,
    );
    assert.match(
      tokens.get("--selected-shadow-hover"),
      /\b0\s+3px\s+0\s+0\b/u,
      `${mode} --selected-shadow-hover must include a crisp 3px 3D bevel edge`,
    );
  }

  const requiredClasses = [
    ".cv-selected-25d",
    ".cv-selected-25d-lift",
    ".cv-selected-pill-25d",
    ".cv-selected-tab-line-25d",
    ".cv-selected-row-25d",
    ".cv-dither-surface",
  ];
  for (const className of requiredClasses) {
    const escaped = className.replace(".", "\\.");
    const pattern = new RegExp(`${escaped}(?![a-zA-Z0-9_-])`, "u");
    assert(
      tokenRules.some(
        (rule) =>
          rule.atContext === null &&
          rule.selectors.some((sel) => pattern.test(sel)),
      ),
      `Missing utility class ${className} in tokens.css`,
    );
  }
});

test("52 WCAG 2.2 AAA luminance contrast pairs meet >= 7:1 across Light, Dark, and High Contrast", () => {
  let checkedPairs = 0;

  const lightScopes = [lightTokens];
  const lightPairs = [
    ["Light body on bg", "--foreground", "--background"],
    ["Light body on card", "--card-foreground", "--card"],
    ["Light muted on bg", "--muted-foreground", "--background"],
    ["Light muted on card", "--muted-foreground", "--card"],
    ["Light muted on muted surface", "--muted-foreground", "--muted"],
    ["Light --readable-muted on bg", "--readable-muted", "--background"],
    ["Light --readable-muted on card", "--readable-muted", "--card"],
    ["Light primary on white", "--primary", "#ffffff"],
    ["Light primary on bg", "--primary", "--background"],
    [
      "Light primary-foreground on primary",
      "--primary-foreground",
      "--primary",
    ],
    ["Light --action-background on white", "--action-background", "#ffffff"],
    [
      "Light --action-foreground on --action-background",
      "--action-foreground",
      "--action-background",
    ],
    ["Light accent-foreground on accent", "--accent-foreground", "--accent"],
    ["Light destructive on white", "--destructive", "#ffffff"],
    ["Light destructive on bg", "--destructive", "--background"],
    [
      "Light destructive-foreground on destructive",
      "--destructive-foreground",
      "--destructive",
    ],
    ["Light success on white", "--success", "#ffffff"],
    ["Light success on bg", "--success", "--background"],
    ["Light warning on white", "--warning", "#ffffff"],
    ["Light warning on bg", "--warning", "--background"],
    [
      "Light --selected-ink on --selected-surface",
      "--selected-ink",
      "--selected-surface",
    ],
  ];
  for (const [label, fg, bg] of lightPairs) {
    assertContrastAtLeast(label, fg, bg, 7, lightScopes);
    checkedPairs += 1;
  }

  const darkScopes = [darkTokens, lightTokens];
  const darkPairs = [
    ["Dark body on bg", "--foreground", "--background"],
    ["Dark body on card", "--card-foreground", "--card"],
    ["Dark body on elevated", "--foreground", "--elevated"],
    ["Dark muted on bg", "--muted-foreground", "--background"],
    ["Dark muted on card", "--muted-foreground", "--card"],
    ["Dark muted on muted surface", "--muted-foreground", "--muted"],
    ["Dark --readable-muted on bg", "--readable-muted", "--background"],
    ["Dark --readable-muted on card", "--readable-muted", "--card"],
    ["Dark primary on bg", "--primary", "--background"],
    ["Dark primary on card", "--primary", "--card"],
    ["Dark primary on accent", "--primary", "--accent"],
    ["Dark primary-foreground on primary", "--primary-foreground", "--primary"],
    ["Dark --action-background on bg", "--action-background", "--background"],
    [
      "Dark --action-foreground on --action-background",
      "--action-foreground",
      "--action-background",
    ],
    ["Dark accent-foreground on accent", "--accent-foreground", "--accent"],
    ["Dark destructive on bg", "--destructive", "--background"],
    ["Dark destructive on card", "--destructive", "--card"],
    [
      "Dark destructive-foreground on destructive",
      "--destructive-foreground",
      "--destructive",
    ],
    ["Dark success on bg", "--success", "--background"],
    ["Dark success on card", "--success", "--card"],
    ["Dark warning on bg", "--warning", "--background"],
    ["Dark warning on card", "--warning", "--card"],
    [
      "Dark --selected-ink on --selected-surface",
      "--selected-ink",
      "--selected-surface",
    ],
  ];
  for (const [label, fg, bg] of darkPairs) {
    assertContrastAtLeast(label, fg, bg, 7, darkScopes);
    checkedPairs += 1;
  }

  const hcLightScopes = [highContrastLightTokens, lightTokens];
  for (const [label, fg, bg] of [
    ["HC Light body on bg", "--foreground", "--background"],
    ["HC Light --readable-muted on bg", "--readable-muted", "--background"],
    ["HC Light primary on bg", "--primary", "--background"],
    [
      "HC Light --action-foreground on --action-background",
      "--action-foreground",
      "--action-background",
    ],
  ]) {
    assertContrastAtLeast(label, fg, bg, 7, hcLightScopes);
    checkedPairs += 1;
  }

  const hcDarkScopes = [highContrastDarkTokens, darkTokens, lightTokens];
  for (const [label, fg, bg] of [
    ["HC Dark body on bg", "--foreground", "--background"],
    ["HC Dark --readable-muted on bg", "--readable-muted", "--background"],
    ["HC Dark primary on bg", "--primary", "--background"],
    [
      "HC Dark --action-foreground on --action-background",
      "--action-foreground",
      "--action-background",
    ],
  ]) {
    assertContrastAtLeast(label, fg, bg, 7, hcDarkScopes);
    checkedPairs += 1;
  }

  assert.equal(checkedPairs, 52, "Expected exactly 52 WCAG 2.2 AAA pairs");
});

test("Dark mode has zero colored neon glow in shadow tokens and box-shadow rules", () => {
  const darkScopes = [darkTokens, lightTokens];
  const shadowEntries = [];

  for (const [name, value] of darkTokens) {
    if (name.includes("shadow") || name.startsWith("--elevation-")) {
      shadowEntries.push({ label: `html[data-ui="v2"].dark ${name}`, value });
    }
  }
  for (const rule of [...tokenRules, ...stylesRules]) {
    if (
      rule.selectors.some((sel) => sel.includes(".dark")) &&
      !rule.selectors.some((sel) => sel.includes(".high-contrast"))
    ) {
      for (const decl of parseDeclarations(rule.body)) {
        if (decl.property === "box-shadow") {
          shadowEntries.push({
            label: `${rule.prelude} box-shadow`,
            value: decl.value,
          });
        }
      }
    }
  }

  assert(
    shadowEntries.length > 0,
    "Expected at least one dark-mode shadow declaration to inspect",
  );

  for (const { label, value } of shadowEntries) {
    const resolved = resolveVars(value, darkScopes);
    if (resolved === "none") continue;
    for (const layer of splitShadowLayers(resolved)) {
      if (/\binset\b/u.test(layer)) continue;
      const lengths = parseShadowLengths(layer);
      const blur = lengths[2] ?? 0;
      const spread = lengths[3] ?? 0;
      const colorToken = extractColorFromShadowLayer(layer);
      assert(
        colorToken,
        `Could not parse color in ${label} outer shadow layer: "${layer}"`,
      );
      const [r, g, b] = parseCssColor(colorToken);
      if (blur > 0) {
        assert.deepEqual(
          [r, g, b],
          [0, 0, 0],
          `${label} blurred outer shadow must be strictly neutral black rgb(0 0 0 / ...) with zero neon glow, got "${colorToken}" in "${layer}"`,
        );
      } else if (spread > 1) {
        assert(
          Math.max(r, g, b) - Math.min(r, g, b) <= 20,
          `${label} wide outer spread shadow must not use a colored neon halo, got "${colorToken}" in "${layer}"`,
        );
      }
    }
  }

  for (const lipToken of [
    "--selected-bevel-lip",
    "--selected-bevel-lip-deep",
    "--selected-edge",
  ]) {
    const color = resolveTokenColor(lipToken, darkScopes);
    const [r, g, b] = parseCssColor(color);
    assert(
      Math.max(r, g, b) - Math.min(r, g, b) <= 20,
      `Dark ${lipToken} (${color}) must stay neutral dark slate`,
    );
  }
});

test("backward compatibility invariants are preserved", () => {
  for (const selector of [
    ".cv-theme",
    ".desktop-layout",
    ".sidebar",
    ".workspace",
    ".public-header",
    ".public-main",
    ".public-footer",
  ]) {
    assert(
      stylesCss.includes(selector),
      `packages/ui/src/styles.css must preserve legacy selector ${selector}`,
    );
  }

  assert(designRaw.length > 0, "packages/ui/src/design.css must be non-empty");
  assert(
    designRaw.includes(".cv-theme") && designRaw.includes(".cv-dialog"),
    "packages/ui/src/design.css must retain .cv-theme and .cv-dialog rules",
  );

  assert(
    lightTokens.has("--readable-muted") && darkTokens.has("--readable-muted"),
    "--readable-muted must remain defined in both Light and Dark v2 token blocks",
  );
  for (const alias of [
    "--reading-color",
    "--ink-soft",
    "--canvas",
    "--navy",
    "--rule",
    "--action-background",
    "--action-hover",
    "--focus-color",
    "--control-border",
    "--colorNeutralForeground1",
    "--colorNeutralBackground1",
    "--colorBrandStroke1",
  ]) {
    assert(
      lightTokens.has(alias),
      `Light v2 mode must preserve alias ${alias}`,
    );
  }

  assert.equal(
    uiPkg.exports?.["./reference/*"],
    "./src/reference/*.tsx",
    "packages/ui/package.json must continue exporting ./reference/*",
  );
  assert.equal(
    uiPkg.exports?.["./reference/*.css"],
    "./src/reference/*.css",
    "packages/ui/package.json must continue exporting ./reference/*.css",
  );
  assert.equal(
    uiPkg.exports?.["./styles.css"],
    "./src/styles.css",
    "packages/ui/package.json must continue exporting ./styles.css",
  );
  assert.equal(
    uiPkg.exports?.["./presentation"],
    "./src/presentation.ts",
    "packages/ui/package.json must continue exporting ./presentation",
  );
});

test("live desktop (reference) stays light unless the user picks dark or system", () => {
  const {
    DEFAULT_DISPLAY_PREFERENCES,
    defaultDisplayPreferences,
    nextDisplayPreferences,
    resolveEffectiveTheme,
  } = uiModule;
  // UIProvider's setPreferences, updatePreferences and resetPreferences all apply this.
  const step = (prev, action) =>
    nextDisplayPreferences("reference", prev, action);
  const underWindowsDark = (prefs) => resolveEffectiveTheme(prefs.theme, true);

  // Default state of the live desktop: light even under Windows dark mode.
  const referenceDefaults = defaultDisplayPreferences("reference");
  assert.deepEqual(referenceDefaults, {
    ...DEFAULT_DISPLAY_PREFERENCES,
    theme: "light",
  });
  assert.equal(underWindowsDark(referenceDefaults), "light");

  // Changing font size, high contrast or reduced motion keeps it light.
  for (const patch of [
    { fontScale: "large" },
    { fontScale: "xlarge" },
    { highContrast: true },
    { reducedMotion: true },
  ]) {
    const next = step(referenceDefaults, { type: "update", patch });
    assert.deepEqual(next, { ...referenceDefaults, ...patch });
    assert.equal(
      underWindowsDark(next),
      "light",
      `${JSON.stringify(patch)} must not darken the live desktop`,
    );
  }
  const viaSet = step(referenceDefaults, {
    type: "set",
    next: (prev) => ({ ...prev, fontScale: "large", highContrast: true }),
  });
  assert.equal(viaSet.theme, "light");

  // Reset goes back to light, also from an explicit dark or system choice.
  for (const theme of ["dark", "system"]) {
    const chosen = step(referenceDefaults, {
      type: "update",
      patch: { theme, fontScale: "xlarge", highContrast: true },
    });
    assert.equal(underWindowsDark(chosen), "dark");
    const reset = step(chosen, { type: "reset" });
    assert.deepEqual(reset, referenceDefaults);
    assert.equal(underWindowsDark(reset), "light");
  }

  // Only an explicit dark or system choice follows dark.
  assert.equal(
    resolveEffectiveTheme(
      step(referenceDefaults, { type: "update", patch: { theme: "dark" } })
        .theme,
      false,
    ),
    "dark",
  );
  const system = step(referenceDefaults, {
    type: "update",
    patch: { theme: "system" },
  });
  assert.equal(resolveEffectiveTheme(system.theme, true), "dark");
  assert.equal(resolveEffectiveTheme(system.theme, false), "light");

  // An invalid theme in a set or update falls back to light, not to the OS.
  assert.equal(
    step(referenceDefaults, { type: "update", patch: { theme: "sepia" } })
      .theme,
    "light",
  );

  // Other appearances keep following the OS by default and on reset.
  assert.deepEqual(
    defaultDisplayPreferences("default"),
    DEFAULT_DISPLAY_PREFERENCES,
  );
  const defaultReset = nextDisplayPreferences(
    "default",
    { ...DEFAULT_DISPLAY_PREFERENCES, theme: "light", fontScale: "large" },
    { type: "reset" },
  );
  assert.deepEqual(defaultReset, DEFAULT_DISPLAY_PREFERENCES);
  assert.equal(underWindowsDark(defaultReset), "dark");
});

test("resolveFluentTheme produces exact reference, high-contrast, and scaled typography tokens", () => {
  const { resolveFluentTheme } = uiModule;
  assert.equal(typeof resolveFluentTheme, "function");

  // Default reference Light matches origin/main values.
  const refLight = resolveFluentTheme({
    appearance: "reference",
    dark: false,
    highContrast: false,
    fontScale: "normal",
  });
  assert.equal(refLight.colorNeutralBackground1, "rgb(253, 253, 255)");
  assert.equal(refLight.colorBrandBackground, "#003eb8");
  assert.equal(refLight.borderRadiusMedium, "12px");

  // Reference Dark deep-slate tokens.
  const refDark = resolveFluentTheme({
    appearance: "reference",
    dark: true,
    highContrast: false,
    fontScale: "normal",
  });
  assert.equal(refDark.colorNeutralBackground1, "#0c0f16");
  assert.equal(refDark.colorNeutralForeground1, "#f1f5f9");

  // High Contrast Light (Finding #3 / #11).
  const hcLight = resolveFluentTheme({
    appearance: "reference",
    dark: false,
    highContrast: true,
    fontScale: "normal",
  });
  assert.equal(hcLight.colorNeutralForeground1, "#000000");
  assert.equal(hcLight.colorNeutralBackground1, "#ffffff");
  assert.equal(hcLight.colorNeutralStroke1, "#000000");
  assert.equal(hcLight.colorBrandBackground, "#002395");
  assert.equal(hcLight.colorNeutralForegroundOnBrand, "#ffffff");

  // High Contrast Dark (Finding #3 / #11).
  const hcDark = resolveFluentTheme({
    appearance: "reference",
    dark: true,
    highContrast: true,
    fontScale: "normal",
  });
  assert.equal(hcDark.colorNeutralForeground1, "#ffffff");
  assert.equal(hcDark.colorNeutralBackground1, "#000000");
  assert.equal(hcDark.colorNeutralStroke1, "#ffffff");
  assert.equal(hcDark.colorBrandBackground, "#9ec5ff");
  assert.equal(hcDark.colorNeutralForegroundOnBrand, "#000000");

  // Font Scale scaling: xlarge > large > normal for fontSizeBase300 and all Base100..600 tokens.
  const normalTheme = resolveFluentTheme({
    appearance: "reference",
    dark: false,
    highContrast: false,
    fontScale: "normal",
  });
  const largeTheme = resolveFluentTheme({
    appearance: "reference",
    dark: false,
    highContrast: false,
    fontScale: "large",
  });
  const xlargeTheme = resolveFluentTheme({
    appearance: "reference",
    dark: false,
    highContrast: false,
    fontScale: "xlarge",
  });
  assert(
    parsePx(xlargeTheme.fontSizeBase300) > parsePx(largeTheme.fontSizeBase300),
    `Expected xlarge fontSizeBase300 (${xlargeTheme.fontSizeBase300}) > large (${largeTheme.fontSizeBase300})`,
  );
  assert(
    parsePx(largeTheme.fontSizeBase300) > parsePx(normalTheme.fontSizeBase300),
    `Expected large fontSizeBase300 (${largeTheme.fontSizeBase300}) > normal (${normalTheme.fontSizeBase300})`,
  );
  assert(
    parsePx(xlargeTheme.fontSizeBase300) > parsePx(normalTheme.fontSizeBase300),
    `Expected xlarge fontSizeBase300 (${xlargeTheme.fontSizeBase300}) strictly larger than normal (${normalTheme.fontSizeBase300})`,
  );
  for (const key of [
    "fontSizeBase100",
    "fontSizeBase200",
    "fontSizeBase300",
    "fontSizeBase400",
    "fontSizeBase500",
    "fontSizeBase600",
    "lineHeightBase100",
    "lineHeightBase200",
    "lineHeightBase300",
    "lineHeightBase400",
    "lineHeightBase500",
    "lineHeightBase600",
  ]) {
    const basePx = parsePx(normalTheme[key]);
    assert.equal(
      parsePx(largeTheme[key]),
      Number((basePx * 1.125).toFixed(2)),
      `${key} should scale by 1.125x in large mode`,
    );
    assert.equal(
      parsePx(xlargeTheme[key]),
      Number((basePx * 1.25).toFixed(2)),
      `${key} should scale by 1.25x in xlarge mode`,
    );
  }
});

test("real <UIProvider appearance='reference'> renders light under OS Dark Mode unless dark or system was chosen", () => {
  const { DISPLAY_PREFERENCES_STORAGE_KEY, UIProvider, useDisplayPreferences } =
    uiModule;

  // 1. Default SSR render (no window): reference stays data-theme="light".
  const ssrHtml = renderToStaticMarkup(
    React.createElement(
      UIProvider,
      { appearance: "reference" },
      React.createElement("span", null, "live-desktop"),
    ),
  );
  assert.match(ssrHtml, /\bdata-theme="light"/u);
  assert.doesNotMatch(ssrHtml, /\bdata-theme="dark"/u);
  assert.match(ssrHtml, /\bdata-high-contrast="false"/u);
  assert.match(ssrHtml, /\bcv-reference-theme\b/u);

  // 2. Simulated Windows OS Dark Mode with NO saved preferences: MUST stay data-theme="light"!
  const darkOsNoPrefsHtml = withMockWindow(
    {
      localStorage: createMockStorage(),
      matchMedia: (query) => ({
        matches: query === "(prefers-color-scheme: dark)",
        addEventListener() {},
        removeEventListener() {},
      }),
    },
    () =>
      renderToStaticMarkup(
        React.createElement(
          UIProvider,
          { appearance: "reference" },
          React.createElement("span", null, "windows-dark-unsaved"),
        ),
      ),
  );
  assert.match(
    darkOsNoPrefsHtml,
    /\bdata-theme="light"/u,
    "UIProvider appearance='reference' must never auto-darken on OS Dark Mode before user saves preferences",
  );
  assert.doesNotMatch(darkOsNoPrefsHtml, /\bdata-theme="dark"/u);

  // 3. Simulated Windows OS Dark Mode WITH an explicitly chosen "system" theme saved: follows dark.
  const darkOsSavedHtml = withMockWindow(
    {
      localStorage: createMockStorage({
        [DISPLAY_PREFERENCES_STORAGE_KEY]: JSON.stringify({
          theme: "system",
          fontScale: "normal",
          highContrast: false,
          reducedMotion: false,
        }),
      }),
      matchMedia: (query) => ({
        matches: query === "(prefers-color-scheme: dark)",
        addEventListener() {},
        removeEventListener() {},
      }),
    },
    () =>
      renderToStaticMarkup(
        React.createElement(
          UIProvider,
          { appearance: "reference" },
          React.createElement("span", null, "windows-dark-saved"),
        ),
      ),
  );
  assert.match(darkOsSavedHtml, /\bdata-theme="dark"/u);

  // 3b. Under Windows dark mode, a saved font size or high contrast change (theme left at the
  // live desktop default) stays light, and so does a saved document without a valid theme.
  const darkMatchMedia = (query) => ({
    matches: query === "(prefers-color-scheme: dark)",
    addEventListener() {},
    removeEventListener() {},
  });
  for (const saved of [
    {
      theme: "light",
      fontScale: "large",
      highContrast: false,
      reducedMotion: false,
    },
    {
      theme: "light",
      fontScale: "normal",
      highContrast: true,
      reducedMotion: false,
    },
    { fontScale: "xlarge" },
    { theme: "sepia", highContrast: true },
  ]) {
    const html = withMockWindow(
      {
        localStorage: createMockStorage({
          [DISPLAY_PREFERENCES_STORAGE_KEY]: JSON.stringify(saved),
        }),
        matchMedia: darkMatchMedia,
      },
      () =>
        renderToStaticMarkup(
          React.createElement(
            UIProvider,
            { appearance: "reference" },
            React.createElement("span", null, "windows-dark-display-change"),
          ),
        ),
    );
    assert.match(
      html,
      /\bdata-theme="light"/u,
      `saved ${JSON.stringify(saved)} must keep the live desktop light`,
    );
  }

  // 3c. With nothing saved, the provider starts from the live desktop defaults, which reset
  // also returns to: theme "light", so a later font size change keeps theme "light".
  let defaultContext = null;
  function DefaultProbe() {
    defaultContext = useDisplayPreferences();
    return null;
  }
  withMockWindow(
    { localStorage: createMockStorage(), matchMedia: darkMatchMedia },
    () =>
      renderToStaticMarkup(
        React.createElement(
          UIProvider,
          { appearance: "reference" },
          React.createElement(DefaultProbe),
        ),
      ),
  );
  assert.deepEqual(
    defaultContext?.preferences,
    uiModule.defaultDisplayPreferences("reference"),
  );
  assert.equal(defaultContext?.resolvedTheme, "light");

  // 4. Saved dark + highContrast + xlarge + initial.theme merge preserves other saved prefs (Finding #7).
  let observedContext = null;
  function Probe() {
    observedContext = useDisplayPreferences();
    return React.createElement("span", null, observedContext.resolvedTheme);
  }
  const mergedHtml = withMockWindow(
    {
      localStorage: createMockStorage({
        [DISPLAY_PREFERENCES_STORAGE_KEY]: JSON.stringify({
          theme: "dark",
          fontScale: "xlarge",
          highContrast: true,
          reducedMotion: true,
        }),
      }),
      matchMedia: () => ({
        matches: false,
        addEventListener() {},
        removeEventListener() {},
      }),
    },
    () =>
      renderToStaticMarkup(
        React.createElement(
          UIProvider,
          { appearance: "reference", initial: { theme: "light" } },
          React.createElement(Probe),
        ),
      ),
  );
  assert.match(mergedHtml, /\bdata-theme="light"/u);
  assert.match(mergedHtml, /\bdata-high-contrast="true"/u);
  assert.match(mergedHtml, /\bhigh-contrast\b/u);
  assert.deepEqual(observedContext?.preferences, {
    theme: "light",
    fontScale: "xlarge",
    highContrast: true,
    reducedMotion: true,
  });
});

test("Fluent buttons on the live workspace take the action foreground paired with their background", () => {
  const live = readFileSync(
    new URL("../apps/desktop/src/reference-live.css", import.meta.url),
    "utf8",
  );
  const block = live.slice(
    live.indexOf(".live-workspace {"),
    live.indexOf("}", live.indexOf(".live-workspace {")),
  );
  assert.match(block, /--colorBrandBackground: var\(--action-background\);/u);
  // Current screens define no --action-foreground, so the fallback keeps Fluent's white.
  assert.match(
    block,
    /--colorNeutralForegroundOnBrand: var\(--action-foreground, #ffffff\);/u,
  );
  const tokens = readFileSync(
    new URL("../packages/ui/src/tokens.css", import.meta.url),
    "utf8",
  );
  const backgrounds = tokens.match(/^\s*--action-background:/gmu) ?? [];
  const foregrounds = tokens.match(/^\s*--action-foreground:/gmu) ?? [];
  assert.ok(backgrounds.length > 0);
  assert.equal(
    foregrounds.length,
    backgrounds.length,
    "every palette pairs its action background with a foreground",
  );
});

// The live sidebar's current item: a moving `.nav-selection` paints
// var(--navigation-selection) under the button and the label is var(--foreground).
// `.live-workspace` used to set a fixed light grey, so under `.dark` the light label sat
// on a near-white surface (1.10:1). Each theme's pair is resolved from the real files.
function liveNavigationThemes() {
  const rulesOf = (relPath) =>
    parseCssRules(stripCssComments(readRepoFile(relPath)));
  const topLevel = (rules, selector, file) => {
    const rule = rules.find(
      (candidate) =>
        candidate.atContext === null && candidate.selectors.includes(selector),
    );
    assert(rule, `${file} must define ${selector}`);
    return parseCustomProperties(rule.body);
  };
  const liveFile = "apps/desktop/src/reference-live.css";
  const liveRules = rulesOf(liveFile);
  const liveRoot = topLevel(liveRules, ":root", liveFile);
  const liveDark = topLevel(liveRules, ".dark", liveFile);
  const liveWorkspace = topLevel(liveRules, ".live-workspace", liveFile);
  const refRoot = topLevel(referenceIndexRules, ":root", "reference/index.css");
  const refDark = topLevel(referenceIndexRules, ".dark", "reference/index.css");
  const v2Live = (selector) => topLevel(tokenRules, selector, "tokens.css");

  // `html` scopes, highest priority first. html[data-ui="v2"] rules outrank :root and
  // .dark; within reference-live.css `.dark` follows `:root`.
  const light = [liveRoot, refRoot];
  const dark = [liveDark, refDark, liveRoot, refRoot];
  return [
    // Without v2, high contrast changes only Fluent colours, which `.live-workspace`
    // remaps to these tokens, so plain high contrast resolves like light and dark.
    { name: "light", html: light, live: [] },
    { name: "dark", html: dark, live: [] },
    { name: "v2 light", html: [lightTokens, ...light], live: [] },
    {
      name: "v2 dark",
      html: [darkTokens, lightTokens, ...dark],
      live: [v2Live('html[data-ui="v2"].dark .live-workspace')],
    },
    {
      name: "v2 high contrast light",
      html: [highContrastLightTokens, lightTokens, ...light],
      live: [v2Live('html[data-ui="v2"].high-contrast .live-workspace')],
    },
    {
      name: "v2 high contrast dark",
      html: [highContrastDarkTokens, darkTokens, lightTokens, ...dark],
      live: [
        v2Live('html[data-ui="v2"].dark.high-contrast .live-workspace'),
        v2Live('html[data-ui="v2"].dark .live-workspace'),
      ],
    },
  ].map((theme) => {
    const own = [...theme.live, liveWorkspace].find((scope) =>
      scope.has("--navigation-selection"),
    );
    return {
      ...theme,
      selection: resolveTokenColor(
        resolveVars(own.get("--navigation-selection"), theme.html),
        theme.html,
      ),
      label: resolveTokenColor("--foreground", theme.html),
      accent: resolveTokenColor("--accent", theme.html),
      sidebar: resolveTokenColor("--sidebar", theme.html),
      background: resolveTokenColor("--background", theme.html),
      // var(--accent-soft, var(--live-changed-row)): v2 defines the first, the
      // reference themes only the second.
      changedRow: resolveTokenColor(
        theme.html.some((scope) => scope.has("--accent-soft"))
          ? "--accent-soft"
          : "--live-changed-row",
        theme.html,
      ),
    };
  });
}

test("the live sidebar's current item keeps its label readable in every theme", () => {
  // The pair below is the pair the shared styles actually paint.
  const declared = (file, selector, property) => {
    const rule = parseCssRules(stripCssComments(readRepoFile(file))).find(
      (candidate) =>
        candidate.atContext === null && candidate.selectors.includes(selector),
    );
    assert(rule, `${file} must keep ${selector}`);
    return parseDeclarations(rule.body).find(
      (declaration) => declaration.property === property,
    )?.value;
  };
  const screens = "packages/ui/src/reference/styles/screens.css";
  const details = "packages/ui/src/reference/styles/details.css";
  const current = ".new-workspace .workspace-nav nav button[aria-current]";
  assert.equal(declared(screens, current, "color"), "var(--foreground)");
  assert.equal(declared(screens, current, "background"), "var(--accent)");
  assert.equal(
    declared(details, ".new-workspace .nav-selection", "background"),
    "var(--navigation-selection, var(--muted))",
  );
  assert.equal(
    declared(screens, ".new-workspace .workspace-nav", "background"),
    "var(--sidebar)",
  );

  // The root cause: a colour fixed on .live-workspace ignores the theme on <html>.
  const own = parseCustomProperties(
    parseCssRules(
      stripCssComments(readRepoFile("apps/desktop/src/reference-live.css")),
    ).find(
      (rule) => rule.atContext === null && rule.prelude === ".live-workspace",
    ).body,
  ).get("--navigation-selection");
  assert.match(
    own,
    /^var\(--[a-z-]+\)$/u,
    "--navigation-selection follows a theme token",
  );

  for (const theme of liveNavigationThemes()) {
    const onSelection = contrastRatio(theme.label, theme.selection);
    assert(
      onSelection >= 7,
      `${theme.name}: label ${theme.label} on selection ${theme.selection} is ${onSelection.toFixed(2)}:1, below 7:1`,
    );
    // Before the indicator is measured the button itself shows --accent.
    const onAccent = contrastRatio(theme.label, theme.accent);
    assert(
      onAccent >= 7,
      `${theme.name}: label on --accent is ${onAccent.toFixed(2)}:1, below 7:1`,
    );
    const apart = contrastRatio(theme.selection, theme.sidebar);
    assert(
      apart >= 1.05,
      `${theme.name}: selection ${theme.selection} is indistinguishable from the sidebar ${theme.sidebar} (${apart.toFixed(2)}:1)`,
    );
  }
  // Light keeps its exact grey.
  const light = liveNavigationThemes().find((theme) => theme.name === "light");
  assert.equal(parseCssColor(light.selection).join(","), "236,238,242");

  // Desktop enables v2 palette on <html> and applies v2 .live-workspace overrides to .cv-shell too.
  assert.match(
    readRepoFile("apps/desktop/index.html"),
    /<html\b[^>]*\bdata-ui="v2"/u,
    'apps/desktop/index.html must opt into data-ui="v2"',
  );
  for (const [atContext, selector] of [
    [null, 'html[data-ui="v2"].dark .cv-shell'],
    [null, 'html[data-ui="v2"].high-contrast .cv-shell'],
    [null, 'html[data-ui="v2"].dark.high-contrast .cv-shell'],
    ["@media (prefers-contrast: more)", 'html[data-ui="v2"] .cv-shell'],
    ["@media (prefers-contrast: more)", 'html[data-ui="v2"].dark .cv-shell'],
  ]) {
    assert(
      tokenRules.some(
        (rule) =>
          rule.atContext === atContext && rule.selectors.includes(selector),
      ),
      `tokens.css must scope ${selector} (${atContext ?? "top"}) alongside .live-workspace`,
    );
  }
});

test("a changed row in the assessment comparison keeps its text readable in every theme", () => {
  // --accent-soft exists only under data-ui="v2"; the old hex fallback painted a light
  // yellow row under the light .dark text (1.07:1).
  const style = "apps/desktop/src/applications/style.css";
  const rule = parseCssRules(stripCssComments(readRepoFile(style))).find(
    (candidate) =>
      candidate.atContext === null &&
      candidate.selectors.includes(".assessment-table tr.changed"),
  );
  assert(rule, `${style} must keep .assessment-table tr.changed`);
  assert.equal(
    parseDeclarations(rule.body).find(
      (declaration) => declaration.property === "background",
    )?.value,
    "var(--accent-soft, var(--live-changed-row))",
    "the changed row takes a theme token, not a fixed colour",
  );
  for (const theme of liveNavigationThemes()) {
    const onRow = contrastRatio(theme.label, theme.changedRow);
    assert(
      onRow >= 7,
      `${theme.name}: text ${theme.label} on changed row ${theme.changedRow} is ${onRow.toFixed(2)}:1, below 7:1`,
    );
    const apart = contrastRatio(theme.changedRow, theme.background);
    assert(
      apart >= 1.05,
      `${theme.name}: changed row ${theme.changedRow} is indistinguishable from the page ${theme.background} (${apart.toFixed(2)}:1)`,
    );
  }
  // Light keeps its exact pale amber.
  const light = liveNavigationThemes().find((theme) => theme.name === "light");
  assert.equal(parseCssColor(light.changedRow).join(","), "255,245,214");
});

test("the built desktop CSS paints a readable current sidebar item and changed row (Chromium)", async (t) => {
  // Reads computed colours from the real bundle the CI builds before these tests.
  // A skip is also written to stderr so a local run does not pass over it unnoticed.
  const skip = (reason) => {
    process.stderr.write(
      `ui-tokens: Chromium theme check skipped: ${reason}\n`,
    );
    t.skip(reason);
  };
  const dist = path.join(ROOT, "apps/desktop/dist");
  const indexHtml = path.join(dist, "index.html");
  if (!existsSync(indexHtml)) {
    skip("apps/desktop/dist is not built");
    return;
  }
  // Every stylesheet the bundle can carry, not a hand-picked list.
  const newestCss = Math.max(
    ...["apps/desktop/src", "packages/ui/src"].flatMap((dir) =>
      readdirSync(path.join(ROOT, dir), { recursive: true })
        .filter((file) => String(file).endsWith(".css"))
        .map((file) => statSync(path.join(ROOT, dir, String(file))).mtimeMs),
    ),
  );
  if (statSync(indexHtml).mtimeMs < newestCss) {
    skip("apps/desktop/dist is older than the CSS sources; rebuild it");
    return;
  }
  let chromium;
  try {
    ({ chromium } = createRequire(import.meta.url)("@playwright/test"));
  } catch {
    skip("@playwright/test is not installed");
    return;
  }
  if (!existsSync(chromium.executablePath())) {
    skip("Playwright Chromium is not installed");
    return;
  }
  const css = [
    ...readFileSync(indexHtml, "utf8").matchAll(
      /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/gu,
    ),
  ]
    .map((match) =>
      readFileSync(path.join(dist, match[1].replace(/^\//u, "")), "utf8"),
    )
    .join("\n");
  assert(css.includes(".live-workspace"), "built CSS carries the live styles");
  assert(
    css.includes(".assessment-table"),
    "built CSS carries the review styles",
  );

  const rgbContrast = (a, b) => {
    const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort(
      (x, y) => y - x,
    );
    return (lighter + 0.05) / (darker + 0.05);
  };
  const themes = [
    { name: "light", classes: "" },
    { name: "dark", classes: "dark" },
    { name: "high contrast light", classes: "high-contrast" },
    { name: "high contrast dark", classes: "dark high-contrast" },
    { name: "v2 light", classes: "", ui: "v2" },
    { name: "v2 dark", classes: "dark", ui: "v2" },
    { name: "v2 high contrast light", classes: "high-contrast", ui: "v2" },
    { name: "v2 high contrast dark", classes: "dark high-contrast", ui: "v2" },
    {
      name: "v2 prefers more contrast",
      classes: "",
      ui: "v2",
      contrast: "more",
    },
    {
      name: "v2 dark prefers more contrast",
      classes: "dark",
      ui: "v2",
      contrast: "more",
    },
    { name: "forced colours light", classes: "", forced: "active" },
    { name: "forced colours dark", classes: "dark", forced: "active" },
  ];
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const results = {};
    for (const theme of themes) {
      await page.emulateMedia({
        colorScheme: theme.classes.includes("dark") ? "dark" : "light",
        forcedColors: theme.forced ?? "none",
        contrast: theme.contrast ?? "no-preference",
      });
      for (const ready of [true, false]) {
        await page.setContent(
          `<!doctype html><html class="${theme.classes}"${theme.ui ? ` data-ui="${theme.ui}"` : ""}><head><style>${css}</style></head><body>` +
            `<div class="new-workspace live-workspace"><div class="workspace-layout"><aside class="workspace-nav">` +
            `<span class="nav-section-label">Hồ sơ tuyển dụng</span>` +
            `<nav class="animated-navigation" data-indicator-ready="${String(ready)}">` +
            `<span class="nav-selection" aria-hidden="true"></span>` +
            `<button id="before">Tổng quan</button><button id="current" aria-current="page">Ứng viên</button><button>Vị trí</button>` +
            `</nav></aside><main class="application-workspace"><table class="assessment-table"><tbody>` +
            `<tr id="unchanged-row"><th scope="row">Kinh nghiệm</th><td>3</td><td>3</td></tr>` +
            `<tr id="changed-row" class="changed"><th scope="row">Kỹ năng</th><td>2</td><td>4</td></tr>` +
            `</tbody></table></main></div></div></body></html>`,
        );
        const colours = await page.evaluate((indicatorReady) => {
          const current = document.getElementById("current");
          const indicator = document.querySelector(".nav-selection");
          if (indicatorReady) {
            // What AnimatedNavigation does once it has measured the current item.
            indicator.style.width = `${current.offsetWidth}px`;
            indicator.style.height = `${current.offsetHeight}px`;
            indicator.style.transform = `translate(${current.offsetLeft}px, ${current.offsetTop}px)`;
          }
          const canvas = document
            .createElement("canvas")
            .getContext("2d", { willReadFrequently: true });
          // [r, g, b, alpha] of any computed colour, system colours included.
          const rgba = (colour) => {
            canvas.clearRect(0, 0, 1, 1);
            canvas.fillStyle = colour;
            canvas.fillRect(0, 0, 1, 1);
            return [...canvas.getImageData(0, 0, 1, 1).data];
          };
          const style = (element) => getComputedStyle(element);
          const sidebar = rgba(
            style(document.querySelector(".workspace-nav")).backgroundColor,
          ).slice(0, 3);
          const button = rgba(style(current).backgroundColor);
          const surface = indicatorReady
            ? rgba(style(indicator).backgroundColor)
            : button;
          const outline =
            style(current).outlineStyle === "none"
              ? null
              : rgba(style(current).outlineColor).slice(0, 3);
          // The first opaque background at or above an element (a row is transparent
          // unless it is marked changed).
          const paintedBehind = (element) => {
            for (let node = element; node; node = node.parentElement) {
              const colour = rgba(style(node).backgroundColor);
              if (colour[3] !== 0) return colour.slice(0, 3);
            }
            return rgba(style(document.documentElement).backgroundColor).slice(
              0,
              3,
            );
          };
          const changedRow = document.getElementById("changed-row");
          return {
            row: {
              label: rgba(style(changedRow.querySelector("td")).color).slice(
                0,
                3,
              ),
              surface: paintedBehind(changedRow.querySelector("td")),
              unchanged: paintedBehind(
                document.querySelector("#unchanged-row td"),
              ),
            },
            label: rgba(style(current).color).slice(0, 3),
            // A transparent surface shows the sidebar through it.
            surface: surface[3] === 0 ? sidebar : surface.slice(0, 3),
            sidebar,
            outline,
            buttonTransparent: button[3] === 0,
          };
        }, ready);
        const label = `${theme.name}${ready ? "" : " (before measuring)"}`;
        if (ready) {
          assert(
            colours.buttonTransparent,
            `${label}: the indicator paints the surface`,
          );
          results[theme.name] = colours;
          // The changed comparison row does not depend on the indicator.
          const { row } = colours;
          const onRow = rgbContrast(row.label, row.surface);
          assert(
            onRow >= 7,
            `${label}: changed-row text rgb(${row.label}) on rgb(${row.surface}) is ${onRow.toFixed(2)}:1, below 7:1`,
          );
          assert.notDeepEqual(
            row.surface,
            row.unchanged,
            `${label}: a changed row must stand out from an unchanged one`,
          );
        }
        const ratio = rgbContrast(colours.label, colours.surface);
        assert(
          ratio >= 7,
          `${label}: label rgb(${colours.label}) on rgb(${colours.surface}) is ${ratio.toFixed(2)}:1, below 7:1`,
        );
        // A surface of its own, or (forced colours before measuring) a Highlight outline.
        const standsOut =
          colours.surface.join() !== colours.sidebar.join() ||
          (colours.outline !== null &&
            colours.outline.join() !== colours.sidebar.join());
        assert(
          standsOut,
          `${label}: the current item must stand out from the sidebar rgb(${colours.sidebar})`,
        );
      }
    }
    // Light keeps its appearance: the same grey under the same near-black label.
    assert.deepEqual(results.light.surface, [236, 238, 242]);
    assert.deepEqual(results.light.label, [13, 13, 18]);
    assert.deepEqual(results.light.row.surface, [255, 245, 214]);
    assert.deepEqual(results.light.row.label, [13, 13, 18]);
  } finally {
    await browser.close();
  }
});
