import { evidenceScratch } from "../../scripts/evidence.mjs";
import { defineConfig } from "@playwright/test";
import base from "./playwright.config";
export default defineConfig({
  ...base,
  testMatch: "audit.spec.ts",
  reporter: [
    ["list"],
    ["json", { outputFile: evidenceScratch("audit-results.json") }],
  ],
});
