import { spawnSync } from "node:child_process";
import path from "node:path";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { python, projection, root } from "./config.mjs";

const clientTests = [
  "backup-view",
  "blind-view",
  "candidate-contracts",
  "candidate-read-retry",
  "company-delete-view",
  "company-state",
  "cv-links-view",
  "deletion-run",
  "desktop-access",
  "desktop-repairs",
  "erasure-view",
  "fairness-view",
  "first-run-models",
  "first-run-setup",
  "frontend-audit-regressions",
  "github-view",
  "integrity-labels",
  "interview-kit-model",
  "models-view",
  "password-change-view",
  "position-contracts",
  "presentation",
  "report-print",
  "request-retry",
  "runtime",
  "screening-orchestrator",
  "selection",
  "session-forbidden",
  "session-persistence",
  "session-state",
  "shortlist-model",
  "staff-accounts-view",
  "timeline-view",
  "ui-all-positions-intake",
  "ui-announcements",
  "ui-app-shell",
  "ui-command-retry",
  "ui-company-positions",
  "ui-compare",
  "ui-components",
  "ui-format",
  "ui-input-limits",
  "ui-lists",
  "ui-navigation",
  "ui-notifications",
  "ui-overview",
  "ui-people-screens",
  "ui-positions-screens",
  "ui-progress",
  "ui-quick-position",
  "ui-rescore-queue",
  "ui-review-draft",
  "ui-review-screens",
  "ui-rubric-health",
  "ui-rubric-reuse",
  "ui-rubric-rules",
  "ui-screening-screens",
  "ui-settings-screens",
  "ui-support",
  "ui-tokens",
  "ui-unread-polling",
  "updates-view",
];

