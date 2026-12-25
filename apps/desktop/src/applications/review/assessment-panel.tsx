import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import type { AssessmentContext } from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import { IconCpu } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@cv/ui/components/ui/tabs";
import { TooltipProvider } from "@cv/ui/components/ui/tooltip";
import { confirmAllLabel, type PdfFactsState } from "../../documents/facts";
import { formatTimestamp } from "../../format";
import { deeper, LevelHeading, type HeadingLevel } from "../../heading-level";
import { useRegisterUnsavedDraft } from "../../unsaved-guard";
import { AiTab } from "./ai-tab";
import { CriterionRow } from "./criterion-row";
import { citingFacts, overridden, unreviewedText } from "./draft";
import { HistoryTab } from "./history-tab";
import { ScoreBar } from "./score-bar";
import { useAiProposal, type AiProposalState } from "./use-ai-proposal";
import {
  useAssessmentDraft,
  type AssessmentDraft,
} from "./use-assessment-draft";

type Tab = "score" | "ai" | "facts" | "integrity" | "history";

const UNAVAILABLE: Record<string, string> = {
  RUBRIC_NOT_PINNED:
    "Hồ sơ này chưa gắn bộ tiêu chí. Hồ sơ tạo sau khi vị trí có bộ tiêu chí đã duyệt mới chấm được.",
  RUBRIC_NOT_APPROVED:
    "Bộ tiêu chí đã gắn chưa được duyệt. Duyệt bộ tiêu chí của vị trí trước khi chấm.",
};

/** Using the AI proposal as a whole, and which one the draft is bound to. */
function ProposalStrip({
  review,
  ai,
  editable,
  reviewFirst,
}: {
  review: AssessmentDraft;
  ai: AiProposalState;
  editable: boolean;
  reviewFirst: boolean;
}) {
  const { proposal } = ai;
  const bound = review.appliedProposal;
  if (proposal === null && bound === null) return null;
  const busy = !editable || review.saving;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--brand-mark)_30%,var(--border))] bg-[color-mix(in_oklab,var(--accent)_65%,var(--card))] px-3 py-2.5">
      <p className="m-0 inline-flex flex-[1_1_14rem] items-center gap-2 text-[0.8125rem] font-semibold text-accent-foreground">
        <IconCpu className="size-4 shrink-0" aria-hidden="true" />
        <span>
          {proposal !== null ? (
            <>
              Đề xuất AI lúc{" "}
              <time dateTime={proposal.created_at} title={proposal.created_at}>
                {formatTimestamp(proposal.created_at)}
              </time>
              {ai.stale ? " · từ lần chạy trước" : ""}. Chỉ để tham khảo.
            </>
          ) : (
            "Có tham khảo đề xuất AI."
          )}
        </span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        {proposal !== null && ai.rubricReady && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || reviewFirst}
            onClick={() => {
              review.applyItems(proposal, proposal.criteria);
            }}
          >
            Dùng tất cả đề xuất
          </Button>
        )}
        {bound !== null && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={review.clearApplied}
          >
            Lưu không kèm AI
          </Button>
        )}
      </div>
      {bound !== null && proposal !== null && bound.id !== proposal.id && (
        <p
          className="m-0 flex-[1_1_100%] text-[0.8125rem] text-muted-foreground"
          role="note"
        >
          Đang gắn đề xuất từ lần chạy trước. Chọn “Dùng tất cả đề xuất” để dùng
          đề xuất đang hiện, hoặc chọn “Lưu không kèm AI”.
        </p>
      )}
    </div>
  );
}

