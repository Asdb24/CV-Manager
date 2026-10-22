export function evidenceCommand(
  args: string[],
  input?: string | Uint8Array,
): Record<string, unknown>;
export function requireEvidenceContext(): Record<string, unknown>;
export function evidenceBytes(
  name: string,
  content: Uint8Array | string,
  identical?: boolean,
): Record<string, unknown>;
export function evidenceJson(
  name: string,
  value: unknown,
): Record<string, unknown>;
export function evidenceScratch(name: string): string;
export function evidencePrivatePath(name: string): string;
