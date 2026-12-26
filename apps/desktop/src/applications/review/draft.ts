// Pure rules of the staff draft. Type imports only, so Node can run this file in tests.
import type {
  AiCriterionProposal,
  AiJob,
  AiProposal,
  AssessmentContext,
  RatingInput,
} from "@cv/api-client/assessment";
import type { FactView } from "../../documents/client";

/**
 * One criterion of the unsaved assessment. `facts` are cited fact review ids; `evidence`
 * is the attestation used only when the CV has no reviewed facts to cite (for example a
 * scanned image).
 */
export type DraftEntry = {
  level: number | null;
  evidence: boolean;
  facts: string[];
};
export type Draft = Record<string, DraftEntry>;
export type Fact = AssessmentContext["facts"][number];
export type Criterion = AssessmentContext["criteria"][number];

export const LEVELS = [1, 2, 3, 4, 5] as const;
export const EMPTY_ENTRY: DraftEntry = {
  level: null,
  evidence: false,
  facts: [],
};
/** Recorded for a level that differs from the AI proposal when no reason was typed. */
export const DEFAULT_OVERRIDE_REASON = "Nhân viên chọn mức khác đề xuất AI.";

/** Why an application's assessment cannot be scored yet, keyed by `unavailable_reason`. */
export const RUBRIC_UNAVAILABLE_MESSAGES: Record<string, string> = {
  RUBRIC_NOT_PINNED:
    "Hồ sơ chưa gắn bộ tiêu chí, chỉ chấm được sau khi vị trí đã duyệt bộ tiêu chí.",
  RUBRIC_NOT_APPROVED:
    "Bộ tiêu chí chưa được duyệt. Duyệt bộ tiêu chí của vị trí trước khi chấm.",
};

/** A newer AI run than the proposal shown exists (it failed or is still running). */
export function isProposalStale(
  proposal: Pick<AiProposal, "job_id"> | null,
  job: Pick<AiJob, "id"> | null,
): boolean {
  return proposal !== null && job !== null && proposal.job_id !== job.id;
}

/** Maximum reviewed CV facts a single criterion rating may cite; matches RatingInput. */
export const EVIDENCE_PER_CRITERION_MAX = 20;

export type FactKind = Exclude<
  FactView["assertion"]["kind"],
  "contact" | "private"
>;

/** Maximum characters accepted for a staff-corrected fact value. */
export const FACT_VALUE_MAX_CHARS = 2000;

export const FACT_KIND: Record<FactKind, string> = {
  skill: "Kỹ năng",
  quantity: "Thời lượng, con số",
  work_period: "Thời gian làm việc",
  education: "Học vấn",
  job_text: "Mô tả công việc",
};

function isFactKind(kind: string): kind is FactKind {
  return Object.hasOwn(FACT_KIND, kind);
}

export function kindLabel(kind: string | null): string {
  if (!kind) return "Thông tin";
  return isFactKind(kind) ? FACT_KIND[kind] : kind;
}

export function factText(fact: Fact): string {
  const kind = kindLabel(fact.kind) + (fact.alias ? ` ${fact.alias}` : "");
  const text = fact.value ?? fact.quote ?? "Không còn đoạn trích";
  return (
    `${kind}: ${text}` + (fact.page ? ` (trang ${String(fact.page)})` : "")
  );
}

/**
 * The name of a review button on one fact's line: the action, then which fact, so the same
 * three buttons on twenty lines are told apart. A long quote is cut at 60 characters.
 */
export function factActionLabel(
  action: string,
  kind: string,
  subject: string,
): string {
  const words = subject.trim().replace(/\s+/gu, " ");
  const short = words.length > 60 ? `${words.slice(0, 59).trimEnd()}…` : words;
  return `${action}: ${kind}${short ? ` ${short}` : ""}`;
}

/** The CV has facts to cite (reviewed or not): levels rest on them, never on attestation. */
export function citingFacts(context: AssessmentContext): boolean {
  return context.facts.length > 0 || context.reviewable_facts > 0;
}

