import assert from "node:assert/strict";
import test from "node:test";
import * as erasure from "../apps/desktop/src/candidates/erasure-model.ts";

const {
  DUE_INTRO,
  ERASE_WARNING,
  confirmationMatches,
  dueStatusText,
  receiptText,
  shortCandidateId,
} = erasure;

test("only XÓA unlocks the erase button", () => {
  for (const typed of ["XÓA", "xóa", " Xóa ", "XOA", "xoa"])
    assert.ok(confirmationMatches(typed), typed);
  for (const typed of ["", "XO", "XÓA DỮ LIỆU", "DELETE", "x ó a"])
    assert.ok(!confirmationMatches(typed), typed);
});

test("a due candidate is shown by a short id, never a name", () => {
  assert.equal(
    shortCandidateId("6214ce28-8aba-4813-86ba-5eb175340d48"),
    "Hồ sơ #6214CE28",
  );
  assert.match(DUE_INTRO, /không hiện tên/u);
  const item = (consent_status) => ({
    candidate_id: "a",
    consent_status,
    consent_ended_at: "2026-12-01T00:00:00+07:00",
    applications: 0,
    positions: [],
    erasure_allowed: true,
  });
  assert.equal(dueStatusText(item("withdrawn")), "Đã rút lại đồng ý");
  assert.equal(dueStatusText(item("expired")), "Hết hạn đồng ý");
  assert.equal(
    dueStatusText({ ...item("policy_ended"), consent_ended_at: null }),
    "Chính sách của hồ sơ đã hết hiệu lực",
  );
  // Nothing has ended when the PC clock is behind: the row asks to check it first.
  const early = { ...item("policy_not_started"), consent_ended_at: null };
  assert.match(dueStatusText(early), /kiểm tra ngày giờ của máy/u);
  assert.deepEqual(
    ["withdrawn", "expired", "policy_ended", "policy_not_started"].map(
      (status) => erasure.dueRecordOpens(item(status)),
    ),
    [true, true, false, false],
  );
  assert.match(erasure.ERASED_BEFORE, /đã được xóa vĩnh viễn trước đó/u);
});

test("the warning says it cannot be undone and what stays outside the app", () => {
  assert.match(ERASE_WARNING, /Không thể hoàn tác/u);
  assert.match(ERASE_WARNING, /CSV đã xuất/u);
});

test("the receipt says whether the files on disk are gone", () => {
  const receipt = (complete) => ({ candidate_id: "a", requests: [], complete });
  assert.match(receiptText(receipt(true)), /kể cả tệp CV/u);
  assert.match(receiptText(receipt(false)), /chưa xóa xong/u);
});
