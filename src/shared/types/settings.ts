/**
 * Settings, BYOK vault and accessibility contracts (FE-03), synced to BE-35
 * (extension-backend-contract.md §5). Request models reject unknown fields
 * (`extra="forbid"`) — never send whole UI/store objects to the API.
 */
import type { ISODateTime, Provider, TargetLanguage, UiLanguage, UUID } from "./api";

export interface ApiKeyMeta {
  id: UUID;
  provider: Provider;
  key_hint: string;
  is_active: boolean;
  /** Present only when provider = "custom" (BE-34). */
  base_url?: string;
  last_validated_at: ISODateTime | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface ApiKeyCreateRequest {
  provider: Provider;
  /** 8–4096 characters. Never persisted client-side beyond the request. */
  api_key: string;
  /** Required when provider = "custom"; only valid for custom. */
  base_url?: string;
  /** Optional probe model; no model whitelist since BE-34. */
  model?: string;
  set_active?: boolean;
}

/** `POST /api-keys/test` (BE-34) — probe without saving anything. */
export interface ApiKeyTestRequest {
  provider: Provider;
  api_key: string;
  base_url?: string;
  model?: string;
}

export interface ApiKeyTestResult {
  valid: boolean;
  message: string;
}

export interface AccessibilityProfile {
  dyslexia_font: boolean;
  /** integer -8..24 */
  font_size_delta: number;
  /** 1..3 */
  line_spacing: number;
  bionic_reading: boolean;
  high_contrast: boolean;
}

export type ExplanationLevel = "simple" | "standard" | "expert";
export type ProactiveSensitivity = "low" | "medium" | "high";
/** BE-35 support persona. */
export type Persona = "general" | "student" | "researcher" | "accessibility" | "language_learner";
/** FE-34 chat-surface presentation (Spec v2 §3.6, live since BE-36). */
export type PresentationMode = "bubble" | "side_panel";
/** BE-38: @chenglou/pretext Reader-overlay font family options. */
export type RerenderFontFamily = "OpenDyslexic" | "system_sans" | "system_serif";
/** BE-38: pretext `wordBreak` option. */
export type RerenderWordBreak = "normal" | "keep-all";

/**
 * BE-38: the full @chenglou/pretext parameter surface for the Reader overlay,
 * exposed verbatim (owner decision 18/12 — NOT mapped onto the legacy
 * `accessibility_profile`). The overlay paints only after the user presses
 * the on-page Re-render button (`rerender_enabled` gates button + sub-rows).
 * Optional so records from BE versions before BE-38 hydrate cleanly.
 */
export interface RerenderConfig {
  font_family: RerenderFontFamily;
  /** px, 12..28. */
  font_size: number;
  /** CSS px, -0.5..4. */
  letter_spacing: number;
  /** Multiplier — design-system presets 1.5/1.75/2.0. */
  line_height: number;
  bionic: boolean;
  /** Bold prefix ratio, 0.1..0.6. */
  bionic_ratio: number;
  /** Pretext `maxWidth` in px, 320..800. */
  column_width: number;
  word_break: RerenderWordBreak;
}

export interface Settings {
  id: UUID;
  /** Response nullable; PATCH never accepts null. */
  default_provider: Provider | null;
  default_model: string;
  target_language: TargetLanguage;
  ui_language: UiLanguage;
  /**
   * BE-37 (F16-C2): UI theme for the web portal + extension surfaces.
   * Optional so records from BE versions before BE-37 (and the pre-sync
   * local cache) fall back to the device's localStorage choice.
   */
  ui_theme?: "light" | "dark";
  explanation_level: ExplanationLevel;
  accessibility_profile: AccessibilityProfile;
  proactive_assistance_enabled: boolean;
  proactive_sensitivity: ProactiveSensitivity;
  data_protection_mode: boolean;
  privacy_mode_enabled: boolean;
  /** BE-35, default "general". */
  persona: Persona;
  /** BE-35, default true. */
  dwell_tracking_enabled: boolean;
  /**
   * BE-35, default false — FE-36 auto-gen quiz theo dwell (opt-in; the
   * Web Portal toggle ships with the 5c settings restructure, FE-38).
   */
  auto_quiz_enabled: boolean;
  /**
   * Per-feature opt-out for the FE-13 bottom-of-article quiz completion
   * prompt ("Bạn đã đọc gần hết bài — kiểm tra mức độ hiểu bài?"). Default
   * TRUE (keep the prompt). Optional so records from BE versions before the
   * field landed hydrate cleanly — readers MUST treat undefined as enabled
   * (`!== false`, matching the fail-open pattern). A sub-setting of
   * `proactive_assistance_enabled` in the Settings UI only; the BE field is
   * independent by design.
   */
  quiz_prompt_enabled?: boolean;
  /** BE-35, default false — gaze-adaptive placeholder (client not implemented). */
  gaze_assist_enabled: boolean;
  /** Max 100 hostname/patterns, ≤255 chars each, no URLs, no `/` or `:`. */
  blacklisted_domains: string[];
  /**
   * FE-34 chat-surface presentation ("Kiểu trình bày", Web Portal 5c).
   * Default `"bubble"` (owner decision 2026-12-07). Optional in the TS type
   * so records from BE versions before BE-36 hydrate cleanly — readers
   * MUST go through `resolvePresentationMode` for the default.
   */
  presentation_mode?: PresentationMode;
  /** BE-38, default false — gates the on-page Re-render button + sub-rows. */
  rerender_enabled?: boolean;
  /** BE-38 pretext parameter surface; readers must default pre-BE-38 records. */
  rerender_config?: RerenderConfig;
  /** Optimistic-concurrency version; stale → 409 SETTINGS_VERSION_CONFLICT. */
  version: number;
  updated_at: ISODateTime;
}

/** PATCH body: `{ version, ...changed fields }` — no `id`/`updated_at`, no nulls. */
export type SettingsPatch = { version: number } & Partial<
  Omit<Settings, "id" | "version" | "updated_at" | "default_provider">
> & {
  default_provider?: Provider;
};
