import type { ReactNode } from "react";
import { paragraphLength } from "./format";

/** Under a one-paragraph field: the length to be sent against its limit, then a note. */
export function ParagraphCount({
  id,
  text,
  limit,
  children,
}: {
  id: string;
  text: string;
  limit: number;
  children?: ReactNode;
}) {
  const length = paragraphLength(text);
  return (
    <p
      id={id}
      className={`m-0 text-sm leading-snug ${
        length > limit
          ? "font-medium text-destructive"
          : "text-muted-foreground"
      }`}
    >
      {length}/{limit} ký tự. {children}
    </p>
  );
}
