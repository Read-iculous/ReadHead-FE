/**
 * MarkdownLite — minimal markdown renderer for the in-page toast surfaces
 * (content script). The full MarkdownViewer (react-markdown + KaTeX +
 * Prism) lives in the sidepanel bundle; pulling it into EVERY page's content
 * script is a size/strict-CSP risk, so quick-action results get a subset:
 *
 *   - `**bold**`, `*italic*`, `` `inline code` ``
 *   - `-` / `*` / `•` bullet lists and `1.` / `1)` ordered lists
 *   - paragraphs separated by blank lines
 *   - `[p-N]` grounding markers stripped (they duplicate nothing here —
 *     the toast has no citation pills; the full chat view renders them
 *     as inline jump links instead)
 *
 * Everything is rendered through React text nodes — no HTML injection, so
 * untrusted model output can never create elements (Manifest V3 rule).
 */
import type { ReactNode } from "react";
import { stripCitationMarkers } from "@/shared/utils/citationMarkers";

const INLINE_PATTERN = /(\*\*([^*]+)\*\*)|(\*([^*\n]+)\*)|(`([^`\n]+)`)/g;

function renderInline(text: string, keyPrefix: string): Array<ReactNode> {
  const nodes: Array<ReactNode> = [];
  let last = 0;
  let index = 0;
  let match: RegExpExecArray | null;
  INLINE_PATTERN.lastIndex = 0;
  while ((match = INLINE_PATTERN.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    if (match[2] !== undefined) {
      nodes.push(<strong key={`${keyPrefix}-b${index}`}>{match[2]}</strong>);
    } else if (match[4] !== undefined) {
      nodes.push(<em key={`${keyPrefix}-i${index}`}>{match[4]}</em>);
    } else {
      nodes.push(<code key={`${keyPrefix}-c${index}`}>{match[6]}</code>);
    }
    last = match.index + match[0].length;
    index += 1;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

const BULLET = /^[-*•]\s+(.*)$/;
const ORDERED = /^\d+[.)]\s+(.*)$/;

export function MarkdownLite({ text, streaming = false }: { text: string; streaming?: boolean }): ReactNode {
  const clean = stripCitationMarkers(text, streaming);
  const lines = clean.split("\n");
  const blocks: Array<ReactNode> = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let key = 0;

  const flush = (): void => {
    if (!list) return;
    const items = list.items.map((item, i) => <li key={i}>{renderInline(item, `li${key}-${i}`)}</li>);
    blocks.push(
      list.ordered
        ? <ol key={`ol${key++}`} style={{ margin: "0 0 6px", paddingLeft: "20px" }}>{items}</ol>
        : <ul key={`ul${key++}`} style={{ margin: "0 0 6px", paddingLeft: "20px" }}>{items}</ul>,
    );
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trim();
    const bullet = BULLET.exec(line);
    const ordered = ORDERED.exec(line);
    if (bullet && !ordered) {
      if (!list || list.ordered) {
        flush();
        list = { ordered: false, items: [] };
      }
      list.items.push(bullet[1]);
      continue;
    }
    if (ordered) {
      if (!list || !list.ordered) {
        flush();
        list = { ordered: true, items: [] };
      }
      list.items.push(ordered[1]);
      continue;
    }
    flush();
    if (!line) continue;
    blocks.push(
      <p key={`p${key++}`} style={{ margin: "0 0 6px" }}>{renderInline(line, `p${key}`)}</p>,
    );
  }
  flush();

  return <>{blocks.length > 0 ? blocks : clean}</>;
}
