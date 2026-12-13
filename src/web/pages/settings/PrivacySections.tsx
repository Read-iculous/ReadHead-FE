/**
 * Privacy sections (§4.3, FE-38) — Privacy Mode (turn-off confirm + session
 * banner note), Domain Blacklist (tag input, ≤100 × ≤255, no URL///:), Data
 * Protection (preflight-modal toggle, Feature H), Personalization Consent
 * (opt-in, revoke prompts the deep-link-only dialog — the portal NEVER
 * deletes personalization data implicitly) and the Privacy Center (Delete
 * All History / Delete All Conversations with `skipped_streaming` reporting /
 * Delete My Account deep-link). Every destructive action has its own confirm
 * with the exact scope + backup disclosure (FR-HIS-10).
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { Switch } from "@/shared/components/ui/switch";
import { toast } from "@/shared/components/ui/use-toast";
import { translate } from "@/shared/i18n";
import { clearAllHistory, deleteAllConversations } from "@/web/services/webPortalService";
import type { Settings } from "@/shared/types/settings";

export interface SettingsWriter {
  patch: (patch: Partial<Settings>, label?: string) => void;
  pending: boolean;
}

const BLACKLIST_MAX_ITEMS = 100;
const BLACKLIST_MAX_LEN = 255;

/** `*.bank.com` wildcards allowed; no URL scheme, no `/`, no `:`.
 * Module-scope validator → resolves through the shared i18n instance
 * (`translate`, F17-C1); the current UI language applies at call time. */
export function validateBlacklistEntry(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (!value) return translate("web.settings.blacklistErrEmpty");
  if (value.length > BLACKLIST_MAX_LEN) return translate("web.settings.blacklistErrLen");
  if (value.includes("/") || value.includes(":")) return translate("web.settings.blacklistErrUrl");
  if (/\s/.test(value)) return translate("web.settings.blacklistErrWhitespace");
  return null;
}

/** Does a stored entry cover a concrete domain? `*.bank.com` covers
 * subdomains only; a bare pattern matches exactly (F12-C2 semantics). */
function entryCoversDomain(pattern: string, domain: string): boolean {
  if (pattern.startsWith("*.")) return domain.endsWith(`.${pattern.slice(2)}`);
  return pattern === domain;
}

/** Owner-decided (2026-12-12, F12-C4): a new entry conflicts when it is an
 * exact duplicate, is covered by / covers an existing wildcard, or shares the
 * same base domain with an existing wildcard (e.g. `bank.com` vs `*.bank.com`). */
export function findBlacklistConflict(existing: readonly string[], value: string): string | null {
  const valueBare = value.startsWith("*.") ? value.slice(2) : null;
  for (const item of existing) {
    if (item === value) return item;
    if (entryCoversDomain(item, value) || entryCoversDomain(value, item)) return item;
    const itemBare = item.startsWith("*.") ? item.slice(2) : null;
    // `*.X` vs bare `X` — same base domain, overlapping coverage.
    if (valueBare !== null && itemBare === null && item === valueBare) return item;
    if (itemBare !== null && valueBare === null && value === itemBare) return item;
  }
  return null;
}

/** Paste may carry several domains at once (owner-choted 2026-12-12, F12-C9):
 * split on commas, semicolons or whitespace into separate chips. */
export function splitBlacklistInput(raw: string): string[] {
  return raw.split(/[,;\s]+/).filter((token) => token.length > 0);
}