function ScoreTab({
  context,
  review,
  ai,
  editable,
  reviewFirst,
  factsState,
  factsVersionNumber,
  viewingNewestCv,
  onOpenFacts,
  afterSave,
  onOpenNewestFacts,
}: {
  context: AssessmentContext;
  review: AssessmentDraft;
  ai: AiProposalState;
  editable: boolean;
  reviewFirst: boolean;
  factsState: PdfFactsState | null;
  factsVersionNumber: number | null;
  viewingNewestCv: boolean;
  onOpenFacts: (() => void) | undefined;
  afterSave?: ReactNode;
  onOpenNewestFacts: (() => void) | undefined;
}) {
  const doneStatusRef = useRef<HTMLDivElement>(null);

  if (context.unavailable_reason)
    return <p role="status">{UNAVAILABLE[context.unavailable_reason]}</p>;

  const citing = citingFacts(context);
  const doneNotice = factsState?.doneNotice ?? "";
  const showFactsNotice =
    reviewFirst ||
    (factsState !== null &&
      (factsState.stoppedHalfway || factsState.progress !== null) &&
      factsState.unreviewed.length > 0);
  const confirmableFacts =
    editable &&
    viewingNewestCv &&
    factsState !== null &&
    !factsState.missing &&
    factsState.list !== null &&
    factsState.unreviewed.length > 0
      ? factsState
      : null;
  const unreviewedCount =
    viewingNewestCv &&
    factsState !== null &&
    !factsState.missing &&
    factsState.list !== null
      ? factsState.unreviewed.length
      : null;
  const firstMissingOverrideKey =
    context.criteria.find(
      (c) =>
        overridden(
          review.appliedProposal,
          c.key,
          review.draft[c.key]?.level ?? null,
        ) && !(review.overrideReasons[c.key] ?? "").trim(),
    )?.key ?? null;

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      {context.archived && (
        <p role="status">
          Hồ sơ ứng tuyển đã lưu trữ. Bạn vẫn xem được lịch sử đánh giá nhưng
          không thể chấm thêm.
        </p>
      )}
      {citing && (
        <div
          ref={doneStatusRef}
          tabIndex={-1}
          role="status"
          aria-live="polite"
          className={
            doneNotice
              ? "rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--success)_35%,var(--border))] bg-success-soft px-3.5 py-2.5 text-[0.8125rem] font-medium text-success focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
              : "sr-only"
          }
        >
          {doneNotice}
        </div>
      )}
      {showFactsNotice && (
        <div className="m-0 grid gap-2 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--warning)_35%,var(--border))] bg-warning-soft px-3.5 py-3 text-[0.8125rem] text-warning">
          {!viewingNewestCv ? (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <p className="m-0 flex-[1_1_16rem]">
                {unreviewedText(null)} Bạn đang xem CV bản cũ
                {factsVersionNumber !== null
                  ? ` (bản ${String(factsVersionNumber)})`
                  : ""}
                . Mở bản mới nhất để xem và xác nhận thông tin máy đọc từ CV,
                rồi chọn làm bằng chứng khi chấm.
              </p>
              {onOpenNewestFacts && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onOpenNewestFacts}
                >
                  Xem từng mục
                </Button>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <p className="m-0 flex-[1_1_16rem]">
                {unreviewedText(unreviewedCount)} Xác nhận thông tin máy đọc từ
                CV, rồi chọn làm bằng chứng khi chấm.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {confirmableFacts !== null && (
                  <>
                    {factsVersionNumber !== null && (
                      <span className="text-xs font-medium text-muted-foreground">
                        CV bản {factsVersionNumber}
                      </span>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      disabled={confirmableFacts.busy}
                      onClick={() => {
                        doneStatusRef.current?.focus();
                        void confirmableFacts.confirmAll([
                          ...confirmableFacts.unreviewed,
                        ]);
                      }}
                    >
                      {confirmAllLabel(confirmableFacts)}
                    </Button>
                  </>
                )}
                {onOpenFacts && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onOpenFacts}
                  >
                    Xem từng mục
                  </Button>
                )}
              </div>
            </div>
          )}
          {factsState?.message && (
            <p
              role="alert"
              className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2 text-[0.8125rem] font-medium text-destructive-soft-fg"
            >
              {factsState.message}
            </p>
          )}
        </div>
      )}
      <ProposalStrip
        review={review}
        ai={ai}
        editable={editable}
        reviewFirst={reviewFirst}
      />
      {ai.quotes.notice && (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
        >
          {ai.quotes.notice}
        </p>
      )}
      {!citing && (
        <div className="rounded-[var(--radius)] border border-border bg-[color-mix(in_oklab,var(--muted)_45%,var(--card))] px-3.5 py-2.5">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
            <Checkbox
              checked={review.attested}
              disabled={!editable || review.saving}
              onCheckedChange={(checked) => {
                review.setAllEvidence(checked === true);
              }}
            />
            Tôi đã đọc CV và chấm theo CV này
          </label>
        </div>
      )}
      <ol
        className="m-0 grid min-w-0 list-none grid-cols-1 gap-2.5 p-0 pb-3"
        aria-label="Tiêu chí chấm"
      >
        {context.criteria.map((criterion) => (
          <CriterionRow
            key={criterion.key}
            context={context}
            criterion={criterion}
            review={review}
            ai={ai}
            editable={editable}
            reviewFirst={reviewFirst}
            focusOverride={firstMissingOverrideKey === criterion.key}
          />
        ))}
      </ol>
      <p className="m-0 text-[0.8125rem] text-muted-foreground">
        Khuyến nghị chỉ để tham khảo. Nhân viên quyết định giai đoạn tuyển dụng.
      </p>
      <ScoreBar
        context={context}
        review={review}
        editable={editable}
        afterSave={
          review.savedCount > 0 &&
          !review.dirty &&
          !review.conflict &&
          afterSave ? (
            <Fragment key={review.savedCount}>{afterSave}</Fragment>
          ) : undefined
        }
      />
    </div>
  );
}

