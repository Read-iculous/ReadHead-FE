/**
 * AI-usage chart grouping utilities (F08) — split out of OverviewPage so the
 * recharts bundle can be lazy-loaded (owner feedback 2026-12-16: the 6 MB dev
 * chunk was in the initial page graph and made every portal load slow).
 * Pure functions only — no React, no recharts.
 */
import type { UsageItem } from "@/shared/types/analytics";

/** F08: provider normalization — BE rows are per (day, provider, model); the
 * chart stacks three named providers (spec §4.2) and folds the rest into
 * "Other" so an unknown provider can never silently drop out of the chart. */
export type UsageProviderKey = "Gemini" | "OpenAI" | "Claude" | "Other";
export function providerKey(provider: string): UsageProviderKey {
  const p = provider.toLowerCase();
  if (p.includes("gemini") || p.includes("google")) return "Gemini";
  if (p.includes("openai") || p.includes("gpt")) return "OpenAI";
  if (p.includes("claude") || p.includes("anthropic")) return "Claude";
  return "Other";
}

/** F08-C6: readable axis/tooltip labels — 12_500 → "12.5K", 10_400_000 → "10.4M". */
export function formatTokens(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}K`;
  }
  return String(n);
}

export interface UsageBucket {
  bucket: string;
  Gemini: number;
  OpenAI: number;
  Claude: number;
  Other: number;
}

/** F08: group usage rows into stacked provider buckets — per hour (`period=hour`,
 * label `HHh`), per day (`period=day`/`week`) or per month (`period=month`,
 * key `YYYY-MM`); each stack segment sums `input_tokens + output_tokens`
 * across that provider's models. Owner request 2026-12-16: EVERY mode renders
 * its full point set even with zero usage — 24 hourly / 7 daily / 12 monthly
 * buckets, 0-filled — so the chart is never an empty pane. */
export type UsageChartPeriod = "day" | "week" | "month" | "hour";
export function groupUsageByPeriod(items: UsageItem[], period: UsageChartPeriod): UsageBucket[] {
  const byBucket = new Map<string, UsageBucket>();
  // hour rows carry the ISO UTC hour — bucket on `YYYY-MM-DDTHH`, display `HHh`.
  const keyOf = (date: string): string =>
    period === "hour" ? date.slice(0, 13) : period === "month" ? date.slice(0, 7) : date;
  const labelOf = (date: string): string =>
    period === "hour" ? `${date.slice(11, 13)}h` : keyOf(date);
  for (const item of items) {
    const key = keyOf(item.date);
    const bucket =
      byBucket.get(key) ?? { bucket: labelOf(item.date), Gemini: 0, OpenAI: 0, Claude: 0, Other: 0 };
    bucket[providerKey(item.provider)] += (item.input_tokens ?? 0) + (item.output_tokens ?? 0);
    byBucket.set(key, bucket);
  }
  const now = new Date();
  const zero = (label: string): UsageBucket => ({ bucket: label, Gemini: 0, OpenAI: 0, Claude: 0, Other: 0 });
  const filled: UsageBucket[] = [];
  if (period === "hour") {
    for (let i = 23; i >= 0; i--) {
      const iso = new Date(now.getTime() - i * 3_600_000).toISOString();
      filled.push(byBucket.get(iso.slice(0, 13)) ?? zero(`${iso.slice(11, 13)}h`));
    }
    return filled;
  }
  if (period === "week") {
    for (let i = 6; i >= 0; i--) {
      const day = new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10);
      filled.push(byBucket.get(day) ?? zero(day));
    }
    return filled;
  }
  if (period === "month") {
    // month: the 12 calendar months ending the current one, oldest → newest.
    for (let i = 11; i >= 0; i--) {
      const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
        .toISOString()
        .slice(0, 7);
      filled.push(byBucket.get(month) ?? zero(month));
    }
    return filled;
  }
  // Legacy `day` grouping — sparse buckets sorted ascending (unchanged F08
  // contract; the dashboard charts use hour/week/month, never raw `day`).
  return [...byBucket.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, b]) => b);
}
