import { useId } from "react";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@cv/ui/components/ui/select";
import { TableCell, TableRow } from "@cv/ui/components/ui/table";
import { rowProblem, type BatchConflict, type DraftRow } from "./matching";
import type { IntakePerson } from "./orchestrator";

function closedDuplicateText(row: DraftRow): string {
  if (row.blocked !== null) return "Không nạp được tệp";
  if (row.check === "running" || row.matches === null)
    return "Đang kiểm tra trùng…";
  if (row.check === "stale") return "Kiểm tra trùng khi bạn rời ô này";
  if (row.check === "failed") return "Chưa kiểm tra được";
  if (row.matches.length === 0) return "Không trùng";
  if (row.choice === "new") return "Tạo mới";
  if (row.choice !== "") {
    const match = row.matches.find((item) => item.id === row.choice);
    return `Dùng ứng viên có sẵn: ${match?.display_name ?? "Chưa có tên"}`;
  }
  return "Chưa chọn";
}

/** One row of the batch confirm table, either closed summary or open editors. */
export function ConfirmRow({
  row,
  conflict,
  open,
  onToggle,
  disabled,
  onPerson,
  onChoice,
  onRecheck,
  onRemove,
}: {
  row: DraftRow;
  conflict: BatchConflict | null;
  open: boolean;
  onToggle: (() => void) | null;
  disabled: boolean;
  onPerson: (id: string, person: IntakePerson) => void;
  onChoice: (id: string, choice: string) => void;
  onRecheck: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const idPrefix = useId();
  const problem = rowProblem(row, conflict);
  const problemId = `${idPrefix}-problem`;

  if (!open) {
    const summary = [
      row.person.display_name,
      row.person.email,
      row.person.phone,
    ]
      .map((value) => value.trim())
      .filter(Boolean)
      .join(" · ");
    return (
      <TableRow data-draft-row={row.id}>
        <TableCell className="px-3 py-2 align-top">
          <span className="font-medium text-foreground [overflow-wrap:anywhere]">
            {row.file.name}
          </span>
          {row.note && (
            <small className="mt-1 block text-xs text-muted-foreground">
              {row.note}
            </small>
          )}
        </TableCell>
        <TableCell className="px-3 py-2 align-top">
          <span className="text-sm text-foreground [overflow-wrap:anywhere]">
            {summary}
          </span>
        </TableCell>
        <TableCell className="px-3 py-2 align-top">
          <span className="text-xs text-muted-foreground">
            {closedDuplicateText(row)}
          </span>
        </TableCell>
        <TableCell className="px-3 py-2 text-right align-top whitespace-nowrap">
          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
            {onToggle && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                aria-expanded={false}
                aria-label={`Sửa thông tin của ${row.file.name}`}
                onClick={onToggle}
              >
                Sửa
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              aria-label={`Bỏ ${row.file.name} khỏi lô`}
              data-row-control="remove"
              onClick={() => {
                onRemove(row.id);
              }}
            >
              Bỏ
            </Button>
          </div>
        </TableCell>
      </TableRow>
    );
  }

  const nameId = `${idPrefix}-name`;
  const emailId = `${idPrefix}-email`;
  const phoneId = `${idPrefix}-phone`;
  const matchId = `${idPrefix}-match`;
  const change = (key: keyof IntakePerson, value: string) => {
    onPerson(row.id, { ...row.person, [key]: value });
  };
  const inputsDisabled = disabled || row.blocked !== null;
  const nameInvalid = problem?.at === "display_name";
  const emailInvalid = problem?.at === "email";
  const choiceInvalid = problem?.at === "choice";

  return (
    <TableRow data-draft-row={row.id}>
      <TableCell className="px-3 py-2 align-top">
        <span className="font-medium text-foreground [overflow-wrap:anywhere]">
          {row.file.name}
        </span>
        {row.note && (
          <small className="mt-1 block text-xs text-muted-foreground">
            {row.note}
          </small>
        )}
      </TableCell>
      <TableCell className="px-3 py-2 align-top">
        <div className="grid gap-2">
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor={nameId} className="text-xs">
                Họ và tên
              </Label>
              <Input
                id={nameId}
                aria-label={`Họ và tên của ${row.file.name}`}
                data-row-control="display_name"
                value={row.person.display_name}
                disabled={inputsDisabled}
                aria-invalid={nameInvalid || undefined}
                aria-describedby={nameInvalid ? problemId : undefined}
                onChange={(event) => {
                  change("display_name", event.target.value);
                }}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor={emailId} className="text-xs">
                Email
              </Label>
              <Input
                id={emailId}
                aria-label={`Email của ${row.file.name}`}
                data-row-control="email"
                value={row.person.email}
                disabled={inputsDisabled}
                aria-invalid={emailInvalid || undefined}
                aria-describedby={emailInvalid ? problemId : undefined}
                onChange={(event) => {
                  change("email", event.target.value);
                }}
                onBlur={() => {
                  if (row.check === "stale") onRecheck(row.id);
                }}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor={phoneId} className="text-xs">
                Số điện thoại
              </Label>
              <Input
                id={phoneId}
                aria-label={`Số điện thoại của ${row.file.name}`}
                value={row.person.phone}
                disabled={inputsDisabled}
                onChange={(event) => {
                  change("phone", event.target.value);
                }}
                onBlur={() => {
                  if (row.check === "stale") onRecheck(row.id);
                }}
              />
            </div>
          </div>
          {problem && (
            <p
              id={problemId}
              role="alert"
              className="m-0 text-xs font-medium text-destructive"
            >
              {problem.text}
            </p>
          )}
        </div>
      </TableCell>
      <TableCell className="px-3 py-2 align-top">
        {row.blocked !== null ? (
          <span className="text-xs text-muted-foreground">
            Không nạp được tệp
          </span>
        ) : row.check === "failed" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            data-row-control="check"
            aria-describedby={problem?.at === "check" ? problemId : undefined}
            onClick={() => {
              onRecheck(row.id);
            }}
          >
            Kiểm tra lại
          </Button>
        ) : row.check === "stale" ? (
          <span className="text-xs text-muted-foreground">
            Kiểm tra trùng khi bạn rời ô này
          </span>
        ) : row.check === "running" || row.matches === null ? (
          <span className="text-xs text-muted-foreground">
            Đang kiểm tra trùng…
          </span>
        ) : row.matches.length === 0 ? (
          <span className="text-xs text-muted-foreground">Không trùng</span>
        ) : (
          <div className="flex flex-col gap-1">
            <Label htmlFor={matchId} className="text-xs">
              Đã có ứng viên cùng email hoặc số điện thoại
            </Label>
            <Select
              value={row.choice}
              disabled={disabled}
              onValueChange={(nextValue) => {
                onChoice(row.id, nextValue);
              }}
            >
              <SelectTrigger
                id={matchId}
                data-row-control="choice"
                aria-label={`Ứng viên trùng với ${row.file.name}`}
                aria-invalid={choiceInvalid || undefined}
                aria-describedby={choiceInvalid ? problemId : undefined}
                className="aria-invalid:border-destructive"
              >
                <SelectValue placeholder="Chọn cách xử lý" />
              </SelectTrigger>
              <SelectContent
                data-cv-screen=""
                data-draft-row={row.id}
                position="popper"
              >
                {row.matches.map((match) => (
                  <SelectItem key={match.id} value={match.id}>
                    Dùng ứng viên có sẵn: {match.display_name ?? "Chưa có tên"}
                    {match.email ? ` · ${match.email}` : ""}
                  </SelectItem>
                ))}
                <SelectItem value="new">Tạo mới</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </TableCell>
      <TableCell className="px-3 py-2 text-right align-top whitespace-nowrap">
        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
          {onToggle && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              aria-expanded={true}
              onClick={onToggle}
            >
              Thu gọn
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            aria-label={`Bỏ ${row.file.name} khỏi lô`}
            data-row-control="remove"
            aria-describedby={problem?.at === "remove" ? problemId : undefined}
            onClick={() => {
              onRemove(row.id);
            }}
          >
            Bỏ
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}
