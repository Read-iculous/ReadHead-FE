/**
 * Export notes assembly worker (F10-C2, spec §4.2) — large bundles are built
 * OFF the main thread; the result travels back as a plain string and the
 * caller turns it into a Blob URL for download / a print window for PDF.
 */
import { buildJson, buildMarkdown, buildPrintableHtml, type ExportBundle } from "./exportNotesBundle";

export type WorkerRequest =
  | { kind: "json"; bundle: ExportBundle }
  | { kind: "md"; bundle: ExportBundle }
  | { kind: "pdf"; bundle: ExportBundle };

export type WorkerResponse = { ok: true; content: string } | { ok: false; detail: string };

self.onmessage = (event: MessageEvent<WorkerRequest>): void => {
  try {
    const request = event.data;
    const content =
      request.kind === "json"
        ? buildJson(request.bundle)
        : request.kind === "md"
          ? buildMarkdown(request.bundle)
          : buildPrintableHtml(request.bundle);
    (self as unknown as Worker).postMessage({ ok: true, content } satisfies WorkerResponse);
  } catch (error) {
    (self as unknown as Worker).postMessage({ ok: false, detail: String(error) } satisfies WorkerResponse);
  }
};
