/** Resolve literal text, including cross-element/whitespace differences. Ambiguous
 * matches fail closed; provider paragraph numbers are never DOM indexes. */
export function locateText(text: string): Range | null {
  const target = text.replace(/\s+/g, " ").trim();
  if (target.length < 8 || target.length > 20000) return null;
  const root =
    document.querySelector("article") ||
    document.querySelector("main") ||
    document.body;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const positions: Array<{ node: Text; offset: number }> = [];
  let full = "";
  while (walker.nextNode() && full.length < 300000) {
    const node = walker.currentNode as Text;
    if (
      node.parentElement?.closest(
        'script,style,noscript,nav,form,input,textarea,[contenteditable="true"],readhead-overlay-root,readhead-hint,readhead-highlight-editor',
      )
    )
      continue;
    for (let offset = 0; offset < node.length; offset++) {
      const char = /\s/.test(node.data[offset]) ? " " : node.data[offset];
      if (char === " " && full.endsWith(" ")) continue;
      full += char;
      positions.push({ node, offset });
    }
  }
  const start = full.indexOf(target);
  if (start < 0 || full.indexOf(target, start + 1) >= 0) return null;
  const first = positions[start],
    last = positions[start + target.length - 1];
  if (!first || !last) return null;
  const range = document.createRange();
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset + 1);
  return range;
}
