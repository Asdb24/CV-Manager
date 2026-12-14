import { Button, Field, Input, Select } from "@cv/ui";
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
  const conflicts = batchConflicts(rows);
  return (
    <table className="screening-confirm" aria-label="Xác nhận ứng viên của lô">
      <thead>
        <tr>
          <th scope="col">Tệp CV</th>
          <th scope="col">Thông tin ứng viên</th>
          <th scope="col">Ứng viên trùng</th>
          <th scope="col">
            <span className="sr-only">Thao tác</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const problem = rowProblem(row, conflicts.get(row.id) ?? null);
          const change = (key: keyof IntakePerson, value: string) => {
            onPerson(row.id, { ...row.person, [key]: value });
          };
          const contact = (key: "email" | "phone", label: string) => (
            <Field label={label}>
              <Input
                aria-label={`${label} của ${row.file.name}`}
                value={row.person[key]}
                disabled={disabled || row.blocked !== null}
                onChange={(_, data) => {
                  change(key, data.value);
                }}
                onBlur={() => {
                  if (row.check === "stale") onRecheck(row.id);
                }}
              />
            </Field>
          );
          return (
            <tr key={row.id}>
              <td>
                {row.file.name}
                {row.note && (
                  <small className="screening-muted">{row.note}</small>
                )}
              </td>
              <td>
                <Field
                  label="Họ và tên"
                  validationState={problem ? "error" : "none"}
                  validationMessage={problem}
                >
                  <Input
                    aria-label={`Họ và tên của ${row.file.name}`}
                    value={row.person.display_name}
                    disabled={disabled || row.blocked !== null}
                    onChange={(_, data) => {
                      change("display_name", data.value);
                    }}
                  />
                </Field>
                {contact("email", "Email")}
                {contact("phone", "Số điện thoại")}
              </td>
              <td>
                {row.blocked !== null ? (
                  <span className="screening-muted">Không nạp được tệp</span>
                ) : row.check === "failed" || row.check === "stale" ? (
                  <Button
                    disabled={disabled}
                    onClick={() => {
                      onRecheck(row.id);
                    }}
                  >
                    Kiểm tra lại
                  </Button>
                ) : row.check === "running" || row.matches === null ? (
                  <span className="screening-muted">Đang kiểm tra…</span>
                ) : row.matches.length === 0 ? (
                  <span className="screening-muted">Không trùng</span>
                ) : (
                  <Field label="Đã có ứng viên cùng email hoặc số điện thoại">
                    <Select
                      aria-label={`Ứng viên trùng với ${row.file.name}`}
                      value={row.choice}
                      disabled={disabled}
                      onChange={(_, data) => {
                        onChoice(row.id, data.value);
                      }}
                    >
                      <option value="">Chọn cách xử lý</option>
                      {row.matches.map((match) => (
                        <option key={match.id} value={match.id}>
                          Dùng ứng viên có sẵn:{" "}
                          {match.display_name ?? "Chưa có tên"}
                          {match.email ? ` · ${match.email}` : ""}
                        </option>
                      ))}
                      <option value="new">Tạo mới</option>
                    </Select>
                  </Field>
                )}
              </td>
              <td>
                <Button
                  disabled={disabled}
                  aria-label={`Bỏ ${row.file.name} khỏi lô`}
                  // Found by the dialog to take focus when the row before it is removed.
                  data-remove-row={row.id}
                  onClick={() => {
                    onRemove(row.id);
                  }}
                >
                  Bỏ
                </Button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
