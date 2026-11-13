import { evidenceScratch } from "../../scripts/evidence.mjs";
import { defineConfig } from "@playwright/test";
import base from "./playwright.dev.config";

export default defineConfig({
  ...base,
  testMatch: ["shell.spec.ts", "design.spec.ts"],
  reporter: [
    ["list"],
    ["json", { outputFile: evidenceScratch("phase06-ui-results.json") }],
  ],
});
