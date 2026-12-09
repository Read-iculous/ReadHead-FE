/**
 * Bionic-bold segmentation for the pretext rich-inline path (FE-40 spike).
 * Splits a paragraph into rich-inline items: the leading ~40% of every word
 * gets the bold font, the rest (and whitespace) the regular font. This is
 * exactly what the full Reader overlay would feed `prepareRichInline()`.
 * Pure string logic — unit-testable without a canvas.
 */

export interface BionicItem {
  text: string;
  font: string;
}

export interface BionicFonts {
  regular: string;
  bold: string;
}

/** Bold prefix ratio — 0.4 is the commonly-cited bionic-reading sweet spot. */
export const BIONIC_RATIO = 0.4;

export function bionicItems(text: string, fonts: BionicFonts): BionicItem[] {
  const items: BionicItem[] = [];
  // Split into words and whitespace runs, preserving every run.
  const parts = text.split(/(\s+)/);
  for (const part of parts) {
    if (!part) continue;
    if (/^\s+$/.test(part)) {
      items.push({ text: part, font: fonts.regular });
      continue;
    }
    const cut = Math.max(1, Math.ceil(part.length * BIONIC_RATIO));
    if (cut >= part.length) {
      items.push({ text: part, font: fonts.bold });
    } else {
      items.push({ text: part.slice(0, cut), font: fonts.bold });
      items.push({ text: part.slice(cut), font: fonts.regular });
    }
  }
  return items;
}
