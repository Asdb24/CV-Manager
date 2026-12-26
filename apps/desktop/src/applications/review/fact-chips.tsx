import { useContext, useEffect, useId, useRef, useState } from "react";
import { IconPlus, IconX } from "@tabler/icons-react";
import type { AssessmentContext } from "@cv/api-client/assessment";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@cv/ui/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import { CvPageTarget } from "../../documents/page-target";
import { neighbourAfterRemoval } from "../../focus";
import {
  EVIDENCE_PER_CRITERION_MAX,
  factText,
  kindLabel,
  type Fact,
} from "./draft";
import { useRedact } from "./blind-pane";

const ALL_KINDS = "all";

function matches(
  fact: Fact,
  shownText: string,
  query: string,
  kind: string,
): boolean {
  if (kind !== ALL_KINDS && (fact.kind ?? "") !== kind) return false;
  const words = query.normalize("NFC").trim().toLocaleLowerCase("vi-VN");
  return (
    words === "" ||
    shownText.normalize("NFC").toLocaleLowerCase("vi-VN").includes(words)
  );
}

/**
 * The facts a criterion cites, as chips that turn the CV to their page, and a picker that
 * filters the reviewed facts by text and kind. Without `onChange` the chips are read only.
 * `pool` is where cited ids resolve: the context's usable facts unless given, such as the
 * evidence a saved rating recorded.
 */