function SettingsRow({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div>
        <p className="text-sm font-medium">{title}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Privacy Mode
// ---------------------------------------------------------------------------

export function PrivacyModeSection({ settings, writer }: { settings: Settings; writer: SettingsWriter }): ReactNode {
  const { t } = useTranslation();
  const [confirmOff, setConfirmOff] = useState(false);

  return (
    <section className="rounded-md border p-4" aria-label="Privacy Mode" data-rh-privacy-mode>
      <h3 className="mb-1 text-base font-semibold">Privacy Mode</h3>
      <SettingsRow
        title={t("web.settings.privacyModeRow")}
        hint={t("web.settings.privacyModeHint")}
      >
        <Switch
          aria-label={t("web.settings.privacyModeAria")}
          checked={settings.privacy_mode_enabled}
          disabled={writer.pending}
          onCheckedChange={(next) => {
            if (!next) {
              // OFF requires the explicit confirm (spec §4.3).
              setConfirmOff(true);
              return;
            }
            writer.patch({ privacy_mode_enabled: true }, "Privacy Mode");
          }}
        />
      </SettingsRow>
      {settings.privacy_mode_enabled ? (
        <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground" data-rh-privacy-banner>
          {t("web.settings.privacyModeBanner")}
        </p>
      ) : null}

      <Dialog open={confirmOff} onOpenChange={setConfirmOff}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("web.settings.privacyOffTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t("web.settings.privacyOffBody")}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOff(false)}>
              {t("web.settings.privacyOffKeep")}
            </Button>
            <Button
              onClick={() => {
                setConfirmOff(false);
                writer.patch({ privacy_mode_enabled: false }, "Privacy Mode");
              }}
            >
              {t("web.settings.privacyOffConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Domain Blacklist
// ---------------------------------------------------------------------------

export function BlacklistSection({ settings, writer }: { settings: Settings; writer: SettingsWriter }): ReactNode {
  const { t } = useTranslation();
  const [entry, setEntry] = useState("");
  const [error, setError] = useState<string | null>(null);

  function addEntry(event: FormEvent): void {
    event.preventDefault();
    const tokens = splitBlacklistInput(entry);
    if (tokens.length === 0) {
      setError(translate("web.settings.blacklistErrEmpty"));
      return;
    }
    for (const token of tokens) {
      const problem = validateBlacklistEntry(token);
      if (problem) {
        setError(`"${token}": ${problem}`);
        return;
      }
    }
    const values: string[] = [];
    for (const token of tokens) {
      const value = token.trim().toLowerCase();
      // Dedupe silently within one paste; conflicting with the existing list
      // is a warning (owner-decided F12-C4).
      if (values.includes(value)) continue;
      const conflict = findBlacklistConflict(settings.blacklisted_domains, value);
      if (conflict !== null) {
        setError(translate("web.settings.blacklistErrConflict", { conflict }));
        return;
      }
      values.push(value);
    }
    if (settings.blacklisted_domains.length + values.length > BLACKLIST_MAX_ITEMS) {
      setError(translate("web.settings.blacklistErrMax"));
      return;
    }
    setError(null);
    setEntry("");
    writer.patch({ blacklisted_domains: [...settings.blacklisted_domains, ...values] }, "Blacklist");
  }

  function removeEntry(value: string): void {
    writer.patch(
      { blacklisted_domains: settings.blacklisted_domains.filter((d) => d !== value) },
      "Blacklist",
    );
  }

  return (
    <section className="rounded-md border p-4" aria-label={t("web.settings.blacklistAria")} data-rh-blacklist>
      <h3 className="mb-1 text-base font-semibold">{t("web.settings.blacklistHeading")}</h3>
      <p className="text-xs text-muted-foreground">
        {t("web.settings.blacklistNote")}
      </p>
      <form className="mt-3 flex gap-2" onSubmit={addEntry}>
        <input
          type="text"
          className="w-full rounded-md border bg-background p-2 text-sm"
          placeholder={t("web.settings.blacklistPlaceholder")}
          value={entry}
          onChange={(e) => setEntry(e.target.value)}
          aria-label={t("web.settings.blacklistInputAria")}
        />
        <Button type="submit" variant="outline" disabled={writer.pending}>
          {t("web.settings.add")}
        </Button>
      </form>
      {error ? (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {settings.blacklisted_domains.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-2">
          {settings.blacklisted_domains.map((domain) => (
            <li key={domain} className="flex items-center gap-1 rounded-full bg-muted px-3 py-1 text-xs">
              {domain}
              <button
                type="button"
                aria-label={t("web.settings.blacklistRemoveAria", { domain })}
                className="text-muted-foreground hover:text-foreground"
                onClick={() => removeEntry(domain)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">{t("web.settings.blacklistEmptyList")}</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Data Protection (Feature H — preflight modal blocks by default)
// ---------------------------------------------------------------------------

export function DataProtectionSection({ settings, writer }: { settings: Settings; writer: SettingsWriter }): ReactNode {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState(false);

  return (
    <section className="rounded-md border p-4" aria-label={t("web.settings.dataProtectionAria")}>
      <h3 className="mb-1 text-base font-semibold">{t("web.settings.dataProtectionHeading")}</h3>
      <SettingsRow
        title={t("web.settings.dataProtectionRow")}
        hint={t("web.settings.dataProtectionHint")}
      >
        <Switch
          aria-label={t("web.settings.dataProtectionAria")}
          checked={settings.data_protection_mode}
          disabled={writer.pending}
          onCheckedChange={(next) => {
            if (next) {
              setConfirm(true);
              return;
            }
            writer.patch({ data_protection_mode: false }, "Data Protection");
          }}
        />
      </SettingsRow>

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("web.settings.dataProtectionTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t("web.settings.dataProtectionBody")}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              {t("web.settings.cancel")}
            </Button>
            <Button
              onClick={() => {
                setConfirm(false);
                writer.patch({ data_protection_mode: true }, "Data Protection");
              }}
            >
              {t("web.settings.enable")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Personalization Consent
// ---------------------------------------------------------------------------

/**
 * Shared revoke prompt (§4.3, FE-38 + FE-39): consent turning OFF never
 * deletes anything — it offers deep-links to the deletion surfaces and the
 * explicit PATCH only happens on the user's confirm. Used by BOTH the
 * Personalization section and the FE-39 permission summary checkbox.
 */
export function RevokeConsentDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}): ReactNode {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("web.settings.revokeTitle")}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {t("web.settings.revokeBody")}
        </p>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>
            <Link to="/dashboard" className="text-primary underline">
              {t("web.settings.revokeDeleteHistory")}
            </Link>
          </li>
          <li>
            <Link to="/highlights" className="text-primary underline">
              {t("web.settings.revokeDeleteHighlights")}
            </Link>
          </li>
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("web.settings.later")}
          </Button>
          <Button onClick={onConfirm}>{t("web.settings.revokeConfirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PersonalizationSection({ settings, writer }: { settings: Settings; writer: SettingsWriter }): ReactNode {
  const { t } = useTranslation();
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  return (
    <section className="rounded-md border p-4" aria-label={t("web.settings.personalizationAria")}>
      <h3 className="mb-1 text-base font-semibold">{t("web.settings.personalizationHeading")}</h3>
      <p className="text-xs text-muted-foreground">
        {t("web.settings.personalizationNote")}
      </p>
      <SettingsRow title={t("web.settings.personalizationRow")}>
        <Switch
          aria-label={t("web.settings.personalizationRowAria")}
          checked={settings.personalization_consent}
          disabled={writer.pending}
          onCheckedChange={(next) => {
            if (next) {
              writer.patch({ personalization_consent: true }, "Personalization");
              return;
            }
            setConfirmRevoke(true);
          }}
        />
      </SettingsRow>
      {settings.personalization_consent ? (
        <p className="text-xs text-muted-foreground">
          {t("web.settings.personalizationPrivacyNote")}
        </p>
      ) : null}

      <RevokeConsentDialog
        open={confirmRevoke}
        onOpenChange={setConfirmRevoke}
        onConfirm={() => {
          setConfirmRevoke(false);
          writer.patch({ personalization_consent: false }, "Personalization");
        }}
      />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Privacy Center
// ---------------------------------------------------------------------------

export function PrivacyCenterSection(): ReactNode {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [confirmHistory, setConfirmHistory] = useState(false);
  const [confirmConversations, setConfirmConversations] = useState(false);

  const wipeHistory = useMutation({
    mutationFn: clearAllHistory,
    onSuccess: () => {
      setConfirmHistory(false);
      toast({ title: t("web.settings.wipeHistoryDone"), description: t("web.settings.wipeHistoryDoneNote") });
      void queryClient.invalidateQueries({ queryKey: ["web"] });
    },
    onError: () => toast({ title: t("web.settings.wipeHistoryFailed"), variant: "destructive" }),
  });

  const wipeConversations = useMutation({
    mutationFn: deleteAllConversations,
    onSuccess: (result) => {
      setConfirmConversations(false);
      toast({
        title: t("web.settings.wipeConversationsDone", { count: result.deleted_count }),
        description:
          result.skipped_streaming > 0
            ? t("web.settings.wipeConversationsSkipped", { count: result.skipped_streaming })
            : undefined,
      });
      void queryClient.invalidateQueries({ queryKey: ["web"] });
    },
    onError: () => toast({ title: t("web.settings.wipeConversationsFailed"), variant: "destructive" }),
  });

  return (
    <section className="rounded-md border p-4" aria-label={t("web.settings.privacyCenterAria")} data-rh-privacy-center>
      <h3 className="mb-1 text-base font-semibold">{t("web.settings.privacyCenterHeading")}</h3>
      <p className="text-xs text-muted-foreground">
        {t("web.settings.privacyCenterNote")}
      </p>
      <ul className="mt-3 space-y-2 text-sm">
        <li className="flex items-center justify-between gap-3 rounded-md border p-3">
          <span>
            {t("web.settings.wipeHistoryRow")}
            <span className="block text-xs text-muted-foreground">
              {t("web.settings.wipeHistoryRowNote")}
            </span>
          </span>
          <Button variant="outline" size="sm" onClick={() => setConfirmHistory(true)}>
            {t("web.settings.wipeHistoryButton")}
          </Button>
        </li>
        <li className="flex items-center justify-between gap-3 rounded-md border p-3">
          <span>
            {t("web.settings.wipeConversationsRow")}
            <span className="block text-xs text-muted-foreground">
              {t("web.settings.wipeConversationsRowNote")}
            </span>
          </span>
          <Button variant="outline" size="sm" onClick={() => setConfirmConversations(true)}>
            {t("web.settings.wipeConversationsButton")}
          </Button>
        </li>
        <li className="flex items-center justify-between gap-3 rounded-md border p-3">
          <span>
            {t("web.settings.deleteAccountRow")}
            <span className="block text-xs text-muted-foreground">{t("web.settings.deleteAccountRowNote")}</span>
          </span>
          <Button variant="outline" size="sm" asChild>
            <Link to="/account">{t("web.settings.goToAccount")}</Link>
          </Button>
        </li>
        <li className="flex items-center justify-between gap-3 rounded-md border p-3">
          <span>
            {t("web.settings.exportBackupRow")}
            <span className="block text-xs text-muted-foreground">
              {t("web.settings.exportBackupRowNote")}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to="/dashboard">{t("web.settings.gdprExportLink")}</Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to="/dashboard">{t("web.settings.exportNotesLink")}</Link>
            </Button>
          </span>
        </li>
      </ul>

      <Dialog open={confirmHistory} onOpenChange={setConfirmHistory}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("web.settings.wipeHistoryTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t("web.settings.wipeHistoryBody")}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmHistory(false)}>
              {t("web.settings.cancel")}
            </Button>
            <Button variant="destructive" disabled={wipeHistory.isPending} onClick={() => wipeHistory.mutate()}>
              {t("web.settings.wipeHistoryButton")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmConversations} onOpenChange={setConfirmConversations}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("web.settings.wipeConversationsTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t("web.settings.wipeConversationsBody")}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmConversations(false)}>
              {t("web.settings.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={wipeConversations.isPending}
              onClick={() => wipeConversations.mutate()}
            >
              {t("web.settings.wipeConversationsButton")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
