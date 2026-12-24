import { useEffect, useId, useRef, useState } from "react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/components/ui/table";
import { candidateName } from "../applications/blind";
import { stageLabels } from "../applications/commands";
import { integrityReasons, showIntegrityBadge } from "../applications/integrity";
import { IntegrityBadge } from "../applications/integrity-badge";
import { useBlindScoring } from "../applications/review/blind-pane";
import { FoldButton } from "../fold-button";
import {
  formatTimestamp,
  RECOMMENDATION_VARIANT,
  recommendationLabel,
} from "../format";
import type { BoardRow } from "./client";
import {
  bandTitle,
  coverageText,
  mandatoryNotes,
  PARTIAL_LABEL,
  partialRuleText,
  partialShare,
  unknownText,
  type PartialRule,
} from "./estimate";
import {
  estimateBand,
  needsStaff,
  openBands,
  progressText,
  rankChangeText,
  rankDetailText,
  rowActions,
  type EstimateBand,
  type RankChange,
} from "./matching";
import { GROUP_PAGE_SIZE, ShowMoreRows } from "./show-more";

const points = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const ESTIMATE_LABEL = "AI ước tính · chưa xác nhận";

function IntegrityReasonsLine({
  summary,
}: {
  summary: BoardRow["integrity"];
}) {
  if (!showIntegrityBadge(summary) || summary.codes.length <= 1) return null;
  return (
    <small className="mt-0.5 block text-xs text-muted-foreground">
      {integrityReasons(summary.codes)}
    </small>
  );
}

export function OpenReview({ row }: { row: BoardRow }) {
  const name = candidateName(row, useBlindScoring(), "ứng viên");
  return (
    <Button variant="link" size="sm" className="px-2 whitespace-nowrap" asChild>
      <a
        href={`#review/${encodeURIComponent(row.application_id)}`}
        aria-label={`Mở chấm điểm hồ sơ của ${name}`}
        data-board-open={row.application_id}
      >
        Mở chấm điểm
      </a>
    </Button>
  );
}

