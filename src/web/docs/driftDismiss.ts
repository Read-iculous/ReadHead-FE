/**
 * Version-drift dismissal memory (F04-C5, file 05 validation).
 *
 * Dismissal honours, in order:
 *  1. the `drift_dismissed=1` URL param (shared deep-link semantics with the
 *     extension handoff), and
 *  2. a sessionStorage flag keyed by the extension version that was warned
 *     about — so a reload of ANY URL in the same tab session stays quiet,
 *     while a NEW extension version warns again.
 */
const KEY = "rh_drift_dismissed_ext_version";

export function isDriftDismissed(extVersion: string): boolean {
  if (!extVersion) return false;
  try {
    return sessionStorage.getItem(KEY) === extVersion;
  } catch {
    return false;
  }
}

export function markDriftDismissed(extVersion: string): void {
  if (!extVersion) return;
  try {
    sessionStorage.setItem(KEY, extVersion);
  } catch {
    // Private mode / storage disabled — the URL param still works.
  }
}
