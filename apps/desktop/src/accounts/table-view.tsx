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
import type { PendingAccount, StaffAccess, StaffListed } from "./commands";
import { staffLabel, staffStatus } from "./view";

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
              ? "Lỗi cấu hình quản lý tài khoản. Liên hệ quản trị viên."
              : error ||
                "Chưa mở được quản lý tài khoản. Kiểm tra kết nối rồi thử lại."}
          </p>
          <div>
            <Button
              type="button"
              size="sm"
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

export function StaffAccountsStatusCard() {
  return (
    <section data-cv-screen="" role="status" aria-label="Tài khoản nhân viên">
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
            Đang xác nhận quyền quản lý…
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
  rows: readonly StaffListed[];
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
  onEdit: (row: StaffListed) => void;
  onOpenSessions: (row: StaffListed) => void;
  onOpenReset: (row: StaffListed) => void;
  onRetryCommand: () => void;
  onReload: () => void;
  onLoadMore: () => void;
}) {
  const actionsLocked = locked || blocked;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="m-0 flex min-w-0 items-center gap-2 text-base font-semibold leading-snug text-card-foreground">
            <IconUsers
              className="size-4 text-[var(--brand-text)]"
              aria-hidden="true"
            />
            Tài khoản nhân viên
          </h2>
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
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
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
            {more
              ? `Đang hiện ${String(rows.length)} tài khoản, còn nữa`
              : `Có ${String(rows.length)} tài khoản`}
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
            {rows.map((row) => {
              const status = staffStatus(row);
              return (
                <TableRow key={row.user_id}>
                  <TableCell>
                    <strong className="font-semibold text-foreground">
                      {row.login_name}
                    </strong>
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
                      variant={status.variant}
                    >
                      {status.label}
                    </Badge>
                    {status.detail && (
                      <small className="mt-1 block text-xs text-muted-foreground">
                        {status.detail}
                      </small>
                    )}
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
                        aria-label={`Xem các lần đăng nhập của ${staffLabel(row)}`}
                        disabled={actionsLocked}
                        onClick={() => {
                          onOpenSessions(row);
                        }}
                      >
                        Các lần đăng nhập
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
              );
            })}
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
            size="sm"
            disabled={reading || blocked}
            onClick={onReload}
          >
            Tải lại danh sách
          </Button>
          {more && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={reading || blocked}
              onClick={onLoadMore}
            >
              Tải thêm tài khoản
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
