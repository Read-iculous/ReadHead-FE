export function truncateUtf8(text: string, maxBytes: number): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= maxBytes) return text;
  // Streaming decode drops an incomplete trailing code point without U+FFFD.
  return new TextDecoder().decode(bytes.subarray(0, maxBytes), {
    stream: true,
  });
}
export const utf8Size = (text: string) => new TextEncoder().encode(text).length;
