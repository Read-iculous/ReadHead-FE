/**
 * MarkdownViewer (FE-12) — progressive markdown rendering for streamed text:
 * GFM (tables, strikethrough) via remark-gfm, LaTeX math via remark-math +
 * rehype-katex (KaTeX CSS bundled locally — zero CDN, DevOps lens), and
 * Prism-highlighted code blocks with a functional Copy button.
 *
 * Dangling markdown discipline (api/sse-streaming.md §4): the partial text
 * renders as-is — CommonMark treats an unclosed fence to EOD as a code
 * block and remark-math leaves unclosed `$` delimiters as raw text, so a
 * stream stopped mid-token NEVER renders a fake-closed formula. A typing
 * cursor attaches while the turn is still streaming.
 */
import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { Check, Copy } from "lucide-react";
import { highlight, languages } from "prismjs";
import { trimPartialCitation } from "@/shared/utils/citationMarkers";
import type { Citation } from "@/shared/types/ai";
import { InlineCitation } from "./InlineCitation";
import "prismjs/components/prism-typescript";
import "prismjs/components/prism-javascript";
import "prismjs/components/prism-python";
import "prismjs/components/prism-json";
import "prismjs/components/prism-bash";
import "prismjs/components/prism-css";
import "prismjs/components/prism-markup";

const PRISM_LANGS: Record<string, keyof typeof languages | undefined> = {
  ts: "typescript",
  tsx: "typescript",
  typescript: "typescript",
  js: "javascript",
  jsx: "javascript",
  javascript: "javascript",
  py: "python",
  python: "python",
  json: "json",
  sh: "bash",
  bash: "bash",
  shell: "bash",
  css: "css",
  html: "markup",
  xml: "markup",
  markup: "markup",
};

function highlightCode(code: string, lang: string | undefined): string {
  const grammar = lang ? languages[PRISM_LANGS[lang] ?? ""] : undefined;
  if (!grammar) return code; // plain — never throw on unknown languages
  try {
    return highlight(code, grammar, lang ?? "text");
  } catch {
    return code;
  }
}

/** Code block with language label + functional Copy button (FE-12 AC). */
function CodeBlock({ children }: { children?: ReactNode }) {
  const codeRef = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(async () => {
    const text = codeRef.current?.textContent ?? "";
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false); // clipboard unavailable — button just fails quietly
    }
  }, []);

  return (
    <div className="group relative my-2" data-rh-code-block="">
      <button
        type="button"
        onClick={handleCopy}
        aria-label="Copy code"
        className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"
      >
        {copied ? <Check size={11} aria-hidden /> : <Copy size={11} aria-hidden />}
        {copied ? "Đã copy" : "Copy"}
      </button>
      <pre
        ref={codeRef}
        className="overflow-x-auto rounded-md bg-muted p-2.5 text-[11px] leading-relaxed"
      >
        {children}
      </pre>
    </div>
  );
}

/** Inline `code` gets Prism colors without the block chrome. */
function InlineCode({ children }: { children?: ReactNode }) {
  const raw = String(children ?? "");
  const match = /language-(\w+)/.exec(raw.slice(0, 40));
  const text = raw.replace(/^language-\w+\n?/, "");
  if (match) {
    return <code dangerouslySetInnerHTML={{ __html: highlightCode(text, match[1]) }} />;
  }
  return <code className="rounded bg-muted px-1 py-0.5 text-[11px]">{children}</code>;
}

export interface MarkdownViewerProps {
  text: string;
  /** Attaches the typing cursor (streaming turn). */
  streaming?: boolean;
  /** BE citation events — map `[p-N]` markers to inline jump links. */
  citations?: Array<Citation>;
  /** Host tab id — required for the inline citation scroll to work. */
  tabId?: number;
}

/** Complete grounding marker → internal markdown link (`[p-3]` → `[3](#rh-cite-3)`). */
const CITE_MARKER = /\[p-(\d+)\]/g;
const CITE_HREF = /^#rh-cite-(\d+)$/;

function linkifyCitations(text: string): string {
  return text.replace(CITE_MARKER, (_match, n: string) => `[${n}](#rh-cite-${n})`);
}

function MarkdownViewerImpl({ text, streaming = false, citations, tabId }: MarkdownViewerProps) {
  // Hide an in-flight (trailing partial) marker while chunks arrive, then
  // turn the remaining complete `[p-N]` markers into internal links rendered
  // as superscript jump buttons by the `a` component below.
  const displayText = linkifyCitations(streaming ? trimPartialCitation(text) : text);
  const citationMap = useMemo(() => {
    const map = new Map<string, Citation>();
    for (const citation of citations ?? []) map.set(citation.source_id, citation);
    return map;
  }, [citations]);
  return (
    <div
      data-rh-markdown=""
      data-streaming={streaming || undefined}
      className={
        "min-w-0 break-words text-[13px] leading-relaxed " +
        (streaming ? "after:inline-block after:w-[2px] after:animate-pulse after:bg-primary after:align-middle after:content-['▍']" : "")
      }
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, errorColor: "hsl(38 90% 40%)" }]]}
        components={{
          pre: CodeBlock,
          code: InlineCode,
          a: ({ href, node, ...rest }) => {
            const match = CITE_HREF.exec(String(href ?? ""));
            if (match) {
              return (
                <InlineCitation
                  index={Number(match[1])}
                  citation={citationMap.get(`p-${match[1]}`)}
                  tabId={tabId}
                />
              );
            }
            return <a {...rest} href={href} target="_blank" rel="noopener noreferrer" className="underline" />;
          },
        }}
      >
        {displayText}
      </ReactMarkdown>
    </div>
  );
}

/**
 * Memoized: static historical messages never re-parse during an active
 * stream (TechLead lens) — only the streaming turn re-renders.
 */
export const MarkdownViewer = memo(MarkdownViewerImpl);
