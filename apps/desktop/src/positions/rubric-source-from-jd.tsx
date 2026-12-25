import { useId, useState } from "react";
import type { Bounds, JD } from "@cv/api-client/position";
import { Button } from "@cv/ui/components/ui/button";
import { Label } from "@cv/ui/components/ui/label";
import { Textarea } from "@cv/ui/components/ui/textarea";
import { C5_JD_USAGE_RIGHT, sourceDraftFromJd } from "./jd-source";
import type { SourceDraft } from "./workspace-store";

const FIELDS = [
  { key: "title", label: "Tên nguồn", rows: 2 },
  { key: "content", label: "Nội dung nguồn", rows: 3 },
  { key: "provenance", label: "Xuất xứ nguồn", rows: 2 },
  { key: "license", label: "Giấy phép / quyền sử dụng", rows: 2 },
] as const;

/**
 * Legacy helper shown only on older positions that have an approved JD but no
 * approved source yet. Staff review/edit all four fields and click to record
 * the approved source and attach it to criteria without a source.
 */
export function RubricSourceFromJd({
  jd,
  bounds,
  disabled,
  onSubmit,
}: {
  jd: JD;
  bounds: Bounds | null;
  disabled: boolean;
  onSubmit: (draft: SourceDraft) => Promise<void>;
}) {
  const idPrefix = useId();
  const [draft, setDraft] = useState<SourceDraft>(() =>
    sourceDraftFromJd(jd, C5_JD_USAGE_RIGHT),
  );

  const hasBlankField =
    draft.title.trim() === "" ||
    draft.content.trim() === "" ||
    draft.provenance.trim() === "" ||
    draft.license.trim() === "";

  return (
    <fieldset
      disabled={disabled}
      className="grid min-w-0 gap-3 rounded-[var(--radius-card,0.75rem)] border border-border bg-card p-4"
    >
      <legend className="px-1.5 text-sm font-semibold text-foreground">
        Dùng JD đã duyệt làm nguồn
      </legend>
      <p className="m-0 text-sm text-muted-foreground">
        Kiểm tra bốn ô dưới đây rồi bấm. Sửa quyền sử dụng nếu khách hàng nêu
        khác.
      </p>
      {FIELDS.map((field) => {
        const fieldId = `${idPrefix}-${field.key}`;
        return (
          <div key={field.key} className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={fieldId}>{field.label}</Label>
            <Textarea
              id={fieldId}
              rows={field.rows}
              value={draft[field.key]}
              maxLength={bounds?.text_characters}
              onChange={(event) => {
                setDraft((old) => ({
                  ...old,
                  [field.key]: event.target.value,
                }));
              }}
            />
          </div>
        );
      })}
      <div className="pt-1">
        <Button
          type="button"
          variant="default"
          disabled={disabled || hasBlankField}
          onClick={() => {
            void onSubmit({
              title: draft.title.trim(),
              content: draft.content.trim(),
              provenance: draft.provenance.trim(),
              license: draft.license.trim(),
            });
          }}
        >
          Dùng JD đã duyệt làm nguồn
        </Button>
      </div>
    </fieldset>
  );
}
