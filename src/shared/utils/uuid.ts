/**
 * RFC 4122 v4 UUID that works in EVERY runtime the extension touches.
 *
 * `crypto.randomUUID` is a SECURE-CONTEXT-ONLY API — it does not exist on
 * plain http:// pages, where content scripts still run (F04 probe batch C
 * 2026-12-14: quick actions crashed with "crypto.randomUUID is not a
 * function" before any stream started, leaving the toast stuck on
 * "streaming"). `crypto.getRandomValues` below IS available in every
 * context (secure or not), so the fallback covers real http:// sites.
 */
export function randomUUID(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10xx
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex
    .slice(8, 10)
    .join("")}-${hex.slice(10).join("")}`;
}
