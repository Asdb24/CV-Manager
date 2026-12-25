import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { IconInfoCircle } from "@tabler/icons-react";
import {
  ReportRepository,
  ReportRequestError,
  type CriterionHealthRow,
  type RubricHealthFlag,
  type RubricHealthReport,
} from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/components/ui/table";
import {
  formatWeight,
  MANDATORY_RULE_LABELS,
} from "../applications/review/report-model";
import { formatTimestamp } from "../format";

export const AI_DISCLAIMER_VI = "AI chưa được kiểm định độc lập";
export const INSUFFICIENT_SAMPLE_LABEL = "Chưa đủ dữ liệu";
export const HISTOGRAM_LEVELS = ["1", "2", "3", "4", "5"] as const;
export const FLAG_LABELS: Readonly<Record<RubricHealthFlag, string>> = {
  HIGH_UNKNOWN: "Nhiều mức Chưa rõ",
  LOW_DISCRIMINATION: "Điểm tập trung một mức",
  FREQUENT_MANDATORY_FAIL: "Nhiều hồ sơ chưa đạt bắt buộc",
};

const MIN_SAMPLE_SIZE = 5;
const VERSION_PAGES = 20;
const VERSIONS_ERR =
  "Chưa đọc được danh sách phiên bản bộ tiêu chí. Kiểm tra kết nối rồi thử lại.";
const REPORT_ERR =
  "Chưa đọc được số liệu sức khỏe bộ tiêu chí. Kiểm tra kết nối rồi thử lại.";

export type RubricVersionChoice = {
  id: string;
  version: number;
  status: "draft" | "approved";
  title: string;
};
export type RubricVersionsState =
  | { kind: "unselected" }
  | { kind: "loading" }
  | {
      kind: "ready";
      versions: RubricVersionChoice[];
      approvedRubricId: string | null;
    }
  | { kind: "failed"; message: string };
export type RubricHealthState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; report: RubricHealthReport }
  | { kind: "failed"; message: string };
export type RubricHealthContentProps = {
  companyId: string | null;
  versionsState: RubricVersionsState;
  selectedRubricId: string | null;
  reportState: RubricHealthState;
  onSelectRubric: (rubricId: string) => void;
  onRetryVersions: () => void;
  onRetryReport: () => void;
};

type SamplePolicy = ReturnType<typeof evaluateSamplePolicy>;
type AsyncState<T> =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; data: T }
  | { kind: "failed"; message: string };

const errText = (err: unknown, fallback: string) =>
  err instanceof ReportRequestError ? err.detail : fallback;

function evaluateSamplePolicy(report: RubricHealthReport) {
  const raw = Number.isFinite(report.min_sample_size)
    ? report.min_sample_size
    : MIN_SAMPLE_SIZE;
  const minSampleSize = Math.max(MIN_SAMPLE_SIZE, raw);
  return {
    minSampleSize,
    sufficient:
      report.sample_status === "sufficient" &&
      report.assessed_count >= minSampleSize,
    disclaimer: report.ai_disclaimer_vi.trim() || AI_DISCLAIMER_VI,
  };
}

export const rubricEditorHref = (companyId: string | null) =>
  companyId ? `#positions/${encodeURIComponent(companyId)}` : "#positions";

/** Default to the position's current approved rubric (`readiness.rubric_id`). */
export function selectDefaultRubricId(
  versions: readonly RubricVersionChoice[],
  approvedRubricId: string | null,
): string | null {
  const approved = versions.filter((v) => v.status === "approved");
  if (approved.length === 0) return null;
  if (approvedRubricId && approved.some((v) => v.id === approvedRubricId))
    return approvedRubricId;
  return approved[0]?.id ?? null;
}

export function formatRubricVersionLabel(
  choice: RubricVersionChoice,
  approvedRubricId: string | null,
): string {
  const status =
    choice.id === approvedRubricId ? "Đã duyệt hiện hành" : "Đã duyệt";
  const title = choice.title.trim();
  return `Phiên bản ${String(choice.version)}${title ? ` · ${title}` : ""} (${status})`;
}

/** Levels 1–5 only; "Chưa rõ" is never mixed into the histogram. */
export function formatLevelHistogram(row: CriterionHealthRow) {
  const n = String(row.assessed_count);
  return HISTOGRAM_LEVELS.map((level) => {
    const count = row.level_histogram[level] ?? 0;
    return { level, count, text: `Mức ${level}: ${String(count)}/${n}` };
  });
}

