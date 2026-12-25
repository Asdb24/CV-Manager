import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import {
  CONSENT_WARNING_DAYS,
  candidateHistoryReason,
  consentLeft,
  formatDate,
  formatLocalMinute,
  formatTimestamp,
  localDateOf,
  localDateTimeOf,
  midSentence,
  normalizeParagraph,
  policyOwnerRoleLabel,
  staffRoleLabel,
  zonedTimestampOf,
} from "../apps/desktop/src/format.ts";

const source = new URL("../apps/desktop/src/format.ts", import.meta.url).href;
const timestamp = "2026-11-04T18:30:45Z";

for (const [zone, date, time, offset] of [
  ["UTC", "04/11/2026", "18:30:45", "GMT"],
  ["Asia/Ho_Chi_Minh", "05/11/2026", "01:30:45", "GMT+7"],
  ["America/Los_Angeles", "04/11/2026", "10:30:45", "GMT-8"],
  ["Pacific/Kiritimati", "05/11/2026", "08:30:45", "GMT+14"],
]) {
  test(`calendar date stays fixed and timestamp follows OS zone ${zone}`, () => {
    const output = JSON.parse(
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const {formatDate,formatTimestamp}=await import(${JSON.stringify(source)}); console.log(JSON.stringify({date:formatDate('2026-11-05'),stamp:formatTimestamp(${JSON.stringify(timestamp)})}));`,
        ],
        { encoding: "utf8", env: { ...process.env, TZ: zone } },
      ),
    );
    assert.equal(output.date, "05/11/2026");
    assert(output.stamp.includes(date), output.stamp);
    assert(output.stamp.includes(time), output.stamp);
    assert(output.stamp.includes(offset), output.stamp);
  });
}

test("today's local date reads as a calendar date, late at night too", () => {
  // 23:30 local on 5 December: the machine's day, not the UTC one.
  const late = new Date(2026, 11, 5, 23, 30);
  assert.equal(localDateOf(late), "2026-12-05");
  assert.equal(formatDate(localDateOf(late)), "05/12/2026");
  assert.equal(localDateOf(new Date(2026, 0, 1, 0, 5)), "2026-01-01");
  // A full ISO timestamp is not a calendar date: the old run title read it as unknown.
  assert.equal(formatDate(late.toISOString()), "Chưa xác định");
});

test("calendar dates validate leap days without normalizing invalid days", () => {
  assert.equal(formatDate("2000-02-29"), "29/02/2000");
  assert.equal(formatDate("2024-02-29"), "29/02/2024");
  for (const value of ["1900-02-29", "2026-02-29", "2026-02-31", "2026-13-01"])
    assert.equal(formatDate(value), "Chưa xác định");
});

test("missing and invalid dates keep explicit unavailable labels", () => {
  for (const value of [null, undefined, ""]) {
    assert.equal(formatDate(value), "Chưa ghi nhận");
    assert.equal(formatTimestamp(value), "Chưa ghi nhận");
  }
  assert.equal(formatDate("05/11/2026"), "Chưa xác định");
  for (const value of [
    "bad",
    "2026-11-05T01:30:45",
    "2026-11-05T01:30:45 Invalid/Zone",
    "2026-11-05T01:30:45+99:99",
    "2026-02-31T01:30:45Z",
    "2026-11-05T24:00:00Z",
  ])
    assert.equal(formatTimestamp(value), "Chưa xác định");
});

test("invalid process timezone keeps a readable timestamp with explicit offset", () => {
  const output = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const {formatTimestamp}=await import(${JSON.stringify(source)}); console.log(formatTimestamp(${JSON.stringify(timestamp)}));`,
    ],
    { encoding: "utf8", env: { ...process.env, TZ: "Invalid/Zone" } },
  ).trim();
  assert.match(output, /\d{2}\/\d{2}\/2026/u);
  assert.match(output, /GMT(?:[+-]\d{1,2}(?::\d{2})?)?/u);
});

test("formatting is display only and roles do not invent identity or authority", () => {
  const original = Object.freeze({ date: "2026-11-05", stamp: timestamp });
  formatDate(original.date);
  formatTimestamp(original.stamp);
  assert.deepEqual(original, { date: "2026-11-05", stamp: timestamp });
  assert.equal(staffRoleLabel("admin"), "Quản trị viên");
  assert.equal(staffRoleLabel("recruiter"), "Nhân viên tuyển dụng");
  assert.equal(staffRoleLabel("unrecognized"), "Vai trò chưa xác định");
});

test("privacy owner roles use their own labels without granting staff authority", () => {
  assert.equal(
    policyOwnerRoleLabel("workspace-admin"),
    "Quản trị viên không gian làm việc",
  );
  assert.equal(
    policyOwnerRoleLabel("agency-admin"),
    "Quản trị viên đơn vị tuyển dụng",
  );
  for (const role of ["workspace-admin", "agency-admin"])
    assert.equal(staffRoleLabel(role), "Vai trò chưa xác định");
  for (const role of ["admin", "recruiter", "server-operator", "", "__proto__"])
    assert.equal(
      policyOwnerRoleLabel(role),
      "Vai trò chính sách chưa xác định",
    );
});

