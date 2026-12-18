/**
 * ConflictResolverModal (FE-18) — visual diff conflict resolution dialog
 * surfaced when `POST /sync/push` returns `409 SYNC_CONFLICT`.
 *
 * Resolution modes:
 *  - **Tombstone-aware** (`server_record.is_deleted: true`, or a create that
 *    collided with an existing/tombstoned row): "Discard local changes"
 *    (recommended default — never silently resurrects the deleted row) /
 *    "Recreate on server" (fresh-id create from the local payload).
 *  - **Version conflict**: side-by-side local vs cloud diff with
 *    "Keep Local Changes" (forced override, bumped base version) /
 *    "Accept Cloud Version" (overwrite the local copy).
 *  - **Settings per-field diff**: the settings object is diffed FIELD BY
 *    FIELD — the user picks keep-mine / keep-theirs per field, and the
 *    merged result is re-pushed with a bumped version (never all-or-nothing
 *    on the whole settings blob).
 *
 * WCAG (design-system): role=alertdialog, focus enters the dialog on open
 * and cycles INSIDE it (focus trap). `Esc` DEFERS the conflict without
 * choosing — resolution stays pending, nothing is silently overwritten; a
 * "Conflict needs review" chip re-opens the dialog.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeftRight, Check, X } from "lucide-react";
import { useSyncStatusStore } from "@/shared/stores/useSyncStatusStore";
import {
  resolveAcceptCloud,
  resolveDiscardLocal,
  resolveKeepLocal,
  resolveRecreateOnServer,
  resolveSettingsMerge,
} from "@/shared/services/syncClient";

/** Readable labels for known settings fields (raw key fallback). */
const FIELD_LABELS: Record<string, string> = {
  default_provider: "Nhà cung cấp AI mặc định",
  default_model: "Mô hình mặc định",
  target_language: "Ngôn ngữ dịch",
  ui_language: "Ngôn ngữ giao diện",
  explanation_level: "Mức giải thích",
  accessibility_profile: "Hồ sơ trợ năng",
  proactive_assistance_enabled: "Trợ giúp chủ động",
  proactive_sensitivity: "Độ nhạy trợ giúp chủ động",
  data_protection_mode: "Chế độ bảo vệ dữ liệu",
  privacy_mode_enabled: "Chế độ riêng tư",
  persona: "Chân dung hỗ trợ",
  auto_quiz_enabled: "Tự tạo quiz khi đọc",
  quiz_prompt_enabled: "Gợi ý kiểm tra hiểu bài cuối bài",
  dwell_tracking_enabled: "Theo dõi thời gian đọc",
  gaze_assist_enabled: "Hỗ trợ ánh mắt",
  rerender_enabled: "Re-render trang",
  rerender_config: "Cấu hình Re-render",
  blacklisted_domains: "Danh sách miền chặn",
};

function preview(value: unknown): string {
  if (value === undefined) return "—";
  if (value === null) return "null";
  if (typeof value === "string") return value === "" ? "(trống)" : value;
  return JSON.stringify(value);
}

