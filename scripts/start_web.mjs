import { spawn } from "node:child_process";
import path from "node:path";
import { projection, root } from "./config.mjs";

const args = process.argv.slice(2);
const configIndex = args.indexOf("--config");
const profileIndex = args.indexOf("--profile");
const config = configIndex < 0 ? undefined : args[configIndex + 1];
const profile = profileIndex < 0 ? undefined : args[profileIndex + 1];
const client = projection("web", config, profile);
if (!["development", "test"].includes(client.profile))
  throw new Error("DEVELOPER_RUNTIME_REQUIRES_DEVELOPMENT_OR_TEST_PROFILE");
const env = {
  ...process.env,
  APP_CONFIG_FILE: path.resolve(root, config),
  APP_PROFILE: profile,
  PYTHONDONTWRITEBYTECODE: "1",
  CV_CLIENT_CONFIG: JSON.stringify(client),
  CV_DESKTOP_ORIGIN: client.desktop_origin,
  CV_WEB_ORIGIN: client.web_origin,
  CV_PUBLIC_API_ORIGIN: client.api_origin,
  CV_REQUEST_TIMEOUT_MS: String(client.request_timeout_ms),
};
const child = spawn(
  process.execPath,
  [
    path.join(root, "node_modules/next/dist/bin/next"),
    "start",
    "--hostname",
    client.web_host,
    "--port",
    String(client.web_port),
  ],
  { cwd: path.join(root, "apps/web"), env, stdio: "inherit" },
);
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
