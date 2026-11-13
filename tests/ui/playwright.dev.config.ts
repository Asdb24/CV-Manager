import { evidenceScratch } from "../../scripts/evidence.mjs";
import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

if (!Array.isArray(base.webServer))
  throw new Error("REQUIRED_UI_SERVICES_MISSING");
const configFile = process.env["APP_CONFIG_FILE"];
const profile = process.env["APP_PROFILE"];
if (!configFile || !profile)
  throw new Error("EXPLICIT_UI_TEST_CONFIG_REQUIRED");
export default defineConfig({
  ...base,
  projects: [{ name: "development" }],
  reporter: [
    ["list"],
    ["json", { outputFile: evidenceScratch("ui-dev-results.json") }],
  ],
  webServer: base.webServer.map((service, index) =>
    index === 2
      ? {
          ...service,
          command: `node scripts/tasks.mjs dev:web --config "${configFile}" --profile ${profile}`,
        }
      : service,
  ),
});
