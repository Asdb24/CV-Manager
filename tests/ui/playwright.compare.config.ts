import { defineConfig } from "@playwright/test";
import path from "node:path";

// The comparison page as a real component bundled by the spec itself; the API is answered
// by page.route. No server, database or model.
const root = path.resolve(import.meta.dirname, "../..");

export default defineConfig({
  testDir: ".",
  testMatch: "compare.spec.ts",
  outputDir: path.join(root, ".local/ui-compare/output"),
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    browserName: "chromium",
    headless: true,
    locale: "vi-VN",
    trace: "retain-on-failure",
  },
  reporter: [["list"]],
});
