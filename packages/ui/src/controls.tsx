"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@fluentui/react-button";
import { Field } from "@fluentui/react-field";
import { Input } from "@fluentui/react-input";
import { Textarea } from "@fluentui/react-textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
} from "@fluentui/react-table";
import {
  CheckCircledIcon,
  CrossCircledIcon,
  ExclamationTriangleIcon,
  InfoCircledIcon,
  LockClosedIcon,
  ReloadIcon,
} from "@radix-ui/react-icons";

export { Field, Input, Textarea };
export { Checkbox } from "@fluentui/react-checkbox";
export { Select } from "@fluentui/react-select";

export function PatternTabs({
  label,
  items,
  selected,
  onSelect,
}: {
  label: string;
  items: readonly { key: string; label: string }[];
  selected: string;
  onSelect: (key: string) => void;
}) {
  const [focused, setFocused] = useState(selected);
  const [within, setWithin] = useState(false);
  return (
    <div
      role="tablist"
      className="cv-tab-list"
      aria-label={label}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setWithin(false);
          setFocused(selected);
        }
      }}
      onFocusCapture={() => {
        setWithin(true);
      }}
      onKeyDown={(event) => {
        const tabs = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            '[role="tab"]',
          ),
        );
        const current = tabs.findIndex((tab) => tab === document.activeElement);
        if (current < 0) return;
        let next: number;
        switch (event.key) {
          case "ArrowRight":
            next = (current + 1) % tabs.length;
            break;
          case "ArrowLeft":
            next = (current + tabs.length - 1) % tabs.length;
            break;
          case "Home":
            next = 0;
            break;
          case "End":
            next = tabs.length - 1;
            break;
          default:
            return;
        }
        event.preventDefault();
        tabs[next]?.focus();
      }}
    >
      {items.map((item) => (
        <Button
          key={item.key}
          role="tab"
          appearance="subtle"
          className="cv-pattern-tab"
          aria-selected={selected === item.key}
          id={`design-tab-${item.key}`}
          aria-controls={`design-panel-${item.key}`}
          tabIndex={(within ? focused : selected) === item.key ? 0 : -1}
          onFocus={() => {
            setFocused(item.key);
          }}
          onClick={() => {
            onSelect(item.key);
          }}
        >
          {item.label}
        </Button>
      ))}
    </div>
  );
}

export function TextField({
  label,
  value,
  onChange,
  error,
  hint,
  required = false,
  type = "text",
  multiline = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  hint?: string | undefined;
  required?: boolean;
  type?: "text" | "email" | "password";
  multiline?: boolean;
}) {
  const id = useId();
  return (
    <Field
      label={{ children: label, htmlFor: id }}
      required={required}
      hint={hint ?? null}
      validationState={error ? "error" : "none"}
      validationMessage={error ?? null}
      className="cv-field"
    >
      {multiline ? (
        <Textarea
          id={id}
          aria-label={label}
          value={value}
          onChange={(_, data) => {
            onChange(data.value);
          }}
          resize="vertical"
        />
      ) : (
        <Input
          id={id}
          aria-label={label}
          type={type}
          value={value}
          autoComplete="off"
          onChange={(_, data) => {
            onChange(data.value);
          }}
        />
      )}
    </Field>
  );
}

export function StateNotice({
  kind,
  title,
  children,
  preview = false,
  live = true,
}: {
  kind:
    "info" | "loading" | "empty" | "error" | "denied" | "conflict" | "success";
  title: string;
  children?: ReactNode;
  preview?: boolean;
  /**
   * False when a status line that stays in the page already says this: a notice mounted
   * together with its text is not read reliably, and saying it twice is noise.
   */
  live?: boolean;
}) {
  const Icon =
    kind === "success"
      ? CheckCircledIcon
      : kind === "denied"
        ? LockClosedIcon
        : kind === "error"
          ? CrossCircledIcon
          : kind === "conflict"
            ? ExclamationTriangleIcon
            : kind === "loading"
              ? ReloadIcon
              : InfoCircledIcon;
  return (
    <section
      className={`cv-notice cv-notice-${kind}`}
      role={
        !live
          ? undefined
          : kind === "error" || kind === "denied" || kind === "conflict"
            ? "alert"
            : "status"
      }
      aria-live={live ? "polite" : undefined}
    >
      <Icon aria-hidden="true" />
      <div>
        <strong>{preview ? `Ví dụ: ${title}` : title}</strong>
        {children && <div className="cv-notice-detail">{children}</div>}
      </div>
    </section>
  );
}

