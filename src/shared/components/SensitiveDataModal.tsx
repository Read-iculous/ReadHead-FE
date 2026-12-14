/**
 * SensitiveDataModal (FE-16) — default-block warning dialog.
 *
 * Two variants (spec L801):
 *  - "edit": the flagged text lives in the composer draft — shows the
 *    redacted hits + BE preview and offers Edit & Remove (focuses the
 *    composer cursor at the snippet), Override and Cancel.
 *  - "strong": the flagged text originates from page_content, which the
 *    user CANNOT edit — explicit audit-log disclaimer, ONLY Override /
 *    Cancel (no Edit path exists).
 *
 * WCAG 2.1 (design-system): role=alertdialog, focus moves into the dialog
 * on open, Tab cycles INSIDE it (focus trap), Esc closes back to the
 * composer with the draft intact. Never auto-sends anything.
 */
import { useEffect, useRef } from "react";
import { ShieldAlert } from "lucide-react";

export function SensitiveDataModal(props: {
  /** "edit" → composer-editable; "strong" → page content, no Edit. */
  variant: "edit" | "strong";
  /** BE `redacted_preview` from /ai/check-sensitive (may be null). */
  redactedPreview: string | null;
  /** Local redacted matches (snippet list, never raw secrets). */
  matches: Array<{ redacted: string; type: string }>;
  overrideBusy?: boolean;
  onEdit?: () => void;
  onOverride: () => void;
  onCancel: () => void;
}) {
  const { variant, redactedPreview, matches, overrideBusy = false, onEdit, onOverride, onCancel } = props;
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Focus the FIRST actionable control (Edit when available, else Override).
    const focusable = dialogRef.current?.querySelector<HTMLElement>("[data-autofocus]");
    focusable?.focus();
  }, []);

  return (
    <div
      data-rh-sensitive-overlay=""
      className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 p-3"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onCancel();
          return;
        }
        if (event.key !== "Tab") return;
        // Focus trap: cycle within the dialog.
        const focusables = Array.from(
          dialogRef.current?.querySelectorAll<HTMLElement>(
            "button:not([disabled]), [href]",
          ) ?? [],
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
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-label="Phát hiện thông tin nhạy cảm"
        data-rh-sensitive-modal=""
        className="w-full max-w-sm rounded-xl border border-amber-500/50 bg-card p-3 shadow-xl"
      >
        <div className="flex items-start gap-2">
          <ShieldAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-amber-600" />
          <div className="min-w-0">
            <p className="text-[12px] font-semibold text-foreground">
              Phát hiện thông tin nhạy cảm
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {variant === "edit"
                ? "Nội dung sắp gửi có thể chứa mật khẩu, khóa API hoặc thông tin cá nhân. Hãy chỉnh sửa trước khi gửi."
                : "Thông tin nhạy cảm được phát hiện trong NỘI DUNG TRANG. ReadHead không thể sửa trang — nếu tiếp tục, nội dung bị gắn cờ sẽ được gửi tới nhà cung cấp AI. Hành động này sẽ được ghi vào nhật ký kiểm toán (audit log)."}
            </p>
          </div>
        </div>

        <ul data-rh-sensitive-matches="" className="mt-2 space-y-1">
          {matches.slice(0, 4).map((match, index) => (
            <li
              key={`${match.type}-${index}`}
              className="rounded-md border border-border bg-background px-2 py-1 font-mono text-[10px] text-muted-foreground"
            >
              [{match.type}] {match.redacted}
            </li>
          ))}
        </ul>

        {redactedPreview && (
          <p
            data-rh-sensitive-preview=""
            className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-700"
          >
            Máy chủ: {redactedPreview}
          </p>
        )}

        <div className="mt-3 flex flex-wrap justify-end gap-1.5">
          {variant === "edit" && onEdit && (
            <button
              type="button"
              data-autofocus=""
              data-rh-sensitive-edit=""
              onClick={onEdit}
              className="rounded-md border border-border px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-accent"
            >
              Chỉnh sửa &amp; xóa
            </button>
          )}
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-border px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-accent"
          >
            Hủy
          </button>
          <button
            type="button"
            data-rh-sensitive-override=""
            data-autofocus={variant === "strong" ? "" : undefined}
            onClick={onOverride}
            disabled={overrideBusy}
            className="rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {overrideBusy ? "Đang gửi…" : "Vẫn gửi (ghi audit log)"}
          </button>
        </div>
      </div>
    </div>
  );
}
