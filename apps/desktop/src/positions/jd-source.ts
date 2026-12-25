import type { JD, JobSource } from "@cv/api-client/position";
import type { SourceDraft } from "./workspace-store";

export const DEFAULT_JD_SOURCE = "Nhân viên nhập trực tiếp";

export function jdSourceOrDefault(text: string): string {
  return text.trim() || DEFAULT_JD_SOURCE;
}

/** Why the text is too long to save, or null. The fields never cut a pasted text short. */
export function jdLengthProblem(
  content: string,
  limit: number | undefined,
): string | null {
  const length = content.trim().length;
  return limit && length > limit
    ? `Nội dung mô tả công việc tối đa ${String(limit)} ký tự, đang có ${String(length)}. Rút gọn rồi thử lại.`
    : null;
}

export const QUICK_CREATE_JD_USAGE_RIGHT =
  "Khách hàng cung cấp JD này để tuyển dụng, chỉ dùng nội bộ.";

export const C5_JD_USAGE_RIGHT =
  "Khách hàng cung cấp mô tả công việc này để tuyển dụng; dùng nội bộ để soạn tiêu chí và chấm hồ sơ.";

export const SOURCE_FIELDS = [
  { key: "title", label: "Tên nguồn", rows: 2 },
  { key: "content", label: "Nội dung nguồn", rows: 3 },
  { key: "provenance", label: "Xuất xứ nguồn", rows: 2 },
  { key: "license", label: "Giấy phép / quyền sử dụng", rows: 2 },
] as const;

/** True when this position can record its approved current JD as its first approved source. */
export function canUseJdAsSource({
  currentJd,
  sources,
  hasSourceRetry,
}: {
  currentJd: Pick<JD, "status"> | null | undefined;
  sources: readonly Pick<JobSource, "status">[];
  hasSourceRetry: boolean;
}): boolean {
  return (
    !hasSourceRetry &&
    currentJd?.status === "approved" &&
    !sources.some((source) => source.status === "approved")
  );
}

/**
 * Pure mapping from an approved JD to the three JD-derived source fields.
 * Shared by quick-create step 4 and the C5 legacy-position block.
 */
function sourceFieldsFromJd(jd: {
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