export function PreviewBoundary() {
  return (
    <aside className="cv-preview-boundary" aria-label="Phạm vi bản mẫu">
      <InfoCircledIcon aria-hidden="true" />
      <div>
        <strong>Mẫu thiết kế</strong>
        <span>Dữ liệu tổng hợp. Các thao tác không gửi hoặc lưu dữ liệu.</span>
      </div>
    </aside>
  );
}

export function ReviewDialog({
  trigger,
  title,
  children,
  onConfirm,
}: {
  trigger: string;
  title: string;
  children: ReactNode;
  onConfirm: () => void;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <Button
        onClick={() => {
          dialog.current?.showModal();
        }}
      >
        {trigger}
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="cv-dialog"
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
            ),
          ).filter(
            (node) =>
              node.getClientRects().length > 0 &&
              node.getAttribute("aria-disabled") !== "true",
          );
          const first = controls[0];
          const last = controls.at(-1);
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
      >
        <h2 id={titleId}>{title}</h2>
        <div className="cv-dialog-content">{children}</div>
        <div className="cv-dialog-actions">
          <Button
            onClick={() => {
              dialog.current?.close();
            }}
          >
            Đóng
          </Button>
          <Button
            appearance="primary"
            onClick={() => {
              onConfirm();
              dialog.current?.close();
            }}
          >
            Xem phản hồi
          </Button>
        </div>
      </dialog>
    </>
  );
}

export interface PreviewRecord {
  key: string;
  name: string;
  description: string;
  state: string;
}

export function RecordTable({
  title,
  records,
  onSelect,
}: {
  title: string;
  records: readonly PreviewRecord[];
  onSelect: (row: PreviewRecord) => void;
}) {
  return (
    <div
      className="cv-table-scroll"
      tabIndex={0}
      role="region"
      aria-label={`${title}, có thể cuộn ngang`}
    >
      <Table className="cv-record-table" aria-label={title}>
        <caption className="cv-table-caption">
          {title}. Dữ liệu tổng hợp.
        </caption>
        <TableHeader>
          <TableRow>
            <TableHeaderCell>Tên</TableHeaderCell>
            <TableHeaderCell>Thông tin</TableHeaderCell>
            <TableHeaderCell>Trạng thái</TableHeaderCell>
            <TableHeaderCell>Thao tác</TableHeaderCell>
          </TableRow>
        </TableHeader>
        <TableBody>
          {records.map((row) => (
            <TableRow key={row.key}>
              <TableCell className="cv-name-cell">
                <strong>{row.name}</strong>
              </TableCell>
              <TableCell>{row.description}</TableCell>
              <TableCell>
                <span className="cv-status-label">{row.state}</span>
              </TableCell>
              <TableCell>
                <Button
                  aria-label={`Xem ${row.name}`}
                  onClick={() => {
                    onSelect(row);
                  }}
                >
                  Xem
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function ReviewPane({
  document,
  evidence,
}: {
  document: ReactNode;
  evidence: ReactNode;
}) {
  return (
    <div className="cv-review-layout">
      <section className="cv-document-pane" aria-label="Bố cục PDF mẫu">
        {document}
      </section>
      <aside className="cv-evaluation-pane" aria-label="Bố cục đánh giá mẫu">
        {evidence}
      </aside>
    </div>
  );
}
