import { IconUsers } from "@tabler/icons-react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/components/ui/table";
import { staffRoleLabel } from "../format";
import { AccessNotice } from "./access-notice";
import type { PendingAccount, StaffAccess, StaffRecord } from "./commands";
import { staffLabel } from "./view";

export function StaffAccountsErrorCard({
  intervalValid,
  blocked,
  error,
  onRecheck,
}: {
  intervalValid: boolean;
  blocked: boolean;
  error: string;
  onRecheck: () => void;
}) {
  return (
    <section data-cv-screen="" aria-label="Tài khoản nhân viên">
      <Card>
        <CardHeader>
          <h2 className="m-0 flex items-center gap-2 text-base font-semibold leading-snug text-card-foreground">
            <IconUsers
              className="size-4 text-[var(--brand-text)]"
              aria-hidden="true"
            />
            Tài khoản nhân viên
          </h2>
        </CardHeader>
        <CardContent className="space-y-4">
          <p
            role="alert"
            className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
          >
            {!intervalValid
              ? "Chưa thể quản lý tài khoản. Liên hệ quản trị viên để kiểm tra cấu hình."
              : error ||
                "Chưa thể quản lý tài khoản. Kiểm tra trạng thái đăng nhập và kết nối trước khi thử lại."}
          </p>
          <div>
            <Button
              type="button"
              disabled={blocked || !intervalValid}
              onClick={onRecheck}
            >
              Kiểm tra lại quyền
            </Button>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

export function StaffAccountsStatusCard({ loading }: { loading: boolean }) {
  return (
    <section
      data-cv-screen=""
      role={loading ? "status" : undefined}
      aria-label="Tài khoản nhân viên"
    >
      <Card>
        <CardHeader>
          <h2 className="m-0 flex items-center gap-2 text-base font-semibold leading-snug text-card-foreground">
            <IconUsers
              className="size-4 text-[var(--brand-text)]"
              aria-hidden="true"
            />
            Tài khoản nhân viên
          </h2>
        </CardHeader>
        <CardContent>
          <p className="m-0 text-sm text-muted-foreground">
            {loading
              ? "Đang xác nhận quyền quản lý…"
              : "Bạn chưa có quyền quản lý tài khoản nhân viên. Liên hệ quản trị viên nếu cần thay đổi quyền."}
          </p>
        </CardContent>
      </Card>
    </section>
  );
}

export function StaffAccountsCard({
  access,
  rows,
  ownId,
  more,
  reading,
  locked,
  blocked,
  stale,
  success,
  error,
  pendingCommand,
  onCreate,
  onEdit,
  onOpenSessions,
  onOpenReset,
  onRetryCommand,
  onReload,
  onLoadMore,
}: {
  access: StaffAccess;
  rows: readonly StaffRecord[];
  ownId: string | null;
  more: boolean;
  reading: boolean;
  locked: boolean;
  blocked: boolean;
  stale: boolean;
  success: string;
  error: string;
  pendingCommand: PendingAccount | null;
  onCreate: () => void;
  onEdit: (row: StaffRecord) => void;
  onOpenSessions: (row: StaffRecord) => void;
  onOpenReset: (row: StaffRecord) => void;
  onRetryCommand: () => void;
  onReload: () => void;
  onLoadMore: () => void;
}) {
  const actionsLocked = locked || blocked;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 className="m-0 flex items-center gap-2 text-base font-semibold leading-snug text-card-foreground">
              <IconUsers
                className="size-4 text-[var(--brand-text)]"
                aria-hidden="true"
              />
              Tài khoản nhân viên
            </h2>
            <p className="m-0 text-sm text-muted-foreground">
              Quản lý vai trò và trạng thái tài khoản của nhân viên.
            </p>
          </div>
          <Button
            type="button"
            disabled={actionsLocked || !access.assignable_roles.length}
            onClick={onCreate}
          >
            Thêm tài khoản
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <AccessNotice blocked={blocked} stale={stale} />
        {success && (
          <p
            role="status"
            className="m-0 rounded-[var(--radius)] border border-success/45 bg-success-soft px-3.5 py-2.5 text-sm font-medium text-success"
          >
            {success}
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
          >
            {error}
          </p>
        )}
        {pendingCommand && (
          <div
            role="status"
            className="space-y-2.5 rounded-[var(--radius)] border border-warning/45 bg-warning-soft p-3.5 text-sm"
          >
            <strong className="block font-semibold text-foreground">
              {pendingCommand.active
                ? "Đang chờ kết quả lưu"
                : "Có thao tác tài khoản chưa xác nhận kết quả"}
            </strong>
            <p className="m-0 text-muted-foreground">
              Chọn “Thử lại thao tác” để tiếp tục lần lưu đang chờ xác nhận.
            </p>
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={blocked}
                aria-disabled={pendingCommand.active || blocked}
                onClick={() => {
                  if (!pendingCommand.active && !blocked) onRetryCommand();
                }}
              >
                {pendingCommand.active ? "Đang lưu…" : "Thử lại thao tác"}
              </Button>
            </div>
          </div>
        )}

        <Table
          scrollable
          containerLabel="Danh sách tài khoản nhân viên, có thể cuộn ngang"
        >
          <TableCaption>
            Đã tải {rows.length} tài khoản; đây chưa phải tổng số
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Tên đăng nhập</TableHead>
              <TableHead>Tên hiển thị</TableHead>
              <TableHead>Vai trò</TableHead>
              <TableHead>Trạng thái</TableHead>
              <TableHead>Thao tác</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.user_id}>
                <TableCell>
                  <div className="flex flex-col gap-0.5">
                    <strong className="font-semibold text-foreground">
                      {row.login_name}
                    </strong>
                    <small className="text-xs text-muted-foreground">
                      Phiên bản {row.revision}
                    </small>
                  </div>
                </TableCell>
                <TableCell>{row.display_name ?? "Chưa đặt"}</TableCell>
                <TableCell>
                  <Badge
                    className="whitespace-nowrap"
                    variant={row.role === "admin" ? "accent" : "secondary"}
                  >
                    {staffRoleLabel(row.role)}
                  </Badge>
                </TableCell>
                <TableCell>
                  <Badge
                    className="whitespace-nowrap"
                    variant={row.active ? "success" : "destructive"}
                  >
                    {row.active ? "Đang hoạt động" : "Đã vô hiệu hóa"}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Chỉnh sửa tài khoản ${row.login_name}`}
                      disabled={actionsLocked}
                      onClick={() => {
                        onEdit(row);
                      }}
                    >
                      Chỉnh sửa
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Xem phiên đăng nhập của ${staffLabel(row)}`}
                      disabled={actionsLocked}
                      onClick={() => {
                        onOpenSessions(row);
                      }}
                    >
                      Phiên đăng nhập
                    </Button>
                    {row.user_id !== ownId && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Đặt lại mật khẩu cho ${staffLabel(row)}`}
                        disabled={actionsLocked}
                        onClick={() => {
                          onOpenReset(row);
                        }}
                      >
                        Đặt lại mật khẩu
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        {!rows.length && !reading && !error && (
          <p role="status" className="m-0 text-sm text-muted-foreground">
            Trang hiện tại chưa có tài khoản.
          </p>
        )}
        {reading && (
          <p role="status" className="m-0 text-sm text-muted-foreground">
            Đang tải danh sách tài khoản…
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            disabled={reading || blocked}
            onClick={onReload}
          >
            Tải lại danh sách
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!more || reading || blocked}
            onClick={onLoadMore}
          >
            Tải thêm tài khoản
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