/** The notice before scoring, numbered as the "Thông tin trong CV" tab lists the CV shown.
 * The context's `reviewable_facts` also counts older readings and other CV versions, so it
 * is never shown as a number; without the shown CV's count there is no number. */
export function unreviewedText(shownFacts: number | null): string {
  return shownFacts !== null && shownFacts > 0
    ? `CV có ${String(shownFacts)} thông tin chưa xem.`
    : "CV có thông tin chưa xem.";
}

/** A text without its case, as Python's `casefold` leaves it: a PDF's "ﬂ" is "fl", "ß" is "ss". */
function caseless(text: string): string {
  return text.toUpperCase().toLowerCase();
}

function normalized(text: string): string {
  return caseless(text.normalize("NFC")).trim().replace(/\s+/gu, " ");
}

/** What a fact says, whichever upload or line it was read from; mirrors the server's
 * `EvidenceFact.statement`. */
function statement(fact: Fact): string {
  const text = fact.value ?? fact.quote;
  return JSON.stringify([
    fact.kind,
    fact.alias,
    text === null ? fact.review_id : normalized(text),
  ]);
}

/** How many different things the cited facts say: a line repeated in the CV, or in another
 * upload of it, is one piece of evidence. */
function distinctFacts(context: AssessmentContext, cited: string[]): number {
  return new Set(
    cited.map((id) => {
      const fact = context.facts.find((f) => f.review_id === id);
      return fact ? statement(fact) : id;
    }),
  ).size;
}

/** Highest level the cited facts allow; mirrors the server rule in level_cap. */
export function levelCap(context: AssessmentContext, cited: string[]): number {
  if (cited.length === 0) return 5;
  const policy = context.evidence_policy;
  const levels = policy.levels_by_citations;
  const distinct = distinctFacts(context, cited);
  let cap = levels[Math.min(distinct, levels.length) - 1] ?? 5;
  if (!hasExperience(context, cited))
    cap = Math.min(cap, policy.skill_only_max_level);
  return cap;
}

/** At least one cited fact is of a kind that counts as experience. */
export function hasExperience(
  context: AssessmentContext,
  cited: string[],
): boolean {
  return cited.some((id) => {
    const kind = context.facts.find((f) => f.review_id === id)?.kind;
    return !!kind && context.evidence_policy.experience_kinds.includes(kind);
  });
}

/** Why the levels above the cap are closed, or null when every level is open. */
export function capText(
  context: AssessmentContext,
  cited: string[],
): string | null {
  const cap = levelCap(context, cited);
  if (cap >= LEVELS.length) return null;
  if (!hasExperience(context, cited))
    return `Mới có kỹ năng hoặc học vấn nên tối đa mức ${String(cap)}, thêm bằng chứng kinh nghiệm.`;
  const distinct = distinctFacts(context, cited);
  return distinct < cited.length
    ? `Chỉ có ${String(distinct)} bằng chứng không trùng nên tối đa mức ${String(cap)}, thêm bằng chứng khác.`
    : `Mới có ${String(distinct)} bằng chứng nên tối đa mức ${String(cap)}, thêm bằng chứng khác.`;
}

/** The entry rests on a basis: a cited fact, or the attestation when there is none to cite. */
export function isBased(citing: boolean, entry: DraftEntry): boolean {
  return citing ? entry.facts.length > 0 : entry.evidence;
}

/** Any criterion holds a chosen level without a basis (for example after unticking the box). */
export function hasUnbasedLevel(
  context: AssessmentContext,
  draft: Draft,
): boolean {
  const citing = citingFacts(context);
  return context.criteria.some((criterion) => {
    const entry = draft[criterion.key];
    return (
      entry !== undefined && entry.level !== null && !isBased(citing, entry)
    );
  });
}