export function FactChips({
  context,
  title,
  cited,
  pool = context.facts,
  disabled,
  onChange,
}: {
  context: AssessmentContext;
  /** The criterion's title, for the names of the controls. */
  title: string;
  cited: string[];
  pool?: readonly Fact[];
  disabled: boolean;
  onChange?: (facts: string[]) => void;
}) {
  const redact = useRedact();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState(ALL_KINDS);
  const showCvPage = useContext(CvPageTarget);
  const searchId = useId();
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  const pickerButton = useRef<HTMLButtonElement>(null);
  // Set by a removal: the fact whose button gets focus next, null for the picker.
  const focusAfter = useRef<{ fact: string | null } | null>(null);
  const chosen = cited
    .map((id) => pool.find((fact) => fact.review_id === id))
    .filter((fact): fact is Fact => fact !== undefined);

  useEffect(() => {
    const next = focusAfter.current;
    if (next === null) return;
    focusAfter.current = null;
    const button =
      next.fact === null ? undefined : removeButtons.current.get(next.fact);
    (button ?? pickerButton.current)?.focus();
  }, [cited]);
  const kinds = Array.from(
    new Set(context.facts.map((fact) => fact.kind ?? "")),
  ).filter((value) => value !== "");
  const shown = context.facts.filter((fact) =>
    matches(fact, redact(factText(fact)), query, kind),
  );
  const atLimit = cited.length >= EVIDENCE_PER_CRITERION_MAX;

  function toggle(id: string, on: boolean) {
    if (on && (cited.includes(id) || atLimit)) return;
    onChange?.(on ? [...cited, id] : cited.filter((item) => item !== id));
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {chosen.length > 0 && (
        <ul
          className="m-0 contents list-none p-0"
          aria-label={`Bằng chứng của ${title}`}
        >
          {chosen.map((fact) => {
            const text = redact(factText(fact));
            return (
              <li
                key={fact.review_id}
                className="fact-chip inline-flex max-w-full min-w-0 items-center rounded-[var(--radius)] border border-border bg-muted ps-2.5 text-[0.8125rem] text-foreground"
                title={text}
              >
                {showCvPage && fact.page !== null ? (
                  <button
                    type="button"
                    className="fact-chip-text inline-flex min-h-11 min-w-0 max-w-[min(22rem,100%)] flex-auto cursor-pointer items-center border-0 bg-transparent px-0 py-1.5 text-start font-[inherit] text-inherit [overflow-wrap:normal] hover:underline focus-visible:rounded-[var(--radius-badge)] focus-visible:outline-[3px] focus-visible:outline-ring focus-visible:outline-offset-2"
                    aria-label={`Xem trang ${String(fact.page)} trong CV: ${text}`}
                    onClick={() => {
                      if (fact.page !== null)
                        showCvPage({
                          documentId: fact.document_id,
                          page: fact.page,
                          quote: fact.quote ?? undefined,
                        });
                    }}
                  >
                    <span className="fact-chip-label block min-w-0 truncate [overflow-wrap:normal]">
                      {text}
                    </span>
                  </button>
                ) : (
                  <span className="fact-chip-text inline-flex min-w-0 max-w-[min(22rem,100%)] flex-auto items-center [overflow-wrap:normal]">
                    <span className="fact-chip-label block min-w-0 truncate [overflow-wrap:normal]">
                      {text}
                    </span>
                  </span>
                )}
                {onChange && (
                  <Button
                    ref={(node) => {
                      if (node) removeButtons.current.set(fact.review_id, node);
                      else removeButtons.current.delete(fact.review_id);
                    }}
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Bỏ bằng chứng: ${text}`}
                    disabled={disabled}
                    onClick={() => {
                      focusAfter.current = {
                        fact: neighbourAfterRemoval(
                          chosen.map((item) => item.review_id),
                          fact.review_id,
                        ),
                      };
                      toggle(fact.review_id, false);
                    }}
                  >
                    <IconX aria-hidden="true" />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {onChange && (
        <Popover
          onOpenChange={(open) => {
            if (!open) {
              setQuery("");
              setKind(ALL_KINDS);
            }
          }}
        >
          <PopoverTrigger asChild>
            <Button
              ref={pickerButton}
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              aria-label={
                chosen.length > 0
                  ? `Thêm bằng chứng cho ${title}`
                  : `Chọn bằng chứng trong CV cho ${title}`
              }
            >
              <IconPlus aria-hidden="true" />
              {chosen.length > 0
                ? "Thêm bằng chứng"
                : "Chọn bằng chứng trong CV"}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            data-cv-screen=""
            aria-label={`Bằng chứng trong CV cho ${title}`}
          >
            <div className="flex gap-1.5">
              <label className="sr-only" htmlFor={searchId}>
                Tìm thông tin trong CV
              </label>
              <Input
                id={searchId}
                type="search"
                className="min-w-0 flex-auto"
                value={query}
                placeholder="Tìm thông tin trong CV"
                onChange={(event) => {
                  setQuery(event.target.value);
                }}
              />
              {kinds.length > 1 && (
                <Select value={kind} onValueChange={setKind}>
                  <SelectTrigger aria-label="Loại thông tin">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent data-cv-screen="" position="popper">
                    <SelectItem value={ALL_KINDS}>Mọi loại</SelectItem>
                    {kinds.map((value) => (
                      <SelectItem key={value} value={value}>
                        {kindLabel(value)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            {atLimit && (
              <p role="status" className="m-0 text-xs font-medium text-warning">
                Đã chọn tối đa {EVIDENCE_PER_CRITERION_MAX} bằng chứng cho tiêu
                chí này. Bỏ bớt để chọn mục khác.
              </p>
            )}
            {!atLimit && context.facts.length > EVIDENCE_PER_CRITERION_MAX && (
              <p className="m-0 text-xs text-muted-foreground tabular-nums">
                Đã chọn {cited.length}/{EVIDENCE_PER_CRITERION_MAX} bằng chứng.
              </p>
            )}
            {shown.length > 0 ? (
              <ul className="m-0 grid max-h-64 list-none gap-0.5 overflow-y-auto p-0">
                {shown.map((fact) => {
                  const selected = cited.includes(fact.review_id);
                  const blocked = disabled || (!selected && atLimit);
                  return (
                    <li key={fact.review_id}>
                      <label
                        className={
                          blocked
                            ? "flex min-h-11 cursor-not-allowed items-center gap-2 rounded-[var(--radius)] px-2 py-1.5 leading-[1.4] text-popover-foreground opacity-60"
                            : "flex min-h-11 cursor-pointer items-center gap-2 rounded-[var(--radius)] px-2 py-1.5 leading-[1.4] text-popover-foreground hover:bg-accent"
                        }
                      >
                        <Checkbox
                          className="mt-0.5"
                          checked={selected}
                          disabled={blocked}
                          onCheckedChange={(checked) => {
                            toggle(fact.review_id, checked === true);
                          }}
                        />
                        <span>{redact(factText(fact))}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="m-0 text-muted-foreground">
                Không có thông tin khớp bộ lọc.
              </p>
            )}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
