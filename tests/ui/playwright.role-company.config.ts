import { evidenceScratch } from "../../scripts/evidence.mjs";
import { defineConfig } from "@playwright/test";
import { projection } from "../../scripts/config.mjs";
const file = process.env["APP_CONFIG_FILE"];
const profile = process.env["APP_PROFILE"];
const client = projection("desktop", file, profile);
export default defineConfig({
  testDir: ".",
  testMatch: "company.spec.ts",
  outputDir: evidenceScratch("role-company-browser-output"),
  workers: 1,
  fullyParallel: false,
  timeout: client.request_timeout_ms * 12,
  expect: { timeout: client.request_timeout_ms },
  use: { baseURL: client.desktop_origin, trace: "off", screenshot: "off" },
  reporter: [
    ["list"],
    [
      "json",
      { outputFile: evidenceScratch("role-company-browser-results.json") },
    ],
  ],
});
