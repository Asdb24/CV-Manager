import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconBan, IconCheck, IconPencil } from "@tabler/icons-react";
import { cn } from "@cv/ui/lib/utils";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import { Textarea } from "@cv/ui/components/ui/textarea";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@cv/ui/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@cv/ui/components/ui/tooltip";
import type { FactView } from "../../documents/client";
import {
  confirmAllLabel,
  DECISION,
  months,
  type PdfFactsState,
} from "../../documents/facts";
import { focusLost, neighbourAfterRemoval } from "../../focus";
import { formatTimestamp } from "../../format";
import { LevelHeading, type HeadingLevel } from "../../heading-level";
import { useBlindScoring, useRedact } from "./blind-pane";
import { SHOW_NAMES_LABEL } from "../blind";
import { FACT_VALUE_MAX_CHARS, factActionLabel, kindLabel } from "./draft";

type Decision = "confirmed" | "corrected" | "rejected";

const ACTIONS: { decision: Decision; label: string; icon: ReactNode }[] = [
  {
    decision: "confirmed",
    label: "Đúng",
    icon: <IconCheck aria-hidden="true" />,
  },
  {
    decision: "corrected",
    label: "Sửa",
    icon: <IconPencil aria-hidden="true" />,
  },
  {
    decision: "rejected",
    label: "Bỏ",
    icon: <IconBan aria-hidden="true" />,
  },
];

const ALL_KINDS = "all";

function stateLead(fact: FactView): string {
  const latest = fact.history[0];
  if (!latest) return "Chưa xem";
  return `${DECISION[latest.decision] ?? latest.decision}${
    latest.value ? `: ${latest.value}` : ""
  } · ${latest.actor_login_name ?? "Tài khoản đã xóa"} · `;
}

/**
 * The CV's extracted items, one line each, beside the CV they come from. Staff confirm,
 * correct or reject each one, or confirm every unreviewed item in one click.
 */
