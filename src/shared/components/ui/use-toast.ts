import { useSyncExternalStore } from "react";
import type { ToastVariant } from "./toast";

const MAX_TOASTS = 5;
const TOAST_DURATION_MS = 5000;

export type RhToast = {
  id: number;
  title: string;
  description?: string;
  variant: ToastVariant;
  duration: number;
};

let toasts: RhToast[] = [];
let toastCounter = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): RhToast[] {
  return toasts;
}

/** SSR/env-fallback: an empty queue until a surface fires one. */
function getServerSnapshot(): RhToast[] {
  return EMPTY;
}

const EMPTY: RhToast[] = [];

function setToasts(next: RhToast[]): void {
  toasts = next;
  for (const listener of listeners) listener();
}

export function toast(input: {
  title: string;
  description?: string;
  variant?: ToastVariant;
  duration?: number;
}): number {
  const id = ++toastCounter;
  setToasts([
    ...toasts.slice(-(MAX_TOASTS - 1)),
    {
      id,
      title: input.title,
      description: input.description,
      variant: input.variant ?? "default",
      duration: input.duration ?? TOAST_DURATION_MS,
    },
  ]);
  return id;
}

export function dismissToast(id: number): void {
  setToasts(toasts.filter((t) => t.id !== id));
}

/** Clear the whole queue (surface teardown, tests). */
export function dismissAllToasts(): void {
  setToasts([]);
}

/** Subscribe a component to the global toast queue. */
export function useRhToasts(): RhToast[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
