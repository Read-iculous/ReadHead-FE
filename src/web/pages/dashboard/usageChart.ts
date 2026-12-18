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

/** Owner request 2026-12-18: dashboard periods are anchored on a user-picked
 * date instead of "now". Defaults to the user's LOCAL calendar day (Vietnam
 * is UTC+7 — a UTC-day anchor would disagree with the picker half the day). */
export function todayIso(): string {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** BE hour rows are UTC (`YYYY-MM-DDTHH`, no Z suffix) — render them in the
 * user's local wall-clock hour (Vietnam UTC+7). Returns `YYYY-MM-DDTHH` in
 * LOCAL time. */
export function localHourKey(iso: string): string {
  // The usage endpoint returns timestamptz isoformat (`...T09:00:00+00:00`);
  // quiz hour rows return naive UTC with seconds (`...T09:00:00`, date_trunc
  // on a timezone-converted timestamp). Accept ALL three shapes + `Z` —
  // feeding either suffix-less form through a blind `+ ":00:00Z"` appended
  // garbage seconds (`09:00:00:00Z` / `09:00:00+00:00:00Z`) → Invalid Date →
  // an all-zero axis (owner bug report 2026-12-18).
  let normalized: string;
  if (iso.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(iso)) {
    normalized = iso;
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}$/.test(iso)) {
    normalized = `${iso}:00:00Z`; // hour precision → add seconds + offset
  } else {
    normalized = `${iso}Z`; // naive datetime (`...T09:00:00`) → UTC marker
  }
  const instant = new Date(normalized);
  if (Number.isNaN(instant.getTime())) return "";
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${instant.getFullYear()}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())}T${pad(instant.getHours())}`;
}

export function addDaysIso(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export interface WeekBucket {
  label: string;
  from: string;
  to: string;
}

/** Owner request 2026-12-18 (HCI default): the "Tháng" view is a ROLLING
 * 28-day window — 4 fixed 7-day chunks ENDING at the anchor date. This is
 * the analytics-standard default (Google Analytics' "Last 28 days"): the
 * window is always full of data instead of starting empty at the 1st of the
 * month, and 4 equal chunks stay week-over-week comparable. */
export function rollingWeekBuckets(anchorISO: string, weeks = 4): WeekBucket[] {
  const start = addDaysIso(anchorISO, -(weeks * 7 - 1));
  const dayMon = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const buckets: WeekBucket[] = [];
  for (let i = 0; i < weeks; i++) {
    const from = addDaysIso(start, i * 7);
    const to = addDaysIso(from, 6);
    buckets.push({ label: `${dayMon(from)}–${dayMon(to)}`, from, to });
  }
  return buckets;
}

/** F08: group usage rows into stacked provider buckets — per hour (`period=hour`,
 * fixed 00h→23h local axis of the anchor day), per day (`period=day`), per week
 * (7 daily buckets starting at the anchor) or per month (a rolling 28-day
 * window of 4×7-day chunks ending at the anchor); each stack segment sums
 * `input_tokens + output_tokens` across that provider's models. Owner request
 * 2026-12-16: EVERY mode renders its full point set even with zero usage —
 * 0-filled — so the chart is never an empty pane. */
export type UsageChartPeriod = "day" | "week" | "month" | "hour";
export function groupUsageByPeriod(items: UsageItem[], period: UsageChartPeriod, anchorISO?: string): UsageBucket[] {
  const zero = (label: string): UsageBucket => ({ bucket: label, Gemini: 0, OpenAI: 0, Claude: 0, Other: 0 });
  const filled: UsageBucket[] = [];
  if (period === "hour") {
    // BE hour rows are UTC — re-key them to LOCAL wall-clock hours (UTC+7 in
    // Vietnam) and render a FIXED 00h→23h axis for the anchor day (owner
    // 2026-12-18: a rolling window produced an axis starting at an odd hour,
    // which read as misaligned). Rows are applied oldest→newest so when the
    // BE's rolling 24 h window spans two local days, the NEWEST row wins a
    // collided local hour.
    const byHour = new Map<string, UsageBucket>();
    const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date));
    for (const item of sorted) {
      const key = localHourKey(item.date);
      const bucket = byHour.get(key) ?? zero("");
      bucket[providerKey(item.provider)] += (item.input_tokens ?? 0) + (item.output_tokens ?? 0);
      byHour.set(key, bucket);
    }
    const pad = (n: number): string => String(n).padStart(2, "0");
    for (let h = 0; h < 24; h++) {
      const label = `${pad(h)}h`;
      const hit = byHour.get(`${(anchorISO ?? todayIso())}T${pad(h)}`);
      filled.push(hit ? { ...hit, bucket: label } : zero(label));
    }
    return filled;
  }
  // day/week/month rows are DAILY (`YYYY-MM-DD`) — fold by date first.
  const byDate = new Map<string, UsageBucket>();
  for (const item of items) {
    const key = item.date.slice(0, 10);
    const bucket = byDate.get(key) ?? zero(key);
    bucket[providerKey(item.provider)] += (item.input_tokens ?? 0) + (item.output_tokens ?? 0);
    byDate.set(key, bucket);
  }
  const anchor = anchorISO ?? todayIso();
  if (period === "week") {
    // 7 daily buckets starting at the anchor (owner 2026-12-18: the week is
    // "starting from the picked day", not the rolling last 7 days).
    for (let i = 0; i < 7; i++) {
      const day = addDaysIso(anchor, i);
      filled.push(byDate.get(day) ?? zero(day));
    }
    return filled;
  }
  if (period === "month") {
    // Rolling 28-day window (4×7-day chunks) ending at the anchor — one bar
    // per chunk (owner 2026-12-18, HCI default).
    for (const chunk of rollingWeekBuckets(anchor)) {
      const acc = zero(chunk.label);
      for (const [date, bucket] of byDate) {
        if (date >= chunk.from && date <= chunk.to) {
          acc.Gemini += bucket.Gemini;
          acc.OpenAI += bucket.OpenAI;
          acc.Claude += bucket.Claude;
          acc.Other += bucket.Other;
        }
      }
      filled.push(acc);
    }
    return filled;
  }
  // Legacy `day` grouping — sparse buckets sorted ascending (a single-day
  // window yields exactly one bucket).
  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([label, b]) => ({ ...b, bucket: label }));
}
