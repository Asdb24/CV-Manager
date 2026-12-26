import type {
  Application,
  ApplicationCreate,
  ApplicationMove,
  ApplicationResult,
  ApplicationStage,
} from "@cv/api-client/application";
import type { MemorySessionState, SessionTicket } from "@cv/api-client/session";
import type { Candidate } from "../candidates/client";
import { CandidateCommandVault } from "../candidates/lifecycle";

export const stageLabels: Record<ApplicationStage, string> = {
  received: "Đã nhận",
  evaluating: "Đang đánh giá",
  interview: "Phỏng vấn",
  hired: "Đã tuyển",
  not_continuing: "Không tiếp tục",
};

/** Presentation of the canonical transition table; the server decides authority. */
export function stageChoices(
  stage: ApplicationStage,
  role: string,
): ApplicationStage[] {
  switch (stage) {
    case "received":
      return ["evaluating", "not_continuing"];
    case "evaluating":
      return ["interview", "received", "not_continuing"];
    case "interview":
      return ["hired", "evaluating", "not_continuing"];
    case "hired":
    case "not_continuing":
      return role === "admin" ? ["received"] : [];
  }
}

export function stageReasonRequired(
  from: ApplicationStage,
  to: ApplicationStage,
): boolean {
  return (
    ((from === "hired" || from === "not_continuing") && to === "received") ||
    (from === "evaluating" && to === "received") ||
    (from === "interview" && to === "evaluating")
  );
}

type Completion =
  | { ok: true; value: ApplicationResult; settled: boolean }
  | { ok: false; error: unknown; settled: boolean };

export type ApplicationCommand = {
  key: string;
  authority: string;
  ticket: SessionTicket;
  candidateId: string;
  scopeId: string;
  privacyEpoch: string;
  selectionAtStart: string | null;
  active: boolean;
  completion: Promise<Completion> | null;
} & (
  | { kind: "create"; body: ApplicationCreate }
  | { kind: "move"; id: string; base: Application; body: ApplicationMove }
);

export const applicationCommands =
  new CandidateCommandVault<ApplicationCommand>();

const commandListeners = new WeakMap<MemorySessionState, Set<() => void>>();

/** Subscribes a mounted view to command vault changes for this session. */
export function subscribeApplicationCommands(
  session: MemorySessionState,
  listener: () => void,
): () => void {
  const existing = commandListeners.get(session);
  const set = existing ?? new Set<() => void>();
  if (!existing) commandListeners.set(session, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) commandListeners.delete(session);
  };
}

/** Notifies mounted views after a command begins, updates, completes, or is purged. */
export function notifyApplicationCommands(session: MemorySessionState): void {
  const set = commandListeners.get(session);
  if (!set) return;
  for (const listener of [...set]) listener();
}

function commandValidForCandidate(
  command: ApplicationCommand,
  candidate: Candidate,
): boolean {
  return (
    command.candidateId !== candidate.id ||
    (command.scopeId === candidate.scope_id &&
      command.privacyEpoch === candidate.privacy_epoch &&
      candidate.consent_status === "active" &&
      candidate.archived_at === null)
  );
}

/** Reads the active command without mutating or notifying subscribers during render. */
export function peekApplicationCommand(
  session: MemorySessionState,
  candidate: Candidate,
): ApplicationCommand | null {
  const command = applicationCommands.current(session);
  return command && commandValidForCandidate(command, candidate)
    ? command
    : null;
}

/** A new privacy scope never inherits an unresolved command or its private data. */
export function currentApplicationCommand(
  session: MemorySessionState,
  candidate: Candidate,
): ApplicationCommand | null {
  const command = applicationCommands.activate(session);
  if (command && !commandValidForCandidate(command, candidate)) {
    applicationCommands.purge(session);
    notifyApplicationCommands(session);
    return null;
  }
  return command;
}
