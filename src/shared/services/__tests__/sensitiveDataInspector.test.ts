/**
 * Sensitive-data inspector tests (FE-16) — API keys, PEM keys, credential
 * assignments, Luhn credit cards, SSN shapes, redaction and dedup. Pure
 * regex layer: no network, no storage (TechLead lens: < 5ms).
 */
import { describe, expect, it } from "vitest";
import {
  inspectSensitiveText,
  luhnCheck,
  redactText,
} from "@/shared/services/sensitiveDataInspector";

describe("luhnCheck", () => {
  it("accepts a valid Visa test number and rejects a transposed one", () => {
    expect(luhnCheck("4111111111111111")).toBe(true);
    expect(luhnCheck("4111111111111112")).toBe(false);
  });
});

describe("redactText", () => {
  it("masks the middle and keeps a short head/tail", () => {
    expect(redactText("sk-abcdef1234567890xyz")).toMatch(/^sk-a\*+…yz$/);
    expect(redactText("short")).toBe("*****");
  });
});

describe("inspectSensitiveText", () => {
  it("passes innocuous text (is_sensitive false, no matches)", () => {
    const result = inspectSensitiveText("Bài viết về dinh dưỡng mùa hè, rất hữu ích.");
    expect(result.is_sensitive).toBe(false);
    expect(result.matches).toHaveLength(0);
  });

  it("detects an OpenAI-style key (sk-…)", () => {
    const result = inspectSensitiveText("key của tôi: sk-abc123def456ghi789jkl12 hết");
    expect(result.is_sensitive).toBe(true);
    expect(result.matches[0].type).toBe("api-key");
    expect(result.matches[0].redacted).not.toContain("abc123def");
  });

  it("detects a Google API key (AIza…, exactly 35 body chars per contract)", () => {
    const result = inspectSensitiveText("AIza0123456789abcdefghijklmnopqrstuvwxy");
    expect(result.is_sensitive).toBe(true);
  });

  it("detects a GitHub token (ghp_…)", () => {
    const result = inspectSensitiveText("token ghp_0123456789abcdefghijklmnopqrstuvwxyz ở đây");
    expect(result.matches[0].type).toBe("api-key");
  });

  it("detects PEM private key headers", () => {
    const result = inspectSensitiveText("-----BEGIN RSA PRIVATE KEY-----\\nMIIE...");
    expect(result.matches.some((match) => match.type === "private-key")).toBe(true);
  });

  it("detects credential assignments (password = …)", () => {
    const result = inspectSensitiveText('AWS_SECRET: password = "hunter2secret"');
    expect(result.matches.some((match) => match.type === "credential-assignment")).toBe(true);
  });

  it("flags a Luhn-valid card but NOT a random 16-digit number", () => {
    const valid = inspectSensitiveText("thẻ 4111 1111 1111 1111 của tôi");
    expect(valid.matches.some((match) => match.type === "credit-card")).toBe(true);

    const random = inspectSensitiveText("mã đơn 1234567812345678 nhé");
    expect(random.matches.some((match) => match.type === "credit-card")).toBe(false);
  });

  it("detects SSN-shaped government ids", () => {
    const result = inspectSensitiveText("SSN: 123-45-6789");
    expect(result.matches.some((match) => match.type === "government-id")).toBe(true);
  });

  it("deduplicates identical hits and sorts by position", () => {
    const text = "a sk-abc123def456ghi789jkl12 mid sk-abc123def456ghi789jkl12 z";
    const result = inspectSensitiveText(text);
    const apiKeyHits = result.matches.filter((match) => match.type === "api-key");
    expect(apiKeyHits).toHaveLength(1);
    for (let i = 1; i < result.matches.length; i += 1) {
      expect(result.matches[i].index).toBeGreaterThan(result.matches[i - 1].index);
    }
  });

  it("carries index + length for the composer Edit range", () => {
    const text = "trước sk-abc123def456ghi789jkl12 sau";
    const result = inspectSensitiveText(text);
    const hit = result.matches[0];
    expect(text.slice(hit.index, hit.index + hit.length)).toBe("sk-abc123def456ghi789jkl12");
  });
});
