import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve: (specifier, context, next) =>
    next(
      /^\.{1,2}\/(?:.*\/)?[\w-]+$/u.test(specifier)
        ? `${specifier}.ts`
        : specifier,
      context,
    ),
});

const { blindAlias } =
  await import("../apps/desktop/src/applications/blind.ts");
const { factText } =
  await import("../apps/desktop/src/applications/review/draft.ts");
const { UNSCORED_LABEL } = await import("../apps/desktop/src/compare/model.ts");
const {
  SHORTLIST_ANONYMOUS_NOTE,
  SHORTLIST_NOTES,
  buildShortlistDossier,
  shortlistDocumentTitle,
} = await import("../apps/desktop/src/compare/shortlist-model.ts");

const RUBRIC = "11111111-1111-4111-8111-111111111111";

const labels = {
  factText,
  recommendation: (value) =>
    ({
      tot: "Tuyển",
      xem_xet: "Xem xét",
      loai: "Loại",
      pending: "Chờ bổ sung",
    })[value] ?? value,
  time: (value) => `lúc ${value}`,
};

function makeFact(review_id, value, page) {
  return {
    review_id,
    document_id: "doc-1",
    item: 1,
    kind: "work_period",
    alias: null,
    decision: "confirmed",
    page,
    quote: value,
    value,
  };
}

function makeContext(application_id, opts = {}) {
  return {
    application_id,
    rubric_id: RUBRIC,
    rubric_version: 2,
    current_revision: opts.assessed === false ? 0 : 1,
    archived: false,
    criteria: [
      {
        key: "python",
        title: "Kỹ năng Python & FastAPI",
        description: "Xây dựng API Python",
        weight: "60",
        levels: [],
        mandatory: { kind: "minimum_level", level: 3 },
      },
      {
        key: "sql",
        title: "Cơ sở dữ liệu PostgreSQL",
        description: "Thiết kế và tối ưu SQL",
        weight: "40",
        levels: [],
        mandatory: null,
      },
    ],
    facts: [],
    history:
      opts.assessed === false
        ? []
        : [
            {
              id: `rev-${application_id}`,
              application_id,
              revision: 1,
              previous_id: null,
              rubric_definition_id: RUBRIC,
              actor_id: "u1",
              actor_login_name: "quantri",
              created_at: "2026-12-24T09:00:00+07:00",
              total: "total" in opts ? opts.total : "4.60",
              exact_total: "exact_total" in opts ? opts.exact_total : "23/5",
              recommendation: opts.recommendation ?? "tot",
              mandatory: opts.mandatory ?? { python: "pass" },
              reasons: [],
              reason: null,
              ai_proposal_id: null,
              ratings: opts.ratings ?? [
                {
                  criterion_key: "python",
                  level: 5,
                  source: "staff",
                  evidence_confirmed: true,
                  override_reason: null,
                  evidence: [
                    makeFact(
                      "f1",
                      "Trần Quốc Bảo dẫn dắt nhóm Python FastAPI 4 năm",
                      1,
                    ),
                  ],
                },
                {
                  criterion_key: "sql",
                  level: 4,
                  source: "ai_confirmed",
                  evidence_confirmed: true,
                  override_reason: null,
                  evidence: [makeFact("f2", "Tối ưu truy vấn PostgreSQL", 2)],
                },
              ],
            },
          ],
    proposal: {
      id: "prop-1",
      rubric_definition_id: RUBRIC,
      summary_vi: "Đề xuất AI chỉ tham khảo",
      verify_items_vi: [],
      interview_questions_vi: [],
      criteria: [
        {
          criterion_key: "python",
          level: 5,
          quotes: [],
          explanation_vi: "AI gợi ý 5",
        },
        {
          criterion_key: "sql",
          level: 5,
          quotes: [],
          explanation_vi: "AI gợi ý 5",
        },
      ],
    },
    evidence_policy: {
      skill_only_max_level: 2,
      levels_by_citations: [3, 4, 5],
      experience_kinds: ["work_period", "quantity", "job_text"],
    },
    reviewable_facts: 0,
    reason_characters: 500,
  };
}

