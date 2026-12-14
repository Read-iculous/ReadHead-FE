/**
 * Web Portal OAuth (Spec v2 §1/§2, BE `/auth/oauth/google|github`).
 *
 * Two flows, matching how each provider verifies identity server-side:
 *  - Google: Google Identity Services (GSI) renders the official button and
 *    returns an `id_token` (JWT) → POST /auth/oauth/google {id_token}. The BE
 *    validates `aud`/`iss`/`exp` against GOOGLE_CLIENT_ID (auth_service.oauth).
 *  - GitHub: authorization-code flow. The button opens a POPUP with the real
 *    authorize URL; GitHub redirects it back to `/oauth/github/callback?code=…`
 *    (our own route). The popup hands the code to the opener via postMessage
 *    (origin-checked) and closes; the opener exchanges it. Popup-blocked
 *    fallback (§2 AC): full-page navigation to the same authorize URL, and the
 *    callback page performs the exchange itself in that tab.
 *
 * CSRF: every authorize navigation carries a random `state` persisted in
 * sessionStorage and validated before any exchange. Tokens are adopted through
 * the same store/login pipeline as the password form (§2.6 handoff included).
 */
import { apiEnvelope } from "@/shared/services/apiClient";
import { getAccessToken, getRefreshToken, setTokens, type TokenPairResponse } from "./tokenStore";

export const GOOGLE_CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "";
export const GITHUB_CLIENT_ID: string = import.meta.env.VITE_GITHUB_CLIENT_ID ?? "";

export type OAuthProvider = "google" | "github";

const STATE_KEY = "readhead_oauth_state";

/** True when the portal can offer at least one OAuth provider (§2 AC-2.1). */
export function oauthAvailable(): boolean {
  return Boolean(GOOGLE_CLIENT_ID || GITHUB_CLIENT_ID);
}

/** Cryptographically random `state` — unguessable per authorization attempt. */
export function createOAuthState(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const state = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  sessionStorage.setItem(STATE_KEY, state);
  return state;
}

/** State must match the one issued for THIS navigation (CSRF guard). */
export function consumeOAuthState(candidate: string | null): boolean {
  const issued = sessionStorage.getItem(STATE_KEY);
  sessionStorage.removeItem(STATE_KEY);
  return candidate !== null && issued !== null && candidate === issued;
}

export function buildGitHubAuthorizeUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: GITHUB_CLIENT_ID,
    redirect_uri: `${window.location.origin}/oauth/github/callback`,
    scope: "read:user user:email",
    state,
  });
  return `https://github.com/login/oauth/authorize?${params.toString()}`;
}

/** Message the GitHub callback popup posts to its opener (origin-checked). */
export interface OAuthCodeMessage {
  type: "READHEAD_OAUTH_CODE";
  provider: "github";
  code: string;
  state: string;
}

export function isOAuthCodeMessage(value: unknown): value is OAuthCodeMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as OAuthCodeMessage).type === "READHEAD_OAUTH_CODE" &&
    (value as OAuthCodeMessage).provider === "github" &&
    typeof (value as OAuthCodeMessage).code === "string" &&
    typeof (value as OAuthCodeMessage).state === "string"
  );
}

/**
 * Exchange an authorization code for the portal session (popup opener path or
 * full-page callback path — same BE endpoint). Fills the token store exactly
 * like the password form (`loginTokens`).
 */
export async function exchangeGitHubCode(code: string): Promise<void> {
  const data = await apiEnvelope<TokenPairResponse>("/auth/oauth/github", {
    method: "POST",
    public: true,
    json: { code },
  });
  setTokens(data.data?.access_token ?? "", data.data?.refresh_token ?? "");
}

/** Google GSI credential → POST /auth/oauth/google {id_token}. Same contract. */
export async function exchangeGoogleIdToken(idToken: string): Promise<void> {
  const data = await apiEnvelope<TokenPairResponse>("/auth/oauth/google", {
    method: "POST",
    public: true,
    json: { id_token: idToken },
  });
  setTokens(data.data?.access_token ?? "", data.data?.refresh_token ?? "");
}

/** True when the last exchange left an adoptable session (tokens present). */
export function hasOAuthSession(): boolean {
  return getAccessToken() !== null && getRefreshToken() !== null;
}

/** Read-only state check for render-time derivation (callback page). */
export function peekOAuthState(candidate: string | null): boolean {
  return candidate !== null && sessionStorage.getItem(STATE_KEY) === candidate;
}

export { getAccessToken, getRefreshToken };

/** GSI surface actually used by the portal button (no `any` leak). */
export interface GoogleCredentialEvent {
  credential: string;
}

interface GoogleIdApi {
  accounts: {
    id: {
      initialize(config: {
        client_id: string;
        callback: (event: GoogleCredentialEvent) => void;
        auto_select?: boolean;
      }): void;
      renderButton(
        parent: HTMLElement,
        options: { theme?: string; size?: string; text?: string; width?: number },
      ): void;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleIdApi;
  }
}

const GSI_SRC = "https://accounts.google.com/gsi/client";

/** Load GSI once; resolves false when offline/blocked (button hides itself). */
export function loadGoogleIdentityScript(): Promise<boolean> {
  if (window.google?.accounts?.id) return Promise.resolve(true);
  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SRC}"]`);
    const script = existing ?? document.createElement("script");
    const done = (ok: boolean): void => {
      script.removeEventListener("load", onLoad);
      script.removeEventListener("error", onError);
      resolve(ok && window.google?.accounts?.id !== undefined);
    };
    const onLoad = (): void => done(true);
    const onError = (): void => done(false);
    script.addEventListener("load", onLoad);
    script.addEventListener("error", onError);
    script.src = GSI_SRC;
    script.async = true;
    script.defer = true;
    if (!existing) document.head.appendChild(script);
  });
}
