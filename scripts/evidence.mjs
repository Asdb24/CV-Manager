// Node and Python share one on-disk v1 contract and publication implementation.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const python = path.join(
  root,
  ".venv",
  process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
);

export function evidenceCommand(args, input) {
  const result = spawnSync(
    python,
    ["-X", "utf8", "-B", "-m", "scripts.verification.cli", ...args],
    {
      cwd: root,
      shell: false,
      encoding: "utf8",
      input,
      maxBuffer: 128 * 1024 * 1024,
    },
  );
  if (result.status !== 0)
    throw new Error(result.stderr?.trim() || "EVIDENCE_PROCESS_FAILED");
  return JSON.parse(result.stdout.trim());
}

export function requireEvidenceContext() {
  return evidenceCommand(["child-context"]);
}

export function evidenceBytes(name, content, identical = false) {
  return evidenceCommand(
    ["publish", "--name", name, ...(identical ? ["--identical"] : [])],
    content,
  );
}

export function evidenceJson(name, value) {
  return evidenceBytes(
    name,
    Buffer.from(JSON.stringify(value, null, 2) + "\n"),
  );
}

export function evidenceScratch(name) {
  return evidenceCommand(["scratch-path", "--name", name]).path;
}

export function evidencePrivatePath(name) {
  return evidenceCommand(["private-path", "--name", name]).path;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const result = spawnSync(
    python,
    [
      "-X",
      "utf8",
      "-B",
      "-m",
      "scripts.verification.cli",
      ...process.argv.slice(2),
    ],
    {
      cwd: root,
      shell: false,
      stdio: "inherit",
    },
  );
  process.exitCode = result.status ?? 1;
}
