/**
 * useAIStream (FE-04) — React lifecycle wrapper around the native-fetch SSE
 * engine, for UI document contexts only (Side Panel / web portal; never the
 * MV3 service worker, never the popup composer).
 *
 * Guarantees:
 *  - Duplicate-submit guard (NFR-PER-03): `startTurn` is a no-op while a turn
 *    is streaming, so double-clicks / key-repeats never open a second stream.
 *  - Stop preserves partial text (ISSUE-001): abort severs the fetch and keeps
 *    everything accumulated so far, flagged via `wasStopped`.
 *  - Interrupted turns (EOF / 30s idle) preserve partial text and surface a
 *    typed error — recovery is always an explicit user Retry, never auto.
 *  - Stale-turn events are ignored; unmount aborts the in-flight stream.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AIStreamRequest,
  Citation,
  StreamDoneMeta,
  StreamStartMeta,
} from "@/shared/types/ai";
import { streamAI } from "@/shared/services/sseStreamReader";

export type AIStreamStatus = "idle" | "streaming";

export interface AIStreamState {
  status: AIStreamStatus;
  /** Accumulated assistant text (append-only within a turn). */
  text: string;
  citations: Citation[];
  startMeta: StreamStartMeta | null;
  doneMeta: StreamDoneMeta | null;
  /** ApiError | StreamInterruptedError | Error from the engine, verbatim. */
  error: unknown | null;
  /** True when the user pressed Stop on this turn (partial text preserved). */
  wasStopped: boolean;
}

const INITIAL_STATE: AIStreamState = {
  status: "idle",
  text: "",
  citations: [],
  startMeta: null,
  doneMeta: null,
  error: null,
  wasStopped: false,
};

export function useAIStream() {
  const [state, setState] = useState<AIStreamState>(INITIAL_STATE);
  const controllerRef = useRef<AbortController | null>(null);
  /** Monotonic turn id — events/teardown from older turns are ignored. */
  const turnRef = useRef(0);

  useEffect(
    () => () => {
      // Unmount: sever the connection, drop listeners (TechLead lens).
      turnRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
    },
    [],
  );

  const stop = useCallback(() => {
    controllerRef.current?.abort();
  }, []);

  const startTurn = useCallback(
    (payload: AIStreamRequest, options: { apiOrigin?: string } = {}) => {
      // Duplicate-submit guard: lifecycle state gates re-entry.
      if (controllerRef.current) return;

      const turnId = ++turnRef.current;
      const controller = new AbortController();
      controllerRef.current = controller;
      setState({ ...INITIAL_STATE, status: "streaming" });

      // The turn stays "current" until superseded by a new startTurn/reset —
      // notably an aborted (user-stopped) turn is still current so its
      // teardown can record `wasStopped`.
      const isCurrent = () => turnRef.current === turnId;
      // After a stop we drop incoming events but still run teardown logic.
      const acceptsEvents = () => isCurrent() && !controller.signal.aborted;

      streamAI(payload, controller.signal, (event) => {
        if (!acceptsEvents()) return;
        switch (event.type) {
          case "start":
            setState((prev) => ({ ...prev, startMeta: event.data }));
            break;
          case "token":
            setState((prev) => ({ ...prev, text: prev.text + event.data.content }));
            break;
          case "citation":
            setState((prev) => ({ ...prev, citations: [...prev.citations, event.data] }));
            break;
          case "done":
            setState((prev) => ({ ...prev, doneMeta: event.data }));
            break;
          case "error":
            // Typed in-stream error (e.g. UPSTREAM_KEY_INVALID) — surface it
            // and keep partial text for the retry UI.
            setState((prev) => ({
              ...prev,
              error: Object.assign(new Error(event.data.detail), {
                name: "StreamEventError",
                code: event.data.code,
                field: event.data.field ?? null,
              }),
            }));
            break;
        }
      }, options)
        .catch((error: unknown) => {
          if (!isCurrent()) return;
          if (controller.signal.aborted) {
            // User stop (in-stream `error` events are terminal and resolve the
            // engine, so a rejected + aborted turn is always a user stop):
            // keep partial text, no error banner.
            setState((prev) => ({ ...prev, wasStopped: true }));
          } else {
            setState((prev) => ({ ...prev, error }));
          }
        })
        .finally(() => {
          if (turnRef.current === turnId) {
            controllerRef.current = null;
            setState((prev) => ({ ...prev, status: "idle" }));
          }
        });
    },
    [],
  );

  const reset = useCallback(() => {
    turnRef.current += 1;
    controllerRef.current = null;
    setState(INITIAL_STATE);
  }, []);

  return { state, startTurn, stop, reset };
}
