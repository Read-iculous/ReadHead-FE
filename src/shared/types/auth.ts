/**
 * Account & identity contracts (FE-03).
 *
 * X-User-ID mode (owner decision 2026-12-05, still current 2026-12-07): the
 * client authenticates with the persistent `X-User-ID` header and named
 * profiles from `POST /profiles`. There is NO JWT/OAuth/refresh in this build —
 * the legacy JWT types below are kept only as wire documentation for the
 * contract, and NO client logic consumes them (FE-03 annotation).
 */
import type { ApiResponse, ISODateTime, UUID } from "./api";

export interface User {
  id: UUID;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  role: string;
  status: string;
  is_verified: boolean;
  created_at: ISODateTime;
  linked_accounts: string[];
  /** Dual-auth (BE-29): false = OAuth-only, the portal shows the
   * first-time-password form instead of the change form. */
  has_password: boolean;
}

/** `Envelope[UserWithVerificationResponse]` — register / PATCH profile. */
export type UserWithVerification = User & {
  verification_email_sent: boolean | null;
};

/** `POST /profiles` — development-only named profile onboarding. */
export interface ProfileCreateRequest {
  /** Trimmed, 1–150 chars, no NUL. */
  full_name: string;
  /** Optional UUID v4 for idempotent setup; conflicting IDs → 409 PROFILE_ID_CONFLICT. */
  profile_id?: UUID;
}

export type ProfileCreateResponse = ApiResponse<User>;

/**
 * @legacy JWT wire type — documented by the backend contract, unused in
 * X-User-ID mode. Do not build flows around it unless the owner re-enables
 * `DEV_USER_ID_AUTH_ENABLED=false` (then re-read extension-backend-contract §4).
 */
export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: "bearer";
  expires_in: number;
}
