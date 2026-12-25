import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import type { AssessmentContext } from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import { IconCpu } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@cv/ui/components/ui/tabs";
import { TooltipProvider } from "@cv/ui/components/ui/tooltip";
import { formatTimestamp } from "../../format";
import { deeper, LevelHeading, type HeadingLevel } from "../../heading-level";
import { useRegisterUnsavedDraft } from "../../unsaved-guard";
import { AiQuoteViewer, AiTab } from "./ai-tab";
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
            "Đang gắn một đề xuất AI."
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
            Bỏ gắn đề xuất AI
          </Button>
        )}
      </div>
      {bound !== null && proposal !== null && bound.id !== proposal.id && (
        <p
          className="m-0 flex-[1_1_100%] text-[0.8125rem] text-muted-foreground"
          role="note"
        >
          Đang gắn đề xuất từ lần chạy trước. Chọn “Dùng tất cả đề xuất” để gắn
          đề xuất đang hiện, hoặc chọn “Bỏ gắn đề xuất AI”.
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
  onOpenFacts,
  shownFacts,
  afterSave,
}: {
  context: AssessmentContext;
  review: AssessmentDraft;
  ai: AiProposalState;
  editable: boolean;
  reviewFirst: boolean;
  onOpenFacts: (() => void) | undefined;
  shownFacts: number | null;
  afterSave?: ReactNode;
}) {
  if (context.unavailable_reason)
    return <p role="status">{UNAVAILABLE[context.unavailable_reason]}</p>;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      {context.archived && (
        <p role="status">
          Hồ sơ ứng tuyển đã lưu trữ. Bạn vẫn xem được lịch sử đánh giá nhưng
          không thể chấm thêm.
        </p>
      )}
      {reviewFirst &&
        (onOpenFacts ? (
          <div
            role="status"
            className="m-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--warning)_35%,var(--border))] bg-warning-soft px-3.5 py-3 text-[0.8125rem] text-warning"
          >
            <p className="m-0 flex-[1_1_16rem]">
              {unreviewedText(shownFacts)} Xác nhận dữ kiện ở tab{" "}
              <strong>Dữ kiện</strong>, rồi chọn chúng làm căn cứ khi chấm.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onOpenFacts}
            >
              Mở tab Dữ kiện
            </Button>
          </div>
        ) : (
          <p
            role="status"
            className="m-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--warning)_35%,var(--border))] bg-warning-soft px-3.5 py-3 text-[0.8125rem] text-warning"
          >
            {unreviewedText(shownFacts)} Mở{" "}
            <strong>Tài liệu CV → Xem CV</strong> để xác nhận dữ kiện trước, rồi
            chọn chúng làm căn cứ khi chấm.
          </p>
        ))}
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
          review.savedCount > 0 && !review.dirty && afterSave ? (
            <Fragment key={review.savedCount}>{afterSave}</Fragment>
          ) : undefined
        }
      />
    </div>
  );
}

/**
 * Manual 1–5 scoring of one application in tabs: scoring, the AI proposal, the CV's facts
 * and its review hints (when the host shows them) and the saved history. The draft and the AI state live
 * here, above the tabs, so switching tabs never loses unsaved work or stops polling. The
 * server computes every total and recommendation.
 */
export function AssessmentPanel({
  session,
  applicationId,
  canWrite,
  headingLevel = 4,
  refreshKey = 0,
  facts,
  integrity,
  integrityCount = 0,
  openIntegrity = 0,
  shownFacts = null,
  afterSave,
}: {
  session: MemorySessionState;
  applicationId: string;
  canWrite: boolean;
  /** Rank of the panel heading on the host screen; the blocks inside go one deeper. */
  headingLevel?: HeadingLevel;
  /** Changed by the host after facts were reviewed beside the panel: read them again. */
  refreshKey?: number;
  /** The CV's fact review, shown as the "Dữ kiện" tab when the host has the CV. */
  facts?: ((level: HeadingLevel) => ReactNode) | undefined;
  /** The current CV's review hints, shown as the "Kiểm tra CV" tab when the host has them. */
  integrity?: ((level: HeadingLevel) => ReactNode) | undefined;
  /** How many hints the tab lists; 0 adds no count to the tab. */
  integrityCount?: number;
  /** Raised by the host (its badge) to open the "Kiểm tra CV" tab. */
  openIntegrity?: number;
  /** How many facts the "Dữ kiện" tab lists (the CV the host shows); null: unknown. */
  shownFacts?: number | null;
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
        aria-label="Đánh giá hồ sơ"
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

  // The CV has facts to review but none is confirmed yet: review comes first.
  const reviewFirst = citingFacts(context) && context.facts.length === 0;
  const openFacts = facts
    ? () => {
        setTab("facts");
        requestAnimationFrame(() => {
          factsPanel.current?.focus();
        });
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
        aria-label="Đánh giá hồ sơ"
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
                Dữ kiện
                {shownFacts !== null && shownFacts > 0
                  ? ` (${String(shownFacts)})`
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
              onOpenFacts={openFacts}
              shownFacts={shownFacts}
              afterSave={afterSave}
            />
          </TabsContent>
          <TabsContent {...panel("ai")}>
            <AiTab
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
        <AiQuoteViewer ai={ai} session={session} canWrite={canWrite} />
      </section>
    </TooltipProvider>
  );
}
