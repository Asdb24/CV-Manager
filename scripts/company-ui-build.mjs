// Explicit Phase08 development build; release packaging remains hosted Phase40.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { projection, root } from "./config.mjs";
import { evidenceScratch, requireEvidenceContext } from "./evidence.mjs";
requireEvidenceContext();
const position = process.argv.indexOf("--config");
const configFile = position < 0 ? undefined : process.argv[position + 1];
const client = projection("desktop", configFile, "test");
const env = {
  ...process.env,
  APP_CONFIG_FILE: path.resolve(root, configFile),
  APP_PROFILE: "test",
};
function run(entry, args) {
  const result = spawnSync(
    process.execPath,
    [path.join(root, "node_modules", entry), ...args],
    {
      cwd: path.join(root, "apps/desktop"),
      env,
      shell: false,
      stdio: "inherit",
    },
  );
  if (result.status !== 0) process.exit(result.status ?? 1);
}
run("vite/bin/vite.js", ["build"]);
const overlay = JSON.parse(
  readFileSync(path.join(root, "apps/desktop/src-tauri/tauri.conf.json")),
);
overlay.app.security.csp += `; connect-src 'self' ${client.api_origin}`;
const file = evidenceScratch("tauri.build.json");
writeFileSync(file, JSON.stringify(overlay));
run("@tauri-apps/cli/tauri.js", [
  "build",
  "--debug",
  "--no-bundle",
  "--config",
  file,
]);
