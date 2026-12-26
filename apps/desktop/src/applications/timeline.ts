// CV timeline (tl-v1): the CV's dated lines laid out in time, with neutral prompts for the
// interview. Never a score. Type imports only, so Node can run this file in tests.
import type { components } from "../../../../packages/api-client/src/generated/staff";
import type { MemorySessionState } from "@cv/api-client/session";

export type TimelineReport = components["schemas"]["TimelineReport"];
export type TimelineSpan = components["schemas"]["TimelineSpan"];
export type TimelineNote = components["schemas"]["TimelineNote"];
export type TimelineMonth = components["schemas"]["TimelineMonth"];
export type SpanKind = TimelineSpan["kind"];
export type NoteCode = TimelineNote["code"];

export const TIMELINE_TITLE = "Dòng thời gian";
export const TIMELINE_NOTE =
  "Dựng từ các mốc thời gian phần mềm đọc được trong CV, để gợi ý câu hỏi khi phỏng vấn. Không đổi điểm, thứ tự hay kết quả của hồ sơ.";
export const TIMELINE_SOURCE =
  "Dòng thời gian theo đúng chữ trong CV; sửa hay bỏ thông tin trong CV ở trên không làm đổi nó.";
export const TIMELINE_UNAVAILABLE =
  "Chưa có kết quả đọc CV hiện tại để dựng dòng thời gian: chưa có CV, CV đang được đọc hoặc chưa đọc được.";
export const TIMELINE_EMPTY =
  "Phần mềm chưa thấy mốc thời gian nào về công việc hay học tập trong CV.";
export const TIMELINE_NO_NOTES = "Không có điểm nào cần hỏi thêm về thời gian.";
export function omittedText(count: number): string | null {
  return count > 0
    ? `${String(count)} dòng có mốc thời gian cũ hơn không hiện vì CV có quá nhiều dòng như vậy.`
    : null;
}

export function notesOmittedText(count: number): string | null {
  return count > 0
    ? `Còn ${String(count)} điểm khác không hiện vì CV có quá nhiều mốc thời gian.`
    : null;
}

/** A refresh may keep only a timeline that shows something; "no result yet" is read again. */
export function keepOnRefresh(report: TimelineReport): boolean {
  return report.state === "ready";
}
export const TIMELINE_FAILED =
  "Chưa đọc được dòng thời gian. Kiểm tra kết nối rồi bấm Thử lại.";

/** Row order and names. "Khác" holds dated projects and career breaks. */
export const SPAN_KINDS: readonly SpanKind[] = ["work", "education", "other"];
export const SPAN_LABELS: Record<SpanKind, string> = {
  work: "Công việc",
  education: "Học tập",
  other: "Khác",
};
export const SPAN_HINTS: Record<SpanKind, string> = {
  work: "Các vị trí công việc có mốc thời gian.",
  education: "Trường lớp, khóa học có mốc thời gian.",
  other:
    "Dự án, thời gian nghỉ việc hay dòng khác có mốc. Không tính vào thời gian đi làm.",
};

export const NOTE_LABELS: Record<NoteCode, string> = {
  GAP: "Khoảng chưa ghi hoạt động",
  OVERLAP: "Hai vị trí cùng lúc",
  SHORT_SPELLS: "Nhiều vị trí ngắn liên tiếp",
  UNORDERED: "Mốc chưa đọc được",
  UNDATED: "Mốc chưa đọc được",
};

export function monthIndex(value: TimelineMonth): number {
  return value.year * 12 + (value.month - 1);
}

/** "06/2024". */
export function formatMonth(value: TimelineMonth): string {
  return `${String(value.month).padStart(2, "0")}/${String(value.year)}`;
}

/** "06/2024 – nay", "01/2014 – 12/2018 (CV chỉ ghi năm)". */
export function spanRange(span: TimelineSpan): string {
  const end = span.open_ended ? "nay" : formatMonth(span.end);
  const range = `${formatMonth(span.start)} – ${end}`;
  return span.approximate ? `${range} (CV chỉ ghi năm)` : range;
}

/** Whole months between the bounds, both counted. */
export function spanMonths(span: Pick<TimelineSpan, "start" | "end">): number {
  return monthIndex(span.end) - monthIndex(span.start) + 1;
}

/** "3 năm 2 tháng", "8 tháng", "2 năm". */
export function durationText(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years === 0) return `${String(rest)} tháng`;
  if (rest === 0) return `${String(years)} năm`;
  return `${String(years)} năm ${String(rest)} tháng`;
}

/** The line above the strip: how long the CV's work periods cover, never double-counted. */
export function workSummary(report: TimelineReport): string | null {
  if (!report.spans.some((span) => span.kind === "work")) return null;
  return `Thời gian đi làm theo các mốc trong CV: ${durationText(report.work_months)}.`;
}

/**
 * A bar's accessible name: what it is, when, how long and the CV's words. `show` hides names
 * in the quote while scoring blind, as the tooltip does, so a screen reader hears no more.
 */
