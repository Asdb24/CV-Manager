/// <reference types="vite/client" />
import { createRoot, type Root } from "react-dom/client";
import { UIProvider } from "../../packages/ui/src/index";
import { MemorySessionState } from "../../packages/api-client/src/session";
import { parseCompareTarget } from "../../apps/desktop/src/compare/model";
import { ComparePage } from "../../apps/desktop/src/compare/page";
// The desktop shell's styles, so the layout checks measure the real columns.
import "../../packages/ui/src/styles.css";
import "../../packages/ui/src/reference/staff.css";
import "../../apps/desktop/src/reference-live.css";

// Explicit synthetic component fixture, never production settings/defaults. The API origin
// is answered by the spec (page.route); nothing reaches a server.
export const ORIGIN = "http://127.0.0.1:65531";
const session = new MemorySessionState({
  instanceId: "synthetic-instance",
  realmKey: "synthetic-component-realm",
  mode: "standalone",
  origin: ORIGIN,
  timeoutMs: 5_000,
});

export interface CompareProbe {
  mount(positionId: string | null, applicationIds: string[]): void;
}
declare global {
  interface Window {
    compareProbe: CompareProbe;
  }
}

let root: Root | null = null;

function render(positionId: string | null, applicationIds: string[]) {
  const element = document.getElementById("root");
  if (!element) throw new Error("COMPONENT_ROOT_MISSING");
  root ??= createRoot(element);
  root.render(
    <UIProvider appearance="reference">
      <main className="new-workspace live-workspace">
        <ComparePage
          key={`${positionId ?? ""}/${applicationIds.join(",")}`}
          session={session}
          positionId={positionId}
          applicationIds={applicationIds}
          onGoReview={() => {
            window.location.hash = "review";
          }}
        />
      </main>
    </UIProvider>,
  );
}

window.addEventListener("hashchange", () => {
  const [name, encoded, rest] = window.location.hash
    .replace(/^#/u, "")
    .split("/");
  if (name !== "compare") return;
  const target = parseCompareTarget(encoded, rest);
  render(target.positionId, target.applicationIds);
});

window.compareProbe = {
  mount(positionId, applicationIds) {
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
    render(positionId, applicationIds);
  },
};
