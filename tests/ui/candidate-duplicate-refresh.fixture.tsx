import { useState } from "react";
import { createRoot } from "react-dom/client";
import { UIProvider } from "../../packages/ui/src/index";
import { MemorySessionState } from "../../packages/api-client/src/session";
import type { StaffAccess } from "../../packages/api-client/src/company";
import { DesktopAccess } from "../../apps/desktop/src/companies/access";
import { CandidateWorkspace } from "../../apps/desktop/src/candidates/workspace";
import { PdfUploads } from "../../apps/desktop/src/documents/uploads";
import {
  CandidateRequestError,
  type Candidate,
  type CandidateClient,
  type CandidateConstraints,
  type CandidateDuplicates,
} from "../../apps/desktop/src/candidates/client";

type Refresh = "empty" | "failed" | "denied" | "withdrawn" | "stale" | "outage";
export interface DuplicateRefreshProbe {
  mount(): void;
  refresh(mode: Refresh): void;
  release(): void;
  selectOther(): void;
  logout(): void;
  calls: { method: string; id: string | null }[];
}
declare global {
  interface Window {
    duplicateRefreshProbe: DuplicateRefreshProbe;
  }
}

// Explicit synthetic component fixtures, never production settings/defaults.
const identity: StaffAccess["identity"] = {
  instance_id: "synthetic-instance",
  tenant_id: "synthetic-tenant",
  user_id: "synthetic-user",
  session_id: "synthetic-session",
  login_name: "synthetic-recruiter",
  role: "recruiter",
  expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  password_change_required: false,
};
const session = new MemorySessionState({
  instanceId: identity.instance_id,
  realmKey: "synthetic-component-realm",
  mode: "standalone",
  origin: "http://127.0.0.1:65533",
  timeoutMs: 5_000,
});
const metadata: StaffAccess = {
  identity,
  permissions: ["candidate.read", "candidate.write"],
  assignable_roles: [],
  constraints: {
    password_min_characters: 12,
    password_max_characters: 128,
    login_min_characters: 3,
    login_max_characters: 32,
    login_pattern: "^[a-z][a-z0-9-]{2,31}$",
    page_size: 10,
    staff_limit: 20,
  },
};
// Fetch stays in this isolated document; no API or database exists for this test.
window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const request = input instanceof Request ? input : null;
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
  const url = new URL(input instanceof Request ? input.url : input);
  if (method === "GET" && url.pathname === "/staff/v1/access")
    return Promise.resolve(Response.json(metadata));
  if (
    method === "GET" &&
    /^\/staff\/v1\/candidates\/[^/]+\/pdfs$/u.test(url.pathname)
  )
    return Promise.resolve(Response.json({ items: [], next_after: null }));
  if (
    method === "GET" &&
    /^\/staff\/v1\/candidates\/[^/]+\/pdfs\/limits$/u.test(url.pathname)
  )
    return Promise.resolve(
      Response.json({ max_bytes: 10_000_000, queue_size: 10 }),
    );
  return Promise.reject(new Error("UNEXPECTED_COMPONENT_HTTP_REQUEST"));
};
const access = new DesktopAccess({
  profile: "test",
  execution_mode: "standalone",
  api_origin: session.context.origin,
  desktop_origin: "http://127.0.0.1:65532",
  desktop_host: "127.0.0.1",
  desktop_port: 65532,
  web_origin: "http://127.0.0.1:65531",
  web_host: "127.0.0.1",
  web_port: 65531,
  request_timeout_ms: 5_000,
  realm_key: session.context.realmKey,
  release_kind: null,
  company_ui: {
    owner_role: "workspace-admin",
    policy_version: "synthetic-component-v1",
    session_recheck_ms: 3_600_000,
  },
  screening: {
    board_poll_ms: 5_000,
    ai_queue_order: "arrival",
  },
});
const constraints: CandidateConstraints = {
  version: "candidate-v1",
  name_characters: 200,
  email_characters: 320,
  phone_characters: 64,
  source_characters: 2_000,
  reason_characters: 1_000,
  search_characters: 200,
  page_size: 10,
  max_page_size: 20,
  duplicate_limit: 10,
};
function person(id: string, name: string): Candidate {
  return {
    id,
    display_name: name,
    scope_id: `${id}-scope`,
    privacy_epoch: `${id}-epoch`,
    revision: 1,
    email: `${id}@synthetic.example.invalid`,
    phone: null,
    source_kind: "staff_entry",
    source_description: "SYNTHETIC source assertion",
    policy_pins: [],
    consent_expires_at: identity.expires_at,
    consent_status: "active",
    archived_at: null,
    eligibility: {
      can_edit: true,
      can_archive: true,
      can_restore: false,
      can_withdraw: true,
      can_renew: false,
      can_request_erasure: false,
      actual_erasure: "later_owner_required",
    },
    score: null,
  };
}
const stable = person("synthetic-stable", "SYNTHETIC selected person");
const other = person("synthetic-other", "SYNTHETIC other selected person");
const duplicate = person(
  "synthetic-duplicate",
  "SYNTHETIC withdrawn suggestion",
);
const empty: CandidateDuplicates = {
  items: [],
  limit: 10,
  automatic_merge: false,
};
const matches: CandidateDuplicates = {
  ...empty,
  items: [
    {
      id: duplicate.id,
      display_name: duplicate.display_name ?? "",
      matched_fields: ["email"],
    },
  ],
};
const calls: DuplicateRefreshProbe["calls"] = [];
let mode: Refresh | null = null;
let release: (() => void) | undefined;
let selection: ((id: string) => void) | undefined;
let invalidate: (() => void) | undefined;
function note(method: string, id: string | null = null) {
  calls.push({ method, id });
}
const unavailable = () =>
  Promise.reject(new Error("UNEXPECTED_COMPONENT_WRITE"));
