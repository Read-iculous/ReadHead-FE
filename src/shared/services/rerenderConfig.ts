/**
 * BE-38 Re-render config — defaults + normalization.
 *
 * The full @chenglou/pretext parameter surface lives in `user_settings.rerender_config`
 * (owner decision 18/12: exposed verbatim, NOT mapped onto the legacy
 * `accessibility_profile`). Records from BE versions before BE-38 (and stale
 * local caches) hydrate with the defaults here.
 */
import type { RerenderConfig, Settings } from "@/shared/types/settings";

export const DEFAULT_RERENDER_CONFIG: RerenderConfig = {
  font_family: "OpenDyslexic",
  font_size: 16,
  letter_spacing: 0.0,
  line_height: 1.5,
  bionic: true,
  bionic_ratio: 0.4,
  column_width: 640,
  word_break: "normal",
};

/** Design-system line-height presets (ui/design-system.md §3.2). */
export const LINE_HEIGHT_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1.5, label: "1.5×" },
  { value: 1.75, label: "1.75×" },
  { value: 2.0, label: "2×" },
];

/** Merge a (possibly partial/pre-BE-38) stored record onto the defaults. */
export function resolveRerenderConfig(
  settings: Pick<Settings, "rerender_config"> | null | undefined,
): RerenderConfig {
  return { ...DEFAULT_RERENDER_CONFIG, ...settings?.rerender_config };
}

/** Whether the on-page Re-render button may appear (master gate). */
export function rerenderEnabled(settings: Pick<Settings, "rerender_enabled"> | null | undefined): boolean {
  return settings?.rerender_enabled === true;
}
