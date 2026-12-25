import { useEffect, useId, useRef, useState } from "react";
import type {
  AiCriterionProposal,
  AiCriterionReason,
  AiCriterionStatus,
  AiQuoteKind,
  AssessmentContext,
} from "@cv/api-client/assessment";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@cv/ui/components/ui/accordion";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Label } from "@cv/ui/components/ui/label";
import { Textarea } from "@cv/ui/components/ui/textarea";
import {
  appliedItem,
  capText,
  EMPTY_ENTRY,
  isBased,
  levelCap,
  parseDecimal,
  suggestedFacts,
  type Criterion,
} from "./draft";
import { FactChips } from "./fact-chips";
import { LevelSegments } from "./level-segments";
import { formatWeight, mandatoryRule } from "./report-model";
import type { AiProposalState } from "./use-ai-proposal";
import type { AssessmentDraft } from "./use-assessment-draft";
import { useRedact } from "./blind-pane";

const STATUS_LABELS: Record<AiCriterionStatus, string> = {
  MATCH: "Khớp",
  PARTIAL: "Khớp một phần",
  NOT_SHOWN: "CV chưa thể hiện",
  UNKNOWN: "Chưa rõ",
};

const REASON_LABELS: Partial<Record<AiCriterionReason, string>> = {
  no_quotes: "Không có trích dẫn hợp lệ",
  low_confidence: "AI chưa đủ chắc chắn",
  declared_only: "CV chỉ liệt kê, mức bị giới hạn",
};

const QUOTE_KIND_LABELS: Record<AiQuoteKind, string> = {
  DECLARED: "Chỉ liệt kê",
  CONTEXTUAL: "Có ngữ cảnh",
  SUPPORTED: "Có sản phẩm/kết quả",
};

