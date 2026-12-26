import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transform as transformLightningCss } from "lightningcss";
import { compile as compileTailwindCss } from "tailwindcss";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function repoPath(relPath) {
  return path.join(ROOT, relPath);
}

function readRepoFile(relPath) {
  return readFileSync(repoPath(relPath), "utf8");
}

const moduleCache = new Map();

function resolveLocalTsFile(fromFilePath, specifier) {
  if (!specifier.startsWith(".")) {
    return null;
  }
  const base = path.resolve(path.dirname(fromFilePath), specifier);
  const candidates = [
    base,
    `${base}.tsx`,
    `${base}.ts`,
    path.join(base, "index.tsx"),
    path.join(base, "index.ts"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function loadTsModule(relOrAbsPath) {
  const absPath = path.isAbsolute(relOrAbsPath)
    ? relOrAbsPath
    : repoPath(relOrAbsPath);
  if (moduleCache.has(absPath)) {
    return moduleCache.get(absPath).exports;
  }

  const compiled = ts.transpileModule(readFileSync(absPath, "utf8"), {
    fileName: absPath,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;

  const loaded = { exports: {} };
  moduleCache.set(absPath, loaded);

  const nodeRequire = createRequire(pathToFileURL(absPath));
  const customRequire = (specifier) => {
    const localFile = resolveLocalTsFile(absPath, specifier);
    if (localFile) {
      return loadTsModule(localFile);
    }
    return nodeRequire(specifier);
  };

  new Function("require", "module", "exports", compiled)(
    customRequire,
    loaded,
    loaded.exports,
  );
  return loaded.exports;
}

function parseAttributes(tagOpenText) {
  const attrs = {};
  for (const match of tagOpenText.matchAll(/([\w:-]+)="([^"]*)"/gu)) {
    attrs[match[1]] = match[2];
  }
  return attrs;
}

function findElements(html, tagName) {
  const pattern = new RegExp(`<${tagName}\\b([^>]*)>`, "gu");
  return [...html.matchAll(pattern)].map((match) => parseAttributes(match[1]));
}

function parseTailwindLengthPx(rawValue) {
  if (!rawValue) {
    return null;
  }
  const arbPx = /^\[(-?\d+(?:\.\d+)?)px\]$/u.exec(rawValue);
  if (arbPx) {
    return Number(arbPx[1]);
  }
  const arbRem = /^\[(-?\d+(?:\.\d+)?)rem\]$/u.exec(rawValue);
  if (arbRem) {
    return Number(arbRem[1]) * 16;
  }
  if (/^\d+(?:\.\d+)?$/u.test(rawValue)) {
    return Number(rawValue) * 4;
  }
  return null;
}

/**
 * Computes effective clickable hit-target geometry from Tailwind utility classes.
 * When an `after:-inset*` pseudo-element expands the target, `position: absolute`
 * is anchored to the element's padding-box (inside borders), so:
 *   effectivePx = (boxPx - 2 * borderPx) + 2 * insetPx
 */
function computeHitTargetPx(className) {
  const tokens = String(className).trim().split(/\s+/u).filter(Boolean);

  let widthPx = null;
  let minWidthPx = null;
  let heightPx = null;
  let minHeightPx = null;
  let borderXPx = 0;
  let borderYPx = 0;
  let hasAfterX = false;
  let hasAfterY = false;
  let afterInsetXPx = 0;
  let afterInsetYPx = 0;

  for (const token of tokens) {
    if (token === "border") {
      borderXPx = 1;
      borderYPx = 1;
      continue;
    }

    const borderAxis = /^border-([xy])-(\d+|\[(\d+(?:\.\d+)?)px\])$/u.exec(
      token,
    );
    if (borderAxis) {
      const px =
        borderAxis[3] !== undefined
          ? Number(borderAxis[3])
          : Number(borderAxis[2]);
      if (borderAxis[1] === "x") {
        borderXPx = px;
      } else {
        borderYPx = px;
      }
      continue;
    }

    const borderAll = /^border-(\d+|\[(\d+(?:\.\d+)?)px\])$/u.exec(token);
    if (borderAll) {
      const px =
        borderAll[2] !== undefined
          ? Number(borderAll[2])
          : Number(borderAll[1]);
      borderXPx = px;
      borderYPx = px;
      continue;
    }

    const sizeMatch = /^size-(.+)$/u.exec(token);
    if (sizeMatch) {
      const px = parseTailwindLengthPx(sizeMatch[1]);
      if (px !== null) {
        widthPx = px;
        heightPx = px;
        continue;
      }
    }

    const hMatch = /^h-(.+)$/u.exec(token);
    if (hMatch) {
      const px = parseTailwindLengthPx(hMatch[1]);
      if (px !== null) {
        heightPx = px;
        continue;
      }
    }

    const minHMatch = /^min-h-(.+)$/u.exec(token);
    if (minHMatch) {
      const px = parseTailwindLengthPx(minHMatch[1]);
      if (px !== null) {
        minHeightPx = px;
        continue;
      }
    }

    const wMatch = /^w-(.+)$/u.exec(token);
    if (wMatch) {
      const px = parseTailwindLengthPx(wMatch[1]);
      if (px !== null) {
        widthPx = px;
        continue;
      }
    }

    const minWMatch = /^min-w-(.+)$/u.exec(token);
    if (minWMatch) {
      const px = parseTailwindLengthPx(minWMatch[1]);
      if (px !== null && px > 0) {
        minWidthPx = px;
        continue;
      }
    }

    const afterInsetAxis = /^after:(-?)inset-([xy])-(.+)$/u.exec(token);
    if (afterInsetAxis) {
      const px = parseTailwindLengthPx(afterInsetAxis[3]);
      if (px !== null) {
        const sign = afterInsetAxis[1] === "-" ? 1 : -1;
        if (afterInsetAxis[2] === "x") {
          hasAfterX = true;
          afterInsetXPx = sign * px;
        } else {
          hasAfterY = true;
          afterInsetYPx = sign * px;
        }
        continue;
      }
    }

    const afterInsetAll = /^after:(-?)inset-(.+)$/u.exec(token);
    if (afterInsetAll) {
      const px = parseTailwindLengthPx(afterInsetAll[2]);
      if (px !== null) {
        const sign = afterInsetAll[1] === "-" ? 1 : -1;
        hasAfterX = true;
        hasAfterY = true;
        afterInsetXPx = sign * px;
        afterInsetYPx = sign * px;
      }
    }
  }

  const boxHeightPx =
    heightPx !== null && minHeightPx !== null
      ? Math.max(heightPx, minHeightPx)
      : (heightPx ?? minHeightPx ?? 0);

  const boxWidthPx =
    widthPx !== null && minWidthPx !== null
      ? Math.max(widthPx, minWidthPx)
      : (widthPx ?? minWidthPx);

  const effectiveHeightPx = hasAfterY
    ? boxHeightPx - 2 * borderYPx + 2 * afterInsetYPx
    : boxHeightPx;

  const effectiveWidthPx =
    boxWidthPx === null
      ? null
      : hasAfterX
        ? boxWidthPx - 2 * borderXPx + 2 * afterInsetXPx
        : boxWidthPx;

  return {
    widthPx: effectiveWidthPx,
    heightPx: effectiveHeightPx,
  };
}

function resolveTailwindStylesheet(id, base) {
  if (id.startsWith(".") || path.isAbsolute(id)) {
    const resolved = path.resolve(base, id);
    if (existsSync(resolved)) {
      return resolved;
    }
  }

  const pkgDir = path.join(ROOT, "node_modules", id);
  const pkgJsonPath = path.join(pkgDir, "package.json");
  if (existsSync(pkgJsonPath)) {
    const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
    const rootExport = pkg.exports?.["."];
    const entry =
      (typeof rootExport === "string"
        ? rootExport
        : (rootExport?.style ?? rootExport?.default)) ??
      pkg.style ??
      pkg.main ??
      "index.css";
    const candidate = path.resolve(pkgDir, entry);
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  const nodeRequire = createRequire(path.join(base, "index.css"));
  return nodeRequire.resolve(id);
}

const EXPECTED_UI_PRIMITIVES = [
  "accordion",
  "alert-dialog",
  "badge",
  "breadcrumb",
  "button",
  "card",
  "checkbox",
  "dialog",
  "donut-chart",
  "dropdown-menu",
  "info-hint",
  "input",
  "label",
  "popover",
  "progress",
  "select",
  "separator",
  "sheet",
  "switch",
  "table",
  "tabs",
  "textarea",
  "toggle-group",
  "tooltip",
];

const BASELINE_UI_DEPENDENCIES = {
  "@fluentui/react-button": "9.11.1",
  "@fluentui/react-checkbox": "9.6.5",
  "@fluentui/react-field": "9.5.5",
  "@fluentui/react-input": "9.8.7",
  "@fluentui/react-provider": "9.22.21",
  "@fluentui/react-select": "9.5.6",
  "@fluentui/react-table": "9.19.22",
  "@fluentui/react-text": "9.6.20",
  "@fluentui/react-textarea": "9.7.7",
  "@fluentui/react-theme": "9.2.2",
  "@fontsource-variable/inter": "5.3.0",
  "@fontsource-variable/jetbrains-mono": "5.3.0",
  "@radix-ui/react-icons": "1.3.2",
  "@tabler/icons-react": "3.50.0",
  "class-variance-authority": "0.7.1",
  clsx: "2.1.1",
  cn: "0.5.0",
  "radix-ui": "1.8.1",
  react: "19.3.0",
  "react-dom": "19.3.0",
  "tailwind-merge": "3.7.0",
  tailwindcss: "4.3.3",
  "tw-animate-css": "1.4.0",
};

const EXPECTED_VENDOR_SHA256 =
  "4c371f7a1ff5d219ae2f7ff28bd256b4346fd546fe46fbae22092e57db2f0fae";

test("all 24 shadcn UI primitives and core helper/brand/notice files exist", () => {
  assert.equal(
    EXPECTED_UI_PRIMITIVES.length,
    24,
    "Expected exactly 24 UI primitive entries",
  );

  for (const name of EXPECTED_UI_PRIMITIVES) {
    const relPath = `packages/ui/src/components/ui/${name}.tsx`;
    const absPath = repoPath(relPath);
    assert(existsSync(absPath), `Missing UI primitive file: ${relPath}`);
    assert(
      statSync(absPath).size > 0,
      `UI primitive file must be non-empty: ${relPath}`,
    );
  }

  for (const relPath of [
    "packages/ui/src/lib/utils.ts",
    "packages/ui/src/components/BrandLogo.tsx",
    "packages/ui/src/components/StateNotice.tsx",
  ]) {
    const absPath = repoPath(relPath);
    assert(existsSync(absPath), `Missing required UI file: ${relPath}`);
    assert(
      statSync(absPath).size > 0,
      `Required UI file must be non-empty: ${relPath}`,
    );
  }
});

test("vendored shadcn-tailwind.css matches SOURCE.json SHA-256 byte-for-byte", () => {
  const sourceJson = JSON.parse(
    readRepoFile("packages/ui/src/reference/vendor/SOURCE.json"),
  );
  assert.equal(
    sourceJson.sha256,
    EXPECTED_VENDOR_SHA256,
    "SOURCE.json sha256 must match the pinned shadcn-tailwind.css digest",
  );

  const vendoredBytes = readFileSync(
    repoPath("packages/ui/src/reference/vendor/shadcn-tailwind.css"),
  );
  const actualSha256 = createHash("sha256").update(vendoredBytes).digest("hex");
  assert.equal(
    actualSha256,
    sourceJson.sha256,
    "packages/ui/src/reference/vendor/shadcn-tailwind.css must match SOURCE.json SHA-256 byte-for-byte",
  );
});

test("reference/index.css configures Tailwind scanning, @theme inline semantic colors, all 5 @utility blocks, and preserves origin/main :root palette", () => {
  const css = readRepoFile("packages/ui/src/reference/index.css");

  assert.match(
    css,
    /@source\s+"\.\.\/components\/";/u,
    'reference/index.css must include @source "../components/";',
  );
  assert.match(
    css,
    /@source\s+"\.\.\/lib\/";/u,
    'reference/index.css must include @source "../lib/";',
  );
  assert.match(
    css,
    /@source\s+"\.\.\/\.\.\/\.\.\/\.\.\/apps\/desktop\/src";/u,
    'reference/index.css must include @source "../../../../apps/desktop/src";',
  );

  const themeMatch = /@theme\s+inline\s*\{([\s\S]*?)\n\}/u.exec(css);
  assert(themeMatch, "reference/index.css must define an @theme inline block");
  const themeBlock = themeMatch[1];

  for (const mapping of [
    "--color-primary-hover: var(--primary-hover);",
    "--color-brand-mark: var(--brand-mark);",
    "--color-brand-text: var(--brand-text);",
    "--color-brand-vivid: var(--brand-vivid);",
    "--color-input-bg: var(--input-bg);",
    "--color-control-border: var(--control-border);",
    "--color-success: var(--success);",
    "--color-success-soft: var(--success-soft);",
    "--color-success-soft-fg: var(--success-soft-fg);",
    "--color-warning: var(--warning);",
    "--color-warning-soft: var(--warning-soft);",
    "--color-warning-soft-fg: var(--warning-soft-fg);",
    "--color-destructive-soft: var(--destructive-soft);",
    "--color-destructive-soft-fg: var(--destructive-soft-fg);",
    "--radius-card: var(--radius-card);",
    "--radius-badge: var(--radius-badge);",
    "--shadow-card: var(--shadow-card);",
    "--shadow-panel: var(--shadow-panel);",
    "--shadow-dialog: var(--shadow-dialog);",
  ]) {
    assert(
      themeBlock.includes(mapping),
      `@theme inline must declare ${mapping}`,
    );
  }

  for (const utilityName of [
    "cv-selected-25d",
    "cv-selected-25d-lift",
    "cv-selected-pill-25d",
    "cv-selected-tab-line-25d",
    "cv-selected-row-25d",
  ]) {
    const pattern = new RegExp(`@utility\\s+${utilityName}\\s*\\{`, "u");
    assert.match(
      css,
      pattern,
      `reference/index.css must define @utility ${utilityName}`,
    );
  }

  assert.doesNotMatch(
    css,
    /--control-border\s*:/u,
    "reference/index.css must NOT duplicate --control-border (already owned by reference/styles/tokens.css)",
  );

  assert.doesNotMatch(
    css,
    /--selected-surface-(?:edge|shadow|lift)\s*:/u,
    "reference/index.css must use PR #67 names (--selected-edge, --selected-shadow, --selected-lift) without --selected-surface-{edge,shadow,lift} aliases",
  );

  assert.doesNotMatch(
    css,
    /background-color\s*:\s*var\(--selected-surface-bg/u,
    "@utility cv-selected-* must use background: (not background-color:) so linear-gradient(--selected-surface-bg) renders validly",
  );
  for (const utilityName of [
    "cv-selected-25d",
    "cv-selected-tab-line-25d",
    "cv-selected-row-25d",
  ]) {
    const utilityPattern = new RegExp(
      `@utility\\s+${utilityName}\\s*\\{([\\s\\S]*?)\\n\\}`,
      "u",
    );
    const utilityMatch = utilityPattern.exec(css);
    assert(utilityMatch, `Missing @utility ${utilityName} block`);
    assert.match(
      utilityMatch[1],
      /\bbackground\s*:\s*var\(--selected-surface-bg,/u,
      `@utility ${utilityName} must use background: var(--selected-surface-bg, ...)`,
    );
  }

  const rootMatch = /:root\s*\{([\s\S]*?)\n\}/u.exec(css);
  assert(rootMatch, "reference/index.css must define :root");
  const rootBlock = rootMatch[1];
  for (const preservedToken of [
    "--background: rgb(253, 253, 255);",
    "--foreground: rgb(13, 13, 18);",
    "--card: rgb(255, 255, 255);",
    "--primary: rgb(15, 98, 254);",
    "--primary-foreground: rgb(243, 244, 246);",
    "--secondary: rgb(237, 235, 255);",
    "--muted: rgb(241, 241, 248);",
    "--destructive: rgb(239, 68, 68);",
    "--border: rgb(226, 226, 238);",
    "--input: rgb(226, 226, 238);",
    "--ring: rgb(15, 98, 254);",
    "--radius: 1.4rem;",
    "--shadow-xs: 0px 4px 15px 0px hsl(0 0% 0% / 0.07);",
  ]) {
    assert(
      rootBlock.includes(preservedToken),
      `:root must preserve origin/main value ${preservedToken}`,
    );
  }

  for (const alignedLightToken of [
    "--primary-hover: #15369b;",
    "--brand-mark: #1e49c9;",
    "--brand-text: #123fc4;",
    "--brand-vivid: #2e67ff;",
    "--destructive-soft: #fef1ed;",
    "--destructive-soft-fg: #921e0a;",
    "--success: #0f5e3d;",
    "--success-soft: #ecfaf2;",
    "--success-soft-fg: #0a5233;",
    "--warning: #784500;",
    "--warning-soft: #fff7e8;",
    "--warning-soft-fg: #6b3b00;",
    "--input-bg: #ffffff;",
    "--donut-track: #e6ebf2;",
    "--radius-card: 0.75rem;",
    "--radius-badge: 0.25rem;",
    "--selected-surface: #eef4ff;",
    "--selected-border: #6c91dc;",
    "--selected-surface-border: var(--selected-border);",
    "--selected-bevel-lip: #93b2ef;",
    "--selected-bevel-lip-deep: #6b90da;",
    "--selected-edge: #6b90da;",
    "--selected-lift: -1px;",
    "--selected-ink: #0f37b2;",
    "--selected-shadow:",
  ]) {
    assert(
      rootBlock.includes(alignedLightToken),
      `:root must align with PR #67 (claude/ui-tokens) value ${alignedLightToken}`,
    );
  }
  assert.match(
    rootBlock,
    /--selected-surface-bg:\s*linear-gradient\([\s\S]*?#ffffff\s+0%[\s\S]*?#f4f8ff\s+52%[\s\S]*?#e4eeff\s+100%/u,
    ":root --selected-surface-bg must match gemini/ui-tokens light linear-gradient",
  );

  const darkMatch = /\.dark\s*\{([\s\S]*?)\n\}/u.exec(css);
  assert(darkMatch, "reference/index.css must define .dark");
  const darkBlock = darkMatch[1];
  for (const alignedDarkToken of [
    "--primary-hover: #9bc0ff;",
    "--brand-mark: #5b93ff;",
    "--brand-text: #7faeff;",
    "--brand-vivid: #7faeff;",
    "--destructive-soft: #2a1412;",
    "--destructive-soft-fg: #ffb5a8;",
    "--success: #5ee09e;",
    "--success-soft: #0f2419;",
    "--success-soft-fg: #8cebbd;",
    "--warning: #f2c66d;",
    "--warning-soft: #281f0c;",
    "--warning-soft-fg: #f7d996;",
    "--input-bg: #10141e;",
    "--donut-track: #232b3a;",
    "--selected-surface: #1c2434;",
    "--selected-border: #46546b;",
    "--selected-surface-border: var(--selected-border);",
    "--selected-bevel-lip: #0d1119;",
    "--selected-bevel-lip-deep: #04060a;",
    "--selected-edge: #04060a;",
    "--selected-lift: -1px;",
    "--selected-ink: #f1f5f9;",
    "--selected-shadow:",
  ]) {
    assert(
      darkBlock.includes(alignedDarkToken),
      `.dark must align with PR #67 (claude/ui-tokens) value ${alignedDarkToken}`,
    );
  }
  assert.match(
    darkBlock,
    /--selected-surface-bg:\s*linear-gradient\([\s\S]*?#242d3e\s+0%[\s\S]*?#1c2434\s+52%[\s\S]*?#151c29\s+100%/u,
    ".dark --selected-surface-bg must match gemini/ui-tokens dark linear-gradient",
  );
});

test("components.json aliases and SHADCN_LICENSE.md MIT attribution are configured", () => {
  const componentsJson = JSON.parse(
    readRepoFile("packages/ui/components.json"),
  );
  assert.equal(componentsJson.aliases?.components, "@cv/ui/components");
  assert.equal(componentsJson.aliases?.ui, "@cv/ui/components/ui");
  assert.equal(componentsJson.aliases?.utils, "@cv/ui/lib/utils");
  assert.equal(componentsJson.aliases?.lib, "@cv/ui/lib");
  assert.equal(componentsJson.aliases?.hooks, "@cv/ui/hooks");

  const licensePath = repoPath(
    "packages/ui/src/components/ui/SHADCN_LICENSE.md",
  );
  assert(
    existsSync(licensePath),
    "packages/ui/src/components/ui/SHADCN_LICENSE.md must exist",
  );
  const licenseText = readFileSync(licensePath, "utf8");
  assert.match(
    licenseText,
    /MIT License/u,
    "SHADCN_LICENSE.md must state MIT License",
  );
  assert.match(
    licenseText,
    /shadcn/iu,
    "SHADCN_LICENSE.md must attribute shadcn",
  );
});

test("packages/ui/package.json preserves reference exports and adds zero new npm dependencies", () => {
  const uiPkg = JSON.parse(readRepoFile("packages/ui/package.json"));

  assert.equal(
    uiPkg.exports?.["./reference/*"],
    "./src/reference/*.tsx",
    "packages/ui/package.json must keep ./reference/* export",
  );
  assert.equal(
    uiPkg.exports?.["./reference/*.css"],
    "./src/reference/*.css",
    "packages/ui/package.json must keep ./reference/*.css export",
  );
  assert.equal(
    uiPkg.exports?.["./components/*"],
    "./src/components/*.tsx",
    "packages/ui/package.json must expose ./components/*",
  );
  assert.equal(
    uiPkg.exports?.["./components/ui/*"],
    "./src/components/ui/*.tsx",
    "packages/ui/package.json must expose ./components/ui/*",
  );
  assert.equal(
    uiPkg.exports?.["./lib/*"],
    "./src/lib/*.ts",
    "packages/ui/package.json must expose ./lib/*",
  );

  assert.deepEqual(
    uiPkg.dependencies,
    BASELINE_UI_DEPENDENCIES,
    "packages/ui/package.json must add zero new npm dependencies compared to origin/main",
  );
  assert.equal(
    uiPkg.devDependencies,
    undefined,
    "packages/ui/package.json must not introduce devDependencies",
  );
  assert.equal(
    uiPkg.optionalDependencies,
    undefined,
    "packages/ui/package.json must not introduce optionalDependencies",
  );
});

test("cn utility merges Tailwind classes cleanly", () => {
  const { cn } = loadTsModule("packages/ui/src/lib/utils.ts");
  assert.equal(
    typeof cn,
    "function",
    "packages/ui/src/lib/utils.ts must export cn",
  );
  assert.equal(cn("px-2 py-1", "px-4"), "py-1 px-4");
  const inactive = false;
  const active = true;
  assert.equal(
    cn("text-sm", inactive && "hidden", active && "font-semibold"),
    "text-sm font-semibold",
  );
});

test("StateNotice renders live/non-live ARIA roles and preview prefix behaviorally", () => {
  const { StateNotice } = loadTsModule(
    "packages/ui/src/components/StateNotice.tsx",
  );

  const quietHtml = renderToStaticMarkup(
    React.createElement(StateNotice, {
      kind: "info",
      title: "Đang tải",
      live: false,
    }),
  );
  assert.doesNotMatch(
    quietHtml,
    /\brole="/u,
    "StateNotice with live={false} must omit role",
  );
  assert.doesNotMatch(
    quietHtml,
    /\baria-live="/u,
    "StateNotice with live={false} must omit aria-live",
  );
  assert(quietHtml.includes("Đang tải"));

  const previewErrorHtml = renderToStaticMarkup(
    React.createElement(StateNotice, {
      kind: "error",
      title: "Lỗi kết nối",
      live: true,
      preview: true,
    }),
  );
  const [section] = findElements(previewErrorHtml, "section");
  assert(section, "StateNotice must render a <section> element");
  assert.equal(section.role, "alert");
  assert.equal(section["aria-live"], "polite");
  assert(
    previewErrorHtml.includes("Ví dụ: Lỗi kết nối"),
    "StateNotice with preview={true} must render 'Ví dụ: ' prefix",
  );

  const defaultSuccessHtml = renderToStaticMarkup(
    React.createElement(StateNotice, {
      kind: "success",
      title: "Đã lưu",
    }),
  );
  const [successSection] = findElements(defaultSuccessHtml, "section");
  assert.equal(successSection.role, "status");
  assert.equal(successSection["aria-live"], "polite");
  assert(!defaultSuccessHtml.includes("Ví dụ:"));
});

test("computeHitTargetPx self-test catches Round 1 padding-box border math regressions", () => {
  const xsBug = computeHitTargetPx("border min-h-8 after:-inset-1.5");
  assert.equal(
    xsBug.heightPx,
    42,
    "border (1px) + min-h-8 (32px) + after:-inset-1.5 (6px) must evaluate to 42px (< 44px)",
  );
  assert(xsBug.heightPx < 44);

  const iconSmBug = computeHitTargetPx("border size-9 after:-inset-1");
  assert.equal(
    iconSmBug.heightPx,
    42,
    "border (1px) + size-9 (36px) + after:-inset-1 (4px) must evaluate to 42px (< 44px)",
  );
  assert.equal(iconSmBug.widthPx, 42);
  assert(iconSmBug.heightPx < 44 && iconSmBug.widthPx < 44);

  const switchBug = computeHitTargetPx("border-2 h-6 after:-inset-y-2.5");
  assert.equal(
    switchBug.heightPx,
    40,
    "border-2 (2px) + h-6 (24px) + after:-inset-y-2.5 (10px) must evaluate to 40px (< 44px)",
  );
  assert(switchBug.heightPx < 44);
});

test("Button guarantees true >= 44px geometric hit target and 3px focus-visible outline across EVERY size key", () => {
  const { Button, buttonVariants } = loadTsModule(
    "packages/ui/src/components/ui/button.tsx",
  );

  const sizeKeys = [
    "default",
    "sm",
    "lg",
    "xs",
    "icon",
    "icon-sm",
    "icon-xs",
    "icon-lg",
  ];

  for (const size of sizeKeys) {
    const variantClasses = buttonVariants({ size });
    const variantBox = computeHitTargetPx(variantClasses);
    assert(
      variantBox.heightPx >= 44,
      `buttonVariants({ size: "${size}" }) geometric heightPx=${String(variantBox.heightPx)} must be >= 44 (classes: "${variantClasses}")`,
    );

    const html = renderToStaticMarkup(
      React.createElement(Button, { size }, `Nút ${size}`),
    );
    const [buttonEl] = findElements(html, "button");
    assert(buttonEl, `Button size="${size}" must render a <button>`);
    assert.equal(buttonEl["data-size"], size);

    const renderedBox = computeHitTargetPx(buttonEl.class);
    assert(
      renderedBox.heightPx >= 44,
      `<Button size="${size}"> geometric heightPx=${String(renderedBox.heightPx)} must be >= 44 (classes: "${buttonEl.class}")`,
    );
    if (size.startsWith("icon")) {
      assert(
        renderedBox.widthPx !== null && renderedBox.widthPx >= 44,
        `<Button size="${size}"> geometric widthPx=${String(renderedBox.widthPx)} must be >= 44 (classes: "${buttonEl.class}")`,
      );
    }
    assert(
      buttonEl.class
        .trim()
        .split(/\s+/u)
        .includes("focus-visible:outline-[3px]"),
      `<Button size="${size}"> must include focus-visible:outline-[3px]`,
    );
  }
});

test("Button, SelectTrigger, and ToggleGroupItem size='sm' render visually shorter (min-h-9 = 36px) than default (44px) while keeping >= 44px hit target", () => {
  const { Button } = loadTsModule("packages/ui/src/components/ui/button.tsx");
  const { Select, SelectTrigger, SelectValue } = loadTsModule(
    "packages/ui/src/components/ui/select.tsx",
  );
  const { ToggleGroup, ToggleGroupItem } = loadTsModule(
    "packages/ui/src/components/ui/toggle-group.tsx",
  );

  const tokensOf = (className) =>
    String(className).trim().split(/\s+/u).filter(Boolean);
  const visualHeightPx = (className) =>
    computeHitTargetPx(
      tokensOf(className)
        .filter((token) => !token.startsWith("after:"))
        .join(" "),
    ).heightPx;

  const [defaultButton] = findElements(
    renderToStaticMarkup(React.createElement(Button, null, "Lưu")),
    "button",
  );
  const [smButton] = findElements(
    renderToStaticMarkup(
      React.createElement(Button, { size: "sm" }, "Xem từng mục"),
    ),
    "button",
  );

  const [defaultSelect] = findElements(
    renderToStaticMarkup(
      React.createElement(
        Select,
        null,
        React.createElement(
          SelectTrigger,
          { "aria-label": "Mặc định" },
          React.createElement(SelectValue, { placeholder: "Chọn" }),
        ),
      ),
    ),
    "button",
  );
  const [smSelect] = findElements(
    renderToStaticMarkup(
      React.createElement(
        Select,
        null,
        React.createElement(
          SelectTrigger,
          { size: "sm", "aria-label": "Nhỏ" },
          React.createElement(SelectValue, { placeholder: "Chọn" }),
        ),
      ),
    ),
    "button",
  );

  const defaultToggleHtml = renderToStaticMarkup(
    React.createElement(
      ToggleGroup,
      { type: "single", size: "default" },
      React.createElement(ToggleGroupItem, { value: "a" }, "Mặc định"),
    ),
  );
  const smToggleHtml = renderToStaticMarkup(
    React.createElement(
      ToggleGroup,
      { type: "single", size: "sm" },
      React.createElement(ToggleGroupItem, { value: "a" }, "Nhỏ"),
    ),
  );
  const [defaultToggle] = findElements(defaultToggleHtml, "button").filter(
    (el) => el["data-slot"] === "cv-toggle-group-item",
  );
  const [smToggle] = findElements(smToggleHtml, "button").filter(
    (el) => el["data-slot"] === "cv-toggle-group-item",
  );
  const [smToggleRoot] = findElements(smToggleHtml, "div").filter(
    (el) => el["data-slot"] === "cv-toggle-group",
  );

  const rootTokens = tokensOf(smToggleRoot.class);
  assert(
    rootTokens.includes("overflow-visible"),
    `ToggleGroup root must use overflow-visible so sm ::after is not clipped, got "${smToggleRoot.class}"`,
  );
  assert(
    !rootTokens.includes("overflow-hidden"),
    `ToggleGroup root must not use overflow-hidden, got "${smToggleRoot.class}"`,
  );

  for (const [label, defaultEl, smEl] of [
    ["Button", defaultButton, smButton],
    ["SelectTrigger", defaultSelect, smSelect],
    ["ToggleGroupItem", defaultToggle, smToggle],
  ]) {
    const smTokens = tokensOf(smEl.class);
    assert(
      smTokens.includes("min-h-9"),
      `${label} size="sm" must use min-h-9 (36px), got "${smEl.class}"`,
    );
    assert(
      smTokens.includes("text-[0.8125rem]"),
      `${label} size="sm" must use text-[0.8125rem], got "${smEl.class}"`,
    );
    assert(
      !smTokens.includes("min-h-[44px]") && !smTokens.includes("min-h-11"),
      `${label} size="sm" must not keep 44px visual height, got "${smEl.class}"`,
    );

    const smVisual = visualHeightPx(smEl.class);
    const defaultVisual = visualHeightPx(defaultEl.class);
    assert.equal(
      smVisual,
      36,
      `${label} size="sm" visual box height must be 36px, got ${String(smVisual)}px`,
    );
    assert(
      smVisual < defaultVisual,
      `${label} size="sm" visual height (${String(smVisual)}px) must be shorter than default (${String(defaultVisual)}px)`,
    );

    const smHit = computeHitTargetPx(smEl.class);
    assert(
      smHit.heightPx >= 44,
      `${label} size="sm" hit target height (${String(smHit.heightPx)}px) must stay >= 44px`,
    );
    assert(
      smHit.widthPx === null || smHit.widthPx >= 44,
      `${label} size="sm" hit target width (${String(smHit.widthPx)}px) must stay >= 44px`,
    );
  }
});

test("Checkbox draws a 24x24px box, expands its hit target to 44x44px, and has a 3px focus-visible outline", () => {
  const { Checkbox } = loadTsModule(
    "packages/ui/src/components/ui/checkbox.tsx",
  );

  const html = renderToStaticMarkup(
    React.createElement(Checkbox, { "aria-label": "Chọn" }),
  );
  const [checkboxEl] = findElements(html, "button");
  assert(checkboxEl, "Checkbox must render a <button role='checkbox'>");
  assert.equal(checkboxEl.role, "checkbox");
  assert.equal(checkboxEl["aria-label"], "Chọn");

  const visualTokens = checkboxEl.class
    .split(/\s+/u)
    .filter((token) => !token.startsWith("after:"))
    .join(" ");
  const visualBox = computeHitTargetPx(visualTokens);
  assert.equal(
    visualBox.widthPx,
    24,
    `Checkbox visual box must stay 24px wide, got ${String(visualBox.widthPx)} ("${checkboxEl.class}")`,
  );
  assert.equal(
    visualBox.heightPx,
    24,
    `Checkbox visual box must stay 24px high, got ${String(visualBox.heightPx)} ("${checkboxEl.class}")`,
  );

  assert.match(checkboxEl.class, /\brelative\b/u);
  const checkboxBox = computeHitTargetPx(checkboxEl.class);
  assert(
    checkboxBox.widthPx >= 44 && checkboxBox.heightPx >= 44,
    `Checkbox hit target must be >= 44x44px, got ${String(checkboxBox.widthPx)}x${String(checkboxBox.heightPx)} ("${checkboxEl.class}")`,
  );
  assert.match(
    checkboxEl.class,
    /\bfocus-visible:outline-\[3px\]/u,
    "Checkbox must include focus-visible:outline-[3px]",
  );
});

test("Checkbox marks checked and indeterminate alike, shows a tick or a dash, and reports aria-checked", () => {
  const { Checkbox } = loadTsModule(
    "packages/ui/src/components/ui/checkbox.tsx",
  );
  const renderBox = (checked) => {
    const html = renderToStaticMarkup(
      React.createElement(Checkbox, { "aria-label": "Chọn", checked }),
    );
    const [root] = findElements(html, "button");
    const svgs = findElements(html, "svg");
    return { html, root, svgs };
  };
  const tokensOf = (className) => new Set(className.split(/\s+/u));
  const selectedTokens = [
    "data-[state=checked]:border-primary",
    "data-[state=checked]:bg-primary",
    "data-[state=indeterminate]:border-primary",
    "data-[state=indeterminate]:bg-primary",
  ];

  const unchecked = renderBox(false);
  assert.equal(unchecked.root["aria-checked"], "false");
  assert.equal(unchecked.root["data-state"], "unchecked");
  assert.equal(unchecked.svgs.length, 0, "an unchecked box draws no mark");

  const checked = renderBox(true);
  assert.equal(checked.root["aria-checked"], "true");
  assert.equal(checked.root["data-state"], "checked");

  const mixed = renderBox("indeterminate");
  assert.equal(mixed.root["aria-checked"], "mixed");
  assert.equal(mixed.root["data-state"], "indeterminate");

  for (const { root } of [unchecked, checked, mixed]) {
    const tokens = tokensOf(root.class);
    for (const token of selectedTokens) {
      assert(tokens.has(token), `Checkbox root must carry ${token}`);
    }
    assert(tokens.has("group/checkbox"), "root names the checkbox group");
    assert(tokens.has("focus-visible:outline-[3px]"));
    assert(tokens.has("after:-inset-3"), "44px hit target stays");
    assert.equal(root["data-cv-primitive"], "");
    assert.equal(root["data-slot"], "cv-checkbox");
  }

  for (const { svgs } of [checked, mixed]) {
    const tick = svgs.find((svg) => /\btabler-icon-check\b/u.test(svg.class));
    const dash = svgs.find((svg) => /\btabler-icon-minus\b/u.test(svg.class));
    assert(tick && dash, "the indicator holds both marks");
    assert.equal(tick["aria-hidden"], "true");
    assert.equal(dash["aria-hidden"], "true");
    assert.equal(
      tick.stroke,
      "currentColor",
      "the tick follows the text colour, also in forced colours",
    );
    assert.equal(
      dash.stroke,
      "currentColor",
      "the dash follows the text colour, also in forced colours",
    );
    const tickTokens = tokensOf(tick.class);
    const dashTokens = tokensOf(dash.class);
    assert(
      tickTokens.has("group-data-[state=indeterminate]/checkbox:hidden"),
      "the tick hides when the box is indeterminate",
    );
    assert(!tickTokens.has("hidden"), "the tick shows when the box is checked");
    assert(dashTokens.has("hidden"), "the dash is hidden by default");
    assert(
      dashTokens.has("group-data-[state=indeterminate]/checkbox:block"),
      "the dash shows when the box is indeterminate",
    );
  }
});

test("AlertDialogContent, like DialogContent, caps its height to the viewport and scrolls its own content", () => {
  const { AlertDialogContent } = loadTsModule(
    "packages/ui/src/components/ui/alert-dialog.tsx",
  );
  const { DialogContent } = loadTsModule(
    "packages/ui/src/components/ui/dialog.tsx",
  );
  const classOf = (element) =>
    new Set(element.props.children[1].props.className.split(/\s+/u));
  const alertTokens = classOf(AlertDialogContent({ children: "Nội dung" }));
  const dialogTokens = classOf(DialogContent({ children: "Nội dung" }));
  for (const token of [
    "fixed",
    "top-1/2",
    "-translate-y-1/2",
    "max-h-[90dvh]",
    "overflow-y-auto",
    "overscroll-contain",
  ]) {
    assert(alertTokens.has(token), `AlertDialogContent must carry ${token}`);
    assert(dialogTokens.has(token), `DialogContent must carry ${token}`);
  }
});

test("DropdownMenuContent, PopoverContent and popper SelectContent cap their height to the room Radix reports and scroll", () => {
  const { DropdownMenuContent } = loadTsModule(
    "packages/ui/src/components/ui/dropdown-menu.tsx",
  );
  const { PopoverContent } = loadTsModule(
    "packages/ui/src/components/ui/popover.tsx",
  );
  const { SelectContent } = loadTsModule(
    "packages/ui/src/components/ui/select.tsx",
  );
  // Each wrapper returns <Portal><Content className=…/></Portal>.
  const classOf = (element) =>
    new Set(element.props.children.props.className.split(/\s+/u));
  const cases = [
    [
      "DropdownMenuContent",
      classOf(DropdownMenuContent({ children: "Mục" })),
      "max-h-(--radix-dropdown-menu-content-available-height)",
    ],
    [
      "PopoverContent",
      classOf(PopoverContent({ children: "Nội dung" })),
      "max-h-(--radix-popover-content-available-height)",
    ],
    [
      "SelectContent (popper)",
      classOf(SelectContent({ children: "Mục" })),
      "max-h-[min(20rem,calc(var(--radix-select-content-available-height)_-_0.25rem))]",
    ],
  ];
  for (const [name, tokens, cap] of cases) {
    assert(tokens.has(cap), `${name} must carry ${cap}`);
    assert(tokens.has("overflow-y-auto"), `${name} must scroll`);
    assert(tokens.has("overscroll-contain"), `${name} keeps scroll inside`);
    assert(
      !tokens.has("overflow-hidden"),
      `${name} must not hide what runs past the cap`,
    );
    assert(!tokens.has("max-h-80"), `${name} has one height cap`);
  }
  const itemAligned = classOf(
    SelectContent({ children: "Mục", position: "item-aligned" }),
  );
  assert(
    itemAligned.has("max-h-80") && itemAligned.has("overflow-y-auto"),
    "item-aligned SelectContent keeps the 20rem cap; Radix fits it to the viewport",
  );
  assert(
    ![...itemAligned].some((token) => token.includes("available-height")),
    "item-aligned mode has no available-height variable to read",
  );
});

test("InfoHint and Switch render true >= 44x44px geometric hit targets accounting for border padding-box", () => {
  const { InfoHint } = loadTsModule(
    "packages/ui/src/components/ui/info-hint.tsx",
  );
  const { Switch } = loadTsModule("packages/ui/src/components/ui/switch.tsx");

  const infoHintHtml = renderToStaticMarkup(
    React.createElement(InfoHint, { label: "Trợ giúp" }, "Chi tiết"),
  );
  const [hintButton] = findElements(infoHintHtml, "button");
  assert(hintButton, "InfoHint must render a trigger <button>");
  assert.equal(hintButton["aria-label"], "Trợ giúp");
  assert.match(
    hintButton.class,
    /\brelative\b/u,
    "InfoHint trigger must be positioned relative for hit-area expansion",
  );
  const hintBox = computeHitTargetPx(hintButton.class);
  assert(
    hintBox.heightPx >= 44 && hintBox.widthPx !== null && hintBox.widthPx >= 44,
    `InfoHint trigger geometric target must be >= 44x44px, got ${String(hintBox.widthPx)}x${String(hintBox.heightPx)} ("${hintButton.class}")`,
  );
  assert.match(
    hintButton.class,
    /\bfocus-visible:outline-\[3px\]/u,
    "InfoHint trigger must include focus-visible:outline-[3px]",
  );

  const switchHtml = renderToStaticMarkup(
    React.createElement(Switch, { "aria-label": "Bật" }),
  );
  const [switchEl] = findElements(switchHtml, "button");
  assert(switchEl, "Switch must render a <button role='switch'>");
  assert.equal(switchEl.role, "switch");
  assert.equal(switchEl["aria-label"], "Bật");
  assert.match(
    switchEl.class,
    /\brelative\b/u,
    "Switch must be positioned relative for hit-area expansion",
  );
  const switchBox = computeHitTargetPx(switchEl.class);
  assert(
    switchBox.heightPx >= 44 &&
      switchBox.widthPx !== null &&
      switchBox.widthPx >= 44,
    `Switch geometric target must be >= 44x44px, got ${String(switchBox.widthPx)}x${String(switchBox.heightPx)} ("${switchEl.class}")`,
  );
  assert.match(
    switchEl.class,
    /\bfocus-visible:outline-\[3px\]/u,
    "Switch must include focus-visible:outline-[3px]",
  );
});

test("DonutChart omits aria-live, hides center from SR, shares normalized safeValue with computeDonutArcs, and uses >= 44px legend buttons", () => {
  const { DonutChart, computeDonutArcs } = loadTsModule(
    "packages/ui/src/components/ui/donut-chart.tsx",
  );

  const donutSource = readRepoFile(
    "packages/ui/src/components/ui/donut-chart.tsx",
  );
  assert.match(
    donutSource,
    /computeDonutArcs\(\s*normalizedSegments\b/u,
    "DonutChart must pass normalizedSegments (with precomputed safeValue) directly into computeDonutArcs",
  );
  assert.deepEqual(
    computeDonutArcs(
      [
        { key: "a", label: "Lỗi", value: Number.NaN, color: "#1e49c9" },
        { key: "b", label: "Âm", value: -5, color: "#0f5e3d" },
      ],
      300,
    ),
    [],
    "computeDonutArcs must produce no arcs for NaN/negative inputs",
  );

  const invalidHtml = renderToStaticMarkup(
    React.createElement(DonutChart, {
      ariaLabel: "Phân bổ",
      totalLabel: "hồ sơ",
      segments: [
        { key: "a", label: "Lỗi", value: Number.NaN, color: "#1e49c9" },
        { key: "b", label: "Âm", value: -5, color: "#0f5e3d" },
      ],
    }),
  );

  assert.doesNotMatch(
    invalidHtml,
    /\baria-live\b/u,
    "DonutChart must NOT render aria-live anywhere",
  );
  const visibleInvalidText = invalidHtml.replace(/<[^>]*>/gu, " ");
  assert(
    !invalidHtml.includes("NaN"),
    `DonutChart must never display "NaN": ${invalidHtml}`,
  );
  assert(
    !visibleInvalidText.includes("-5"),
    `DonutChart must never display negative values like "-5": ${visibleInvalidText}`,
  );
  assert.deepEqual(
    [...invalidHtml.matchAll(/<strong[^>]*>([^<]*)<\/strong>/gu)].map(
      (match) => match[1],
    ),
    ["0", "0"],
    "DonutChart must sanitize NaN and negative segment values to 0 in the legend",
  );

  const centerDiv = findElements(invalidHtml, "div").find(
    (el) => el["data-slot"] === "cv-donut-center",
  );
  assert(centerDiv, 'DonutChart must render data-slot="cv-donut-center"');
  assert.equal(
    centerDiv["aria-hidden"],
    "true",
    'data-slot="cv-donut-center" must set aria-hidden="true"',
  );

  const legendButtons = findElements(invalidHtml, "button").filter(
    (el) => el["data-slot"] === "cv-donut-legend-item",
  );
  assert.equal(legendButtons.length, 2, "Expected 2 legend buttons");
  for (const button of legendButtons) {
    const box = computeHitTargetPx(button.class);
    assert(
      box.heightPx >= 44,
      `DonutChart legend button geometric heightPx=${String(box.heightPx)} must be >= 44, got "${button.class}"`,
    );
  }

  const validHtml = renderToStaticMarkup(
    React.createElement(DonutChart, {
      ariaLabel: "Phân bổ",
      totalLabel: "hồ sơ",
      segments: [
        { key: "ok", label: "Đạt", value: 12, color: "#0f5e3d" },
        { key: "wait", label: "Chờ", value: 8, color: "#1e49c9" },
        { key: "bad", label: "Âm", value: -3, color: "#a6220a" },
      ],
    }),
  );
  assert.doesNotMatch(validHtml, /\baria-live\b/u);
  assert.match(validHtml, /role="img"/u);
  assert(validHtml.includes("20"));
  assert(validHtml.includes("(60%)"));
  assert(validHtml.includes("(40%)"));
  const renderedArcs = findElements(validHtml, "circle").filter(
    (el) => el["data-slot"] === "cv-donut-arc",
  );
  assert.equal(
    renderedArcs.length,
    2,
    "Negative segment must be excluded from SVG arcs while positive segments share normalized safeValue",
  );
});

test("ToggleGroupItem props override ToggleGroup context variant and size", () => {
  const { ToggleGroup, ToggleGroupItem } = loadTsModule(
    "packages/ui/src/components/ui/toggle-group.tsx",
  );

  const html = renderToStaticMarkup(
    React.createElement(
      ToggleGroup,
      { type: "single", variant: "outline", size: "default" },
      React.createElement(
        ToggleGroupItem,
        { value: "a", variant: "default", size: "sm" },
        "A",
      ),
      React.createElement(ToggleGroupItem, { value: "b" }, "B"),
    ),
  );

  const items = findElements(html, "button").filter(
    (el) => el["data-slot"] === "cv-toggle-group-item",
  );
  assert.equal(items.length, 2, "Expected 2 ToggleGroupItem buttons");

  const [itemA, itemB] = items;
  assert.match(
    itemA.class,
    /\bbg-transparent\b/u,
    `Item A with variant="default" must win over context variant="outline", got "${itemA.class}"`,
  );
  assert.doesNotMatch(
    itemA.class,
    /\bbg-card\b/u,
    `Item A with variant="default" must not receive outline bg-card, got "${itemA.class}"`,
  );
  const itemABox = computeHitTargetPx(itemA.class);
  assert(
    itemABox.heightPx >= 44,
    `Item A with size="sm" geometric heightPx=${String(itemABox.heightPx)} must be >= 44, got "${itemA.class}"`,
  );
  assert(
    itemA.class.trim().split(/\s+/u).includes("text-[0.8125rem]"),
    `Item A with size="sm" must carry text-[0.8125rem], got "${itemA.class}"`,
  );

  assert.match(
    itemB.class,
    /\bbg-card\b/u,
    `Item B without own variant must inherit context variant="outline", got "${itemB.class}"`,
  );
  const itemBBox = computeHitTargetPx(itemB.class);
  assert(
    itemBBox.heightPx >= 44,
    `Item B without own size geometric heightPx=${String(itemBBox.heightPx)} must be >= 44, got "${itemB.class}"`,
  );
  assert.match(
    itemA.class,
    /data-\[state=on\]:border-primary/u,
    "ToggleGroupItem must pair non-color border/weight indicators with cv-selected-pill-25d",
  );
  assert.match(itemA.class, /data-\[state=on\]:font-semibold/u);
  assert.match(itemA.class, /data-\[state=on\]:cv-selected-pill-25d/u);
});

test("Table only exposes scrollable focusable region when scrollable={true} and keeps non-color selected row cues", () => {
  const { Table, TableBody, TableRow, TableCell, TableCaption } = loadTsModule(
    "packages/ui/src/components/ui/table.tsx",
  );

  const defaultHtml = renderToStaticMarkup(
    React.createElement(
      Table,
      null,
      React.createElement(
        TableBody,
        null,
        React.createElement(
          TableRow,
          null,
          React.createElement(TableCell, null, "Ứng viên A"),
        ),
      ),
    ),
  );
  const defaultContainer = findElements(defaultHtml, "div").find(
    (el) => el["data-slot"] === "cv-table-container",
  );
  assert(defaultContainer, 'Table must render data-slot="cv-table-container"');
  assert.equal(
    defaultContainer.tabindex,
    undefined,
    "Default non-scrollable Table must NOT set tabIndex=0",
  );
  assert.equal(
    defaultContainer.role,
    undefined,
    'Default non-scrollable Table must NOT set role="region"',
  );
  assert.equal(
    defaultContainer["aria-label"],
    undefined,
    "Default non-scrollable Table must NOT set aria-label",
  );
  assert.equal(
    defaultContainer["aria-labelledby"],
    undefined,
    "Default non-scrollable Table must NOT set aria-labelledby",
  );

  const unlabeledScrollHtml = renderToStaticMarkup(
    React.createElement(
      Table,
      { scrollable: true },
      React.createElement(
        TableBody,
        null,
        React.createElement(
          TableRow,
          null,
          React.createElement(TableCell, null, "Ứng viên không nhãn"),
        ),
      ),
    ),
  );
  const unlabeledScrollContainer = findElements(
    unlabeledScrollHtml,
    "div",
  ).find((el) => el["data-slot"] === "cv-table-container");
  assert(unlabeledScrollContainer);
  assert.equal(
    unlabeledScrollContainer.tabindex,
    undefined,
    "Scrollable Table without containerLabel or TableCaption must NOT create an unnamed tabIndex=0 stop",
  );
  assert.equal(
    unlabeledScrollContainer.role,
    undefined,
    'Scrollable Table without explicit containerLabel or TableCaption must NOT emit role="region"',
  );
  assert.equal(
    unlabeledScrollContainer["aria-label"],
    undefined,
    "Scrollable Table without explicit containerLabel must NOT emit aria-label",
  );
  assert.equal(
    unlabeledScrollContainer["aria-labelledby"],
    undefined,
    "Scrollable Table without TableCaption must NOT emit aria-labelledby",
  );

  const blankLabelScrollHtml = renderToStaticMarkup(
    React.createElement(
      Table,
      { scrollable: true, containerLabel: "   " },
      React.createElement(
        TableBody,
        null,
        React.createElement(
          TableRow,
          null,
          React.createElement(TableCell, null, "Ứng viên khoảng trắng"),
        ),
      ),
    ),
  );
  const blankLabelContainer = findElements(blankLabelScrollHtml, "div").find(
    (el) => el["data-slot"] === "cv-table-container",
  );
  assert.equal(blankLabelContainer?.tabindex, undefined);
  assert.equal(blankLabelContainer?.role, undefined);
  assert.equal(blankLabelContainer?.["aria-label"], undefined);
  assert.equal(blankLabelContainer?.["aria-labelledby"], undefined);

  const captionScrollHtml = renderToStaticMarkup(
    React.createElement(
      Table,
      { scrollable: true },
      React.createElement(TableCaption, null, "Danh sách ứng viên phỏng vấn"),
      React.createElement(
        TableBody,
        null,
        React.createElement(
          TableRow,
          null,
          React.createElement(TableCell, null, "Ứng viên C"),
        ),
      ),
    ),
  );
  const captionContainer = findElements(captionScrollHtml, "div").find(
    (el) => el["data-slot"] === "cv-table-container",
  );
  const captionEl = findElements(captionScrollHtml, "caption").find(
    (el) => el["data-slot"] === "cv-table-caption",
  );
  assert(captionContainer && captionEl, "Expected Table container and caption");
  assert.equal(
    captionContainer.tabindex,
    "0",
    "Scrollable Table with TableCaption must receive tabIndex=0",
  );
  assert.equal(
    captionContainer.role,
    "region",
    'Scrollable Table with TableCaption must receive role="region"',
  );
  assert.equal(captionContainer["aria-label"], undefined);
  assert(
    captionEl.id && captionContainer["aria-labelledby"] === captionEl.id,
    `Scrollable Table aria-labelledby="${String(captionContainer["aria-labelledby"])}" must match caption id="${String(captionEl.id)}"`,
  );

  const scrollableHtml = renderToStaticMarkup(
    React.createElement(
      Table,
      { scrollable: true, containerLabel: "Bảng ứng viên" },
      React.createElement(
        TableBody,
        null,
        React.createElement(
          TableRow,
          { "data-state": "selected" },
          React.createElement(TableCell, null, "Ứng viên B"),
        ),
      ),
    ),
  );
  const scrollContainer = findElements(scrollableHtml, "div").find(
    (el) => el["data-slot"] === "cv-table-container",
  );
  assert(
    scrollContainer,
    'Scrollable Table must render data-slot="cv-table-container"',
  );
  assert.equal(scrollContainer.tabindex, "0");
  assert.equal(scrollContainer.role, "region");
  assert.equal(scrollContainer["aria-label"], "Bảng ứng viên");

  const [selectedRow] = findElements(scrollableHtml, "tr");
  assert(selectedRow, "TableRow must render <tr>");
  assert.match(selectedRow.class, /data-\[state=selected\]:border-l-4/u);
  assert.match(selectedRow.class, /data-\[state=selected\]:border-l-primary/u);
  assert.match(selectedRow.class, /data-\[state=selected\]:font-medium/u);
  assert.match(
    selectedRow.class,
    /data-\[state=selected\]:cv-selected-row-25d/u,
  );
});

test("BrandLogo, Progress, and Tabs render visible fallbacks and non-color active states", () => {
  const { BrandLogo } = loadTsModule(
    "packages/ui/src/components/BrandLogo.tsx",
  );
  const { Progress } = loadTsModule(
    "packages/ui/src/components/ui/progress.tsx",
  );
  const { Tabs, TabsList, TabsTrigger, TabsContent } = loadTsModule(
    "packages/ui/src/components/ui/tabs.tsx",
  );

  const logoHtml = renderToStaticMarkup(React.createElement(BrandLogo, null));
  const [logoSpan] = findElements(logoHtml, "span");
  assert(logoSpan, "BrandLogo must render a <span> container");
  assert.match(
    logoSpan.class,
    /bg-\[var\(--brand-mark,\s*#1e49c9\)\]/u,
    `BrandLogo must include visible fallback bg-[var(--brand-mark,#1e49c9)], got "${logoSpan.class}"`,
  );
  assert.match(logoHtml, /<svg\b/u, "BrandLogo must render an inline SVG mark");
  assert.doesNotMatch(logoHtml, /https?:\/\//u);

  const progressHtml = renderToStaticMarkup(
    React.createElement(Progress, {
      value: 60,
      max: 100,
      "aria-label": "Tiến độ",
    }),
  );
  const progressDivs = findElements(progressHtml, "div");
  const root = progressDivs.find((el) => el["data-slot"] === "cv-progress");
  const indicator = progressDivs.find(
    (el) => el["data-slot"] === "cv-progress-indicator",
  );
  assert(root && indicator, "Progress must render root and indicator divs");
  assert.equal(root.role, "progressbar");
  assert.match(
    indicator.class,
    /\bbg-primary\b/u,
    `Progress indicator must use bg-primary, got "${indicator.class}"`,
  );
  assert.equal(indicator.style, "transform:translateX(-40%)");

  const tabsHtml = renderToStaticMarkup(
    React.createElement(
      Tabs,
      { defaultValue: "one" },
      React.createElement(
        TabsList,
        { variant: "line" },
        React.createElement(TabsTrigger, { value: "one" }, "Mục 1"),
      ),
      React.createElement(TabsContent, { value: "one" }, "Nội dung 1"),
    ),
  );
  const [tabTrigger] = findElements(tabsHtml, "button");
  assert(tabTrigger, "TabsTrigger must render a <button>");
  assert.equal(tabTrigger["data-state"], "active");
  assert.match(tabTrigger.class, /data-\[state=active\]:border-primary/u);
  assert.match(tabTrigger.class, /data-\[state=active\]:bg-card/u);
  assert.match(tabTrigger.class, /data-\[state=active\]:font-semibold/u);
  assert.match(
    tabTrigger.class,
    /data-\[state=active\]:cv-selected-tab-line-25d/u,
  );
});

test("DropdownMenuItem destructive and SelectItem/SelectTrigger guarantee non-color focus/highlight rings and 44px targets", () => {
  const { DropdownMenuItem } = loadTsModule(
    "packages/ui/src/components/ui/dropdown-menu.tsx",
  );
  const { Select, SelectTrigger, SelectValue, SelectItem } = loadTsModule(
    "packages/ui/src/components/ui/select.tsx",
  );

  const destructiveEl = DropdownMenuItem({
    variant: "destructive",
    children: "Xóa hồ sơ",
  });
  const destructiveClass = String(destructiveEl.props.className ?? "");
  assert.match(
    destructiveClass,
    /\bfocus:bg-destructive-soft\b/u,
    `Destructive DropdownMenuItem must include focus:bg-destructive-soft, got "${destructiveClass}"`,
  );
  assert.match(
    destructiveClass,
    /\btext-destructive-soft-fg\b/u,
    `Destructive DropdownMenuItem must include text-destructive-soft-fg, got "${destructiveClass}"`,
  );
  assert.match(
    destructiveClass,
    /\bfocus-visible:outline-\[3px\]/u,
    `Destructive DropdownMenuItem must include focus-visible:outline-[3px], got "${destructiveClass}"`,
  );
  assert.match(
    destructiveClass,
    /\bdata-\[highlighted\]:ring-inset\b/u,
    `Destructive DropdownMenuItem must include data-[highlighted]:ring-inset, got "${destructiveClass}"`,
  );
  assert.match(
    destructiveClass,
    /\bdata-\[highlighted\]:ring-destructive\b/u,
    `Destructive DropdownMenuItem must include data-[highlighted]:ring-destructive, got "${destructiveClass}"`,
  );

  const defaultMenuEl = DropdownMenuItem({ children: "Xem chi tiết" });
  const defaultMenuClass = String(defaultMenuEl.props.className ?? "");
  assert.match(defaultMenuClass, /\bfocus-visible:outline-\[3px\]/u);
  assert.match(defaultMenuClass, /\bdata-\[highlighted\]:ring-inset\b/u);

  const selectItemEl = SelectItem({ value: "hn", children: "Hà Nội" });
  const selectItemClass = String(selectItemEl.props.className ?? "");
  assert.match(
    selectItemClass,
    /\bfocus-visible:outline-\[3px\]/u,
    `SelectItem must include focus-visible:outline-[3px], got "${selectItemClass}"`,
  );
  assert.match(
    selectItemClass,
    /\bdata-\[highlighted\]:ring-inset\b/u,
    `SelectItem must include data-[highlighted]:ring-inset, got "${selectItemClass}"`,
  );
  assert.match(
    selectItemClass,
    /\bdata-\[highlighted\]:ring-ring\b/u,
    `SelectItem must include data-[highlighted]:ring-ring, got "${selectItemClass}"`,
  );

  const selectTriggerHtml = renderToStaticMarkup(
    React.createElement(
      Select,
      null,
      React.createElement(
        SelectTrigger,
        { size: "sm", "aria-label": "Lọc khu vực" },
        React.createElement(SelectValue, { placeholder: "Chọn" }),
      ),
    ),
  );
  const [triggerEl] = findElements(selectTriggerHtml, "button");
  assert(triggerEl, "SelectTrigger must render a <button>");
  const triggerBox = computeHitTargetPx(triggerEl.class);
  assert(
    triggerBox.heightPx >= 44,
    `SelectTrigger size="sm" geometric heightPx=${String(triggerBox.heightPx)} must be >= 44, got "${triggerEl.class}"`,
  );
  assert.match(triggerEl.class, /\bfocus-visible:outline-\[3px\]/u);
});

test("UI primitives use ZERO trailing ! suffixes, use cv-* data-slot and data-cv-primitive, support tailwind-merge, and base.css stays unlayered", () => {
  const trailingBangUtilityPattern = /[A-Za-z0-9\]\)]!(?=[\s"'`]|$)/gu;
  // Self-test detector against Round 1 `!` patterns
  assert.match(
    'className="min-h-8! text-sm! text-[var(--selected-ink,#0f37b2)]!"',
    trailingBangUtilityPattern,
  );

  const uiDir = repoPath("packages/ui/src/components/ui");
  const uiFiles = readdirSync(uiDir)
    .filter((name) => name.endsWith(".tsx"))
    .sort();
  assert(uiFiles.length >= 24, "Expected at least 24 UI primitive .tsx files");

  for (const fileName of uiFiles) {
    const relPath = `packages/ui/src/components/ui/${fileName}`;
    const source = readRepoFile(relPath);
    const matches = [...source.matchAll(trailingBangUtilityPattern)].map(
      (match) => match[0],
    );
    assert.deepEqual(
      matches,
      [],
      `${relPath} must contain ZERO trailing ! utility suffixes, found: ${matches.join(", ")}`,
    );
    for (const slotMatch of source.matchAll(/data-slot="([^"]+)"/gu)) {
      assert(
        slotMatch[1].startsWith("cv-"),
        `${relPath} must isolate data-slot="${slotMatch[1]}" with "cv-" prefix`,
      );
    }
  }

  const { Button } = loadTsModule("packages/ui/src/components/ui/button.tsx");
  const buttonHtml = renderToStaticMarkup(
    React.createElement(
      Button,
      { className: "text-base font-normal" },
      "Ghi đè kiểu chữ",
    ),
  );
  const [overriddenButton] = findElements(buttonHtml, "button");
  assert(overriddenButton, "Button must render a <button>");
  assert.equal(
    overriddenButton["data-slot"],
    "cv-button",
    'Button must expose isolated data-slot="cv-button"',
  );
  assert.equal(
    overriddenButton["data-cv-primitive"],
    "",
    "Button must emit data-cv-primitive attribute",
  );
  const buttonTokens = overriddenButton.class.trim().split(/\s+/u);
  assert(
    buttonTokens.includes("text-base"),
    `Button caller className must keep text-base, got "${overriddenButton.class}"`,
  );
  assert(
    !buttonTokens.includes("text-sm"),
    `Button caller text-base must replace default text-sm via tailwind-merge, got "${overriddenButton.class}"`,
  );
  assert(
    buttonTokens.includes("font-normal"),
    `Button caller className must keep font-normal, got "${overriddenButton.class}"`,
  );
  assert(
    !buttonTokens.includes("font-semibold"),
    `Button caller font-normal must replace default font-semibold via tailwind-merge, got "${overriddenButton.class}"`,
  );

  const { Tabs, TabsList, TabsTrigger } = loadTsModule(
    "packages/ui/src/components/ui/tabs.tsx",
  );
  const tabsHtml = renderToStaticMarkup(
    React.createElement(
      Tabs,
      { defaultValue: "a" },
      React.createElement(
        TabsList,
        { variant: "line" },
        React.createElement(
          TabsTrigger,
          { value: "a", className: "font-normal" },
          "Tab A",
        ),
      ),
    ),
  );
  const [overriddenTab] = findElements(tabsHtml, "button");
  assert(overriddenTab, "TabsTrigger must render a <button>");
  assert.equal(overriddenTab["data-slot"], "cv-tabs-trigger");
  assert.equal(overriddenTab["data-cv-primitive"], "");
  const tabTokens = overriddenTab.class.trim().split(/\s+/u);
  assert(
    tabTokens.includes("font-normal"),
    `TabsTrigger caller className must keep font-normal, got "${overriddenTab.class}"`,
  );
  assert(
    !tabTokens.includes("font-medium"),
    `TabsTrigger caller font-normal must replace default font-medium via tailwind-merge, got "${overriddenTab.class}"`,
  );

  const { Input } = loadTsModule("packages/ui/src/components/ui/input.tsx");
  const [renderedInput] = findElements(
    renderToStaticMarkup(React.createElement(Input, { "aria-label": "Tên" })),
    "input",
  );
  assert.equal(renderedInput?.["data-slot"], "cv-input");
  assert.equal(renderedInput?.["data-cv-primitive"], "");

  const { CardTitle } = loadTsModule("packages/ui/src/components/ui/card.tsx");
  const [renderedCardTitle] = findElements(
    renderToStaticMarkup(React.createElement(CardTitle, null, "Tiêu đề")),
    "h3",
  );
  assert.equal(renderedCardTitle?.["data-slot"], "cv-card-title");
  assert.equal(renderedCardTitle?.["data-cv-primitive"], "");

  const baseCss = readRepoFile("packages/ui/src/reference/styles/base.css");
  assert.doesNotMatch(
    baseCss,
    /@layer\s+base\b/u,
    "packages/ui/src/reference/styles/base.css must NOT wrap rules in @layer base so existing main portals and overlays stay pixel-identical",
  );
  const normalizedBaseCss = canonicalizeCssSelector(baseCss);
  for (const requiredBaseRule of [
    "button:where(:not([data-cv-primitive]))",
    "input:where(:not([data-cv-primitive]))",
    "select:where(:not([data-cv-primitive]))",
    "textarea:where(:not([data-cv-primitive]))",
    "a:where(:not([data-cv-primitive])):focus-visible",
    `h2${CV_LEGACY_WHERE}`,
    `p${CV_LEGACY_WHERE}`,
    '[data-slot="button"],',
    "font: inherit;",
    "min-height: 44px;",
    "white-space: normal;",
    "outline: 3px solid var(--ring);",
  ]) {
    assert(
      normalizedBaseCss.includes(requiredBaseRule),
      `Unlayered base.css must contain "${requiredBaseRule}"`,
    );
  }
});

test("packages/ui/src/index.tsx preserves existing exports and exposes new non-colliding primitives", () => {
  const indexSource = readRepoFile("packages/ui/src/index.tsx");

  assert.match(
    indexSource,
    /export\s+function\s+UIProvider\b/u,
    "packages/ui/src/index.tsx must still export UIProvider",
  );
  assert.match(
    indexSource,
    /export\s+function\s+usePresentation\b/u,
    "packages/ui/src/index.tsx must still export usePresentation",
  );
  assert.match(
    indexSource,
    /export\s+function\s+StatusMessage\b/u,
    "packages/ui/src/index.tsx must still export StatusMessage",
  );
  assert.match(
    indexSource,
    /export\s+\*\s+from\s+"\.\/presentation"/u,
    'packages/ui/src/index.tsx must still re-export * from "./presentation"',
  );
  assert.match(
    indexSource,
    /export\s+\{\s*cn\s*\}\s+from\s+"\.\/lib\/utils"/u,
    "packages/ui/src/index.tsx must export cn from ./lib/utils",
  );
  assert.match(
    indexSource,
    /BrandLogo[\s\S]*from\s+"\.\/components\/BrandLogo"/u,
    "packages/ui/src/index.tsx must export BrandLogo",
  );
  assert.match(
    indexSource,
    /StateNotice\s+as\s+UiStateNotice[\s\S]*from\s+"\.\/components\/StateNotice"/u,
    "packages/ui/src/index.tsx must export UiStateNotice without colliding with ./controls StateNotice",
  );
  assert.match(
    indexSource,
    /DonutChart[\s\S]*from\s+"\.\/components\/ui\/donut-chart"/u,
    "packages/ui/src/index.tsx must export DonutChart",
  );
  assert.match(
    indexSource,
    /InfoHint[\s\S]*from\s+"\.\/components\/ui\/info-hint"/u,
    "packages/ui/src/index.tsx must export InfoHint",
  );
});

test("Tailwind compile() deterministically compiles reference/index.css and emits component hit-target, semantic color, and cv-selected-* rules", async () => {
  const indexCssPath = repoPath("packages/ui/src/reference/index.css");
  const indexCss = readFileSync(indexCssPath, "utf8");

  const compiler = await compileTailwindCss(indexCss, {
    base: path.dirname(indexCssPath),
    from: indexCssPath,
    async loadStylesheet(id, base) {
      const filePath = resolveTailwindStylesheet(id, base);
      return {
        path: filePath,
        base: path.dirname(filePath),
        content: readFileSync(filePath, "utf8"),
      };
    },
  });

  const requiredCandidates = [
    "min-h-[44px]",
    "min-h-9",
    "after:-inset-[7px]",
    "after:-inset-[5px]",
    "after:-inset-y-[5px]",
    "after:-inset-x-[1px]",
    "after:-inset-y-3",
    "after:-inset-x-[2px]",
    "after:-inset-2.5",
    "bg-destructive-soft",
    "text-destructive-soft-fg",
    "text-success",
    "bg-success-soft",
    "text-success-soft-fg",
    "text-warning",
    "bg-warning-soft",
    "text-warning-soft-fg",
    "data-[state=active]:cv-selected-tab-line-25d",
    "cv-selected-25d",
    "cv-selected-25d-lift",
    "cv-selected-pill-25d",
    "cv-selected-row-25d",
  ];

  const uiDir = repoPath("packages/ui/src/components/ui");
  const allUiSource = readdirSync(uiDir)
    .filter((name) => name.endsWith(".tsx"))
    .map((name) => readFileSync(path.join(uiDir, name), "utf8"))
    .join("\n");

  for (const candidate of [
    "min-h-[44px]",
    "min-h-9",
    "after:-inset-[7px]",
    "after:-inset-[5px]",
    "after:-inset-y-[5px]",
    "after:-inset-x-[1px]",
    "after:-inset-y-3",
    "after:-inset-x-[2px]",
    "after:-inset-2.5",
    "bg-destructive-soft",
    "text-success",
    "data-[state=active]:cv-selected-tab-line-25d",
  ]) {
    assert(
      allUiSource.includes(candidate),
      `Expected candidate "${candidate}" to be present in packages/ui/src/components/ui/*.tsx`,
    );
  }

  const compiledCss = compiler.build(requiredCandidates);

  for (const [label, pattern] of [
    ["min-h-[44px]", /\.min-h-\\\[44px\\\]\s*\{[^}]*min-height:\s*44px/u],
    [
      "min-h-9",
      /\.min-h-9\s*\{[^}]*min-height:\s*(?:calc\(var\(--spacing\)\s*\*\s*9\)|2\.25rem)/u,
    ],
    [
      "after:-inset-[7px]",
      /\.after\\:-inset-\\\[7px\\\][^{]*\{[^}]*inset:\s*(?:-7px|calc\(7px \* -1\))/u,
    ],
    [
      "after:-inset-[5px]",
      /\.after\\:-inset-\\\[5px\\\][^{]*\{[^}]*inset:\s*(?:-5px|calc\(5px \* -1\))/u,
    ],
    [
      "after:-inset-y-[5px]",
      /\.after\\:-inset-y-\\\[5px\\\][^{]*\{[^}]*inset-block:\s*(?:-5px|calc\(5px \* -1\))/u,
    ],
    [
      "after:-inset-x-[1px]",
      /\.after\\:-inset-x-\\\[1px\\\][^{]*\{[^}]*inset-inline:\s*(?:-1px|calc\(1px \* -1\))/u,
    ],
    [
      "after:-inset-y-3",
      /\.after\\:-inset-y-3[^{]*\{[^}]*inset-block:\s*calc\(var\(--spacing\)\s*\*\s*-3\)/u,
    ],
    [
      "after:-inset-x-[2px]",
      /\.after\\:-inset-x-\\\[2px\\\][^{]*\{[^}]*inset-inline:\s*(?:-2px|calc\(2px \* -1\))/u,
    ],
    [
      "after:-inset-2.5",
      /\.after\\:-inset-2\\\.5[^{]*\{[^}]*inset:\s*calc\(var\(--spacing\)\s*\*\s*-2\.5\)/u,
    ],
    [
      "bg-destructive-soft",
      /\.bg-destructive-soft\s*\{[^}]*background-color:\s*var\(--destructive-soft\)/u,
    ],
    [
      "text-destructive-soft-fg",
      /\.text-destructive-soft-fg\s*\{[^}]*color:\s*var\(--destructive-soft-fg\)/u,
    ],
    ["text-success", /\.text-success\s*\{[^}]*color:\s*var\(--success\)/u],
    [
      "bg-success-soft",
      /\.bg-success-soft\s*\{[^}]*background-color:\s*var\(--success-soft\)/u,
    ],
    [
      "text-success-soft-fg",
      /\.text-success-soft-fg\s*\{[^}]*color:\s*var\(--success-soft-fg\)/u,
    ],
    ["text-warning", /\.text-warning\s*\{[^}]*color:\s*var\(--warning\)/u],
    [
      "bg-warning-soft",
      /\.bg-warning-soft\s*\{[^}]*background-color:\s*var\(--warning-soft\)/u,
    ],
    [
      "text-warning-soft-fg",
      /\.text-warning-soft-fg\s*\{[^}]*color:\s*var\(--warning-soft-fg\)/u,
    ],
    [
      "data-[state=active]:cv-selected-tab-line-25d",
      /\.data-\\\[state\\=active\\\]\\:cv-selected-tab-line-25d[^{]*\{[^}]*background:\s*var\(--selected-surface-bg,/u,
    ],
    [
      "cv-selected-25d",
      /\.cv-selected-25d\s*\{[^}]*background:\s*var\(--selected-surface-bg,/u,
    ],
    [
      "cv-selected-row-25d",
      /\.cv-selected-row-25d\s*\{[^}]*background:\s*var\(--selected-surface-bg,/u,
    ],
    ["cv-selected-pill-25d", /\.cv-selected-pill-25d\s*\{/u],
    ["cv-selected-25d-lift", /\.cv-selected-25d-lift\s*\{/u],
  ]) {
    assert.match(
      compiledCss,
      pattern,
      `Tailwind compile() output must emit compiled CSS rule for ${label}`,
    );
  }
});

test("built desktop CSS (when dist is present) emits scanned Tailwind component classes, semantic colors, and cv-selected-* utilities", (t) => {
  const assetsDir = repoPath("apps/desktop/dist/assets");
  if (!existsSync(assetsDir)) {
    t.skip("apps/desktop/dist not built yet");
    return;
  }

  const cssFiles = readdirSync(assetsDir).filter(
    (name) => name.startsWith("index-") && name.endsWith(".css"),
  );
  if (cssFiles.length === 0) {
    t.skip("apps/desktop/dist not built yet");
    return;
  }

  const newestDistMtimeMs = Math.max(
    ...cssFiles.map(
      (fileName) => statSync(path.join(assetsDir, fileName)).mtimeMs,
    ),
  );
  const uiDir = repoPath("packages/ui/src/components/ui");
  const uiSourceMtimes = [
    statSync(repoPath("packages/ui/src/reference/index.css")).mtimeMs,
    ...readdirSync(uiDir)
      .filter((name) => name.endsWith(".tsx"))
      .map((name) => statSync(path.join(uiDir, name)).mtimeMs),
  ];
  if (Math.max(...uiSourceMtimes) > newestDistMtimeMs) {
    t.skip(
      "apps/desktop/dist is older than packages/ui sources; rebuild desktop to verify dist CSS",
    );
    return;
  }

  const combinedCss = cssFiles
    .map((fileName) => readFileSync(path.join(assetsDir, fileName), "utf8"))
    .join("\n");

  for (const expectedRule of [
    "min-h-\\[44px\\]",
    "min-h-9",
    "after\\:-inset-\\[7px\\]",
    "after\\:-inset-\\[5px\\]",
    "after\\:-inset-y-\\[5px\\]",
    "after\\:-inset-x-\\[1px\\]",
    "after\\:-inset-y-3",
    "bg-destructive-soft",
    "text-success",
    "cv-selected-tab-line-25d",
    "cv-selected-25d",
    "cv-selected-pill-25d",
    "cv-selected-row-25d",
  ]) {
    assert(
      combinedCss.includes(expectedRule),
      `Compiled desktop CSS (${cssFiles.join(", ")}) must contain generated rule "${expectedRule}"`,
    );
  }
});

/*
 * Isolation of the redesign primitives and migrated screens ([data-cv-screen]) from legacy CSS.
 *
 * Bare-tag-subject rules in packages/ui/src/reference/styles/{base,workspace,details}.css and
 * packages/ui/src/styles.css use the D1 wrapper
 * :where(:not([data-cv-primitive], [data-cv-screen] :not([data-cv-legacy], [data-cv-legacy] *))),
 * while D3 safety rules use :where(:not([data-cv-primitive])). :where() adds no specificity, so
 * for every unmarked legacy element each rule matches identically, with the same specificity and
 * in the same order. The tests below prove each rule equals the baseline copy in
 * tests/fixtures/ui-baseline/ once wrappers are removed (this branch is rebased onto
 * origin/main e6de7c9; base.main.css and styles.main.css are byte copies of the pre-isolation
 * main baseline, and workspace.main.css and details.main.css are byte copies of pre-PR-#75
 * origin/main df88e6a4 / ac0ad99, unchanged by PR #72/#73/#74 before PR #75 merged #0 into e6de7c9).
 *
 * packages/ui/src/tokens.css (PR #67) has no unscoped bare-tag rule: every bare-tag
 * subject is under html[data-ui="v2"] (allow-listed below). Its v2 focus rules
 * (html[data-ui="v2"] :where(button, a, ...):focus-visible and the two high-contrast
 * copies) end the tag list with the same :where(:not([data-cv-primitive])), so marked
 * primitives keep their own focus outline: the unlayered outline-offset: 2px would move the
 * inset outline of SelectItem and DropdownMenuItem outside the item, where the scrolling
 * menu clips it. Every other tokens.css selector that names a global tag — including
 * html[data-ui="v2"] button:active for reduced motion — is allow-listed in
 * TOKENS_TAG_ALLOWLIST below with its reason, and a new one fails the test.
 *
 * Known limit after #0b (gemini/ui-legacy-scope-tags): base.css, styles.css, workspace.css,
 * and details.css D1-wrap 100% of non-D3 bare-tag-subject rules (including class-scoped
 * descendants such as ".sidebar button", ".empty-content p", ".public-main h1", and
 * ".new-workspace ...") plus the A2 universal-selector exception (.new-workspace *,
 * *::before, *::after); D3 safety rules use PRIM-only, while D3 globals and 2 mixed
 * :is(...) subject selectors (workspace.css ~L1582, details.css ~L78) stay unwrapped.
 * Legacy CSS that can still reach primitives and [data-cv-screen] descendants (measured on
 * origin/main e6de7c9):
 * - packages/ui/src/reference/styles/screens.css (2,303 lines, 206 bare-tag-subject);
 * - apps/desktop/src/reference-live.css (729 lines, 48 bare-tag-subject);
 * - packages/ui/src/design.css (458 lines, 101 .cv-* selectors incl. 25 bare-tag descendants
 *   — migrated screens must not use .cv-* classes);
 * - packages/ui/src/reference/styles/brand.css (57 lines, 12 selectors incl. 6 bare-tag-subject
 *   such as .logo-mark > svg);
 * - per-screen apps/desktop/src/<screen>/style.css (12 files, 4,108 lines, 208 bare-tag-subject
 *   selectors incl. support/style.css [308 lines, 3 bare-tag] and announcements/style.css
 *   [195 lines, 0 bare-tag] from PR #73), plus 4 auxiliary screen CSS files, since removed (overview.css,
 *   candidates/reference-profile.css, companies/reference-layout.css,
 *   positions/reference-details.css: 539 lines, 41 bare-tag-subject), these legacy rules stay
 *   as they are until the screens move to the new interface in the future.
 *
 * The workspace.main.css and details.main.css fixtures are snapshots of ac0ad99
 * (immediately before PR #75); this series stops after #0b.
 */

const CV_PRIMITIVE_WHERE = ":where(:not([data-cv-primitive]))";
const CV_LEGACY_WHERE =
  ":where(:not([data-cv-primitive], [data-cv-screen] :not([data-cv-legacy], [data-cv-legacy] *)))";
const CV_LEGACY_WHERE_RE =
  /:where\(\s*:not\(\s*\[data-cv-primitive\]\s*,\s*\[data-cv-screen\]\s+:not\(\s*\[data-cv-legacy\]\s*,\s*\[data-cv-legacy\]\s+\*\s*\)\s*\)\s*\)/gu;
const CV_PRIMITIVE_WHERE_RE =
  /:where\(\s*:not\(\s*\[data-cv-primitive\]\s*\)\s*\)/gu;

function canonicalizeCssSelector(selector) {
  return collapseCssWhitespace(selector)
    .replace(/\(\s+/gu, "(")
    .replace(/\s+\)/gu, ")")
    .replace(/\s+,/gu, ",");
}

function stripLegacyWrappers(css) {
  return css.replace(CV_LEGACY_WHERE_RE, "").replace(CV_PRIMITIVE_WHERE_RE, "");
}

const GLOBAL_TAG_NAMES = [
  "button",
  "input",
  "select",
  "textarea",
  "a",
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "small",
];
const BASELINE_FIXTURES = [
  {
    current: "packages/ui/src/reference/styles/base.css",
    fixture: "tests/fixtures/ui-baseline/base.main.css",
    sha256: "edba3b5f44ec6bb7679d0242e6207fad1ad26e78b7a0fafcc8016d57b4db0c4b",
  },
  {
    current: "packages/ui/src/styles.css",
    fixture: "tests/fixtures/ui-baseline/styles.main.css",
    sha256: "9078130522d9d31c8707e930e8d4664f8f676c85c29c9e87c24a6114fa231963",
    extraBeforeImports: [
      "@layer properties, theme, base, components, utilities",
    ],
    extraAfterImports: ['@import "./screen-typography.css" layer(components)'],
  },
  {
    current: "packages/ui/src/reference/styles/workspace.css",
    fixture: "tests/fixtures/ui-baseline/workspace.main.css",
    sha256: "194a53f1dc32362d0800ff51dabb39de7f66f2c7fdfd91ee23b7bef7392aa8c1",
  },
  {
    current: "packages/ui/src/reference/styles/details.css",
    fixture: "tests/fixtures/ui-baseline/details.main.css",
    sha256: "99de0477c6b2b61368ce46f39d3cd041be7b215236c580b1e20a2c66a968a145",
  },
];

const LIGHTNING_D1_WRAPPER_JSON = JSON.stringify({
  type: "pseudo-class",
  kind: "where",
  selectors: [
    [
      {
        type: "pseudo-class",
        kind: "not",
        selectors: [
          [
            {
              type: "attribute",
              namespace: null,
              name: "data-cv-primitive",
              operation: null,
            },
          ],
          [
            {
              type: "attribute",
              namespace: null,
              name: "data-cv-screen",
              operation: null,
            },
            { type: "combinator", value: "descendant" },
            {
              type: "pseudo-class",
              kind: "not",
              selectors: [
                [
                  {
                    type: "attribute",
                    namespace: null,
                    name: "data-cv-legacy",
                    operation: null,
                  },
                ],
                [
                  {
                    type: "attribute",
                    namespace: null,
                    name: "data-cv-legacy",
                    operation: null,
                  },
                  { type: "combinator", value: "descendant" },
                  { type: "universal" },
                ],
              ],
            },
          ],
        ],
      },
    ],
  ],
});

const LIGHTNING_PRIM_WRAPPER_JSON = JSON.stringify({
  type: "pseudo-class",
  kind: "where",
  selectors: [
    [
      {
        type: "pseudo-class",
        kind: "not",
        selectors: [
          [
            {
              type: "attribute",
              namespace: null,
              name: "data-cv-primitive",
              operation: null,
            },
          ],
        ],
      },
    ],
  ],
});

function formatLightningSelector(selector) {
  const res = transformLightningCss({
    filename: "selector.css",
    code: Buffer.from("a{display:block}"),
    visitor: {
      Rule: {
        style(rule) {
          rule.value.selectors = [selector];
          return rule;
        },
      },
    },
  });
  return res.code
    .toString("utf8")
    .replace(/\s*\{[\s\S]*$/u, "")
    .trim();
}

function formatLightningMediaQuery(query) {
  const res = transformLightningCss({
    filename: "media.css",
    code: Buffer.from("@media screen{a{display:block}}"),
    visitor: {
      Rule: {
        media(rule) {
          rule.value.query = query;
          return rule;
        },
      },
    },
  });
  return res.code.toString("utf8").split("{")[0].trim();
}

function getLightningSubjectCompound(selector) {
  let lastCombinator = -1;
  for (let i = 0; i < selector.length; i += 1) {
    if (selector[i].type === "combinator") {
      lastCombinator = i;
    }
  }
  return selector.slice(lastCombinator + 1);
}

/** Criterion (Item 6): subject compound is a bare tag (or :is/:where of bare tags), no class/attr/id. */
function isBareTagSubjectAst(selector) {
  const subject = getLightningSubjectCompound(selector);
  let hasTag = false;
  let hasClassAttrId = false;
  for (const part of subject) {
    if (part.type === "type") {
      hasTag = true;
    } else if (
      part.type === "class" ||
      part.type === "attribute" ||
      part.type === "id"
    ) {
      hasClassAttrId = true;
    } else if (
      part.type === "pseudo-class" &&
      (part.kind === "is" || part.kind === "where")
    ) {
      if (part.selectors.every((sub) => isBareTagSubjectAst(sub))) {
        hasTag = true;
      } else if (
        part.selectors.some((sub) =>
          sub.some(
            (p) =>
              p.type === "class" || p.type === "attribute" || p.type === "id",
          ),
        )
      ) {
        hasClassAttrId = true;
      }
    }
  }
  return hasTag && !hasClassAttrId;
}

/** True when the subject compound contains :is()/:where() mixing bare-tag and non-bare branches. */
function isMixedIsSubjectAst(selector) {
  const subject = getLightningSubjectCompound(selector);
  for (const part of subject) {
    if (
      part.type === "pseudo-class" &&
      (part.kind === "is" || part.kind === "where")
    ) {
      const someBare = part.selectors.some((sub) => isBareTagSubjectAst(sub));
      const someNonBare = part.selectors.some(
        (sub) => !isBareTagSubjectAst(sub),
      );
      if (someBare && someNonBare) {
        return true;
      }
    }
  }
  return false;
}

function hasNestedCvWrapper(comp) {
  const serialized = JSON.stringify(comp);
  if (
    serialized === LIGHTNING_D1_WRAPPER_JSON ||
    serialized === LIGHTNING_PRIM_WRAPPER_JSON
  ) {
    return true;
  }
  if (Array.isArray(comp?.selectors)) {
    return comp.selectors.some((sub) =>
      sub.some((child) => hasNestedCvWrapper(child)),
    );
  }
  return false;
}

/** Parses CSS via lightningcss into ordered selector entries with wrapper kind & AST metadata. */
function extractLightningSelectorEntries(relPath) {
  const entries = [];
  const absPath = repoPath(relPath);
  const walk = (rules, ctx) => {
    for (const rule of rules) {
      if (rule.type === "style") {
        for (const selector of rule.value.selectors) {
          const lastCombinatorIndex = selector.findLastIndex(
            (comp) => comp.type === "combinator",
          );
          let wrap = "none";
          let wrapperAfterPseudoElement = false;
          let wrapperOutsideSubject = false;
          let seenPseudoElement = false;
          const stripped = [];
          for (let i = 0; i < selector.length; i += 1) {
            const comp = selector[i];
            const serialized = JSON.stringify(comp);
            const isD1 = serialized === LIGHTNING_D1_WRAPPER_JSON;
            const isPrim = serialized === LIGHTNING_PRIM_WRAPPER_JSON;
            if (isD1 || isPrim) {
              wrap = isD1 ? "d1" : "prim";
              if (seenPseudoElement) {
                wrapperAfterPseudoElement = true;
              }
              if (i < lastCombinatorIndex) {
                wrapperOutsideSubject = true;
              }
              continue;
            }
            if (i < lastCombinatorIndex && hasNestedCvWrapper(comp)) {
              wrapperOutsideSubject = true;
            }
            if (comp.type === "pseudo-element") {
              seenPseudoElement = true;
            }
            stripped.push(comp);
          }
          const formatted = formatLightningSelector(stripped);
          const key = ctx ? `${ctx} | ${formatted}` : formatted;
          entries.push({
            ctx,
            selector: formatted,
            key,
            wrap,
            wrapperAfterPseudoElement,
            wrapperOutsideSubject,
            bareTag: isBareTagSubjectAst(stripped),
            mixedIsSubject: isMixedIsSubjectAst(stripped),
          });
        }
      } else if (rule.type === "media") {
        const mq = formatLightningMediaQuery(rule.value.query);
        walk(rule.value.rules, ctx ? `${ctx} > ${mq}` : mq);
      }
    }
  };
  transformLightningCss({
    filename: absPath,
    code: readFileSync(absPath),
    visitor: {
      StyleSheet(sheet) {
        walk(sheet.rules, "");
      },
    },
  });
  return entries;
}

function collapseCssWhitespace(text) {
  return text.replace(/\s+/gu, " ").trim();
}

function splitCssTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = "";
  for (const ch of text) {
    if (quote) {
      current += ch;
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(" || ch === "[") {
      depth += 1;
    } else if (ch === ")" || ch === "]") {
      depth -= 1;
    } else if (ch === separator && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts.map(collapseCssWhitespace).filter(Boolean);
}

/** Parses CSS into ordered rules: { selectors, declarations } | { atRule, rules } | { statement }. */
function parseCssRules(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//gu, "");
  let index = 0;
  const parseBlock = () => {
    const rules = [];
    let prelude = "";
    while (index < text.length) {
      const ch = text[index];
      if (ch === "}") {
        index += 1;
        return rules;
      }
      if (ch === ";") {
        if (prelude.trim()) {
          rules.push({ statement: collapseCssWhitespace(prelude) });
        }
        prelude = "";
        index += 1;
        continue;
      }
      if (ch === "{") {
        index += 1;
        const head = collapseCssWhitespace(prelude);
        prelude = "";
        if (head.startsWith("@") && !head.startsWith("@font-face")) {
          rules.push({ atRule: head, rules: parseBlock() });
          continue;
        }
        let body = "";
        let depth = 0;
        while (index < text.length && !(text[index] === "}" && depth === 0)) {
          if (text[index] === "{") {
            depth += 1;
          } else if (text[index] === "}") {
            depth -= 1;
          }
          body += text[index];
          index += 1;
        }
        index += 1;
        rules.push({
          selectors: splitCssTopLevel(head, ","),
          declarations: splitCssTopLevel(body, ";"),
        });
        continue;
      }
      prelude += ch;
      index += 1;
    }
    return rules;
  };
  return parseBlock();
}

function flattenCssRules(rules, context = []) {
  return rules.flatMap((rule) =>
    rule.rules
      ? flattenCssRules(rule.rules, [...context, rule.atRule])
      : [{ ...rule, context }],
  );
}

/** Mirrors the browser for bare tag rules, primitive-only (D3) wrappers, and D1 wrappers. */
function matchesWrappedTagSelector(selector, element) {
  const canonical = canonicalizeCssSelector(selector);
  const match = /^([a-z][a-z0-9]*)(.*)$/u.exec(canonical);
  if (!match || match[1] !== element.tag) {
    return false;
  }
  const rest = match[2];
  if (rest === "") {
    return true;
  }
  if (rest === CV_PRIMITIVE_WHERE) {
    return !Object.hasOwn(element.attrs, "data-cv-primitive");
  }
  if (rest === CV_LEGACY_WHERE) {
    if (Object.hasOwn(element.attrs, "data-cv-primitive")) {
      return false;
    }
    return !(element.inScreen && !element.inLegacy);
  }
  return false;
}

test("base.css, styles.css, workspace.css, and details.css rules are identical to the baseline fixtures once the D1/primitive wrappers are removed, and lightningcss AST locks every wrapped selector", () => {
  for (const {
    current,
    fixture,
    sha256,
    extraBeforeImports = [],
    extraAfterImports = [],
  } of BASELINE_FIXTURES) {
    const fixtureBytes = readFileSync(repoPath(fixture));
    assert.equal(
      createHash("sha256").update(fixtureBytes).digest("hex"),
      sha256,
      `${fixture} must stay a byte copy of the baseline file on origin/main`,
    );

    const currentCss = readRepoFile(current);
    assert.match(
      currentCss,
      /\/\*\s*Scope criterion:/u,
      `${current} must declare the 1-line Scope criterion header comment`,
    );

    const stripped = stripLegacyWrappers(currentCss);
    let currentRules = flattenCssRules(parseCssRules(stripped));
    const baselineRules = flattenCssRules(
      parseCssRules(fixtureBytes.toString("utf8")),
    );
    assert(baselineRules.length > 10, `${fixture} must parse into rules`);

    if (extraBeforeImports.length > 0) {
      for (let i = 0; i < extraBeforeImports.length; i += 1) {
        assert.deepEqual(
          currentRules[i],
          { statement: extraBeforeImports[i], context: [] },
          `${current} must place ${extraBeforeImports[i]} before all @import statements`,
        );
      }
      currentRules = currentRules.slice(extraBeforeImports.length);
    }

    if (extraAfterImports.length > 0) {
      const importCountBefore = baselineRules.filter((rule) =>
        rule.statement?.startsWith("@import "),
      ).length;
      for (let i = 0; i < extraAfterImports.length; i += 1) {
        assert.deepEqual(
          currentRules[importCountBefore + i],
          { statement: extraAfterImports[i], context: [] },
          `${current} must include ${extraAfterImports[i]} immediately after existing @import statements`,
        );
      }
      currentRules = [
        ...currentRules.slice(0, importCountBefore),
        ...currentRules.slice(importCountBefore + extraAfterImports.length),
      ];
    }

    assert.equal(
      currentRules.length,
      baselineRules.length,
      `${current} must keep the same number of rules as baseline fixture`,
    );
    baselineRules.forEach((baselineRule, position) => {
      assert.deepEqual(
        currentRules[position],
        baselineRule,
        `${current} rule #${String(position + 1)} must equal baseline fixture after removing wrappers`,
      );
    });
  }

  // LightningCSS AST lock across all 4 files (criterion-generated via isBareTagSubjectAst):
  // removing, mutating, placing after a pseudo-element, or placing ANY D1/primitive wrapper
  // before the last combinator (wrapperOutsideSubject) fails the assertions below.
  // Mixed :is(...) subjects are locked against an explicit exception list per file.

  // 1. base.css: 100% of bare-tag-subject selectors wrapped, minus D3 globals and D3 safety rules.
  const baseCur = extractLightningSelectorEntries(
    "packages/ui/src/reference/styles/base.css",
  );
  const baseMain = extractLightningSelectorEntries(
    "tests/fixtures/ui-baseline/base.main.css",
  );
  assert.deepEqual(
    baseCur.map((e) => e.key),
    baseMain.map((e) => e.key),
    "base.css stripped selectors must match base.main.css via lightningcss",
  );
  assert.equal(
    baseCur.filter((e) => e.wrapperAfterPseudoElement).length,
    0,
    "base.css must never place a wrapper after a pseudo-element",
  );
  const baseWrapperOutsideSubject = baseCur
    .filter((e) => e.wrapperOutsideSubject)
    .map((e) => e.key);
  assert.deepEqual(
    baseWrapperOutsideSubject,
    [],
    "base.css wrapperOutsideSubject must be empty (every D1/primitive wrapper must sit on the subject compound)",
  );
  assert.deepEqual(
    baseCur
      .filter((e) => e.mixedIsSubject)
      .map((e) => ({ key: e.key, wrap: e.wrap })),
    [],
    "base.css mixed :is(...) subject exception list must stay unchanged",
  );
  const baseRules = flattenCssRules(
    parseCssRules(readRepoFile("packages/ui/src/reference/styles/base.css")),
  );
  const findBaseRule = (decl) =>
    baseRules.find((rule) => rule.declarations?.includes(decl));
  const baseSafetyDecls = [
    "font: inherit",
    "cursor: pointer",
    "cursor: default",
    "outline: 3px solid var(--ring)",
    "min-height: 44px",
    "white-space: normal",
  ];
  const baseMainRules = flattenCssRules(
    parseCssRules(readRepoFile("tests/fixtures/ui-baseline/base.main.css")),
  );
  const baseD3PrimExpected = baseMainRules
    .filter((rule) =>
      baseSafetyDecls.some((decl) => rule.declarations?.includes(decl)),
    )
    .flatMap((rule) => rule.selectors)
    .filter((sel) => sel !== '[data-slot="button"]');
  const baseD3Unwrapped = new Set([
    "body",
    "svg",
    "main",
    "section",
    "aside",
    "div",
  ]);
  const baseRemainingPrim = [...baseD3PrimExpected];
  const baseExpectedD1 = baseMain
    .filter((e) => {
      if (!e.bareTag || baseD3Unwrapped.has(e.key)) {
        return false;
      }
      const primIdx = baseRemainingPrim.indexOf(e.key);
      if (primIdx !== -1) {
        baseRemainingPrim.splice(primIdx, 1);
        return false;
      }
      return true;
    })
    .map((e) => e.key);
  const baseActualD1 = baseCur.filter((e) => e.wrap === "d1").map((e) => e.key);
  const baseActualPrim = baseCur
    .filter((e) => e.wrap === "prim")
    .map((e) => e.key);
  assert.deepEqual(
    baseActualD1,
    baseExpectedD1,
    "base.css D1-wrapped selectors must match 100% of non-D3 bare-tag-subject selectors",
  );
  assert.deepEqual(
    baseActualPrim,
    baseD3PrimExpected,
    "base.css D3 safety selectors must keep :where(:not([data-cv-primitive])) ONLY",
  );
  assert.equal(baseActualD1.length, 14);
  assert.equal(baseActualPrim.length, 15);

  // 2. styles.css: 100% of bare-tag-subject selectors wrapped, minus D3 globals/safety (Item 4 & Item 6).
  const stylesCur = extractLightningSelectorEntries(
    "packages/ui/src/styles.css",
  );
  const stylesMain = extractLightningSelectorEntries(
    "tests/fixtures/ui-baseline/styles.main.css",
  );
  assert.deepEqual(
    stylesCur.map((e) => e.key),
    stylesMain.map((e) => e.key),
    "styles.css stripped selectors must match styles.main.css via lightningcss",
  );
  assert.equal(
    stylesCur.filter((e) => e.wrapperAfterPseudoElement).length,
    0,
    "styles.css must never place a wrapper after a pseudo-element",
  );
  const stylesWrapperOutsideSubject = stylesCur
    .filter((e) => e.wrapperOutsideSubject)
    .map((e) => e.key);
  assert.deepEqual(
    stylesWrapperOutsideSubject,
    [],
    "styles.css wrapperOutsideSubject must be empty (every D1/primitive wrapper must sit on the subject compound)",
  );
  assert.deepEqual(
    stylesCur
      .filter((e) => e.mixedIsSubject)
      .map((e) => ({ key: e.key, wrap: e.wrap })),
    [],
    "styles.css mixed :is(...) subject exception list must stay unchanged",
  );
  const stylesD3Unwrapped = new Set(["body"]);
  const stylesD3PrimExpected = [
    "button:focus-visible",
    "a:focus-visible",
    "@media (prefers-reduced-motion: reduce) | button:active",
  ];
  const stylesExpectedD1 = stylesMain
    .filter(
      (e) =>
        e.bareTag &&
        !stylesD3Unwrapped.has(e.key) &&
        !stylesD3PrimExpected.includes(e.key),
    )
    .map((e) => e.key);
  const stylesActualD1 = stylesCur
    .filter((e) => e.wrap === "d1")
    .map((e) => e.key);
  const stylesActualPrim = stylesCur
    .filter((e) => e.wrap === "prim")
    .map((e) => e.key);
  assert.deepEqual(
    stylesActualD1,
    stylesExpectedD1,
    "styles.css D1-wrapped selectors must match 100% of non-D3 bare-tag-subject selectors (including .sidebar nav x2 and .status-message svg)",
  );
  assert.deepEqual(
    stylesActualPrim,
    stylesD3PrimExpected,
    "styles.css button:focus-visible, a:focus-visible, and reduced-motion button:active must use :where(:not([data-cv-primitive])) ONLY",
  );
  assert.equal(stylesActualD1.length, 15);
  assert.equal(stylesActualPrim.length, 3);

  // 3. workspace.css: 100% criterion-generated AST deepEqual lock (D1 + D3 PRIM-only + A2 * exception).
  // Locked team-lead classification: legacy focus rules (.new-workspace ... :focus-visible,
  // .new-workspace h1:focus) stay D1 because base.css D3 rules already provide the 3px focus ring
  // for bare tags in [data-cv-screen]; mixed :is(...) subject selector (~L1582) stays unwrapped.
  const wsCur = extractLightningSelectorEntries(
    "packages/ui/src/reference/styles/workspace.css",
  );
  const wsMain = extractLightningSelectorEntries(
    "tests/fixtures/ui-baseline/workspace.main.css",
  );
  assert.deepEqual(
    wsCur.map((e) => e.key),
    wsMain.map((e) => e.key),
    "workspace.css stripped selectors must match workspace.main.css via lightningcss",
  );
  assert.equal(
    wsCur.filter((e) => e.wrapperAfterPseudoElement).length,
    0,
    "workspace.css must never place a wrapper after a pseudo-element",
  );
  const wsWrapperOutsideSubject = wsCur
    .filter((e) => e.wrapperOutsideSubject)
    .map((e) => e.key);
  assert.deepEqual(
    wsWrapperOutsideSubject,
    [],
    "workspace.css wrapperOutsideSubject must be empty (every D1/primitive wrapper must sit on the subject compound)",
  );
  const wsMixedIsExceptions = [
    {
      key: '.new-workspace :is(.demo-strip, .global-header, .workspace-nav, .context-line, .work-heading, .overview-band, .overview-band > div, .new-table-wrap, .new-table th, .new-table td, .today-panel > button, .editorial-note, .paper-panel, .profile-banner, .position-item, .line-action, .document-column, .document-paper, .document-paper hr, .document-paper footer, .evaluation-column, .evaluation-score, .evidence-card, .inline-note, .review-bottom, .compare-select, .report-intro, .new-notice, .logo-mark, .status-label, .public-nav, .job-list button, .job-detail, .public-form, .receipt-box, .quoted-evidence, .evaluation-column [role="tablist"], .evaluation-column [role="tab"])',
      wrap: "none",
    },
  ];
  assert.deepEqual(
    wsCur
      .filter((e) => e.mixedIsSubject)
      .map((e) => ({ key: e.key, wrap: e.wrap })),
    wsMixedIsExceptions,
    "workspace.css mixed :is(...) subject exception list must stay unchanged",
  );
  const wsD3Unwrapped = new Set(["body"]);
  const wsD3PrimExpected = [
    "@media (forced-colors: active) | .realm-options label",
  ];
  const wsA2UniversalExceptions = new Set([
    ".new-workspace *",
    ".new-workspace :before",
    ".new-workspace :after",
  ]);
  const wsExpectedD1 = wsMain
    .filter(
      (e) =>
        (e.bareTag &&
          !wsD3Unwrapped.has(e.key) &&
          !wsD3PrimExpected.includes(e.key)) ||
        wsA2UniversalExceptions.has(e.key),
    )
    .map((e) => e.key);
  const wsActualD1 = wsCur.filter((e) => e.wrap === "d1").map((e) => e.key);
  const wsActualPrim = wsCur.filter((e) => e.wrap === "prim").map((e) => e.key);
  assert.deepEqual(
    wsActualD1,
    wsExpectedD1,
    "workspace.css D1-wrapped selectors must match 100% of non-D3 bare-tag-subject selectors plus A2 exceptions",
  );
  assert.deepEqual(
    wsActualPrim,
    wsD3PrimExpected,
    "workspace.css D3 forced-colors accessibility rule (.realm-options label) must use :where(:not([data-cv-primitive])) ONLY",
  );
  assert.equal(wsActualD1.length, 144);
  assert.equal(wsActualPrim.length, 1);
  // Decision A2: documented .new-workspace * / *::before / *::after exception stays D1-wrapped.
  for (const a2Selector of wsA2UniversalExceptions) {
    assert(
      wsActualD1.includes(a2Selector),
      `workspace.css must keep Decision A2 exception "${a2Selector}" D1-wrapped`,
    );
  }
  // Attribute-subject selectors unwrapped per #0b criterion; D3 forced-colors .evidence-card stays untouched.
  for (const unwrappedKey of [
    ".new-workspace button[aria-current]:focus-visible",
    '.new-workspace [tabindex="0"]:focus-visible',
    "@media (forced-colors: active) | .evidence-card",
  ]) {
    const entry = wsCur.find((e) => e.key === unwrappedKey);
    assert(entry, `workspace.css must retain "${unwrappedKey}"`);
    assert.equal(
      entry.wrap,
      "none",
      `workspace.css selector "${unwrappedKey}" must stay unwrapped`,
    );
  }
  assert.equal(
    wsCur.filter(
      (e) => e.bareTag && e.wrap === "none" && !wsD3Unwrapped.has(e.key),
    ).length,
    0,
    "workspace.css must have 0 remaining unwrapped bare-tag-subject selectors outside D3 globals",
  );

  // 4. details.css: 100% criterion-generated AST deepEqual lock (D1).
  // Locked team-lead classification: legacy focus rules (.position-search input:focus-visible,
  // .new-workspace ... :focus-visible) stay D1 because base.css D3 rules already provide the 3px
  // focus ring for bare tags in [data-cv-screen]; mixed :is(...) subject selector (~L78) stays unwrapped.
  const dtCur = extractLightningSelectorEntries(
    "packages/ui/src/reference/styles/details.css",
  );
  const dtMain = extractLightningSelectorEntries(
    "tests/fixtures/ui-baseline/details.main.css",
  );
  assert.deepEqual(
    dtCur.map((e) => e.key),
    dtMain.map((e) => e.key),
    "details.css stripped selectors must match details.main.css via lightningcss",
  );
  assert.equal(
    dtCur.filter((e) => e.wrapperAfterPseudoElement).length,
    0,
    "details.css must never place a wrapper after a pseudo-element",
  );
  const dtWrapperOutsideSubject = dtCur
    .filter((e) => e.wrapperOutsideSubject)
    .map((e) => e.key);
  assert.deepEqual(
    dtWrapperOutsideSubject,
    [],
    "details.css wrapperOutsideSubject must be empty (every D1/primitive wrapper must sit on the subject compound)",
  );
  const dtMixedIsExceptions = [
    {
      key: '@media (prefers-reduced-motion: no-preference) | .new-workspace :is(.animated-navigation > button, [data-slot="button"]):not(:disabled):active',
      wrap: "none",
    },
  ];
  assert.deepEqual(
    dtCur
      .filter((e) => e.mixedIsSubject)
      .map((e) => ({ key: e.key, wrap: e.wrap })),
    dtMixedIsExceptions,
    "details.css mixed :is(...) subject exception list must stay unchanged",
  );
  const dtExpectedD1 = dtMain.filter((e) => e.bareTag).map((e) => e.key);
  const dtActualD1 = dtCur.filter((e) => e.wrap === "d1").map((e) => e.key);
  const dtActualPrim = dtCur.filter((e) => e.wrap === "prim").map((e) => e.key);
  assert.deepEqual(
    dtActualD1,
    dtExpectedD1,
    "details.css D1-wrapped selectors must match 100% of bare-tag-subject selectors",
  );
  assert.deepEqual(dtActualPrim, []);
  assert.equal(dtActualD1.length, 75);
  const dtSearchInput = dtCur.find(
    (e) => e.key === '.new-workspace .position-search > input[type="search"]',
  );
  assert(dtSearchInput, "details.css must retain search input selector");
  assert.equal(
    dtSearchInput.wrap,
    "none",
    'details.css attribute-subject selector input[type="search"] must stay unwrapped',
  );
  assert.equal(
    dtCur.filter((e) => e.bareTag && e.wrap === "none").length,
    0,
    "details.css must have 0 remaining unwrapped bare-tag-subject selectors",
  );

  // D3 verification on base.css:
  // 1) L17-45 safety rules keep ONLY :where(:not([data-cv-primitive])) (not D1 screen exclusion).
  // 2) *, body, svg, main/section/aside/div, and prefers-reduced-motion remain unwrapped.
  for (const [label, decl] of [
    ["font: inherit", "font: inherit"],
    ["cursor: pointer", "cursor: pointer"],
    ["cursor: default", "cursor: default"],
    ["3px focus ring", "outline: 3px solid var(--ring)"],
    ["min-height: 44px", "min-height: 44px"],
    ["white-space: normal", "white-space: normal"],
  ]) {
    const rule = findBaseRule(decl);
    assert(rule, `base.css must keep D3 safety rule (${label})`);
    for (const selector of rule.selectors) {
      const canonical = canonicalizeCssSelector(selector);
      assert(
        !canonical.includes("[data-cv-screen]"),
        `base.css D3 safety rule (${label}) must NOT exclude [data-cv-screen]: "${canonical}"`,
      );
      if (canonical !== '[data-slot="button"]') {
        assert(
          canonical.includes(CV_PRIMITIVE_WHERE),
          `base.css D3 safety rule (${label}) must still exclude [data-cv-primitive]: "${canonical}"`,
        );
      }
    }
  }
  assert.deepEqual(
    findBaseRule("box-sizing: border-box")?.selectors,
    ["*"],
    "base.css * rule must remain unwrapped (D3)",
  );
  assert.deepEqual(
    findBaseRule("font-size: 16px")?.selectors,
    ["body"],
    "base.css body rule must remain unwrapped (D3)",
  );
  assert.deepEqual(
    findBaseRule("flex-shrink: 0")?.selectors,
    ["svg"],
    "base.css svg rule must remain unwrapped (D3)",
  );
  assert.deepEqual(
    findBaseRule("min-width: 0")?.selectors,
    ["main", "section", "aside", "div"],
    "base.css main/section/aside/div rule must remain unwrapped (D3)",
  );
  const reducedMotionRule = baseRules.find(
    (rule) =>
      rule.context.join(" ") === "@media (prefers-reduced-motion: reduce)",
  );
  assert.deepEqual(
    reducedMotionRule?.selectors,
    ["*", "*::before", "*::after"],
    "base.css prefers-reduced-motion rule must remain unwrapped (D3)",
  );

  // D3 verification on styles.css: focus-visible and reduced-motion button:active are PRIM-only.
  const stylesRules = flattenCssRules(
    parseCssRules(readRepoFile("packages/ui/src/styles.css")),
  );
  const stylesReducedMotion = stylesRules.find(
    (rule) =>
      rule.context.join(" ") === "@media (prefers-reduced-motion: reduce)",
  );
  assert.deepEqual(
    stylesReducedMotion?.selectors,
    [`button${CV_PRIMITIVE_WHERE}:active`],
    "styles.css prefers-reduced-motion button:active must use :where(:not([data-cv-primitive])) ONLY",
  );

  // The comparison sees a real difference: a changed declaration fails it.
  const [base] = BASELINE_FIXTURES;
  const baselineRules = flattenCssRules(
    parseCssRules(readRepoFile(base.fixture)),
  );
  const tampered = flattenCssRules(
    parseCssRules(
      stripLegacyWrappers(readRepoFile(base.current)).replace(
        "margin: 8px 0 16px;",
        "margin: 8px 0 12px;",
      ),
    ),
  );
  assert.notDeepEqual(tampered, baselineRules);
});

const TOKENS_CSS = "packages/ui/src/tokens.css";
const TOKENS_FIXTURE = {
  fixture: "tests/fixtures/ui-baseline/tokens.main.css",
  sha256: "89f74e7dd2eefc1014dcd384248f33d01a0bb1d4c7b06efd20ddcd1c68245315",
};
const V2_FOCUS_LIST =
  ":where( button, a, input:not(.fui-Input__input), select, textarea:not(.fui-Textarea__textarea), [tabindex] )";
const V2_FOCUS_IS_LIST =
  ":is( button, a, input:not(.fui-Input__input), select, textarea:not(.fui-Textarea__textarea), [tabindex] )";
/** The tokens.css rules that skip marked primitives, keyed by at-rule context. */
const TOKENS_WRAPPED_FOCUS_SELECTORS = [
  {
    context: "",
    selector: `html[data-ui="v2"] ${V2_FOCUS_LIST}${CV_PRIMITIVE_WHERE}:focus-visible`,
  },
  {
    context: "",
    selector: `html[data-ui="v2"].high-contrast ${V2_FOCUS_IS_LIST}${CV_PRIMITIVE_WHERE}:focus-visible`,
  },
  {
    context: "@media (prefers-contrast: more)",
    selector: `html[data-ui="v2"] ${V2_FOCUS_IS_LIST}${CV_PRIMITIVE_WHERE}:focus-visible`,
  },
];
/**
 * tokens.css selectors that name a global tag and still reach marked primitives on purpose.
 * Each entry must still exist, so the list cannot go stale.
 */
const TOKENS_TAG_ALLOWLIST = [
  {
    context: "@media (forced-colors: active)",
    selector: `html[data-ui="v2"] ${V2_FOCUS_LIST}:focus-visible`,
    reason:
      "sets only a 3px Highlight outline; it keeps the primitive's own outline-offset, so the inset menu outline stays inside",
  },
  {
    context: "@media (prefers-reduced-motion: reduce)",
    selector: 'html[data-ui="v2"] button:active',
    reason:
      "reduced motion: removes the Button press transform and transition only; no size, outline or wrapping change",
  },
  {
    context: "",
    selector: 'html[data-ui="v2"][data-reduced-motion="true"] button:active',
    reason:
      "explicit reduced-motion preference: same as the media-query rule above",
  },
  {
    context: "",
    selector:
      '.cv-selected-25d:is(button, a, [role="tab"], [role="option"]):not( :disabled ):not([aria-disabled="true"]):hover',
    reason:
      "needs the bare .cv-selected-25d class, which primitives never carry (they use the Tailwind data-[state=active]:cv-selected-25d variant); sets only box-shadow",
  },
];

/** Splits a selector into compounds at top-level descendant/child/sibling combinators. */
function splitSelectorCompounds(selector) {
  const compounds = [];
  let depth = 0;
  let current = "";
  for (const ch of selector) {
    if (ch === "(" || ch === "[") {
      depth += 1;
    } else if (ch === ")" || ch === "]") {
      depth -= 1;
    } else if (depth === 0 && /[\s>+~]/u.test(ch)) {
      if (current) {
        compounds.push(current);
      }
      current = "";
      continue;
    }
    current += ch;
  }
  if (current) {
    compounds.push(current);
  }
  return compounds;
}

/** True when a compound selects one of the global tags, directly or inside :is()/:where(). */
function compoundNamesGlobalTag(compound) {
  const withoutAttributes = compound.replace(/\[[^\]]*\]/gu, "[]");
  return [
    ...withoutAttributes.matchAll(/(?<![\w.#:-])([a-z][a-z0-9]*)(?![\w-])/gu),
  ].some((match) => GLOBAL_TAG_NAMES.includes(match[1]));
}

/** Selectors in a tokens.css text that name a global tag without the primitive wrapper. */
function unwrappedTokensTagSelectors(css) {
  const found = [];
  for (const rule of flattenCssRules(parseCssRules(css))) {
    for (const selector of rule.selectors ?? []) {
      const reaches = splitSelectorCompounds(selector).some(
        (compound) =>
          compoundNamesGlobalTag(compound) &&
          !compound.includes(CV_PRIMITIVE_WHERE),
      );
      if (reaches) {
        found.push({ context: rule.context.join(" "), selector });
      }
    }
  }
  return found;
}

/**
 * Mirrors the browser for the v2 focus compounds: one :where()/:is() list of simple items
 * (tag, tag:not(.class), [attr]), optionally followed by the primitive wrapper.
 */
function parseFocusListCompound(compound) {
  const match =
    /^:(where|is)\((.*?)\)((?::where\(:not\(\[data-cv-primitive\]\)\))?)$/u.exec(
      compound.replace(/:focus-visible$/u, ""),
    );
  assert(match, `Unexpected focus compound "${compound}"`);
  const items = splitCssTopLevel(match[2], ",").map((item) => {
    const tagItem = /^([a-z][a-z0-9]*)(?::not\(\.([\w-]+)\))?$/u.exec(item);
    if (tagItem) {
      return { tag: tagItem[1], notClass: tagItem[2] ?? null };
    }
    const attrItem = /^\[([\w-]+)\]$/u.exec(item);
    assert(attrItem, `Unexpected focus list item "${item}"`);
    return { attr: attrItem[1] };
  });
  return { kind: match[1], items, wrapped: match[3] !== "" };
}

function focusItemMatches(item, element) {
  if (item.attr) {
    return Object.hasOwn(element.attrs, item.attr);
  }
  return (
    item.tag === element.tag &&
    !(item.notClass && element.classes.includes(item.notClass))
  );
}

function focusCompoundMatches(parsed, element) {
  return (
    parsed.items.some((item) => focusItemMatches(item, element)) &&
    !(parsed.wrapped && Object.hasOwn(element.attrs, "data-cv-primitive"))
  );
}

/** [ids, classes and pseudo-classes, types] of the compound; :where() and the wrapper add 0. */
function focusCompoundSpecificity(parsed) {
  const itemSpecificity = (item) =>
    item.attr ? [0, 1, 0] : [0, item.notClass ? 1 : 0, 1];
  let list = [0, 0, 0];
  if (parsed.kind === "is") {
    for (const item of parsed.items) {
      const value = itemSpecificity(item);
      if (
        value[0] > list[0] ||
        (value[0] === list[0] && value[1] > list[1]) ||
        (value[0] === list[0] && value[1] === list[1] && value[2] > list[2])
      ) {
        list = value;
      }
    }
  }
  // :focus-visible
  return [list[0], list[1] + 1, list[2]];
}

/** The redesigned toggle group (slot "cv-…") shares the rules of the reference one. */
function withoutToggleTwin(css) {
  return css
    .replace(
      /:is\(\s*(\[data-slot="toggle-group(?:-item)?"\]),\s*\[data-slot="cv-toggle-group(?:-item)?"\]\s*\)/gu,
      "$1",
    )
    .replace(/:not\(\s*(\[data-slot="toggle-group-item"\])\s*\)/gu, ":not($1)");
}

test("tokens.css rules are identical to main 720c7bf8 once the wrapper is removed, and its v2 focus rules skip marked primitives", () => {
  const fixtureBytes = readFileSync(repoPath(TOKENS_FIXTURE.fixture));
  assert.equal(
    createHash("sha256").update(fixtureBytes).digest("hex"),
    TOKENS_FIXTURE.sha256,
    `${TOKENS_FIXTURE.fixture} must stay a byte copy of tokens.css on main 720c7bf8`,
  );
  const currentCss = readRepoFile(TOKENS_CSS);
  const baselineRules = flattenCssRules(
    parseCssRules(fixtureBytes.toString("utf8")),
  );
  // Normalize out the primitive focus wrapper and the 5 .cv-shell companion selectors
  // added for the AppShell sidebar (outside .live-workspace), then assert every rule
  // still matches main 720c7bf8.
  const expectedShellCompanionSelectors = [
    { context: "", selector: 'html[data-ui="v2"].dark .cv-shell' },
    { context: "", selector: 'html[data-ui="v2"].high-contrast .cv-shell' },
    {
      context: "",
      selector: 'html[data-ui="v2"].dark.high-contrast .cv-shell',
    },
    {
      context: "@media (prefers-contrast: more)",
      selector: 'html[data-ui="v2"] .cv-shell',
    },
    {
      context: "@media (prefers-contrast: more)",
      selector: 'html[data-ui="v2"].dark .cv-shell',
    },
  ];
  const shellCompanionSet = new Set(
    expectedShellCompanionSelectors.map(
      ({ context, selector }) => `${context} | ${selector}`,
    ),
  );
  const strippedRules = flattenCssRules(
    parseCssRules(
      withoutToggleTwin(currentCss.split(CV_PRIMITIVE_WHERE).join("")),
    ),
  );
  const matchedShellCompanions = new Set();
  const normalizedRules = strippedRules.map((rule) => {
    if (!rule.selectors) return rule;
    const ctx = rule.context.join(" ");
    const remaining = rule.selectors.filter((sel) => {
      const key = `${ctx} | ${sel}`;
      if (shellCompanionSet.has(key)) {
        matchedShellCompanions.add(key);
        return false;
      }
      return true;
    });
    return { ...rule, selectors: remaining };
  });
  assert.equal(
    matchedShellCompanions.size,
    expectedShellCompanionSelectors.length,
    "tokens.css must include all 5 .cv-shell companion selectors on v2 .live-workspace rules",
  );
  assert(baselineRules.length > 50, "tokens.main.css must parse into rules");
  assert.equal(normalizedRules.length, baselineRules.length);
  baselineRules.forEach((baselineRule, position) => {
    assert.deepEqual(
      normalizedRules[position],
      baselineRule,
      `${TOKENS_CSS} rule #${String(position + 1)} must equal main 720c7bf8 after removing the wrapper and .cv-shell companion selectors`,
    );
  });

  // The wrapper appears exactly on the three v2 focus rules, right after the tag list.
  const cssWithoutComments = currentCss.replace(/\/\*[\s\S]*?\*\//gu, "");
  assert.equal(
    cssWithoutComments.split(CV_PRIMITIVE_WHERE).length - 1,
    TOKENS_WRAPPED_FOCUS_SELECTORS.length,
    "tokens.css must use the wrapper only on the three v2 focus rules",
  );
  const currentRules = flattenCssRules(parseCssRules(currentCss));
  for (const { context, selector } of TOKENS_WRAPPED_FOCUS_SELECTORS) {
    const rule = currentRules.find(
      (candidate) =>
        candidate.context.join(" ") === context &&
        candidate.selectors?.includes(selector),
    );
    assert(rule, `tokens.css must contain "${selector}" (${context || "top"})`);
    assert(rule.declarations.includes("outline-offset: 2px"));
  }

  // Same elements and same specificity for every unmarked element; marked primitives skipped.
  const elements = [
    { tag: "button", attrs: {}, classes: [] },
    { tag: "a", attrs: {}, classes: [] },
    { tag: "input", attrs: {}, classes: [] },
    { tag: "input", attrs: {}, classes: ["fui-Input__input"] },
    { tag: "select", attrs: {}, classes: [] },
    { tag: "textarea", attrs: {}, classes: [] },
    { tag: "textarea", attrs: {}, classes: ["fui-Textarea__textarea"] },
    { tag: "div", attrs: { tabindex: "-1" }, classes: [] },
    { tag: "div", attrs: {}, classes: [] },
  ];
  const markedElements = [
    { tag: "button", attrs: { "data-cv-primitive": "" }, classes: [] },
    { tag: "input", attrs: { "data-cv-primitive": "" }, classes: [] },
    {
      tag: "div",
      attrs: { tabindex: "-1", "data-cv-primitive": "" },
      classes: [],
    },
  ];
  for (const { selector } of TOKENS_WRAPPED_FOCUS_SELECTORS) {
    const compound = splitSelectorCompounds(selector).at(-1);
    const wrapped = parseFocusListCompound(compound);
    const original = parseFocusListCompound(
      compound.replace(CV_PRIMITIVE_WHERE, ""),
    );
    assert(wrapped.wrapped && !original.wrapped);
    assert.deepEqual(
      focusCompoundSpecificity(wrapped),
      focusCompoundSpecificity(original),
      `"${selector}" must keep its specificity`,
    );
    for (const element of elements) {
      assert.equal(
        focusCompoundMatches(wrapped, element),
        focusCompoundMatches(original, element),
        `"${selector}" must match an unmarked <${element.tag}> as on main`,
      );
    }
    for (const element of markedElements) {
      assert(focusCompoundMatches(original, element));
      assert(
        !focusCompoundMatches(wrapped, element),
        `"${selector}" must skip a marked <${element.tag}>`,
      );
    }
  }
});

test("no tokens.css selector names a global tag without the primitive wrapper, except the allow-listed ones", () => {
  const key = ({ context, selector }) => `${context} | ${selector}`;
  const allowed = new Map(
    TOKENS_TAG_ALLOWLIST.map((entry) => [key(entry), entry.reason]),
  );
  const found = unwrappedTokensTagSelectors(readRepoFile(TOKENS_CSS));
  for (const entry of found) {
    assert(
      allowed.has(key(entry)),
      `tokens.css selector "${entry.selector}" (${entry.context || "top"}) reaches data-cv-primitive elements: add ${CV_PRIMITIVE_WHERE} to the compound that names the tag, or allow-list it with a reason`,
    );
  }
  for (const entry of TOKENS_TAG_ALLOWLIST) {
    assert(entry.reason.length > 20, `${entry.selector} needs a reason`);
    assert(
      found.some((candidate) => key(candidate) === key(entry)),
      `Allow-listed tokens.css selector "${entry.selector}" no longer exists; remove it from the list`,
    );
  }

  // The check catches new unwrapped tag rules, bare or inside a list.
  const tampered = unwrappedTokensTagSelectors(
    `${readRepoFile(TOKENS_CSS)}
html[data-ui="v2"] p { margin: 0; }
html[data-ui="v2"] :is(select, [tabindex]):hover { outline: none; }
@media (min-width: 1px) { html[data-ui="v2"] .x > h2 { font-size: 30px; } }`,
  ).filter((entry) => !allowed.has(key(entry)));
  assert.deepEqual(
    tampered.map((entry) => entry.selector),
    [
      'html[data-ui="v2"] p',
      'html[data-ui="v2"] :is(select, [tabindex]):hover',
      'html[data-ui="v2"] .x > h2',
    ],
  );
  // The wrapper lets a compound through, the main copy of the focus rule does not.
  assert.deepEqual(
    unwrappedTokensTagSelectors(
      `html[data-ui="v2"] :where(button, a)${CV_PRIMITIVE_WHERE}:focus-visible { outline: 0; }`,
    ),
    [],
  );
  assert(
    unwrappedTokensTagSelectors(readRepoFile(TOKENS_FIXTURE.fixture)).length >
      TOKENS_TAG_ALLOWLIST.length,
    "main's tokens.css, without the wrapper, must fail the check",
  );
});

test("In a browser, the v2 focus rules no longer move a marked primitive's inset outline, and unmarked elements keep the v2 ring", async (t) => {
  const { chromium } = createRequire(import.meta.url)("@playwright/test");
  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    t.skip(
      `Playwright Chromium is not available: ${String(error.message).split("\n")[0]}`,
    );
    return;
  }
  try {
    // A marked primitive styled like SelectItem/DropdownMenuItem: its focus outline lives in
    // Tailwind's @layer utilities, which an unlayered rule beats.
    const primitiveCss = `@layer utilities {
  .inset-focus:focus-visible { outline: 3px solid rgb(200, 0, 0); outline-offset: -3px; }
}`;
    const render = async (tokensCss, htmlClass, media) => {
      const page = await browser.newPage();
      if (media) {
        await page.emulateMedia(media);
      }
      await page.setContent(
        `<!doctype html><html data-ui="v2" class="${htmlClass}"><head><style>${tokensCss}</style><style>${primitiveCss}</style></head>
<body><button id="plain">Lưu</button><div id="marked" tabindex="0" role="option" data-cv-primitive="" class="inset-focus">Mục</div></body></html>`,
      );
      const read = async () =>
        page.evaluate(() => {
          const style = getComputedStyle(document.activeElement);
          return {
            id: document.activeElement.id,
            width: style.outlineWidth,
            offset: style.outlineOffset,
            color: style.outlineColor,
          };
        });
      await page.keyboard.press("Tab");
      const plain = await read();
      await page.keyboard.press("Tab");
      const marked = await read();
      await page.close();
      return { plain, marked };
    };
    const current = readRepoFile(TOKENS_CSS);
    const onMain = readRepoFile(TOKENS_FIXTURE.fixture);
    const cases = [
      ["v2", "", null],
      ["v2 high contrast", "high-contrast", null],
      ["v2 prefers-contrast: more", "", { contrast: "more" }],
    ];
    for (const [label, htmlClass, media] of cases) {
      const before = await render(onMain, htmlClass, media);
      const after = await render(current, htmlClass, media);
      assert.equal(after.plain.id, "plain");
      assert.equal(after.marked.id, "marked");
      // Unmarked elements: same v2 ring as on main.
      assert.deepEqual(after.plain, before.plain, `${label}: unmarked button`);
      assert.equal(after.plain.width, "3px");
      assert.equal(after.plain.offset, "2px");
      // Marked primitive: on main the v2 rule pushed the outline 2px outside the item.
      assert.equal(before.marked.offset, "2px", `${label}: main moves it`);
      assert.deepEqual(
        after.marked,
        {
          id: "marked",
          width: "3px",
          offset: "-3px",
          color: "rgb(200, 0, 0)",
        },
        `${label}: marked primitive keeps its own focus outline`,
      );
    }
    // Forced colours: the allow-listed rule sets a 3px Highlight outline but keeps the offset.
    const forced = await render(current, "", { forcedColors: "active" });
    assert.equal(forced.marked.width, "3px");
    assert.equal(forced.marked.offset, "-3px");
  } finally {
    await browser.close();
  }
});

test("Dialog, AlertDialog, Sheet and Card descriptions are marked, so the global p rules no longer add margin, colour or a 65ch width", () => {
  const baseRules = flattenCssRules(
    parseCssRules(readRepoFile("packages/ui/src/reference/styles/base.css")),
  );
  const marginRule = baseRules.find((rule) =>
    rule.declarations?.includes("margin: 8px 0 16px"),
  );
  assert(marginRule, "base.css must keep the p margin rule");
  assert.deepEqual(marginRule.selectors.map(canonicalizeCssSelector), [
    `p${CV_LEGACY_WHERE}`,
  ]);

  const shellRules = flattenCssRules(
    parseCssRules(readRepoFile("packages/ui/src/styles.css")),
  );
  const pRules = [...baseRules, ...shellRules].filter((rule) =>
    rule.selectors?.some((selector) => /^p(?![\w-])/u.test(selector)),
  );
  assert(pRules.length >= 3, "Expected the p rules of base.css and styles.css");

  const plainParagraph = { tag: "p", attrs: {} };
  const descriptionElements = [];

  const { DialogDescription } = loadTsModule(
    "packages/ui/src/components/ui/dialog.tsx",
  );
  const { AlertDialogDescription } = loadTsModule(
    "packages/ui/src/components/ui/alert-dialog.tsx",
  );
  const { SheetDescription } = loadTsModule(
    "packages/ui/src/components/ui/sheet.tsx",
  );
  for (const [name, Component, slot] of [
    ["DialogDescription", DialogDescription, "cv-dialog-description"],
    [
      "AlertDialogDescription",
      AlertDialogDescription,
      "cv-alert-dialog-description",
    ],
    ["SheetDescription", SheetDescription, "cv-sheet-description"],
  ]) {
    // Radix Description renders a <p>; it needs the dialog context to render, so the
    // element the wrapper returns is checked instead.
    const element = Component({ children: "Mô tả" });
    assert.equal(element.props["data-slot"], slot);
    assert(
      Object.hasOwn(element.props, "data-cv-primitive"),
      `${name} must carry data-cv-primitive`,
    );
    descriptionElements.push({ name, tag: "p", attrs: element.props });
  }

  const { CardDescription } = loadTsModule(
    "packages/ui/src/components/ui/card.tsx",
  );
  const [cardDescription] = findElements(
    renderToStaticMarkup(React.createElement(CardDescription, null, "Mô tả")),
    "p",
  );
  assert.equal(cardDescription?.["data-slot"], "cv-card-description");
  descriptionElements.push({
    name: "CardDescription",
    tag: "p",
    attrs: cardDescription,
  });

  for (const rule of pRules) {
    const pSelectors = rule.selectors.filter((selector) =>
      /^p(?![\w-])/u.test(selector),
    );
    for (const selector of pSelectors) {
      assert(
        matchesWrappedTagSelector(selector, plainParagraph),
        `"${selector}" must still match every unmarked <p> on the current screens`,
      );
      assert(
        !matchesWrappedTagSelector(selector, {
          ...plainParagraph,
          inScreen: true,
        }),
        `"${selector}" (D1) must not match a bare <p> inside [data-cv-screen]`,
      );
      assert(
        matchesWrappedTagSelector(selector, {
          ...plainParagraph,
          inScreen: true,
          inLegacy: true,
        }),
        `"${selector}" (D1) must match a bare <p> inside nested [data-cv-legacy]`,
      );
      for (const description of descriptionElements) {
        assert(
          !matchesWrappedTagSelector(selector, description),
          `"${selector}" must not match ${description.name}`,
        );
      }
    }
  }
});

function isInteractiveElement(tag, attrs) {
  if (["button", "select", "textarea"].includes(tag)) {
    return true;
  }
  if (tag === "input") {
    return attrs.type !== "hidden";
  }
  if (tag === "a" && attrs.href !== undefined) {
    return true;
  }
  if (
    [
      "button",
      "checkbox",
      "switch",
      "tab",
      "menuitem",
      "menuitemcheckbox",
      "menuitemradio",
      "option",
      "radio",
      "link",
      "combobox",
      "slider",
      "textbox",
    ].includes(attrs.role)
  ) {
    return true;
  }
  const tabIndex = attrs.tabindex ?? attrs.tabIndex;
  return tabIndex !== undefined && String(tabIndex) !== "-1";
}

function findMarkedElements(html) {
  return [...html.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gu)]
    .map((match) => ({ tag: match[1], attrs: parseAttributes(match[2]) }))
    .filter((element) => Object.hasOwn(element.attrs, "data-cv-primitive"));
}

function assertInteractiveFloor(label, className) {
  const tokens = String(className).trim().split(/\s+/u);
  assert(
    tokens.includes("focus-visible:outline-[3px]"),
    `${label} must include focus-visible:outline-[3px] (got "${className}")`,
  );
  const box = computeHitTargetPx(className);
  assert(
    box.heightPx >= 44,
    `${label} hit target height ${String(box.heightPx)}px must be >= 44px (got "${className}")`,
  );
  assert(
    box.widthPx === null || box.widthPx >= 44,
    `${label} hit target width ${String(box.widthPx)}px must be >= 44px (got "${className}")`,
  );
}

function sourceMarkedSlots() {
  const uiDir = repoPath("packages/ui/src/components/ui");
  const slots = new Set();
  for (const fileName of readdirSync(uiDir).filter((name) =>
    name.endsWith(".tsx"),
  )) {
    const source = readFileSync(path.join(uiDir, fileName), "utf8");
    for (const match of source.matchAll(/data-cv-primitive=""/gu)) {
      const openTag = source.slice(
        source.lastIndexOf("<", match.index),
        match.index,
      );
      const slot = /data-slot="([^"]+)"/u.exec(openTag)?.[1];
      assert(
        slot,
        `${fileName}: data-cv-primitive must sit next to a data-slot`,
      );
      slots.add(slot);
    }
  }
  return slots;
}

test("every primitive that puts data-cv-primitive on an interactive element brings its own 3px focus outline and a >= 44px hit target", () => {
  const h = React.createElement;
  const { Button } = loadTsModule("packages/ui/src/components/ui/button.tsx");
  const { Accordion, AccordionItem, AccordionTrigger, AccordionContent } =
    loadTsModule("packages/ui/src/components/ui/accordion.tsx");
  const { Checkbox } = loadTsModule(
    "packages/ui/src/components/ui/checkbox.tsx",
  );
  const { Switch } = loadTsModule("packages/ui/src/components/ui/switch.tsx");
  const { Tabs, TabsList, TabsTrigger } = loadTsModule(
    "packages/ui/src/components/ui/tabs.tsx",
  );
  const { ToggleGroup, ToggleGroupItem } = loadTsModule(
    "packages/ui/src/components/ui/toggle-group.tsx",
  );
  const { Input } = loadTsModule("packages/ui/src/components/ui/input.tsx");
  const { Textarea } = loadTsModule(
    "packages/ui/src/components/ui/textarea.tsx",
  );
  const {
    Select,
    SelectTrigger,
    SelectValue,
    SelectItem,
    SelectScrollUpButton,
    SelectScrollDownButton,
  } = loadTsModule("packages/ui/src/components/ui/select.tsx");
  const { InfoHint } = loadTsModule(
    "packages/ui/src/components/ui/info-hint.tsx",
  );
  const { DonutChart } = loadTsModule(
    "packages/ui/src/components/ui/donut-chart.tsx",
  );
  const {
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogTitle,
    AlertDialogDescription,
  } = loadTsModule("packages/ui/src/components/ui/alert-dialog.tsx");
  const { DropdownMenuItem } = loadTsModule(
    "packages/ui/src/components/ui/dropdown-menu.tsx",
  );
  const { DialogTitle, DialogDescription } = loadTsModule(
    "packages/ui/src/components/ui/dialog.tsx",
  );
  const { SheetTitle, SheetDescription } = loadTsModule(
    "packages/ui/src/components/ui/sheet.tsx",
  );
  const { CardTitle, CardDescription } = loadTsModule(
    "packages/ui/src/components/ui/card.tsx",
  );

  // Rendered on the server: every marked element in the markup is checked.
  const renderedCases = {
    "cv-button": () => [
      ...[
        "default",
        "sm",
        "lg",
        "xs",
        "icon",
        "icon-sm",
        "icon-xs",
        "icon-lg",
      ].map((size) =>
        h(Button, { key: size, size, "aria-label": size }, "Lưu"),
      ),
      h(
        Button,
        { key: "link", asChild: true },
        h("a", { href: "#ho-so" }, "Mở hồ sơ"),
      ),
    ],
    "cv-accordion-trigger": () =>
      h(
        Accordion,
        { type: "single", collapsible: true },
        h(
          AccordionItem,
          { value: "a" },
          h(AccordionTrigger, null, "Tiêu chí"),
          h(AccordionContent, null, "Nội dung"),
        ),
      ),
    "cv-checkbox": () => h(Checkbox, { "aria-label": "Chọn" }),
    "cv-switch": () => h(Switch, { "aria-label": "Bật" }),
    "cv-tabs-trigger": () =>
      ["line", "boxed", "vertical"].map((variant) =>
        h(
          Tabs,
          { key: variant, defaultValue: "a" },
          h(
            TabsList,
            { variant },
            h(TabsTrigger, { value: "a" }, "Mục A"),
            h(TabsTrigger, { value: "b" }, "Mục B"),
          ),
        ),
      ),
    "cv-toggle-group-item": () =>
      ["default", "sm"].map((size) =>
        h(
          ToggleGroup,
          { key: size, type: "single", size },
          h(ToggleGroupItem, { value: "a" }, "A"),
        ),
      ),
    "cv-input": () => h(Input, { "aria-label": "Tên" }),
    "cv-textarea": () => h(Textarea, { "aria-label": "Ghi chú" }),
    "cv-select-trigger": () =>
      ["default", "sm"].map((size) =>
        h(
          Select,
          { key: size },
          h(
            SelectTrigger,
            { size, "aria-label": "Khu vực" },
            h(SelectValue, { placeholder: "Chọn" }),
          ),
        ),
      ),
    "cv-info-hint-trigger": () =>
      h(InfoHint, { label: "Trợ giúp" }, "Chi tiết"),
    "cv-donut-legend-item": () =>
      h(DonutChart, {
        ariaLabel: "Phân bổ",
        totalLabel: "hồ sơ",
        segments: [{ key: "a", label: "Đạt", value: 3, color: "#0f5e3d" }],
      }),
  };

  // Radix parts that only render inside an open portal or a menu: the element the
  // wrapper returns is checked, with the role Radix gives it.
  const elementCases = {
    "cv-alert-dialog-action": {
      interactive: true,
      elements: () => [
        AlertDialogAction({ children: "Xóa" }),
        AlertDialogAction({ children: "Xóa", variant: "destructive" }),
      ],
    },
    "cv-alert-dialog-cancel": {
      interactive: true,
      elements: () => [AlertDialogCancel({ children: "Hủy" })],
    },
    // Radix renders SelectItem as <div role="option" tabindex="-1">.
    "cv-select-item": {
      interactive: true,
      elements: () => [SelectItem({ value: "hn", children: "Hà Nội" })],
    },
    "cv-dropdown-menu-item": {
      interactive: true,
      elements: () => [
        DropdownMenuItem({ children: "Xem" }),
        DropdownMenuItem({ children: "Xóa", variant: "destructive" }),
      ],
    },
    // Headings and descriptions: marked so the global h2/p rules leave them alone.
    "cv-dialog-title": {
      interactive: false,
      elements: () => [DialogTitle({ children: "Tiêu đề" })],
    },
    "cv-dialog-description": {
      interactive: false,
      elements: () => [DialogDescription({ children: "Mô tả" })],
    },
    "cv-alert-dialog-title": {
      interactive: false,
      elements: () => [AlertDialogTitle({ children: "Tiêu đề" })],
    },
    "cv-alert-dialog-description": {
      interactive: false,
      elements: () => [AlertDialogDescription({ children: "Mô tả" })],
    },
    "cv-sheet-title": {
      interactive: false,
      elements: () => [SheetTitle({ children: "Tiêu đề" })],
    },
    "cv-sheet-description": {
      interactive: false,
      elements: () => [SheetDescription({ children: "Mô tả" })],
    },
    // Radix scroll buttons are aria-hidden <div>s driven by pointer hover only; they are
    // never focusable, so the keyboard floor does not apply.
    "cv-select-scroll-up-button": {
      interactive: false,
      elements: () => [SelectScrollUpButton({})],
    },
    "cv-select-scroll-down-button": {
      interactive: false,
      elements: () => [SelectScrollDownButton({})],
    },
  };
  const renderedNonInteractive = {
    // The accordion header is the <h3> Radix puts around the trigger; marked so the
    // base.css h3 rules (17px/650, overflow-wrap: anywhere) do not reach the trigger.
    "cv-accordion-header": () =>
      h(
        Accordion,
        { type: "single", collapsible: true },
        h(AccordionItem, { value: "a" }, h(AccordionTrigger, null, "Tiêu chí")),
      ),
    "cv-card-title": () => h(CardTitle, null, "Tiêu đề"),
    "cv-card-description": () => h(CardDescription, null, "Mô tả"),
  };

  const covered = new Set([
    ...Object.keys(renderedCases),
    ...Object.keys(elementCases),
    ...Object.keys(renderedNonInteractive),
  ]);
  assert.deepEqual(
    [...covered].sort(),
    [...sourceMarkedSlots()].sort(),
    "Every data-slot that carries data-cv-primitive must have a case here (add new primitives to this test)",
  );

  for (const [slot, render] of Object.entries(renderedCases)) {
    const html = renderToStaticMarkup(h(React.Fragment, null, render()));
    const marked = findMarkedElements(html);
    assert(
      marked.some((element) => element.attrs["data-slot"] === slot),
      `${slot} must render with data-cv-primitive`,
    );
    for (const element of marked) {
      if (Object.hasOwn(renderedNonInteractive, element.attrs["data-slot"])) {
        continue;
      }
      const label = `${String(element.attrs["data-slot"])} <${element.tag}>`;
      assert(
        isInteractiveElement(element.tag, element.attrs),
        `${label} is expected to be interactive`,
      );
      assertInteractiveFloor(label, element.attrs.class);
    }
  }

  for (const [slot, render] of Object.entries(renderedNonInteractive)) {
    const marked = findMarkedElements(renderToStaticMarkup(render())).filter(
      (element) => element.attrs["data-slot"] === slot,
    );
    assert(marked.length > 0, `${slot} must render with data-cv-primitive`);
    for (const element of marked) {
      assert(
        !isInteractiveElement(element.tag, element.attrs),
        `${slot} <${element.tag}> must not be interactive`,
      );
    }
  }

  for (const [slot, { interactive, elements }] of Object.entries(
    elementCases,
  )) {
    for (const element of elements()) {
      assert.equal(element.props["data-slot"], slot);
      assert(Object.hasOwn(element.props, "data-cv-primitive"));
      if (interactive) {
        assertInteractiveFloor(slot, element.props.className);
      } else {
        assert.equal(element.props.tabIndex, undefined, `${slot} tabIndex`);
        assert.equal(element.props.onClick, undefined, `${slot} onClick`);
        assert.equal(element.props.role, undefined, `${slot} role`);
      }
    }
  }
});

// The v2 focus rules in tokens.css are unlayered, so they beat any focus outline a primitive
// draws with Tailwind (@layer utilities). They skip only elements marked data-cv-primitive.
// An element that draws its own focus outline must therefore be marked, or be listed here
// with the reason the v2 rule does not change it.
const OWN_OUTLINE_UNMARKED_ALLOWLIST = {
  // The scroll region's own outline is the v2 ring itself (3px, offset 2px, --ring), so the
  // v2 rule changes nothing. It is not a pointer target, so the 44px floor that every
  // marked interactive element must meet does not fit it.
  "cv-table-container": [
    "focus-visible:outline-[3px]",
    "focus-visible:outline-offset-2",
    "focus-visible:outline-ring",
  ],
};

function ownOutlineTokens(className) {
  return String(className ?? "")
    .split(/\s+/u)
    .filter((token) => token.startsWith("focus-visible:outline-"));
}

function renderedElements(html) {
  return [...html.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gu)].map((match) => {
    const attrs = parseAttributes(match[2]);
    return {
      tag: match[1],
      slot: attrs["data-slot"],
      marked: Object.hasOwn(attrs, "data-cv-primitive"),
      className: attrs.class,
      focusable: isInteractiveElement(match[1], attrs),
    };
  });
}

test("every element that draws its own focus-visible outline carries data-cv-primitive, so the v2 focus rules skip it", () => {
  const h = React.createElement;
  const ui = (name) =>
    loadTsModule(`packages/ui/src/components/ui/${name}.tsx`);
  const { Accordion, AccordionItem, AccordionTrigger } = ui("accordion");
  const { Button } = ui("button");
  const { Checkbox } = ui("checkbox");
  const { DonutChart } = ui("donut-chart");
  const { DropdownMenuItem } = ui("dropdown-menu");
  const { InfoHint } = ui("info-hint");
  const { Input } = ui("input");
  const { Select, SelectTrigger, SelectValue, SelectItem } = ui("select");
  const { Switch } = ui("switch");
  const { Table, TableBody, TableRow, TableCell } = ui("table");
  const { Tabs, TabsList, TabsTrigger } = ui("tabs");
  const { Textarea } = ui("textarea");
  const { ToggleGroup, ToggleGroupItem } = ui("toggle-group");

  // Rendered on the server, keyed by the file they come from.
  const rendered = {
    accordion: () =>
      h(
        Accordion,
        { type: "single", collapsible: true },
        h(AccordionItem, { value: "a" }, h(AccordionTrigger, null, "Tiêu chí")),
      ),
    button: () => h(Button, null, "Lưu"),
    checkbox: () => h(Checkbox, { "aria-label": "Chọn" }),
    "donut-chart": () =>
      h(DonutChart, {
        ariaLabel: "Phân bổ",
        totalLabel: "hồ sơ",
        segments: [{ key: "a", label: "Đạt", value: 3, color: "#0f5e3d" }],
      }),
    "info-hint": () => h(InfoHint, { label: "Trợ giúp" }, "Chi tiết"),
    input: () => h(Input, { "aria-label": "Tên" }),
    select: () =>
      h(
        Select,
        null,
        h(
          SelectTrigger,
          { "aria-label": "Khu vực" },
          h(SelectValue, { placeholder: "Chọn" }),
        ),
      ),
    switch: () => h(Switch, { "aria-label": "Bật" }),
    table: () =>
      h(
        Table,
        { scrollable: true, containerLabel: "Danh sách hồ sơ" },
        h(TableBody, null, h(TableRow, null, h(TableCell, null, "A"))),
      ),
    tabs: () =>
      h(
        Tabs,
        { defaultValue: "a" },
        h(TabsList, null, h(TabsTrigger, { value: "a" }, "Mục A")),
      ),
    textarea: () => h(Textarea, { "aria-label": "Ghi chú" }),
    "toggle-group": () =>
      h(
        ToggleGroup,
        { type: "single" },
        h(ToggleGroupItem, { value: "a" }, "A"),
      ),
  };
  // Radix list and menu items only render inside an open portal, so the element the
  // wrapper returns is checked. Radix gives it tabindex="-1", so the [tabindex] item of
  // the v2 focus rules matches it.
  const itemElements = {
    select: () => [SelectItem({ value: "hn", children: "Hà Nội" })],
    "dropdown-menu": () => [
      DropdownMenuItem({ children: "Xem" }),
      DropdownMenuItem({ children: "Xóa", variant: "destructive" }),
    ],
  };

  const uiDir = repoPath("packages/ui/src/components/ui");
  const filesWithOwnOutline = readdirSync(uiDir)
    .filter((name) => name.endsWith(".tsx"))
    .filter((name) =>
      readFileSync(path.join(uiDir, name), "utf8").includes(
        "focus-visible:outline-",
      ),
    )
    .map((name) => name.replace(/\.tsx$/u, ""));
  assert.deepEqual(
    [
      ...new Set([...Object.keys(rendered), ...Object.keys(itemElements)]),
    ].sort(),
    filesWithOwnOutline.sort(),
    "Every primitive file with a focus-visible:outline-* class must be rendered here",
  );

  const byFile = new Map();
  const add = (file, element) => {
    byFile.set(file, [...(byFile.get(file) ?? []), element]);
  };
  for (const [file, render] of Object.entries(rendered)) {
    for (const element of renderedElements(renderToStaticMarkup(render()))) {
      add(file, element);
    }
  }
  for (const [file, elements] of Object.entries(itemElements)) {
    for (const element of elements()) {
      add(file, {
        tag: "div",
        slot: element.props["data-slot"],
        marked: Object.hasOwn(element.props, "data-cv-primitive"),
        className: element.props.className,
        focusable: true,
      });
    }
  }

  const insetItems = [];
  for (const file of filesWithOwnOutline) {
    const withOwnOutline = (byFile.get(file) ?? []).filter(
      (element) => ownOutlineTokens(element.className).length > 0,
    );
    assert(
      withOwnOutline.length > 0,
      `${file}.tsx: the render must include the element with the focus-visible outline`,
    );
    for (const element of withOwnOutline) {
      const label = `${file}.tsx ${String(element.slot)} <${element.tag}>`;
      assert(
        element.focusable,
        `${label} has a focus outline, so it must be focusable`,
      );
      const tokens = ownOutlineTokens(element.className);
      if (Object.hasOwn(OWN_OUTLINE_UNMARKED_ALLOWLIST, element.slot)) {
        assert(!element.marked, `${label} is allow-listed as unmarked`);
        assert.deepEqual(
          tokens.sort(),
          [...OWN_OUTLINE_UNMARKED_ALLOWLIST[element.slot]].sort(),
          `${label}: its outline must stay the v2 ring, or it must be marked`,
        );
        continue;
      }
      assert(
        element.marked,
        `${label} draws its own focus outline (${tokens.join(" ")}) and must carry data-cv-primitive, or the unlayered v2 focus rules in tokens.css override it`,
      );
      if (tokens.includes("focus-visible:outline-offset-[-3px]")) {
        insetItems.push(element.slot);
      }
    }
  }
  assert.deepEqual(
    insetItems.sort(),
    ["cv-dropdown-menu-item", "cv-dropdown-menu-item", "cv-select-item"],
    "SelectItem and both DropdownMenuItem variants draw an inset outline and are marked",
  );
});

test("In a browser, the real SelectItem and DropdownMenuItem classes keep their inset 3px outline under every v2 focus rule", async (t) => {
  const { chromium } = createRequire(import.meta.url)("@playwright/test");
  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    t.skip(
      `Playwright Chromium is not available: ${String(error.message).split("\n")[0]}`,
    );
    return;
  }
  try {
    const h = React.createElement;
    const { SelectItem } = loadTsModule(
      "packages/ui/src/components/ui/select.tsx",
    );
    const { DropdownMenuItem } = loadTsModule(
      "packages/ui/src/components/ui/dropdown-menu.tsx",
    );
    // The props the wrappers hand to Radix, rendered as the <div role tabindex="-1"> Radix
    // makes of them (the items only mount inside an open portal).
    const asRadixItem = (element, id, role) => {
      const { children: _children, ...props } = element.props;
      return h("div", { ...props, id, role, tabIndex: -1 }, id);
    };
    const markup = renderToStaticMarkup(
      h(
        "main",
        null,
        h("button", { id: "plain", type: "button" }, "Lưu"),
        h(
          "div",
          {
            role: "listbox",
            style: { overflow: "hidden auto", padding: "2px" },
          },
          asRadixItem(
            SelectItem({ value: "hn", children: "Hà Nội" }),
            "select-item",
            "option",
          ),
        ),
        h(
          "div",
          { role: "menu", style: { overflow: "hidden auto", padding: "2px" } },
          asRadixItem(
            DropdownMenuItem({ children: "Xem" }),
            "menu-item",
            "menuitem",
          ),
          asRadixItem(
            DropdownMenuItem({ children: "Xóa", variant: "destructive" }),
            "menu-item-destructive",
            "menuitem",
          ),
        ),
        h("div", { id: "probe-ring", className: "outline-solid outline-ring" }),
        h("div", {
          id: "probe-destructive",
          className: "outline-solid outline-destructive",
        }),
      ),
    );
    assert.equal(
      (markup.match(/data-cv-primitive=""/gu) ?? []).length,
      3,
      "the three items render marked",
    );
    const candidates = [
      ...new Set(
        [...markup.matchAll(/\sclass="([^"]*)"/gu)].flatMap((match) =>
          match[1]
            .replaceAll("&amp;", "&")
            .replaceAll("&#x27;", "'")
            .split(/\s+/u)
            .filter(Boolean),
        ),
      ),
    ];
    const indexCssPath = repoPath("packages/ui/src/reference/index.css");
    const compiler = await compileTailwindCss(
      readFileSync(indexCssPath, "utf8"),
      {
        base: path.dirname(indexCssPath),
        from: indexCssPath,
        async loadStylesheet(id, base) {
          const filePath = resolveTailwindStylesheet(id, base);
          return {
            path: filePath,
            base: path.dirname(filePath),
            content: readFileSync(filePath, "utf8"),
          };
        },
      },
    );
    const tailwindCss = compiler.build(candidates);
    const render = async (tokensCss, htmlClass, media) => {
      const page = await browser.newPage();
      if (media) {
        await page.emulateMedia(media);
      }
      await page.setContent(
        `<!doctype html><html lang="vi" data-ui="v2" class="${htmlClass}"><head><style>${tailwindCss}</style><style>${tokensCss}</style></head><body>${markup}</body></html>`,
      );
      // A Tab press first, so the programmatic focus below counts as keyboard focus.
      await page.keyboard.press("Tab");
      const result = await page.evaluate(async () => {
        const outlineOf = (el) => {
          const style = getComputedStyle(el);
          return {
            width: style.outlineWidth,
            offset: style.outlineOffset,
            color: style.outlineColor,
          };
        };
        const focused = {};
        for (const id of [
          "select-item",
          "menu-item",
          "menu-item-destructive",
        ]) {
          const el = document.getElementById(id);
          el.focus();
          // DropdownMenuItem has transition-colors: read the colour once it settles.
          await Promise.all(
            el.getAnimations().map((animation) => animation.finished),
          );
          focused[id] = {
            focusVisible: el.matches(":focus-visible"),
            ...outlineOf(el),
          };
        }
        return {
          focused,
          ring: getComputedStyle(document.getElementById("probe-ring"))
            .outlineColor,
          destructive: getComputedStyle(
            document.getElementById("probe-destructive"),
          ).outlineColor,
        };
      });
      await page.close();
      return result;
    };
    const current = readRepoFile(TOKENS_CSS);
    const onMain = readRepoFile(TOKENS_FIXTURE.fixture);
    const cases = [
      ["v2", "", null],
      ["v2 high contrast", "high-contrast", null],
      ["v2 prefers-contrast: more", "", { contrast: "more" }],
    ];
    for (const [label, htmlClass, media] of cases) {
      const before = await render(onMain, htmlClass, media);
      const after = await render(current, htmlClass, media);
      for (const [id, colorKey] of [
        ["select-item", "ring"],
        ["menu-item", "ring"],
        ["menu-item-destructive", "destructive"],
      ]) {
        // On main the unlayered v2 rule pushed the outline 2px outside the item, where the
        // scrolling list clips it, and gave the destructive item the --ring colour.
        assert.equal(before.focused[id].focusVisible, true, `${label}: ${id}`);
        assert.equal(
          before.focused[id].offset,
          "2px",
          `${label}: ${id} on main`,
        );
        assert.equal(
          before.focused[id].color,
          before.ring,
          `${label}: ${id} on main`,
        );
        assert.deepEqual(
          after.focused[id],
          {
            focusVisible: true,
            width: "3px",
            offset: "-3px",
            color: after[colorKey],
          },
          `${label}: ${id} keeps its own inset outline`,
        );
      }
      assert.notEqual(
        after.destructive,
        after.ring,
        `${label}: colours differ`,
      );
    }
  } finally {
    await browser.close();
  }
});

test("PopoverTrigger and Badge carry no data-cv-primitive, so a bare trigger or a Badge asChild control keeps the base.css 44px floor and 3px outline", () => {
  const h = React.createElement;
  const { Popover, PopoverTrigger } = loadTsModule(
    "packages/ui/src/components/ui/popover.tsx",
  );
  const { Badge } = loadTsModule("packages/ui/src/components/ui/badge.tsx");
  const { InfoHint } = loadTsModule(
    "packages/ui/src/components/ui/info-hint.tsx",
  );

  const baseRules = flattenCssRules(
    parseCssRules(readRepoFile("packages/ui/src/reference/styles/base.css")),
  );
  const ruleWith = (declaration) =>
    baseRules.filter((rule) => rule.declarations?.includes(declaration));
  const floorSelectors = ruleWith("min-height: 44px").flatMap(
    (rule) => rule.selectors,
  );
  const outlineSelectors = ruleWith("outline: 3px solid var(--ring)")
    .flatMap((rule) => rule.selectors)
    .map((selector) => selector.replace(/:focus-visible$/u, ""));

  const controls = [];
  const [trigger] = findElements(
    renderToStaticMarkup(
      h(Popover, null, h(PopoverTrigger, null, "Mở chi tiết")),
    ),
    "button",
  );
  assert.equal(trigger?.["data-slot"], "cv-popover-trigger");
  controls.push({ name: "bare PopoverTrigger", tag: "button", attrs: trigger });

  const [badgeButton] = findElements(
    renderToStaticMarkup(
      h(Badge, { asChild: true }, h("button", { type: "button" }, "Lọc")),
    ),
    "button",
  );
  assert.equal(badgeButton?.["data-slot"], "cv-badge");
  controls.push({
    name: "Badge asChild <button>",
    tag: "button",
    attrs: badgeButton,
  });

  const [badgeLink] = findElements(
    renderToStaticMarkup(
      h(Badge, { asChild: true }, h("a", { href: "#loc" }, "Lọc")),
    ),
    "a",
  );
  assert.equal(badgeLink?.["data-slot"], "cv-badge");
  controls.push({ name: "Badge asChild <a>", tag: "a", attrs: badgeLink });

  for (const control of controls) {
    assert(
      !Object.hasOwn(control.attrs, "data-cv-primitive"),
      `${control.name} must not carry data-cv-primitive`,
    );
    assert(
      outlineSelectors.some((selector) =>
        matchesWrappedTagSelector(selector, control),
      ),
      `${control.name} must receive the base.css 3px focus outline`,
    );
    assert(
      outlineSelectors.some((selector) =>
        matchesWrappedTagSelector(selector, { ...control, inScreen: true }),
      ),
      `${control.name} must keep the base.css D3 3px focus outline even inside [data-cv-screen]`,
    );
    if (control.tag === "button") {
      assert(
        floorSelectors.some((selector) =>
          matchesWrappedTagSelector(selector, control),
        ),
        `${control.name} must receive the base.css 44px floor`,
      );
    }
  }

  const [plainBadge] = findElements(
    renderToStaticMarkup(h(Badge, null, "Mới")),
    "span",
  );
  assert.equal(plainBadge?.["data-slot"], "cv-badge");
  assert(!Object.hasOwn(plainBadge, "data-cv-primitive"));

  // InfoHint keeps its own marked button through PopoverTrigger asChild.
  const [hint] = findElements(
    renderToStaticMarkup(h(InfoHint, { label: "Trợ giúp" }, "Chi tiết")),
    "button",
  );
  assert.equal(hint?.["data-slot"], "cv-info-hint-trigger");
  assert(Object.hasOwn(hint, "data-cv-primitive"));
});

test("Button, ToggleGroupItem and Badge let long Vietnamese labels wrap while icons stay centred and the 44px floor holds", async () => {
  const h = React.createElement;
  const { Button, buttonVariants } = loadTsModule(
    "packages/ui/src/components/ui/button.tsx",
  );
  const { ToggleGroup, ToggleGroupItem } = loadTsModule(
    "packages/ui/src/components/ui/toggle-group.tsx",
  );
  const { Badge } = loadTsModule("packages/ui/src/components/ui/badge.tsx");
  const { cn } = loadTsModule("packages/ui/src/lib/utils.ts");
  const longLabel =
    "Lưu đánh giá và chuyển sang hồ sơ ứng viên tiếp theo trong danh sách chờ";
  const icon = h("svg", { "aria-hidden": "true", viewBox: "0 0 16 16" });
  const tokensOf = (className) =>
    String(className)
      .replaceAll("&amp;", "&")
      .replaceAll("&#x27;", "'")
      .trim()
      .split(/\s+/u);

  for (const size of ["default", "sm", "lg", "xs"]) {
    const [button] = findElements(
      renderToStaticMarkup(h(Button, { size }, icon, longLabel)),
      "button",
    );
    const tokens = tokensOf(button.class);
    for (const required of [
      "whitespace-normal",
      "break-words",
      "max-w-full",
      "text-center",
      "items-center",
      "[&_svg]:shrink-0",
    ]) {
      assert(
        tokens.includes(required),
        `<Button size="${size}"> must include ${required} (got "${button.class}")`,
      );
    }
    assert(
      !tokens.includes("whitespace-nowrap"),
      `<Button size="${size}"> must not force one line`,
    );
    assert(computeHitTargetPx(button.class).heightPx >= 44);
  }
  const optedOut = tokensOf(
    cn(buttonVariants({ className: "whitespace-nowrap" })),
  );
  assert(
    optedOut.includes("whitespace-nowrap") &&
      !optedOut.includes("whitespace-normal"),
    "A caller can still opt back into one line through className",
  );

  const toggleHtml = renderToStaticMarkup(
    h(
      ToggleGroup,
      { type: "single" },
      h(ToggleGroupItem, { value: "a" }, icon, longLabel),
    ),
  );
  const [toggle] = findElements(toggleHtml, "button");
  const toggleTokens = tokensOf(toggle.class);
  for (const required of ["whitespace-normal", "break-words", "text-center"]) {
    assert(toggleTokens.includes(required), `ToggleGroupItem ${required}`);
  }
  assert(!toggleTokens.includes("whitespace-nowrap"));
  // A shrink-0 flex child keeps its max-content width, so its label never wraps.
  assert(
    toggleTokens.includes("shrink") && !toggleTokens.includes("shrink-0"),
    `ToggleGroupItem must be able to shrink (got "${toggle.class}")`,
  );
  assert(toggleTokens.includes("max-w-full"), "ToggleGroupItem max-w-full");
  assert(toggleTokens.includes("min-w-11"), "ToggleGroupItem keeps 44px width");
  const [toggleRoot] = findElements(toggleHtml, "div").filter(
    (el) => el["data-slot"] === "cv-toggle-group",
  );
  assert(
    tokensOf(toggleRoot.class).includes("max-w-full"),
    "ToggleGroup root must not grow past its container",
  );
  assert(computeHitTargetPx(toggle.class).heightPx >= 44);
  const [toggleLabel] = findElements(toggleHtml, "span");
  assert.match(toggleLabel.class, /\bitems-center\b/u);

  for (const size of ["default", "sm"]) {
    const [badge] = findElements(
      renderToStaticMarkup(h(Badge, { size }, icon, longLabel)),
      "span",
    );
    const tokens = tokensOf(badge.class);
    for (const required of [
      "whitespace-normal",
      "break-words",
      "max-w-full",
      "items-center",
    ]) {
      assert(tokens.includes(required), `Badge ${size} ${required}`);
    }
    assert(!tokens.includes("whitespace-nowrap"));
  }
  const [compactBadge] = findElements(
    renderToStaticMarkup(h(Badge, { size: "compact" }, "12")),
    "span",
  );
  const compactTokens = tokensOf(compactBadge.class);
  assert(
    compactTokens.includes("whitespace-nowrap") &&
      !compactTokens.includes("whitespace-normal"),
    "The fixed-height compact counter badge stays on one line",
  );

  // base.css no longer gives marked buttons white-space: normal, so Tailwind must.
  const indexCssPath = repoPath("packages/ui/src/reference/index.css");
  const compiler = await compileTailwindCss(
    readFileSync(indexCssPath, "utf8"),
    {
      base: path.dirname(indexCssPath),
      from: indexCssPath,
      async loadStylesheet(id, base) {
        const filePath = resolveTailwindStylesheet(id, base);
        return {
          path: filePath,
          base: path.dirname(filePath),
          content: readFileSync(filePath, "utf8"),
        };
      },
    },
  );
  const compiled = compiler.build(["whitespace-normal", "break-words"]);
  assert.match(compiled, /\.whitespace-normal\s*\{[^}]*white-space:\s*normal/u);
  assert.match(compiled, /\.break-words\s*\{[^}]*overflow-wrap:\s*break-word/u);
});

test("In a browser, long labels wrap inside a 200px container for Button, ToggleGroupItem and Badge", async (t) => {
  // Class tokens cannot show layout, so this renders the primitives with the Tailwind CSS
  // compiled from this tree and measures them. It needs the Playwright Chromium; where that
  // is not installed (the CI runner) it is skipped and the class checks above still run.
  const { chromium } = createRequire(import.meta.url)("@playwright/test");
  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    t.skip(
      `Playwright Chromium is not available: ${String(error.message).split("\n")[0]}`,
    );
    return;
  }
  try {
    const h = React.createElement;
    const { Button } = loadTsModule("packages/ui/src/components/ui/button.tsx");
    const { ToggleGroup, ToggleGroupItem } = loadTsModule(
      "packages/ui/src/components/ui/toggle-group.tsx",
    );
    const { Badge } = loadTsModule("packages/ui/src/components/ui/badge.tsx");
    const longLabel =
      "Lưu đánh giá và chuyển sang hồ sơ ứng viên tiếp theo trong danh sách chờ xử lý hôm nay";
    const icon = h("svg", { "aria-hidden": "true", viewBox: "0 0 16 16" });
    const box = (id, child) =>
      h("div", { id, style: { width: "200px" } }, child);
    const markup = renderToStaticMarkup(
      h(
        "main",
        null,
        box("button", h(Button, null, icon, longLabel)),
        box(
          "toggle",
          h(
            ToggleGroup,
            { type: "single", variant: "outline" },
            h(ToggleGroupItem, { value: "a" }, icon, longLabel),
            h(ToggleGroupItem, { value: "b" }, "Khác"),
          ),
        ),
        box("badge", h(Badge, null, icon, longLabel)),
      ),
    );
    const candidates = [
      ...new Set(
        [...markup.matchAll(/\sclass="([^"]*)"/gu)].flatMap((match) =>
          match[1]
            .replaceAll("&amp;", "&")
            .replaceAll("&#x27;", "'")
            .split(/\s+/u)
            .filter(Boolean),
        ),
      ),
    ];
    const indexCssPath = repoPath("packages/ui/src/reference/index.css");
    const compiler = await compileTailwindCss(
      readFileSync(indexCssPath, "utf8"),
      {
        base: path.dirname(indexCssPath),
        from: indexCssPath,
        async loadStylesheet(id, base) {
          const filePath = resolveTailwindStylesheet(id, base);
          return {
            path: filePath,
            base: path.dirname(filePath),
            content: readFileSync(filePath, "utf8"),
          };
        },
      },
    );
    const css = compiler.build(candidates);
    const page = await browser.newPage();
    await page.setContent(
      `<!doctype html><html lang="vi"><head><style>${css}</style></head><body>${markup}</body></html>`,
    );
    const measured = await page.evaluate(() => {
      const rectOf = (el) => {
        const rect = el.getBoundingClientRect();
        return { left: rect.left, right: rect.right, height: rect.height };
      };
      const pick = (boxId, selector) => {
        const container = document.getElementById(boxId);
        const el = container.querySelector(selector);
        return { box: rectOf(container), el: rectOf(el) };
      };
      return {
        button: pick("button", "[data-slot='cv-button']"),
        toggleRoot: pick("toggle", "[data-slot='cv-toggle-group']"),
        toggle: pick("toggle", "[data-slot='cv-toggle-group-item']"),
        badge: pick("badge", "[data-slot='cv-badge']"),
      };
    });
    for (const [name, { box: container, el }] of Object.entries(measured)) {
      assert(
        el.right <= container.right + 0.5,
        `${name} must stay inside its 200px container (right edge ${String(el.right)} > ${String(container.right)})`,
      );
    }
    for (const name of ["button", "toggle", "badge"]) {
      assert(
        measured[name].el.height > 60,
        `${name}: the long label must wrap onto several lines (height ${String(measured[name].el.height)})`,
      );
    }
    assert(
      measured.toggle.el.height >= 44,
      "ToggleGroupItem keeps 44px height",
    );
  } finally {
    await browser.close();
  }
});

test("Table links only its own caption: it stops at nested tables and handles fragments, ids, empty and repeated captions", () => {
  const h = React.createElement;
  const { Table, TableBody, TableRow, TableCell, TableCaption } = loadTsModule(
    "packages/ui/src/components/ui/table.tsx",
  );
  const row = (content) =>
    h(TableBody, null, h(TableRow, null, h(TableCell, null, content)));
  const render = (props, ...children) =>
    renderToStaticMarkup(h(Table, props, ...children));
  const containersOf = (html) =>
    findElements(html, "div").filter(
      (el) => el["data-slot"] === "cv-table-container",
    );
  const outerContainer = (html) => containersOf(html)[0];
  const captionsOf = (html) =>
    findElements(html, "caption").filter(
      (el) => el["data-slot"] === "cv-table-caption",
    );
  const assertNoRegion = (html, why) => {
    const container = outerContainer(html);
    assert.equal(container.role, undefined, `${why}: no region`);
    assert.equal(container.tabindex, undefined, `${why}: no tab stop`);
    assert.equal(container["aria-labelledby"], undefined, `${why}: no link`);
  };
  const idCount = (html, id) =>
    [...html.matchAll(/\sid="([^"]*)"/gu)].filter((match) => match[1] === id)
      .length;

  // A captioned Table nested in a cell is not the outer table's caption.
  const nestedHtml = render(
    { scrollable: true },
    row(h(Table, null, h(TableCaption, null, "Bảng con"), row("x"))),
  );
  assertNoRegion(nestedHtml, "outer table with only a nested caption");
  assert(
    captionsOf(nestedHtml)[0].id,
    "The nested Table still names its caption",
  );

  // Outer and nested captions each keep their own, distinct id.
  const bothHtml = render(
    { scrollable: true },
    h(TableCaption, null, "Bảng ngoài"),
    row(
      h(
        Table,
        { scrollable: true },
        h(TableCaption, null, "Bảng con"),
        row("x"),
      ),
    ),
  );
  const [outerCaption, innerCaption] = captionsOf(bothHtml);
  const [outerBox, innerBox] = containersOf(bothHtml);
  assert.equal(outerBox["aria-labelledby"], outerCaption.id);
  assert.equal(innerBox["aria-labelledby"], innerCaption.id);
  assert.notEqual(outerCaption.id, innerCaption.id);
  assert.equal(idCount(bothHtml, outerCaption.id), 1);
  assert.equal(idCount(bothHtml, innerCaption.id), 1);

  // A TableCaption inside a plain nested <table> is neither linked nor given the outer id.
  const plainNestedHtml = render(
    { scrollable: true },
    row(h("table", null, h(TableCaption, null, "Bảng thường"))),
  );
  assertNoRegion(plainNestedHtml, "caption inside a plain nested table");
  assert.equal(captionsOf(plainNestedHtml)[0].id, undefined);

  // A caption placed inside tbody is not the table's caption either.
  assertNoRegion(
    render(
      { scrollable: true },
      h(TableBody, null, h(TableCaption, null, "Sai chỗ")),
    ),
    "caption inside tbody",
  );

  // A caption passed through a Fragment is still a direct child.
  const fragmentHtml = render(
    { scrollable: true },
    h(React.Fragment, null, h(TableCaption, null, "Trong fragment"), row("x")),
  );
  const [fragmentCaption] = captionsOf(fragmentHtml);
  assert(fragmentCaption.id);
  assert.equal(outerContainer(fragmentHtml).role, "region");
  assert.equal(
    outerContainer(fragmentHtml)["aria-labelledby"],
    fragmentCaption.id,
  );

  // An explicit id is kept and used.
  const explicitHtml = render(
    { scrollable: true },
    h(TableCaption, { id: "bang-ung-vien" }, "Ứng viên"),
    row("x"),
  );
  assert.equal(captionsOf(explicitHtml)[0].id, "bang-ung-vien");
  assert.equal(
    outerContainer(explicitHtml)["aria-labelledby"],
    "bang-ung-vien",
  );

  // An empty id is replaced by the generated one.
  const emptyIdHtml = render(
    { scrollable: true },
    h(TableCaption, { id: "" }, "Ứng viên"),
    row("x"),
  );
  const [emptyIdCaption] = captionsOf(emptyIdHtml);
  assert(emptyIdCaption.id && emptyIdCaption.id.length > 0);
  assert.equal(
    outerContainer(emptyIdHtml)["aria-labelledby"],
    emptyIdCaption.id,
  );

  // An id with whitespace cannot be referenced from aria-labelledby.
  const spacedIdHtml = render(
    { scrollable: true },
    h(TableCaption, { id: "bang ung-vien" }, "Ứng viên"),
    row("x"),
  );
  assertNoRegion(spacedIdHtml, "caption id with whitespace");
  assert.equal(captionsOf(spacedIdHtml)[0].id, "bang ung-vien");

  // A caption with no content gives no name, so no region.
  for (const [why, content] of [
    ["empty caption", undefined],
    ["whitespace caption", "   "],
    ["null caption", null],
    ["empty fragment caption", h(React.Fragment, null, " ")],
  ]) {
    assertNoRegion(
      render({ scrollable: true }, h(TableCaption, null, content), row("x")),
      why,
    );
  }
  // 0 is real content.
  const zeroHtml = render(
    { scrollable: true },
    h(TableCaption, null, 0),
    row("x"),
  );
  assert.equal(outerContainer(zeroHtml).role, "region");

  // Two captions: the first is linked, the second gets no id, so no id repeats.
  const twoHtml = render(
    { scrollable: true },
    h(TableCaption, null, "Thứ nhất"),
    h(TableCaption, null, "Thứ hai"),
    row("x"),
  );
  const [first, second] = captionsOf(twoHtml);
  assert.equal(outerContainer(twoHtml)["aria-labelledby"], first.id);
  assert.equal(second.id, undefined);
  assert.equal(idCount(twoHtml, first.id), 1);

  // As in HTML, only the first caption names the table: when it is empty, nothing is
  // linked and a later caption is still ignored.
  const emptyFirstHtml = render(
    { scrollable: true },
    h(TableCaption, null, ""),
    h(TableCaption, null, "Thật"),
    row("x"),
  );
  assertNoRegion(emptyFirstHtml, "empty first caption, filled second caption");
  for (const caption of captionsOf(emptyFirstHtml)) {
    assert.equal(caption.id, undefined, "No caption gets an id");
  }

  // An explicit label still wins over the caption.
  const labelledHtml = render(
    { scrollable: true, containerLabel: "Bảng ứng viên" },
    h(TableCaption, null, "Chú thích"),
    row("x"),
  );
  assert.equal(outerContainer(labelledHtml)["aria-label"], "Bảng ứng viên");
  assert.equal(outerContainer(labelledHtml)["aria-labelledby"], undefined);

  // A TableCaption outside any Table renders no id.
  const [loneCaption] = captionsOf(
    renderToStaticMarkup(h("table", null, h(TableCaption, null, "Một mình"))),
  );
  assert.equal(loneCaption.id, undefined);
});

async function compileReferenceCssFor(markup) {
  const candidates = [
    ...new Set(
      [...markup.matchAll(/\sclass="([^"]*)"/gu)].flatMap((match) =>
        match[1]
          .replaceAll("&amp;", "&")
          .replaceAll("&#x27;", "'")
          .split(/\s+/u)
          .filter(Boolean),
      ),
    ),
  ];
  const indexCssPath = repoPath("packages/ui/src/reference/index.css");
  const compiler = await compileTailwindCss(
    readFileSync(indexCssPath, "utf8"),
    {
      base: path.dirname(indexCssPath),
      from: indexCssPath,
      async loadStylesheet(id, base) {
        const filePath = resolveTailwindStylesheet(id, base);
        return {
          path: filePath,
          base: path.dirname(filePath),
          content: readFileSync(filePath, "utf8"),
        };
      },
    },
  );
  return compiler.build(candidates);
}

async function launchChromiumOrSkip(t) {
  const { chromium } = createRequire(import.meta.url)("@playwright/test");
  try {
    return await chromium.launch();
  } catch (error) {
    t.skip(
      `Playwright Chromium is not available: ${String(error.message).split("\n")[0]}`,
    );
    return null;
  }
}

test("In a browser, an indeterminate Checkbox gets the selected background and shows a dash instead of a tick", async (t) => {
  const browser = await launchChromiumOrSkip(t);
  if (!browser) {
    return;
  }
  try {
    const h = React.createElement;
    const { Checkbox } = loadTsModule(
      "packages/ui/src/components/ui/checkbox.tsx",
    );
    const markup = renderToStaticMarkup(
      h(
        "main",
        null,
        h(Checkbox, { id: "off", "aria-label": "Không chọn", checked: false }),
        h(Checkbox, { id: "on", "aria-label": "Đã chọn", checked: true }),
        h(Checkbox, {
          id: "mixed",
          "aria-label": "Chọn một phần",
          checked: "indeterminate",
        }),
      ),
    );
    const css = await compileReferenceCssFor(markup);
    const page = await browser.newPage();
    await page.setContent(
      `<!doctype html><html lang="vi"><head><style>${css}</style></head><body>${markup}</body></html>`,
    );
    const read = () =>
      page.evaluate(() => {
        const describe = (id) => {
          const root = document.getElementById(id);
          const style = getComputedStyle(root);
          const shown = (selector) => {
            const svg = root.querySelector(selector);
            return svg ? getComputedStyle(svg).display !== "none" : false;
          };
          return {
            background: style.backgroundColor,
            border: style.borderTopColor,
            tick: shown(".tabler-icon-check"),
            dash: shown(".tabler-icon-minus"),
          };
        };
        return {
          off: describe("off"),
          on: describe("on"),
          mixed: describe("mixed"),
        };
      });
    const { off, on, mixed } = await read();
    assert.notEqual(on.background, off.background, "checked is filled");
    assert.equal(
      mixed.background,
      on.background,
      "indeterminate is filled like checked",
    );
    assert.equal(
      mixed.border,
      on.border,
      "indeterminate has the checked border",
    );
    assert.deepEqual(
      { tick: on.tick, dash: on.dash },
      { tick: true, dash: false },
      "checked shows the tick only",
    );
    assert.deepEqual(
      { tick: mixed.tick, dash: mixed.dash },
      { tick: false, dash: true },
      "indeterminate shows the dash only",
    );
    assert.deepEqual(
      { tick: off.tick, dash: off.dash },
      { tick: false, dash: false },
      "unchecked shows no mark",
    );

    await page.emulateMedia({ forcedColors: "active" });
    const forced = await read();
    assert.equal(
      forced.mixed.dash,
      true,
      "forced colours: the dash still shows",
    );
    assert.equal(forced.on.tick, true, "forced colours: the tick still shows");
    await page.close();
  } finally {
    await browser.close();
  }
});

test("In a browser, a long AlertDialogContent stays inside a 400px-tall viewport and scrolls to its actions", async (t) => {
  const browser = await launchChromiumOrSkip(t);
  if (!browser) {
    return;
  }
  try {
    const h = React.createElement;
    const {
      AlertDialogContent,
      AlertDialogHeader,
      AlertDialogTitle,
      AlertDialogDescription,
      AlertDialogFooter,
      AlertDialogAction,
      AlertDialogCancel,
    } = loadTsModule("packages/ui/src/components/ui/alert-dialog.tsx");
    // The content only mounts inside an open portal, so this renders the class the wrapper
    // hands to Radix on the <div role="alertdialog"> Radix makes of it.
    const contentClass = AlertDialogContent({ children: null }).props
      .children[1].props.className;
    // Title, description and buttons are Radix parts too: render their props on plain tags.
    const asTag = (tag, element, extra, children) => {
      const { children: _children, ...props } = element.props;
      return h(tag, { ...props, ...extra }, children);
    };
    const longText = Array.from(
      { length: 40 },
      (_, i) =>
        `Dòng ${String(i + 1)}: xóa hồ sơ ứng viên này sẽ gỡ luôn điểm đánh giá và ghi chú của người phỏng vấn.`,
    ).join(" ");
    const body = h(
      React.Fragment,
      null,
      h(
        AlertDialogHeader,
        null,
        asTag("h2", AlertDialogTitle({}), {}, "Xóa hồ sơ?"),
        asTag("p", AlertDialogDescription({}), {}, longText),
      ),
      h(
        AlertDialogFooter,
        null,
        asTag("button", AlertDialogCancel({}), { type: "button" }, "Hủy"),
        asTag(
          "button",
          AlertDialogAction({ variant: "destructive" }),
          { id: "action", type: "button" },
          "Xóa",
        ),
      ),
    );
    const oldClass = contentClass
      .split(/\s+/u)
      .filter(
        (token) =>
          !["max-h-[90dvh]", "overflow-y-auto", "overscroll-contain"].includes(
            token,
          ),
      )
      .join(" ");
    const markup = renderToStaticMarkup(
      h(
        "main",
        null,
        h(
          "div",
          { id: "fixed", role: "alertdialog", className: contentClass },
          body,
        ),
        h(
          "div",
          { id: "old", role: "alertdialog", className: oldClass, hidden: true },
          body,
        ),
      ),
    );
    const css = await compileReferenceCssFor(markup);
    const page = await browser.newPage({
      viewport: { width: 800, height: 400 },
    });
    await page.setContent(
      `<!doctype html><html lang="vi"><head><style>${css}</style></head><body>${markup}</body></html>`,
    );
    const measure = (id) =>
      page.evaluate((dialogId) => {
        for (const el of document.querySelectorAll("[role=alertdialog]")) {
          el.hidden = el.id !== dialogId;
        }
        const dialog = document.getElementById(dialogId);
        const rect = dialog.getBoundingClientRect();
        return {
          top: rect.top,
          bottom: rect.bottom,
          scrollHeight: dialog.scrollHeight,
          clientHeight: dialog.clientHeight,
          overflowY: getComputedStyle(dialog).overflowY,
          viewport: window.innerHeight,
        };
      }, id);

    const before = await measure("old");
    assert(
      before.top < 0 && before.bottom > before.viewport,
      `without the cap the long dialog runs past both edges (${String(before.top)}..${String(before.bottom)})`,
    );

    const after = await measure("fixed");
    assert(
      after.top >= 0,
      `top edge stays in the viewport (${String(after.top)})`,
    );
    assert(
      after.bottom <= after.viewport,
      `bottom edge stays in the viewport (${String(after.bottom)} > ${String(after.viewport)})`,
    );
    assert.equal(after.overflowY, "auto");
    assert(
      after.scrollHeight > after.clientHeight,
      "the long content overflows the capped box, so it scrolls",
    );

    const action = await page.evaluate(() => {
      const dialog = document.getElementById("fixed");
      const button = dialog.querySelector("#action");
      const startedHidden =
        button.getBoundingClientRect().top >=
        dialog.getBoundingClientRect().bottom;
      button.scrollIntoView({ block: "nearest" });
      const box = dialog.getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      return {
        startedHidden,
        scrolled: dialog.scrollTop,
        inside:
          rect.top >= box.top - 0.5 &&
          rect.bottom <= box.bottom + 0.5 &&
          rect.bottom <= window.innerHeight + 0.5,
      };
    });
    assert(action.startedHidden, "the action starts below the fold");
    assert(action.scrolled > 0, "the dialog itself scrolls");
    assert(
      action.inside,
      "the action scrolls into view inside the dialog and viewport",
    );
    await page.close();
  } finally {
    await browser.close();
  }
});

test("In a browser, long DropdownMenu, Popover and Select content stays inside a 400px-tall viewport and scrolls to its last item", async (t) => {
  const browser = await launchChromiumOrSkip(t);
  if (!browser) {
    return;
  }
  try {
    const h = React.createElement;
    const { DropdownMenuContent, DropdownMenuItem } = loadTsModule(
      "packages/ui/src/components/ui/dropdown-menu.tsx",
    );
    const { PopoverContent } = loadTsModule(
      "packages/ui/src/components/ui/popover.tsx",
    );
    const { SelectContent, SelectItem } = loadTsModule(
      "packages/ui/src/components/ui/select.tsx",
    );
    // The contents only mount inside an open portal. Render the class each wrapper hands
    // to Radix on a fixed box placed as Radix's popper would (under a trigger at 40px),
    // with the available-height variable Radix sets there: 400 - 40 - 6 = 354px.
    const contentClass = (element) => element.props.children.props.className;
    const asRadixItem = (element, extra, text) => {
      const { children: _children, ...props } = element.props;
      return h("div", { ...props, ...extra, tabIndex: -1 }, text);
    };
    const labels = Array.from(
      { length: 24 },
      (_, i) => `Mục ${String(i + 1)}: chuyển hồ sơ sang vòng phỏng vấn`,
    );
    // Radix's popper sets the variable to the room between the trigger and the edge.
    const popperBox = (id, className, variable, extra, children, top = 46) =>
      h(
        "div",
        {
          id,
          className,
          hidden: true,
          style: {
            position: "fixed",
            top: `${String(top)}px`,
            left: "16px",
            [variable]: `${String(400 - top)}px`,
          },
          ...extra,
        },
        ...children,
      );
    const dropdownClass = contentClass(DropdownMenuContent({ children: null }));
    const popoverClass = contentClass(PopoverContent({ children: null }));
    const selectClass = contentClass(SelectContent({ children: null }));
    const withoutCap = (className, extra) =>
      [
        ...className
          .split(/\s+/u)
          .filter(
            (token) =>
              !token.startsWith("max-h-") &&
              !["overflow-y-auto", "overscroll-contain"].includes(token),
          ),
        ...extra,
      ].join(" ");
    const menuItems = labels.map((label, i) =>
      asRadixItem(
        DropdownMenuItem({ children: null }),
        { role: "menuitem", "data-last": i === labels.length - 1 ? "" : null },
        label,
      ),
    );
    const popoverBody = h(
      React.Fragment,
      null,
      ...labels.map((label) => h("p", null, label)),
      h("button", { type: "button", "data-last": "" }, "Lưu"),
    );
    const selectItems = labels.map((label, i) =>
      asRadixItem(
        SelectItem({ value: String(i), children: null }),
        { role: "option", "data-last": i === labels.length - 1 ? "" : null },
        label,
      ),
    );
    const markup = renderToStaticMarkup(
      h(
        "main",
        null,
        popperBox(
          "dropdown",
          dropdownClass,
          "--radix-dropdown-menu-content-available-height",
          { role: "menu", "data-state": "open" },
          menuItems,
        ),
        popperBox(
          "dropdown-old",
          withoutCap(dropdownClass, ["overflow-hidden"]),
          "--radix-dropdown-menu-content-available-height",
          { role: "menu", "data-state": "open" },
          menuItems,
        ),
        popperBox(
          "popover",
          popoverClass,
          "--radix-popover-content-available-height",
          { role: "dialog", "data-state": "open", "data-side": "bottom" },
          [popoverBody],
        ),
        popperBox(
          "popover-old",
          withoutCap(popoverClass, []),
          "--radix-popover-content-available-height",
          { role: "dialog", "data-state": "open", "data-side": "bottom" },
          [popoverBody],
        ),
        // A trigger low on the screen leaves 200px, less than the 20rem ceiling.
        popperBox(
          "select",
          selectClass,
          "--radix-select-content-available-height",
          { role: "listbox", "data-state": "open", "data-side": "bottom" },
          selectItems,
          200,
        ),
        popperBox(
          "select-old",
          withoutCap(selectClass, ["max-h-80", "overflow-y-auto"]),
          "--radix-select-content-available-height",
          { role: "listbox", "data-state": "open", "data-side": "bottom" },
          selectItems,
          200,
        ),
        popperBox(
          "select-roomy",
          selectClass,
          "--radix-select-content-available-height",
          { role: "listbox", "data-state": "open", "data-side": "bottom" },
          selectItems,
        ),
      ),
    );
    const css = await compileReferenceCssFor(markup);
    const page = await browser.newPage({
      viewport: { width: 800, height: 400 },
    });
    // The open animation scales the box; drop it so the measured box is the settled one.
    await page.setContent(
      `<!doctype html><html lang="vi"><head><style>${css}</style><style>*{animation:none!important;transition:none!important}</style></head><body>${markup}</body></html>`,
    );
    const measure = (id) =>
      page.evaluate((boxId) => {
        for (const el of document.querySelectorAll("main > div")) {
          el.hidden = el.id !== boxId;
        }
        const box = document.getElementById(boxId);
        const rect = box.getBoundingClientRect();
        const last = box.querySelector("[data-last]");
        const startedHidden = last.getBoundingClientRect().top >= rect.bottom;
        last.scrollIntoView({ block: "nearest" });
        const lastRect = last.getBoundingClientRect();
        const after = box.getBoundingClientRect();
        return {
          top: rect.top,
          bottom: rect.bottom,
          overflowY: getComputedStyle(box).overflowY,
          scrollHeight: box.scrollHeight,
          clientHeight: box.clientHeight,
          scrolled: box.scrollTop,
          startedHidden,
          lastInside:
            lastRect.top >= after.top - 0.5 &&
            lastRect.bottom <= after.bottom + 0.5 &&
            lastRect.bottom <= window.innerHeight + 0.5,
          viewport: window.innerHeight,
        };
      }, id);

    for (const id of ["dropdown", "popover", "select"]) {
      const before = await measure(`${id}-old`);
      assert(
        before.bottom > before.viewport,
        `${id}: without the cap the long content runs past the bottom edge (${String(before.bottom)})`,
      );
      const after = await measure(id);
      assert(after.top >= 0, `${id}: top edge stays on screen`);
      assert(
        after.bottom <= after.viewport + 0.5,
        `${id}: bottom edge stays on screen (${String(after.bottom)} > ${String(after.viewport)})`,
      );
      assert.equal(after.overflowY, "auto", `${id}: the box scrolls`);
      assert(
        after.scrollHeight > after.clientHeight,
        `${id}: the long content overflows the capped box`,
      );
      assert(after.startedHidden, `${id}: the last item starts below the fold`);
      assert(after.scrolled > 0, `${id}: the box itself scrolls`);
      assert(after.lastInside, `${id}: the last item scrolls into view`);
    }
    // With 354px of room the Select keeps its 20rem ceiling.
    const roomy = await measure("select-roomy");
    assert(
      Math.abs(roomy.bottom - roomy.top - 320) <= 0.5,
      `select: 20rem tall when there is room (${String(roomy.bottom - roomy.top)})`,
    );
    await page.close();
  } finally {
    await browser.close();
  }
});

/** Extracts custom property names declared in a CSS text, optionally filtered by selector predicate. */
function collectDeclaredCustomProperties(css, selectorPredicate = () => true) {
  const names = new Set();
  for (const rule of flattenCssRules(parseCssRules(css))) {
    if (!rule.selectors || !rule.declarations) continue;
    const contextStr = rule.context.join(" > ");
    const matches = rule.selectors.some((sel) =>
      selectorPredicate(canonicalizeCssSelector(sel), contextStr),
    );
    if (!matches) continue;
    for (const decl of rule.declarations) {
      const m = /^(--[a-zA-Z0-9_-]+)\s*:/u.exec(decl);
      if (m) names.add(m[1]);
    }
  }
  return names;
}

/** True when a CSS property paints a color and therefore requires BOTH :root and .dark tokens. */
function isColorCssProperty(property) {
  const prop = property.trim().toLowerCase();
  return (
    prop === "color" ||
    prop === "background" ||
    prop === "background-color" ||
    prop === "border" ||
    prop === "outline" ||
    prop === "fill" ||
    prop === "stroke" ||
    prop === "box-shadow" ||
    prop === "text-shadow" ||
    prop.endsWith("-color")
  );
}

/** Parses every top-level var(--name[, fallback]) invocation with its CSS property name. */
function extractCssVarUsages(css) {
  const usages = [];
  for (const rule of flattenCssRules(parseCssRules(css))) {
    for (const decl of rule.declarations ?? []) {
      const colonIdx = decl.indexOf(":");
      if (colonIdx === -1) continue;
      const property = decl.slice(0, colonIdx).trim();
      const value = decl.slice(colonIdx + 1);
      let idx = 0;
      while (idx < value.length) {
        const start = value.indexOf("var(", idx);
        if (start === -1) break;
        let depth = 1;
        let pos = start + 4;
        while (pos < value.length && depth > 0) {
          if (value[pos] === "(") depth += 1;
          else if (value[pos] === ")") depth -= 1;
          pos += 1;
        }
        const inner = value.slice(start + 4, pos - 1).trim();
        const parts = splitCssTopLevel(inner, ",");
        const name = parts[0]?.trim() ?? "";
        const hasFallback =
          parts.length > 1 && parts.slice(1).join(",").trim().length > 0;
        if (name.startsWith("--")) {
          usages.push({
            property,
            isColor: isColorCssProperty(property),
            name,
            hasFallback,
            raw: value.slice(start, pos),
          });
        }
        idx = start + 4;
      }
    }
  }
  return usages;
}

/**
 * Validates D4 dual-condition CSS variable rule against tokens.css and :root / .dark when v2 is off.
 * Color properties must be defined in BOTH :root and .dark (or provide an explicit fallback).
 */
function validateDualConditionCssVariables(
  css,
  v2Tokens,
  rootWhenV2Off,
  darkWhenV2Off,
) {
  const violations = [];
  for (const usage of extractCssVarUsages(css)) {
    if (!v2Tokens.has(usage.name)) {
      violations.push(
        `${usage.property}: ${usage.raw}: "${usage.name}" is not declared in packages/ui/src/tokens.css`,
      );
      continue;
    }
    if (usage.hasFallback) {
      continue;
    }
    if (usage.isColor) {
      if (!rootWhenV2Off.has(usage.name) || !darkWhenV2Off.has(usage.name)) {
        violations.push(
          `${usage.property}: ${usage.raw}: color variable "${usage.name}" must be declared in BOTH :root and .dark when v2 is off (or provide a fallback)`,
        );
      }
    } else if (!rootWhenV2Off.has(usage.name)) {
      violations.push(
        `${usage.property}: ${usage.raw}: "${usage.name}" is v2-only (absent from :root when v2 is off) and must provide a fallback`,
      );
    }
  }
  return violations;
}

test("screen-typography.css covers h1-h6, p, label, small in rem without dead h1:focus, excludes primitives & data-cv-legacy, and passes hardened D4 color variable checks", () => {
  const typographyCss = readRepoFile("packages/ui/src/screen-typography.css");
  const rules = flattenCssRules(parseCssRules(typographyCss));
  assert(
    rules.length >= 10,
    "screen-typography.css must declare heading and text rules",
  );

  const coveredTags = new Set();
  for (const rule of rules) {
    assert(
      rule.selectors?.length > 0,
      "screen-typography.css must contain style rules",
    );
    for (const selector of rule.selectors) {
      const canonical = canonicalizeCssSelector(selector);
      assert(
        canonical.startsWith(":where([data-cv-screen]) "),
        `screen-typography.css selector must be scoped to [data-cv-screen]: "${canonical}"`,
      );
      assert(
        canonical.includes(
          ":where(:not([data-cv-primitive], [data-cv-legacy], [data-cv-legacy] *))",
        ),
        `screen-typography.css selector must exclude primitives and [data-cv-legacy] subtrees: "${canonical}"`,
      );
      assert(
        !canonical.includes(":focus"),
        `screen-typography.css must not include dead h1:focus rule overridden by design.css .cv-theme: "${canonical}"`,
      );
      for (const tag of [
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "p",
        "label",
        "small",
      ]) {
        const re = new RegExp(`(^|[(,\\s])${tag}(?![\\w-])`, "u");
        if (re.test(canonical)) {
          coveredTags.add(tag);
        }
      }
    }
    for (const decl of rule.declarations ?? []) {
      assert(
        !/\b\d+(?:\.\d+)?px\b/u.test(decl),
        `screen-typography.css must use rem units rather than px: "${decl}"`,
      );
    }
  }

  for (const requiredTag of [
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "p",
    "label",
    "small",
  ]) {
    assert(
      coveredTags.has(requiredTag),
      `screen-typography.css must define base typography for <${requiredTag}>`,
    );
  }

  // Hardened D4 dual-condition verification (Item 3): color variables must exist in BOTH :root AND .dark when v2 is off.
  const v2Tokens = collectDeclaredCustomProperties(readRepoFile(TOKENS_CSS));
  const isRoot = (sel, ctx) => !ctx.includes("@theme") && sel === ":root";
  const isDark = (sel, ctx) => !ctx.includes("@theme") && sel === ".dark";
  const refIndexCss = readRepoFile("packages/ui/src/reference/index.css");
  const refTokensCss = readRepoFile(
    "packages/ui/src/reference/styles/tokens.css",
  );
  const rootWhenV2Off = new Set([
    ...collectDeclaredCustomProperties(refIndexCss, isRoot),
    ...collectDeclaredCustomProperties(refTokensCss, isRoot),
  ]);
  const darkWhenV2Off = new Set([
    ...collectDeclaredCustomProperties(refIndexCss, isDark),
    ...collectDeclaredCustomProperties(refTokensCss, isDark),
  ]);

  assert(
    extractCssVarUsages(typographyCss).length >= 3,
    "screen-typography.css must use design token variables",
  );
  assert.deepEqual(
    validateDualConditionCssVariables(
      typographyCss,
      v2Tokens,
      rootWhenV2Off,
      darkWhenV2Off,
    ),
    [],
    "screen-typography.css must satisfy hardened D4 dual-condition variable rule",
  );

  // Self-tests (Item 3): --readable-muted fails (absent from .dark when v2 is off), --muted-foreground passes.
  assert.equal(
    validateDualConditionCssVariables(
      ".x { color: var(--readable-muted); }",
      v2Tokens,
      rootWhenV2Off,
      darkWhenV2Off,
    ).length,
    1,
    "Color variable --readable-muted (missing in .dark when v2 is off) must FAIL hardened D4 check",
  );
  assert.deepEqual(
    validateDualConditionCssVariables(
      ".x { color: var(--muted-foreground); }",
      v2Tokens,
      rootWhenV2Off,
      darkWhenV2Off,
    ),
    [],
    "Color variable --muted-foreground (present in BOTH :root and .dark) must PASS hardened D4 check",
  );
  assert.deepEqual(
    validateDualConditionCssVariables(
      ".x { color: var(--readable-muted, #94a3b8); }",
      v2Tokens,
      rootWhenV2Off,
      darkWhenV2Off,
    ),
    [],
    "Color variable with explicit fallback must PASS hardened D4 check",
  );
  assert.equal(
    validateDualConditionCssVariables(
      ".x { outline-width: var(--focus-ring-width); }",
      v2Tokens,
      rootWhenV2Off,
      darkWhenV2Off,
    ).length,
    1,
    "Bare v2-only variable must fail D4 check",
  );
  assert.equal(
    validateDualConditionCssVariables(
      ".x { font-size: var(--type-base); }",
      v2Tokens,
      rootWhenV2Off,
      darkWhenV2Off,
    ).length,
    1,
    "Reference-only variable absent from tokens.css must fail D4 check",
  );
  assert.deepEqual(
    validateDualConditionCssVariables(
      ".x { background: var(--navigation-selection, var(--muted)); }",
      v2Tokens,
      rootWhenV2Off,
      darkWhenV2Off,
    ),
    [],
    "v2-only variable with explicit fallback must pass D4 check",
  );
});

/** Resolves relative @import "..." [layer(...)]; directives in a CSS file for browser tests. */
function inlineLocalCssImports(relPath, overrides = {}) {
  const absPath = repoPath(relPath);
  const baseDir = path.dirname(absPath);
  const raw = overrides[relPath] ?? readFileSync(absPath, "utf8");
  return raw.replace(
    /@import\s+["'](\.[^"']+)["'](?:\s+layer\(([^)]+)\))?\s*;/gu,
    (_full, specifier, layerName) => {
      const targetAbs = path.resolve(baseDir, specifier);
      const targetRel = path.relative(ROOT, targetAbs).replaceAll("\\", "/");
      const inlined = inlineLocalCssImports(targetRel, overrides);
      return layerName
        ? `@layer ${layerName.trim()} {\n${inlined}\n}`
        : inlined;
    },
  );
}

test("In a browser with real main.tsx CSS load order, .cv-theme wrapper, and compiled Tailwind, @layer components yields to @layer utilities, D1 isolates all 5 distinguishing properties across 3 zones (Light & Dark), h1 focus matches main baseline, and D3/primitives hold", async (t) => {
  const browser = await launchChromiumOrSkip(t);
  if (!browser) {
    return;
  }
  try {
    const h = React.createElement;
    const { Label } = loadTsModule("packages/ui/src/components/ui/label.tsx");
    const labelMarkup = renderToStaticMarkup(
      h(
        Label,
        { id: "screen-prim-label", htmlFor: "screen-input" },
        "Nhãn primitive",
      ),
    );
    assert(
      !labelMarkup.includes("data-cv-primitive"),
      "Label primitive intentionally carries no data-cv-primitive (Item 1)",
    );

    const markup = `
      <h1 id="bare-override-h1" class="text-[22px]">Tiêu đề ghi đè bằng lớp</h1>
      <div class="new-workspace live-workspace">
        <section id="unmarked">
          <h1 id="unmarked-h1">Màn chưa chuyển</h1>
          <h2 id="unmarked-h2">Mục cấp hai cũ</h2>
          <h2 id="unmarked-h2-tw" class="text-sm">Mục cấp hai cũ có tiện ích</h2>
          <h3 id="unmarked-h3">Mục cấp ba cũ</h3>
          <h3 id="unmarked-h3-tw" class="text-sm">Mục cấp ba cũ có tiện ích</h3>
          <p id="unmarked-p">Đoạn văn cũ có giới hạn độ rộng 65 ký tự từ styles.css</p>
          <label id="unmarked-label">Nhãn trường cũ</label>
          <small id="unmarked-small">Phụ chú cũ</small>
          <input id="unmarked-input" type="text" value="abc" />
          <div id="unmarked-prim" data-cv-primitive="" class="shadow-md p-3 text-sm">Thẻ primitive</div>
        </section>
        <section id="migrated" data-cv-screen="">
          <h1 id="screen-h1" tabindex="-1">Màn đã chuyển</h1>
          <h1 id="screen-override-h1" class="text-[22px]">Tiêu đề màn ghi đè bằng lớp</h1>
          <h2 id="screen-h2">Mục cấp hai</h2>
          <h2 id="screen-h2-tw" class="text-sm">Mục cấp hai có tiện ích</h2>
          <h3 id="screen-h3">Mục cấp ba</h3>
          <h3 id="screen-h3-tw" class="text-sm">Mục cấp ba có tiện ích</h3>
          <h4 id="screen-h4">Mục cấp bốn</h4>
          <h5 id="screen-h5">Chính sách khuyến nghị</h5>
          <h6 id="screen-h6">Ghi chú nhỏ</h6>
          <p id="screen-p">Đoạn văn mới</p>
          <p id="screen-p-tw" class="mt-4 text-sm">Đoạn văn có tiện ích Tailwind</p>
          <label id="screen-label">Nhãn trường mới</label>
          ${labelMarkup}
          <small id="screen-small">Phụ chú mới</small>
          <input id="screen-input" type="text" value="def" />
          <button id="screen-bare-btn" type="button">Nút trần trong màn</button>
          <button id="screen-prim-btn" type="button" data-cv-primitive="" class="shadow-md p-3 text-sm focus-visible:outline-[3px] focus-visible:outline-solid focus-visible:-outline-offset-[3px] focus-visible:outline-ring">Nút primitive</button>
          <div id="nested-legacy" data-cv-legacy="">
            <h1 id="legacy-h1">Màn cũ lồng bên trong</h1>
            <h2 id="legacy-h2">Mục cấp hai cũ lồng</h2>
            <h2 id="legacy-h2-tw" class="text-sm">Mục cấp hai cũ lồng có tiện ích</h2>
            <h3 id="legacy-h3">Mục cấp ba cũ lồng</h3>
            <h3 id="legacy-h3-tw" class="text-sm">Mục cấp ba cũ lồng có tiện ích</h3>
            <p id="legacy-p">Đoạn văn cũ lồng bên trong giữ nguyên max-width 65ch</p>
            <label id="legacy-label">Nhãn trường cũ lồng</label>
            <small id="legacy-small">Phụ chú cũ lồng</small>
            <input id="legacy-input" type="text" value="xyz" />
            <div id="legacy-prim" data-cv-primitive="" class="shadow-md p-3 text-sm">Primitive trong màn cũ</div>
          </div>
        </section>
      </div>
      <div id="portal-screen" data-cv-screen="">
        <div id="portal-prim-item" tabindex="0" role="option" data-cv-primitive="" class="focus-visible:outline-[3px] focus-visible:outline-solid focus-visible:-outline-offset-[3px] focus-visible:outline-ring">Mục cổng nổi</div>
      </div>`;

    // Real Tailwind compilation from packages/ui/src/reference/index.css (Item 1 & Item 7).
    const compiledTailwindCss = await compileReferenceCssFor(markup);

    // Exact main.tsx load order:
    // (1) @cv/ui/styles.css (with @layer properties, theme, base, components, utilities; and @import "./screen-typography.css" layer(components);)
    // (2) @cv/ui/reference/staff.css = compiled reference/index.css + reference/layers.css
    const scopedStylesCss = inlineLocalCssImports("packages/ui/src/styles.css");
    const scopedLayersCss = inlineLocalCssImports(
      "packages/ui/src/reference/layers.css",
    );

    const baselineStylesCss = inlineLocalCssImports(
      "packages/ui/src/styles.css",
      {
        "packages/ui/src/styles.css": readRepoFile(
          "tests/fixtures/ui-baseline/styles.main.css",
        ),
      },
    );
    const baselineLayersCss = inlineLocalCssImports(
      "packages/ui/src/reference/layers.css",
      {
        "packages/ui/src/reference/styles/base.css": readRepoFile(
          "tests/fixtures/ui-baseline/base.main.css",
        ),
        "packages/ui/src/reference/styles/workspace.css": readRepoFile(
          "tests/fixtures/ui-baseline/workspace.main.css",
        ),
        "packages/ui/src/reference/styles/details.css": readRepoFile(
          "tests/fixtures/ui-baseline/details.main.css",
        ),
      },
    );

    const measurePage = async (stylesCss, layersCss, htmlClass = "") => {
      const page = await browser.newPage();
      await page.setContent(
        `<!doctype html><html lang="vi" class="${htmlClass}"><head><style>${stylesCss}</style><style>${compiledTailwindCss}\n${layersCss}</style></head><body><div class="cv-theme" style="--colorBrandStroke1: rgb(15, 108, 189);">${markup.split('<div id="portal-screen"')[0]}</div><div id="portal-screen"${markup.split('<div id="portal-screen"')[1]}</body></html>`,
      );
      const result = await page.evaluate(() => {
        const read = (id) => {
          const el = document.getElementById(id);
          const s = getComputedStyle(el);
          return {
            display: s.display,
            color: s.color,
            fontSize: s.fontSize,
            fontWeight: s.fontWeight,
            marginTop: s.marginTop,
            marginBottom: s.marginBottom,
            maxWidth: s.maxWidth,
            minHeight: s.minHeight,
            boxShadow: s.boxShadow,
            paddingTop: s.paddingTop,
            paddingLeft: s.paddingLeft,
          };
        };
        const ids = [
          "bare-override-h1",
          "unmarked-h1",
          "unmarked-h2",
          "unmarked-h2-tw",
          "unmarked-h3",
          "unmarked-h3-tw",
          "unmarked-p",
          "unmarked-label",
          "unmarked-small",
          "unmarked-input",
          "unmarked-prim",
          "screen-h1",
          "screen-override-h1",
          "screen-h2",
          "screen-h2-tw",
          "screen-h3",
          "screen-h3-tw",
          "screen-h4",
          "screen-h5",
          "screen-h6",
          "screen-p",
          "screen-p-tw",
          "screen-label",
          "screen-prim-label",
          "screen-small",
          "screen-input",
          "screen-bare-btn",
          "screen-prim-btn",
          "legacy-h1",
          "legacy-h2",
          "legacy-h2-tw",
          "legacy-h3",
          "legacy-h3-tw",
          "legacy-p",
          "legacy-label",
          "legacy-small",
          "legacy-input",
          "legacy-prim",
        ];
        const out = {};
        for (const id of ids) {
          out[id] = read(id);
        }
        // Item 4: programmatic h1.focus() inside [data-cv-screen] on .cv-theme must match main baseline.
        const screenH1 = document.getElementById("screen-h1");
        screenH1.focus();
        const h1FocusStyle = getComputedStyle(screenH1);
        out.screenH1ProgrammaticFocus = {
          activeId: document.activeElement?.id,
          outlineStyle: h1FocusStyle.outlineStyle,
          outlineWidth: h1FocusStyle.outlineWidth,
          outlineColor: h1FocusStyle.outlineColor,
          outlineOffset: h1FocusStyle.outlineOffset,
        };
        return out;
      });

      // D3 focus safety rule on bare button inside [data-cv-screen] (.cv-theme),
      // primitive button inside .cv-theme, and inset primitive item in a Portal outside .cv-theme.
      await page.focus("#screen-bare-btn");
      await page.keyboard.press("Tab");
      const primFocus = await page.evaluate(() => {
        const s = getComputedStyle(document.getElementById("screen-prim-btn"));
        return {
          style: s.outlineStyle,
          width: s.outlineWidth,
          offset: s.outlineOffset,
        };
      });
      await page.keyboard.press("Shift+Tab");
      const bareFocus = await page.evaluate(() => {
        const s = getComputedStyle(document.getElementById("screen-bare-btn"));
        return {
          style: s.outlineStyle,
          width: s.outlineWidth,
          offset: s.outlineOffset,
        };
      });
      await page.focus("#screen-prim-btn");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      const portalPrimFocus = await page.evaluate(() => {
        const el = document.getElementById("portal-prim-item");
        const s = getComputedStyle(el);
        return {
          activeId: document.activeElement?.id,
          style: s.outlineStyle,
          width: s.outlineWidth,
          offset: s.outlineOffset,
        };
      });
      await page.close();
      return { ...result, primFocus, bareFocus, portalPrimFocus };
    };

    const baselineLight = await measurePage(
      baselineStylesCss,
      baselineLayersCss,
      "",
    );
    const scopedLight = await measurePage(scopedStylesCss, scopedLayersCss, "");
    const scopedDark = await measurePage(
      scopedStylesCss,
      scopedLayersCss,
      "dark",
    );

    // 1. Unmarked elements outside [data-cv-screen] keep exact baseline styles.
    for (const id of [
      "unmarked-h1",
      "unmarked-h2",
      "unmarked-h3",
      "unmarked-p",
      "unmarked-label",
      "unmarked-small",
      "unmarked-input",
    ]) {
      assert.deepEqual(
        scopedLight[id],
        baselineLight[id],
        `Unmarked #${id} must match baseline origin/main styles`,
      );
    }
    assert.equal(scopedLight["unmarked-h1"].fontSize, "34px");

    // 2. Item 1: @layer utilities beats @layer components (screen-typography.css) in real main.tsx load order.
    assert.equal(
      scopedLight["screen-p-tw"].fontSize,
      "14px",
      '<p class="mt-4 text-sm"> in [data-cv-screen] must compute to 14px (Tailwind text-sm wins over @layer components)',
    );
    assert.equal(
      scopedLight["screen-p-tw"].marginTop,
      "16px",
      '<p class="mt-4 text-sm"> in [data-cv-screen] must compute to 16px margin-top (Tailwind mt-4 wins over @layer components)',
    );
    assert.equal(scopedLight["screen-p-tw"].maxWidth, "none");

    // Bare <p> in [data-cv-screen] receives screen-typography.css.
    assert.equal(scopedLight["screen-p"].fontSize, "16px");
    assert.equal(scopedLight["screen-p"].marginTop, "8px");
    assert.equal(scopedLight["screen-p"].maxWidth, "none");

    // Item 1: <Label> primitive (no data-cv-primitive) is NOT overridden by screen-typography.css or .new-workspace label.
    assert.equal(
      scopedLight["screen-prim-label"].display,
      "inline-flex",
      "<Label> in [data-cv-screen] must keep inline-flex from Tailwind @layer utilities",
    );
    assert.equal(
      scopedLight["screen-prim-label"].fontSize,
      "14px",
      "<Label> in [data-cv-screen] must keep text-sm (14px), not screen-typography 15px",
    );
    assert.equal(
      scopedLight["screen-prim-label"].fontWeight,
      "600",
      "<Label> in [data-cv-screen] must keep font-semibold (600)",
    );

    // 3. Item 4: programmatic h1.focus() inside [data-cv-screen] matches main baseline on .cv-theme
    //    (design.css .cv-theme (0,3,0) focus-visible rule applies identically to main and branch).
    assert.equal(scopedLight.screenH1ProgrammaticFocus.activeId, "screen-h1");
    assert.equal(
      scopedLight.screenH1ProgrammaticFocus.outlineStyle,
      "solid",
      ".cv-theme design.css focus-visible rule must be active on h1[tabindex=-1] in the test",
    );
    assert.deepEqual(
      scopedLight.screenH1ProgrammaticFocus,
      baselineLight.screenH1ProgrammaticFocus,
      "Programmatic h1.focus() inside [data-cv-screen] must match main baseline on .cv-theme",
    );

    // 4. Item 2: ALL 5 distinguishing properties measured across ALL 3 zones:
    //    (a) unmarked .new-workspace, (b) [data-cv-screen], (c) nested [data-cv-legacy] inside [data-cv-screen].

    // (4.1) input: min-height & padding
    assert.equal(scopedLight["unmarked-input"].minHeight, "46px");
    assert.equal(scopedLight["unmarked-input"].paddingTop, "8px");
    assert.equal(scopedLight["unmarked-input"].paddingLeft, "12px");
    assert.equal(
      scopedLight["screen-input"].minHeight,
      "44px",
      "Bare <input> in [data-cv-screen] drops .new-workspace 46px and keeps base.css D3 44px floor",
    );
    assert.equal(
      scopedLight["screen-input"].paddingTop,
      "0px",
      "Bare <input> in [data-cv-screen] drops .new-workspace 8px top padding",
    );
    assert.equal(
      scopedLight["screen-input"].paddingLeft,
      "0px",
      "Bare <input> in [data-cv-screen] drops .new-workspace 12px left padding",
    );
    assert.equal(scopedLight["legacy-input"].minHeight, "46px");
    assert.equal(scopedLight["legacy-input"].paddingTop, "8px");
    assert.equal(scopedLight["legacy-input"].paddingLeft, "12px");

    // (4.2) label: display
    assert.equal(scopedLight["unmarked-label"].display, "block");
    assert.equal(
      scopedLight["screen-label"].display,
      "inline",
      "Bare <label> in [data-cv-screen] drops .new-workspace label display: block",
    );
    assert.equal(scopedLight["legacy-label"].display, "block");

    // (4.3) small: color (Light AND Dark!)
    assert.equal(
      scopedLight["unmarked-small"].color,
      "rgb(69, 69, 91)",
      "Light unmarked <small> uses legacy --readable-muted",
    );
    assert.equal(
      scopedLight["screen-small"].color,
      "rgb(98, 98, 122)",
      "Light [data-cv-screen] <small> uses --muted-foreground",
    );
    assert.equal(
      scopedLight["legacy-small"].color,
      "rgb(69, 69, 91)",
      "Light nested [data-cv-legacy] <small> restores legacy --readable-muted",
    );
    assert.equal(
      scopedDark["unmarked-small"].color,
      "rgb(69, 69, 91)",
      "Dark unmarked <small> keeps legacy --readable-muted when v2 is off",
    );
    assert.equal(
      scopedDark["screen-small"].color,
      "rgb(161, 161, 181)",
      "Dark [data-cv-screen] <small> switches cleanly to .dark --muted-foreground (Item 3)",
    );
    assert.equal(
      scopedDark["legacy-small"].color,
      "rgb(69, 69, 91)",
      "Dark nested [data-cv-legacy] <small> restores legacy --readable-muted",
    );

    // (4.4) h2 & h3: font-size (bare + Tailwind text-sm override distinguishing unlayered legacy vs @layer components)
    assert.equal(scopedLight["unmarked-h2"].fontSize, "21px");
    assert.equal(scopedLight["unmarked-h3"].fontSize, "17px");
    assert.equal(scopedLight["unmarked-h2-tw"].fontSize, "21px");
    assert.equal(scopedLight["unmarked-h3-tw"].fontSize, "17px");
    assert.equal(scopedLight["screen-h2"].fontSize, "21px");
    assert.equal(scopedLight["screen-h3"].fontSize, "17px");
    assert.equal(
      scopedLight["screen-h2-tw"].fontSize,
      "14px",
      '<h2 class="text-sm"> in [data-cv-screen] must be 14px (proving .new-workspace h2 D1 isolation + @layer components)',
    );
    assert.equal(
      scopedLight["screen-h3-tw"].fontSize,
      "14px",
      '<h3 class="text-sm"> in [data-cv-screen] must be 14px (proving .new-workspace h3 D1 isolation + @layer components)',
    );
    assert.equal(scopedLight["legacy-h2"].fontSize, "21px");
    assert.equal(scopedLight["legacy-h3"].fontSize, "17px");
    assert.equal(scopedLight["legacy-h2-tw"].fontSize, "21px");
    assert.equal(scopedLight["legacy-h3-tw"].fontSize, "17px");

    // (4.5) p: max-width (styles.css 65ch vs none)
    assert.notEqual(
      scopedLight["unmarked-p"].maxWidth,
      "none",
      "Unmarked <p> keeps styles.css max-width: 65ch",
    );
    assert.equal(
      scopedLight["screen-p"].maxWidth,
      "none",
      "[data-cv-screen] <p> drops styles.css max-width: 65ch",
    );
    assert.equal(
      scopedLight["legacy-p"].maxWidth,
      scopedLight["unmarked-p"].maxWidth,
      "Nested [data-cv-legacy] <p> restores styles.css max-width: 65ch",
    );

    // 5. All remaining screen-typography sizes, [data-cv-primitive] shadows & inset focus, and D3 safety rules.
    assert.equal(scopedLight["screen-h1"].fontSize, "30px");
    assert.equal(scopedLight["screen-h4"].fontSize, "15px");
    assert.equal(scopedLight["screen-h5"].fontSize, "14px");
    assert.equal(scopedLight["screen-h6"].fontSize, "13px");
    assert.equal(scopedLight["screen-label"].fontSize, "15px");
    assert.equal(scopedLight["screen-small"].fontSize, "14px");
    assert.equal(scopedLight["legacy-h1"].fontSize, "34px");
    assert.equal(scopedLight["screen-override-h1"].fontSize, "22px");

    assert.notEqual(
      scopedLight["unmarked-prim"].boxShadow,
      "none",
      "Primitive inside .new-workspace keeps Tailwind shadow (Decision A2)",
    );
    assert.notEqual(
      scopedLight["screen-prim-btn"].boxShadow,
      "none",
      "Primitive inside [data-cv-screen] keeps Tailwind shadow (Decision A2)",
    );
    assert.notEqual(
      scopedLight["legacy-prim"].boxShadow,
      "none",
      "Primitive inside [data-cv-legacy] keeps Tailwind shadow (Decision A2)",
    );
    assert.deepEqual(
      scopedLight.primFocus,
      baselineLight.primFocus,
      "Primitive button inside .cv-theme matches main baseline focus outline",
    );
    assert.equal(scopedLight.primFocus.width, "3px");
    assert.equal(scopedLight.primFocus.offset, "3px");
    assert.equal(scopedLight.portalPrimFocus.activeId, "portal-prim-item");
    assert.equal(scopedLight.portalPrimFocus.width, "3px");
    assert.equal(
      scopedLight.portalPrimFocus.offset,
      "-3px",
      "Portal primitive outside .cv-theme keeps its inset -3px Tailwind focus outline",
    );
    assert.equal(scopedLight["screen-bare-btn"].minHeight, "44px");
    assert.equal(scopedLight.bareFocus.width, "3px");
  } finally {
    await browser.close();
  }
});

test("TableHead uses text-sm and whitespace-nowrap without text-xs", () => {
  const { Table, TableHeader, TableRow, TableHead } = loadTsModule(
    "packages/ui/src/components/ui/table.tsx",
  );

  const html = renderToStaticMarkup(
    React.createElement(
      Table,
      null,
      React.createElement(
        TableHeader,
        null,
        React.createElement(
          TableRow,
          null,
          React.createElement(TableHead, null, "Ứng viên"),
        ),
      ),
    ),
  );
  const [head] = findElements(html, "th");
  assert(head, "TableHead must render <th>");
  assert.equal(head["data-slot"], "cv-table-head");
  const classes = (head.class ?? "").split(/\s+/u);
  assert(
    classes.includes("text-sm"),
    `TableHead must include text-sm, got "${head.class}"`,
  );
  assert(
    classes.includes("whitespace-nowrap"),
    `TableHead must include whitespace-nowrap, got "${head.class}"`,
  );
  assert.equal(
    classes.includes("text-xs"),
    false,
    `TableHead must not include text-xs, got "${head.class}"`,
  );
});