/** Raw counts only, always accompanied by N; never a percentage or directional score. */
export function formatAiCounts(row: CriterionHealthRow): string {
  const n = String(row.assessed_count);
  return row.ai_compared_count === 0
    ? `Chưa có bản chấm tham khảo AI (0/${n})`
    : `Có AI ${String(row.ai_compared_count)}/${n} hồ sơ: xác nhận ${String(row.ai_confirmed_count)}, sửa ${String(row.ai_overridden_count)} (trong đó ${String(row.ai_overridden_unknown_count)} liên quan Chưa rõ)`;
}

export function formatMandatoryCounts(row: CriterionHealthRow): string {
  if (row.mandatory_kind === null) return "Không áp dụng";
  const n = String(row.assessed_count);
  return `Đạt ${String(row.mandatory_pass_count)}/${n}, chưa đạt ${String(row.mandatory_fail_count)}/${n}, chưa rõ ${String(row.mandatory_unknown_count)}/${n}`;
}

async function readApi<T>(
  call: () => Promise<{ response: Response; data?: T; error?: unknown }>,
  fallback: string,
  signal: AbortSignal,
): Promise<T> {
  let result;
  try {
    result = await call();
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ReportRequestError(0, "REPORT_CONNECTION_LOST", fallback);
  }
  if (result.response.ok && result.data !== undefined) return result.data;
  const rec = result.error as { code?: unknown; message?: unknown } | undefined;
  throw new ReportRequestError(
    result.response.status,
    typeof rec?.code === "string" ? rec.code : "REPORT_REQUEST_FAILED",
    typeof rec?.message === "string" ? rec.message : fallback,
  );
}

const isValidNextCursor = (v: unknown, seen: Set<number>): v is number =>
  typeof v === "number" && Number.isInteger(v) && v > 0 && !seen.has(v);

async function fetchRubricVersions(
  client: ReturnType<MemorySessionState["client"]>,
  path: { company_id: string; position_id: string },
  signal: AbortSignal,
): Promise<RubricVersionChoice[]> {
  const seenIds = new Set<string>();
  const seenCursors = new Set<number>();
  const items: RubricVersionChoice[] = [];
  let after: number | null = null;
  for (let page = 0; page < VERSION_PAGES; page += 1) {
    signal.throwIfAborted();
    const query: { after_version?: number } =
      after === null ? {} : { after_version: after };
    const data = await readApi(
      () =>
        client.GET(
          "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions",
          { params: { path, query }, signal },
        ),
      VERSIONS_ERR,
      signal,
    );
    for (const { id, version, status, definition } of data.items) {
      if (status !== "approved" || seenIds.has(id)) continue;
      seenIds.add(id);
      items.push({ id, version, status, title: definition.title });
    }
    if (!isValidNextCursor(data.next_after_version, seenCursors)) break;
    seenCursors.add(data.next_after_version);
    after = data.next_after_version;
  }
  signal.throwIfAborted();
  return items.sort((a, b) => b.version - a.version);
}

/** Fetch the position's approved rubric ID and paginated rubric versions. */
export async function loadPositionRubricVersions(
  session: MemorySessionState,
  companyId: string,
  positionId: string,
  signal?: AbortSignal,
): Promise<{
  versions: RubricVersionChoice[];
  approvedRubricId: string | null;
}> {
  signal?.throwIfAborted();
  const client = session.client();
  const path = { company_id: companyId, position_id: positionId };
  const local = new AbortController();
  const combined = signal
    ? AbortSignal.any([signal, local.signal])
    : local.signal;
  try {
    const [position, versions] = await Promise.all([
      readApi(
        () =>
          client.GET(
            "/staff/v1/companies/{company_id}/positions/{position_id}",
            { params: { path }, signal: combined },
          ),
        VERSIONS_ERR,
        combined,
      ),
      fetchRubricVersions(client, path, combined),
    ]);
    return { versions, approvedRubricId: position.readiness.rubric_id };
  } finally {
    local.abort();
  }
}

function useKeyedFetch<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
  fallback: string,
): [AsyncState<T>, () => void] {
  const [attempt, setAttempt] = useState(0);
  const runKey = key ? `${key}\0${String(attempt)}` : null;
  const [entry, setEntry] = useState<{
    key: string | null;
    load: unknown;
    state: AsyncState<T>;
  }>({ key: null, load: null, state: { kind: "idle" } });
  useEffect(() => {
    const put = (state: AsyncState<T>) => {
      setEntry({ key: runKey, load, state });
    };
    if (!runKey) {
      put({ kind: "idle" });
      return;
    }
    const ctrl = new AbortController();
    put({ kind: "loading" });
    load(ctrl.signal).then(
      (data) => {
        if (!ctrl.signal.aborted) put({ kind: "ready", data });
      },
      (err: unknown) => {
        if (!ctrl.signal.aborted)
          put({ kind: "failed", message: errText(err, fallback) });
      },
    );
    return () => {
      ctrl.abort();
    };
  }, [runKey, load, fallback]);
  const state: AsyncState<T> = !runKey
    ? { kind: "idle" }
    : entry.key === runKey && entry.load === load
      ? entry.state
      : { kind: "loading" };
  return [
    state,
    () => {
      setAttempt((n) => n + 1);
    },
  ];
}