/** The AI's reading of one criterion: status, explanation, keywords and quotes. */
function AiExplanation({
  item,
  ai,
}: {
  item: AiCriterionProposal;
  ai: AiProposalState;
}) {
  const redact = useRedact();
  const reason = REASON_LABELS[item.reason];
  const sourceUnavailable = ai.proposal?.source.state === "unavailable";
  return (
    <div className="grid gap-2 [&_p]:m-0">
      <p className="criterion-explanation-status m-0 flex flex-wrap items-center gap-1.5 text-muted-foreground">
        <Badge
          variant={
            item.status === "MATCH"
              ? "success"
              : item.status === "PARTIAL"
                ? "accent"
                : item.status === "UNKNOWN"
                  ? "warning"
                  : "secondary"
          }
        >
          {STATUS_LABELS[item.status]}
        </Badge>
        {reason && <span>({reason})</span>}
      </p>
      {item.explanation_vi.trim() !== "" && (
        <p>{redact(item.explanation_vi)}</p>
      )}
      {item.missing_vi.trim() !== "" && (
        <p>
          <strong>Thông tin còn thiếu:</strong> {redact(item.missing_vi)}
        </p>
      )}
      {item.jd_keywords.length > 0 && (
        <ul
          className="m-0 flex list-none flex-wrap gap-1.5 p-0"
          aria-label="Từ khóa mô tả công việc"
        >
          {item.jd_keywords.map((keyword, index) => (
            <li key={`${String(index)}-${keyword}`}>
              <Badge variant="outline">{keyword}</Badge>
            </li>
          ))}
        </ul>
      )}
      {item.quotes.length > 0 && (
        <ul className="m-0 grid list-none gap-2 p-0">
          {item.quotes.map((quote, index) => (
            <li
              key={`${String(quote.page)}-${String(quote.start)}-${String(index)}`}
              className="grid min-w-0 gap-1.5 rounded-e-[var(--radius)] rounded-s-none border border-border border-s-[3px] border-s-[var(--brand-mark)] bg-[color-mix(in_oklab,var(--muted)_55%,var(--card))] px-3 py-2.5"
            >
              <blockquote className="m-0 text-[0.8125rem] whitespace-pre-wrap text-foreground">
                {redact(quote.text)}
              </blockquote>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">
                  {QUOTE_KIND_LABELS[quote.kind]}
                </Badge>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  disabled={sourceUnavailable}
                  aria-label={`Xem trang ${String(quote.page)} trong CV`}
                  onClick={() => {
                    ai.quotes.open(quote.page, quote.text);
                  }}
                >
                  Xem trang {quote.page}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * One criterion in a compact row: its level as segments beside the AI suggestion, the
 * facts it cites, and the AI's explanation folded away until asked for.
 */
export function CriterionRow({
  context,
  criterion,
  review,
  ai,
  editable,
  reviewFirst,
  focusOverride,
}: {
  context: AssessmentContext;
  criterion: Criterion;
  review: AssessmentDraft;
  ai: AiProposalState;
  editable: boolean;
  /** The CV has facts to review but none is confirmed yet. */
  reviewFirst: boolean;
  focusOverride?: boolean | undefined;
}) {
  const id = useId();
  const citing = context.facts.length > 0 || context.reviewable_facts > 0;
  const value = review.draft[criterion.key] ?? EMPTY_ENTRY;
  const based = isBased(citing, value);
  const cap = levelCap(context, value.facts);
  const anchor = criterion.levels.find((l) => l.level === value.level);
  const busy = !editable || review.saving;
  const mandatory = mandatoryRule(criterion);
  const parsedWeight = parseDecimal(criterion.weight);
  const zeroWeight = parsedWeight !== null && parsedWeight.value === 0n;
  const weightText = zeroWeight
    ? "Chỉ để tham khảo, không tính điểm"
    : `Chiếm ${formatWeight(criterion.weight)} điểm`;
  const hint = review.hints[criterion.key];

  // The proposal shown now, which may be newer than the one applied to the draft.
  const proposal = ai.proposal;
  const aiItem = proposal?.criteria.find(
    (item) => item.criterion_key === criterion.key,
  );
  const usableSuggested =
    proposal && aiItem
      ? suggestedFacts(context, aiItem, proposal.source.document_id).length
      : 0;
  const applied =
    proposal !== null &&
    review.appliedProposal?.id === proposal.id &&
    review.appliedCriteria.has(criterion.key);

  // The override is measured against the applied proposal, the one the save records.
  const appliedAi = appliedItem(review.appliedProposal, criterion.key);
  const overriding = appliedAi !== undefined && value.level !== appliedAi.level;
  const [overrideOpen, setOverrideOpen] = useState(false);
  const overrideInput = useRef<HTMLTextAreaElement>(null);
  const wantFocus = useRef(false);
  const hasTypedOverride =
    (review.overrideReasons[criterion.key] ?? "").trim() !== "";
  const showOverride = overriding && (overrideOpen || hasTypedOverride);

  useEffect(() => {
    if (!overriding) {
      wantFocus.current = false;
      setOverrideOpen(false);
    }
  }, [overriding]);

  useEffect(() => {
    if (review.overrideFocusSeq > 0 && overriding) {
      setOverrideOpen(true);
      if (focusOverride) {
        if (overrideInput.current) {
          overrideInput.current.focus();
        } else {
          wantFocus.current = true;
        }
      }
    }
  }, [review.overrideFocusSeq, overriding, focusOverride]);

  useEffect(() => {
    if (showOverride && wantFocus.current) {
      wantFocus.current = false;
      overrideInput.current?.focus();
    }
  }, [showOverride, review.overrideFocusSeq, focusOverride]);

  return (
    <li
      className="grid min-w-0 scroll-mb-44 grid-cols-1 gap-2 rounded-[var(--radius)] border border-border bg-card px-3.5 py-3 shadow-[var(--shadow-xs)]"
      aria-labelledby={`${id}-title`}
    >
      <div className="criterion-head flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span
            id={`${id}-title`}
            className="text-sm font-bold text-foreground"
          >
            {criterion.title}
          </span>
          <span className="text-[0.8125rem] text-muted-foreground">
            {weightText}
            {mandatory ? ` · ${mandatory}` : ""}
          </span>
        </div>
        {proposal !== null && aiItem && ai.rubricReady && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="estimate" className="criterion-ai-level">
              AI:{" "}
              {aiItem.level === null
                ? "Chưa rõ"
                : `Mức ${String(aiItem.level)}`}
            </Badge>
            <Button
              type="button"
              size="sm"
              variant={applied ? "secondary" : "outline"}
              disabled={
                busy ||
                reviewFirst ||
                (aiItem.level === null && usableSuggested === 0)
              }
              aria-label={`Dùng đề xuất cho ${criterion.title}`}
              onClick={() => {
                review.applyItems(proposal, [aiItem]);
              }}
            >
              Dùng đề xuất
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <LevelSegments
          criterion={criterion}
          level={value.level}
          cap={cap}
          capReason={capText(context, value.facts)}
          disabled={busy || !based}
          labelledBy={`${id}-title`}
          describedBy={`${id}-anchor`}
          onChange={(level) => {
            review.setLevel(criterion.key, level);
          }}
        />
        <small
          id={`${id}-anchor`}
          className="min-w-0 flex-[1_1_12rem] text-[0.8125rem] text-muted-foreground"
        >
          {!based
            ? citing
              ? "Bước 1: chọn bằng chứng trong CV. Bước 2: chọn mức 1–5."
              : "Đánh dấu ô xác nhận ở trên, rồi chọn mức."
            : anchor
              ? anchor.description
              : "Chưa đủ bằng chứng để chọn mức."}
        </small>
      </div>

      {(reviewFirst || citing) && (
        <div className="min-w-0">
          {reviewFirst ? (
            <small className="text-[0.8125rem] text-muted-foreground">
              Chưa có thông tin nào được xác nhận.
            </small>
          ) : (
            <FactChips
              context={context}
              title={criterion.title}
              cited={value.facts}
              disabled={busy}
              onChange={(facts) => {
                review.setFacts(criterion.key, facts);
              }}
            />
          )}
        </div>
      )}

      {based && cap < 5 && (
        <small className="text-[0.8125rem] font-medium text-warning">
          {capText(context, value.facts)}
        </small>
      )}
      {hint && (
        <small className="text-[0.8125rem] font-medium text-warning">
          {hint}
        </small>
      )}

      {overriding &&
        (showOverride ? (
          <div className="grid min-w-0 gap-1">
            <Label htmlFor={`${id}-override`}>
              Lý do khác đề xuất AI (không bắt buộc)
            </Label>
            <small className="text-[0.8125rem] text-muted-foreground">
              {appliedAi.level === null
                ? "AI đề xuất: Chưa rõ. Lịch sử ghi nhận bạn chọn mức khác."
                : `AI đề xuất: Mức ${String(appliedAi.level)}/5. Lịch sử ghi nhận bạn chọn mức khác.`}
            </small>
            <Textarea
              ref={overrideInput}
              id={`${id}-override`}
              rows={2}
              className="min-h-11 resize-y"
              value={review.overrideReasons[criterion.key] ?? ""}
              maxLength={context.reason_characters}
              disabled={busy}
              placeholder="Có thể bỏ trống"
              onChange={(event) => {
                review.setOverrideReason(criterion.key, event.target.value);
              }}
            />
          </div>
        ) : (
          <div>
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto min-h-0 px-0 py-1 text-[0.8125rem]"
              disabled={busy}
              onClick={() => {
                wantFocus.current = true;
                setOverrideOpen(true);
              }}
            >
              Ghi lý do khác AI (không bắt buộc)
            </Button>
          </div>
        ))}

      {aiItem && (
        <Accordion type="single" collapsible>
          <AccordionItem
            value="why"
            className="rounded-[var(--radius)] border-0 bg-[color-mix(in_oklab,var(--muted)_45%,var(--card))] shadow-none"
          >
            <AccordionTrigger className="min-h-11 px-3 py-2 text-[0.8125rem] text-muted-foreground">
              Giải thích của AI
            </AccordionTrigger>
            <AccordionContent className="px-3 py-2.5">
              <AiExplanation item={aiItem} ai={ai} />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
    </li>
  );
}