const client: CandidateClient = {
  metadata: () =>
    Promise.resolve({
      constraints,
      policies: [],
      source_kinds: ["staff_entry"],
      limit: 10,
      next_after: null,
      actual_erasure: "later_owner_required",
    }),
  list: () => {
    note("list");
    if (mode === "outage")
      return Promise.reject(
        new CandidateRequestError(503, {
          code: "CANDIDATE_SERVICE_UNAVAILABLE",
          message: "SYNTHETIC outage",
          field: null,
          action: "retry_same_command",
          errors: [],
        }),
      );
    return Promise.resolve({
      constraints,
      items: [stable, other],
      next_after: null,
      limit: 10,
    });
  },
  get: (id) => {
    note("get", id);
    const record = id === other.id ? other : stable;
    return Promise.resolve(
      mode === "withdrawn" && id === stable.id
        ? {
            ...record,
            consent_status: "withdrawn",
            display_name: null,
            email: null,
            source_description: null,
            eligibility: {
              ...record.eligibility,
              can_edit: false,
              can_renew: false,
            },
          }
        : structuredClone(record),
    );
  },
  history: () =>
    Promise.resolve({ items: [], next_after_revision: null, limit: 10 }),
  duplicates: async (id) => {
    note("duplicates", id);
    if (id === other.id) return empty;
    const requested = mode;
    if (requested !== null)
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    if (requested === "failed") throw new Error("SYNTHETIC_DUPLICATES_OFFLINE");
    if (requested === "denied")
      throw new CandidateRequestError(403, {
        code: "CANDIDATE_ACCESS_DENIED",
        message: "SYNTHETIC authority denied",
        field: null,
        action: null,
        errors: [],
      });
    return requested === null || requested === "stale" ? matches : empty;
  },
  create: unavailable,
  edit: unavailable,
  archive: unavailable,
  restore: unavailable,
  withdraw: unavailable,
  renew: unavailable,
};
function Harness() {
  const [selected, setSelected] = useState(stable.id);
  const [, setRevision] = useState(0);
  selection = setSelected;
  invalidate = () => {
    setRevision((value) => value + 1);
  };
  return (
    <UIProvider appearance="reference">
      {/* The real shell provides the PDF upload queue that CandidatePdfs needs. */}
      <PdfUploads session={session} progressIntervalMs={3_600_000}>
        <CandidateWorkspace
          session={session}
          client={client}
          access={access}
          selectedId={selected}
          onSelect={(id) => {
            setSelected(id ?? stable.id);
          }}
          onOpenPositions={() => undefined}
          blocked={false}
        />
      </PdfUploads>
    </UIProvider>
  );
}
window.duplicateRefreshProbe = {
  calls,
  mount() {
    session.accept(session.ticket(), {
      identity,
      token: "synthetic-component-only-not-a-real-token",
      password_change_required: false,
    });
    const element = document.getElementById("root");
    if (!element) throw new Error("COMPONENT_ROOT_MISSING");
    createRoot(element).render(<Harness />);
  },
  refresh(value) {
    mode = value;
    window.dispatchEvent(new Event("focus"));
  },
  release() {
    if (!release) throw new Error("NO_PENDING_DUPLICATE_RESPONSE");
    release();
    release = undefined;
  },
  selectOther() {
    selection?.(other.id);
  },
  logout() {
    session.clear();
    invalidate?.();
  },
};
