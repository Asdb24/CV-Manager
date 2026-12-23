import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { withoutName } from "../apps/desktop/src/applications/blind.ts";
import * as timeline from "../apps/desktop/src/applications/timeline.ts";

const {
  NOTE_LABELS,
  SPAN_KINDS,
  SPAN_LABELS,
  durationText,
  formatMonth,
  layout,
  spanLabel,
  spanRange,
  timelineDocumentNote,
  workSummary,
} = timeline;

// A timeline prompts a question; it judges no one.
const FORBIDDEN = [
  "nhảy việc",
  "gian lận",
  "điểm đỏ",
  "cảnh báo",
  "đáng ngờ",
  "bất thường",
  "lừa đảo",
];

const m = (year, month) => ({ year, month });

const span = (kind, start, end, extra = {}) => ({
  kind,
  start,
  end,
  open_ended: false,
  approximate: false,
  quote: `${kind} ${formatMonth(start)}`,
  page: 1,
  ...extra,
});

const report = (spans, notes = [], extra = {}) => ({
  application_id: "app",
  state: "ready",
  document_id: "doc-2",
  version_number: 2,
  version: "tl-v1",
  as_of: m(2026, 12),
  spans,
  work_months: 0,
  notes,
  ...extra,
});

test("months and durations read the Vietnamese way", () => {
  assert.equal(formatMonth(m(2024, 6)), "06/2024");
  assert.equal(durationText(8), "8 tháng");
  assert.equal(durationText(24), "2 năm");
  assert.equal(durationText(38), "3 năm 2 tháng");
  assert.equal(
    spanRange(span("work", m(2024, 6), m(2026, 12), { open_ended: true })),
    "06/2024 – nay",
  );
  assert.equal(
    spanRange(
      span("education", m(2014, 1), m(2018, 12), { approximate: true }),
    ),
    "01/2014 – 12/2018 (CV chỉ ghi năm)",
  );
});

test("a bar's name says what, when, how long, where and the CV's words", () => {
  const label = spanLabel(
    span("work", m(2024, 6), m(2026, 12), {
      open_ended: true,
      quote: "06/2024 – nay: Trưởng ca",
      page: 2,
    }),
  );
  assert.equal(
    label,
    "Công việc, 06/2024 – nay, 2 năm 7 tháng tới nay, trang 2: 06/2024 – nay: Trưởng ca",
  );
  // Blind scoring hides the name in the quote for a screen reader too, as the tooltip does.
  const blind = spanLabel(
    span("work", m(2020, 1), m(2021, 12), {
      quote: "2020–2021: Ứng Viên Mẫu An, trưởng nhóm",
      page: 1,
    }),
    (text) => withoutName(text, "Ứng Viên Mẫu An"),
  );
  assert.ok(blind.endsWith("trang 1: 2020–2021: [đã ẩn], trưởng nhóm"), blind);
  assert.doesNotMatch(blind, /Mẫu An/u);
});

test("the work summary appears only with a work span", () => {
  assert.equal(
    workSummary(report([span("education", m(2014, 1), m(2018, 12))])),
    null,
  );
  assert.equal(
    workSummary({
      ...report([span("work", m(2018, 3), m(2022, 10))]),
      work_months: 56,
    }),
    "Thời gian đi làm theo các mốc trong CV: 4 năm 8 tháng.",
  );
});

test("the strip runs from the first start to the last end, in percent", () => {
  const placed = layout(
    report(
      [
        span("education", m(2020, 1), m(2020, 12)),
        span("work", m(2021, 7), m(2021, 12)),
        span("other", m(2021, 1), m(2021, 6)),
      ],
      [
        {
          code: "GAP",
          start: m(2021, 1),
          end: m(2021, 6),
          months: 6,
          text: "…",
        },
        { code: "UNDATED", start: null, end: null, months: null, text: "…" },
      ],
    ),
  );
  assert.ok(placed);
  assert.deepEqual(placed.first, m(2020, 1));
  assert.deepEqual(placed.last, m(2021, 12));
  // Rows keep a fixed order whatever the input order.
  assert.deepEqual(
    placed.rows.map((row) => row.kind),
    ["work", "education", "other"],
  );
  const [work, education, other] = placed.rows;
  assert.equal(education.spans[0].left, 0);
  assert.equal(education.spans[0].width, 50);
  assert.equal(other.spans[0].left, 50);
  assert.equal(other.spans[0].width, 25);
  assert.equal(work.spans[0].left, 75);
  assert.equal(work.spans[0].width, 25);
  // Only dated gaps and overlaps become bands.
  assert.deepEqual(
    placed.bands.map((band) => [band.item.code, band.left, band.width]),
    [["GAP", 50, 25]],
  );
  assert.deepEqual(
    placed.years.map((tick) => [tick.year, tick.left]),
    [
      [2020, 0],
      [2021, 50],
    ],
  );
});

