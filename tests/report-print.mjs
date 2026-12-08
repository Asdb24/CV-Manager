import assert from "node:assert/strict";
import test from "node:test";
import { factText } from "../apps/desktop/src/applications/review/draft.ts";
import * as model from "../apps/desktop/src/applications/review/report-model.ts";

const { REPORT_NOTES, buildReport, reportTitle } = model;

const RUBRIC = "11111111-1111-4111-8111-111111111111";

const labels = {
  factText,
  recommendation: (value) => ({ tot: "Tuyển", pending: "Chờ bổ sung" })[value],
  time: (value) => `lúc ${value}`,
  redact: (text) => text,
};

const fact = (review_id, value, page) => ({
  review_id,
  document_id: "d",
  item: 1,
  kind: "work_period",
  alias: null,
  decision: "confirmed",
  page,
  quote: value,
  value,
});

function context(overrides = {}) {
  return {
    application_id: "a",
    rubric_id: RUBRIC,
    rubric_version: 3,
    current_revision: 2,
    archived: false,
    criteria: [
      {
        key: "python",
        title: "Kinh nghiệm Python",
        description: "",
        weight: "60",
        levels: [],
        mandatory: { kind: "minimum_level", level: 3 },
      },
      {
        key: "sql",
        title: "Cơ sở dữ liệu",
        description: "",
        weight: "40.5",
        levels: [],
        mandatory: null,
      },
    ],
    facts: [],
    history: [
      {
        id: "r2",
        application_id: "a",
        revision: 2,
        previous_id: "r1",
        rubric_definition_id: RUBRIC,
        actor_id: "u",
        actor_login_name: "tuyendung",
        created_at: "2026-12-08T09:00:00+07:00",
        total: "3.60",
        exact_total: "18/5",
        recommendation: "tot",
        mandatory: { python: "pass" },
        reasons: [],
        reason: "Bổ sung căn cứ",
        ai_proposal_id: null,
        ratings: [
          {
            criterion_key: "python",
            level: 4,
            source: "ai_overridden",
            evidence_confirmed: true,
            override_reason: "CV chỉ nêu 2 năm",
            evidence: [fact("f1", "03/2019 – nay: Kỹ sư Python", 2)],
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
      },
    ],
    proposal: null,
    ...overrides,
  };
}

const input = (ctx) => ({
  candidateName: "Phạm Văn Tùng (giả định)",
  positionTitle: "Lập trình viên Backend",
  companyName: "Công ty Sao Mai",
  stageLabel: "Đang đánh giá",
  context: ctx,
  printedAt: "2026-12-08T10:00:00+07:00",
});

test("the report shows the saved assessment, its evidence and where it comes from", () => {
  const report = buildReport(input(context()), labels);
  assert.equal(report.rubric, "Bộ tiêu chí phiên bản 3");
  assert.deepEqual(report.assessment, {
    revision: "Phiên bản đánh giá 2",
    assessor: "tuyendung",
    savedAt: "lúc 2026-12-08T09:00:00+07:00",
    total: "3,60 / 5",
    recommendation: "Tuyển",
    reason: "Bổ sung căn cứ",
  });
  const [python, sql] = report.criteria;
  assert.equal(python.weight, "60%");
  assert.equal(python.mandatory, "Bắt buộc tối thiểu mức 3");
  assert.equal(python.mandatoryState, "Đạt");
  assert.equal(python.level, "Mức 4");
  assert.equal(python.source, "Nhân viên chọn mức khác AI đề xuất");
  assert.equal(python.overrideReason, "CV chỉ nêu 2 năm");
  assert.deepEqual(python.evidence, [
    "Thời gian làm việc: 03/2019 – nay: Kỹ sư Python (trang 2)",
  ]);
  // Unknown is said as Unknown, never as 0, and carries no evidence.
  assert.equal(sql.level, "Chưa rõ");
  assert.equal(sql.weight, "40,5%");
  assert.deepEqual(sql.evidence, []);
  assert.equal(report.printedAt, "lúc 2026-12-08T10:00:00+07:00");
  assert.deepEqual(report.notes, REPORT_NOTES);
  assert.equal(
    reportTitle(report),
    "Báo cáo đánh giá - Phạm Văn Tùng (giả định) - Lập trình viên Backend",
  );
});

test("an assessment under another rubric, or none, is not shown as this one's", () => {
  const other = context();
  other.history[0].rubric_definition_id =
    "22222222-2222-4222-8222-222222222222";
  for (const ctx of [other, context({ history: [] })]) {
    const report = buildReport(input(ctx), labels);
    assert.equal(report.assessment, null);
    assert.deepEqual(
      report.criteria.map((criterion) => criterion.level),
      ["Chưa chấm", "Chưa chấm"],
    );
  }
});

test("a total the server could not compute is not a number", () => {
  const ctx = context();
  ctx.history[0].total = null;
  ctx.history[0].recommendation = "pending";
  const report = buildReport(input(ctx), labels);
  assert.equal(report.assessment.total, "Chưa đủ dữ liệu");
  assert.equal(report.assessment.recommendation, "Chờ bổ sung");
});

test("blind scoring hides the name in the evidence and in typed reasons", () => {
  const ctx = context();
  ctx.history[0].reason = "Phạm Văn Tùng bổ sung chứng chỉ";
  ctx.history[0].ratings[0].override_reason =
    "CV của Phạm Văn Tùng chỉ nêu 2 năm";
  ctx.history[0].ratings[0].evidence = [
    fact("f1", "Phạm Văn Tùng dẫn dắt nhóm Python", 1),
  ];
  const report = buildReport(
    { ...input(ctx), candidateName: "Ứng viên #3F2A" },
    { ...labels, redact: (text) => text.replace("Phạm Văn Tùng", "[đã ẩn]") },
  );
  assert.equal(report.candidate, "Ứng viên #3F2A");
  assert.ok(!JSON.stringify(report).includes("Tùng"));
  assert.equal(report.assessment.reason, "[đã ẩn] bổ sung chứng chỉ");
  assert.equal(
    report.criteria[0].overrideReason,
    "CV của [đã ẩn] chỉ nêu 2 năm",
  );
});

test("the report says what the numbers are and that AI is not a score", () => {
  assert.match(REPORT_NOTES.join(" "), /“Chưa rõ” không được tính là 0/u);
  assert.match(REPORT_NOTES.join(" "), /AI không phải điểm/u);
});
