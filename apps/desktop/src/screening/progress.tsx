import { useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Input } from "@cv/ui/reference/components/ui/input";
import { Progress } from "@cv/ui/reference/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/reference/components/ui/table";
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
      return `Đang ${stepLabels[row.step].toLocaleLowerCase("vi")}…`;
    case "failed":
      return row.failure?.message ?? "Chưa xong";
    case "waiting":
      if (parked(row))
        return "Chờ lượt AI cũ của hồ sơ này chạy xong, các CV khác vẫn tiếp tục";
      return row.failure === null && row.step !== "candidate"
        ? `Chờ ${stepLabels[row.step].toLocaleLowerCase("vi")}`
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
  const [person, setPerson] = useState(row.person);
  // A visible label over each field: the values are filled in, so a placeholder never shows.
  // The name adds the file, as the table has a row per CV.
  const field = (key: keyof IntakePerson, label: string) => (
    <label>
      {label}
      <Input
        aria-label={`${label} trong ${row.file.name}`}
        value={person[key]}
        onChange={(event) => {
          setPerson({ ...person, [key]: event.target.value });
        }}
      />
    </label>
  );
  return (
    <span className="screening-fix">
      {field("display_name", "Họ và tên")}
      {field("email", "Email")}
      {field("phone", "Số điện thoại")}
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          onRetry(person);
        }}
      >
        Sửa và thử lại
      </Button>
    </span>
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
    <section className="screening-section" aria-labelledby="intake">
      <h2 id="intake">
        Đang nạp CV ({finished}/{rows.length})
      </h2>
      <p className="screening-muted">
        {snapshot.active
          ? "Giữ ứng dụng mở đến khi nạp xong: đóng ứng dụng sẽ dừng các CV còn lại."
          : failed > 0
            ? `${String(failed)} CV chưa nạp xong. Sửa nếu cần rồi bấm Thử lại.`
            : "Hàng nạp đang dừng."}
      </p>
      {note && <p className="screening-muted">{note}</p>}
      {!snapshot.active && stopped > 0 && (
        <Button
          variant="outline"
          className="screening-resume"
          onClick={() => {
            retryIntake(session, runId, null);
          }}
        >
          Tiếp tục {stopped} CV đã dừng
        </Button>
      )}
      <Progress
        value={Math.round(value * 100)}
        aria-label="Tiến độ nạp CV của lượt"
      />
      <Table className="screening-table" aria-label="Các CV đang nạp">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Tệp CV</TableHead>
            <TableHead scope="col" className="screening-name">
              Ứng viên
            </TableHead>
            <TableHead scope="col">Bước</TableHead>
            <TableHead scope="col" className="screening-status">
              Tình trạng
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const state = rowState(row);
            return (
              <TableRow key={row.id}>
                <TableCell>{row.file.name}</TableCell>
                <TableCell>
                  <span className="screening-candidate">
                    {row.person.display_name}
                  </span>
                  {row.existing && <small>Dùng ứng viên có sẵn</small>}
                </TableCell>
                <TableCell>{stepLabels[row.step]}</TableCell>
                <TableCell>
                  <span className="screening-actions">
                    <span role={state === "failed" ? "alert" : undefined}>
                      {statusText(row)}
                    </span>
                    {state === "failed" && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          retryIntake(session, runId, row.id);
                        }}
                      >
                        Thử lại
                      </Button>
                    )}
                    {state === "failed" && personEditable(row) && (
                      <PersonFix
                        row={row}
                        onRetry={(person) => {
                          intakeFor(session, runId)?.edit(row.id, person);
                          retryIntake(session, runId, row.id);
                        }}
                      />
                    )}
                  </span>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}
