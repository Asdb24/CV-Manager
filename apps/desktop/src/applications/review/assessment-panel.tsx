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
import { focusLost } from "../../focus";
import { formatTimestamp } from "../../format";
import { deeper, LevelHeading, type HeadingLevel } from "../../heading-level";
import { useRegisterUnsavedDraft } from "../../unsaved-guard";
import { AiTab } from "./ai-tab";
import { CriterionRow } from "./criterion-row";
import { citingFacts, unreviewedText } from "./draft";
import { HistoryTab } from "./history-tab";
import { ScoreBar } from "./score-bar";
import { useAiProposal, type AiProposalState } from "./use-ai-proposal";
import {
  useAssessmentDraft,
  type AssessmentDraft,
} from "./use-assessment-draft";

type Tab = "score" | "ai" | "facts" | "integrity" | "history";

type CvVersionOption = {
  id: string;
  versionNumber: number;
};

function factsNoticeText({
  shownUnreviewed,
  allShownRejected,
  shownHasNoFacts,
  missing,
  otherCount,
  versionSuffix,
  oldVersionExtra,
}: {
  shownUnreviewed: number | null;
  allShownRejected: boolean;
  shownHasNoFacts: boolean;
  missing: boolean;
  otherCount: number;
  versionSuffix: string;
  oldVersionExtra: string;
}): string {
  if (shownUnreviewed !== null && shownUnreviewed > 0) {
    return `${unreviewedText(shownUnreviewed)} Xác nhận thông tin máy đọc từ CV, rồi chọn làm bằng chứng khi chấm.${oldVersionExtra}`;
  }
  if (allShownRejected) {
    return `Mọi thông tin máy đọc từ CV đang xem${versionSuffix} đều đã bị bỏ nên chưa có bằng chứng để chấm. Mở danh sách để đổi quyết định nếu cần.${oldVersionExtra}`;
  }
  if (shownHasNoFacts) {
    if (missing) {
      return `Bản CV đang xem${versionSuffix} chưa được đọc; các mục cần xác nhận nằm ở bản CV khác.${oldVersionExtra}`;
    }
    return otherCount > 0
      ? `Bản CV đang xem${versionSuffix} không có thông tin máy đọc được; các mục cần xác nhận nằm ở bản CV khác.${oldVersionExtra}`
      : `Bản CV đang xem${versionSuffix} không có thông tin máy đọc được; các mục cần xác nhận thuộc bản CV khác không còn mở được ở đây.${oldVersionExtra}`;
  }
  return `${unreviewedText(null)} Xác nhận thông tin máy đọc từ CV, rồi chọn làm bằng chứng khi chấm.${oldVersionExtra}`;
}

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
  mustAttest,
}: {
  review: AssessmentDraft;
  ai: AiProposalState;
  editable: boolean;
  reviewFirst: boolean;
  mustAttest: boolean;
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
            disabled={busy || reviewFirst || mustAttest}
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
      {mustAttest && editable && proposal !== null && ai.rubricReady && (
        <p
          className="m-0 flex-[1_1_100%] text-[0.8125rem] text-muted-foreground"
          role="note"
        >
          Đánh dấu ô “Tôi đã đọc CV và chấm theo CV này” bên dưới trước khi dùng
          đề xuất AI.
        </p>
      )}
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
  mustAttest,
  factsState,
  factsVersionNumber,
  viewingNewestCv,
  otherCvVersions,
  onOpenCv,
  onOpenFacts,
  afterSave,
}: {
  context: AssessmentContext;
  review: AssessmentDraft;
  ai: AiProposalState;
  editable: boolean;
  reviewFirst: boolean;
  mustAttest: boolean;
  factsState: PdfFactsState | null;
  factsVersionNumber: number | null;
  viewingNewestCv: boolean;
  otherCvVersions: readonly CvVersionOption[];
  onOpenCv: ((documentId: string) => void) | null;
  onOpenFacts: (() => void) | null;
  afterSave: ReactNode | null;
}) {
  const noticeLineRef = useRef<HTMLParagraphElement>(null);
  const doneStatusRef = useRef<HTMLDivElement>(null);
  const doneNotice = factsState?.doneNotice ?? "";
  const showFactsNotice =
    !context.unavailable_reason &&
    (reviewFirst ||
      (factsState !== null &&
        (factsState.stoppedHalfway || factsState.progress !== null) &&
        factsState.unreviewed.length > 0));

  useEffect(() => {
    if (
      doneNotice &&
      !showFactsNotice &&
      typeof document !== "undefined" &&
      focusLost(document.activeElement, document.body)
    ) {
      doneStatusRef.current?.focus();
    }
  }, [doneNotice, showFactsNotice]);

  if (context.unavailable_reason)
    return <p role="status">{UNAVAILABLE[context.unavailable_reason]}</p>;

  const citing = citingFacts(context);
  const readyFacts =
    factsState !== null &&
    !factsState.reading &&
    !factsState.missing &&
    factsState.list !== null
      ? factsState
      : null;
  const loadedFacts = readyFacts?.list?.facts ?? null;
  const shownUnreviewed = readyFacts ? readyFacts.unreviewed.length : null;
  const confirmableFacts =
    editable && readyFacts !== null && readyFacts.confirmable.length > 0
      ? readyFacts
      : null;
  const allShownRejected =
    readyFacts !== null &&
    loadedFacts !== null &&
    loadedFacts.length > 0 &&
    readyFacts.unreviewed.length === 0 &&
    loadedFacts.every((f) => f.history[0]?.decision === "rejected");
  const shownHasNoFacts =
    factsState !== null &&
    !factsState.reading &&
    (factsState.missing || (loadedFacts !== null && loadedFacts.length === 0));
  const editingDraft = factsState?.draft ?? null;
  const editingUnreviewed =
    editingDraft !== null &&
    factsState !== null &&
    factsState.unreviewed.some((f) => f.item === editingDraft.item);
  const versionSuffix =
    factsVersionNumber !== null ? ` (bản ${String(factsVersionNumber)})` : "";
  const oldVersionExtra = !viewingNewestCv
    ? ` Bạn đang xem CV bản cũ${versionSuffix}.`
    : "";
  const hasUnreviewed = shownUnreviewed !== null && shownUnreviewed > 0;
  const noticeText = factsNoticeText({
    shownUnreviewed,
    allShownRejected,
    shownHasNoFacts,
    missing: factsState?.missing === true,
    otherCount: otherCvVersions.length,
    versionSuffix,
    oldVersionExtra,
  });
  const newestOther = !viewingNewestCv ? otherCvVersions.slice(0, 1) : [];
  const shownOtherVersions = hasUnreviewed ? newestOther : otherCvVersions;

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
          tabIndex={doneNotice ? -1 : undefined}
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
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <p
              ref={noticeLineRef}
              tabIndex={-1}
              className="m-0 flex-[1_1_16rem] focus-visible:rounded-[var(--radius)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {noticeText}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {hasUnreviewed && confirmableFacts !== null && (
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
                      noticeLineRef.current?.focus();
                      void confirmableFacts.confirmAll();
                    }}
                  >
                    {confirmAllLabel(confirmableFacts)}
                  </Button>
                </>
              )}
              {onOpenFacts && (!shownHasNoFacts || factsState.missing) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onOpenFacts}
                >
                  Xem từng mục
                </Button>
              )}
              {onOpenCv &&
                shownOtherVersions.map((version) => (
                  <Button
                    key={version.id}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      noticeLineRef.current?.focus();
                      onOpenCv(version.id);
                    }}
                  >
                    Mở CV bản {version.versionNumber}
                  </Button>
                ))}
            </div>
          </div>
          {editingDraft !== null && (
            <p className="m-0 text-[0.8125rem] text-foreground">
              {editingUnreviewed
                ? "Đang sửa dở 1 mục trong tab Thông tin trong CV; xác nhận hàng loạt sẽ bỏ qua mục này và giữ nguyên nội dung đang gõ."
                : "Đang sửa dở 1 mục trong tab Thông tin trong CV."}
            </p>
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
      {!showFactsNotice && editingDraft !== null && (
        <div className="m-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[var(--radius)] border border-border bg-muted px-3.5 py-2.5 text-[0.8125rem] text-foreground">
          <p className="m-0 flex-[1_1_16rem]">
            Đang sửa dở 1 mục trong tab Thông tin trong CV.
          </p>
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
      )}
      <ProposalStrip
        review={review}
        ai={ai}
        editable={editable}
        reviewFirst={reviewFirst}
        mustAttest={mustAttest}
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
            mustAttest={mustAttest}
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
          review.savedHere && afterSave ? (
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
  factsVersionNumber,
  viewingNewestCv,
  otherCvVersions,
  onOpenCv,
  integrity,
  integrityCount,
  openIntegrity,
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
  facts: ((level: HeadingLevel) => ReactNode) | null;
  /** Shared extracted-items state for the CV currently shown beside the panel. */
  factsState: PdfFactsState | null;
  factsVersionNumber: number | null;
  viewingNewestCv: boolean;
  /** Other viewable CV versions on this screen, newest first. */
  otherCvVersions: readonly CvVersionOption[];
  onOpenCv: ((documentId: string) => void) | null;
  /** The current CV's review hints, shown as the "Kiểm tra CV" tab. */
  integrity: ((level: HeadingLevel) => ReactNode) | null;
  /** How many hints the tab lists; 0 adds no count to the tab. */
  integrityCount: number;
  /** Raised by the host (its badge) to open the "Kiểm tra CV" tab. */
  openIntegrity: number;
  afterSave: ReactNode | null;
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
  const citing = citingFacts(context);
  const reviewFirst = citing && context.facts.length === 0;
  const mustAttest = !citing && !review.attested;
  const openFacts = facts
    ? () => {
        setTab("facts");
        requestAnimationFrame(() => {
          factsPanel.current?.focus();
        });
      }
    : null;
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
              mustAttest={mustAttest}
              factsState={factsState}
              factsVersionNumber={factsVersionNumber}
              viewingNewestCv={viewingNewestCv}
              otherCvVersions={otherCvVersions}
              onOpenCv={onOpenCv}
              onOpenFacts={openFacts}
              afterSave={afterSave}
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
              mustAttest={mustAttest}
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
