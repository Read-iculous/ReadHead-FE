/**
 * FE-25 Step 1 — Named profile (Spec v2 re-implement of the legacy
 * Auth→BYOK wizard; `development/shared-backend-and-onboarding.md`):
 *
 *  - "Người dùng mới": display name (1–150 chars, trimmed, no NUL) +
 *    optional server address (defaults to the bundled API origin) →
 *    `POST /profiles` with a CLIENT-GENERATED UUID v4 that is REUSED
 *    across retries (contract: same ID+name returns the existing profile —
 *    no duplicate records; the client never auto-retries the POST).
 *  - "Đã có hồ sơ": Recovery ID (the profile UUID) + server address →
 *    identity is written directly, then verified with `GET /users/me`.
 *
 * Error discipline: values are NEVER cleared on failure; a failed probe is
 * never treated as a negative answer; offline blocks submission with the
 * standard offline banner.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowRight, Check, Copy, ExternalLink, Server, ShieldCheck, UserRound } from "lucide-react";
import { ApiError } from "@/shared/services/apiClient";
import { API_ORIGIN, isExtension, normalizeApiOrigin, portalUrl } from "@/shared/services/config";
import { hasSession } from "@/shared/services/extensionTokenStore";
import { onExtensionMessage } from "@/extension/background/messageBus";
import { useAuthStore } from "@/shared/stores/useAuthStore";
import type { OnboardingDraft } from "@/shared/services/onboardingState";
import { translate, useTranslation } from "@/shared/i18n";

/**
 * FE-37 Step 0 - Auth via the Web Portal (Spec v2 §5 owner decision
 * 2026-12-07): the button deep-links to Web Portal `/login`; after a
 * successful sign-in the portal hands the token pair over through
 * `chrome.runtime.sendMessage(EXTENSION_ID, READHEAD_TOKEN_HANDOFF)` and the
 * background verifies it with `GET /users/me`, then broadcasts
 * `AUTH_HANDOFF_COMPLETED` — this step auto-advances. Credentials are never
 * typed into the extension; tokens never pass through any other origin.
 */
export interface AuthStepProps {
  /** Handoff verified — advance the wizard (JWT: skips the dev-User-ID steps). */
  onHandoffComplete: (userId: string | null) => void;
}

