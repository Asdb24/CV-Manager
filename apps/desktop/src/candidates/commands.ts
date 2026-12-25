import type { SessionTicket } from "@cv/api-client/session";
import type {
  CandidateConsentRenew,
  CandidateCreate,
  CandidateEdit,
  CandidateGuard,
  CandidateMutationResult,
} from "./client";
import type { CandidateDraft } from "./form";
import { CandidateCommandVault } from "./lifecycle";

export type CandidateCommand = {
  ticket: SessionTicket;
  key: string;
  authority: string;
  target: string;
  draft: CandidateDraft;
  active: boolean;
  completion: Promise<
    { ok: true; value: CandidateMutationResult } | { ok: false; error: unknown }
  > | null;
} & (
  | { kind: "create"; id: null; body: CandidateCreate }
  | { kind: "edit"; id: string; body: CandidateEdit }
  | {
      kind: "archive" | "restore" | "withdraw";
      id: string;
      body: CandidateGuard;
    }
  | { kind: "renew"; id: string; body: CandidateConsentRenew }
);

export const candidateCommands = new CandidateCommandVault<CandidateCommand>();