export function FactsTab({
  facts,
  canWrite,
  goTo,
  headingLevel,
}: {
  facts: PdfFactsState;
  canWrite: boolean;
  /** Opens the cited page; `quote` is the item's text in the CV. */
  goTo: (page: number, quote?: string) => void;
  headingLevel: HeadingLevel;
}) {
  const blindOn = useBlindScoring();
  const redact = useRedact();
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [kind, setKind] = useState(ALL_KINDS);
  const { list, busy, draft } = facts;
  // Focus is kept on this tab while items are reviewed: a decision button stays focusable
  // while it saves, the correction form takes focus and gives it back to its "Sửa", and a
  // line the filter takes away hands focus to the line after it.
  const lines = useRef(new Map<number, HTMLLIElement>());
  const editButtons = useRef(new Map<number, HTMLButtonElement>());
  const valueInput = useRef<HTMLInputElement>(null);
  const progressLine = useRef<HTMLParagraphElement>(null);
  const settle = useRef<{ item: number; next: number | null } | null>(null);
  useEffect(() => {
    const wanted = settle.current;
    if (wanted === null || busy) return;
    if (!focusLost(document.activeElement, document.body)) {
      if (draft?.item !== wanted.item) settle.current = null;
      return;
    }
    if (draft?.item === wanted.item) {
      valueInput.current?.focus();
      return;
    }
    settle.current = null;
    const targetElement =
      editButtons.current.get(wanted.item) ??
      lines.current.get(wanted.item) ??
      (wanted.next === null ? undefined : lines.current.get(wanted.next)) ??
      progressLine.current;
    targetElement?.focus();
  }, [busy, draft, list]);

  const heading = (
    <LevelHeading
      level={headingLevel}
      className="pdf-facts-title m-0 text-base font-bold text-foreground"
    >
      Thông tin trong CV
    </LevelHeading>
  );

  if (facts.reading)
    return (
      <aside
        className="pdf-facts grid min-w-0 grid-cols-1! gap-2.5"
        aria-label="Thông tin trong CV"
      >
        {heading}
        <p role="status" className="m-0 text-sm text-muted-foreground">
          Đang đọc CV…
        </p>
      </aside>
    );

  if (facts.missing)
    return (
      <aside
        className="pdf-facts grid min-w-0 grid-cols-1! gap-2.5"
        aria-label="Thông tin trong CV"
      >
        {heading}
        <p className="m-0 text-sm text-muted-foreground">
          CV này chưa được đọc.
        </p>
        {canWrite && (
          <div>
            <Button
              disabled={busy}
              onClick={() => {
                void facts.extract();
              }}
            >
              {busy ? "Đang đọc CV…" : "Đọc CV"}
            </Button>
          </div>
        )}
        {facts.message && (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
          >
            {facts.message}
          </p>
        )}
      </aside>
    );
  if (!list)
    return (
      <aside
        className="pdf-facts grid min-w-0 grid-cols-1! gap-2.5"
        aria-label="Thông tin trong CV"
      >
        {heading}
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {facts.message || "Đang đọc thông tin trong CV…"}
        </p>
      </aside>
    );

  const open = facts.unreviewed;
  const reviewed = list.facts.length - open.length;
  const kinds: string[] = Array.from(
    new Set(list.facts.map((f) => f.assertion.kind)),
  );
  const activeKind =
    kind === ALL_KINDS || kinds.includes(kind) ? kind : ALL_KINDS;
  const shown = list.facts.filter(
    (fact) =>
      (!onlyOpen || fact.history.length === 0) &&
      (activeKind === ALL_KINDS || fact.assertion.kind === activeKind),
  );

  return (
    <aside
      className="pdf-facts grid min-w-0 grid-cols-1! gap-2.5"
      aria-label="Thông tin trong CV"
    >
      {heading}
      <p
        ref={progressLine}
        tabIndex={-1}
        className="pdf-facts-progress m-0 text-[0.8125rem] text-muted-foreground focus-visible:rounded-[var(--radius)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {list.facts.length > 0 && open.length === 0 ? "✓ " : ""}
        Đây là những gì máy đọc được từ CV. Bạn chỉ cần xem máy đọc có đúng CV
        không. Đã xem {reviewed}/{list.facts.length}. Thông tin liên hệ và thông
        tin riêng tư không hiện ở đây và không được dùng để chấm.
      </p>
      {list.facts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            size="sm"
            aria-label="Lọc theo trạng thái xem"
            value={onlyOpen ? "open" : "all"}
            onValueChange={(value) => {
              if (value) setOnlyOpen(value === "open");
            }}
          >
            <ToggleGroupItem value="all">Tất cả</ToggleGroupItem>
            <ToggleGroupItem value="open">
              Chưa xem ({open.length})
            </ToggleGroupItem>
          </ToggleGroup>
          {kinds.length > 1 && (
            <Select value={activeKind} onValueChange={setKind}>
              <SelectTrigger
                size="sm"
                className="w-auto min-w-[9rem]"
                aria-label="Loại thông tin"
              >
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
          {canWrite && facts.confirmable.length > 0 && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                settle.current = null;
                progressLine.current?.focus();
                void facts.confirmAll();
              }}
            >
              {confirmAllLabel(facts)}
            </Button>
          )}
        </div>
      )}
      {!list.facts.length && (
        <p className="m-0 text-sm text-muted-foreground">
          Chưa tìm thấy kỹ năng, kinh nghiệm hay học vấn nào trong phần chữ đọc
          được của CV. Nếu CV có chữ đọc được, AI vẫn đọc phần chữ đó khi đề
          xuất; bạn cũng có thể chấm tay ở tab Chấm điểm.
        </p>
      )}
      {facts.message && (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
        >
          {facts.message}
        </p>
      )}
      {list.facts.length > 0 && shown.length === 0 && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground">
          Không có thông tin khớp bộ lọc.
        </p>
      )}
      <ol className="m-0 grid min-w-0 list-none grid-cols-1 border-t border-border p-0">
        {shown.map((fact) => {
          const latest = fact.history[0];
          const a = fact.assertion;
          // A correction starts from the item's own words, and saving it with the hidden name
          // replaced would lose them: such an item is corrected with blind scoring off.
          const current = latest?.value ?? a.quote;
          const namesCandidate =
            blindOn &&
            redact(current).normalize("NFC") !== current.normalize("NFC");
          const editing = draft?.item === fact.item && !namesCandidate;
          const lead = redact(stateLead(fact));
          const kindText = kindLabel(a.kind);
          const next = () =>
            neighbourAfterRemoval(
              shown.map((item) => item.item),
              fact.item,
            );
          return (
            <li
              key={fact.item}
              className="grid min-w-0 grid-cols-1 gap-0.5 border-b border-border py-2 focus-visible:rounded-[var(--radius)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
              data-reviewed={latest ? latest.decision : "open"}
              tabIndex={-1}
              ref={(line) => {
                if (line) lines.current.set(fact.item, line);
                else lines.current.delete(fact.item);
              }}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="max-w-full flex-none truncate text-[0.8125rem] text-muted-foreground">
                  {kindText}
                  {a.alias ? ` · ${a.alias}` : ""}
                  {months(a) ? ` · ${months(a)}` : ""}
                </span>
                <q
                  className="min-w-[6rem] flex-1 truncate text-foreground [overflow-wrap:normal]"
                  title={redact(a.quote)}
                >
                  {redact(a.quote)}
                </q>
                <Button
                  variant="link"
                  size="xs"
                  onClick={() => {
                    goTo(a.locator.page, a.quote);
                  }}
                >
                  Trang {a.locator.page}
                </Button>
                {canWrite && !editing && (
                  <span className="ms-auto flex flex-none gap-1">
                    {ACTIONS.map(({ decision, label, icon }) => {
                      const chosen = latest?.decision === decision;
                      const unavailable =
                        busy ||
                        (decision === "corrected" ? namesCandidate : chosen);
                      const button = (
                        <Button
                          key={decision}
                          size="xs"
                          variant="outline"
                          aria-label={factActionLabel(
                            label,
                            kindText,
                            redact(a.alias ?? a.quote),
                          )}
                          aria-pressed={chosen}
                          className={cn(
                            "aria-disabled:pointer-events-auto aria-disabled:cursor-not-allowed",
                            chosen &&
                              "pdf-fact-chosen border-primary bg-accent font-semibold text-foreground aria-disabled:opacity-100",
                          )}
                          aria-disabled={unavailable || undefined}
                          ref={
                            decision === "corrected"
                              ? (el) => {
                                  if (el)
                                    editButtons.current.set(fact.item, el);
                                  else editButtons.current.delete(fact.item);
                                }
                              : undefined
                          }
                          onClick={() => {
                            if (unavailable) return;
                            settle.current = {
                              item: fact.item,
                              next: next(),
                            };
                            if (decision !== "corrected")
                              void facts.submit(fact, decision);
                            else facts.startCorrection(fact);
                          }}
                        >
                          {icon}
                          {label}
                        </Button>
                      );
                      if (decision === "corrected" && namesCandidate) {
                        return (
                          <Tooltip key={decision}>
                            <TooltipTrigger asChild>{button}</TooltipTrigger>
                            <TooltipContent data-cv-screen="">
                              Thông tin này có tên ứng viên: bấm{" "}
                              {SHOW_NAMES_LABEL} để sửa
                            </TooltipContent>
                          </Tooltip>
                        );
                      }
                      return button;
                    })}
                  </span>
                )}
              </div>
              <p
                className={
                  latest
                    ? "m-0 text-[0.8125rem] text-muted-foreground"
                    : "m-0 text-[0.8125rem] font-semibold text-foreground"
                }
              >
                {latest ? (
                  <>
                    {"✓ "}
                    {lead}
                    <time
                      dateTime={latest.created_at}
                      title={latest.created_at}
                    >
                      {formatTimestamp(latest.created_at)}
                    </time>
                  </>
                ) : (
                  lead
                )}
                {a.polarity !== "asserted" &&
                  (a.polarity === "negated"
                    ? " · CV nói không có điều này."
                    : " · Câu trong CV chưa rõ nghĩa.")}
                {latest?.note ? ` · Ghi chú: ${redact(latest.note)}` : ""}
              </p>
              {canWrite && editing && (
                <div className="pdf-fact-form mt-2 grid gap-2.5 rounded-[var(--radius)] border border-border bg-muted/45 p-3">
                  <label className="grid gap-1 text-sm font-medium text-foreground">
                    Giá trị đúng
                    <Input
                      ref={valueInput}
                      autoFocus
                      value={facts.value}
                      maxLength={FACT_VALUE_MAX_CHARS}
                      onChange={(event) => {
                        facts.setValue(event.target.value);
                      }}
                    />
                  </label>
                  {fact.history.length > 0 && (
                    <label className="grid gap-1 text-sm font-medium text-foreground">
                      Ghi chú (không bắt buộc)
                      <Textarea
                        rows={2}
                        value={facts.note}
                        onChange={(event) => {
                          facts.setNote(event.target.value);
                        }}
                      />
                    </label>
                  )}
                  <div className="pdf-fact-actions flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={busy || !facts.value.trim()}
                      onClick={() => {
                        void facts.submit(fact, "corrected", {
                          note: facts.note,
                          value: facts.value,
                        });
                      }}
                    >
                      Lưu
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={facts.cancel}
                    >
                      Hủy
                    </Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
