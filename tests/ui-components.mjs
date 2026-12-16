import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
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

  const themeMatch = /@theme\s+inline\s*\{([\s\S]*?)\n\}/u.exec(css);
  assert(themeMatch, "reference/index.css must define an @theme inline block");
  const themeBlock = themeMatch[1];

  for (const mapping of [
    "--color-primary-hover: var(--primary-hover);",
    "--color-success: var(--success);",
    "--color-success-soft: var(--success-soft);",
    "--color-success-soft-fg: var(--success-soft-fg);",
    "--color-warning: var(--warning);",
    "--color-warning-soft: var(--warning-soft);",
    "--color-warning-soft-fg: var(--warning-soft-fg);",
    "--color-destructive-soft: var(--destructive-soft);",
    "--color-destructive-soft-fg: var(--destructive-soft-fg);",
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

test("Checkbox renders true 24x24px target and 3px focus-visible outline", () => {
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

  const checkboxBox = computeHitTargetPx(checkboxEl.class);
  assert.equal(
    checkboxBox.widthPx,
    24,
    `Checkbox widthPx must equal 24, got ${String(checkboxBox.widthPx)} ("${checkboxEl.class}")`,
  );
  assert.equal(
    checkboxBox.heightPx,
    24,
    `Checkbox heightPx must equal 24, got ${String(checkboxBox.heightPx)} ("${checkboxEl.class}")`,
  );
  assert(checkboxBox.widthPx >= 24 && checkboxBox.heightPx >= 24);
  assert.match(
    checkboxEl.class,
    /\bfocus-visible:outline-\[3px\]/u,
    "Checkbox must include focus-visible:outline-[3px]",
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
  assert.match(
    itemA.class,
    /\btext-xs\b/u,
    `Item A with size="sm" must carry text-xs, got "${itemA.class}"`,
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
  for (const requiredBaseRule of [
    "button:where(:not([data-cv-primitive]))",
    "input:where(:not([data-cv-primitive]))",
    "select:where(:not([data-cv-primitive]))",
    "textarea:where(:not([data-cv-primitive]))",
    "a:where(:not([data-cv-primitive])):focus-visible",
    "h2:where(:not([data-cv-primitive]))",
    '[data-slot="button"],',
    "font: inherit;",
    "min-height: 44px;",
    "white-space: normal;",
    "outline: 3px solid var(--ring);",
  ]) {
    assert(
      baseCss.includes(requiredBaseRule),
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
    /export\s+\*\s+from\s+"\.\/controls"/u,
    'packages/ui/src/index.tsx must still re-export * from "./controls"',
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
    "after:-inset-[7px]",
    "after:-inset-[5px]",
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
    "after:-inset-[7px]",
    "after:-inset-[5px]",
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
      "after:-inset-[7px]",
      /\.after\\:-inset-\\\[7px\\\][^{]*\{[^}]*inset:\s*(?:-7px|calc\(7px \* -1\))/u,
    ],
    [
      "after:-inset-[5px]",
      /\.after\\:-inset-\\\[5px\\\][^{]*\{[^}]*inset:\s*(?:-5px|calc\(5px \* -1\))/u,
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
    "after\\:-inset-\\[7px\\]",
    "after\\:-inset-\\[5px\\]",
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
