/**
 * Preflight block store (FE-16) — the single source of truth for an
 * intercepted outbound request.
 *
 * The intercepted send is NEVER auto-resubmitted (contract: "never
 * auto-send", FR-ERR-04 discipline). The store keeps a `retry` closure for
 * the Override action — invoking it is always an explicit user click on
 * "Override & Send Anyway" (which sets `bypass_protection: true` for that
 * one request only). Cancel/Edit simply drop the block; the draft stays.
 */
import { create } from "zustand";
import type { SensitiveMatch } from "@/shared/services/sensitiveDataInspector";

export type PreflightBlock =
  | {
      kind: "sensitive";
      /** Where the request came from — Override re-dispatches accordingly. */
      source: "chat" | "quiz";
      /** BE `redacted_preview` (null when unreachable). */
      redactedPreview: string | null;
      /** Local redacted matches for the list UI. */
      matches: SensitiveMatch[];
      /** Edit path exists (flagged text lives in the composer draft). */
      editable: boolean;
      /** Character range in the composer draft to select on "Edit". */
      editRange: { start: number; end: number } | null;
      /** Explicit override — re-dispatch with bypass_protection: true. */
      retry: () => void;
    }
  | {
      kind: "domain";
      detail: string;
    }
  | {
      kind: "unavailable";
      detail: string;
    };

export interface PreflightState {
  block: PreflightBlock | null;
  setBlock: (block: PreflightBlock) => void;
  clearBlock: () => void;
}

export const usePreflightStore = create<PreflightState>()((set) => ({
  block: null,
  setBlock: (block) => set({ block }),
  clearBlock: () => set({ block: null }),
}));