test("builds client proposal list with confirmed scores, Vietnamese labels, and follow-up points for Unknown", () => {
  const c1 = makeContext("app-1", {
    total: "4.60",
    recommendation: "tot",
  });
  const c2 = makeContext("app-2", {
    total: null,
    recommendation: "pending",
    mandatory: { python: "pass" },
    ratings: [
      {
        criterion_key: "python",
        level: 3,
        source: "staff",
        evidence_confirmed: true,
        override_reason: null,
        evidence: [makeFact("f3", "Lê Thị Thu Hà làm Python 2 năm", 1)],
      },
      {
        criterion_key: "sql",
        level: null,
        source: "staff",
        evidence_confirmed: false,
        override_reason: null,
        evidence: [],
      },
    ],
  });

  const dossier = buildShortlistDossier(
    {
      positionTitle: "Lập trình viên Backend Python",
      companyName: "Công ty Ánh Dương",
      anonymous: false,
      printedAt: "2026-12-24T10:00:00+07:00",
      candidates: [
        {
          context: c1,
          realName: "Trần Quốc Bảo",
          fallbackName: "Hồ sơ 1",
        },
        {
          context: c2,
          realName: "Lê Thị Thu Hà",
          fallbackName: "Hồ sơ 2",
        },
      ],
    },
    labels,
  );

  assert.equal(dossier.anonymous, false);
  assert.equal(dossier.rubricLabel, "Bộ tiêu chí phiên bản 2");
  assert.equal(dossier.candidates[0].displayName, "Trần Quốc Bảo");
  assert.equal(dossier.candidates[0].total, "4,60 / 5");
  assert.equal(dossier.candidates[0].recommendation, "Tuyển");
  assert.equal(dossier.candidates[1].total, "Chưa đủ dữ liệu");
  assert.equal(dossier.candidates[1].recommendation, "Chờ bổ sung");
  assert.equal("stageLabel" in dossier.candidates[0], false);
  assert.equal("widest" in dossier.criteria[0], false);
  assert.equal(dossier.criteria[1].cells[1].level, "Chưa rõ");

  // Candidate 2 has Unknown on sql -> surfaced in followUpQuestions
  assert.equal(dossier.followUpQuestions.length, 1);
  assert.equal(dossier.followUpQuestions[0].candidateName, "Lê Thị Thu Hà");
  assert.deepEqual(dossier.followUpQuestions[0].unknownCriteria, [
    "Cơ sở dữ liệu PostgreSQL (40%)",
  ]);
  assert.equal(
    SHORTLIST_NOTES[0],
    "Danh sách chỉ gồm mức điểm và bằng chứng nhân viên đã xác nhận. Mức “Chưa rõ” không được tính là 0.",
  );
  assert.deepEqual(dossier.notes, SHORTLIST_NOTES);
  assert.equal(
    shortlistDocumentTitle(dossier),
    "Danh sách đề xuất - Lập trình viên Backend Python",
  );
  assert.equal(JSON.stringify(dossier).includes("Shortlist"), false);
});

test("anonymous mode replaces names with blindAlias, scrubs real names everywhere, and keeps staff warning off the printed notes", () => {
  const c1 = makeContext("app-blind-1", {
    total: null,
    recommendation: "pending",
    ratings: [
      {
        criterion_key: "python",
        level: 5,
        source: "staff",
        evidence_confirmed: true,
        override_reason: null,
        evidence: [
          makeFact("f1", "Trần Quốc Bảo dẫn dắt nhóm Python FastAPI 4 năm", 1),
          makeFact("f2", "Xây dựng REST API cho 50.000 người dùng", 1),
          makeFact("f3", "Triển khai CI/CD và kiểm thử tự động", 2),
        ],
      },
      {
        criterion_key: "sql",
        level: null,
        source: "staff",
        evidence_confirmed: false,
        override_reason: null,
        evidence: [],
      },
    ],
  });
  // History from an older rubric_definition_id must NOT be treated as confirmed on current RUBRIC
  const c2 = makeContext("app-blind-2");
  c2.history[0].rubric_definition_id = "22222222-2222-4222-8222-222222222222";

  const dossier = buildShortlistDossier(
    {
      positionTitle: "Backend Python",
      companyName: null,
      anonymous: true,
      printedAt: "2026-12-24T10:00:00+07:00",
      candidates: [
        {
          context: c1,
          realName: "Trần Quốc Bảo",
          fallbackName: "Hồ sơ 1",
        },
        {
          context: c2,
          realName: "Nguyễn Minh Anh",
          fallbackName: "Hồ sơ 2",
        },
      ],
    },
    labels,
  );

  assert.equal(dossier.anonymous, true);
  assert.equal(dossier.candidates[0].displayName, blindAlias("app-blind-1"));
  assert.equal(dossier.candidates[1].displayName, blindAlias("app-blind-2"));
  // Stale-rubric history must render as unassessed with the shared compare constant
  assert.equal(UNSCORED_LABEL, "Chưa đánh giá");
  assert.equal(dossier.candidates[1].total, UNSCORED_LABEL);
  assert.equal(dossier.candidates[1].recommendation, UNSCORED_LABEL);
  assert.equal(dossier.criteria[0].cells[1].level, UNSCORED_LABEL);

  // 3 cited facts -> 2 shown + omittedEvidenceCount = 1
  assert.equal(dossier.criteria[0].cells[0].evidence.length, 2);
  assert.equal(dossier.criteria[0].cells[0].omittedEvidenceCount, 1);

  // Follow-up uses alias, not real name
  assert.equal(dossier.followUpQuestions.length, 1);
  assert.equal(
    dossier.followUpQuestions[0].candidateName,
    blindAlias("app-blind-1"),
  );

  // Zero real-name leakage anywhere in serialized dossier, and staff-only warning stays off paper
  const serialized = JSON.stringify(dossier);
  assert.ok(serialized.includes("[đã ẩn]"));
  assert.ok(!serialized.includes("Trần Quốc Bảo"));
  assert.ok(!serialized.includes("Nguyễn Minh Anh"));
  assert.deepEqual(dossier.notes, SHORTLIST_NOTES);
  assert.equal(dossier.notes.includes(SHORTLIST_ANONYMOUS_NOTE), false);
  assert.equal(
    SHORTLIST_ANONYMOUS_NOTE,
    "Tên được thay bằng bí danh. Trường học, nơi làm việc hoặc thông tin liên hệ trong bằng chứng vẫn có thể cho biết ứng viên là ai; hãy đọc lại bản in trước khi gửi khách hàng.",
  );
  assert.equal(
    shortlistDocumentTitle(dossier),
    "Danh sách đề xuất - Backend Python - Ẩn danh",
  );
});

