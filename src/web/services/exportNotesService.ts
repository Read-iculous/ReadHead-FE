/**
 * Export notes orchestration (F10, spec §4.2) — assembles highlights +
 * conversations (+messages) + history client-side and produces MD / PDF /
 * JSON. Contract:
 *   - Partial failure (F10-C3/C8): if ANY source fails, NOTHING is written —
 *     `ExportSourcesFailed` carries the named failed sources for the notice
 *     + Retry button.
 *   - Heavy assembly runs in a module web worker (F10-C2); a main-thread
 *     fallback keeps environments without workers working.
 *   - Cancel (F10-C7): cooperative — the signal is checked between every
 *     network page and before writing; an aborted run never downloads.
 *   - Security (F10-C9/C10): the bundle contains user data only, filenames
 *     are static slugs with a timestamp (no domain/user-controlled chars).
 */
import {
  fetchConversationMessages,
  fetchConversations,
  fetchHistory,
  fetchWebHighlights,
} from "@/web/services/webPortalService";
import type { HistoryItem } from "@/shared/types/analytics";
import type { HighlightItem } from "@/shared/types/highlights";
import type { ConversationMessage } from "@/web/types/portal";
import {
  buildJson,
  buildMarkdown,
  buildPrintableHtml,
  type ExportBundle,
  type ExportConversation,
} from "./exportNotesBundle";
import type { WorkerRequest, WorkerResponse } from "./exportNotes.worker";
import { translate } from "@/shared/i18n";

export type ExportFormat = "md" | "pdf" | "json";

export interface ExportSourceFailure {
  source: "highlights" | "conversations" | "history";
  detail: string;
}

/** Thrown when ≥1 source failed — the caller shows the notice + Retry. */
export class ExportSourcesFailed extends Error {
  readonly failures: ExportSourceFailure[];

  constructor(failures: ExportSourceFailure[]) {
    super(`Export sources failed: ${failures.map((f) => f.source).join(", ")}`);
    this.name = "ExportSourcesFailed";
    this.failures = failures;
  }
}

function assertLive(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
}

async function fetchAllHighlights(): Promise<HighlightItem[]> {
  return fetchWebHighlights();
}

async function fetchAllConversations(): Promise<ExportConversation[]> {
  const result: ExportConversation[] = [];
  let page = 1;
  for (;;) {
    const convPage = await fetchConversations({ page });
    for (const conv of convPage.items) {
      const messages: Pick<ConversationMessage, "sender_role" | "content" | "created_at">[] = [];
      let msgPage = 1;
      for (;;) {
        const pageData = await fetchConversationMessages(conv.id, { page: msgPage, order: "asc" });
        messages.push(
          ...pageData.items.map((m) => ({ sender_role: m.sender_role, content: m.content, created_at: m.created_at })),
        );
        if (msgPage >= pageData.total_pages) break;
        msgPage += 1;
      }
      result.push({ title: conv.title, page_url: conv.page_url, page_title: conv.page_title, messages });
    }
    if (page >= convPage.total_pages) return result;
    page += 1;
  }
}

async function fetchAllHistory(): Promise<HistoryItem[]> {
  const items: HistoryItem[] = [];
  let page = 1;
  for (;;) {
    const pageData = await fetchHistory({ page });
    items.push(...pageData.items);
    if (page >= pageData.total_pages) return items;
    page += 1;
  }
}

/** Build the bundle content OFF the main thread; falls back inline. */
async function assemble(
  kind: WorkerRequest["kind"],
  bundle: ExportBundle,
): Promise<string> {
  if (typeof Worker !== "undefined") {
    try {
      const worker = new Worker(new URL("./exportNotes.worker.ts", import.meta.url), { type: "module" });
      try {
        return await new Promise<string>((resolve, reject) => {
          worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
            if (event.data.ok) resolve(event.data.content);
            else reject(new Error(event.data.detail));
          };
          worker.onerror = (event) => reject(new Error(String(event.message ?? event)));
          worker.postMessage({ kind, bundle } satisfies WorkerRequest);
        });
      } finally {
        worker.terminate();
      }
    } catch {
      // Worker unavailable (blocked CSP, test env) — fall through to the
      // inline builders; identical output, just on the main thread.
    }
  }
  return kind === "json" ? buildJson(bundle) : kind === "md" ? buildMarkdown(bundle) : buildPrintableHtml(bundle);
}

/** Timestamp slug for filenames — static shape, no user-controlled chars. */
function fileStamp(): string {
  // Strip every non-digit (dash/colon/T in the ISO shape) via the D class —
  // writing the character set literally makes Tailwind's scanner extract it
  // as an arbitrary-property candidate and emit invalid CSS.
  return new Date().toISOString().replace(/\D/g, "").slice(0, 14);
}

function downloadViaBlob(content: string, mime: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** PDF surface = the browser print engine (native Unicode/emoji rendering,
 * no bundled font subset). Opens a printable window and invokes print. */
function printPdf(html: string): void {
  const win = window.open("", "_blank", "width=880,height=1000");
  if (!win) throw new Error(translate("web.export.popupBlocked"));
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.document.title = translate("web.export.title");
  const invoke = (): void => {
    setTimeout(() => {
      try {
        win.focus();
        win.print();
      } catch {
        // The user may close the preview before print() runs — nothing to do.
      }
    }, 200);
  };
  if (win.document.readyState === "complete") invoke();
  else win.addEventListener("load", invoke);
}

/**
 * Full export run. Resolves when the file is handed to the browser (or the
 * print window opened); throws `ExportSourcesFailed` for the partial-failure
 * notice and a plain `AbortError` when cancelled mid-run.
 */
export async function exportNotes(format: ExportFormat, signal?: AbortSignal): Promise<void> {
  const failures: ExportSourceFailure[] = [];

  assertLive(signal);
  let highlights: HighlightItem[] = [];
  try {
    highlights = await fetchAllHighlights();
  } catch (error) {
    failures.push({ source: "highlights", detail: String(error) });
  }

  assertLive(signal);
  let conversations: ExportConversation[] = [];
  if (failures.length === 0) {
    try {
      conversations = await fetchAllConversations();
    } catch (error) {
      failures.push({ source: "conversations", detail: String(error) });
    }
  }

  assertLive(signal);
  let history: HistoryItem[] = [];
  if (failures.length === 0) {
    try {
      history = await fetchAllHistory();
    } catch (error) {
      failures.push({ source: "history", detail: String(error) });
    }
  }

  if (failures.length > 0) throw new ExportSourcesFailed(failures);
  assertLive(signal);

  const bundle: ExportBundle = {
    exported_at: new Date().toISOString(),
    highlights,
    conversations,
    history,
  };
  const stamp = fileStamp();
  if (format === "json") downloadViaBlob(await assemble("json", bundle), "application/json", `readhead-notes-${stamp}.json`);
  else if (format === "md") downloadViaBlob(await assemble("md", bundle), "text/markdown", `readhead-notes-${stamp}.md`);
  else printPdf(await assemble("pdf", bundle));
}
