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
  { ok: true; value: ApplicationResult } | { ok: false; error: unknown };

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

/** A new privacy scope never inherits an unresolved command or its private data. */
export function currentApplicationCommand(
  session: MemorySessionState,
  candidate: Candidate,
): ApplicationCommand | null {
  const command = applicationCommands.activate(session);
  if (
    command?.candidateId === candidate.id &&
    (command.scopeId !== candidate.scope_id ||
      command.privacyEpoch !== candidate.privacy_epoch ||
      candidate.consent_status !== "active")
  ) {
    applicationCommands.purge(session);
    return null;
  }
  return command;
}
