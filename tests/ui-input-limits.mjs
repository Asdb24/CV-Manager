// Verifies desktop input length limits stay aligned with backend contracts and shipped config.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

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
  const { DEFAULT_RUBRIC_TEXT_CHARACTERS } = loadTsxModule(
    "apps/desktop/src/positions/quick-create-validation.ts",
  );
  const { DEFAULT_PASSWORD_LIMITS } = loadTsxModule(
    "apps/desktop/src/accounts/password-change.ts",
  );
  const { RUN_TITLE_CHARACTERS } = loadTsxModule(
    "apps/desktop/src/screening/matching.ts",
  );
  const { EVIDENCE_PER_CRITERION_MAX } = loadTsxModule(
    "apps/desktop/src/applications/review/draft.ts",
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
    DEFAULT_RUBRIC_TEXT_CHARACTERS,
    standalone.resources.rubric_text_characters,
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
  assert.equal(
    EVIDENCE_PER_CRITERION_MAX,
    pyInt(
      "packages/foundation/src/cv_foundation/assessment_contracts.py",
      "EVIDENCE_PER_CRITERION_MAX",
    ),
  );
});

function sampleFacts(count) {
  return Array.from({ length: count }, (_, index) => ({
    review_id: `fact-${String(index + 1)}`,
    document_id: "doc-1",
    item: index + 1,
    decision: "confirmed",
    value: null,
    kind: "work_period",
    alias: null,
    quote: `Kinh nghiệm dự án ${String(index + 1)}`,
    page: 1,
  }));
}

function sampleAssessmentContext(facts) {
  return {
    application_id: "app-1",
    archived: false,
    rubric_id: "rub-1",
    rubric_version: 1,
    unavailable_reason: null,
    criteria: [
      {
        key: "python",
        title: "Kinh nghiệm Python",
        description: "Phát triển hệ thống Python",
        weight: "100",
        mandatory: null,
        levels: [1, 2, 3, 4, 5].map((level) => ({
          level,
          description: `Mức ${String(level)}`,
          duration: null,
        })),
      },
    ],
    current_revision: 0,
    history: [],
    facts,
    reviewable_facts: facts.length,
    evidence_policy: {
      levels_by_citations: [3, 4, 5],
      experience_kinds: ["quantity", "work_period", "job_text"],
      skill_only_max_level: 2,
    },
    reason_characters: 500,
    ai: "idle",
    ai_reason: null,
    job: null,
    proposal: null,
  };
}

test("FactChips caps citations and re-enables after removal", async () => {
  const { EVIDENCE_PER_CRITERION_MAX } = loadTsxModule(
    "apps/desktop/src/applications/review/draft.ts",
  );
  const { FactChips } = loadTsxModule(
    "apps/desktop/src/applications/review/fact-chips.tsx",
  );
  const facts = sampleFacts(EVIDENCE_PER_CRITERION_MAX + 2);
  const context = sampleAssessmentContext(facts);
  const allIds = facts.map((fact) => fact.review_id);
  const initial = allIds.slice(0, EVIDENCE_PER_CRITERION_MAX);
  const limit = String(EVIDENCE_PER_CRITERION_MAX);
  const below = String(EVIDENCE_PER_CRITERION_MAX - 1);
  let latest = initial;

  function Wrapper() {
    const [cited, setCited] = HarnessReact.useState(initial);
    latest = cited;
    return HarnessReact.createElement(FactChips, {
      context,
      title: "Kinh nghiệm Python",
      cited,
      disabled: false,
      onChange: setCited,
    });
  }

  const view = mount(Wrapper, {});
  try {
    const checkboxes = () =>
      view.findAll(
        (node) => node.type === "button" && node.props.role === "checkbox",
      );
    assert.equal(checkboxes().length, EVIDENCE_PER_CRITERION_MAX + 2);

    // At 20 selected facts, unselected checkboxes are disabled and clicks cannot add a 21st.
    const twentyFirst = checkboxes()[EVIDENCE_PER_CRITERION_MAX];
    assert.equal(twentyFirst.props.disabled, true);
    assert.equal(twentyFirst.props["aria-checked"], false);
    assert.equal(checkboxes()[0].props.disabled, false);
    assert.equal(checkboxes()[0].props["aria-checked"], true);

    const notice = view.find(
      (node) => node.type === "p" && node.props.role === "status",
    );
    assert.ok(notice, "limit status notice should render at maximum");
    assert.ok(notice.text().includes(limit));

    twentyFirst.props.onClick();
    await view.flush();
    assert.equal(latest.length, EVIDENCE_PER_CRITERION_MAX);
    assert.equal(latest.includes(allIds[EVIDENCE_PER_CRITERION_MAX]), false);

    // Unchecking one selected fact drops to 19 and re-enables the 21st checkbox.
    checkboxes()[0].props.onClick();
    await view.flush();
    assert.equal(latest.length, EVIDENCE_PER_CRITERION_MAX - 1);
    const reopened = checkboxes()[EVIDENCE_PER_CRITERION_MAX];
    assert.equal(reopened.props.disabled, false);
    assert.ok(view.text().includes(`${below}/${limit}`));

    // Selecting the 21st fact brings citations back to 20 and locks the 22nd.
    reopened.props.onClick();
    await view.flush();
    assert.equal(latest.length, EVIDENCE_PER_CRITERION_MAX);
    assert.equal(latest.includes(allIds[EVIDENCE_PER_CRITERION_MAX]), true);
    const twentySecond = checkboxes()[EVIDENCE_PER_CRITERION_MAX + 1];
    assert.equal(twentySecond.props.disabled, true);
  } finally {
    view.unmount();
  }
});

test("applyProposal and withFacts cap citations at the limit", () => {
  const { applyProposal, EVIDENCE_PER_CRITERION_MAX, withFacts } =
    loadTsxModule("apps/desktop/src/applications/review/draft.ts");
  const facts = sampleFacts(EVIDENCE_PER_CRITERION_MAX + 4);
  const context = sampleAssessmentContext(facts);
  const allIds = facts.map((fact) => fact.review_id);
  const existing = allIds.slice(0, EVIDENCE_PER_CRITERION_MAX - 2);
  const suggested = allIds.slice(EVIDENCE_PER_CRITERION_MAX - 3);
  const draft = {
    python: { level: 4, evidence: false, facts: existing },
  };

  const applied = applyProposal(context, draft, {}, [
    {
      criterion_key: "python",
      level: 5,
      reason: "scored",
      status: "MATCH",
      probabilities: null,
      quotes: [],
      jd_keywords: [],
      explanation_vi: "",
      missing_vi: "",
      suggested_review_ids: suggested,
    },
  ]);

  const cited = applied.draft.python.facts;
  assert.equal(cited.length, EVIDENCE_PER_CRITERION_MAX);
  assert.equal(new Set(cited).size, EVIDENCE_PER_CRITERION_MAX);
  assert.deepEqual(cited, allIds.slice(0, EVIDENCE_PER_CRITERION_MAX));

  const direct = withFacts(
    context,
    { level: 5, evidence: false, facts: [] },
    allIds,
  );
  assert.equal(direct.facts.length, EVIDENCE_PER_CRITERION_MAX);
});