const [task, ...args] = process.argv.slice(2);
function invoke(
  command,
  argv,
  cwd = root,
  env = process.env,
  stdio = "inherit",
) {
  return spawnSync(command, argv, {
    cwd,
    env,
    stdio,
    shell: false,
  });
}
function run(command, argv, cwd = root, env = process.env) {
  const result = invoke(command, argv, cwd, env);
  if (result.status !== 0) process.exit(result.status ?? 1);
}
// Use Node entry points directly on Windows, never a string-composed cmd invocation.
function js(entry, argv, cwd = root, env = process.env) {
  run(
    process.execPath,
    [path.join(root, "node_modules", entry), ...argv],
    cwd,
    env,
  );
}
const positions = {
  config: args.indexOf("--config"),
  profile: args.indexOf("--profile"),
};
function configured(component) {
  return projection(
    component,
    positions.config < 0 ? undefined : args[positions.config + 1],
    positions.profile < 0 ? undefined : args[positions.profile + 1],
  );
}
function appEnvironment(component) {
  const config = configured(component);
  if (!["development", "test"].includes(config.profile))
    throw new Error("DEVELOPER_RUNTIME_REQUIRES_DEVELOPMENT_OR_TEST_PROFILE");
  return {
    ...process.env,
    APP_CONFIG_FILE: path.resolve(root, args[positions.config + 1]),
    APP_PROFILE: args[positions.profile + 1],
    PYTHONDONTWRITEBYTECODE: "1",
    CV_CLIENT_CONFIG: JSON.stringify(config),
    CV_DESKTOP_ORIGIN: config.desktop_origin,
    CV_WEB_ORIGIN: config.web_origin,
    CV_PUBLIC_API_ORIGIN: config.api_origin,
    CV_REQUEST_TIMEOUT_MS: String(config.request_timeout_ms),
  };
}
function next(mode, env) {
  const { web_host: host, web_port: port } = JSON.parse(env.CV_CLIENT_CONFIG);
  const argv = [mode];
  if (mode === "dev" || mode === "build") argv.push("--webpack");
  if (mode === "dev" || mode === "start")
    argv.push("--hostname", host, "--port", String(port));
  js("next/dist/bin/next", argv, path.join(root, "apps/web"), env);
}
switch (task) {
  case "install:frozen":
    run(process.execPath, [process.env.npm_execpath, "ci"]);
    run("uv", ["sync", "--frozen", "--all-groups", "--python", "3.13.15"]);
    run("cargo", [
      "fetch",
      "--locked",
      "--manifest-path",
      "apps/desktop/src-tauri/Cargo.toml",
    ]);
    break;
  case "format":
  case "format:check":
    js("prettier/bin/prettier.cjs", [
      task === "format" ? "--write" : "--check",
      "apps/**/*.{ts,tsx,mjs,json,html}",
      "packages/**/*.{ts,tsx,css,json}",
      "scripts/*.{mjs,mts}",
      "infra/**/*.{json,yaml}",
      "tests/**/*.{ts,mjs,json}",
      "package.json",
      "tsconfig.base.json",
      "eslint.config.mjs",
    ]);
    run(python, [
      "-m",
      "ruff",
      "format",
      ...(task === "format:check" ? ["--check"] : []),
      "apps",
      "packages/foundation",
      "tests/python",
      "tests/database",
      "tests/auth",
      "scripts",
    ]);
    run("cargo", [
      "fmt",
      "--manifest-path",
      "apps/desktop/src-tauri/Cargo.toml",
      "--",
      ...(task === "format:check" ? ["--check"] : []),
    ]);
    break;
  case "lint":
    js("eslint/bin/eslint.js", ["apps", "packages", "tests/ui"]);
    run(python, [
      "-m",
      "ruff",
      "check",
      "apps",
      "packages/foundation",
      "tests/python",
      "tests/database",
      "tests/auth",
      "scripts",
    ]);
    run("cargo", [
      "clippy",
      "--locked",
      "--manifest-path",
      "apps/desktop/src-tauri/Cargo.toml",
      "--all-targets",
      "--",
      "-D",
      "warnings",
    ]);
    // The shell's pure helpers (CSP of the API origin, configuration injection).
    run("cargo", [
      "test",
      "--locked",
      "--manifest-path",
      "apps/desktop/src-tauri/Cargo.toml",
    ]);
    break;
  case "typecheck": {
    const configFile = path.join(root, "infra/config/test.json");
    const client = projection("web", configFile, "test");
    // Explicit isolated test fixture for framework route generation, not runtime fallback.
    js("next/dist/bin/next", ["typegen"], path.join(root, "apps/web"), {
      ...process.env,
      APP_CONFIG_FILE: configFile,
      APP_PROFILE: "test",
      PYTHONDONTWRITEBYTECODE: "1",
      CV_CLIENT_CONFIG: JSON.stringify(client),
      CV_DESKTOP_ORIGIN: client.desktop_origin,
      CV_WEB_ORIGIN: client.web_origin,
      CV_PUBLIC_API_ORIGIN: client.api_origin,
      CV_REQUEST_TIMEOUT_MS: String(client.request_timeout_ms),
    });
    for (const pkg of [
      "packages/api-client",
      "packages/ui",
      "apps/desktop",
      "apps/web",
      "tests/ui",
    ])
      js("typescript/bin/tsc", [
        "-p",
        path.join(pkg, "tsconfig.json"),
        ...(pkg === "apps/web" ? ["--incremental", "false"] : []),
      ]);
    run(python, ["-m", "mypy"]);
    break;
  }
  case "test":
    run(python, ["-m", "pytest", "tests/python"]);
    for (const name of clientTests)
      run(process.execPath, [`tests/${name}.mjs`]);
    run(process.execPath, ["scripts/clients.mjs", "check"]);
    break;
  case "auth:check":
    if (positions.config < 0 || !args[positions.config + 1])
      throw new Error("EXPLICIT_DATABASE_TEST_CONFIG_REQUIRED");
    run(python, [
      "-m",
      "pytest",
      "tests/auth",
      "--database-config",
      args[positions.config + 1],
      "-q",
    ]);
    break;
  case "migration:check":
    run(python, ["scripts/migration_check.py"]);
    break;
  case "licenses:record":
    run(python, ["scripts/licenses.py"]);
    break;
  case "build":
  case "build:desktop":
  case "build:web": {
    const desktopEnv = task === "build:web" ? null : appEnvironment("desktop");
    const webEnv = task === "build:desktop" ? null : appEnvironment("web");
    if (desktopEnv) {
      js(
        "vite/bin/vite.js",
        ["build"],
        path.join(root, "apps/desktop"),
        desktopEnv,
      );
    }
    if (webEnv) {
      next("build", webEnv);
    }
    if (desktopEnv) {
      mkdirSync(path.join(root, ".local"), { recursive: true });
      const base = JSON.parse(
        readFileSync(path.join(root, "apps/desktop/src-tauri/tauri.conf.json")),
      );
      base.app.security.csp += `; connect-src 'self' ${JSON.parse(desktopEnv.CV_CLIENT_CONFIG).api_origin}`;
      const overlay = path.join(root, ".local/tauri.build.json");
      writeFileSync(overlay, JSON.stringify(base));
      js(
        "@tauri-apps/cli/tauri.js",
        ["build", "--debug", "--no-bundle", "--config", overlay],
        path.join(root, "apps/desktop"),
        desktopEnv,
      );
    }
    break;
  }
  case "dev:desktop":
    js(
      "vite/bin/vite.js",
      [],
      path.join(root, "apps/desktop"),
      appEnvironment("desktop"),
    );
    break;
  case "dev:web":
    next("dev", appEnvironment("web"));
    break;
  case "verify:ui":
  case "verify:ui:dev": {
    appEnvironment("desktop");
    const webEnv = appEnvironment("web");
    if (task === "verify:ui") next("build", webEnv);
    const config =
      task === "verify:ui:dev"
        ? "tests/ui/playwright.dev.config.ts"
        : "tests/ui/playwright.config.ts";
    js("@playwright/test/cli.js", ["test", "-c", config], root, webEnv);
    break;
  }
  default:
    throw new Error("UNKNOWN_REQUIRED_TASK");
}
