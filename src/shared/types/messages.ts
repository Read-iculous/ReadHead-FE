import type { Task } from "./api";
export interface PageContent {
  url: string;
  title: string;
  text: string;
  selection: string;
  truncated: boolean;
}
export interface TabContext {
  frameId?: number;
  topUrl?: string;
  tabId: number;
  windowId: number;
  url: string;
  title: string;
  readingSessionId: string;
}
export interface PendingAction {
  intent?: "highlight";
  tabId: number;
  windowId: number;
  pageUrl: string;
  text: string;
  task: Task;
}
export type ExtensionMessage =
  | { type: "EXTRACT_PAGE_CONTENT" }
  | { type: "GET_TAB_CONTEXT"; tabId: number }
  | { type: "READHEAD_ACTION"; task: Task; text: string; pageUrl: string }
  | { type: "ACTION_READY" }
  | { type: "ACTION_PURGE_SESSION" };
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
