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
import { QuickCreateLauncher } from "../../apps/desktop/src/positions/quick-create-launcher";
import { clearQuickPositionHandoff } from "../../apps/desktop/src/positions/quick-create-flow";
import type { PositionTab } from "../../apps/desktop/src/positions/use-position-tab";

// Explicit synthetic component fixture, never production settings/defaults.
// All API requests to ORIGIN are intercepted by page.route in the Playwright spec.
export const ORIGIN = "http://127.0.0.1:65531";

export type QuickPositionPermissions = StaffAccess["permissions"];
export type QuickPositionRole = StaffAccess["identity"]["role"];

export type QuickPositionMountOptions = {
  companyId: string;
  permissions: QuickPositionPermissions;
  role?: QuickPositionRole;
  startView?: "positions" | "overview";
};

export interface QuickPositionProbe {
  mount(options: QuickPositionMountOptions): void;
  setPermissions(permissions: QuickPositionPermissions): void;
  navigate(hash: string): void;
  openPosition(companyId: string, positionId: string, tab?: PositionTab): void;
}

declare global {
  interface Window {
    quickPositionProbe: QuickPositionProbe;
  }
}

type FixtureRoute =
  { view: "overview" } | { view: "positions"; companyId: string };

function parseFixtureHash(
  hash: string,
  fallbackCompanyId: string,
): FixtureRoute {
  const cleaned = hash.replace(/^#/u, "");
  const [section, encodedId] = cleaned.split("/");
  if (section === "overview") return { view: "overview" };
  if (section !== "positions" || !encodedId) {
    return { view: "positions", companyId: fallbackCompanyId };
  }
  try {
    return { view: "positions", companyId: decodeURIComponent(encodedId) };
  } catch {
    return { view: "positions", companyId: fallbackCompanyId };
  }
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
  fallbackCompanyId,
  initialAccess,
}: {
  initialRoute: FixtureRoute;
  fallbackCompanyId: string;
  initialAccess: StaffAccess;
}) {
  const [route, setRoute] = useState<FixtureRoute>(initialRoute);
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
        parseFixtureHash(
          window.location.hash,
          previous.view === "positions"
            ? previous.companyId
            : fallbackCompanyId,
        ),
      );
    };
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [fallbackCompanyId]);

  const authority = staffAuthorityKey(session);

  function openPosition(
    companyId: string,
    positionId: string,
    tab?: PositionTab,
  ) {
    window.location.hash = `#positions/${encodeURIComponent(companyId)}`;
    setRoute({ view: "positions", companyId });
    setOpenRequest(
      tab !== undefined
        ? { companyId, positionId, tab }
        : { companyId, positionId },
    );
  }

  return (
    <UIProvider appearance="reference">
      <div className="company-workspace">
        {route.view === "overview" ? (
          <main data-cv-screen="">
            <h1 tabIndex={-1}>Tổng quan</h1>
            <QuickCreateLauncher
              session={session}
              permissions={access.permissions}
              onCreated={(created) => {
                openPosition(created.companyId, created.positionId, "criteria");
              }}
              onOpenCreatedCompany={(companyId) => {
                window.location.hash = `#positions/${encodeURIComponent(companyId)}`;
                setRoute({ view: "positions", companyId });
              }}
            />
          </main>
        ) : (
          <PositionWorkspace
            key={JSON.stringify([authority, route.companyId])}
            session={session}
            access={access}
            companyId={route.companyId}
            archived={false}
            openRequest={openRequest}
            onOpenRequestTaken={() => {
              setOpenRequest(null);
            }}
            onOpenPosition={openPosition}
            onOpenCompany={(companyId) => {
              window.location.hash = `#positions/${encodeURIComponent(companyId)}`;
              setRoute({ view: "positions", companyId });
            }}
          />
        )}
      </div>
    </UIProvider>
  );
}

window.quickPositionProbe = {
  mount(options: QuickPositionMountOptions) {
    clearQuickPositionHandoff();
    const startView = options.startView ?? "positions";
    const targetHash =
      startView === "overview"
        ? "#overview"
        : `#positions/${encodeURIComponent(options.companyId)}`;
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
    const initialRoute: FixtureRoute =
      startView === "overview"
        ? { view: "overview" }
        : { view: "positions", companyId: options.companyId };
    root.render(
      <Harness
        initialRoute={initialRoute}
        fallbackCompanyId={options.companyId}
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
  openPosition(companyId: string, positionId: string, tab?: PositionTab) {
    window.location.hash = `#positions/${encodeURIComponent(companyId)}`;
    openPositionRef?.(
      tab !== undefined
        ? { companyId, positionId, tab }
        : { companyId, positionId },
    );
  },
};