/** The draft as the latest saved revision leaves it, with citations that are still usable. */
export function draftFrom(context: AssessmentContext): Draft {
  const latest = context.history[0];
  const usable = new Set(context.facts.map((f) => f.review_id));
  const citing = citingFacts(context);
  const attested =
    !citing && latest?.ratings.some((r) => r.evidence_confirmed) === true;
  return Object.fromEntries(
    context.criteria.map((criterion) => {
      const rated = latest?.ratings.find(
        (r) => r.criterion_key === criterion.key,
      );
      // Only citations that are still the current, non-rejected review carry over.
      const facts = (rated?.evidence ?? [])
        .map((f) => f.review_id)
        .filter((id) => usable.has(id));
      const evidence = citing ? (rated?.evidence_confirmed ?? false) : attested;
      const based = citing ? facts.length > 0 : evidence;
      return [
        criterion.key,
        // A level without a usable basis returns to Unknown; one above the cap is lowered.
        {
          level:
            based && rated?.level != null
              ? Math.min(rated.level, levelCap(context, facts))
              : null,
          evidence,
          facts,
        },
      ];
    }),
  );
}

/**
 * The draft after the context was read again (for example once facts were reviewed beside
 * the panel): unsaved levels stay, citations that are no longer usable are dropped, and a
 * cited level left without a citation returns to Unknown. When the CV has nothing to cite,
 * unsaved levels stay even if the attestation box is unticked.
 */
export function keepDraft(context: AssessmentContext, previous: Draft): Draft {
  const fresh = draftFrom(context);
  const usable = new Set(context.facts.map((f) => f.review_id));
  const citing = citingFacts(context);
  return Object.fromEntries(
    context.criteria.map((criterion) => {
      const before = previous[criterion.key];
      if (!before) return [criterion.key, fresh[criterion.key] ?? EMPTY_ENTRY];
      const facts = before.facts.filter((id) => usable.has(id));
      const level = !citing
        ? before.level
        : facts.length > 0 && before.level !== null
          ? Math.min(before.level, levelCap(context, facts))
          : null;
      return [
        criterion.key,
        {
          evidence: before.evidence,
          facts,
          level,
        },
      ];
    }),
  );
}

/** New citations: without one the rating is Unknown; fewer can lower the allowed level. */
export function withFacts(
  context: AssessmentContext,
  entry: DraftEntry,
  facts: string[],
): DraftEntry {
  const limited = Array.from(new Set(facts)).slice(
    0,
    EVIDENCE_PER_CRITERION_MAX,
  );
  return {
    ...entry,
    facts: limited,
    level:
      limited.length > 0 && entry.level !== null
        ? Math.min(entry.level, levelCap(context, limited))
        : null,
  };
}

/** The attestation changed; levels stay so unticking the box never erases unsaved work. */
export function withEvidence(entry: DraftEntry, evidence: boolean): DraftEntry {
  return { ...entry, evidence };
}

/** Whether the whole-CV attestation is checked (used when there are no facts to cite). */
export function isAttested(draft: Draft): boolean {
  return Object.values(draft).some((entry) => entry.evidence);
}

/** Applies the whole-CV attestation to every criterion of the rubric. */
export function withAllEvidence(
  context: AssessmentContext,
  draft: Draft,
  evidence: boolean,
): Draft {
  return Object.fromEntries(
    context.criteria.map((criterion) => [
      criterion.key,
      withEvidence(draft[criterion.key] ?? EMPTY_ENTRY, evidence),
    ]),
  );
}

function quoteMatchesFact(quoteText: string, factQuote: string): boolean {
  const a = normalized(quoteText);
  const b = normalized(factQuote);
  if (!a || !b) return false;
  const needle = a.length <= b.length ? a : b;
  const haystack = a.length <= b.length ? b : a;
  if (needle.length > 5) return haystack.includes(needle);
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const lead = /^[\p{L}\p{N}\p{M}]/u.test(needle)
    ? "(?<![\\p{L}\\p{N}\\p{M}])"
    : "";
  const trail = /[\p{L}\p{N}\p{M}]$/u.test(needle)
    ? "(?![\\p{L}\\p{N}\\p{M}+#])"
    : "(?![\\p{L}\\p{N}\\p{M}])";
  return new RegExp(`${lead}${escaped}${trail}`, "u").test(haystack);
}

