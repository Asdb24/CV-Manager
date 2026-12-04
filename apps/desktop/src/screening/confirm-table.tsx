import { Button, Field, Input, Select } from "@cv/ui";
import type { Candidate } from "../candidates/client";
import type { IntakePerson } from "./orchestrator";

/** One dropped CV before anything is stored: what staff confirmed for it. */
export type DraftRow = Readonly<{
  id: string;
  file: File;
  person: IntakePerson;
  /** Active candidates with the same email or phone; null while checking. */
  matches: readonly Candidate[] | null;
  /** The last duplicate check failed: the row stays unchecked. */
  checkFailed: boolean;
  /** "" until chosen when there are matches, "new", or a matching candidate id. */
  choice: string;
  /** Why the preview could not prefill the row, if it could not. */
  note: string | null;
}>;

/** What still blocks the row; null when it can be filed. */
export function rowProblem(row: DraftRow): string | null {
  if (row.choice !== "" && row.choice !== "new") return null;
  if (!row.person.display_name.trim()) return "Nhập họ và tên.";
  if (!row.person.email.trim() && !row.person.phone.trim())
    return "Nhập email hoặc số điện thoại.";
  if (row.matches === null)
    return row.checkFailed
      ? "Chưa kiểm tra được ứng viên trùng. Bấm Kiểm tra lại."
      : "Đang kiểm tra trùng ứng viên…";
  if (row.matches.length > 0 && row.choice === "")
    return "Chọn dùng ứng viên có sẵn hay tạo mới.";
  return null;
}

/** The confirm table: each row prefilled from its CV and editable. */
export function ConfirmTable({
  rows,
  disabled,
  onChange,
  onContactEdited,
  onRemove,
}: {
  rows: readonly DraftRow[];
  disabled: boolean;
  onChange: (row: DraftRow) => void;
  /** Email or phone changed: check duplicates again. */
  onContactEdited: (row: DraftRow) => void;
  onRemove: (id: string) => void;
}) {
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
          const problem = rowProblem(row);
          const change = (key: keyof IntakePerson, value: string) => {
            onChange({ ...row, person: { ...row.person, [key]: value } });
          };
          const contact = (key: "email" | "phone", label: string) => (
            <Field label={label}>
              <Input
                aria-label={`${label} của ${row.file.name}`}
                value={row.person[key]}
                disabled={disabled}
                onChange={(_, data) => {
                  change(key, data.value);
                }}
                onBlur={() => {
                  onContactEdited(row);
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
                    disabled={disabled}
                    onChange={(_, data) => {
                      change("display_name", data.value);
                    }}
                  />
                </Field>
                {contact("email", "Email")}
                {contact("phone", "Số điện thoại")}
              </td>
              <td>
                {row.matches === null ? (
                  row.checkFailed ? (
                    <Button
                      disabled={disabled}
                      onClick={() => {
                        onContactEdited(row);
                      }}
                    >
                      Kiểm tra lại
                    </Button>
                  ) : (
                    <span className="screening-muted">Đang kiểm tra…</span>
                  )
                ) : row.matches.length === 0 ? (
                  <span className="screening-muted">Không trùng</span>
                ) : (
                  <Field label="Đã có ứng viên cùng email hoặc số điện thoại">
                    <Select
                      aria-label={`Ứng viên trùng với ${row.file.name}`}
                      value={row.choice}
                      disabled={disabled}
                      onChange={(_, data) => {
                        onChange({ ...row, choice: data.value });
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
