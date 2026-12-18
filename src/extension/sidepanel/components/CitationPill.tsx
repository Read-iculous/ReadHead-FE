/**
 * CitationPill (FE-12) — clickable grounding badge. Click asks the content
 * script to find + highlight + smooth-scroll the cited paragraph
 (scrollIntoView center + temporary glow, citationScroll.ts).
 *
 * Fallback AC: a pill whose source is no longer findable in the DOM (page
 * navigated away / tab closed) renders DISABLED with the tooltip "Source
 * no longer on page" — it stays visible as a groundedness marker and never
 * scrolls to a wrong element. `confidence` is nullable — the percentage is
 * omitted rather than shown as "0%" (contract §2.6).
 */
import { useState } from "react";
import { BookOpen } from "lucide-react";
import type { Citation } from "@/shared/types/ai";
import { resolveCitation } from "@/extension/sidepanel/streamRunner";
import { useTranslation } from "@/shared/i18n";

export function CitationPill(props: {
  citation: Citation;
  tabId: number;
}) {
  const { citation, tabId } = props;
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "resolved" | "missing">("idle");

  const disabled = state === "missing";

  return (
    <button
      type="button"
      data-rh-citation=""
      data-state={state}
      disabled={disabled}
      title={disabled ? t("sidepanel.citation.missing") : t("sidepanel.citation.jump", { id: citation.source_id })}
      aria-label={disabled ? t("sidepanel.citation.labelMissing", { id: citation.source_id }) : t("sidepanel.citation.label", { id: citation.source_id })}
      onClick={async () => {
        const result = await resolveCitation(tabId, citation.source_id, citation.text_snippet);
        setState(result.found ? "resolved" : "missing");
      }}
      className={
        "inline-flex max-w-full items-center gap-1 truncate rounded-full border px-2 py-0.5 text-[10px] " +
        (disabled
          ? "cursor-not-allowed border-border bg-muted text-muted-foreground opacity-60"
          : "cursor-pointer border-primary/40 bg-primary/10 text-foreground hover:bg-primary/20")
      }
    >
      <BookOpen size={10} aria-hidden className="shrink-0" />
      <span className="truncate">{t("sidepanel.citation.pill", { id: citation.source_id })}</span>
      {typeof citation.confidence === "number" && (
        <span className="shrink-0 tabular-nums opacity-70">{Math.round(citation.confidence * 100)}%</span>
      )}
    </button>
  );
}