export function spanLabel(
  span: TimelineSpan,
  show: (text: string) => string = (text) => text,
): string {
  const length = span.open_ended
    ? `${durationText(spanMonths(span))} tới nay`
    : durationText(spanMonths(span));
  return `${SPAN_LABELS[span.kind]}, ${spanRange(span)}, ${length}, trang ${String(span.page)}: ${show(span.quote)}`;
}

/** Percent of the strip: after it a year would run past the strip's end at the pane's narrowest. */
const LAST_TICK = 90;

export type Placed<T> = { item: T; left: number; width: number };
/** A span on its row; spans sharing a month go on separate lanes so none hides another. */
export type PlacedSpan = Placed<TimelineSpan> & { lane: number };
export type Layout = {
  first: TimelineMonth;
  last: TimelineMonth;
  rows: { kind: SpanKind; lanes: number; spans: PlacedSpan[] }[];
  bands: Placed<TimelineNote>[];
  years: { year: number; left: number }[];
};

function place(
  start: number,
  end: number,
  origin: number,
  total: number,
): { left: number; width: number } {
  return {
    left: ((start - origin) / total) * 100,
    width: ((end - start + 1) / total) * 100,
  };
}

/**
 * Where each span and each dated note sits on the strip, in percent of its width. The strip
 * runs from the first month any span starts to the last month any span ends (an open end is
 * the report's month). Rows without spans are left out; null when there is nothing dated.
 */
export function layout(report: TimelineReport): Layout | null {
  if (report.spans.length === 0) return null;
  const origin = Math.min(
    ...report.spans.map((span) => monthIndex(span.start)),
  );
  const end = Math.max(...report.spans.map((span) => monthIndex(span.end)));
  const total = end - origin + 1;
  const rows = SPAN_KINDS.map((kind) => {
    // Greedy lanes in start order: a span takes the first lane free before it starts.
    const ends: number[] = [];
    const spans = report.spans
      .filter((span) => span.kind === kind)
      .sort(
        (a, b) =>
          monthIndex(a.start) - monthIndex(b.start) ||
          monthIndex(a.end) - monthIndex(b.end),
      )
      .map((span) => {
        const start = monthIndex(span.start);
        let lane = ends.findIndex((laneEnd) => laneEnd < start);
        if (lane < 0) lane = ends.length;
        ends[lane] = monthIndex(span.end);
        return {
          item: span,
          lane,
          ...place(start, monthIndex(span.end), origin, total),
        };
      });
    return { kind, lanes: ends.length, spans };
  }).filter((row) => row.spans.length > 0);
  const bands = report.notes.flatMap((note) =>
    (note.code === "GAP" || note.code === "OVERLAP") &&
    note.start !== null &&
    note.end !== null
      ? [
          {
            item: note,
            ...place(
              monthIndex(note.start),
              monthIndex(note.end),
              origin,
              total,
            ),
          },
        ]
      : [],
  );
  // A tick at each January inside the strip, thinned to at most eight, where its year has room
  // to be written. The first and last months are printed under the strip in any case.
  const firstYear = Math.ceil(origin / 12);
  const lastYear = Math.floor(end / 12);
  const step = Math.max(1, Math.ceil((lastYear - firstYear + 1) / 8));
  const years: { year: number; left: number }[] = [];
  for (let year = firstYear; year <= lastYear; year += step) {
    const left = ((year * 12 - origin) / total) * 100;
    if (left <= LAST_TICK) years.push({ year, left });
  }
  return {
    first: { year: Math.floor(origin / 12), month: (origin % 12) + 1 },
    last: { year: Math.floor(end / 12), month: (end % 12) + 1 },
    rows,
    bands,
    years,
  };
}

/** The note about which CV the timeline belongs to; null when it is the CV on view. */
export function timelineDocumentNote(
  report: TimelineReport,
  shownDocumentId: string | null,
): string | null {
  if (
    report.state !== "ready" ||
    report.document_id === null ||
    shownDocumentId === null ||
    report.document_id === shownDocumentId
  )
    return null;
  return `Dòng thời gian này thuộc CV bản ${String(report.version_number ?? "?")}, khác bản đang xem.`;
}

export class TimelineRequestError extends Error {
  // A plain field, not a parameter property: Node strips types but does not compile them.
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "TimelineRequestError";
  }
}

/** The timeline of the application's current CV. */
export async function getCvTimeline(
  session: MemorySessionState,
  applicationId: string,
  signal?: AbortSignal,
): Promise<TimelineReport> {
  const result = await session
    .client()
    .GET("/staff/v1/applications/{application_id}/timeline", {
      params: { path: { application_id: applicationId } },
      signal: signal ?? null,
    });
  if (result.data !== undefined && result.response.ok) return result.data;
  const error: unknown = result.error;
  if (
    typeof error === "object" &&
    error &&
    "code" in error &&
    typeof error.code === "string" &&
    "message" in error &&
    typeof error.message === "string"
  )
    throw new TimelineRequestError(error.code, error.message);
  throw new TimelineRequestError("TIMELINE_REQUEST_FAILED", TIMELINE_FAILED);
}