/**
 * Manual 1–5 scoring of one application in tabs: scoring, the AI proposal, the CV's
 * extracted items and its review hints, and the saved history. The draft and AI state
 * live above the tabs so switching tabs never loses unsaved work or stops polling.
 */
export function AssessmentPanel({
  session,
  applicationId,
  canWrite,
  headingLevel,
  refreshKey,
  facts,
  factsState,
  factsVersionNumber = null,
  viewingNewestCv = true,
  onShowNewestCv,
  integrity,
  integrityCount = 0,
  openIntegrity = 0,
  afterSave,
}: {
  session: MemorySessionState;
  applicationId: string;
  canWrite: boolean;
  /** Rank of the panel heading on the host screen; the blocks inside go one deeper. */
  headingLevel: HeadingLevel;
  /** Changed by the host after CV items were reviewed beside the panel: read them again. */
  refreshKey: number;
  /** The CV's extracted items review, shown as the "Thông tin trong CV" tab. */
  facts: ((level: HeadingLevel) => ReactNode) | undefined;
  /** Shared extracted-items state for the CV currently shown beside the panel. */
  factsState: PdfFactsState | null;
  factsVersionNumber?: number | null | undefined;
  viewingNewestCv?: boolean | undefined;
  onShowNewestCv?: (() => void) | undefined;
  /** The current CV's review hints, shown as the "Kiểm tra CV" tab. */
  integrity: ((level: HeadingLevel) => ReactNode) | undefined;
  /** How many hints the tab lists; 0 adds no count to the tab. */
  integrityCount?: number | undefined;
  /** Raised by the host (its badge) to open the "Kiểm tra CV" tab. */
  openIntegrity?: number | undefined;
  afterSave?: ReactNode;
}) {
  const review = useAssessmentDraft(session, applicationId, refreshKey);
  const { context } = review;
  const editable = canWrite && !!context && !context.archived;
  useRegisterUnsavedDraft(review.dirty);
  const ai = useAiProposal({
    session,
    repository: review.repository,
    applicationId,
    context,
    editable,
  });
  const [chosenTab, setTab] = useState<Tab>("score");
  const factsPanel = useRef<HTMLDivElement>(null);
  const integrityPanel = useRef<HTMLDivElement>(null);
  const inner = deeper(headingLevel);
  const hasIntegrity = !!integrity;
  // The host takes the CV's tabs away with the CV; the scoring tab is always there.
  const tab =
    (chosenTab === "facts" && !facts) ||
    (chosenTab === "integrity" && !integrity)
      ? "score"
      : chosenTab;

  useEffect(() => {
    if (openIntegrity === 0 || !hasIntegrity) return;
    setTab("integrity");
    const frame = requestAnimationFrame(() => {
      integrityPanel.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [openIntegrity, hasIntegrity]);

  if (!context)
    return (
      <section
        className="assessment-panel my-4 grid min-w-0 grid-cols-1 gap-3 [&_:is(p,li,blockquote,td,th,strong,span):not(.fact-chip-text):not(.fact-chip-label)]:[overflow-wrap:anywhere]"
        aria-label="Chấm điểm"
      >
        <LevelHeading
          level={headingLevel}
          className="mt-0 mb-3 text-base font-semibold leading-[1.4] text-foreground"
        >
          Đánh giá
        </LevelHeading>
        <p role="status">{review.message ?? "Đang đọc đánh giá…"}</p>
        {review.message !== null && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={review.retry}
          >
            Thử lại
          </Button>
        )}
      </section>
    );

  // The CV has items to confirm but none is confirmed yet: confirmation comes first.
  const reviewFirst = citingFacts(context) && context.facts.length === 0;
  const openFacts = facts
    ? () => {
        setTab("facts");
        requestAnimationFrame(() => {
          factsPanel.current?.focus();
        });
      }
    : undefined;
  const openNewestFacts =
    openFacts || onShowNewestCv
      ? () => {
          onShowNewestCv?.();
          openFacts?.();
        }
      : undefined;
  // Every panel stays mounted, so a tab keeps what it read and typed while hidden.
  const panel = (value: Tab) => ({
    value,
    forceMount: true as const,
    hidden: tab !== value,
    className: "min-w-0 pt-3",
  });

  return (
    <TooltipProvider delayDuration={300}>
      <section
        className="assessment-panel my-4 grid min-w-0 grid-cols-1 gap-3 [&_:is(p,li,blockquote,td,th,strong,span):not(.fact-chip-text):not(.fact-chip-label)]:[overflow-wrap:anywhere]"
        aria-label="Chấm điểm"
      >
        <LevelHeading level={headingLevel} className="sr-only">
          Đánh giá
        </LevelHeading>
        <Tabs
          value={tab}
          onValueChange={(value) => {
            setTab(value as Tab);
          }}
          className="min-w-0 gap-0"
        >
          <TabsList
            variant="line"
            aria-label="Nội dung đánh giá hồ sơ"
            className="w-full min-w-0 flex-wrap justify-start gap-1 [&_[data-slot=cv-tabs-trigger]]:px-2.5 [&_[data-slot=cv-tabs-trigger]]:text-[0.8125rem]"
          >
            <TabsTrigger value="score">
              Chấm điểm
              {review.dirty && (
                <>
                  <span
                    className="ms-1.5 inline-block size-1.5 rounded-full bg-current align-middle forced-colors:bg-[CanvasText]"
                    aria-hidden="true"
                  />
                  <span className="sr-only"> (chưa lưu)</span>
                </>
              )}
            </TabsTrigger>
            <TabsTrigger value="ai">
              AI{ai.state === "running" ? " (đang chạy)" : ""}
            </TabsTrigger>
            {facts && (
              <TabsTrigger value="facts">
                Thông tin trong CV
                {factsState && factsState.count !== null && factsState.count > 0
                  ? ` (${String(factsState.count)})`
                  : ""}
              </TabsTrigger>
            )}
            {integrity && (
              <TabsTrigger value="integrity">
                Kiểm tra CV
                {integrityCount > 0 ? ` (${String(integrityCount)})` : ""}
              </TabsTrigger>
            )}
            <TabsTrigger value="history">
              Lịch sử
              {context.history.length > 0
                ? ` (${String(context.history.length)})`
                : ""}
            </TabsTrigger>
          </TabsList>
          <TabsContent {...panel("score")}>
            <ScoreTab
              context={context}
              review={review}
              ai={ai}
              editable={editable}
              reviewFirst={reviewFirst}
              factsState={factsState}
              factsVersionNumber={factsVersionNumber}
              viewingNewestCv={viewingNewestCv}
              onOpenFacts={openFacts}
              afterSave={afterSave}
              onOpenNewestFacts={openNewestFacts}
            />
          </TabsContent>
          <TabsContent {...panel("ai")}>
            <AiTab
              session={session}
              applicationId={applicationId}
              canWrite={canWrite}
              ai={ai}
              context={context}
              editable={editable}
              reviewFirst={reviewFirst}
              headingLevel={inner}
            />
          </TabsContent>
          {facts && (
            <TabsContent ref={factsPanel} {...panel("facts")}>
              {facts(inner)}
            </TabsContent>
          )}
          {integrity && (
            <TabsContent ref={integrityPanel} {...panel("integrity")}>
              {integrity(inner)}
            </TabsContent>
          )}
          <TabsContent {...panel("history")}>
            {context.unavailable_reason ? (
              <p role="status">{UNAVAILABLE[context.unavailable_reason]}</p>
            ) : (
              <HistoryTab context={context} headingLevel={inner} />
            )}
          </TabsContent>
        </Tabs>
      </section>
    </TooltipProvider>
  );
}
