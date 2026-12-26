import type { JD, JobSource, Position } from "@cv/api-client/position";
import type { SourceDraft } from "./workspace-store";

export const DEFAULT_JD_SOURCE = "Nhân viên nhập trực tiếp";

/** Matches SOURCE_CEILING in rubric_assist_contracts.py so assistant requests never exceed it. */
export const RUBRIC_ASSIST_SOURCE_CEILING = 64;

export type JdDraftFields = {
  content: string;
  source: string;
  referenceDate: string;
};

export function jdSourceOrDefault(text: string): string {
  return text.trim() || DEFAULT_JD_SOURCE;
}

/** True when the three composer fields match a saved JD version. */
export function jdFieldsMatch(
  draft: JdDraftFields,
  jd: Pick<JD, "content" | "source" | "reference_date">,
): boolean {
  return (
    jd.content === draft.content &&
    ((jd.source ?? "") === draft.source ||
      jd.source === jdSourceOrDefault(draft.source)) &&
    (jd.reference_date ?? "") === draft.referenceDate
  );
}

/** True when all four fields of two source drafts or a saved source match. */
export function sourceFieldsMatch(
  left: SourceDraft,
  right: Pick<JobSource, "title" | "content" | "provenance" | "license">,
): boolean {
  return (
    left.title === right.title &&
    left.content === right.content &&
    left.provenance === right.provenance &&
    left.license === right.license
  );
}

/**
 * Approved source IDs selected by default: API returns versions ascending, so
 * slicing from the end keeps the newest `sourceLimit` versions when capped.
 */
export function defaultApprovedSourceIds(
  sources: readonly Pick<JobSource, "id" | "status">[],
  sourceLimit?: number,
): string[] {
  const approved = sources
    .filter((source) => source.status === "approved")
    .map((source) => source.id);
  if (sourceLimit === undefined || sourceLimit <= 0) return approved;
  return approved.length > sourceLimit
    ? approved.slice(-sourceLimit)
    : approved;
}

/**
 * Resolves assistant-selected approved source IDs within `maxSources`, keeping
 * explicit manual picks ahead of newest defaults and flagging any overflow.
 */
export function resolveAssistantSources(
  approvedSources: readonly Pick<JobSource, "id" | "status">[],
  pickedSources: Readonly<Record<string, boolean>>,
  maxSources: number,
) {
  const defaultSelectedIds = new Set(
    defaultApprovedSourceIds(approvedSources, maxSources),
  );
  const explicitSelected = approvedSources
    .filter((source) => pickedSources[source.id] === true)
    .map((source) => source.id);
  const keptExplicit =
    explicitSelected.length > maxSources
      ? explicitSelected.slice(-maxSources)
      : explicitSelected;
  const remainingSlots = Math.max(0, maxSources - keptExplicit.length);
  const defaultFallback = approvedSources
    .filter(
      (source) =>
        pickedSources[source.id] === undefined &&
        defaultSelectedIds.has(source.id),
    )
    .map((source) => source.id);
  const keptDefaults =
    remainingSlots > 0 ? defaultFallback.slice(-remainingSlots) : [];
  const selectedSet = new Set([...keptExplicit, ...keptDefaults]);
  const sourceIds = approvedSources
    .filter((source) => selectedSet.has(source.id))
    .map((source) => source.id);
  const hasOverflow =
    explicitSelected.length > keptExplicit.length ||
    defaultFallback.length > keptDefaults.length;
  return {
    defaultSelectedIds,
    defaultFallback,
    selectedSet,
    sourceIds,
    hasOverflow,
  };
}

/** Syncs `pickedSources` when an overflow occurs so capped entries never re-check themselves. */
export function reconcileAssistantPickedSources(
  approvedSources: readonly Pick<JobSource, "id" | "status">[],
  pickedSources: Record<string, boolean>,
  maxSources: number,
): Record<string, boolean> {
  const resolved = resolveAssistantSources(
    approvedSources,
    pickedSources,
    maxSources,
  );
  if (!resolved.hasOverflow) return pickedSources;
  const approvedIds = new Set(approvedSources.map((source) => source.id));
  const next: Record<string, boolean> = {};
  for (const [id, checked] of Object.entries(pickedSources)) {
    if (!approvedIds.has(id)) continue;
    if (checked && !resolved.selectedSet.has(id)) continue;
    if (checked !== resolved.defaultSelectedIds.has(id)) {
      next[id] = checked;
    }
  }
  for (const id of resolved.defaultFallback) {
    if (!resolved.selectedSet.has(id)) {
      next[id] = false;
    }
  }
  return next;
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

export type JdSourceContext = {
  position: Position | null;
  jds: readonly JD[];
  sources: readonly JobSource[];
};

/** True when the JD-as-source draft form is valid for this position snapshot. */
export function isJdSourceEditable(
  { position, jds, sources }: JdSourceContext,
  companyArchived: boolean,
): boolean {
  if (companyArchived || position === null || position.archived_at !== null) {
    return false;
  }
  if (position.current_jd_id === null) {
    return false;
  }
  const currentJd = jds.find((jd) => jd.id === position.current_jd_id);
  if (currentJd !== undefined) {
    return canUseJdAsSource({ currentJd, sources, hasSourceRetry: false });
  }
  return (
    position.readiness.authored_requirements === "approved" &&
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

/** Merges staff edits over the JD-derived defaults for the current approved JD. */
export function resolvedJdSourceDraft(
  jd: Pick<JD, "version" | "source">,
  edits: Partial<SourceDraft> | null,
): SourceDraft {
  const base = sourceDraftFromJd(jd, C5_JD_USAGE_RIGHT);
  return edits ? { ...base, ...edits } : base;
}

/** Returns only the fields staff changed from this JD's defaults, or null if untouched. */
export function jdSourceEdits(
  jd: Pick<JD, "version" | "source">,
  draft: SourceDraft,
): Partial<SourceDraft> | null {
  const base = sourceDraftFromJd(jd, C5_JD_USAGE_RIGHT);
  const patch: Partial<SourceDraft> = {};
  let changed = false;
  for (const { key } of SOURCE_FIELDS) {
    if (draft[key] !== base[key]) {
      patch[key] = draft[key];
      changed = true;
    }
  }
  return changed ? patch : null;
}
