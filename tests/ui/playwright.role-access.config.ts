import { defineConfig } from "@playwright/test";
import { evidenceScratch } from "../../scripts/evidence.mjs";
import { environment } from "../../scripts/config.mjs";

const client = environment("desktop");
export default defineConfig({
  testDir: ".",
  testMatch: [
    "candidates.spec.ts",
    "role-business.spec.ts",
    "staff-accounts.spec.ts",
  ],
  fullyParallel: false,
  workers: 1,
  timeout: client.request_timeout_ms * 12,
  expect: { timeout: client.request_timeout_ms },
  outputDir: evidenceScratch("role-access-browser-output"),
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
    [
      "json",
      { outputFile: evidenceScratch("role-access-browser-results.json") },
    ],
  ],
});
