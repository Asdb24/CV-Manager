import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as integrity from "../apps/desktop/src/applications/integrity.ts";

const {
  INTEGRITY_LABELS,
  documentNote,
  integrityBadgeText,
  integrityLabel,
  integrityReasons,
  integrityTitle,
  reportCodes,
  showIntegrityBadge,
} = integrity;

// Words a review hint must never use: it asks staff to look again, it judges no one.
const FORBIDDEN = [
  "gian lận",
  "điểm đỏ",
  "lừa đảo",
  "giả mạo",
  "vi phạm",
  "cảnh báo",
];

const CODES = ["HIDDEN_TEXT_PAGE", "INSTRUCTION_LINE", "KEYWORD_STUFFING"];

const report = (items, extra = {}) => ({
  application_id: "app",
  state: "ready",
  document_id: "doc-3",
  version_number: 3,
  version: "ig-v1",
  items,
  ...extra,
});

const item = (code, page = 1) => ({
  code,
  page,
  excerpt: null,
  detail: "Nên xem lại.",
});

test("every code has a plain Vietnamese label", () => {
  assert.deepEqual(Object.keys(INTEGRITY_LABELS).sort(), CODES);
  for (const code of CODES) {
    assert.equal(typeof integrityLabel(code), "string");
    assert.ok(integrityLabel(code).length > 0);
  }
  assert.equal(
    INTEGRITY_LABELS.HIDDEN_TEXT_PAGE,
    "Trang chưa đọc được do cách trình bày",
  );
  assert.equal(
    INTEGRITY_LABELS.INSTRUCTION_LINE,
    "Dòng giống câu ra lệnh cho phần mềm",
  );
  assert.equal(
    INTEGRITY_LABELS.KEYWORD_STUFFING,
    "Kỹ năng liệt kê hoặc lặp nhiều",
  );
});

test("the badge names one kind directly and counts several", () => {
  assert.equal(
    integrityBadgeText(1, ["KEYWORD_STUFFING"]),
    "Nên đọc kỹ: Kỹ năng liệt kê hoặc lặp nhiều",
  );
  assert.equal(
    integrityBadgeText(2, ["HIDDEN_TEXT_PAGE", "INSTRUCTION_LINE"]),
    "Nên đọc kỹ CV (2 chỗ)",
  );
  assert.equal(integrityBadgeText(2, []), "Nên đọc kỹ CV (2 chỗ)");
});

test("no hint, or no summary, shows no badge: never 0", () => {
  assert.equal(showIntegrityBadge(null), false);
  assert.equal(showIntegrityBadge(undefined), false);
  assert.equal(showIntegrityBadge({ count: 0 }), false);
  assert.equal(showIntegrityBadge({ count: 3 }), true);
});

test("the title and reasons join the kinds' labels", () => {
  assert.equal(
    integrityReasons(["HIDDEN_TEXT_PAGE", "INSTRUCTION_LINE"]),
    "Trang chưa đọc được do cách trình bày; Dòng giống câu ra lệnh cho phần mềm",
  );
  assert.equal(
    integrityTitle(["HIDDEN_TEXT_PAGE", "INSTRUCTION_LINE"]),
    "Nên đọc kỹ CV: Trang chưa đọc được do cách trình bày; Dòng giống câu ra lệnh cho phần mềm",
  );
});

test("a report's kinds are distinct and sorted", () => {
  assert.deepEqual(
    reportCodes(
      report([
        item("KEYWORD_STUFFING"),
        item("INSTRUCTION_LINE"),
        item("KEYWORD_STUFFING", 2),
      ]),
    ),
    ["INSTRUCTION_LINE", "KEYWORD_STUFFING"],
  );
  assert.deepEqual(reportCodes(report([])), []);
});

test("the tab says when the hints belong to another CV version", () => {
  assert.equal(documentNote(report([]), "doc-3"), null);
  assert.equal(documentNote(report([]), null), null);
  assert.equal(
    documentNote(
      report([], { state: "unavailable", document_id: null }),
      "doc-1",
    ),
    null,
  );
  assert.equal(
    documentNote(report([]), "doc-1"),
    "Kết quả này thuộc CV bản 3, khác bản đang xem.",
  );
});

test("no exported text and no integrity screen judges the candidate", () => {
  const texts = [];
  for (const value of Object.values(integrity)) {
    if (typeof value === "string") texts.push(value);
    else if (value && typeof value === "object")
      texts.push(...Object.values(value).filter((v) => typeof v === "string"));
  }
  texts.push(
    integrityBadgeText(1, ["KEYWORD_STUFFING"]),
    integrityBadgeText(4, CODES),
    integrityReasons(CODES),
    integrityTitle(CODES),
  );
  texts.push(documentNote(report([]), "other"));
  for (const file of [
    "apps/desktop/src/applications/integrity.ts",
    "apps/desktop/src/applications/integrity-badge.tsx",
    "apps/desktop/src/applications/review/integrity-tab.tsx",
  ])
    texts.push(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
  assert.ok(texts.length > 8);
  for (const text of texts) {
    const lower = text.toLocaleLowerCase("vi");
    for (const word of FORBIDDEN)
      assert.ok(!lower.includes(word), `"${word}" found`);
  }
});

test("a refresh keeps only a report that shows something", () => {
  // "No result yet" is read again on Kiểm tra lại, so a failure there shows an error.
  assert.equal(integrity.keepOnRefresh(report([])), true);
  assert.equal(
    integrity.keepOnRefresh(
      report([], { state: "unavailable", document_id: null }),
    ),
    false,
  );
});
