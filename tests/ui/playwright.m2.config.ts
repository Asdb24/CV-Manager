import { defineConfig } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

// Runs the M2 AI proposal, review screen and M3 reports E2E tests against the seeded development stack with AI
// endpoints mocked via page.route. The desktop dev server is started here when
// it is not already running.
const root = path.resolve(import.meta.dirname, "../..");
const config = JSON.parse(
  readFileSync(path.join(root, "infra/config/development.json"), "utf8"),
) as { network: { desktop_origin: string; request_timeout_ms: number } };
const timeout = config.network.request_timeout_ms;

export default defineConfig({
  testDir: ".",
  testMatch: [
    "m2-*.spec.ts",
    "review.spec.ts",
    "reports.spec.ts",
    "screening.spec.ts",
  ],
  outputDir: path.join(root, ".local/ui-m2"),
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: timeout * 12,
  expect: { timeout },
  use: {
    baseURL: config.network.desktop_origin,
    browserName: "chromium",
    headless: true,
    actionTimeout: timeout,
    navigationTimeout: timeout * 2,
    viewport: { width: 1360, height: 900 },
    locale: "vi-VN",
    trace: "retain-on-failure",
  },
  webServer: {
    command:
      "npm run dev:desktop -- --config infra/config/development.json --profile development",
    cwd: root,
    url: config.network.desktop_origin,
    reuseExistingServer: true,
    timeout: 120_000,
  },
  reporter: [["list"]],
});
