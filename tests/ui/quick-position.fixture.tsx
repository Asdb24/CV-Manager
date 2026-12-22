import type {} from "../../apps/desktop/src/env";
import { useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { UIProvider } from "../../packages/ui/src/index";
import "../../packages/ui/src/styles.css";
import { MemorySessionState } from "../../packages/api-client/src/session";
import {
  staffAuthorityKey,
  type StaffAccess,
} from "../../packages/api-client/src/company";
import {
  PositionWorkspace,
  type PositionOpenRequest,
} from "../../apps/desktop/src/positions/workspace";
import { clearQuickPositionHandoff } from "../../apps/desktop/src/positions/quick-create-flow";

// Explicit synthetic component fixture, never production settings/defaults.
// All API requests to ORIGIN are intercepted by page.route in the Playwright spec.
export const ORIGIN = "http://127.0.0.1:65531";

export type QuickPositionAppearance = "authoring" | "reference";
export type QuickPositionPermissions = StaffAccess["permissions"];
export type QuickPositionRole = StaffAccess["identity"]["role"];

export type QuickPositionMountOptions = {
  companyId: string;
  permissions: QuickPositionPermissions;
  appearance?: QuickPositionAppearance;
  role?: QuickPositionRole;
};

export interface QuickPositionProbe {
  mount(options: QuickPositionMountOptions): void;
  setPermissions(permissions: QuickPositionPermissions): void;
  navigate(hash: string): void;
  openPosition(companyId: string, positionId: string): void;
}

declare global {
  interface Window {
    quickPositionProbe: QuickPositionProbe;
  }
}

type RouteState = {
  companyId: string;
  appearance: QuickPositionAppearance;
};

function parseWorkspaceHash(hash: string, fallback: RouteState): RouteState {
  const cleaned = hash.replace(/^#/u, "");
  const [section, encodedId] = cleaned.split("/");
  if (!encodedId) return fallback;
  let decoded = encodedId;
  try {
    decoded = decodeURIComponent(encodedId);
  } catch {
    return fallback;
  }
  if (section === "positions") {
    return { companyId: decoded, appearance: "reference" };
  }
  if (section === "companies") {
    return { companyId: decoded, appearance: "authoring" };
  }
  return fallback;
}

const session = new MemorySessionState({
  instanceId: "00000000-0000-4000-8000-000000000001",
  realmKey: "synthetic-quick-position-fixture",
  mode: "standalone",
  origin: ORIGIN,
  timeoutMs: 5_000,
});

let root: Root | null = null;
let openPositionRef: ((request: PositionOpenRequest) => void) | null = null;
let updatePermissionsRef:
  ((permissions: QuickPositionPermissions) => void) | null = null;

function Harness({
  initialRoute,
  initialAccess,
}: {
  initialRoute: RouteState;
  initialAccess: StaffAccess;
}) {
  const [route, setRoute] = useState<RouteState>(initialRoute);
  const [access, setAccess] = useState<StaffAccess>(initialAccess);
  const [openRequest, setOpenRequest] = useState<PositionOpenRequest | null>(
    null,
  );

  useEffect(() => {
    openPositionRef = setOpenRequest;
    return () => {
      openPositionRef = null;
    };
  }, []);

  useEffect(() => {
    updatePermissionsRef = (permissions: QuickPositionPermissions) => {
      setAccess((previous) => ({
        ...previous,
        permissions,
      }));
    };
    return () => {
      updatePermissionsRef = null;
    };
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setRoute((previous) =>
        parseWorkspaceHash(window.location.hash, previous),
      );
    };
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
    };
  }, []);

  const authority = staffAuthorityKey(session);

  return (
    <UIProvider
      appearance={route.appearance === "reference" ? "reference" : "default"}
    >
      <div className="company-workspace">
        <PositionWorkspace
          key={JSON.stringify([authority, route.companyId, route.appearance])}
          session={session}
          access={access}
          companyId={route.companyId}
          archived={false}
          appearance={route.appearance}
          openRequest={openRequest}
          onOpenRequestTaken={() => {
            setOpenRequest(null);
          }}
        />
      </div>
    </UIProvider>
  );
}

window.quickPositionProbe = {
  mount(options: QuickPositionMountOptions) {
    clearQuickPositionHandoff();
    const appearance: QuickPositionAppearance =
      options.appearance ?? "reference";
    const section = appearance === "reference" ? "positions" : "companies";
    const targetHash = `#${section}/${encodeURIComponent(options.companyId)}`;
    window.history.replaceState(null, "", `/${targetHash}`);

    const identity: StaffAccess["identity"] = {
      instance_id: "00000000-0000-4000-8000-000000000001",
      tenant_id: "00000000-0000-4000-8000-000000000002",
      user_id: "00000000-0000-4000-8000-000000000003",
      session_id: `synthetic-session-${String(Date.now())}`,
      login_name: "synthetic-recruiter",
      role: options.role ?? "recruiter",
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      password_change_required: false,
    };
    session.accept(session.ticket(), {
      identity,
      token: "synthetic-component-only-not-a-real-token",
      password_change_required: false,
    });

    const access: StaffAccess = {
      identity,
      permissions: options.permissions,
      assignable_roles: [
        { value: "recruiter", label: "Nhân viên tuyển dụng" },
        { value: "admin", label: "Quản trị viên" },
      ],
      constraints: {
        login_min_characters: 3,
        login_max_characters: 64,
        login_pattern: "^[a-z0-9._-]+$",
        password_min_characters: 12,
        password_max_characters: 128,
        page_size: 20,
        staff_limit: 50,
      },
    };

    const element = document.getElementById("root");
    if (!element) throw new Error("COMPONENT_ROOT_MISSING");
    if (root) {
      root.unmount();
    }
    root = createRoot(element);
    root.render(
      <Harness
        initialRoute={{ companyId: options.companyId, appearance }}
        initialAccess={access}
      />,
    );
  },
  setPermissions(permissions: QuickPositionPermissions) {
    updatePermissionsRef?.(permissions);
  },
  navigate(hash: string) {
    window.location.hash = hash.startsWith("#") ? hash : `#${hash}`;
  },
  openPosition(companyId: string, positionId: string) {
    window.location.hash = `#positions/${encodeURIComponent(companyId)}`;
    openPositionRef?.({ companyId, positionId });
  },
};
