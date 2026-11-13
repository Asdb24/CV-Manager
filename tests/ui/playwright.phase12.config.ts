import { defineConfig } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

const fixturePath = process.env["PHASE12_UI_FIXTURE"];
const output = process.env["PHASE12_UI_OUTPUT"];
if (!fixturePath || !output)
  throw new Error("EXPLICIT_PHASE12_UI_FIXTURE_REQUIRED");
const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as {
  ui_origin: string;
  request_timeout_ms: number;
};
export default defineConfig({
  testDir: ".",
  testMatch: "phase12*.spec.ts",
  outputDir: path.join(output, "browser-output"),
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: fixture.request_timeout_ms * 8,
  expect: { timeout: fixture.request_timeout_ms },
  use: {
    baseURL: fixture.ui_origin,
    browserName: "chromium",
    headless: true,
    actionTimeout: fixture.request_timeout_ms,
    navigationTimeout: fixture.request_timeout_ms * 2,
    viewport: { width: 1100, height: 800 },
    trace: "off",
    screenshot: "off",
  },
  reporter: [
    ["list"],
    ["json", { outputFile: path.join(output, "playwright.json") }],
  ],
});
