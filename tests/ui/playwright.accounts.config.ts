import { defineConfig } from "@playwright/test";
import { evidenceScratch } from "../../scripts/evidence.mjs";
import { environment } from "../../scripts/config.mjs";
const client = environment("desktop");
export default defineConfig({
  testDir: ".",
  testMatch: "staff-accounts.spec.ts",
  outputDir: evidenceScratch("accounts-output"),
  workers: 1,
  timeout: client.request_timeout_ms * 12,
  expect: { timeout: client.request_timeout_ms },
  use: {
    baseURL: client.desktop_origin,
    browserName: "chromium",
    headless: true,
    trace: "off",
  },
  reporter: [
    ["list"],
    ["json", { outputFile: evidenceScratch("accounts-results.json") }],
  ],
});
