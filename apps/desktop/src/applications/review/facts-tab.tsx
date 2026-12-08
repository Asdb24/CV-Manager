import { useState, type ReactNode } from "react";
import { IconBan, IconCheck, IconPencil } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Input } from "@cv/ui/reference/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/reference/components/ui/select";
import { Textarea } from "@cv/ui/reference/components/ui/textarea";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@cv/ui/reference/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@cv/ui/reference/components/ui/tooltip";
import type { FactView, PdfTarget } from "../../documents/client";
import { DECISION, KIND, months, usePdfFacts } from "../../documents/facts";
import { formatTimestamp } from "../../format";
import { LevelHeading, type HeadingLevel } from "../../heading-level";
import { useRedact } from "./blind-pane";

type Decision = "confirmed" | "corrected" | "rejected";

const ACTIONS: { decision: Decision; label: string; icon: ReactNode }[] = [
  { decision: "confirmed", label: "Xác nhận", icon: <IconCheck /> },
  { decision: "corrected", label: "Sửa", icon: <IconPencil /> },
  { decision: "rejected", label: "Loại", icon: <IconBan /> },
];

const ALL_KINDS = "all";

function stateText(fact: FactView): string {
  const latest = fact.history[0];
  if (!latest) return "Chưa duyệt";
  return `${DECISION[latest.decision] ?? latest.decision}${
    latest.value ? `: ${latest.value}` : ""
  } · ${latest.actor_login_name ?? "Tài khoản đã xóa"} · ${formatTimestamp(latest.created_at)}`;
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
  const redact = useRedact();
  const facts = usePdfFacts({ session, target, documentId, onChanged });
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [kind, setKind] = useState(ALL_KINDS);
  const { list, busy, draft } = facts;

  const heading = (
    <LevelHeading level={headingLevel} className="pdf-facts-title">
      Dữ kiện trong CV
    </LevelHeading>
  );

  if (facts.missing)
    return (
      <aside className="pdf-facts facts-tab" aria-label="Dữ kiện trích xuất">
        {heading}
        <p>Tài liệu chưa được trích xuất dữ kiện.</p>
        {canWrite && (
          <Button
            disabled={busy}
            onClick={() => {
              void facts.extract();
            }}
          >
            {busy ? "Đang trích xuất…" : "Trích xuất dữ kiện"}
          </Button>
        )}
        {facts.message && <p role="alert">{facts.message}</p>}
      </aside>
    );
  if (!list)
    return (
      <aside className="pdf-facts facts-tab" aria-label="Dữ kiện trích xuất">
        {heading}
        <p role="status">{facts.message || "Đang đọc dữ kiện…"}</p>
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
    <aside className="pdf-facts facts-tab" aria-label="Dữ kiện trích xuất">
      {heading}
      <p className="pdf-facts-progress">
        {list.facts.length > 0 && open.length === 0 ? "✓ " : ""}
        Đã duyệt {reviewed}/{list.facts.length} dữ kiện. Thông tin liên hệ và
        thông tin riêng tư không hiện ở đây và không được dùng để chấm.
      </p>
      {list.facts.length > 0 && (
        <div className="facts-toolbar">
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
              <SelectTrigger size="sm" aria-label="Loại dữ kiện">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={ALL_KINDS}>Mọi loại</SelectItem>
                {kinds.map((value) => (
                  <SelectItem key={value} value={value}>
                    {KIND[value] ?? value}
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
        <p>
          Chưa tìm thấy kỹ năng, kinh nghiệm hay học vấn nào trong phần chữ đọc
          được của CV. Nếu CV có chữ đọc được, AI vẫn đọc phần chữ đó khi đề
          xuất; bạn cũng có thể chấm tay ở tab Chấm điểm.
        </p>
      )}
      {facts.message && <p role="alert">{facts.message}</p>}
      {list.facts.length > 0 && shown.length === 0 && (
        <p className="application-help">Không có dữ kiện khớp bộ lọc.</p>
      )}
      <ol className="fact-lines">
        {shown.map((fact) => {
          const latest = fact.history[0];
          const a = fact.assertion;
          const editing = draft?.item === fact.item;
          const state = redact(stateText(fact));
          return (
            <li
              key={fact.item}
              className="fact-line"
              data-reviewed={latest ? latest.decision : "open"}
            >
              <div className="fact-line-main">
                <span className="fact-line-kind">
                  {KIND[a.kind] ?? a.kind}
                  {a.alias ? ` · ${a.alias}` : ""}
                  {months(a) ? ` · ${months(a)}` : ""}
                </span>
                <q className="fact-line-quote" title={redact(a.quote)}>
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
                  <span className="fact-line-actions">
                    {ACTIONS.map(({ decision, label, icon }) => {
                      const chosen = latest?.decision === decision;
                      return (
                        <Tooltip key={decision}>
                          <TooltipTrigger asChild>
                            <Button
                              size="icon-xs"
                              variant="outline"
                              aria-label={label}
                              // The current decision stays visibly selected and, except a
                              // correction whose value can still be edited, is done.
                              aria-pressed={chosen}
                              className={chosen ? "pdf-fact-chosen" : undefined}
                              disabled={
                                busy || (chosen && decision !== "corrected")
                              }
                              onClick={() => {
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
                          <TooltipContent>
                            {chosen ? (DECISION[decision] ?? label) : label}
                          </TooltipContent>
                        </Tooltip>
                      );
                    })}
                  </span>
                )}
              </div>
              <p className="fact-line-state">
                {latest ? "✓ " : ""}
                {state}
                {a.polarity !== "asserted" &&
                  (a.polarity === "negated"
                    ? " · CV nói không có điều này."
                    : " · Câu trong CV chưa rõ nghĩa.")}
                {latest?.note ? ` · Ghi chú: ${redact(latest.note)}` : ""}
              </p>
              {canWrite && editing && (
                <div className="pdf-fact-form">
                  <label>
                    Giá trị đúng
                    <Input
                      value={facts.value}
                      maxLength={2000}
                      onChange={(event) => {
                        facts.setValue(event.target.value);
                      }}
                    />
                  </label>
                  {fact.history.length > 0 && (
                    <label>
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
                  <div className="pdf-fact-actions">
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
