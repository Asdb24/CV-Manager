import type { ComponentPropsWithoutRef } from "react";

/** Heading rank of a block that appears on more than one screen at different depths. */
export type HeadingLevel = 2 | 3 | 4 | 5 | 6;

export function deeper(level: HeadingLevel): HeadingLevel {
  return level >= 6 ? 6 : ((level + 1) as HeadingLevel);
}

/** A heading whose rank the host screen chooses; its look comes from its class. */
export function LevelHeading({
  level,
  ...props
}: { level: HeadingLevel } & ComponentPropsWithoutRef<"h2">) {
  const Tag = `h${String(level)}` as "h2" | "h3" | "h4" | "h5" | "h6";
  return <Tag {...props} />;
}
