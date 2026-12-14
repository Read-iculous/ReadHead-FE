/**
 * Web portal error mapping (FE-20, ui/web-dashboard.md §2/§6).
 * Every mapped code resolves through i18n (`web.auth.errors.*`) so the auth
 * surfaces speak the ACTIVE interface language (validation F01-C18 / finding
 * F-R4 — the strings are no longer hardcoded Vietnamese). Unmapped codes fall
 * back to the generic banner carrying the raw `detail` (never swallow
 * unknowns).
 *
 * `toApiErrorView` also surfaces the BE envelope `field` (validation F-R2):
 * callers attribute 422 VALIDATION_ERROR messages to the named slot instead
 * of blanket-marking every input.
 */
import i18n from "i18next";
import { ApiError } from "@/shared/services/apiClient";

type ApiErrorLike = {
  status?: number;
  code?: string;
  detail?: string;
  field?: string | null;
  retryAfter?: number;
};

export interface ApiErrorView {
  status: number;
  code: string;
  detail: string;
  /** BE envelope `field` (e.g. "email" | "password" | "full_name") — null when absent. */
  field: string | null;
  retryAfter?: number;
}

/** Normalize anything thrown into an ApiError-shaped view. */
export function toApiErrorView(error: unknown): ApiErrorView {
  if (error instanceof ApiError) {
    return {
      status: error.status,
      code: error.code,
      detail: error.message,
      field: error.field,
      retryAfter: error.retryAfter,
    };
  }
  const like = (error ?? {}) as ApiErrorLike;
  return {
    status: like.status ?? 0,
    code: like.code ?? "UNKNOWN",
    detail: like.detail ?? i18n.t("web.auth.errors.unexpected"),
    field: like.field ?? null,
    retryAfter: like.retryAfter,
  };
}

/** Login/register/forgot — anti-enumeration neutral copy (§2.1/§2.2). */
export function authFlowMessage(view: ReturnType<typeof toApiErrorView>): string {
  const { status, code, detail } = view;
  if (status === 0) return i18n.t("web.auth.errors.network");
  switch (code) {
    case "INVALID_CREDENTIALS":
      return i18n.t("web.auth.errors.invalidCredentials");
    case "EMAIL_ALREADY_EXISTS":
      return i18n.t("web.auth.errors.emailMayExist");
    case "USER_SUSPENDED":
      return i18n.t("web.auth.errors.suspended");
    case "EMAIL_NOT_VERIFIED":
      return i18n.t("web.auth.errors.emailNotVerified");
    case "SERVICE_DEGRADED":
      return i18n.t("web.auth.errors.serviceDegraded");
    case "OAUTH_EMAIL_MISSING":
      return i18n.t("web.auth.errors.oauthEmailMissing");
    case "OAUTH_STATE_MISMATCH":
      return i18n.t("web.auth.errors.oauthStateMismatch");
    case "UNSUPPORTED_LANGUAGE":
      return i18n.t("web.auth.errors.unsupportedLanguage");
    case "RESET_TOKEN_EXPIRED":
    case "RESET_TOKEN_INVALID":
      // F04-C3/C4: expiry and single-use exhaustion share ONE neutral copy —
      // never hint which state the token is in.
      return i18n.t("web.auth.reset.linkInvalid");
    case "VERIFICATION_TOKEN_EXPIRED":
    case "VERIFICATION_TOKEN_INVALID":
      // F05-C2/C3/C7: same neutrality for the verify-email flow — one copy
      // covers expired, superseded and unknown tokens alike.
      return i18n.t("web.auth.verify.linkInvalid");
    case "SAME_PASSWORD":
      // F04-C6: the reset must change the secret; the link stays live.
      return i18n.t("web.auth.errors.samePassword");
    case "RATE_LIMIT_EXCEEDED": {
      const seconds = view.retryAfter ?? 0;
      if (seconds <= 0) return i18n.t("web.auth.errors.rateLimited");
      // The login lockout (F-L1) answers Retry-After up to 900s — show
      // minutes there instead of a four-digit seconds countdown.
      return seconds >= 90
        ? i18n.t("web.auth.errors.rateLimitedInMinutes", { minutes: Math.ceil(seconds / 60) })
        : i18n.t("web.auth.errors.rateLimitedIn", { seconds });
    }
    case "VALIDATION_ERROR":
      // The BE detail for schema 422s is the fixed English sentence — prefer
      // the localized generic over leaking it into a vi/en UI.
      return detail && detail !== "Request validation failed"
        ? detail
        : i18n.t("web.auth.errors.invalidData");
    default:
      return detail || i18n.t("web.auth.errors.generic");
  }
}

/** Account-change specific codes surface inline, never as a generic 400. */
export function accountChangeMessage(view: ReturnType<typeof toApiErrorView>): string {
  const { status, code } = view;
  if (status === 0) return i18n.t("web.auth.errors.network");
  switch (code) {
    case "EMAIL_ALREADY_EXISTS":
      return i18n.t("web.auth.errors.emailUsedByOther");
    case "NO_PASSWORD_SET":
      return i18n.t("web.auth.errors.noPasswordSet");
    case "INVALID_CREDENTIALS":
      return i18n.t("web.auth.errors.wrongCurrentPassword");
    case "SAME_PASSWORD":
      return i18n.t("web.auth.errors.samePassword");
    case "ADMIN_DELETE_FORBIDDEN":
      // F05-C7 (owner 2026-12-12): admin accounts cannot self-delete.
      return i18n.t("web.auth.errors.adminDeleteForbidden");
    default:
      return authFlowMessage(view);
  }
}
