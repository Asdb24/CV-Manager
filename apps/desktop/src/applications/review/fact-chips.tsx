import { useContext, useId, useState } from "react";
import { IconPlus, IconX } from "@tabler/icons-react";
import type { AssessmentContext } from "@cv/api-client/assessment";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Checkbox } from "@cv/ui/reference/components/ui/checkbox";
import { Input } from "@cv/ui/reference/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@cv/ui/reference/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/reference/components/ui/select";
import { CvPageTarget } from "../../documents/page-target";
import { factText, kindLabel, type Fact } from "./draft";
import { useRedact } from "./blind-pane";

const ALL_KINDS = "all";

function matches(fact: Fact, query: string, kind: string): boolean {
  if (kind !== ALL_KINDS && (fact.kind ?? "") !== kind) return false;
  const words = query.trim().toLocaleLowerCase("vi-VN");
  return (
    words === "" || factText(fact).toLocaleLowerCase("vi-VN").includes(words)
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
  const chosen = cited
    .map((id) => pool.find((fact) => fact.review_id === id))
    .filter((fact): fact is Fact => fact !== undefined);
  const kinds = Array.from(
    new Set(context.facts.map((fact) => fact.kind ?? "")),
  ).filter((value) => value !== "");
  const shown = context.facts.filter((fact) => matches(fact, query, kind));

  function toggle(id: string, on: boolean) {
    onChange?.(on ? [...cited, id] : cited.filter((item) => item !== id));
  }

  return (
    <div className="fact-chips">
      {chosen.length > 0 && (
        <ul className="fact-chip-list" aria-label={`Căn cứ của ${title}`}>
          {chosen.map((fact) => {
            const text = redact(factText(fact));
            return (
              <li key={fact.review_id} className="fact-chip" title={text}>
                {showCvPage && fact.page !== null ? (
                  <button
                    type="button"
                    className="fact-chip-text"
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
                    {text}
                  </button>
                ) : (
                  <span className="fact-chip-text">{text}</span>
                )}
                {onChange && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Bỏ căn cứ: ${text}`}
                    disabled={disabled}
                    onClick={() => {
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
              type="button"
              variant="outline"
              size="xs"
              disabled={disabled}
              aria-label={`Chọn dữ kiện làm căn cứ cho ${title}`}
            >
              <IconPlus aria-hidden="true" />
              {chosen.length > 0 ? "Thêm căn cứ" : "Chọn dữ kiện làm căn cứ"}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            className="fact-picker"
            aria-label={`Dữ kiện làm căn cứ cho ${title}`}
          >
            <div className="fact-picker-filters">
              <label className="sr-only" htmlFor={searchId}>
                Tìm dữ kiện
              </label>
              <Input
                id={searchId}
                type="search"
                value={query}
                placeholder="Tìm dữ kiện"
                onChange={(event) => {
                  setQuery(event.target.value);
                }}
              />
              {kinds.length > 1 && (
                <Select value={kind} onValueChange={setKind}>
                  <SelectTrigger size="sm" aria-label="Loại dữ kiện">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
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
            {shown.length > 0 ? (
              <ul className="fact-picker-list">
                {shown.map((fact) => (
                  <li key={fact.review_id}>
                    <label className="fact-picker-item">
                      <Checkbox
                        checked={cited.includes(fact.review_id)}
                        onCheckedChange={(checked) => {
                          toggle(fact.review_id, checked === true);
                        }}
                      />
                      <span>{redact(factText(fact))}</span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="fact-picker-empty">Không có dữ kiện khớp bộ lọc.</p>
            )}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
