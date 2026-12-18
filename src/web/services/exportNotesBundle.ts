/**
 * Pure bundle builders for Export notes (F10, spec §4.2) — shared by the web
 * worker (`exportNotes.worker.ts`) and its main-thread fallback, and directly
 * unit-testable. The bundle contains ONLY user data (F10-C9): never tokens,
 * cookies or any credential material.
 */
import type { HighlightItem } from "@/shared/types/highlights";
import type { HistoryItem } from "@/shared/types/analytics";
import type { ConversationMessage } from "@/web/types/portal";
import { translate } from "@/shared/i18n";

/** Export copy follows the active UI language. */
const L = (key: string, vars: Record<string, unknown> = {}): string => translate(`web.export.${key}`, vars);

export interface ExportConversation {
  title: string;
  page_url: string | null;
  page_title: string | null;
  messages: Pick<ConversationMessage, "sender_role" | "content" | "created_at">[];
}

export interface ExportBundle {
  exported_at: string;
  highlights: HighlightItem[];
  conversations: ExportConversation[];
  history: HistoryItem[];
}

/** DOM-escape for the printable HTML (conversations contain arbitrary text). */
function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildJson(bundle: ExportBundle): string {
  return JSON.stringify(bundle, null, 2);
}

export function buildMarkdown(bundle: ExportBundle): string {
  const lines: string[] = [`# ${L("title")}`, ``, L("exportedAt", { time: bundle.exported_at }), ``];

  lines.push(`## Highlights (${bundle.highlights.length})`, ``);
  for (const item of bundle.highlights) {
    lines.push(`- [${item.color}] ${item.highlighted_text.replace(/\s+/g, " ")}`);
    if (item.user_note) lines.push(`  - ${L("note", { note: item.user_note })}`);
    lines.push(`  - ${L("source", { source: `${item.page_url} (${item.created_at})` })}`);
  }
  if (bundle.highlights.length === 0) lines.push(`_${L("noHighlights")}_`);

  lines.push(``, `## ${L("conversations", { count: bundle.conversations.length })}`, ``);
  for (const conv of bundle.conversations) {
    lines.push(`### ${conv.title}`);
    if (conv.page_title) lines.push(L("source", { source: `${conv.page_title} — ${conv.page_url ?? ""}` }));
    for (const msg of conv.messages) {
      lines.push(``, `**${msg.sender_role === "user" ? L("you") : "ReadHead"}** (${msg.created_at}):`, msg.content);
    }
    lines.push(``);
  }
  if (bundle.conversations.length === 0) lines.push(`_${L("noConversations")}_`);

  lines.push(``, `## ${L("history", { count: bundle.history.length })}`, ``);
  lines.push(`| ${L("colTime")} | ${L("colTitle")} | ${L("colRead")} |`, `|---|---|---|`);
  for (const row of bundle.history) {
    const title = (row.page_title ?? row.page_url).replace(/\|/g, "\\|");
    lines.push(`| ${row.visited_at} | ${title} | ${row.reading_time_seconds}s |`);
  }
  if (bundle.history.length === 0) lines.push(`_${L("noHistory")}_`);

  return lines.join("\n");
}

/** Printable HTML for the PDF surface — the browser's print engine renders
 * Vietnamese diacritics + emoji natively (F10-C6); no bundled font subset. */
export function buildPrintableHtml(bundle: ExportBundle): string {
  const convSections = bundle.conversations
    .map(
      (conv) => `
      <section class="conversation">
        <h3>${esc(conv.title)}</h3>
        ${conv.page_title ? `<p class="source">${esc(conv.page_title)} — ${esc(conv.page_url ?? "")}</p>` : ""}
        ${conv.messages
          .map(
            (msg) =>
              `<p class="msg ${esc(msg.sender_role)}"><strong>${esc(msg.sender_role === "user" ? L("you") : "ReadHead")}</strong> <span class="time">${esc(msg.created_at)}</span><br/>${esc(msg.content)}</p>`,
          )
          .join("")}
      </section>`,
    )
    .join("");
  const highlightItems = bundle.highlights
    .map(
      (item) =>
        `<li><span class="chip ${esc(item.color)}"></span> ${esc(item.highlighted_text)}${
          item.user_note ? `<p class="note">${esc(L("note", { note: item.user_note }))}</p>` : ""
        }<p class="source">${esc(item.page_url)} — ${esc(item.created_at)}</p></li>`,
    )
    .join("");
  const historyRows = bundle.history
    .map(
      (row) =>
        `<tr><td>${esc(row.visited_at)}</td><td>${esc(row.page_title ?? row.page_url)}</td><td class="num">${esc(row.reading_time_seconds)}s</td></tr>`,
    )
    .join("");
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<title>${esc(L("title"))}</title>
<style>
  body { font-family: "Segoe UI", system-ui, sans-serif; margin: 32px; color: #111; }
  h1 { font-size: 20px; } h2 { font-size: 16px; margin-top: 28px; border-bottom: 1px solid #ddd; padding-bottom: 4px; }
  h3 { font-size: 14px; margin-bottom: 2px; }
  .meta { color: #666; font-size: 12px; }
  .chip { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; }
  .chip.yellow { background: #fde047; } .chip.green { background: #86efac; } .chip.blue { background: #93c5fd; } .chip.pink { background: #f9a8d4; }
  .note { margin: 2px 0 0 16px; font-style: italic; }
  .source { color: #666; font-size: 11px; margin: 2px 0 0 16px; }
  .conversation { margin-bottom: 16px; page-break-inside: avoid; }
  .msg { margin: 6px 0; font-size: 13px; white-space: pre-wrap; }
  .msg.assistant { background: #f6f6f6; padding: 6px 8px; border-radius: 6px; }
  .time { color: #999; font-size: 11px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  td, th { border: 1px solid #ddd; padding: 4px 6px; text-align: left; }
  .num { text-align: right; }
</style>
</head>
<body>
<h1>${esc(L("title"))} 📚</h1>
<p class="meta">${esc(L("exportedAt", { time: bundle.exported_at }))}</p>
<h2>Highlights (${bundle.highlights.length})</h2>
${bundle.highlights.length ? `<ul>${highlightItems}</ul>` : `<p class="meta">${esc(L("noHighlights"))}</p>`}
<h2>${esc(L("conversations", { count: bundle.conversations.length }))}</h2>
${bundle.conversations.length ? convSections : `<p class="meta">${esc(L("noConversations"))}</p>`}
<h2>${esc(L("history", { count: bundle.history.length }))}</h2>
${bundle.history.length ? `<table><thead><tr><th>${esc(L("colTime"))}</th><th>${esc(L("colTitle"))}</th><th>${esc(L("colRead"))}</th></tr></thead><tbody>${historyRows}</tbody></table>` : `<p class="meta">${esc(L("noHistory"))}</p>`}
</body>
</html>`;
}
