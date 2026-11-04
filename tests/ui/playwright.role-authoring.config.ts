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
  outputDir: evidenceScratch("browser-output"),
  testMatch: "rubric.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: client.request_timeout_ms * 12,
  expect: { timeout: client.request_timeout_ms },
  use: {
    baseURL: client.desktop_origin,
    browserName: "chromium",
    headless: true,
    trace: "off",
    screenshot: "off",
  },
  reporter: [
    ["list"],
    [
      "json",
      { outputFile: evidenceScratch("role-authoring-browser-results.json") },
    ],
  ],
});
