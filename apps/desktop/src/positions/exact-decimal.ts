/** The decimal syntax the server accepts: no sign, spaces, exponent or spare leading zero. */
const EXACT_DECIMAL = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u;

export function isExactDecimal(value: string, maxCharacters: number): boolean {
  return value.length <= maxCharacters && EXACT_DECIMAL.test(value);
}

/** Trims and turns a single decimal comma into a dot ("30,5" -> "30.5"). */
export function decimalInput(text: string): string {
  const trimmed = text.trim();
  return /^(?:0|[1-9][0-9]*),[0-9]+$/u.test(trimmed)
    ? trimmed.replace(",", ".")
    : trimmed;
}

/** The values as whole numbers of 10^-scale, on the one scale that fits them all. */
export function scaledExact(values: readonly string[]): {
  scale: number;
  values: bigint[];
} {
  const parts = values.map((value) => {
    const [whole = "", fraction = ""] = value.split(".");
    return { whole, fraction };
  });
  const scale = parts.reduce(
    (max, { fraction }) => Math.max(max, fraction.length),
    0,
  );
  return {
    scale,
    values: parts.map(({ whole, fraction }) =>
      BigInt(whole + fraction.padEnd(scale, "0")),
    ),
  };
}

export function sumExact(values: readonly string[]): string {
  const { scale, values: whole } = scaledExact(values);
  const digits = whole
    .reduce((sum, value) => sum + value, 0n)
    .toString()
    .padStart(scale + 1, "0");
  const integer = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale).replace(/0+$/u, "");
  return fraction === "" ? integer : `${integer}.${fraction}`;
}

export function compareExact(a: string, b: string): -1 | 0 | 1 {
  const [left = 0n, right = 0n] = scaledExact([a, b]).values;
  return left < right ? -1 : left > right ? 1 : 0;
}
