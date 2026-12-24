import assert from "node:assert/strict";
import test from "node:test";
import * as erasure from "../apps/desktop/src/candidates/erasure-model.ts";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

const {
  DUE_INTRO,
  ERASE_WARNING,
  confirmationMatches,
  dueStatusText,
  receiptText,
  shortCandidateId,
} = erasure;

const { ErasureDueView } = loadTsxModule(
  "apps/desktop/src/candidates/erasure.tsx",
);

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
  const item = (consent_status, openable = false) => ({
    candidate_id: "a",
    consent_status,
    consent_ended_at: "2026-12-01T00:00:00+07:00",
    applications: 0,
    positions: [],
    erasure_allowed: true,
    openable,
  });
  assert.equal(dueStatusText(item("withdrawn", true)), "Đã rút lại đồng ý");
  assert.equal(dueStatusText(item("expired", true)), "Hết hạn đồng ý");
  assert.equal(
    dueStatusText({ ...item("policy_ended"), consent_ended_at: null }),
    "Chính sách của hồ sơ đã hết hiệu lực",
  );
  // Nothing has ended when the PC clock is behind: the row asks to check it first.
  const early = { ...item("policy_not_started"), consent_ended_at: null };
  assert.match(dueStatusText(early), /kiểm tra ngày giờ của máy/u);
  assert.equal("dueRecordOpens" in erasure, false);
  assert.match(erasure.ERASED_BEFORE, /đã được xóa vĩnh viễn trước đó/u);
});

test("ErasureDueView shows Mở hồ sơ only when item.openable is true", () => {
  const opened = [];
  const items = [
    {
      candidate_id: "11111111-1111-4111-8111-111111111111",
      consent_status: "expired",
      consent_ended_at: "2026-12-01T00:00:00+07:00",
      applications: 1,
      positions: ["Kỹ sư Backend"],
      erasure_allowed: true,
      openable: true,
    },
    {
      candidate_id: "22222222-2222-4222-8222-222222222222",
      consent_status: "expired",
      consent_ended_at: "2026-12-01T00:00:00+07:00",
      applications: 0,
      positions: [],
      erasure_allowed: true,
      openable: false,
    },
    {
      candidate_id: "33333333-3333-4333-8333-333333333333",
      consent_status: "withdrawn",
      consent_ended_at: "2026-12-01T00:00:00+07:00",
      applications: 0,
      positions: [],
      erasure_allowed: true,
      openable: false,
    },
    {
      candidate_id: "44444444-4444-4444-8444-444444444444",
      consent_status: "withdrawn",
      consent_ended_at: "2026-12-01T00:00:00+07:00",
      applications: 0,
      positions: [],
      erasure_allowed: true,
      openable: true,
    },
    {
      candidate_id: "55555555-5555-4555-8555-555555555555",
      consent_status: "policy_ended",
      consent_ended_at: null,
      applications: 0,
      positions: [],
      erasure_allowed: true,
      openable: false,
    },
    {
      candidate_id: "66666666-6666-4666-8666-666666666666",
      consent_status: "policy_not_started",
      consent_ended_at: null,
      applications: 0,
      positions: [],
      erasure_allowed: true,
      openable: false,
    },
  ];
  const view = mount(ErasureDueView, {
    state: { kind: "ready", due: { files_pending: 0, items } },
    session: {},
    disabled: false,
    onRetry: () => {},
    onOpen: (id) => {
      opened.push(id);
    },
    onErased: () => {},
  });
  try {
    const openButtons = view.findAll(
      (node) => node.type === "button" && node.text().trim() === "Mở hồ sơ",
    );
    assert.equal(openButtons.length, 2);
    for (const button of openButtons) button.props.onClick();
    assert.deepEqual(opened, [
      "11111111-1111-4111-8111-111111111111",
      "44444444-4444-4444-8444-444444444444",
    ]);
  } finally {
    view.unmount();
  }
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