/**
 * Usable fact review ids suggested by an AI criterion proposal: stored ids first, or
 * facts on the same CV upload and page whose original quote matches an AI quote.
 */
export function suggestedFacts(
  context: AssessmentContext,
  item: Pick<AiCriterionProposal, "suggested_review_ids"> & {
    quotes?: AiCriterionProposal["quotes"] | undefined;
  },
  documentId?: string | null,
): string[] {
  const usable = new Set(context.facts.map((fact) => fact.review_id));
  const stored = item.suggested_review_ids.filter((id) => usable.has(id));
  if (stored.length > 0) return Array.from(new Set(stored));
  if (!documentId) return [];
  const quotes = item.quotes ?? [];
  if (quotes.length === 0) return [];
  const matched = context.facts.filter((fact) => {
    if (
      fact.document_id !== documentId ||
      fact.page === null ||
      fact.quote === null
    )
      return false;
    const factPage = fact.page;
    const factQuote = fact.quote;
    return quotes.some(
      (quote) =>
        quote.page === factPage && quoteMatchesFact(quote.text, factQuote),
    );
  });
  return Array.from(new Set(matched.map((fact) => fact.review_id)));
}

/**
 * Applies AI suggestions to the draft. A level needs a basis: suggested facts that are still
 * usable are cited, the level is lowered to the cap, and a hint says why when it was.
 */
export function applyProposal(
  context: AssessmentContext,
  draft: Draft,
  hints: Record<string, string>,
  items: AiCriterionProposal[],
  documentId?: string | null,
): { draft: Draft; hints: Record<string, string> } {
  const citing = citingFacts(context);
  const nextHints = new Map(Object.entries(hints));
  if (!citing) {
    const nextDraft: Draft = { ...draft };
    for (const item of items) {
      const key = item.criterion_key;
      const current = nextDraft[key] ?? EMPTY_ENTRY;
      nextHints.delete(key);
      if (item.level === null) {
        nextDraft[key] = { ...current, level: null };
      } else if (current.evidence) {
        nextDraft[key] = { ...current, level: item.level };
      } else {
        nextHints.set(
          key,
          `AI đề xuất mức ${String(item.level)}/5. Đánh dấu ô xác nhận ở trên để dùng.`,
        );
      }
    }
    return { draft: nextDraft, hints: Object.fromEntries(nextHints) };
  }
  const nextDraft: Draft = { ...draft };
  for (const item of items) {
    const key = item.criterion_key;
    const current = nextDraft[key] ?? EMPTY_ENTRY;
    nextHints.delete(key);
    const suggested = suggestedFacts(context, item, documentId);
    const merged =
      suggested.length > 0
        ? Array.from(new Set([...current.facts, ...suggested]))
        : current.facts;
    const facts = merged.slice(0, EVIDENCE_PER_CRITERION_MAX);
    if (item.level === null) {
      nextDraft[key] = { ...current, facts, level: null };
    } else if (facts.length > 0) {
      const allowed = levelCap(context, facts);
      const capped = Math.min(item.level, allowed);
      nextDraft[key] = { ...current, facts, level: capped };
      if (capped < item.level)
        nextHints.set(
          key,
          `AI đề xuất mức ${String(item.level)}/5, thêm bằng chứng để vượt mức ${String(allowed)}.`,
        );
    } else {
      nextDraft[key] = { ...current, facts, level: null };
      nextHints.set(
        key,
        `AI đề xuất mức ${String(item.level)}/5, chọn bằng chứng trong CV để dùng.`,
      );
    }
  }
  return { draft: nextDraft, hints: Object.fromEntries(nextHints) };
}

/** The AI suggestion for a criterion of the applied proposal, when one is applied. */
export function appliedItem(
  proposal: AiProposal | null,
  key: string,
): AiCriterionProposal | undefined {
  return proposal?.criteria.find((item) => item.criterion_key === key);
}

/** A level that differs from the applied AI suggestion is recorded as an override. */
export function overridden(
  proposal: AiProposal | null,
  key: string,
  level: number | null,
): boolean {
  const item = appliedItem(proposal, key);
  return item !== undefined && level !== item.level;
}

