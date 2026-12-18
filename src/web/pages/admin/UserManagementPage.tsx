/**
 * `/admin/users` (§5.1, FE-21) — account moderation.
 * - Table: ID, Email, Full Name, Role (DISPLAY-ONLY — ADR-019), Created,
 *   Status. NO "Last Active" column (no BE data source) and NO "revoke
 *   sessions" action (suspend/ban already revokes server-side).
 * - Search wired to the server-side `search` param (BE-27 ILIKE), debounced
 *   300ms, composing with the status filter and pagination.
 * - Status toggle with OPTIMISTIC update; `400 LAST_ADMIN_LOCKOUT` rolls
 *   back ("Cannot lock the last active administrator"); the signed-in
 *   admin's OWN row has disabled controls (`400 CANNOT_MODIFY_SELF_STATUS`
 *   is never submittable from the UI).
 * - "Send reset link": confirm dialog → neutral success toast; 429 →
 *   per-row cooldown; 404 → "User no longer exists" + table refresh.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { Badge } from "@/shared/components/ui/badge";
import { toast } from "@/shared/components/ui/use-toast";
import {
  fetchAdminUsers,
  patchAdminUserStatus,
  sendAdminResetLink,
} from "@/web/services/adminService";
import { toApiErrorView } from "@/web/lib/errorMessages";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { formatDateTime, translate } from "@/shared/i18n";
import type { AdminUserStatus, AdminUserView } from "@/web/types/admin";

const SEARCH_DEBOUNCE_MS = 300;

// Status labels resolve through i18n (`web.admin.status*`) — the pill used to
// hardcode EN while the rest of the page is Vietnamese (finding F02-C8).
const STATUS_BADGE: Record<AdminUserStatus, { labelKey: string; variant: "default" | "secondary" | "destructive" }> = {
  active: { labelKey: "web.admin.statusActive", variant: "default" },
  suspended: { labelKey: "web.admin.statusSuspended", variant: "secondary" },
  banned: { labelKey: "web.admin.statusBanned", variant: "destructive" },
};

const STATUS_ACTIONS: Array<{ value: AdminUserStatus; labelKey: string }> = [
  { value: "active", labelKey: "web.admin.statusActionActive" },
  { value: "suspended", labelKey: "web.admin.statusActionSuspended" },
  { value: "banned", labelKey: "web.admin.statusActionBanned" },
];

export function UserManagementPage(): ReactNode {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const currentUserId = useWebAuthStore((state) => state.user?.id ?? null);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState(""); // debounced
  const [statusFilter, setStatusFilter] = useState<AdminUserStatus | "">("");
  const [page, setPage] = useState(1);
  const [resetTarget, setResetTarget] = useState<AdminUserView | null>(null);
  const [resetCooldowns, setResetCooldowns] = useState<Record<string, number>>({});

  // 300ms debounce on the search box — composing with status + page.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const query = useQuery({
    queryKey: ["admin", "users", { search, status: statusFilter, page }],
    queryFn: () => fetchAdminUsers({ search, status: statusFilter, page }),
    placeholderData: (previous) => previous,
  });

  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: AdminUserStatus }) =>
      patchAdminUserStatus(id, status),
    // Optimistic: flip the row immediately; rollback on ANY failure below.
    onMutate: async ({ id, status }) => {
      await queryClient.cancelQueries({ queryKey: ["admin", "users"] });
      const previous = queryClient.getQueryData<Awaited<ReturnType<typeof fetchAdminUsers>>>(
        ["admin", "users", { search, status: statusFilter, page }],
      );
      queryClient.setQueryData<Awaited<ReturnType<typeof fetchAdminUsers>>>(
        ["admin", "users", { search, status: statusFilter, page }],
        (old) =>
          old
            ? { ...old, items: old.items.map((row) => (row.id === id ? { ...row, status } : row)) }
            : old,
      );
      return { previous };
    },
    onSuccess: (result) => {
      queryClient.setQueryData<Awaited<ReturnType<typeof fetchAdminUsers>>>(
        ["admin", "users", { search, status: statusFilter, page }],
        (old) =>
          old
            ? {
                ...old,
                items: old.items.map((row) =>
                  row.id === result.user_id ? { ...row, status: result.new_status } : row,
                ),
              }
            : old,
      );
      toast({
        variant: "success",
        title: t("web.admin.statusUpdatedToast", { label: t(STATUS_BADGE[result.new_status].labelKey) }),
      });
    },
    onError: (error: unknown, _input, context) => {
      if (context?.previous) {
        queryClient.setQueryData(["admin", "users", { search, status: statusFilter, page }], context.previous);
      }
      const view = toApiErrorView(error);
      if (view.code === "LAST_ADMIN_LOCKOUT") {
        toast({ variant: "destructive", title: translate("web.admin.lastAdmin") });
      } else if (view.code === "CANNOT_MODIFY_SELF_STATUS") {
        toast({ variant: "destructive", title: translate("web.admin.selfStatus") });
      } else if (view.code === "USER_NOT_FOUND") {
        toast({ variant: "destructive", title: translate("web.admin.userGone") });
        void query.refetch();
      } else {
        toast({ variant: "destructive", title: view.detail });
      }
    },
  });

  const sendReset = useMutation({
    mutationFn: (target: AdminUserView) => sendAdminResetLink(target.id),
    onSuccess: (message) => {
      setResetTarget(null);
      // Neutral anti-enumeration copy regardless of target existence.
      toast({ variant: "success", title: message });
    },
    onError: (error: unknown, target) => {
      const view = toApiErrorView(error);
      if (view.code === "RATE_LIMIT_EXCEEDED") {
        setResetCooldowns((current) => ({ ...current, [target.id]: 600 }));
        toast({ variant: "destructive", title: translate("web.admin.resetThrottled") });
      } else if (view.code === "USER_NOT_FOUND") {
        toast({ variant: "destructive", title: translate("web.admin.userGone") });
        void query.refetch();
      } else {
        toast({ variant: "destructive", title: view.detail });
      }
      setResetTarget(null);
    },
  });

  function onFilterSubmit(event: FormEvent): void {
    event.preventDefault(); // the debounce effect applies the filter
  }

  const rows = query.data?.items ?? [];
  const totalPages = query.data?.total_pages ?? 1;

  return (
    <section aria-label={t("web.admin.usersSection")} className="mt-8">
      <form onSubmit={onFilterSubmit} className="flex flex-wrap items-center gap-3" aria-label={t("web.admin.usersFilter")}>
        <input
          aria-label={t("web.admin.usersSearch")}
          placeholder={t("web.admin.usersSearchPlaceholder")}
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className="w-64 rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <select
          aria-label={t("web.admin.usersStatusFilter")}
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as AdminUserStatus | "");
            setPage(1);
          }}
          className="rounded-md border border-input bg-background px-3 py-2 text-sm"
        >
          <option value="">{t("web.admin.statusAll")}</option>
          <option value="active">{t("web.admin.statusActive")}</option>
          <option value="suspended">{t("web.admin.statusSuspended")}</option>
          <option value="banned">{t("web.admin.statusBanned")}</option>
        </select>
        <span className="text-sm text-muted-foreground">
          {query.data ? t("web.admin.usersTotal", { count: query.data.total }) : ""}
        </span>
      </form>

      {query.isError ? (
        <div className="mt-4">
          <ErrorBanner
            title={t("web.admin.usersLoadFailed")}
            description={toApiErrorView(query.error).detail}
            onDismiss={() => void query.refetch()}
          />
        </div>
      ) : null}

      {query.isPending ? (
        <div className="mt-4 space-y-2">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : rows.length === 0 ? (
        <div className="mt-4">
          <EmptyState title={t("web.admin.usersEmpty")} description={t("web.admin.usersEmptyHint")} />
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">{t("web.admin.colEmail")}</th>
                <th className="px-3 py-2">{t("web.admin.colName")}</th>
                <th className="px-3 py-2">{t("web.admin.colRole")}</th>
                <th className="px-3 py-2">{t("web.admin.colCreated")}</th>
                <th className="px-3 py-2">{t("web.admin.colStatus")}</th>
                <th className="px-3 py-2">{t("web.admin.colActions")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const isSelf = row.id === currentUserId;
                const cooling = (resetCooldowns[row.id] ?? 0) > 0;
                return (
                  <tr key={row.id} className="border-t border-border">
                    <td className="max-w-56 truncate px-3 py-2 font-medium text-foreground">{row.email}</td>
                    <td className="px-3 py-2">{row.full_name ?? "—"}</td>
                    <td className="px-3 py-2">{row.role}</td>
                    <td className="px-3 py-2">{formatDateTime(row.created_at, { dateStyle: "medium" })}</td>
                    <td className="px-3 py-2">
                      <Badge variant={STATUS_BADGE[row.status].variant}>{t(STATUS_BADGE[row.status].labelKey)}</Badge>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <select
                          aria-label={t("web.admin.changeStatusFor", { email: row.email })}
                          value={row.status}
                          disabled={isSelf || setStatus.isPending}
                          onChange={(e) =>
                            setStatus.mutate({ id: row.id, status: e.target.value as AdminUserStatus })
                          }
                          className="rounded-md border border-input bg-background px-2 py-1 text-xs disabled:opacity-50"
                        >
                          {STATUS_ACTIONS.map((action) => (
                            <option key={action.value} value={action.value}>
                              {t(action.labelKey)}
                            </option>
                          ))}
                        </select>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isSelf || cooling}
                          onClick={() => setResetTarget(row)}
                        >
                          {cooling ? t("web.admin.resetCooling") : t("web.admin.resetSend")}
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <nav aria-label={t("web.common.pagination")} className="mt-4 flex items-center justify-center gap-4 text-sm">
        <Button variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage((p) => p - 1)}>
          {t("web.common.prevPage")}
        </Button>
        <span className="text-muted-foreground">
          {t("web.common.pageOf", { page, total: Math.max(1, totalPages) })}
        </span>
        <Button variant="outline" disabled={page >= totalPages || query.isFetching} onClick={() => setPage((p) => p + 1)}>
          {t("web.common.nextPage")}
        </Button>
      </nav>

      <Dialog open={resetTarget !== null} onOpenChange={(open) => (!open ? setResetTarget(null) : undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("web.admin.resetTitle")}</DialogTitle>
            <DialogDescription>
              {t("web.admin.resetConfirm", { email: resetTarget?.email ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setResetTarget(null)}>
              {t("web.admin.cancel")}
            </Button>
            <Button disabled={sendReset.isPending} onClick={() => resetTarget && sendReset.mutate(resetTarget)}>
              {sendReset.isPending ? t("web.admin.sending") : t("web.admin.send")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
