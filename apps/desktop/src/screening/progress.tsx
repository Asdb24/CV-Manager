import { useId, useState } from "react";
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
import { blindAlias } from "../applications/blind";
import { useBlindScoring } from "../applications/review/blind-pane";
import { midSentence } from "../format";
import {
  intakeSteps,
  parked,
  personEditable,
  resumable,
  rowState,
  type IntakePerson,
  type IntakeRow,
  type IntakeStep,
  type QueueSnapshot,
} from "./orchestrator";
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
  onRetry,
}: {
  row: IntakeRow;
  onRetry: (person: IntakePerson) => void;
}) {
  const idPrefix = useId();
  const [person, setPerson] = useState(row.person);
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
            setPerson({ ...person, [key]: event.target.value });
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
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            onRetry(person);
          }}
        >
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
  const rows = snapshot.rows;
  const finished = rows.filter((row) => row.step === "done").length;
  const failed = rows.filter((row) => rowState(row) === "failed").length;
  const stopped = rows.filter(resumable).length;
  if (finished === rows.length) return null;
  const done = intakeSteps.length - 1;
  const value =
    rows.reduce((sum, row) => sum + intakeSteps.indexOf(row.step), 0) /
    Math.max(rows.length * done, 1);

  return (
    <section
      className="grid min-w-0 gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4"
      aria-labelledby="intake"
    >
      <h2 id="intake" className="m-0 text-base font-semibold text-foreground">
        Đang nạp CV ({finished}/{rows.length})
      </h2>
      <p className="m-0 text-sm text-muted-foreground">
        {snapshot.active
          ? "Giữ ứng dụng mở đến khi nạp xong: đóng ứng dụng sẽ dừng các CV còn lại."
          : failed > 0
            ? `${String(failed)} CV chưa nạp xong. Sửa nếu cần rồi bấm Thử lại.`
            : "Hàng nạp đang dừng."}
      </p>
      {note && <p className="m-0 text-sm text-muted-foreground">{note}</p>}
      {!snapshot.active && stopped > 0 && (
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              retryIntake(session, runId, null);
            }}
          >
            Tiếp tục {stopped} CV đã dừng
          </Button>
        </div>
      )}
      <Progress
        value={Math.round(value * 100)}
        aria-label="Tiến độ nạp CV của lượt"
      />
      <Table aria-label="Các CV đang nạp">
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="px-3 py-2.5">
              Tệp CV
            </TableHead>
            <TableHead scope="col" className="px-3 py-2.5 min-w-[14rem]">
              Ứng viên
            </TableHead>
            <TableHead scope="col" className="px-3 py-2.5">
              Bước
            </TableHead>
            <TableHead scope="col" className="px-3 py-2.5 min-w-[14rem]">
              Tình trạng
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => {
            const state = rowState(row);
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
                <TableCell className="px-3 py-2 font-medium text-foreground">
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
                <TableCell className="px-3 py-2 text-sm text-foreground">
                  {stepLabels[row.step]}
                </TableCell>
                <TableCell className="px-3 py-2">
                  <div className="grid gap-1.5">
                    <div className="flex flex-wrap items-center gap-2">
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
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            retryIntake(session, runId, row.id);
                          }}
                        >
                          Thử lại
                        </Button>
                      )}
                    </div>
                    {state === "failed" &&
                      personEditable(row) &&
                      (blindOn ? (
                        <p className="m-0 text-xs text-muted-foreground">
                          Đang chấm ẩn danh nên ẩn thông tin sửa hồ sơ; tắt chấm
                          ẩn danh để chỉnh sửa họ tên, email hoặc số điện thoại.
                        </p>
                      ) : (
                        <PersonFix
                          row={row}
                          onRetry={(person) => {
                            intakeFor(session, runId)?.edit(row.id, person);
                            retryIntake(session, runId, row.id);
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
    </section>
  );
}
