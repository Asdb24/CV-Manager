import { useState, useSyncExternalStore } from "react";
import { IconCheck, IconShieldCheck } from "@tabler/icons-react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import { InfoHint } from "@cv/ui/components/ui/info-hint";
import type { DesktopAccess } from "./access";

const POLICY_KINDS = [
  {
    name: "Chính sách nguồn hồ sơ",
    note: "Ghi nhận nguồn tiếp nhận ứng viên trước khi lưu hồ sơ.",
  },
  {
    name: "Chính sách đồng ý dữ liệu",
    note: "Gắn phiên bản đồng ý của ứng viên với thời hạn hiệu lực.",
  },
  {
    name: "Chính sách lưu giữ hồ sơ",
    note: "Quy định thời hạn lưu giữ hồ sơ tuyển dụng.",
  },
  {
    name: "Chính sách xóa dữ liệu",
    note: "Ghi nhận biên nhận và nhật ký khi xóa hồ sơ theo yêu cầu.",
  },
  {
    name: "Chính sách giới hạn tài nguyên",
    note: "Áp dụng giới hạn kích thước và tài nguyên xử lý tệp CV.",
  },
] as const;

/**
 * Admin settings: make the five privacy policies a candidate pins, or renew them before they
 * end. The server reuses live ones and creates only the missing kinds.
 */
export function DefaultPoliciesPanel({ access }: { access: DesktopAccess }) {
  const failed = useSyncExternalStore(
    access.subscribe,
    () => access.policiesPending,
    () => access.policiesPending,
  );
  const [running, setRunning] = useState(false);
  const [made, setMade] = useState(false);
  const standalone = access.configuration.profile === "standalone";

  if (standalone && !failed) return null;
  if (standalone) {
    return (
      <section data-cv-screen="" aria-labelledby="default-policies">
        <Card>
          <CardHeader>
            <h2
              id="default-policies"
              className="m-0 flex items-center gap-2 text-base font-semibold leading-snug text-card-foreground"
            >
              <IconShieldCheck
                className="size-4 text-[var(--brand-text)]"
                aria-hidden="true"
              />
              Chính sách riêng tư mặc định
            </h2>
          </CardHeader>
          <CardContent className="space-y-4">
            <p
              role="alert"
              className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
            >
              Chưa tạo được chính sách mặc định, nên chưa thêm được ứng viên.
              Thử lại.
            </p>
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={running}
                onClick={() => {
                  setRunning(true);
                  void access.ensureDefaultPolicies().then((ok) => {
                    setMade(ok);
                    setRunning(false);
                  });
                }}
              >
                {running ? "Đang tạo…" : "Thử lại"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </section>
    );
  }

  return (
    <section data-cv-screen="" aria-labelledby="default-policies">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2
                id="default-policies"
                className="m-0 flex items-center gap-2 text-base font-semibold leading-snug text-card-foreground"
              >
                <IconShieldCheck
                  className="size-4 text-[var(--brand-text)]"
                  aria-hidden="true"
                />
                Chính sách riêng tư mặc định
              </h2>
              <InfoHint label="Thông tin Chính sách riêng tư mặc định">
                Mỗi hồ sơ ứng viên gắn với năm chính sách: nguồn, đồng ý, lưu
                giữ, xóa và giới hạn tài nguyên. Bản cài tạo sẵn chúng, có hiệu
                lực một năm. Bấm lại khi sắp hết hạn để có phiên bản mới; hồ sơ
                cũ giữ phiên bản đã gắn.
              </InfoHint>
            </div>
            <Badge variant="accent">5 nhóm chính sách</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {POLICY_KINDS.map((policy) => (
              <div
                key={policy.name}
                className="rounded-[var(--radius)] border border-border bg-muted/45 p-3.5"
              >
                <p className="m-0 text-sm font-semibold text-foreground">
                  {policy.name}
                </p>
                <p className="mt-1 mb-0 text-xs text-muted-foreground">
                  {policy.note}
                </p>
              </div>
            ))}
          </div>

          {failed && !running && (
            <p
              role="alert"
              className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
            >
              Chưa tạo được chính sách mặc định, nên chưa thêm được ứng viên.
              Thử lại.
            </p>
          )}

          {made && !failed && !running && (
            <p
              role="status"
              className="m-0 flex items-center gap-2 rounded-[var(--radius)] border border-success/35 bg-success-soft px-3.5 py-2.5 text-sm font-medium text-success"
            >
              <IconCheck className="size-4 shrink-0" aria-hidden="true" />
              <span>Chính sách mặc định đã sẵn sàng.</span>
            </p>
          )}

          <div>
            <Button
              type="button"
              variant="outline"
              disabled={running}
              onClick={() => {
                setRunning(true);
                void access.ensureDefaultPolicies().then((ok) => {
                  setMade(ok);
                  setRunning(false);
                });
              }}
            >
              {running ? "Đang tạo…" : "Tạo hoặc gia hạn chính sách"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
