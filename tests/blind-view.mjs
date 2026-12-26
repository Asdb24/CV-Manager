import assert from "node:assert/strict";
import test from "node:test";
import * as blind from "../apps/desktop/src/applications/blind.ts";

const {
  BLIND_NOTE,
  BLIND_NOTE_DETAIL,
  blindAlias,
  blindPieces,
  blindScoring,
  candidateName,
  setBlindScoring,
  subscribeBlindScoring,
} = blind;

const MARKER = "[đã ẩn]";
const ID = "0b6f2c1e-6a1d-4c8e-9a5b-1f2e3d4c5b6a";

test("an alias is stable, short and the same for any case of the id", () => {
  const alias = blindAlias(ID);
  assert.match(alias, /^Ứng viên #[0-9A-F]{4}$/u);
  assert.equal(blindAlias(ID), alias);
  assert.equal(blindAlias(ID.toUpperCase()), alias);
  assert.notEqual(blindAlias("1c2d3e4f-0000-4000-8000-000000000001"), alias);
});

test("aliases of a lot rarely collide", () => {
  const ids = Array.from(
    { length: 200 },
    (_, n) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`,
  );
  const aliases = new Set(ids.map(blindAlias));
  assert.ok(aliases.size >= 198, `${String(aliases.size)} of 200`);
});

test("blind scoring swaps the name for the alias and never shows it", () => {
  const row = { application_id: ID, candidate_name: "Nguyễn Văn A (hư cấu)" };
  assert.equal(candidateName(row, false, "ứng viên"), "Nguyễn Văn A (hư cấu)");
  assert.equal(candidateName(row, true, "ứng viên"), blindAlias(ID));
  assert.equal(
    candidateName(
      { application_id: ID, candidate_name: null },
      false,
      "ứng viên",
    ),
    "ứng viên",
  );
});

test("the choice reaches every screen that listens, and stays off by default", () => {
  assert.equal(blindScoring(), false);
  const seen = [];
  const stop = subscribeBlindScoring(() => seen.push(blindScoring()));
  setBlindScoring(true);
  setBlindScoring(false);
  stop();
  setBlindScoring(true);
  assert.deepEqual(seen, [true, false]);
  assert.equal(blindScoring(), true);
  setBlindScoring(false);
});

test("a page is cut into text, hidden parts and the cited quote", () => {
  const text = `${MARKER}\nEmail: ${MARKER}\nKinh nghiệm\n03/2019 – nay: Kế toán tổng hợp,\nCông ty Mẫu C`;
  const plain = blindPieces(text, MARKER, null);
  assert.equal(plain.map((piece) => piece.text).join(""), text);
  assert.equal(plain.filter((piece) => piece.kind === "hidden").length, 2);
  assert.ok(!plain.some((piece) => piece.kind === "quote"));

  // A citation that wraps a line still marks its words.
  const cited = blindPieces(text, MARKER, "Kế toán tổng hợp, Công ty Mẫu C");
  assert.equal(cited.map((piece) => piece.text).join(""), text);
  const quote = cited.filter((piece) => piece.kind === "quote");
  assert.equal(quote.length, 1);
  assert.equal(quote[0].text, "Kế toán tổng hợp,\nCông ty Mẫu C");

  const missing = blindPieces(text, MARKER, "Trưởng phòng (không có)");
  assert.ok(!missing.some((piece) => piece.kind === "quote"));
  assert.ok(
    !blindPieces(text, MARKER, "a+b (c").some((p) => p.kind === "quote"),
  );

  // Whole words only: "Java" is marked as itself, not inside "JavaScript".
  assert.deepEqual(blindPieces("Kỹ năng: JavaScript, Java", MARKER, "Java"), [
    { text: "Kỹ năng: JavaScript, ", kind: "text" },
    { text: "Java", kind: "quote" },
  ]);
  assert.ok(
    !blindPieces("JavaScript", MARKER, "Java").some((p) => p.kind === "quote"),
  );
});

test("the note says what stays visible", () => {
  assert.match(BLIND_NOTE, /ẩn tên/u);
  assert.match(BLIND_NOTE, /Không có dữ liệu nào bị xóa/u);
  assert.match(BLIND_NOTE, /vẫn có thể cho biết/u);
  assert.match(BLIND_NOTE_DETAIL, /ẩn tên khi chấm/u);
  assert.equal(BLIND_NOTE_DETAIL.includes("chấm ẩn danh"), false);
  assert.match(BLIND_NOTE_DETAIL, /bí danh/u);
});

test("CV text hides the candidate's name in any case or spacing, whole words only", () => {
  const { withoutName, HIDDEN } = blind;
  const name = "Nguyễn Văn An";
  assert.equal(
    withoutName("Dự án do Nguyễn  Văn An dẫn dắt, viết bằng Python.", name),
    `Dự án do ${HIDDEN} dẫn dắt, viết bằng Python.`,
  );
  assert.equal(withoutName("NGUYỄN VĂN AN – kỹ sư", name), `${HIDDEN} – kỹ sư`);
  // Not inside a longer word, and nothing to hide without a name.
  assert.equal(withoutName("Nguyễn Văn Anh", name), "Nguyễn Văn Anh");
  assert.equal(withoutName("Nguyễn Văn An", null), "Nguyễn Văn An");
  assert.equal(
    withoutName("Lê Thị (hư cấu) viết", "Lê Thị (hư cấu)"),
    `${HIDDEN} viết`,
  );
  // Also written without its marks; a name of one word is then an ordinary word.
  assert.equal(
    withoutName("NGUYEN VAN AN, Nguyen Van Anh 🙂 Nguyen Van An", name),
    `${HIDDEN}, Nguyen Van Anh 🙂 ${HIDDEN}`,
  );
  assert.equal(withoutName("Đỗ, do đó", "Đỗ"), `${HIDDEN}, do đó`);
  // Words that only look like the name without their marks are not the name; the place of the
  // tone is no difference, nor are the marks when the name is recorded without them.
  for (const [recorded, line, shown] of [
    ["Trương Phong", "Trưởng phòng kinh doanh", "Trưởng phòng kinh doanh"],
    ["Lê Tân", "Lễ tân khách sạn", "Lễ tân khách sạn"],
    ["Lê Thị Thuý Hoà", "LÊ THỊ THÚY HÒA ký", `${HIDDEN} ký`],
    ["Lê Thị Thuý Hoà", "Le Thi Thuy Hoa ký", `${HIDDEN} ký`],
    ["Le Thi Thuy Hoa", "Lê Thị Thuý Hoà ký", `${HIDDEN} ký`],
    [name, "CV_Nguyễn Văn An_Kế toán", `CV_${HIDDEN}_Kế toán`],
  ])
    assert.equal(withoutName(line, recorded), shown);
  // A redacted quote still marks its place in the blind text.
  const page = `${HIDDEN} dẫn dắt dự án`;
  assert.ok(
    blindPieces(page, HIDDEN, withoutName("Nguyễn Văn An dẫn dắt", name)).some(
      (piece) => piece.kind === "quote",
    ),
  );
});

test("a name recorded with a note in brackets is hidden without it too", () => {
  const { withoutName, HIDDEN } = blind;
  assert.equal(
    withoutName(
      "Phạm Văn Tùng (giả định) và PHẠM VĂN TÙNG",
      "Phạm Văn Tùng (giả định)",
    ),
    `${HIDDEN} và ${HIDDEN}`,
  );
});

test("decomposed Vietnamese diacritics (NFD) still redact names and highlight quotes", () => {
  const { withoutName, HIDDEN } = blind;
  const nfcName = "Nguyễn Văn An";
  const nfdName = nfcName.normalize("NFD");
  assert.equal(
    withoutName(`Dự án do ${nfdName} dẫn dắt.`, nfcName),
    `Dự án do ${HIDDEN} dẫn dắt.`,
  );
  assert.equal(
    withoutName(`Dự án do ${nfcName} dẫn dắt.`, nfdName),
    `Dự án do ${HIDDEN} dẫn dắt.`,
  );
  // A combining mark attached to the last letter is part of a different word.
  assert.equal(
    withoutName("Nguyễn Văn A\u0301", "Nguyễn Văn A"),
    "Nguyễn Văn Á",
  );
  // Quote highlighting matches NFC quote inside NFD text while keeping original text intact.
  const nfdLine = "Kế toán tổng hợp, Công ty Mẫu C".normalize("NFD");
  const nfdPage = `${MARKER}\n${nfdLine}`;
  const pieces = blindPieces(nfdPage, MARKER, "Kế toán tổng hợp");
  assert.equal(pieces.map((piece) => piece.text).join(""), nfdPage);
  const quoted = pieces.filter((piece) => piece.kind === "quote");
  assert.equal(quoted.length, 1);
  assert.equal(quoted[0].text.normalize("NFC"), "Kế toán tổng hợp");
});
