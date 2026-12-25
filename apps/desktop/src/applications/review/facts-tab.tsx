import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconBan, IconCheck, IconPencil } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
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
import type { FactView, PdfTarget } from "../../documents/client";
import { DECISION, months, usePdfFacts } from "../../documents/facts";
import { focusLost, neighbourAfterRemoval } from "../../focus";
import { formatTimestamp } from "../../format";
import { LevelHeading, type HeadingLevel } from "../../heading-level";
import { useBlindScoring, useRedact } from "./blind-pane";
import { FACT_VALUE_MAX_CHARS, factActionLabel, kindLabel } from "./draft";

type Decision = "confirmed" | "corrected" | "rejected";

const ACTIONS: { decision: Decision; label: string; icon: ReactNode }[] = [
  { decision: "confirmed", label: "Xác nhận", icon: <IconCheck /> },
  { decision: "corrected", label: "Sửa", icon: <IconPencil /> },
  { decision: "rejected", label: "Loại", icon: <IconBan /> },
];

const ALL_KINDS = "all";

function stateLead(fact: FactView): string {
  const latest = fact.history[0];
  if (!latest) return "Chưa duyệt";
  return `${DECISION[latest.decision] ?? latest.decision}${
    latest.value ? `: ${latest.value}` : ""
  } · ${latest.actor_login_name ?? "Tài khoản đã xóa"} · `;
}

/**
 * The CV's extracted facts, one line each, beside the CV they come from. Staff confirm,
 * correct or reject each one, or confirm every fact not reviewed yet in one click.
 */
export function FactsTab({
  session,
  target,
  documentId,
  canWrite,
  goTo,
  onChanged,
  headingLevel,
}: {
  session: MemorySessionState;
  target: PdfTarget;
  documentId: string;
  canWrite: boolean;
  /** Opens the cited page; `quote` is the fact's text in the CV. */
  goTo: (page: number, quote?: string) => void;
  onChanged: () => void;
  headingLevel: HeadingLevel;
}) {
  const blindOn = useBlindScoring();
  const redact = useRedact();
  const facts = usePdfFacts({ session, target, documentId, onChanged });
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [kind, setKind] = useState(ALL_KINDS);
  const { list, busy, draft } = facts;
  // Focus is kept on this tab while facts are reviewed: a decision button stays focusable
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
      // A correction that was not saved: back to its value.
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
      Dữ kiện trong CV
    </LevelHeading>
  );

  if (facts.missing)
    return (
      <aside
        className="pdf-facts grid min-w-0 grid-cols-1! gap-2.5"
        aria-label="Dữ kiện trích xuất"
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
        aria-label="Dữ kiện trích xuất"
      >
        {heading}
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {facts.message || "Đang đọc dữ kiện…"}
        </p>
      </aside>
    );

  const reviewed = list.facts.filter((f) => f.history.length > 0).length;
  const open = list.facts.filter((f) => f.history.length === 0);
  const kinds = Array.from(new Set(list.facts.map((f) => f.assertion.kind)));
  const shown = list.facts.filter(
    (fact) =>
      (!onlyOpen || fact.history.length === 0) &&
      (kind === ALL_KINDS || fact.assertion.kind === kind),
  );

  return (
    <aside
      className="pdf-facts grid min-w-0 grid-cols-1! gap-2.5"
      aria-label="Dữ kiện trích xuất"
    >
      {heading}
      <p
        ref={progressLine}
        tabIndex={-1}
        className="pdf-facts-progress m-0 text-[0.8125rem] text-muted-foreground focus-visible:rounded-[var(--radius)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {list.facts.length > 0 && open.length === 0 ? "✓ " : ""}
        Đã duyệt {reviewed}/{list.facts.length} dữ kiện. Thông tin liên hệ và
        thông tin riêng tư không hiện ở đây và không được dùng để chấm.
      </p>
      {list.facts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            size="sm"
            aria-label="Lọc theo trạng thái duyệt"
            value={onlyOpen ? "open" : "all"}
            onValueChange={(value) => {
              if (value) setOnlyOpen(value === "open");
            }}
          >
            <ToggleGroupItem value="all">Tất cả</ToggleGroupItem>
            <ToggleGroupItem value="open">
              Chưa duyệt ({open.length})
            </ToggleGroupItem>
          </ToggleGroup>
          {kinds.length > 1 && (
            <Select value={kind} onValueChange={setKind}>
              <SelectTrigger
                size="sm"
                className="w-auto min-w-[9rem]"
                aria-label="Loại dữ kiện"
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
          {canWrite && open.length > 0 && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                // This button is disabled, then gone once nothing is left to confirm: focus
                // waits on the count it changes.
                settle.current = null;
                progressLine.current?.focus();
                void facts.confirmAll(open);
              }}
            >
              {busy
                ? "Đang xác nhận…"
                : `Xác nhận tất cả ${String(open.length)} dữ kiện chưa duyệt`}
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
          Không có dữ kiện khớp bộ lọc.
        </p>
      )}
      <ol className="m-0 grid min-w-0 list-none grid-cols-1 border-t border-border p-0">
        {shown.map((fact) => {
          const latest = fact.history[0];
          const a = fact.assertion;
          // A correction starts from the fact's own words, and saving it with the hidden name
          // replaced would lose them: such a fact is corrected with blind scoring off.
          const current = latest?.value ?? a.quote;
          const namesCandidate =
            blindOn &&
            redact(current).normalize("NFC") !== current.normalize("NFC");
          const editing = draft?.item === fact.item && !namesCandidate;
          const lead = redact(stateLead(fact));
          const kindText = kindLabel(a.kind);
          // The line that takes focus if this one leaves the filtered list.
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
                      // The current decision stays visibly selected and, except a
                      // correction whose value can still be edited, is done. Unavailable
                      // is aria-disabled, not disabled: the button pressed keeps focus.
                      const unavailable =
                        busy ||
                        (decision === "corrected" ? namesCandidate : chosen);
                      return (
                        <Tooltip key={decision}>
                          <TooltipTrigger asChild>
                            <Button
                              size="icon-xs"
                              variant="outline"
                              aria-label={factActionLabel(
                                label,
                                kindText,
                                redact(a.alias ?? a.quote),
                              )}
                              aria-pressed={chosen}
                              // Still hoverable, so the tooltip can name the decision.
                              className={cn(
                                "aria-disabled:pointer-events-auto aria-disabled:cursor-not-allowed",
                                chosen &&
                                  "pdf-fact-chosen border-primary bg-accent font-semibold text-foreground aria-disabled:opacity-100",
                              )}
                              aria-disabled={unavailable || undefined}
                              ref={
                                decision === "corrected"
                                  ? (button) => {
                                      if (button)
                                        editButtons.current.set(
                                          fact.item,
                                          button,
                                        );
                                      else
                                        editButtons.current.delete(fact.item);
                                    }
                                  : undefined
                              }
                              onClick={() => {
                                if (unavailable) return;
                                settle.current = {
                                  item: fact.item,
                                  next: next(),
                                };
                                // Confirming or rejecting saves at once; only a correction
                                // needs the corrected value first.
                                if (decision !== "corrected")
                                  void facts.submit(fact, decision);
                                else facts.startCorrection(fact);
                              }}
                            >
                              {icon}
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent data-cv-screen="">
                            {decision === "corrected" && namesCandidate
                              ? "Dữ kiện có tên ứng viên: tắt chấm ẩn danh để sửa"
                              : chosen
                                ? (DECISION[decision] ?? label)
                                : label}
                          </TooltipContent>
                        </Tooltip>
                      );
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
                      // The form replaces the buttons that opened it: its field takes focus.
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
