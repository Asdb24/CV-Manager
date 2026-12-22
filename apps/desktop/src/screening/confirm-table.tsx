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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/components/ui/table";
import { batchConflicts, rowProblem, type DraftRow } from "./matching";
import type { IntakePerson } from "./orchestrator";

/** The confirm table: each row prefilled from its CV and editable. */
export function ConfirmTable({
  rows,
  disabled,
  onPerson,
  onChoice,
  onRecheck,
  onRemove,
}: {
  rows: readonly DraftRow[];
  disabled: boolean;
  onPerson: (id: string, person: IntakePerson) => void;
  onChoice: (id: string, choice: string) => void;
  /** Check duplicates again for the row's current email and phone. */
  onRecheck: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const idPrefix = useId();
  const conflicts = batchConflicts(rows);

  return (
    <Table aria-label="Xác nhận ứng viên của lô">
      <TableHeader>
        <TableRow>
          <TableHead scope="col" className="px-3 py-2.5">
            Tệp CV
          </TableHead>
          <TableHead scope="col" className="px-3 py-2.5 min-w-[15.5rem]">
            Thông tin ứng viên
          </TableHead>
          <TableHead scope="col" className="px-3 py-2.5 min-w-[14.5rem]">
            Ứng viên trùng
          </TableHead>
          <TableHead scope="col" className="px-3 py-2.5 text-right">
            <span className="sr-only">Thao tác</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const problem = rowProblem(row, conflicts.get(row.id) ?? null);
          const nameId = `${idPrefix}-${row.id}-name`;
          const problemId = `${idPrefix}-${row.id}-problem`;
          const emailId = `${idPrefix}-${row.id}-email`;
          const phoneId = `${idPrefix}-${row.id}-phone`;
          const matchId = `${idPrefix}-${row.id}-match`;
          const change = (key: keyof IntakePerson, value: string) => {
            onPerson(row.id, { ...row.person, [key]: value });
          };
          const contact = (
            key: "email" | "phone",
            label: string,
            inputId: string,
          ) => (
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor={inputId} className="text-xs">
                {label}
              </Label>
              <Input
                id={inputId}
                aria-label={`${label} của ${row.file.name}`}
                value={row.person[key]}
                disabled={disabled || row.blocked !== null}
                onChange={(event) => {
                  change(key, event.target.value);
                }}
                onBlur={() => {
                  if (row.check === "stale") onRecheck(row.id);
                }}
              />
            </div>
          );

          return (
            <TableRow key={row.id}>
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
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor={nameId} className="text-xs">
                      Họ và tên
                    </Label>
                    <Input
                      id={nameId}
                      aria-label={`Họ và tên của ${row.file.name}`}
                      value={row.person.display_name}
                      disabled={disabled || row.blocked !== null}
                      aria-invalid={problem !== null || undefined}
                      aria-describedby={problem ? problemId : undefined}
                      onChange={(event) => {
                        change("display_name", event.target.value);
                      }}
                    />
                    {problem && (
                      <p
                        id={problemId}
                        role="alert"
                        className="m-0 text-xs font-medium text-destructive"
                      >
                        {problem}
                      </p>
                    )}
                  </div>
                  {contact("email", "Email", emailId)}
                  {contact("phone", "Số điện thoại", phoneId)}
                </div>
              </TableCell>
              <TableCell className="px-3 py-2 align-top">
                {row.blocked !== null ? (
                  <span className="text-xs text-muted-foreground">
                    Không nạp được tệp
                  </span>
                ) : row.check === "failed" || row.check === "stale" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    onClick={() => {
                      onRecheck(row.id);
                    }}
                  >
                    Kiểm tra lại
                  </Button>
                ) : row.check === "running" || row.matches === null ? (
                  <span className="text-xs text-muted-foreground">
                    Đang kiểm tra…
                  </span>
                ) : row.matches.length === 0 ? (
                  <span className="text-xs text-muted-foreground">
                    Không trùng
                  </span>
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
                        aria-label={`Ứng viên trùng với ${row.file.name}`}
                      >
                        <SelectValue placeholder="Chọn cách xử lý" />
                      </SelectTrigger>
                      <SelectContent data-cv-screen="" position="popper">
                        {row.matches.map((match) => (
                          <SelectItem key={match.id} value={match.id}>
                            Dùng ứng viên có sẵn:{" "}
                            {match.display_name ?? "Chưa có tên"}
                            {match.email ? ` · ${match.email}` : ""}
                          </SelectItem>
                        ))}
                        <SelectItem value="new">Tạo mới</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </TableCell>
              <TableCell className="px-3 py-2 text-right align-top">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  aria-label={`Bỏ ${row.file.name} khỏi lô`}
                  data-remove-row={row.id}
                  onClick={() => {
                    onRemove(row.id);
                  }}
                >
                  Bỏ
                </Button>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