test("handles 0 criteria, unassessed rows, missing/whitespace companyName, whitespace positionTitle, and blank realName", () => {
  const empty1 = makeContext("app-empty-1", { assessed: false });
  empty1.criteria = [];
  empty1.rubric_id = null;
  empty1.rubric_version = null;
  const empty2 = makeContext("app-empty-2", { assessed: false });
  empty2.criteria = [];
  empty2.rubric_id = null;
  empty2.rubric_version = null;

  const dossier = buildShortlistDossier(
    {
      positionTitle: "   \t  ",
      companyName: "   ",
      anonymous: false,
      printedAt: "2026-12-24T10:00:00+07:00",
      candidates: [
        {
          context: empty1,
          realName: "   ",
          fallbackName: "Hồ sơ 1",
        },
        {
          context: empty2,
          realName: null,
          fallbackName: "Hồ sơ 2",
        },
      ],
    },
    labels,
  );

  assert.equal(dossier.positionTitle, "Vị trí tuyển dụng");
  assert.equal(dossier.companyName, null);
  assert.equal(dossier.rubricLabel, "Chưa gắn bộ tiêu chí");
  assert.deepEqual(dossier.criteria, []);
  assert.deepEqual(dossier.followUpQuestions, []);
  assert.equal(dossier.candidates[0].displayName, "Hồ sơ 1");
  assert.equal(dossier.candidates[0].total, UNSCORED_LABEL);
  assert.equal(dossier.candidates[0].recommendation, UNSCORED_LABEL);
  assert.equal(dossier.candidates[1].displayName, "Hồ sơ 2");
  assert.equal(
    shortlistDocumentTitle(dossier),
    "Danh sách đề xuất - Vị trí tuyển dụng",
  );
});

test("anonymous mode scrubs NFD Vietnamese names and regex metacharacter names across fact.value, fact.quote, positionTitle, companyName, and followUpQuestions", () => {
  const nfdName = "Nguyễn Minh Anh".normalize("NFD");
  const metaName = "Nguyễn (A+B)";
  const c1 = makeContext("app-adv-1", {
    total: null,
    recommendation: "pending",
    ratings: [
      {
        criterion_key: "python",
        level: 4,
        source: "staff",
        evidence_confirmed: true,
        override_reason: null,
        evidence: [
          {
            ...makeFact("f-quote-only", "", 1),
            value: null,
            quote: `Trích dẫn NFD: ${nfdName} phối hợp cùng ${metaName} xây FastAPI`,
          },
          makeFact(
            "f-value-meta",
            `${metaName} tối ưu hệ thống với ${"Nguyễn Minh Anh".normalize("NFC")}`,
            2,
          ),
        ],
      },
      {
        criterion_key: "sql",
        level: null,
        source: "staff",
        evidence_confirmed: false,
        override_reason: null,
        evidence: [],
      },
    ],
  });
  c1.criteria[1].title = `Phản biện SQL cùng ${metaName}`;
  const c2 = makeContext("app-adv-2", {
    assessed: false,
  });
  c2.criteria = c1.criteria;

  const dossier = buildShortlistDossier(
    {
      positionTitle: `Trưởng nhóm cho ${nfdName} & ${metaName}`,
      companyName: `Dự án ${metaName}`,
      anonymous: true,
      printedAt: "2026-12-24T10:30:00+07:00",
      candidates: [
        {
          context: c1,
          realName: nfdName,
          fallbackName: "Hồ sơ 1",
        },
        {
          context: c2,
          realName: metaName,
          fallbackName: "Hồ sơ 2",
        },
      ],
    },
    labels,
  );

  const serialized = JSON.stringify(dossier);
  const title = shortlistDocumentTitle(dossier);
  assert.ok(!serialized.includes("Nguyễn Minh Anh"), serialized);
  assert.ok(!serialized.includes(nfdName), serialized);
  assert.ok(!serialized.includes(metaName), serialized);
  assert.ok(!serialized.includes("(A+B)"), serialized);
  assert.ok(!title.includes("Nguyễn Minh Anh"), title);
  assert.ok(!title.includes(metaName), title);
  assert.ok(dossier.positionTitle.includes("[đã ẩn]"));
  assert.ok(
    dossier.followUpQuestions[0].unknownCriteria[0].includes("[đã ẩn]"),
  );
  assert.ok(dossier.criteria[0].cells[0].evidence[0].includes("[đã ẩn]"));
  assert.ok(dossier.criteria[0].cells[0].evidence[1].includes("[đã ẩn]"));
});
