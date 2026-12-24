import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@cv/ui/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/components/ui/table";
import { FoldButton } from "../fold-button";
import { ConfirmRow } from "./confirm-row";
import {
  batchConflicts,
  reusableRows,
  rowChecking,
  rowProblem,
  type DraftRow,
} from "./matching";
import type { IntakePerson } from "./orchestrator";

/** How many rows each confirm-table group renders at a time so large batches stay responsive. */
const CONFIRM_GROUP_PAGE_SIZE = 50;

function GroupTableHead() {
  return (
    <TableHeader>
      <TableRow>
        <TableHead scope="col" className="px-3 py-2.5">
          Tệp CV
        </TableHead>
        <TableHead scope="col" className="px-3 py-2.5 min-w-[16rem]">
          Thông tin ứng viên
        </TableHead>
        <TableHead scope="col" className="px-3 py-2.5 min-w-[13rem]">
          Ứng viên trùng
        </TableHead>
        <TableHead scope="col" className="px-3 py-2.5 text-right">
          <span className="sr-only">Thao tác</span>
        </TableHead>
      </TableRow>
    </TableHeader>
  );
}

/** The confirm table split into "Cần xử lý" (open rows) and "Đã đủ thông tin" (folded). */
export function ConfirmTable({
  rows,
  disabled,
  reveal = null,
  onPerson,
  onChoice,
  onRecheck,
  onReuseAll,
  onRemove,
}: {
  rows: readonly DraftRow[];
  disabled: boolean;
  /** Ask the table to expand and render a specific row before Start focuses it. */
  reveal?: Readonly<{ id: string; seq: number }> | null | undefined;
  onPerson: (id: string, person: IntakePerson) => void;
  onChoice: (id: string, choice: string) => void;
  /** Check duplicates again for the row's current email and phone. */
  onRecheck: (id: string) => void;
  onReuseAll: () => void;
  onRemove: (id: string) => void;
}) {
  const idPrefix = useId();
  const fixHeadingId = `${idPrefix}-fix-heading`;
  const readyPanelId = `${idPrefix}-ready-panel`;
  const [readyOpen, setReadyOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fixLimit, setFixLimit] = useState(CONFIRM_GROUP_PAGE_SIZE);
  const [readyLimit, setReadyLimit] = useState(CONFIRM_GROUP_PAGE_SIZE);
  const [handledReveal, setHandledReveal] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const moreFocus = useRef<{ group: "fix" | "ready"; id: string } | null>(null);

  const { conflicts, reusable, rowsById, fixRows, readyRows, readyChecking } =
    useMemo(() => {
      const nextConflicts = batchConflicts(rows);
      const nextReusable = reusableRows(rows);
      const byId = new Map<string, DraftRow>();
      const fix: DraftRow[] = [];
      const ready: DraftRow[] = [];
      let checking = 0;
      for (const row of rows) {
        byId.set(row.id, row);
        const group =
          row.group ??
          (rowProblem(row, nextConflicts.get(row.id) ?? null) !== null
            ? "fix"
            : "ready");
        if (group === "fix") {
          fix.push(row);
        } else {
          ready.push(row);
          if (rowChecking(row)) checking += 1;
        }
      }
      return {
        conflicts: nextConflicts,
        reusable: nextReusable,
        rowsById: byId,
        fixRows: fix,
        readyRows: ready,
        readyChecking: checking,
      };
    }, [rows]);

  if (reveal && reveal.seq !== handledReveal) {
    setHandledReveal(reveal.seq);
    const fixIndex = fixRows.findIndex((item) => item.id === reveal.id);
    if (fixIndex >= 0 && fixIndex >= fixLimit) {
      setFixLimit(
        Math.ceil((fixIndex + 1) / CONFIRM_GROUP_PAGE_SIZE) *
          CONFIRM_GROUP_PAGE_SIZE,
      );
    }
  }

  useEffect(() => {
    const target = moreFocus.current;
    if (!target) return;
    moreFocus.current = null;
    const row = rowsById.get(target.id);
    if (!row) return;
    const control =
      target.group === "ready"
        ? "edit"
        : row.blocked === null
          ? "display_name"
          : "remove";
    containerRef.current
      ?.querySelector<HTMLElement>(
        `[data-draft-row="${target.id}"] [data-row-control="${control}"]`,
      )
      ?.focus();
  }, [fixLimit, readyLimit, rowsById]);

  const visibleFixRows = fixRows.slice(0, fixLimit);
  const fixRemaining = fixRows.length - visibleFixRows.length;
  const visibleReadyRows = readyRows.slice(0, readyLimit);
  const readyRemaining = readyRows.length - visibleReadyRows.length;

  return (
    <div ref={containerRef} className="grid min-w-0 gap-4">
      {reusable.length >= 2 && (
        <div className="grid gap-2 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-3">
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={onReuseAll}
            >
              Dùng ứng viên có sẵn cho {String(reusable.length)} CV
            </Button>
          </div>
          <details className="rounded-[var(--radius,0.5rem)] border border-border bg-card px-4 py-2.5">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring">
              Xem {String(reusable.length)} ứng viên khớp
            </summary>
            <ul className="m-0 mt-2 grid list-none gap-1.5 pb-1 pl-0 text-xs text-muted-foreground">
              {reusable.map(({ id, candidate }) => {
                const row = rowsById.get(id);
                return (
                  <li key={id} className="[overflow-wrap:anywhere]">
                    <span className="font-medium text-foreground">
                      {row?.file.name ?? id}
                    </span>
                    {" → "}
                    {candidate.display_name ?? "Chưa có tên"}
                    {candidate.email ? ` · ${candidate.email}` : ""}
                  </li>
                );
              })}
            </ul>
          </details>
        </div>
      )}

      {fixRows.length > 0 && (
        <section className="grid min-w-0 gap-2" aria-labelledby={fixHeadingId}>
          <h3
            id={fixHeadingId}
            className="m-0 text-sm font-semibold text-foreground"
          >
            Cần xử lý ({String(fixRows.length)})
          </h3>
          <Table aria-label="CV cần xử lý">
            <TableCaption className="sr-only">CV cần xử lý</TableCaption>
            <GroupTableHead />
            <TableBody>
              {visibleFixRows.map((row) => (
                <ConfirmRow
                  key={row.id}
                  row={row}
                  conflict={conflicts.get(row.id) ?? null}
                  open
                  onToggle={null}
                  disabled={disabled}
                  onPerson={onPerson}
                  onChoice={onChoice}
                  onRecheck={onRecheck}
                  onRemove={onRemove}
                />
              ))}
            </TableBody>
          </Table>
          {fixRemaining > 0 && (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const firstNew = fixRows[fixLimit];
                  if (firstNew)
                    moreFocus.current = { group: "fix", id: firstNew.id };
                  setFixLimit((limit) => limit + CONFIRM_GROUP_PAGE_SIZE);
                }}
              >
                Hiện thêm{" "}
                {String(Math.min(fixRemaining, CONFIRM_GROUP_PAGE_SIZE))} CV
              </Button>
            </div>
          )}
        </section>
      )}

      {readyRows.length > 0 && (
        <section className="grid min-w-0 gap-2">
          <div className="grid gap-1">
            <FoldButton
              open={readyOpen}
              onToggle={() => {
                setReadyOpen((was) => !was);
              }}
              controls={readyPanelId}
              data-ready-toggle=""
              className="w-full rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 px-3.5 py-2"
            >
              <span>
                Đã đủ thông tin ({String(readyRows.length)})
                {readyChecking > 0
                  ? ` · đang kiểm tra trùng ${String(readyChecking)} CV`
                  : ""}
              </span>
            </FoldButton>
            <p className="m-0 text-xs text-muted-foreground">
              Thông tin được đọc tự động từ CV, chưa ai kiểm tra. Mở ra để xem
              lại khi cần.
            </p>
          </div>
          <div
            id={readyPanelId}
            hidden={!readyOpen}
            className="grid min-w-0 gap-2"
          >
            {readyOpen && (
              <>
                <Table aria-label="CV đã đủ thông tin">
                  <TableCaption className="sr-only">
                    CV đã đủ thông tin
                  </TableCaption>
                  <GroupTableHead />
                  <TableBody>
                    {visibleReadyRows.map((row) => (
                      <ConfirmRow
                        key={row.id}
                        row={row}
                        conflict={conflicts.get(row.id) ?? null}
                        open={editingId === row.id}
                        onToggle={() => {
                          setEditingId((current) =>
                            current === row.id ? null : row.id,
                          );
                        }}
                        disabled={disabled}
                        onPerson={onPerson}
                        onChoice={onChoice}
                        onRecheck={onRecheck}
                        onRemove={onRemove}
                      />
                    ))}
                  </TableBody>
                </Table>
                {readyRemaining > 0 && (
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const firstNew = readyRows[readyLimit];
                        if (firstNew)
                          moreFocus.current = {
                            group: "ready",
                            id: firstNew.id,
                          };
                        setReadyLimit(
                          (limit) => limit + CONFIRM_GROUP_PAGE_SIZE,
                        );
                      }}
                    >
                      Hiện thêm{" "}
                      {String(
                        Math.min(readyRemaining, CONFIRM_GROUP_PAGE_SIZE),
                      )}{" "}
                      CV
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
