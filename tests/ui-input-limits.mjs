// Verifies desktop input length limits stay aligned with backend contracts and shipped config.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadTsxModule } from "./helpers/react-harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function pyInt(relPath, name) {
  const source = readFileSync(path.join(ROOT, relPath), "utf8");
  const match = source.match(new RegExp(`^${name}\\s*=\\s*(\\d+)\\b`, "mu"));
  assert.ok(match, `${relPath} missing integer constant ${name}`);
  return Number(match[1]);
}

function readJson(relPath) {
  return JSON.parse(readFileSync(path.join(ROOT, relPath), "utf8"));
}

test("desktop UI input limits match server contracts and shipped standalone config", () => {
  const { SUPPORT_BODY_MAX_CHARS } = loadTsxModule(
    "apps/desktop/src/support/model.ts",
  );
  const { ANNOUNCEMENT_TITLE_MAX_CHARS, ANNOUNCEMENT_BODY_MAX_CHARS } =
    loadTsxModule("apps/desktop/src/announcements/model.ts");
  const { DISPLAY_NAME_MAX } = loadTsxModule(
    "apps/desktop/src/accounts/view.ts",
  );
  const { REQUIREMENT_MAX } = loadTsxModule(
    "apps/desktop/src/positions/rubric-assistant.tsx",
  );
  const { DEFAULT_PASSWORD_LIMITS } = loadTsxModule(
    "apps/desktop/src/accounts/password-change.ts",
  );
  const { RUN_TITLE_CHARACTERS } = loadTsxModule(
    "apps/desktop/src/screening/matching.ts",
  );

  const standalone = readJson("infra/config/standalone.json");
  const authPolicy = readJson(
    path.join("infra", standalone.dependencies.authentication_policy_file),
  );

  assert.equal(
    SUPPORT_BODY_MAX_CHARS,
    pyInt(
      "packages/foundation/src/cv_foundation/support_contracts.py",
      "MESSAGE_CHARACTERS",
    ),
  );
  assert.equal(
    ANNOUNCEMENT_TITLE_MAX_CHARS,
    pyInt(
      "packages/foundation/src/cv_foundation/support_contracts.py",
      "ANNOUNCEMENT_TITLE_CHARACTERS",
    ),
  );
  assert.equal(
    ANNOUNCEMENT_BODY_MAX_CHARS,
    pyInt(
      "packages/foundation/src/cv_foundation/support_contracts.py",
      "ANNOUNCEMENT_BODY_CHARACTERS",
    ),
  );
  assert.equal(
    DISPLAY_NAME_MAX,
    pyInt(
      "packages/foundation/src/cv_foundation/auth_contracts.py",
      "DISPLAY_NAME_MAX",
    ),
  );
  assert.equal(
    REQUIREMENT_MAX,
    standalone.rubric_assistant.max_requirement_chars,
  );
  assert.equal(
    DEFAULT_PASSWORD_LIMITS.password_min_characters,
    authPolicy.password_min_characters,
  );
  assert.equal(
    DEFAULT_PASSWORD_LIMITS.password_max_characters,
    authPolicy.password_max_characters,
  );
  assert.equal(
    RUN_TITLE_CHARACTERS,
    pyInt(
      "packages/foundation/src/cv_foundation/screening_contracts.py",
      "TITLE_CHARACTERS",
    ),
  );
});
