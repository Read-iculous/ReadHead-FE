/**
 * BulkWipeDialog (FE-27, FR-HIS-10) — "Delete all conversations" confirm
 * dialog. Scope-stated (conversations only, across ALL devices; reading
 * history is NOT affected) with the backup-disclosure line, one explicit
 * destructive confirm — no hidden second action.
 *
 * Focus trap (acceptance): focus enters the dialog on open, `Tab` cycles
 * inside, `Esc` cancels and focus returns to the opener (the drawer's
 * overflow trigger). The wipe reports `{deleted_count, skipped_streaming}`.
 */
import { useEffect, useRef, useState } from "react";
import { deleteAllConversationsBulk, type BulkWipeResult } from "@/shared/services/conversationHistoryService";
import { Trans, translate, useTranslation } from "@/shared/i18n";

export function BulkWipeDialog(props: {
  open: boolean;
  onClose: () => void;
  /** Called after a successful wipe so the drawer refreshes its list. */
  onWiped: (result: BulkWipeResult) => void;
}) {
  const { open, onClose, onWiped } = props;
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkWipeResult | null>(null);

  // Focus trap: focus the dialog on open, cycle Tab inside, Esc cancels and
  // returns focus to the opener (saved before any focus moved inside).
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    dialog?.focus();
    return () => {
      opener?.focus();
    };
  }, [open]);

  if (!open) return null;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab" || !dialogRef.current) return;
    const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])',
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialogRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const handleConfirm = (): void => {
    setBusy(true);
    setError(null);
    void (async () => {
      try {
        const wipe = await deleteAllConversationsBulk();
        setResult(wipe);
        onWiped(wipe);
      } catch {
        setError(translate("sidepanel.history.wipeFailed"));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <div
      data-rh-bulk-wipe-backdrop=""
      onClick={busy ? undefined : onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        backgroundColor: "rgba(0,0,0,0.45)",
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("sidepanel.history.wipeAll")}
        data-rh-bulk-wipe-dialog=""
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onClick={(event) => event.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 420,
          borderRadius: 12,
          border: "1px solid hsl(var(--rh-border))",
          backgroundColor: "hsl(var(--rh-card))",
          color: "hsl(var(--rh-foreground))",
          padding: 16,
          outline: "none",
          boxShadow: "0 20px 50px rgba(0,0,0,0.35)",
        }}
      >
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
          {t("sidepanel.history.wipeTitle")}
        </h2>
        <p style={{ margin: "10px 0 0", fontSize: 12, lineHeight: 1.55 }}>
          <Trans i18nKey="sidepanel.history.wipeBody" components={{ b: <strong /> }} />
        </p>
        <p
          data-rh-bulk-wipe-backup=""
          style={{ margin: "8px 0 0", fontSize: 11, color: "hsl(var(--rh-muted-foreground))" }}
        >
          {t("sidepanel.history.wipeBackup")}
        </p>

        {result ? (
          <div
            data-rh-bulk-wipe-result=""
            role="status"
            style={{
              marginTop: 12,
              padding: "8px 10px",
              borderRadius: 8,
              border: "1px solid hsl(var(--rh-border))",
              fontSize: 12,
            }}
          >
            {t("sidepanel.history.wipeDone", { count: result.deleted_count })}
            {result.skipped_streaming > 0
              ? ` ${t("sidepanel.history.wipeSkipped", { count: result.skipped_streaming })}`
              : ""}
          </div>
        ) : null}

        {error ? (
          <p role="alert" style={{ margin: "10px 0 0", fontSize: 12, color: "#dc2626" }}>
            {error}
          </p>
        ) : null}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            style={{
              padding: "7px 12px",
              borderRadius: 8,
              border: "1px solid hsl(var(--rh-border))",
              backgroundColor: "transparent",
              color: "hsl(var(--rh-foreground))",
              fontSize: 12,
              cursor: busy ? "wait" : "pointer",
            }}
          >
            {result ? t("sidepanel.history.closeButton") : t("sidepanel.history.cancel")}
          </button>
          {!result && (
            <button
              type="button"
              data-rh-bulk-wipe-confirm=""
              onClick={handleConfirm}
              disabled={busy}
              style={{
                padding: "7px 12px",
                borderRadius: 8,
                border: "1px solid #dc2626",
                backgroundColor: "#dc2626",
                color: "#fff",
                fontSize: 12,
                fontWeight: 600,
                cursor: busy ? "wait" : "pointer",
              }}
            >
              {busy ? t("sidepanel.history.wiping") : t("sidepanel.history.wipeAll")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