export function ConfirmedTable({
  rows,
  limit,
  onMore,
}: {
  rows: BoardRow[];
  limit?: number | undefined;
  onMore?: (() => void) | undefined;
}) {
  const blindOn = useBlindScoring();
  const [localLimit, setLocalLimit] = useState(GROUP_PAGE_SIZE);
  const shownLimit = limit ?? localLimit;
  const containerRef = useRef<HTMLDivElement>(null);
  const moreFocus = useRef<string | null>(null);
  const visible = rows.slice(0, shownLimit);
  const remaining = rows.length - visible.length;

  useEffect(() => {
    const targetId = moreFocus.current;
    if (!targetId) return;
    moreFocus.current = null;
    containerRef.current
      ?.querySelector<HTMLElement>(`[data-board-open="${targetId}"]`)
      ?.focus();
  }, [shownLimit]);

  return (
    <div ref={containerRef} className="grid min-w-0 gap-2">
      <Table aria-label="Hồ sơ đã chấm">
        <TableCaption>
          Sắp xếp theo tổng điểm nhân viên đã chấm. Hồ sơ chưa đủ dữ liệu để
          tính tổng nằm cuối bảng.
        </TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="px-3 py-2.5 min-w-[12rem]">
              Ứng viên
            </TableHead>
            <TableHead scope="col" className="px-3 py-2.5">
              Tổng điểm đã chấm
            </TableHead>
            <TableHead scope="col" className="px-3 py-2.5">
              Khuyến nghị
            </TableHead>
            <TableHead scope="col" className="px-3 py-2.5">
              Giai đoạn
            </TableHead>
            <TableHead
              scope="col"
              className="w-px px-3 py-2.5 text-right whitespace-nowrap"
            >
              <span className="sr-only">Thao tác</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.map((row) => {
            const confirmed = row.confirmed;
            return (
              <TableRow key={row.application_id}>
                <TableCell className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      data-screening-candidate=""
                      className="font-semibold text-foreground"
                    >
                      {candidateName(row, blindOn, "Chưa xác định")}
                    </span>
                    <IntegrityBadge summary={row.integrity} />
                  </div>
                  <IntegrityReasonsLine summary={row.integrity} />
                  {confirmed && (
                    <small className="mt-0.5 block text-xs text-muted-foreground">
                      Chấm lúc {formatTimestamp(confirmed.assessed_at)}
                      {confirmed.ai_assisted ? ", có tham khảo đề xuất AI" : ""}
                    </small>
                  )}
                </TableCell>
                <TableCell data-screening-total="" className="px-3 py-2">
                  {confirmed?.total == null ? (
                    <span className="text-sm text-muted-foreground">
                      Chưa xác định
                    </span>
                  ) : (
                    <span className="font-mono text-sm font-semibold text-foreground tabular-nums">
                      {points.format(Number(confirmed.total))}
                    </span>
                  )}
                </TableCell>
                <TableCell className="px-3 py-2">
                  {confirmed && (
                    <Badge
                      variant={RECOMMENDATION_VARIANT[confirmed.recommendation]}
                    >
                      {recommendationLabel(confirmed.recommendation)}
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="px-3 py-2 text-sm text-foreground">
                  {stageLabels[row.stage]}
                </TableCell>
                <TableCell className="w-px px-3 py-2 text-right whitespace-nowrap">
                  <OpenReview row={row} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <ShowMoreRows
        remaining={remaining}
        onMore={() => {
          const firstNew = rows[shownLimit];
          if (firstNew) moreFocus.current = firstNew.application_id;
          if (onMore) onMore();
          else setLocalLimit((current) => current + GROUP_PAGE_SIZE);
        }}
      />
    </div>
  );
}

function CoverageDetails({
  name,
  lines,
}: {
  name: string;
  lines: readonly string[];
}) {
  if (lines.length === 0) return null;
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer font-medium text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring">
        Chi tiết
        <span className="sr-only"> tiêu chí chưa rõ của {name}</span>
      </summary>
      <div className="mt-1 grid gap-0.5">
        {lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </div>
    </details>
  );
}

/** The AI estimate cell: the full estimate, the one on the known criteria (told
 * apart by its words, not only its look), why there is none, or "Chưa có". */
export function EstimateCell({ row }: { row: BoardRow }) {
  const name = candidateName(row, useBlindScoring(), "ứng viên");
  const coverage = row.ai_coverage;
  const notes = coverage ? mandatoryNotes(coverage) : [];
  const noteLines = notes.map((note) => (
    <small key={note} className="mt-0.5 block text-xs font-medium text-warning">
      {note}
    </small>
  ));

  if (row.ai_estimate) {
    return (
      <div className="grid gap-1">
        <span className="inline-flex flex-wrap items-center gap-2">
          <Badge variant="estimate">{ESTIMATE_LABEL}</Badge>
          <span className="font-mono text-sm font-semibold text-foreground tabular-nums">
            {points.format(Number(row.ai_estimate.total))}
          </span>
        </span>
        {noteLines}
      </div>
    );
  }

  if (row.ai_partial_estimate) {
    const share = coverage ? partialShare(coverage) : null;
    const unknown = coverage ? unknownText(coverage) : null;
    return (
      <div className="grid gap-1">
        <span className="inline-flex flex-wrap items-center gap-2">
          <Badge
            variant="estimate"
            className="border-warning/60 bg-warning-soft/50 text-foreground forced-colors:border-[CanvasText]"
          >
            {PARTIAL_LABEL}
          </Badge>
          <span className="font-mono text-sm font-semibold text-muted-foreground tabular-nums">
            {points.format(Number(row.ai_partial_estimate.value))}
          </span>
        </span>
        {share && (
          <small className="block text-xs text-muted-foreground">
            <span aria-hidden="true">{share.visible}</span>
            <span className="sr-only">{share.spoken}</span>
          </small>
        )}
        <CoverageDetails
          name={name}
          lines={unknown !== null ? [unknown] : []}
        />
        {noteLines}
      </div>
    );
  }

  if (coverage) {
    const summary = coverageText(coverage);
    const unknown = unknownText(coverage);
    const detailLines: string[] = [];
    if (coverage.known > 0)
      detailLines.push(
        `Đã rõ ${String(coverage.known_weight_percent)}% trọng số.`,
      );
    if (unknown !== null) detailLines.push(unknown);
    return (
      <div className="grid gap-1">
        <span className="text-xs text-muted-foreground">
          <span aria-hidden="true">{summary.visible}</span>
          <span className="sr-only">{summary.spoken}</span>
        </span>
        <CoverageDetails name={name} lines={detailLines} />
        {noteLines}
      </div>
    );
  }

  return <span className="text-xs text-muted-foreground">Chưa có</span>;
}

/** Pending rows split into their groups, in the order they come. */
export function bands(rows: readonly BoardRow[]): [EstimateBand, BoardRow[]][] {
  const groups: [EstimateBand, BoardRow[]][] = [];
  for (const row of rows) {
    const band = estimateBand(row);
    const last = groups.at(-1);
    if (last?.[0] === band) last[1].push(row);
    else groups.push([band, [row]]);
  }
  return groups;
}

/** Notes on a row pinned to another rubric than the run's; the table says once what
 * that means. */
function RubricNotes({ row }: { row: BoardRow }) {
  if (row.rubric_matches_run) return null;
  const elsewhere = row.confirmed_elsewhere;
  return (
    <>
      <small className="block text-xs text-muted-foreground">
        {row.rubric_version === null
          ? "Chưa gắn bộ tiêu chí"
          : `Chấm theo bộ tiêu chí phiên bản ${String(row.rubric_version)}`}
      </small>
      {elsewhere && (
        <small className="block text-xs text-muted-foreground">
          Đã chấm theo phiên bản {elsewhere.rubric_version} lúc{" "}
          {formatTimestamp(elsewhere.assessed_at)}
        </small>
      )}
    </>
  );
}

export function PendingTable({
  rows,
  runVersion,
  partialRule,
  working,
  onRerun,
  onRead,
  canWrite,
  autoQueue,
  intakeActive,
  failures,
  changes,
  sourceTitle,
  now,
  openGroups,
  onToggleGroup,
  bandLimits,
  onMoreBand,
}: {
  rows: BoardRow[];
  runVersion: number;
  partialRule: PartialRule;
  /** The application whose CV or AI run is being asked for. */
  working: string | null;
  onRerun: (row: BoardRow) => void;
  onRead: (row: BoardRow) => void;
  canWrite: boolean;
  /** The rescore queue reads the CVs and asks the AI, except for the rows it set aside. */
  autoQueue: boolean;
  /** CVs being added to this run are read and sent to the AI one after another. */
  intakeActive: boolean;
  failures: ReadonlyMap<string, string>;
  changes: Map<string, RankChange> | null;
  /** When the board was last read: a running step's elapsed time counts to it. */
  now: number;
  sourceTitle: string | null;
  openGroups?: ReadonlyMap<EstimateBand, boolean> | undefined;
  onToggleGroup?: ((band: EstimateBand) => void) | undefined;
  bandLimits?: Partial<Record<EstimateBand, number>> | undefined;
  onMoreBand?: ((band: EstimateBand) => void) | undefined;
}) {
  const blindOn = useBlindScoring();
  const idPrefix = useId();
  const rulePanelId = `${idPrefix}-ranking-rule`;
  const [ruleOpen, setRuleOpen] = useState(false);
  const [localLimits, setLocalLimits] = useState<
    Partial<Record<EstimateBand, number>>
  >({});
  const containerRef = useRef<HTMLDivElement>(null);
  const moreFocus = useRef<string | null>(null);

  const grouped = bands(rows).map(([band, group]) => {
    const items = group.map((row) => {
      const failure = failures.get(row.application_id) ?? null;
      const actions = rowActions(row, {
        canWrite,
        autoQueue,
        intakeActive,
        failure,
      });
      return { row, failure, actions };
    });
    const waiting = items.filter((item) =>
      needsStaff(item.row, item.actions),
    ).length;
    return { band, items, waiting };
  });

  const [localOpen, setLocalOpen] = useState<
    ReadonlyMap<EstimateBand, boolean>
  >(() =>
    openBands(
      new Map(),
      grouped.map(({ band, waiting }) => ({ band, waiting })),
    ),
  );

  const effectiveOpen =
    openGroups ??
    openBands(
      localOpen,
      grouped.map(({ band, waiting }) => ({ band, waiting })),
    );
  if (!openGroups && effectiveOpen !== localOpen) setLocalOpen(effectiveOpen);
  const activeLimits = bandLimits ?? localLimits;
  const limitKey = `${String(activeLimits[0] ?? GROUP_PAGE_SIZE)}:${String(activeLimits[1] ?? GROUP_PAGE_SIZE)}:${String(activeLimits[2] ?? GROUP_PAGE_SIZE)}`;

  useEffect(() => {
    const targetId = moreFocus.current;
    if (!targetId) return;
    moreFocus.current = null;
    containerRef.current
      ?.querySelector<HTMLElement>(`[data-board-open="${targetId}"]`)
      ?.focus();
  }, [limitKey]);

  function toggleGroup(band: EstimateBand) {
    if (onToggleGroup) {
      onToggleGroup(band);
    } else {
      setLocalOpen((current) => {
        const next = new Map(current);
        next.set(band, !(current.get(band) === true));
        return next;
      });
    }
  }

  function moreGroup(band: EstimateBand, firstNewId: string | null) {
    if (firstNewId) moreFocus.current = firstNewId;
    if (onMoreBand) {
      onMoreBand(band);
    } else {
      setLocalLimits((current) => ({
        ...current,
        [band]: (current[band] ?? GROUP_PAGE_SIZE) + GROUP_PAGE_SIZE,
      }));
    }
  }

  const colSpan = changes ? 5 : 4;

  return (
    <div ref={containerRef} className="grid min-w-0 gap-2">
      <Table aria-label="Hồ sơ chờ chấm">
        <TableCaption className="caption-top border-t-0 border-b">
          Thứ tự do AI gợi ý, chưa phải điểm. Mở từng hồ sơ để chấm.
        </TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="px-3 py-2.5 min-w-[12rem]">
              Ứng viên
            </TableHead>
            <TableHead scope="col" className="px-3 py-2.5 min-w-[12rem]">
              Tình trạng
            </TableHead>
            <TableHead scope="col" className="min-w-[11rem] px-3 py-2.5">
              Ước tính AI
            </TableHead>
            {changes && (
              <TableHead scope="col" className="px-3 py-2.5">
                So với lượt trước
              </TableHead>
            )}
            <TableHead
              scope="col"
              className="w-px px-3 py-2.5 text-right whitespace-nowrap"
            >
              <span className="sr-only">Thao tác</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        {grouped.map(({ band, items, waiting }) => {
          const isOpen = effectiveOpen.get(band) === true;
          const limit = activeLimits[band] ?? GROUP_PAGE_SIZE;
          const visible = items.slice(0, limit);
          const remaining = items.length - visible.length;
          const bodyId = `${idPrefix}-band-${String(band)}`;
          return (
            <TableBody key={band} id={bodyId}>
              <TableRow
                data-screening-group=""
                className="bg-muted/60 hover:bg-muted/60"
              >
                <TableHead
                  scope="rowgroup"
                  colSpan={colSpan}
                  className="p-0 text-xs font-semibold text-foreground whitespace-normal"
                >
                  <FoldButton
                    open={isOpen}
                    onToggle={() => {
                      toggleGroup(band);
                    }}
                    controls={bodyId}
                    className="w-full px-3 py-2 text-xs"
                  >
                    <span>
                      {bandTitle(band, items.length)}
                      {waiting > 0
                        ? ` · ${String(waiting)} hồ sơ cần thao tác`
                        : ""}
                    </span>
                  </FoldButton>
                </TableHead>
              </TableRow>
              {isOpen &&
                visible.map(({ row, failure, actions }) => {
                  const name = candidateName(row, blindOn, "ứng viên");
                  const change = changes?.get(row.application_id);
                  return (
                    <TableRow key={row.application_id}>
                      <TableCell className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            data-screening-candidate=""
                            className="font-semibold text-foreground"
                          >
                            {candidateName(row, blindOn, "Chưa xác định")}
                          </span>
                          <IntegrityBadge summary={row.integrity} />
                        </div>
                        <IntegrityReasonsLine summary={row.integrity} />
                        <small className="mt-0.5 block text-xs text-muted-foreground">
                          {stageLabels[row.stage]}
                        </small>
                        <RubricNotes row={row} />
                      </TableCell>
                      <TableCell className="px-3 py-2 text-sm text-foreground">
                        <span>{progressText(row, now)}</span>
                        {failure !== null && (
                          <small className="mt-0.5 block text-xs font-medium text-destructive">
                            Chưa gửi được cho AI: {failure}
                          </small>
                        )}
                      </TableCell>
                      <TableCell className="px-3 py-2">
                        <EstimateCell row={row} />
                      </TableCell>
                      {changes && (
                        <TableCell className="px-3 py-2 text-sm whitespace-nowrap text-foreground">
                          <span className="font-medium">
                            {rankChangeText(change)}
                          </span>
                          {change && (
                            <small className="mt-0.5 block text-xs text-muted-foreground">
                              {rankDetailText(change)}
                            </small>
                          )}
                        </TableCell>
                      )}
                      <TableCell className="w-px px-3 py-2 text-right whitespace-nowrap">
                        <span className="inline-flex min-w-max flex-col items-end justify-end gap-1.5 xl:flex-row xl:items-center">
                          {(actions.rerun || actions.ask) && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={working !== null}
                              aria-label={
                                actions.rerun
                                  ? `Chạy lại AI cho hồ sơ của ${name}`
                                  : `Chạy AI cho hồ sơ của ${name}`
                              }
                              onClick={() => {
                                onRerun(row);
                              }}
                            >
                              {working === row.application_id
                                ? "Đang gửi…"
                                : actions.rerun
                                  ? "Chạy lại AI"
                                  : "Chạy AI"}
                            </Button>
                          )}
                          {actions.read && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={working !== null}
                              aria-label={`Đọc lại CV của ${name}`}
                              onClick={() => {
                                onRead(row);
                              }}
                            >
                              {working === row.application_id
                                ? "Đang đọc…"
                                : "Đọc lại CV"}
                            </Button>
                          )}
                          <OpenReview row={row} />
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              {isOpen && remaining > 0 && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={colSpan} className="px-3 py-2">
                    <ShowMoreRows
                      remaining={remaining}
                      onMore={() => {
                        moreGroup(
                          band,
                          items[limit]?.row.application_id ?? null,
                        );
                      }}
                    />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          );
        })}
      </Table>
      <div className="rounded-[var(--radius,0.5rem)] border border-border bg-card px-3.5 py-1">
        <FoldButton
          open={ruleOpen}
          onToggle={() => {
            setRuleOpen((was) => !was);
          }}
          controls={rulePanelId}
          className="w-full text-xs"
        >
          Cách xếp thứ tự
        </FoldButton>
        <div
          id={rulePanelId}
          hidden={!ruleOpen}
          className="pb-2.5 text-xs text-muted-foreground"
        >
          <p className="m-0">
            Thứ tự theo ước tính của AI, chưa phải điểm. Ước tính chưa đủ chỉ
            tính các tiêu chí AI đã rõ; “Chưa rõ” không được tính là 0.{" "}
            {partialRuleText(partialRule)}; hồ sơ còn lại xếp sau theo phần đã
            rõ, và thiếu thông tin không có nghĩa là hồ sơ yếu. Nhân viên mở
            từng hồ sơ để chấm và xác nhận.
            {rows.some((row) => !row.rubric_matches_run) &&
              ` Hồ sơ gắn bộ tiêu chí phiên bản khác vẫn được chấm theo phiên bản đó: ước tính theo phiên bản ${String(runVersion)} ở đây chỉ để so thứ tự; muốn có đề xuất AI để chấm, mở chấm điểm rồi chạy AI ở đó.`}
            {changes &&
              ` Cột thứ tự so với lượt “${sourceTitle ?? "trước"}” chỉ xét các hồ sơ có ước tính AI (đủ hoặc chưa đủ tiêu chí) ở cả hai lượt.`}
          </p>
        </div>
      </div>
    </div>
  );
}
