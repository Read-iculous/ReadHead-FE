export type Provider = "openai" | "gemini" | "claude" | "custom";
export type Task = "explain" | "summarize" | "translate" | "simplify" | "chat";
export type Language = "vi" | "en" | "ja" | "zh" | "ko" | "fr" | "de" | "es";
export interface Envelope<T> {
  data: T;
  message?: string | null;
}
export interface ApiErrorBody {
  code: string;
  detail: string;
  field?: string | null;
  detected_types?: string[];
  redacted_preview?: string;
  server_record?: unknown;
}
export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: "bearer";
  expires_in: number;
}
export interface User {
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  role: string;
  status: string;
  is_verified: boolean;
  created_at: string;
  linked_accounts: string[];
}
export interface ApiKeyMeta {
  id: string;
  provider: Provider;
  base_url?: string | null;
  key_hint: string;
  is_active: boolean;
  last_validated_at: string | null;
  created_at: string;
  updated_at: string;
}
export interface AccessibilityProfile {
  dyslexia_font: boolean;
  font_size_delta: number;
  line_spacing: number;
  bionic_reading: boolean;
  high_contrast: boolean;
}
/** BE-35: audience persona steering the AI system prompt. */
export type Persona =
  | "general"
  | "student"
  | "researcher"
  | "accessibility"
  | "language_learner";
export interface Settings {
  id: string;
  default_provider: Provider | null;
  default_model: string;
  target_language: Language;
  ui_language: "vi" | "en";
  explanation_level: "simple" | "standard" | "expert";
  accessibility_profile: AccessibilityProfile;
  proactive_assistance_enabled: boolean;
  proactive_sensitivity: "low" | "medium" | "high";
  data_protection_mode: boolean;
  privacy_mode_enabled: boolean;
  personalization_consent: boolean;
  /** BE-35: audience persona + per-feature assist toggles. */
  persona: Persona;
  dwell_tracking_enabled: boolean;
  gaze_assist_enabled: boolean;
  blacklisted_domains: string[];
  version: number;
  updated_at: string;
}
export type SettingsPatch = { version: number } & Partial<
  Omit<Settings, "id" | "version" | "updated_at" | "default_provider">
> & { default_provider?: Provider };
export interface StreamRequest {
  task: Task;
  page_url: string;
  reading_session_id: string;
  tab_id: number;
  conversation_id?: string;
  page_title?: string;
  selected_text: string;
  page_content: string;
  user_prompt: string;
  content_type: "html_article";
  bypass_protection?: boolean;
  ephemeral_history?: { role: "user" | "assistant"; content: string }[];
}
export interface Citation {
  source_id: string;
  text_snippet: string;
  is_grounded: boolean;
  confidence: number | null;
}
export interface DoneMeta {
  message_id: string;
  finish_reason: "stop" | "length";
  provider: Provider;
  model: string;
  total_tokens: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  is_grounded: boolean;
  uncertainty_flag: boolean;
  grounding_notes: string | null;
}
export type StreamEvent =
  | { type: "start"; data: { conversation_id: string; message_id: string } }
  | { type: "token"; data: { content: string; index: number } }
  | { type: "citation"; data: Citation }
  | { type: "done"; data: DoneMeta }
  | { type: "error"; data: ApiErrorBody };
export interface SensitiveResult {
  is_sensitive: boolean;
  detected_types: string[];
  redacted_preview: string;
  blocked_by_policy: boolean;
}