test("only the exact server-generated creation reason receives a display label", () => {
  const event = Object.freeze({ action: "create", reason: "staff_entry" });
  assert.equal(
    candidateHistoryReason(event.action, event.reason),
    "Nhân viên tạo hồ sơ.",
  );
  assert.deepEqual(event, { action: "create", reason: "staff_entry" });
});

test("human correction and lifecycle reasons retain every character, including code-like text", () => {
  for (const action of [
    "edit",
    "archive",
    "restore",
    "withdraw",
    "future_action",
  ])
    for (const reason of [
      "staff_entry",
      "  Hiệu chỉnh nguồn theo xác nhận của ứng viên.\nGiữ nguyên lý do.  ",
      "Ứng viên yêu cầu cập nhật staff_entry trong ghi chú.",
      "Liên hệ được ghi nhận lại",
    ])
      assert.equal(candidateHistoryReason(action, reason), reason);
});

test("other creation reasons remain verbatim rather than being guessed or normalized", () => {
  for (const reason of [
    "staff_entry ",
    " staff_entry",
    "STAFF_ENTRY",
    "candidate_provided",
    "referral",
    "Lý do tạo hồ sơ do nhân viên ghi rõ.",
  ])
    assert.equal(candidateHistoryReason("create", reason), reason);
});

test("normalizeParagraph collapses runs of whitespace and line breaks into one trimmed space", () => {
  assert.equal(normalizeParagraph(""), "");
  assert.equal(
    normalizeParagraph("   \n\r\n\t\f\v\u00a0\u2028\u2029\u3000  "),
    "",
  );
  assert.equal(
    normalizeParagraph("  Dòng 1\r\n\n\t  Dòng 2\u00a0\u00a0Dòng 3  "),
    "Dòng 1 Dòng 2 Dòng 3",
  );
  assert.equal(
    normalizeParagraph("Ứng viên gửi qua email tuyển dụng."),
    "Ứng viên gửi qua email tuyển dụng.",
  );
  const withEmoji = normalizeParagraph("  Ứng viên 😀\n\n  đạt  ");
  assert.equal(withEmoji, "Ứng viên 😀 đạt");
  assert.equal(Array.from(withEmoji).length, 14);
  assert.equal(withEmoji.length, 15);
});

test("a label inside a sentence keeps its abbreviations", () => {
  assert.equal(midSentence("Tải CV lên"), "tải CV lên");
  assert.equal(midSentence("Đọc nội dung CV"), "đọc nội dung CV");
});

test("a local minute is written with its date", () => {
  assert.equal(
    formatLocalMinute(new Date(2026, 11, 24, 14, 5)),
    "24/12/2026 14:05",
  );
  assert.equal(
    formatLocalMinute(new Date(2026, 0, 1, 0, 5)),
    "01/01/2026 00:05",
  );
  assert.equal(formatLocalMinute(new Date(Number.NaN)), "Chưa xác định");
});

test("the time left on a consent is stated in whole days", () => {
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  const now = Date.parse("2026-12-24T00:00:00Z");
  const at = (offsetMs) => new Date(now + offsetMs).toISOString();

  assert.deepEqual(consentLeft(at(6 * day), now), {
    text: "còn 6 ngày",
    ending: false,
  });
  assert.deepEqual(consentLeft(at(6 * day + 23 * hour), now), {
    text: "còn 6 ngày",
    ending: false,
  });
  assert.deepEqual(consentLeft(at(CONSENT_WARNING_DAYS * day + 1), now), {
    text: "còn 2 ngày",
    ending: false,
  });
  assert.deepEqual(consentLeft(at(CONSENT_WARNING_DAYS * day), now), {
    text: "còn 2 ngày",
    ending: true,
  });
  assert.deepEqual(consentLeft(at(23 * hour), now), {
    text: "còn chưa đến 1 ngày",
    ending: true,
  });
  assert.equal(consentLeft(at(0), now), null);
  assert.equal(consentLeft(at(-1), now), null);
  assert.equal(consentLeft("not-a-date", now), null);
  assert.equal(consentLeft("2026-02-31T00:00:00Z", now), null);
});

test("localDateTimeOf drops seconds and zonedTimestampOf emits RFC3339 with seconds and offset", () => {
  const minute = localDateTimeOf("2026-12-24T14:05:45Z");
  assert.match(minute, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u);
  assert.equal(minute.length, 16);
  const wire = zonedTimestampOf("2026-12-24T14:05");
  assert.match(wire, /^2026-12-24T14:05:00[+-]\d{2}:\d{2}$/u);
  assert.equal(localDateTimeOf("not-a-date"), "");
  assert.equal(zonedTimestampOf("2026-02-31T14:05"), "");
});
