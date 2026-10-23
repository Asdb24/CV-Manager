import { evidenceScratch } from "../../scripts/evidence.mjs";
import { defineConfig } from "@playwright/test";
import { projection } from "../../scripts/config.mjs";
const file = process.env["APP_CONFIG_FILE"];
const profile = process.env["APP_PROFILE"];
const client = projection("desktop", file, profile);
export default defineConfig({
  testDir: ".",
  testMatch: "company.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 60000,
  expect: { timeout: client.request_timeout_ms },
  use: { baseURL: client.desktop_origin, trace: "off", screenshot: "off" },
  reporter: [
    ["list"],
    ["json", { outputFile: evidenceScratch("phase08-browser-results.json") }],
  ],
});
