import type { HighlightColor } from "@/shared/types/api/library";
import type { Result } from "@/shared/types/messages";
type SavedMark = {
  id: string;
  highlighted_text: string;
  color: HighlightColor;
};
const colors: Record<HighlightColor, string> = {
  yellow: "#f5df83",
  green: "#b6e8c7",
  blue: "#b7d5ff",
  pink: "#f7bdd5",
};
const registry = (
  CSS as typeof CSS & {
    highlights?: {
      set: (name: string, value: unknown) => void;
      delete: (name: string) => void;
    };
  }
).highlights;
const HighlightRange = (
  window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }
).Highlight;
const style = document.createElement("style");
style.textContent = Object.entries(colors)
  .map(
    ([color, background]) =>
      `::highlight(readhead-saved-${color}){background:${background};color:#172338}`,
  )
  .join("\n");
document.documentElement.append(style);
let generation = 0;
export function clearSavedHighlights() {
  generation += 1;
  for (const color of Object.keys(colors))
    registry?.delete(`readhead-saved-${color}`);
}
function locate(text: string): Range | null {
  for (const paragraph of document.querySelectorAll("article p, main p")) {
    const start = paragraph.textContent?.indexOf(text) ?? -1;
    if (start < 0) continue;
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let offset = 0;
    let anchored = false;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const length = node.textContent?.length || 0;
      if (!anchored && start < offset + length) {
        range.setStart(node, start - offset);
        anchored = true;
      }
      if (anchored && start + text.length <= offset + length) {
        range.setEnd(node, start + text.length - offset);
        return range;
      }
      offset += length;
    }
  }
  return null;
}
export async function refreshSavedHighlights() {
  clearSavedHighlights();
  if (!registry || !HighlightRange) return;
  const request = generation;
  const url = location.href;
  try {
    const response = (await chrome.runtime.sendMessage({
      type: "READ_PAGE_HIGHLIGHTS",
    })) as Result<SavedMark[]>;
    if (!response.ok || request !== generation || url !== location.href) return;
    const ranges: Record<HighlightColor, Range[]> = {
      yellow: [],
      green: [],
      blue: [],
      pink: [],
    };
    for (const item of response.value) {
      if (!(item.color in ranges) || !item.highlighted_text) continue;
      const range = locate(item.highlighted_text);
      if (range) ranges[item.color].push(range);
    }
    for (const color of Object.keys(colors) as HighlightColor[])
      registry.set(
        `readhead-saved-${color}`,
        new HighlightRange(...ranges[color]),
      );
  } catch {
    /* A missing anchor or offline response never changes the host DOM. */
  }
}
