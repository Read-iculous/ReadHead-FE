export function domainBlocked(url: string, patterns: string[]): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
    return patterns.some((pattern) => {
      const normalized = new URL(`https://${pattern.replace(/^\*\./, "")}`)
        .hostname;
      const escaped = normalized
        .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*");
      return (
        new RegExp(`^${escaped}$`, "i").test(host) ||
        (pattern.startsWith("*.") &&
          (host === normalized || host.endsWith(`.${normalized}`)))
      );
    });
  } catch {
    return true;
  }
}
export function hasSensitiveText(text: string): boolean {
  return /(?:-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk-|AIza)[A-Za-z0-9_-]{16,}|\bBearer\s+[A-Za-z0-9._-]{12,}|(?:password|api[_ -]?key|secret)\s*[:=]\s*\S{5,}|\b(?:\d[ -]?){13,19}\b)/i.test(
    text,
  );
}
