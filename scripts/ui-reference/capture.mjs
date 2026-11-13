/** Capture all64 pinned reference states against explicitly supplied, already-running UI origins. */
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  statSync,
  realpathSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  validateManifest,
  snapshotEnvironment,
  prepareReferenceState,
  captureReferenceState,
} from "./states.mjs";
import { comparePngBytes } from "./pixels.mjs";

const usage = `node scripts/ui-reference/capture.mjs
  --reference-root <absolute UI_FINAL_HANDOFF_2026-10-31 directory>
  --desktop-url <explicit already-running software URL>
  --website-url <explicit already-running website URL>
  --browser-executable <absolute Chromium156.0.8078.4 executable>
  --tool-root <absolute installed Playwright project directory>
  --output-dir <absolute fresh output directory whose parent exists>
  --timeout-ms <explicit positive action/navigation/launch timeout>

No install, service startup, database or product mutation. Exit0 only when all64 states are captured,
have no page/console/environment errors, match dimensions and every RGBA pixel exactly.
Exit1 retains nonzero differences or failures. Exit2 is invalid input/environment/setup.
--help prints this text without launching a browser.`;

const sha = (data) => createHash("sha256").update(data).digest("hex");
const json = (file) =>
  JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
function absolute(value, name) {
  if (!value || !path.isAbsolute(value))
    throw new Error(`ABSOLUTE_${name}_REQUIRED`);
  return path.resolve(value);
}
function inside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return (
    relative === "" ||
    (!relative.startsWith(".." + path.sep) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}
function contained(root, name) {
  if (typeof name !== "string" || path.isAbsolute(name))
    throw new Error("RELATIVE_MANIFEST_PATH_REQUIRED");
  const result = realpathSync(path.resolve(root, name));
  if (!inside(realpathSync(root), result))
    throw new Error("MANIFEST_PATH_ESCAPES_INPUT_ROOT");
  return result;
}
function origin(value, label) {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new Error(
      `EXPLICIT_HTTP_${label}_WITHOUT_CREDENTIALS_OR_HASH_REQUIRED`,
    );
  return url;
}
function verifyPackage(root, manifest, images) {
  if (
    manifest.snapshotDate !== "2026-10-31" ||
    manifest.screenshots !== 64 ||
    manifest.softwareScreens !== 10 ||
    manifest.websiteScreens !== 4 ||
    manifest.selectedLogo !== "06-vanh-mo" ||
    !Array.isArray(manifest.files)
  )
    throw new Error("EXPECTED_REFERENCE_PACKAGE_MANIFEST_REQUIRED");
  const files = new Set();
  const hashes = {};
  for (const entry of manifest.files) {
    if (files.has(entry.file))
      throw new Error("DUPLICATE_PACKAGE_MANIFEST_PATH");
    files.add(entry.file);
    const bytes = readFileSync(contained(root, entry.file));
    const digest = sha(bytes);
    if (digest !== entry.sha256 || bytes.length !== entry.bytes)
      throw new Error(`REFERENCE_PACKAGE_BYTES_CHANGED:${entry.file}`);
    hashes[entry.file] = digest;
  }
  for (const [name, digest] of Object.entries(images.sourceFiles)) {
    if (
      sha(
        readFileSync(contained(path.join(root, "reference-source"), name)),
      ) !== digest
    )
      throw new Error(`REFERENCE_SOURCE_BYTES_CHANGED:${name}`);
  }
  for (const entry of images.entries) {
    if (!files.has("reference-images/" + entry.file))
      throw new Error("EXPECTED_IMAGE_NOT_PINNED_BY_PACKAGE");
  }
  return hashes;
}

async function main() {
  const { values } = parseArgs({
    options: {
      "reference-root": { type: "string" },
      "desktop-url": { type: "string" },
      "website-url": { type: "string" },
      "browser-executable": { type: "string" },
      "tool-root": { type: "string" },
      "output-dir": { type: "string" },
      "timeout-ms": { type: "string" },
      help: { type: "boolean" },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const referenceRoot = realpathSync(
    absolute(values["reference-root"], "REFERENCE_ROOT"),
  );
  const executablePath = realpathSync(
    absolute(values["browser-executable"], "BROWSER_EXECUTABLE"),
  );
  const toolRoot = realpathSync(absolute(values["tool-root"], "TOOL_ROOT"));
  const outputDir = absolute(values["output-dir"], "OUTPUT_DIR");
  const parent = realpathSync(path.dirname(outputDir));
  const realOutput = path.join(parent, path.basename(outputDir));
  if (
    inside(referenceRoot, realOutput) ||
    inside(path.join(toolRoot, "node_modules"), realOutput)
  )
    throw new Error("OUTPUT_MUST_NOT_MUTATE_REFERENCE_OR_DEPENDENCIES");
  const software = origin(values["desktop-url"], "DESKTOP_URL");
  const website = origin(values["website-url"], "WEBSITE_URL");
  if (software.origin === website.origin)
    throw new Error("TWO_DISTINCT_PRODUCT_ORIGINS_REQUIRED");
  const timeout = Number(values["timeout-ms"]);
  if (!Number.isSafeInteger(timeout) || timeout <= 0)
    throw new Error("EXPLICIT_POSITIVE_TIMEOUT_MS_REQUIRED");
  if (
    !statSync(executablePath).isFile() ||
    !statSync(path.join(toolRoot, "package.json")).isFile()
  )
    throw new Error("EXISTING_BROWSER_AND_TOOL_PROJECT_REQUIRED");
  const requireTool = createRequire(path.join(toolRoot, "package.json"));
  const playwrightPath = requireTool.resolve("@playwright/test");
  const playwrightPackage = json(
    requireTool.resolve("@playwright/test/package.json"),
  );
  const { chromium } = requireTool("@playwright/test");
  if (!chromium) throw new Error("INSTALLED_PLAYWRIGHT_CHROMIUM_REQUIRED");
  const packageManifestPath = path.join(referenceRoot, "PACKAGE_MANIFEST.json");
  const imageManifestPath = path.join(
    referenceRoot,
    "reference-images/manifest.json",
  );
  const packageBytes = readFileSync(packageManifestPath),
    imageBytes = readFileSync(imageManifestPath);
  const packageManifest = json(packageManifestPath),
    imageManifest = json(imageManifestPath);
  const recipes = validateManifest(imageManifest);
  const packageHashes = verifyPackage(
    referenceRoot,
    packageManifest,
    imageManifest,
  );
  const ownDir = path.dirname(fileURLToPath(import.meta.url));
  const scriptHashes = Object.fromEntries(
    ["capture.mjs", "states.mjs", "states.json", "pixels.mjs"].map((name) => [
      name,
      sha(readFileSync(path.join(ownDir, name))),
    ]),
  );
  // Atomic exclusivity at the directory boundary: no recursive mkdir and no reuse.
  mkdirSync(realOutput);
  const save = (name, value) =>
    writeFileSync(path.join(realOutput, name), value, {
      flag: "wx",
      flush: true,
    });
  const saveJson = (name, value) =>
    save(name, JSON.stringify(value, null, 2) + "\n");
  for (const subdir of [
    "expected",
    "actual",
    "diff",
    "states",
    "failure-snapshots",
  ])
    mkdirSync(path.join(realOutput, subdir));
  for (const subdir of ["expected", "actual", "diff"]) {
    for (const group of [
      "software",
      "website",
      "software-mobile",
      "website-mobile",
    ])
      mkdirSync(path.join(realOutput, subdir, group));
  }
  const expected = new Map();
  for (const recipe of recipes) {
    const bytes = readFileSync(
      contained(referenceRoot, "reference-images/" + recipe.file),
    );
    expected.set(recipe.file, bytes);
    save("expected/" + recipe.file, bytes);
  }
  const start = {
    schema: "ui-reference-capture/v1",
    startedAt: new Date().toISOString(),
    referenceRoot,
    desktopUrl: software.href,
    websiteUrl: website.href,
    executablePath,
    executableSha256: sha(readFileSync(executablePath)),
    toolRoot,
    playwrightPath,
    playwrightVersion: playwrightPackage.version,
    requiredEnvironment: snapshotEnvironment,
    timeoutMs: timeout,
    packageManifestSha256: sha(packageBytes),
    imageManifestSha256: sha(imageBytes),
    scriptHashes,
    requestedStates: 64,
    stateModel:
      "ONE_SOURCE_PRODUCER_PAGE; exact navigation/reload vs continuation boundaries from capture-final-handoff.mjs",
    fixtureMode: "REFERENCE_SYNTHETIC_UI",
    servicesStarted: false,
    dependencyInstalls: false,
    limitations:
      "All64 fixture states and exact PNG comparison only; no API authentication/upload/consent/scoring/native or universal accessibility acceptance.",
  };
  saveJson("start.json", start);
  const rows = [],
    cleanupErrors = [];
  let browser,
    decoderContext,
    decoder,
    captureContext,
    page,
    fatal = null,
    actualBrowser = null;
  let interrupted = null;
  const interrupt = (signal) => {
    interrupted = signal;
    void browser?.close().catch((error) => cleanupErrors.push(String(error)));
  };
  const sigint = () => interrupt("SIGINT"),
    sigterm = () => interrupt("SIGTERM");
  process.once("SIGINT", sigint);
  process.once("SIGTERM", sigterm);
  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      timeout,
    });
    actualBrowser = browser.version();
    saveJson("browser.json", {
      actualVersion: actualBrowser,
      requiredVersion: snapshotEnvironment.browser,
    });
    if (actualBrowser !== snapshotEnvironment.browser)
      throw new Error("EXACT_CHROMIUM_156_0_8078_4_REQUIRED");
    decoderContext = await browser.newContext();
    decoder = await decoderContext.newPage();
    decoder.setDefaultTimeout(timeout);
    // The source producer reuses ONE page/context for all64 captures. Native
    // focus/scroll/paint history must survive only the same reset boundaries.
    captureContext = await browser.newContext({
      viewport: recipes[0].viewport,
      deviceScaleFactor: 1,
      locale: "vi-VN",
      colorScheme: "light",
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    captureContext.setDefaultTimeout(timeout);
    captureContext.setDefaultNavigationTimeout(timeout);
    page = await captureContext.newPage();
    let previousPrepared = true;
    for (const [index, recipe] of recipes.entries()) {
      if (interrupted) throw new Error(`CAPTURE_INTERRUPTED:${interrupted}`);
      const began = new Date().toISOString();
      const errors = [],
        consoleErrors = [];
      const onPageError = (error) => errors.push(error.message);
      const onConsole = (message) => {
        if (message.type() === "error") consoleErrors.push(message.text());
      };
      page.on("pageerror", onPageError);
      page.on("console", onConsole);
      const row = {
        sequence: index + 1,
        file: recipe.file,
        startedAt: began,
        status: "FAILED",
        pageErrors: errors,
        consoleErrors,
        producerWorkflow: recipe.producer,
      };
      try {
        if (!recipe.producer.navigate && !previousPrepared)
          throw new Error(
            `PREVIOUS_PRODUCER_STATE_NOT_PREPARED:${recipe.producer.previous_file}`,
          );
        if (!same(page.viewportSize(), recipe.viewport))
          await page.setViewportSize(recipe.viewport);
        previousPrepared = false;
        await prepareReferenceState(
          page,
          recipe,
          {
            software: software.href,
            website: website.href,
          },
          { producer: true },
        );
        previousPrepared = true;
        const { png, observation } = await captureReferenceState(page, recipe);
        row.observation = observation;
        save("actual/" + recipe.file, png);
        row.actualSha256 = sha(png);
        row.expectedSha256 = sha(expected.get(recipe.file));
        const { diffPngBase64, ...comparison } = await comparePngBytes(
          decoder,
          png,
          expected.get(recipe.file),
        );
        const diff = Buffer.from(diffPngBase64, "base64");
        save("diff/" + recipe.file, diff);
        row.diffSha256 = sha(diff);
        row.comparison = comparison;
        row.status =
          errors.length || consoleErrors.length
            ? "ERROR"
            : comparison.exactMatch
              ? "EXACT"
              : "DIFFERENT";
      } catch (error) {
        row.error = {
          name: error.name,
          message: error.message,
          stack: error.stack,
        };
        if (page && !page.isClosed()) {
          try {
            save(
              `failure-snapshots/${String(index + 1).padStart(2, "0")}.png`,
              await page.screenshot({ fullPage: true, timeout }),
            );
          } catch (failure) {
            row.failureScreenshotError = String(failure);
          }
        }
      } finally {
        page.removeListener("pageerror", onPageError);
        page.removeListener("console", onConsole);
        row.finishedAt = new Date().toISOString();
        rows.push(row);
        saveJson(`states/${String(index + 1).padStart(2, "0")}.json`, row);
        console.log(
          JSON.stringify({
            state: index + 1,
            file: row.file,
            status: row.status,
            differentPixels: row.comparison?.differentPixels ?? null,
          }),
        );
      }
    }
  } catch (error) {
    fatal = { name: error.name, message: error.message, stack: error.stack };
  } finally {
    try {
      await captureContext?.close();
    } catch (error) {
      cleanupErrors.push(String(error));
    }
    try {
      await decoderContext?.close();
    } catch (error) {
      cleanupErrors.push(String(error));
    }
    try {
      await browser?.close();
    } catch (error) {
      cleanupErrors.push(String(error));
    }
    process.removeListener("SIGINT", sigint);
    process.removeListener("SIGTERM", sigterm);
    let inputsUnchanged = false;
    try {
      inputsUnchanged =
        sha(readFileSync(packageManifestPath)) === sha(packageBytes) &&
        sha(readFileSync(imageManifestPath)) === sha(imageBytes) &&
        same(
          verifyPackage(referenceRoot, packageManifest, imageManifest),
          packageHashes,
        ) &&
        Object.entries(scriptHashes).every(
          ([name, digest]) =>
            sha(readFileSync(path.join(ownDir, name))) === digest,
        );
    } catch (error) {
      fatal ??= {
        name: error.name,
        message: error.message,
        stack: error.stack,
      };
    }
    const exact = rows.filter((row) => row.status === "EXACT").length;
    const captured = rows.filter((row) => row.actualSha256).length;
    const compared = rows.filter((row) => row.comparison).length;
    const failed = rows.filter((row) =>
      ["FAILED", "ERROR"].includes(row.status),
    ).length;
    const pass =
      rows.length === 64 &&
      exact === 64 &&
      !fatal &&
      !cleanupErrors.length &&
      inputsUnchanged &&
      !interrupted &&
      !browser?.isConnected();
    const report = {
      ...start,
      finishedAt: new Date().toISOString(),
      actualBrowser,
      outcome: pass ? "EXACT_64_STATES" : "NOT_EXACT_OR_INCOMPLETE",
      attemptedStates: rows.length,
      actualStates: captured,
      comparedStates: compared,
      exactStates: exact,
      differentStates: rows.filter((row) => row.status === "DIFFERENT").length,
      failedStates: failed,
      missingStates: 64 - captured,
      unattemptedStates: 64 - rows.length,
      inputsUnchanged,
      interrupted,
      browserCleanupAttempted: true,
      browserConnectedAfterCleanup: browser?.isConnected() ?? false,
      cleanupErrors,
      fatal,
      states: rows,
      tolerance: 0,
      masks: [],
      equalityRule:
        "Identical decoded dimensions and all RGBA channels for every pixel. Red=different;magenta=missing;white=equal;grey=outside both crossed-size images. No crops/blur/masks/threshold acceptance.",
    };
    saveJson("report.json", report);
    console.log(
      JSON.stringify({
        output: realOutput,
        outcome: report.outcome,
        attemptedStates: rows.length,
        actualStates: captured,
        comparedStates: compared,
        exactStates: exact,
        differentStates: report.differentStates,
        failedStates: failed,
        missingStates: report.missingStates,
      }),
    );
    process.exitCode = pass ? 0 : fatal || interrupted ? 2 : 1;
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ error: error.message, name: error.name }));
  process.exitCode = 2;
});
