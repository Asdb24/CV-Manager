import { useId, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { Progress } from "@cv/ui/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/components/ui/table";
import { blindAlias, SHOW_NAMES_LABEL } from "../applications/blind";
import { useBlindScoring } from "../applications/review/blind-pane";
import { FoldButton } from "../fold-button";
import { midSentence } from "../format";
import { GROUP_PAGE_SIZE } from "./matching";
import {
  intakeSteps,
  parked,
  personEditable,
  retryable,
  rowState,
  type IntakePerson,
  type IntakeRow,
  type IntakeStep,
  type QueueSnapshot,
} from "./orchestrator";
import { ShowMoreRows, useMoreFocus } from "./show-more";
import { intakeFor, retryIntake } from "./store";

export const stepLabels: Record<IntakeStep, string> = {
  candidate: "Tạo ứng viên",
  application: "Tạo hồ sơ ứng tuyển",
  item: "Thêm vào lượt sàng lọc",
  upload: "Tải CV lên",
  extract: "Đọc nội dung CV",
  ai: "Xếp hàng cho AI",
  done: "Đã xếp hàng cho AI",
};

function statusText(row: IntakeRow): string {
  switch (rowState(row)) {
    case "done":
      return "Xong";
    case "running":
      return `Đang ${midSentence(stepLabels[row.step])}…`;
    case "failed":
      return row.failure?.message ?? "Chưa xong";
    case "waiting":
      if (parked(row)) {
        return "Chờ lượt AI cũ của hồ sơ này chạy xong, các CV khác vẫn tiếp tục";
      }
      return row.failure === null && row.step !== "candidate"
        ? `Chờ ${midSentence(stepLabels[row.step])}`
        : "Đang chờ";
  }
}

/** A person can still be corrected while the candidate does not exist yet. */
function PersonFix({
  row,
  person,
  onChange,
  onRetry,
}: {
  row: IntakeRow;
  person: IntakePerson;
  onChange: (person: IntakePerson) => void;
  onRetry: () => void;
}) {
  const idPrefix = useId();
  // A visible label over each field: the values are filled in, so a placeholder never shows.
  // The name adds the file, as the table has a row per CV.
  const field = (key: keyof IntakePerson, label: string) => {
    const inputId = `${idPrefix}-${key}`;
    return (
      <div className="flex flex-col gap-1">
        <Label htmlFor={inputId} className="text-xs">
          {label}
        </Label>
        <Input
          id={inputId}
          aria-label={`${label} trong ${row.file.name}`}
          value={person[key]}
          onChange={(event) => {
            onChange({ ...person, [key]: event.target.value });
          }}
        />
      </div>
    );
  };
  return (
    <div className="mt-2 grid gap-2 rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-2.5 grid-cols-[repeat(auto-fit,minmax(min(10rem,100%),1fr))]">
      {field("display_name", "Họ và tên")}
      {field("email", "Email")}
      {field("phone", "Số điện thoại")}
      <div className="col-span-full">
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          Sửa và thử lại
        </Button>
      </div>
    </div>
  );
}

/** The local queue that files each dropped CV; it runs while the app stays open. */
export function IntakeProgress({
  session,
  runId,
  snapshot,
  note,
}: {
  session: MemorySessionState;
  runId: string;
  snapshot: QueueSnapshot;
  /** The AI queue order line (queue-note.ts), above the table; null when off. */
  note: string | null;
}) {
  const blindOn = useBlindScoring();
  const tableId = useId();
  const [showAll, setShowAll] = useState(false);
  const [limit, setLimit] = useState(GROUP_PAGE_SIZE);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, IntakePerson>>(
    () => new Map(),
  );
  const containerRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusMore = useMoreFocus(containerRef, limit);
  const rows = snapshot.rows;
  const finished = rows.filter((row) => row.step === "done").length;
  const failed = rows.filter((row) => rowState(row) === "failed").length;
  const retryCount = rows.filter(retryable).length;
  const editableFailed = rows.some(
    (row) => rowState(row) === "failed" && personEditable(row),
  );
  if (finished === rows.length) return null;
  const done = intakeSteps.length - 1;
  const value =
    rows.reduce((sum, row) => sum + intakeSteps.indexOf(row.step), 0) /
    Math.max(rows.length * done, 1);

  const indexed = rows.map((row, index) => ({ row, index }));
  const attention = indexed.filter(({ row }) => {
    const state = rowState(row);
    return state === "running" || state === "failed";
  });
  const shown = showAll ? indexed : attention;
  const visible = shown.slice(0, limit);
  const remaining = shown.length - visible.length;
  const showFold = showAll || attention.length < rows.length;
  const showRetry = retryCount > 0;

  function updateDraft(id: string, person: IntakePerson) {
    setDrafts((current) => {
      const next = new Map(current);
      next.set(id, person);
      return next;
    });
  }

  function clearDrafts(ids: readonly string[]) {
    if (ids.length === 0) return;
    setDrafts((current) => {
      if (!ids.some((id) => current.has(id))) return current;
      const next = new Map(current);
      for (const id of ids) next.delete(id);
      return next;
    });
  }

  return (
    <section
      ref={containerRef}
      className="grid min-w-0 gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4"
      aria-labelledby="intake"
    >
      <h2
        id="intake"
        ref={headingRef}
        tabIndex={-1}
        className="m-0 text-base font-semibold text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Đang nạp CV ({finished}/{rows.length})
      </h2>
      <p className="m-0 text-sm text-muted-foreground">
        {snapshot.active
          ? "Giữ ứng dụng mở đến khi nạp xong: đóng ứng dụng sẽ dừng các CV còn lại."
          : failed > 0
            ? retryCount > 0 || editableFailed
              ? `${String(failed)} CV chưa nạp xong. Sửa nếu cần rồi bấm Thử lại.`
              : `${String(failed)} CV chưa nạp xong.`
            : "Hàng nạp đang dừng."}
      </p>
      {note && <p className="m-0 text-sm text-muted-foreground">{note}</p>}
      {(showRetry || showFold) && (
        <div className="flex flex-wrap items-center gap-2">
          {showRetry && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const queue = intakeFor(session, runId);
                const used: string[] = [];
                for (const row of rows) {
                  if (!retryable(row)) continue;
                  const draft = drafts.get(row.id);
                  if (!draft) continue;
                  queue?.edit(row.id, draft);
                  used.push(row.id);
                }
                retryIntake(session, runId, null);
                clearDrafts(used);
                headingRef.current?.focus();
              }}
            >
              Thử lại {String(retryCount)} CV chưa xong
            </Button>
          )}
          {showFold && (
            <FoldButton
              open={showAll}
              onToggle={() => {
                setShowAll((was) => !was);
              }}
              controls={tableId}
              className="rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 px-3 py-1.5"
            >
              <span>
                {showAll ? "Thu gọn" : `Xem tất cả ${String(rows.length)} CV`}
              </span>
            </FoldButton>
          )}
        </div>
      )}
      <Progress
        value={Math.round(value * 100)}
        aria-label="Tiến độ nạp CV của lượt"
      />
      <div
        id={tableId}
        hidden={shown.length === 0}
        className="grid min-w-0 gap-2"
      >
        {shown.length > 0 && (
          <>
            <Table aria-label="Các CV đang nạp">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col" className="px-3 py-2.5">
                    Tệp CV
                  </TableHead>
                  <TableHead scope="col" className="px-3 py-2.5 min-w-[14rem]">
                    Ứng viên
                  </TableHead>
                  <TableHead scope="col" className="px-3 py-2.5 min-w-[14rem]">
                    Tình trạng
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map(({ row, index }) => {
                  const state = rowState(row);
                  const draft = drafts.get(row.id) ?? row.person;
                  const fileLabel = blindOn
                    ? `Tệp CV #${String(index + 1)} (đã ẩn tên tệp)`
                    : row.file.name;
                  const candidateLabel = blindOn
                    ? row.applicationId
                      ? blindAlias(row.applicationId)
                      : `Hồ sơ đang nạp #${String(index + 1)}`
                    : row.person.display_name;
                  return (
                    <TableRow key={row.id}>
                      <TableCell
                        tabIndex={-1}
                        data-intake-row={row.id}
                        className="px-3 py-2 font-medium text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        {fileLabel}
                      </TableCell>
                      <TableCell className="px-3 py-2">
                        <span className="font-medium text-foreground">
                          {candidateLabel}
                        </span>
                        {row.existing && (
                          <small className="block text-xs text-muted-foreground">
                            Dùng ứng viên có sẵn
                          </small>
                        )}
                      </TableCell>
                      <TableCell className="px-3 py-2">
                        <div className="grid gap-1.5">
                          <span
                            role={state === "failed" ? "alert" : undefined}
                            className={
                              state === "failed"
                                ? "text-sm font-medium text-destructive"
                                : "text-sm text-foreground"
                            }
                          >
                            {statusText(row)}
                          </span>
                          {state === "failed" && (
                            <small className="block text-xs text-muted-foreground">
                              Dừng ở bước: {stepLabels[row.step]}
                            </small>
                          )}
                          {state === "failed" &&
                            personEditable(row) &&
                            (blindOn ? (
                              <p className="m-0 text-xs text-muted-foreground">
                                Đang ẩn tên khi chấm nên ẩn thông tin sửa hồ sơ;
                                bấm {SHOW_NAMES_LABEL} để chỉnh sửa họ tên,
                                email hoặc số điện thoại.
                              </p>
                            ) : (
                              <PersonFix
                                row={row}
                                person={draft}
                                onChange={(nextPerson) => {
                                  updateDraft(row.id, nextPerson);
                                }}
                                onRetry={() => {
                                  intakeFor(session, runId)?.edit(
                                    row.id,
                                    draft,
                                  );
                                  retryIntake(session, runId, row.id);
                                  clearDrafts([row.id]);
                                }}
                              />
                            ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <ShowMoreRows
              remaining={remaining}
              onMore={() => {
                const firstNew = shown[limit];
                focusMore(
                  firstNew ? `[data-intake-row="${firstNew.row.id}"]` : null,
                );
                setLimit((current) => current + GROUP_PAGE_SIZE);
              }}
            />
          </>
        )}
      </div>
    </section>
  );
}
