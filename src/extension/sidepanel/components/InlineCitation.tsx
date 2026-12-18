/**
 * InlineCitation — superscript `[N]` link rendered in place of a `[p-N]`
 * grounding marker inside the assistant's markdown body. Click asks the
 * content script to find + smooth-scroll + flash the cited paragraph
 * (citationScroll.ts), exactly like CitationPill but positioned inline
 * right after the sentence it supports.
 *
 * Fallback contract (FE-12): a source whose snippet no longer matches the
 * DOM renders disabled ("source no longer on page") and never scrolls to a
 * wrong element. Markers without a matching BE citation event (model
 * invented an id) render disabled from the start — no data, no scroll.
 */
import { useState } from "react";
import { resolveCitation } from "@/extension/sidepanel/streamRunner";
import type { Citation } from "@/shared/types/ai";

export function InlineCitation(props: {
  /** Numeric part of the BE source id (p-3 → 3). */
  index: number;
  /** Matching citation event data (carries the locate snippet). */
  citation?: Citation;
  /** Host tab the content script lives in. */
  tabId?: number;
}) {
  const { index, citation, tabId } = props;
  const [missing, setMissing] = useState(false);
  const disabled = missing || !citation || tabId === undefined;

  return (
    <button
      type="button"
      data-rh-inline-citation=""
      data-state={missing ? "missing" : "idle"}
      disabled={disabled}
      title={missing ? "Nguồn không còn trên trang" : `Nhảy tới nguồn p-${index}`}
      aria-label={`Nguồn p-${index}${missing ? " (không còn trên trang)" : ""}`}
      onClick={async () => {
        if (!citation || tabId === undefined) return;
        const result = await resolveCitation(tabId, citation.source_id, citation.text_snippet);
        if (!result.found) setMissing(true);
      }}
      className={
        "mx-0.5 inline-flex h-[14px] min-w-[14px] cursor-pointer items-center justify-center rounded px-0.5 align-super text-[9px] font-medium leading-none " +
        (missing
          ? "cursor-not-allowed border border-border bg-muted text-muted-foreground opacity-70"
          : !citation || tabId === undefined
            ? "cursor-not-allowed border border-border bg-muted text-muted-foreground opacity-60"
            : "border border-primary/40 bg-primary/10 text-primary hover:bg-primary/20")
      }
    >
      {index}
    </button>
  );
}