const Failure = ({
  message,
  retry,
}: {
  message: string;
  retry: () => void;
}) => (
  <div
    role="alert"
    className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-4 py-3 text-destructive-soft-fg"
  >
    <p className="m-0 text-sm font-medium">{message}</p>
    <Button variant="outline" size="sm" onClick={retry}>
      Thử lại
    </Button>
  </div>
);

function VersionSelector(
  p: RubricHealthContentProps & {
    id: string;
    approvedVersions: readonly RubricVersionChoice[];
  },
) {
  const vs = p.versionsState;
  if (vs.kind === "failed")
    return <Failure message={vs.message} retry={p.onRetryVersions} />;
  if (vs.kind !== "ready" || p.approvedVersions.length === 0) {
    const msg =
      vs.kind === "loading"
        ? "Đang tải danh sách phiên bản bộ tiêu chí…"
        : vs.kind === "unselected"
          ? "Chọn công ty và vị trí ở bộ lọc phía trên để xem sức khỏe bộ tiêu chí theo từng phiên bản."
          : "Vị trí này chưa có bộ tiêu chí đã duyệt để tổng hợp số liệu.";
    return (
      <p
        role={vs.kind === "loading" ? "status" : undefined}
        className="m-0 text-sm text-muted-foreground"
      >
        {msg}
      </p>
    );
  }
  const selectedValue = p.approvedVersions.some(
    (v) => v.id === p.selectedRubricId,
  )
    ? (p.selectedRubricId ?? "")
    : "";
  return (
    <div className="flex max-w-md min-w-0 flex-col gap-1.5">
      <Label htmlFor={`${p.id}-version`}>Phiên bản bộ tiêu chí</Label>
      <Select
        value={selectedValue}
        onValueChange={(v) => {
          if (v) p.onSelectRubric(v);
        }}
      >
        <SelectTrigger id={`${p.id}-version`}>
          <SelectValue placeholder="Chọn phiên bản bộ tiêu chí" />
        </SelectTrigger>
        <SelectContent data-cv-screen="" position="popper">
          {p.approvedVersions.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {formatRubricVersionLabel(c, vs.approvedRubricId)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function ObservationCell(p: { row: CriterionHealthRow; policy: SamplePolicy }) {
  const { row, policy } = p;
  const n = row.assessed_count;
  if (!policy.sufficient || n < policy.minSampleSize)
    return (
      <span className="text-sm text-muted-foreground">
        {INSUFFICIENT_SAMPLE_LABEL} (N = {n})
      </span>
    );
  if (row.flags.length === 0 && row.hints_vi.length === 0)
    return (
      <span className="text-sm text-muted-foreground">
        Không có ghi nhận nổi bật (N = {n})
      </span>
    );
  return (
    <div className="grid gap-1.5">
      {row.flags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {row.flags.map((flag) => (
            <Badge key={flag} variant="secondary" className="report-badge">
              {FLAG_LABELS[flag]}
            </Badge>
          ))}
        </div>
      )}
      {row.hints_vi.length > 0 && (
        <ul className="m-0 grid list-disc gap-1 ps-4 text-xs text-foreground">
          {row.hints_vi.map((hint, i) => (
            <li key={i}>{hint}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RubricHealthBody(p: {
  report: RubricHealthReport;
  policy: SamplePolicy;
}) {
  const { report, policy } = p;
  const n = report.assessed_count;
  return (
    <>
      <div className="rubric-health-summary flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-foreground tabular-nums">
        <span>
          Đã chấm theo phiên bản {report.rubric_version}:{" "}
          <strong>{`${String(n)}/${String(report.applications_count)}`}</strong>{" "}
          hồ sơ
        </span>
        <span>
          Có tham khảo AI:{" "}
          <strong>{`${String(report.ai_assisted_count)}/${String(n)}`}</strong>{" "}
          hồ sơ
        </span>
        <span className="text-muted-foreground">
          Số liệu lúc {formatTimestamp(report.as_of)}
        </span>
      </div>
      {!policy.sufficient && (
        <UiStateNotice
          kind="info"
          title={INSUFFICIENT_SAMPLE_LABEL}
          className="my-0"
        >
          <p className="m-0 text-sm">
            Mới có N = {n} hồ sơ đã chấm theo phiên bản này. Cần tối thiểu{" "}
            {policy.minSampleSize} hồ sơ để hiện ghi nhận phân bố theo tiêu chí.
          </p>
        </UiStateNotice>
      )}
      {report.criteria.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">
          Bộ tiêu chí này chưa có tiêu chí nào (N = {n}).
        </p>
      ) : (
        <Table
          className="[&_thead_th]:align-bottom"
          aria-label={`Sức khỏe bộ tiêu chí phiên bản ${String(report.rubric_version)}`}
          containerLabel={`Sức khỏe bộ tiêu chí phiên bản ${String(report.rubric_version)}, có thể cuộn ngang`}
        >
          <TableCaption className="text-left text-muted-foreground">
            Tổng số hồ sơ đã chấm được tính: N = {n}. Phân bố chỉ tính mức 1–5;
            “Chưa rõ” được tách riêng và không bao giờ tính là 0.{" "}
            {policy.disclaimer}.
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="px-3 py-2.5 whitespace-normal">
                Tiêu chí
              </TableHead>
              <TableHead scope="col" className="px-3 py-2.5 whitespace-normal">
                Phân bố mức 1–5 (N = {n})
              </TableHead>
              <TableHead scope="col" className="px-3 py-2.5 whitespace-normal">
                Chưa rõ (tách riêng)
              </TableHead>
              <TableHead scope="col" className="px-3 py-2.5 whitespace-normal">
                Tiêu chí bắt buộc
              </TableHead>
              <TableHead scope="col" className="px-3 py-2.5 whitespace-normal">
                Đối chiếu đề xuất AI (số đếm thô)
              </TableHead>
              <TableHead scope="col" className="px-3 py-2.5 whitespace-normal">
                Ghi nhận mô tả
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.criteria.map((row, i) => {
              const w = row.weight.trim();
              const weightMeta = w
                ? `Trọng số ${formatWeight(w)}`
                : "Chưa khai báo trọng số";
              const mandatoryMeta = row.mandatory_kind
                ? ` · ${MANDATORY_RULE_LABELS[row.mandatory_kind]}`
                : "";
              const meta = `${weightMeta}${mandatoryMeta}`;
              return (
                <TableRow key={`${row.criterion_key}-${String(i)}`}>
                  <TableHead
                    scope="row"
                    className="rubric-health-row-head h-auto px-3 py-2.5 text-left align-top text-sm font-normal whitespace-normal text-foreground [overflow-wrap:break-word] [&_small]:mt-0.5 [&_small]:block [&_small]:text-xs [&_small]:text-muted-foreground"
                  >
                    <span className="font-semibold text-foreground">
                      {row.criterion_title.trim() || row.criterion_key}
                    </span>
                    <small>{meta}</small>
                  </TableHead>
                  <TableCell className="px-3 py-2.5 align-top whitespace-normal [overflow-wrap:break-word] tabular-nums">
                    <ul className="m-0 grid list-none gap-0.5 p-0 text-xs">
                      {formatLevelHistogram(row).map((item) => (
                        <li key={item.level}>{item.text}</li>
                      ))}
                    </ul>
                  </TableCell>
                  <TableCell className="px-3 py-2.5 align-top whitespace-normal [overflow-wrap:break-word] tabular-nums">
                    {row.unknown_count}/{row.assessed_count} hồ sơ
                  </TableCell>
                  <TableCell className="px-3 py-2.5 align-top whitespace-normal [overflow-wrap:break-word] tabular-nums">
                    {formatMandatoryCounts(row)}
                  </TableCell>
                  <TableCell className="px-3 py-2.5 align-top whitespace-normal [overflow-wrap:break-word] tabular-nums">
                    {formatAiCounts(row)}
                  </TableCell>
                  <TableCell className="px-3 py-2.5 align-top whitespace-normal [overflow-wrap:break-word]">
                    <ObservationCell row={row} policy={policy} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </>
  );
}

/** Presentational Rubric Health panel (raw counts, descriptive hints only). */
export function RubricHealthContent(props: RubricHealthContentProps) {
  const { companyId, versionsState, reportState } = props;
  const id = useId();
  const approvedVersions =
    versionsState.kind === "ready"
      ? versionsState.versions.filter((v) => v.status === "approved")
      : [];
  const hasVersions = approvedVersions.length > 0;
  const report =
    hasVersions && reportState.kind === "ready" ? reportState.report : null;
  const policy = report ? evaluateSamplePolicy(report) : null;
  const disclaimer = policy?.disclaimer ?? AI_DISCLAIMER_VI;
  return (
    <section
      data-cv-screen=""
      className="flex min-w-0 flex-col gap-3.5 rounded-[var(--radius-card)] border border-border bg-card p-5 text-card-foreground shadow-[var(--shadow-card)]"
      aria-labelledby={`${id}-heading`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id={`${id}-heading`}
            className="m-0 text-[1.0625rem] font-bold text-foreground"
          >
            Sức khỏe bộ tiêu chí
          </h2>
          <p className="mt-1 mb-0 text-[0.8125rem] text-muted-foreground">
            Số đếm thô theo từng tiêu chí từ các bản đánh giá mới nhất do nhân
            viên xác nhận.
          </p>
        </div>
        {companyId && (
          <Button variant="outline" size="sm" asChild>
            <a href={rubricEditorHref(companyId)}>
              Mở trang vị trí để sửa bộ tiêu chí
            </a>
          </Button>
        )}
      </div>
      <VersionSelector id={id} approvedVersions={approvedVersions} {...props} />
      {hasVersions && reportState.kind === "loading" && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          Đang tổng hợp số liệu sức khỏe bộ tiêu chí…
        </p>
      )}
      {hasVersions && reportState.kind === "failed" && (
        <Failure message={reportState.message} retry={props.onRetryReport} />
      )}
      {report && policy && <RubricHealthBody report={report} policy={policy} />}
      <div className="flex items-start gap-2 rounded-[var(--radius)] border border-border bg-muted/60 px-3.5 py-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
        <IconInfoCircle
          size={18}
          stroke={1.75}
          className="mt-0.5 shrink-0"
          aria-hidden="true"
        />
        <p className="m-0">
          <strong>{disclaimer}.</strong> Bảng chỉ hiển thị số đếm thô kèm tổng
          số hồ sơ N và ghi nhận mô tả để nhân viên tự quyết định trong trình
          sửa bộ tiêu chí; không tự động thay đổi bộ tiêu chí.
        </p>
      </div>
    </section>
  );
}

/** Stateful Rubric Health panel mounted on ReportsPage. */
export function RubricHealthPanel({
  session,
  companyId,
  positionId,
}: {
  session: MemorySessionState;
  companyId: string | null;
  positionId: string | null;
}) {
  const repository = useMemo(() => new ReportRepository(session), [session]);
  const [picked, setPicked] = useState<{ key: string; id: string } | null>(
    null,
  );
  const scopeKey =
    companyId && positionId ? `${companyId}\0${positionId}` : null;
  const loadVersions = useCallback(
    (s: AbortSignal) =>
      loadPositionRubricVersions(session, companyId ?? "", positionId ?? "", s),
    [session, companyId, positionId],
  );
  const [vReq, retryVersions] = useKeyedFetch(
    scopeKey,
    loadVersions,
    VERSIONS_ERR,
  );
  const versionsState: RubricVersionsState = !scopeKey
    ? { kind: "unselected" }
    : vReq.kind === "ready"
      ? { kind: "ready", ...vReq.data }
      : vReq.kind === "failed"
        ? vReq
        : { kind: "loading" };
  const selectedRubricId =
    scopeKey && vReq.kind === "ready"
      ? picked?.key === scopeKey &&
        vReq.data.versions.some(
          (v) => v.status === "approved" && v.id === picked.id,
        )
        ? picked.id
        : selectDefaultRubricId(vReq.data.versions, vReq.data.approvedRubricId)
      : null;
  const reportKey =
    scopeKey && selectedRubricId ? `${scopeKey}\0${selectedRubricId}` : null;
  const loadReport = useCallback(
    (s: AbortSignal) => repository.rubricHealth(selectedRubricId ?? "", s),
    [repository, selectedRubricId],
  );
  const [rReq, retryReport] = useKeyedFetch(reportKey, loadReport, REPORT_ERR);
  const reportState: RubricHealthState =
    rReq.kind === "ready" ? { kind: "ready", report: rReq.data } : rReq;
  return (
    <RubricHealthContent
      companyId={companyId}
      versionsState={versionsState}
      selectedRubricId={selectedRubricId}
      reportState={reportState}
      onSelectRubric={(id) => {
        if (scopeKey) setPicked({ key: scopeKey, id });
      }}
      onRetryVersions={() => {
        setPicked(null);
        retryVersions();
      }}
      onRetryReport={retryReport}
    />
  );
}