export function ConflictResolverModal() {
  const conflict = useSyncStatusStore((state) => state.conflict);
  const conflictPending = useSyncStatusStore((state) => state.conflictPending);
  /**
   * Esc defers the CURRENT conflict without choosing (nothing overwritten);
   * a NEW conflict (different outbox item id) re-opens automatically. The
   * open state is DERIVED from the store + this ref — no setState-in-effect.
   */
  const [deferredId, setDeferredId] = useState<number | null>(null);
  /** Per-field settings resolution: field → chosen value (keep-mine default). */
  const [fieldChoices, setFieldChoices] = useState<Record<string, unknown>>({});
  const dialogRef = useRef<HTMLDivElement>(null);

  const conflictId = conflict?.item.id ?? null;
  const open = conflictPending && conflict !== null && deferredId !== conflictId;

  useEffect(() => {
    if (!open) return;
    const focusable = dialogRef.current?.querySelector<HTMLElement>("[data-autofocus]");
    focusable?.focus();
  }, [open]);

  const settingsDiff = useMemo(() => {
    if (!conflict || conflict.item.entity_type !== "settings" || !conflict.serverRecord) return null;
    const serverPayload = (conflict.serverRecord.payload ?? {}) as Record<string, unknown>;
    const localPayload = (conflict.item.payload ?? {}) as Record<string, unknown>;
    const fields = Object.keys(localPayload).filter((key) => key !== "version");
    const rows = fields
      .filter((key) => key in serverPayload || key in localPayload)
      .map((key) => ({
        key,
        label: FIELD_LABELS[key] ?? key,
        local: localPayload[key],
        server: serverPayload[key],
        differs: preview(localPayload[key]) !== preview(serverPayload[key]),
      }));
    return rows;
  }, [conflict]);

  if (!conflict || !open) {
    if (conflictPending && conflict && deferredId === conflict.item.id) {
      return (
        <button
          type="button"
          data-rh-conflict-chip=""
          onClick={() => {
            setDeferredId(null); // re-open the same conflict
            setFieldChoices({});
          }}
          className="inline-flex items-center gap-1 rounded-full border border-amber-500/50 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-700"
        >
          <AlertTriangle size={11} aria-hidden /> Xung đột cần xem lại — bấm để xử lý
        </button>
      );
    }
    return null;
  }

  const { item, serverRecord, deletedElsewhere } = conflict;
  const isSettings = item.entity_type === "settings" && serverRecord !== null && settingsDiff !== null;

  const escapeOrTrap = (event: React.KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.stopPropagation();
      setDeferredId(item.id); // defer — pending, nothing overwritten
      return;
    }
    if (event.key !== "Tab") return;
    const focusables = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]), input") ?? [],
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      data-rh-conflict-overlay=""
      className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 p-3"
      onKeyDown={escapeOrTrap}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-label="Giải quyết xung đột đồng bộ"
        data-rh-conflict-dialog=""
        className="max-h-[85%] w-full max-w-md overflow-y-auto rounded-lg border border-border bg-card p-3 shadow-xl"
      >
        <div className="mb-2 flex items-center gap-2 text-amber-700">
          <AlertTriangle size={14} aria-hidden />
          <h2 className="text-[12px] font-semibold">
            {deletedElsewhere
              ? "Mục này đã bị xóa trên thiết bị khác"
              : "Thay đổi này vừa được cập nhật trên thiết bị khác"}
          </h2>
        </div>
        <p className="mb-3 text-[11px] text-muted-foreground">
          {deletedElsewhere
            ? "Bản ghi phía máy chủ đã bị xóa. Không có gì được khôi phục im lặng — bạn chọn cách xử lý."
            : "Chọn giữ bản của bạn hay nhận bản từ đám mây. Đồng bộ tạm dừng cho đến khi bạn quyết định."}
        </p>

        {isSettings ? (
          <div data-rh-conflict-diff="" className="mb-3 space-y-1.5">
            {settingsDiff.map((row) => (
              <div key={row.key} className="rounded border border-border p-1.5 text-[11px]">
                <div className="font-medium">{row.label}</div>
                <div className="mt-1 grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    className={`rounded px-1.5 py-1 text-left ${
                      fieldChoices[row.key] !== undefined && fieldChoices[row.key] !== row.server
                        ? "bg-sky-500/15 text-sky-700"
                        : "bg-muted/50"
                    }`}
                    onClick={() => setFieldChoices((prev) => ({ ...prev, [row.key]: row.local }))}
                  >
                    <span className="block text-[9px] uppercase text-muted-foreground">Của tôi</span>
                    {preview(row.local)}
                  </button>
                  <button
                    type="button"
                    className={`rounded px-1.5 py-1 text-left ${
                      fieldChoices[row.key] === row.server && row.server !== row.local
                        ? "bg-emerald-500/15 text-emerald-700"
                        : "bg-muted/50"
                    }`}
                    onClick={() => setFieldChoices((prev) => ({ ...prev, [row.key]: row.server }))}
                  >
                    <span className="block text-[9px] uppercase text-muted-foreground">Của đám mây</span>
                    {preview(row.server)}
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div data-rh-conflict-diff="" className="mb-3 grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded border border-sky-500/40 bg-sky-500/10 p-1.5">
              <div className="mb-1 flex items-center gap-1 text-[9px] font-semibold uppercase text-sky-700">
                <ArrowLeftRight size={9} aria-hidden /> Bản của tôi
              </div>
              <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-all">
                {preview(item.payload)}
              </pre>
            </div>
            <div className="rounded border border-emerald-500/40 bg-emerald-500/10 p-1.5">
              <div className="mb-1 flex items-center gap-1 text-[9px] font-semibold uppercase text-emerald-700">
                <Check size={9} aria-hidden /> Bản trên đám mây
              </div>
              <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-all">
                {serverRecord ? preview(serverRecord.payload) : "—"}
              </pre>
            </div>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-1.5">
          {isSettings ? (
            <button
              type="button"
              data-autofocus=""
              data-rh-conflict-push-merged=""
              className="rounded bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground"
              onClick={() => {
                const defaults = Object.fromEntries((settingsDiff ?? []).map((row) => [row.key, row.local]));
                const currentKeys = new Set((settingsDiff ?? []).map((row) => row.key));
                // Only current conflict fields count — never stale choices.
                const chosen = Object.fromEntries(
                  Object.entries(fieldChoices).filter(([key]) => currentKeys.has(key)),
                );
                void resolveSettingsMerge({ ...defaults, ...chosen });
              }}
            >
              Đẩy bản đã gộp
            </button>
          ) : deletedElsewhere ? (
            <>
              <button
                type="button"
                data-autofocus=""
                data-rh-conflict-discard=""
                className="rounded border border-border px-2.5 py-1 text-[11px] font-medium"
                onClick={() => void resolveDiscardLocal()}
              >
                <X size={10} className="mr-1 inline" aria-hidden /> Bỏ thay đổi của tôi (khuyến nghị)
              </button>
              <button
                type="button"
                data-rh-conflict-recreate=""
                className="rounded border border-amber-500/50 px-2.5 py-1 text-[11px] font-medium text-amber-700"
                onClick={() => void resolveRecreateOnServer()}
              >
                Tạo lại trên máy chủ
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                data-autofocus=""
                data-rh-conflict-keep-local=""
                className="rounded bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground"
                onClick={() => void resolveKeepLocal()}
              >
                Giữ thay đổi của tôi
              </button>
              <button
                type="button"
                data-rh-conflict-accept-cloud=""
                className="rounded border border-border px-2.5 py-1 text-[11px] font-medium"
                onClick={() => void resolveAcceptCloud()}
              >
                Nhận bản đám mây
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