export function AuthStep({ onHandoffComplete }: AuthStepProps) {
  const { t } = useTranslation();
  const [connected, setConnected] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const advancedRef = useRef(false);

  // Resume: a handoff that completed while the panel was closed (or a
  // reinstall on machine 2) leaves a persisted session — show it as
  // connected and let the user continue (idempotent, Spec v2 scenario).
  useEffect(() => {
    let cancelled = false;
    void hasSession().then((has) => {
      if (!cancelled && has) setConnected(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Live handoff: the background broadcasts once the tokens are stored AND
  // verified — advance automatically ("tiếp tục wizard", §5). The verified
  // user id rides along for the identity mirror.
  useEffect(() => {
    if (!isExtension()) return undefined;
    return onExtensionMessage((message) => {
      if (message.type === "AUTH_HANDOFF_COMPLETED" && !advancedRef.current) {
        advancedRef.current = true;
        setConnected(true);
        const payload = message as { user_id?: unknown };
        onHandoffComplete(typeof payload.user_id === "string" ? payload.user_id : null);
      }
    });
  }, [onHandoffComplete]);

  function openPortalLogin(): void {
    if (isExtension()) {
      void chrome.tabs.create({ url: portalUrl("/login") });
    }
    setWaiting(true);
  }

  return (
    <section aria-label={t("extension.onboarding.authLabel")} data-rh-onboarding-auth="">
      <h2 className="text-base font-semibold text-foreground">{t("extension.onboarding.authTitle")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("extension.onboarding.authIntro")}
      </p>

      {connected ? (
        <p
          data-rh-onboarding-auth-connected=""
          className="mt-4 flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs text-foreground"
        >
          <Check size={14} className="text-primary" aria-hidden />
          {t("extension.onboarding.authConnected")}
        </p>
      ) : (
        <>
          <button
            type="button"
            onClick={openPortalLogin}
            data-rh-onboarding-auth-open=""
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
          >
            <ExternalLink size={14} aria-hidden />
            {t("extension.onboarding.authOpen")}
          </button>
          {waiting ? (
            <p data-rh-onboarding-auth-waiting="" className="mt-3 text-xs text-muted-foreground">
              {t("extension.onboarding.authWaiting")}
            </p>
          ) : null}
        </>
      )}

      <p className="mt-4 flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
        <ShieldCheck size={13} className="mt-0.5 shrink-0" aria-hidden />
        {t("extension.onboarding.authSecurity")}
      </p>

      {connected ? (
        <button
          type="button"
          onClick={() => onHandoffComplete(null)}
          data-rh-onboarding-auth-next=""
          className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
        >
          {t("extension.onboarding.continue")}
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      ) : null}
    </section>
  );
}


export const FULL_NAME_MAX = 150;

/** Contract: trim, 1–150, no NUL (server mirrors this validation). */
export function validateFullName(raw: string): string | null {
  const name = raw.trim();
  if (name.length < 1) return translate("extension.onboarding.nameRequired");
  if (name.length > FULL_NAME_MAX) return translate("extension.onboarding.nameTooLong");
  if (name.includes("\0")) return translate("extension.onboarding.nameNul");
  return null;
}

/** UUID v4 check for the restore path (the Recovery ID IS the profile ID). */
export function isValidRecoveryId(raw: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(raw.trim());
}

/** Client-generated UUID v4 for the create path (Chrome 116+, jsdom-safe). */
export function generateProfileId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // RFC 4122 v4 fallback (test/old-node environments only).
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === "8" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function FieldError({ message }: { message: string | null }): ReactNode {
  if (!message) return null;
  return (
    <p role="alert" className="mt-1 text-xs text-destructive">
      {message}
    </p>
  );
}

export interface ProfileStepProps {
  draft: OnboardingDraft;
  online: boolean;
  onDraftChange: (draft: OnboardingDraft) => void;
  /** Create/restore succeeded — the wizard advances to the Recovery step. */
  onConnected: () => void;
}

export function ProfileStep({ draft, online, onDraftChange, onConnected }: ProfileStepProps) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<"create" | "restore">(draft.mode ?? "create");
  const [fullName, setFullName] = useState(draft.fullName ?? "");
  const [serverAddress, setServerAddress] = useState(draft.serverAddress ?? "");
  const [recoveryId, setRecoveryId] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { connectProfile, setIdentity } = useAuthStore.getState();
  const isLoading = useAuthStore((state) => state.isLoading);

  const effectiveServer = useMemo(() => serverAddress.trim() || API_ORIGIN, [serverAddress]);

  const submit = async (): Promise<void> => {
    setFormError(null);
    if (!online) {
      setFormError(t("extension.onboarding.networkError"));
      return;
    }
    const parsedServer = (() => {
      try {
        return { origin: normalizeApiOrigin(effectiveServer), error: null as string | null };
      } catch (error) {
        return { origin: null, error: (error as Error).message };
      }
    })();
    setServerError(parsedServer.error);
    if (parsedServer.error || !parsedServer.origin) return;

    if (mode === "restore") {
      if (!isValidRecoveryId(recoveryId)) {
        setRecoveryError(t("extension.onboarding.recoveryIdInvalid"));
        return;
      }
      setRecoveryError(null);
      setSubmitting(true);
      try {
        // One atomic identity write (userId + per-profile server override);
        // every later request — including refreshUser below — targets it.
        await setIdentity({
          userId: recoveryId.trim().toLowerCase(),
          apiOrigin: parsedServer.origin,
        });
        await useAuthStore.getState().refreshUser(); // server truth — throws 404 on unknown ID
        onDraftChange({ ...draft, serverAddress: effectiveServer });
        onConnected();
      } catch (error) {
        // Roll back the identity write — a failed probe is not a negative
        // answer, the user stays on the step with their input intact.
        await setIdentity(null).catch(() => undefined);
        if (error instanceof ApiError) {
          setRecoveryError(
            error.status === 404
              ? t("extension.onboarding.recoveryNotFound")
              : t("extension.onboarding.recoveryFailed", { code: error.code || error.status }),
          );
        } else {
          setFormError(t("extension.onboarding.networkErrorAddress"));
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const nameProblem = validateFullName(fullName);
    setNameError(nameProblem);
    if (nameProblem) return;

    setSubmitting(true);
    try {
      const profileId = draft.profileId ?? generateProfileId();
      onDraftChange({ ...draft, profileId, fullName: fullName.trim(), serverAddress: effectiveServer, mode });
      // Retry discipline: the SAME profileId is reused (persisted in the
      // wizard draft) — the POST itself is never auto-retried. The entered
      // server rides the per-request override; on success it is persisted
      // as the identity's origin.
      await connectProfile(fullName.trim(), profileId, parsedServer.origin);
      onConnected();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 409) {
          // PROFILE_ID_CONFLICT — this UUID belongs to another account (or
          // was throttled). The same-ID retry rule only prevents duplicate
          // records on NETWORK failures; here a fresh UUID must be minted
          // or the retry would 409 again.
          onDraftChange({ ...draft, profileId: undefined });
          setFormError(t("extension.onboarding.createConflict"));
        } else {
          setFormError(t("extension.onboarding.createFailed", { code: error.code || error.status }));
        }
      } else {
        setFormError(t("extension.onboarding.networkError"));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section aria-label={t("extension.onboarding.profileLabel")} data-rh-onboarding-profile="">
      <h2 className="text-base font-semibold text-foreground">{t("extension.onboarding.title")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("extension.onboarding.intro")}
      </p>

      {/* Mode switch — create vs restore (recovery-ID path). */}
      <div className="mt-4 grid grid-cols-2 gap-2" role="tablist" aria-label={t("extension.onboarding.modeLabel")}>
        {(
          [
            ["create", t("extension.onboarding.modeNew")],
            ["restore", t("extension.onboarding.modeRestore")],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            onClick={() => {
              setMode(value);
              setFormError(null);
              onDraftChange({ ...draft, mode: value });
            }}
            className={`rounded-md border px-3 py-2 text-xs font-medium transition ${
              mode === value
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:bg-muted"
            }`}
          >
            {value === "create" ? <UserRound size={12} className="mr-1 inline" aria-hidden /> : null}
            {label}
          </button>
        ))}
      </div>

      <form
        className="mt-4 flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {mode === "create" ? (
          <label className="block text-left">
            <span className="text-xs font-medium text-foreground">{t("extension.onboarding.nameLabel")}</span>
            <input
              type="text"
              value={fullName}
              maxLength={FULL_NAME_MAX + 10}
              onChange={(event) => {
                setFullName(event.target.value);
                if (nameError) setNameError(null);
              }}
              placeholder={t("extension.onboarding.namePlaceholder")}
              autoComplete="off"
              className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
            <FieldError message={nameError} />
          </label>
        ) : (
          <label className="block text-left">
            <span className="text-xs font-medium text-foreground">{t("extension.onboarding.recoveryIdLabel")}</span>
            <input
              type="text"
              value={recoveryId}
              onChange={(event) => {
                setRecoveryId(event.target.value);
                if (recoveryError) setRecoveryError(null);
              }}
              placeholder="00000000-0000-4000-8000-000000000000"
              autoComplete="off"
              spellCheck={false}
              className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
            />
            <FieldError message={recoveryError} />
          </label>
        )}

        <label className="block text-left">
          <span className="text-xs font-medium text-foreground">
            <Server size={11} className="mr-1 inline" aria-hidden />
            {t("extension.onboarding.serverLabel")}
          </span>
          <input
            type="text"
            value={serverAddress}
            onChange={(event) => {
              setServerAddress(event.target.value);
              if (serverError) setServerError(null);
            }}
            placeholder={API_ORIGIN}
            autoComplete="off"
            spellCheck={false}
            className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
          />
          <span className="mt-1 block text-[11px] text-muted-foreground">
            {t("extension.onboarding.serverHint")}
          </span>
          <FieldError message={serverError} />
        </label>

        {!online ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground"
          >
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" aria-hidden />
            {t("extension.onboarding.offlineBanner")}
          </div>
        ) : null}

        {formError ? (
          <p role="alert" className="text-xs text-destructive">
            {formError}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={submitting || isLoading}
          data-rh-onboarding-submit=""
          className="inline-flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition disabled:opacity-50"
        >
          {mode === "create" ? t("extension.onboarding.submitCreate") : t("extension.onboarding.submitRestore")}
          <ArrowRight size={14} aria-hidden />
        </button>
      </form>
    </section>
  );
}

/** Step 2 — Recovery ID display + save confirmation (contract flow step 3). */
export interface RecoveryStepProps {
  recoveryId: string;
  serverAddress: string;
  onNext: () => void;
}

export function RecoveryStep({ recoveryId, serverAddress, onNext }: RecoveryStepProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(recoveryId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section aria-label={t("extension.onboarding.recoveryIdLabel")} data-rh-onboarding-recovery="">
      <h2 className="text-base font-semibold text-foreground">{t("extension.onboarding.recoveryTitle")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("extension.onboarding.recoveryIntro")}
      </p>

      <div className="mt-4 rounded-md border border-border bg-muted px-3 py-3">
        <p className="select-all break-all font-mono text-xs text-foreground" data-rh-onboarding-recovery-id="">
          {recoveryId}
        </p>
        <p className="mt-1 font-mono text-[11px] text-muted-foreground">{serverAddress}</p>
      </div>

      <button
        type="button"
        onClick={() => void copy()}
        className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted"
      >
        {copied ? <Check size={12} className="text-success" aria-hidden /> : <Copy size={12} aria-hidden />}
        {copied ? t("extension.onboarding.copied") : t("extension.onboarding.copyCode")}
      </button>

      <label className="mt-4 flex items-start gap-2 text-left text-xs text-foreground">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          className="mt-0.5"
        />
        <span>{t("extension.onboarding.saveConfirm")}</span>
      </label>

      <button
        type="button"
        disabled={!confirmed}
        onClick={onNext}
        data-rh-onboarding-recovery-next=""
        className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition disabled:opacity-50"
      >
        {t("extension.onboarding.continue")}
        <ArrowRight size={14} aria-hidden />
      </button>
    </section>
  );
}

/** Step 3 — Done: summary + the BYOK pointer (Web Portal owns keys, Spec v2). */
export interface DoneStepProps {
  fullName: string | null;
  /** Identity mirror failed — inline alert instead of a silent no-op click. */
  error?: string | null;
  /** Shown with the error: re-run the portal handoff with FRESH tokens. */
  onReconnect: () => void;
  onFinish: () => void;
}

export function DoneStep({ fullName, error, onReconnect, onFinish }: DoneStepProps) {
  const { t } = useTranslation();
  return (
    <section aria-label={t("extension.onboarding.doneLabel")} data-rh-onboarding-done="">
      <h2 className="text-base font-semibold text-foreground">{t("extension.onboarding.doneTitle")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {fullName ? t("extension.onboarding.doneSummary", { name: fullName }) : t("extension.onboarding.doneSummaryAnonymous")}
      </p>

      {error ? (
        <>
          <p
            role="alert"
            data-rh-onboarding-finish-error=""
            className="mt-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-left text-xs text-destructive"
          >
            {error}
          </p>
          <button
            type="button"
            onClick={onReconnect}
            data-rh-onboarding-relogin=""
            className="mt-2 inline-flex w-full items-center justify-center rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground"
          >
            {t("extension.onboarding.relogin")}
          </button>
        </>
      ) : null}

      <ul className="mt-4 flex flex-col gap-2 text-left text-xs text-foreground">
        <li className="rounded-md border border-border px-3 py-2">
          ✓ {t("extension.onboarding.doneAccountLinked")}
        </li>
        <li className="rounded-md border border-border px-3 py-2">
          ✓ {t("extension.onboarding.doneDefaultsApplied")}
        </li>
        <li className="rounded-md border border-border px-3 py-2">
          <span className="font-medium">{t("extension.onboarding.doneNextStep")}</span> {t("extension.onboarding.doneAddKeyIn")}{" "}
          <a
            href={portalUrl("/settings")}
            target="_blank"
            rel="noreferrer"
            className="text-primary underline"
          >
            {t("extension.onboarding.donePortalLink")}
          </a>{" "}
          {t("extension.onboarding.doneByokHint")}
        </li>
      </ul>

      <button
        type="button"
        onClick={onFinish}
        data-rh-onboarding-finish=""
        className="mt-4 inline-flex w-full items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
      >
        {t("extension.onboarding.startReading")}
      </button>
    </section>
  );
}
