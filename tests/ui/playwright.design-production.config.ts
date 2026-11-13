import { evidenceScratch } from "../../scripts/evidence.mjs";
import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

export default defineConfig({
  ...base,
  projects: [{ name: "production" }],
  testMatch: ["shell.spec.ts", "design.spec.ts"],
  reporter: [
    ["list"],
    [
      "json",
      {
        outputFile: evidenceScratch("phase06-ui-production-results.json"),
      },
    ],
  ],
});
