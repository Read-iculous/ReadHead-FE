/**
 * UTF-8 byte helpers (FE-03) — the backend enforces some limits in UTF-8 bytes
 * and others in characters; `text.length` (UTF-16 code units) matches neither.
 */

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Truncate to at most `maxBytes` UTF-8 bytes without splitting a code point. */
export function limitUtf8Bytes(text: string, maxBytes: number): string {
  if (utf8ByteLength(text) <= maxBytes) return text;
  const bytes = new TextEncoder().encode(text);
  let cut = maxBytes;
  // Walk back over continuation bytes (10xxxxxx) to a code-point boundary.
  while (cut > 0 && (bytes[cut] & 0b1100_0000) === 0b1000_0000) cut -= 1;
  return new TextDecoder().decode(bytes.slice(0, cut));
}
