import { defineConfig } from "@playwright/test";
import { evidenceScratch } from "../../scripts/evidence.mjs";
import { projection } from "../../scripts/config.mjs";

const client = projection(
  "desktop",
  process.env["APP_CONFIG_FILE"],
  process.env["APP_PROFILE"],
);
export default defineConfig({
  testDir: ".",
  testMatch: "candidates.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: client.request_timeout_ms * 12,
  expect: { timeout: client.request_timeout_ms },
  outputDir: evidenceScratch("candidate-browser-output"),
  use: {
    baseURL: client.desktop_origin,
    browserName: "chromium",
    headless: true,
    actionTimeout: client.request_timeout_ms,
    trace: "off",
    screenshot: "off",
  },
  reporter: [
    ["list"],
    ["json", { outputFile: evidenceScratch("phase11-browser-results.json") }],
  ],
});
