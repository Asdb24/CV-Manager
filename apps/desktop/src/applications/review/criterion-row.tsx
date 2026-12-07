import { useId } from "react";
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
} from "@cv/ui/reference/components/ui/accordion";
import { Badge } from "@cv/ui/reference/components/ui/badge";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Checkbox } from "@cv/ui/reference/components/ui/checkbox";
import { Textarea } from "@cv/ui/reference/components/ui/textarea";
import {
  appliedItem,
  capText,
  EMPTY_ENTRY,
  isBased,
  levelCap,
  type Criterion,
} from "./draft";
import { FactChips } from "./fact-chips";
import { LevelSegments } from "./level-segments";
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

/** The mandatory rule of a criterion in words, or null when it has none. */
export function mandatoryText(criterion: Criterion) {
  if (!criterion.mandatory) return null;
  return criterion.mandatory.kind === "minimum_level"
    ? "Bắt buộc tối thiểu mức " + String(criterion.mandatory.level)
    : "Bắt buộc có căn cứ trong CV";
}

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
    <div className="criterion-explanation">
      <p className="criterion-explanation-status">
        <Badge
          variant={
            item.status === "MATCH"
              ? "default"
              : item.status === "PARTIAL"
                ? "secondary"
                : "outline"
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
        <ul className="ai-keyword-list" aria-label="Từ khóa mô tả công việc">
          {item.jd_keywords.map((keyword, index) => (
            <li key={`${String(index)}-${keyword}`}>
              <Badge variant="outline">{keyword}</Badge>
            </li>
          ))}
        </ul>
      )}
      {item.quotes.length > 0 && (
        <ul className="ai-quote-list">
          {item.quotes.map((quote, index) => (
            <li
              key={`${String(quote.page)}-${String(quote.start)}-${String(index)}`}
              className="ai-quote-item"
            >
              <blockquote className="ai-quote-text">
                {redact(quote.text)}
              </blockquote>
              <div className="ai-quote-meta">
                <Badge variant="secondary">
                  {QUOTE_KIND_LABELS[quote.kind]}
                </Badge>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  disabled={ai.quotes.opening || sourceUnavailable}
                  aria-label={
                    ai.quotes.inline
                      ? `Xem trang ${String(quote.page)} trong CV`
                      : `Mở PDF tại trang ${String(quote.page)}`
                  }
                  onClick={() => {
                    ai.quotes.open(quote.page, quote.text);
                  }}
                >
                  {ai.quotes.inline ? "Xem trang" : "Trang"} {quote.page}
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
}: {
  context: AssessmentContext;
  criterion: Criterion;
  review: AssessmentDraft;
  ai: AiProposalState;
  editable: boolean;
  /** The CV has facts to review but none is confirmed yet. */
  reviewFirst: boolean;
}) {
  const id = useId();
  const citing = context.facts.length > 0 || context.reviewable_facts > 0;
  const value = review.draft[criterion.key] ?? EMPTY_ENTRY;
  const based = isBased(citing, value);
  const cap = levelCap(context, value.facts);
  const anchor = criterion.levels.find((l) => l.level === value.level);
  const busy = !editable || review.saving;
  const mandatory = mandatoryText(criterion);
  const hint = review.hints[criterion.key];

  // The proposal shown now, which may be newer than the one applied to the draft.
  const proposal = ai.proposal;
  const aiItem = proposal?.criteria.find(
    (item) => item.criterion_key === criterion.key,
  );
  const usableSuggested =
    aiItem?.suggested_review_ids.filter((reviewId) =>
      context.facts.some((fact) => fact.review_id === reviewId),
    ).length ?? 0;
  const applied =
    proposal !== null &&
    review.appliedProposal?.id === proposal.id &&
    review.appliedCriteria.has(criterion.key);

  // The override is measured against the applied proposal, the one the save records.
  const appliedAi = appliedItem(review.appliedProposal, criterion.key);
  const overriding = appliedAi !== undefined && value.level !== appliedAi.level;

  return (
    <li className="criterion-row" aria-labelledby={`${id}-title`}>
      <div className="criterion-head">
        <div className="criterion-name">
          <span id={`${id}-title`} className="criterion-title">
            {criterion.title}
          </span>
          <span className="criterion-meta">
            Trọng số {criterion.weight.replace(".", ",")}%
            {mandatory ? ` · ${mandatory}` : ""}
          </span>
        </div>
        {proposal !== null && aiItem && ai.rubricReady && (
          <div className="criterion-ai">
            <Badge variant="outline" className="criterion-ai-level">
              AI:{" "}
              {aiItem.level === null
                ? "Chưa rõ"
                : `Mức ${String(aiItem.level)}`}
            </Badge>
            <Button
              type="button"
              size="xs"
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

      <div className="criterion-level">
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
        <small id={`${id}-anchor`} className="criterion-anchor">
          {!based
            ? citing
              ? "Chọn dữ kiện làm căn cứ để chọn mức."
              : "Xác nhận căn cứ trong CV để chọn mức."
            : anchor
              ? anchor.description
              : "Chưa đủ căn cứ để chọn mức."}
        </small>
      </div>

      <div className="criterion-basis">
        {reviewFirst ? (
          <small className="criterion-anchor">Chưa có dữ kiện đã duyệt.</small>
        ) : citing ? (
          <FactChips
            context={context}
            title={criterion.title}
            cited={value.facts}
            disabled={busy}
            onChange={(facts) => {
              review.setFacts(criterion.key, facts);
            }}
          />
        ) : (
          <label className="criterion-check">
            <Checkbox
              checked={value.evidence}
              disabled={busy}
              onCheckedChange={(checked) => {
                review.setEvidence(criterion.key, checked === true);
              }}
            />
            Có trong CV (tự xác nhận)
          </label>
        )}
      </div>

      {based && cap < 5 && (
        <small className="criterion-cap">{capText(context, value.facts)}</small>
      )}
      {hint && <small className="criterion-cap">{hint}</small>}

      {overriding && (
        <div className="criterion-override">
          <label htmlFor={`${id}-override`}>
            Lý do khác đề xuất AI (không bắt buộc)
          </label>
          <small className="criterion-anchor">
            {appliedAi.level === null
              ? "AI đề xuất: Chưa rõ. Lịch sử ghi nhận bạn chọn mức khác."
              : `AI đề xuất: Mức ${String(appliedAi.level)}/5. Lịch sử ghi nhận bạn chọn mức khác.`}
          </small>
          <Textarea
            id={`${id}-override`}
            rows={2}
            value={review.overrideReasons[criterion.key] ?? ""}
            maxLength={context.reason_characters}
            disabled={busy}
            placeholder="Có thể bỏ trống"
            onChange={(event) => {
              review.setOverrideReason(criterion.key, event.target.value);
            }}
          />
        </div>
      )}

      {aiItem && (
        <Accordion type="single" collapsible className="criterion-why">
          <AccordionItem value="why">
            <AccordionTrigger>Giải thích của AI</AccordionTrigger>
            <AccordionContent>
              <AiExplanation item={aiItem} ai={ai} />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
    </li>
  );
}
