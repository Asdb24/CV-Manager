import { useEffect, useSyncExternalStore } from "react";
import { Button } from "@cv/ui";
import { DesktopAccess } from "./access";
import { CompanyLogin } from "./login";
import { CompanyWorkspace } from "./workspace";
import "./style.css";

export function CompanyArea({
  access,
  selectedId,
  onSelect,
  showIdentity = true,
  presentation = "companies",
}: {
  access: DesktopAccess;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  showIdentity?: boolean;
  presentation?: "companies" | "positions";
}) {
  const snapshot = useSyncExternalStore(access.subscribe, access.snapshot);
  useEffect(() => {
    void access.initialize();
  }, [access]);
  if (!snapshot.identity || !access.session)
    return <CompanyLogin access={access} snapshot={snapshot} />;
  return (
    <>
      {showIdentity && (
        <div className="company-identity">
          <span>{snapshot.identity.login_name}</span>
          <span>
            {snapshot.identity.role === "admin"
              ? "Quản trị viên"
              : "Nhân viên tuyển dụng"}
          </span>
          <Button
            appearance="subtle"
            onClick={() => {
              void access.logout();
            }}
          >
            Đăng xuất
          </Button>
        </div>
      )}
      <CompanyWorkspace
        session={access.session}
        access={access}
        selectedId={selectedId}
        onSelect={onSelect}
        blocked={!!snapshot.message}
        presentation={presentation}
      />
    </>
  );
}
