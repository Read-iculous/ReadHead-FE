/**
 * Citation marker stripping (display only).
 *
 * The BE grounding contract (app/core/ai/grounding.py) asks the model to cite
 * source paragraphs as `[p-N]` markers inside the answer text; the same
 * markers are also delivered as dedicated `citation` stream events which the
 * UI renders as interactive pills. The raw markers therefore duplicate the
 * pills and leak into the visible message ("[p-1] Danh sách chặn...").
 *
 * This util removes the markers from DISPLAYED text only — stored history,
 * copy actions and BE-side attribution still see the original text. During
 * streaming a trailing partial marker (`[`, `[p`, `[p-`, `[p-12`) is hidden
 * as well so the marker never flashes while chunks arrive.
 */

const COMPLETE_MARKER = /\[p-\d+\]/g;

/** Trailing partial marker at the end of a streamed buffer (up to 8 chars). */
const TRAILING_PARTIAL = /\[p?(?:-\d*)?$/;

/** Removes complete markers AND any trailing partial (plain-text display). */
export function stripCitationMarkers(text: string, streaming = false): string {
  const stripped = text.replace(COMPLETE_MARKER, "");
  if (!streaming) return stripped;
  return stripped.replace(TRAILING_PARTIAL, "");
}

/**
 * Removes ONLY a trailing partial marker — used by linkify-style renderers
 * that turn complete markers into interactive elements and must not lose
 * them, but still need to hide an in-flight marker while chunks arrive.
 */
export function trimPartialCitation(text: string): string {
  return text.replace(TRAILING_PARTIAL, "");
}
