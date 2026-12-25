import type { SourceDraft } from "./workspace-store";

export const QUICK_CREATE_JD_USAGE_RIGHT =
  "Khách hàng cung cấp JD này để tuyển dụng, chỉ dùng nội bộ.";

export const C5_JD_USAGE_RIGHT =
  "Khách hàng cung cấp mô tả công việc này để tuyển dụng; dùng nội bộ để soạn tiêu chí và chấm hồ sơ.";

/**
 * Pure mapping from an approved JD to the three JD-derived source fields.
 * Shared by quick-create step 4 and the C5 legacy-position block.
 */
export function sourceFieldsFromJd(jd: {
  version: number;
  source: string | null;
}): Pick<SourceDraft, "title" | "content" | "provenance"> {
  const version = String(jd.version);
  return {
    title: `JD bản ${version}`,
    content: `Yêu cầu tuyển dụng trong mô tả công việc (JD) bản ${version} đã duyệt của vị trí này. Toàn văn xem ở thẻ Mô tả.`,
    provenance: (jd.source ?? "").trim(),
  };
}

export function sourceDraftFromJd(
  jd: { version: number; source: string | null },
  license: string,
): SourceDraft {
  return {
    ...sourceFieldsFromJd(jd),
    license: license.trim(),
  };
}