test("rows without spans are left out and nothing dated draws no strip", () => {
  assert.equal(layout(report([])), null);
  const placed = layout(report([span("work", m(2022, 1), m(2022, 1))]));
  assert.deepEqual(
    placed.rows.map((row) => row.kind),
    ["work"],
  );
  assert.equal(placed.rows[0].spans[0].width, 100);
});

test("a long career keeps at most eight year ticks", () => {
  const placed = layout(report([span("work", m(1990, 3), m(2026, 12))]));
  assert.ok(placed.years.length <= 8);
  // Ticks sit on Januaries inside the strip only.
  assert.equal(placed.years[0].year, 1991);
  assert.ok(placed.years[0].left > 0);
});

test("a year too near the end of the strip to be written has no tick", () => {
  const placed = layout(
    report([
      span("education", m(2019, 1), m(2022, 12)),
      span("work", m(2025, 4), m(2026, 3)),
    ]),
  );
  assert.deepEqual(
    placed.years.map((tick) => tick.year),
    [2019, 2020, 2021, 2022, 2023, 2024, 2025],
  );
  assert.deepEqual(placed.last, m(2026, 3));
});

test("a strip opening in September has no tick crowding the next January", () => {
  const placed = layout(
    report([
      span("education", m(2019, 9), m(2022, 6)),
      span("work", m(2022, 7), m(2026, 12), { open_ended: true }),
    ]),
  );
  assert.deepEqual(
    placed.years.map((tick) => tick.year),
    [2020, 2021, 2022, 2023, 2024, 2025, 2026],
  );
  assert.deepEqual(placed.first, m(2019, 9));
});

test("spans sharing a month take separate lanes, so none hides another", () => {
  const placed = layout(
    report([
      span("work", m(2024, 6), m(2026, 12), {
        open_ended: true,
        quote: "06/2024 – nay",
      }),
      span("work", m(2024, 6), m(2024, 12), { quote: "- 06/2024 – 12/2024" }),
      span("work", m(2018, 1), m(2021, 12), { quote: "A" }),
      span("work", m(2020, 1), m(2023, 12), { quote: "B" }),
    ]),
  );
  const [work] = placed.rows;
  assert.equal(work.lanes, 2);
  assert.deepEqual(
    work.spans.map((s) => [s.item.quote, s.lane]),
    [
      ["A", 0],
      ["B", 1],
      ["- 06/2024 – 12/2024", 0],
      ["06/2024 – nay", 1],
    ],
  );
  // Back-to-back jobs share a lane.
  const single = layout(
    report([
      span("work", m(2018, 1), m(2019, 12)),
      span("work", m(2020, 1), m(2021, 12)),
    ]),
  );
  assert.equal(single.rows[0].lanes, 1);
});

test("left-out lines are said, never silently dropped", () => {
  assert.equal(timeline.omittedText(0), null);
  assert.match(
    timeline.omittedText(12),
    /^12 dòng có mốc thời gian cũ hơn không hiện/,
  );
});

test("the version note shows only when another CV is on view", () => {
  const ready = report([]);
  assert.equal(timelineDocumentNote(ready, "doc-2"), null);
  assert.equal(timelineDocumentNote(ready, null), null);
  assert.equal(
    timelineDocumentNote(ready, "doc-1"),
    "Dòng thời gian này thuộc CV bản 2, khác bản đang xem.",
  );
  assert.equal(
    timelineDocumentNote(
      { ...ready, state: "unavailable", document_id: null },
      "doc-1",
    ),
    null,
  );
});

test("every kind and note code has a label", () => {
  assert.deepEqual([...SPAN_KINDS].sort(), Object.keys(SPAN_LABELS).sort());
  assert.deepEqual(Object.keys(NOTE_LABELS).sort(), [
    "GAP",
    "OVERLAP",
    "SHORT_SPELLS",
    "UNDATED",
    "UNORDERED",
  ]);
});

test("no wording judges the candidate", () => {
  const sources = [
    "apps/desktop/src/applications/timeline.ts",
    "apps/desktop/src/applications/review/timeline-section.tsx",
  ].map((path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
  for (const text of sources)
    for (const word of FORBIDDEN)
      assert.ok(!text.toLowerCase().includes(word), word);
});

test("left-out notes are said too", () => {
  assert.equal(timeline.notesOmittedText(0), null);
  assert.match(timeline.notesOmittedText(7), /^Còn 7 điểm khác không hiện/);
});

test("a refresh keeps only a timeline that shows something", () => {
  // "No result yet" is read again on refresh, so a failure there shows an error and Thử lại.
  assert.equal(timeline.keepOnRefresh(report([])), true);
  assert.equal(
    timeline.keepOnRefresh(
      report([], [], { state: "unavailable", document_id: null }),
    ),
    false,
  );
});
