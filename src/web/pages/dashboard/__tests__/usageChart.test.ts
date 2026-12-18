import { describe, expect, it } from "vitest";
import { groupUsageByPeriod, localHourKey } from "../usageChart";

describe("localHourKey — BE hour-row formats", () => {
  it("parses the usage endpoint's timestamptz isoformat (+00:00 suffix)", () => {
    // Bug 2026-12-18: `+00:00` went through the `+ ":00:00Z"` path → Invalid
    // Date → every hourly bucket keyed `NaN-NaN-NaNTNaN` → all-zero chart.
    expect(localHourKey("2026-12-18T09:00:00+00:00")).toBe(
      `2026-12-18T${String((9 + 7) % 24).padStart(2, "0")}`, // UTC+7 fixture
    );
  });

  it("parses a Z-suffixed ISO hour", () => {
    expect(localHourKey("2026-12-18T09:00:00Z")).toBe(
      `2026-12-18T${String((9 + 7) % 24).padStart(2, "0")}`,
    );
  });

  it("parses the quiz endpoint's naive UTC hour — both precisions", () => {
    // Quiz bucket=hour is date_trunc on a naive UTC timestamp → full seconds.
    expect(localHourKey("2026-12-18T09:00:00")).toBe(
      `2026-12-18T${String((9 + 7) % 24).padStart(2, "0")}`,
    );
    // Minute precision stays safe too.
    expect(localHourKey("2026-12-18T09:00")).toBe(
      `2026-12-18T${String((9 + 7) % 24).padStart(2, "0")}`,
    );
  });

  it("returns an empty key for garbage input instead of NaN", () => {
    expect(localHourKey("not-a-date")).toBe("");
  });
});

describe("groupUsageByPeriod — hour rows with +00:00 offsets land on the axis", () => {
  it("credits a +00:00-suffixed row to its local hour bucket", () => {
    const anchor = `2026-12-18`;
    const localHour = String((9 + 7) % 24).padStart(2, "0"); // 16h in UTC+7
    const buckets = groupUsageByPeriod(
      [
        {
          date: "2026-12-18T09:00:00+00:00",
          provider: "gemini",
          model: "gemini-3.5-flash-lite",
          request_count: 2,
          input_tokens: 100,
          output_tokens: 50,
        },
      ],
      "hour",
      anchor,
    );
    const hit = buckets.find((bucket) => bucket.bucket === `${localHour}h`);
    expect(hit?.Gemini).toBe(150);
  });
});
