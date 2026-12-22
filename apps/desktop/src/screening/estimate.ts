/**
 * The words the board shows for an AI estimate on part of the rubric, and for a
 * row the AI read too little of to estimate. The server decides which row has a
 * number (screening_contracts.ai_reading); this only says it. None of it is a
 * score: "Chưa rõ" is never counted as 0. Type imports only, so the client
 * tests run it directly.
 */

import type { BoardRow, ScreeningBoard } from "./client";
import type { EstimateBand } from "./matching";

export type AiCoverage = NonNullable<BoardRow["ai_coverage"]>;

export const PARTIAL_LABEL = "AI ước tính · chưa đủ tiêu chí";

/** A line as it shows, and as a screen reader should say it: "3/4" may be read
 * as a date, so it is spoken "3 trên 4". */
export type SpokenLine = Readonly<{ visible: string; spoken: string }>;

function titles(notes: AiCoverage["unknown"]): string {
  return notes.map((note) => note.title).join(", ");
}

/** The notes under a partial estimate: on what it rests, and what is still Chưa rõ. */
export function partialLines(coverage: AiCoverage): SpokenLine[] {
  const known = String(coverage.known);
  const weighted = String(coverage.weighted);
  const weight = `Đã rõ ${String(coverage.known_weight_percent)}% trọng số.${
    coverage.unknown.length > 0 ? ` Chưa rõ: ${titles(coverage.unknown)}` : ""
  }`;
  return [
    {
      visible: `Ước tính trên các tiêu chí đã rõ (${known}/${weighted} tiêu chí) — chưa đủ`,
      spoken: `Ước tính trên các tiêu chí đã rõ, ${known} trên ${weighted} tiêu chí, chưa đủ`,
    },
    { visible: weight, spoken: weight },
  ];
}

/** Why a row the AI read has no estimate. */
export function coverageText(coverage: AiCoverage): string {
  if (coverage.known === 0) return "AI chưa rõ tiêu chí nào, chưa ước tính";
  return `Chưa đủ để ước tính: AI mới rõ ${String(coverage.known)} trong ${String(coverage.weighted)} tiêu chí (${String(coverage.known_weight_percent)}% trọng số)`;
}

/** Notes on mandatory criteria. They change no number and no order: staff check them. */
export function mandatoryNotes(coverage: AiCoverage): string[] {
  const notes: string[] = [];
  if (coverage.mandatory_unknown.length > 0)
    notes.push(
      `Tiêu chí bắt buộc chưa rõ: ${titles(coverage.mandatory_unknown)}`,
    );
  for (const below of coverage.mandatory_below)
    notes.push(
      `AI đề xuất mức ${String(below.level)} ở tiêu chí bắt buộc “${below.title}” (yêu cầu từ mức ${String(below.minimum)}); nhân viên cần kiểm tra`,
    );
  return notes;
}

export type PartialRule = ScreeningBoard["partial_rule"];

/** Which rows have a partial estimate, worded from the thresholds the server sent. */
export function partialRuleText(rule: PartialRule): string {
  return `Chỉ hồ sơ AI đã rõ từ ${String(rule.min_weight_percent)}% trọng số và ít nhất ${String(rule.min_known)} tiêu chí mới có ước tính`;
}

/** The heading of each group of the pending table. */
export function bandTitle(band: EstimateBand, count: number): string {
  const n = String(count);
  switch (band) {
    case 0:
      return `Có ước tính AI (${n})`;
    case 1:
      return `AI chưa rõ đủ tiêu chí để ước tính (${n})`;
    case 2:
      return `Chưa có đề xuất AI dùng được theo bộ tiêu chí này (${n})`;
  }
}
