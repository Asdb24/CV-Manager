import { useState } from "react";
import { createRoot } from "react-dom/client";
import { UIProvider } from "../../packages/ui/src/index";
import { MemorySessionState } from "../../packages/api-client/src/session";
import type {
  Bounds,
  Definition,
  JD,
  JobSource,
  Quality,
} from "../../packages/api-client/src/position";
import { RubricAssistant } from "../../apps/desktop/src/positions/rubric-assistant";
import { RubricEditorBlock } from "../../apps/desktop/src/positions/rubric-panel";
import {
  initialCutoffs,
  type Cutoffs,
} from "../../apps/desktop/src/positions/rubric-policy";

// Explicit synthetic component fixtures, never production settings/defaults. The API origin
// is answered by the spec (page.route); nothing reaches a server.
export const ORIGIN = "http://127.0.0.1:65532";
const session = new MemorySessionState({
  instanceId: "synthetic-instance",
  realmKey: "synthetic-component-realm",
  mode: "standalone",
  origin: ORIGIN,
  timeoutMs: 5_000,
});
const jds = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    position_id: "00000000-0000-4000-8000-0000000000aa",
    version: 1,
    content: "SYNTHETIC JD",
    content_digest: "0".repeat(64),
    definition_digest: null,
    author_id: "00000000-0000-4000-8000-0000000000bb",
    created_at: "2026-12-01T00:00:00Z",
    source: "SYNTHETIC",
    status: "approved",
    approved_by: null,
    reference_date: null,
    previous_jd_id: null,
  },
] as JD[];
const sources = [
  {
    id: "00000000-0000-4000-8000-000000000002",
    position_id: "00000000-0000-4000-8000-0000000000aa",
    version: 1,
    previous_id: null,
    title: "SYNTHETIC nguồn",
    content: "SYNTHETIC",
    provenance: "SYNTHETIC",
    license: "SYNTHETIC",
    status: "approved",
    author_id: "00000000-0000-4000-8000-0000000000bb",
    approved_by: null,
    created_at: "2026-12-01T00:00:00Z",
    definition_digest: "0".repeat(64),
  },
] as JobSource[];
const bounds: Bounds = {
  criteria_limit: 20,
  source_limit: 32,
  interval_limit: 12,
  text_characters: 4000,
  decimal_characters: 64,
  page_size: 20,
  max_page_size: 100,
};
const blank: Definition = {
  title: "",
  jd_id: "",
  calculation: "ordinal-1-5-unknown-v1",
  unknown:
    "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
  rounding: "half_up_once_two_decimal_places",
  criteria: [],
  policy: null,
  declared_engine: null,
};

export interface RubricAssistantProbe {
  mount(): void;
}
declare global {
  interface Window {
    rubricAssistantProbe: RubricAssistantProbe;
  }
}

function Harness() {
  const [definition, setDefinition] = useState<Definition>(blank);
  const [cutoffs, setCutoffs] = useState<Cutoffs | null>(null);
  const [draft, setDraft] = useState<Definition | null>(null);
  const [report, setReport] = useState<Quality | null>(null);
  const [reviewed, setReviewed] = useState<string[]>([]);
  const [serial, setSerial] = useState(0);
  return (
    <UIProvider appearance="reference">
      <RubricAssistant
        session={session}
        companyId="00000000-0000-4000-8000-0000000000cc"
        positionId="00000000-0000-4000-8000-0000000000aa"
        jds={jds}
        sources={sources}
        defaultJdId={jds[0]?.id ?? ""}
        disabled={false}
        onApply={(next, result) => {
          setDraft(next);
          setDefinition(structuredClone(next));
          setCutoffs(initialCutoffs(next.policy));
          setReport(result.quality);
          setReviewed([]);
          setSerial((value) => value + 1);
          return true;
        }}
      />
      {draft && (
        <RubricEditorBlock
          key={serial}
          aiDraft={draft}
          definition={definition}
          cutoffs={cutoffs}
          copiedFromJd={null}
          jds={jds}
          sources={sources}
          currentJdId={jds[0]?.id ?? null}
          bounds={bounds}
          disabled={false}
          conflict={false}
          report={report}
          reviewed={reviewed}
          onDefinitionChange={setDefinition}
          onCutoffsChange={setCutoffs}
          onToggleReviewed={(ids, checked) => {
            setReviewed((old) => {
              if (checked) {
                const next = new Set(old);
                for (const id of ids) next.add(id);
                return [...next];
              }
              const remove = new Set(ids);
              return old.filter((id) => !remove.has(id));
            });
          }}
          onSave={() => {}}
        />
      )}
    </UIProvider>
  );
}

window.rubricAssistantProbe = {
  mount() {
    session.accept(session.ticket(), {
      identity: {
        instance_id: "synthetic-instance",
        tenant_id: "synthetic-tenant",
        user_id: "synthetic-user",
        session_id: "synthetic-session",
        login_name: "synthetic-recruiter",
        role: "recruiter",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        password_change_required: false,
      },
      token: "synthetic-component-only-not-a-real-token",
      password_change_required: false,
    });
    const element = document.getElementById("root");
    if (!element) throw new Error("COMPONENT_ROOT_MISSING");
    createRoot(element).render(<Harness />);
  },
};