/**
 * The reason recorded for an override. Typing one per criterion is optional: an empty one
 * takes the revision reason, or else a plain statement that staff chose another level.
 */
export function overrideNote(
  typed: string | undefined,
  revisionReason: string,
): string {
  return typed?.trim() || revisionReason.trim() || DEFAULT_OVERRIDE_REASON;
}

/** The ratings sent on save, one per criterion of the pinned rubric. */
export function ratingsFor(
  context: AssessmentContext,
  draft: Draft,
  proposal: AiProposal | null,
  overrideReasons: Record<string, string>,
  revisionReason: string,
): RatingInput[] {
  const citing = citingFacts(context);
  return context.criteria.map((criterion) => {
    const value = draft[criterion.key];
    const facts = citing ? (value?.facts ?? []) : [];
    const level = value?.level ?? null;
    return {
      criterion_key: criterion.key,
      level,
      evidence_confirmed: citing
        ? facts.length > 0
        : (value?.evidence ?? false),
      evidence: facts,
      override_reason: overridden(proposal, criterion.key, level)
        ? overrideNote(overrideReasons[criterion.key], revisionReason)
        : null,
    };
  });
}

/** The draft differs from what the latest saved revision gives. */
export function draftChanged(
  context: AssessmentContext,
  draft: Draft,
): boolean {
  const saved = draftFrom(context);
  const citing = citingFacts(context);
  return context.criteria.some((criterion) => {
    const a = draft[criterion.key] ?? EMPTY_ENTRY;
    const b = saved[criterion.key] ?? EMPTY_ENTRY;
    if (a.level !== b.level) return true;
    if (!citing) return a.evidence !== b.evidence;
    return (
      a.facts.length !== b.facts.length ||
      a.facts.some((id) => !b.facts.includes(id))
    );
  });
}

/** A decimal weight as an exact fraction over a power of ten; null when it is not one. */
export function parseDecimal(
  text: string,
): { value: bigint; scale: bigint } | null {
  const match = /^(\d+)(?:\.(\d+))?$/u.exec(text.trim());
  if (!match) return null;
  const fraction = match[2] ?? "";
  return {
    value: BigInt((match[1] ?? "0") + fraction),
    scale: 10n ** BigInt(fraction.length),
  };
}

/**
 * What the server would compute for this draft, for display before saving only: Σ(weight ×
 * level) ÷ Σ weight over criteria with a positive weight, rounded half up once to two
 * decimals. A weighted Unknown gives no total (Unknown is never 0). The saved revision
 * always shows the server's own total.
 */
export function totalPreview(
  context: AssessmentContext,
  draft: Draft,
): string | null {
  let numerator = 0n;
  let denominator = 0n;
  const weights = context.criteria.map((criterion) =>
    parseDecimal(criterion.weight),
  );
  if (weights.some((weight) => weight === null)) return null;
  const scale = weights.reduce(
    (max, w) => (w && w.scale > max ? w.scale : max),
    1n,
  );
  for (const [index, criterion] of context.criteria.entries()) {
    const weight = weights[index];
    if (!weight || weight.value === 0n) continue;
    const scaled = (weight.value * scale) / weight.scale;
    const level = draft[criterion.key]?.level ?? null;
    if (level === null) return null;
    numerator += scaled * BigInt(level);
    denominator += scaled;
  }
  if (denominator === 0n) return null;
  const hundredths = (numerator * 200n + denominator) / (2n * denominator);
  return `${String(hundredths / 100n)}.${String(hundredths % 100n).padStart(2, "0")}`;
}

/** Shown when a saved assessment has weighted Unknown so there is no total. */
export const TOTAL_UNAVAILABLE_LABEL = "Chưa đủ thông tin để tính tổng";

/** "3,40 / 5" for a server total string such as "3.40"; null stays null. */
export function totalLabel(total: string | null): string | null {
  return total === null ? null : `${total.replace(".", ",")} / 5`;
}
