import { spawnSync } from "node:child_process";
import path from "node:path";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { python, projection, root } from "./config.mjs";
import { requireEvidenceContext } from "./evidence.mjs";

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
    CV_CLIENT_CONFIG: JSON.stringify(config),
    CV_DESKTOP_ORIGIN: config.desktop_origin,
    CV_WEB_ORIGIN: config.web_origin,
    CV_PUBLIC_API_ORIGIN: config.api_origin,
    CV_REQUEST_TIMEOUT_MS: String(config.request_timeout_ms),
  };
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
      "tests/verification",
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
      "tests/verification",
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
  case "typecheck":
    // Explicit isolated test fixture for framework route generation, not runtime fallback.
    run(
      python,
      ["-B", "-m", "scripts.verification.workspaces", "next", "typegen"],
      root,
      {
        ...process.env,
        APP_CONFIG_FILE: path.join(root, "infra/config/test.json"),
        APP_PROFILE: "test",
      },
    );
    for (const pkg of [
      "packages/api-client",
      "packages/ui",
      "apps/desktop",
      "tests/ui",
    ])
      js("typescript/bin/tsc", ["-p", path.join(pkg, "tsconfig.json")]);
    run(python, ["-m", "mypy"]);
    break;
  case "test":
    requireEvidenceContext();
    run(python, ["-m", "pytest", "-p", "scripts.evidence_pytest"]);
    run(process.execPath, ["tests/session-state.mjs"]);
    run(process.execPath, ["tests/quality-ci.mjs"]);
    run(process.execPath, ["tests/presentation.mjs"]);
    run(process.execPath, ["tests/ui-tokens.mjs"]);
    run(process.execPath, ["tests/ui-components.mjs"]);
    run(process.execPath, ["tests/ui-app-shell.mjs"]);
    run(process.execPath, ["tests/ui-overview.mjs"]);
    run(process.execPath, ["tests/runtime.mjs"]);
    run(process.execPath, ["tests/integrity-labels.mjs"]);
    run(process.execPath, ["tests/timeline-view.mjs"]);
    run(process.execPath, ["tests/cv-links-view.mjs"]);
    run(process.execPath, ["tests/blind-view.mjs"]);
    run(process.execPath, ["tests/fairness-view.mjs"]);
    run(process.execPath, ["tests/github-view.mjs"]);
    run(process.execPath, ["tests/deletion-run.mjs"]);
    run(process.execPath, ["tests/selection.mjs"]);
    run(process.execPath, ["tests/company-delete-view.mjs"]);
    run(process.execPath, ["tests/erasure-view.mjs"]);
    run(process.execPath, ["tests/report-print.mjs"]);
    run(process.execPath, ["tests/interview-kit-model.mjs"]);
    run(process.execPath, ["tests/shortlist-model.mjs"]);
    run(process.execPath, ["tests/ui-review-screens.mjs"]);
    run(process.execPath, ["tests/ui-rubric-health.mjs"]);
    run(process.execPath, ["tests/ui-rubric-reuse.mjs"]);
    run(process.execPath, ["tests/first-run-setup.mjs"]);
    run(process.execPath, ["tests/models-view.mjs"]);
    run(process.execPath, ["tests/first-run-models.mjs"]);
    run(process.execPath, ["tests/backup-view.mjs"]);
    run(process.execPath, ["tests/updates-view.mjs"]);
    run(process.execPath, ["tests/ui-notifications.mjs"]);
    run(process.execPath, ["tests/ui-quick-position.mjs"]);
    run(process.execPath, ["tests/ui-support.mjs"]);
    run(process.execPath, ["tests/ui-announcements.mjs"]);
    run(process.execPath, ["tests/ui-unread-polling.mjs"]);
    run(process.execPath, ["tests/staff-accounts-view.mjs"]);
    run(process.execPath, ["tests/password-change-view.mjs"]);
    run(process.execPath, ["tests/ui-people-screens.mjs"]);
    run(process.execPath, ["tests/ui-lists.mjs"]);
    run(process.execPath, ["tests/ui-settings-screens.mjs"]);
    run(process.execPath, ["tests/ui-positions-screens.mjs"]);
    run(process.execPath, ["tests/ui-screening-screens.mjs"]);
    run(process.execPath, ["tests/ui-all-positions-intake.mjs"]);
    run(process.execPath, ["tests/ui-rubric-rules.mjs"]);
    run(process.execPath, ["tests/ui-company-positions.mjs"]);
    run(process.execPath, ["tests/ui-input-limits.mjs"]);
    run(process.execPath, ["tests/ui-rescore-queue.mjs"]);
    run(process.execPath, ["tests/ui-command-retry.mjs"]);
    run(process.execPath, ["tests/request-retry.mjs"]);
    run(process.execPath, ["tests/frontend-audit-regressions.mjs"]);
    run(process.execPath, ["scripts/clients.mjs", "check"]);
    break;
  case "auth:check":
    if (positions.config < 0 || !args[positions.config + 1])
      throw new Error("EXPLICIT_DATABASE_TEST_CONFIG_REQUIRED");
    requireEvidenceContext();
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
    run(python, ["scripts/database_migration_check.py", ...args]);
    run(python, ["scripts/database_legacy_precision_check.py", ...args]);
    break;
  case "database:check": {
    if (positions.config < 0 || !args[positions.config + 1])
      throw new Error("EXPLICIT_DATABASE_TEST_CONFIG_REQUIRED");
    requireEvidenceContext();
    run(python, ["scripts/migration_check.py"]);
    const cluster = "scripts/database_cluster.py";
    function clusterIsRunning() {
      const result = invoke(
        python,
        [cluster, "status", ...args],
        root,
        process.env,
        ["ignore", "pipe", "inherit"],
      );
      if (result.status !== 0)
        throw new Error("DATABASE_CLUSTER_STATUS_FAILED");
      return JSON.parse(result.stdout.toString()).running === true;
    }
    const wasRunning = clusterIsRunning();
    let code = 0;
    try {
      for (const command of [
        [cluster, "start", ...args],
        [
          "scripts/database_migrate.py",
          "upgrade",
          "0017_used_definition_seals",
          ...args,
        ],
        [
          "-m",
          "pytest",
          "tests/database",
          "--database-config",
          args[positions.config + 1],
          "-q",
        ],
        ["scripts/database_query_evidence.py", ...args],
        ["scripts/database_catalog.py", ...args],
      ]) {
        const result = invoke(python, command);
        if (result.status !== 0) {
          code = result.status ?? 1;
          break;
        }
      }
    } finally {
      if (!wasRunning && clusterIsRunning()) {
        const stopped = invoke(python, [cluster, "stop", ...args]);
        if (stopped.status !== 0 && code === 0) code = stopped.status ?? 1;
      }
    }
    if (code !== 0) process.exit(code);
    break;
  }
  case "infra:check":
    run(python, ["-m", "scripts.infra_check"]);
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
      run(
        python,
        ["-B", "-m", "scripts.verification.workspaces", "next", "build"],
        root,
        webEnv,
      );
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
  case "dev:web": {
    const env = appEnvironment("web");
    run(
      python,
      ["-B", "-m", "scripts.verification.workspaces", "next", "dev"],
      root,
      env,
    );
    break;
  }
  case "verify:ui":
  case "verify:ui:dev":
    appEnvironment("desktop");
    run(
      python,
      [
        "-B",
        "-m",
        "scripts.verification.workspaces",
        "browser",
        ...(task === "verify:ui:dev" ? ["--development"] : []),
      ],
      root,
      appEnvironment("web"),
    );
    break;
  case "verify:audit":
    appEnvironment("desktop");
    js(
      "@playwright/test/cli.js",
      ["test", "-c", "tests/ui/playwright.audit.config.ts"],
      root,
      appEnvironment("web"),
    );
    break;
  default:
    throw new Error("UNKNOWN_REQUIRED_TASK");
}
