/**
 * FE-40 spike runner — builds nothing; expects dist-spike/pretext-spike.js to
 * exist (npm run spike:pretext chains the vite build first). Launches real
 * Chromium via Playwright, loads the IIFE harness on a blank page, runs the
 * three ADR-20 go/no-go criteria, then emulates a zoom-level DPR change via
 * CDP for the clearCache() scenario and writes full results JSON to
 * .test-reports/spike-pretext-results.json.
 *
 * Exit code 0 = go verdict, 2 = no-go verdict, 1 = harness error.
 */
import { chromium } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const resultsDir = resolve(".test-reports");

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on("pageerror", (error) => {
    console.error("PAGE ERROR:", error.message);
  });
  await page.goto("about:blank");
  await page.addScriptTag({ path: "dist-spike/pretext-spike.js" });

  const partial = await page.evaluate(() => window.__pretextSpike.run());

  // Zoom/DPI scenario (README caveat): change deviceScaleFactor like a page
  // zoom would, then clearCache() + re-prepare must restore parity.
  const dpr = (await page.evaluate(() => window.devicePixelRatio)) === 3 ? 2 : 3;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 900,
    deviceScaleFactor: dpr,
    mobile: false,
  });
  const results = await page.evaluate((factor) => window.__pretextSpike.runDprRecheck(factor), dpr);
  void partial;

  mkdirSync(resultsDir, { recursive: true });
  const outPath = resolve(resultsDir, "spike-pretext-results.json");
  writeFileSync(outPath, JSON.stringify(results, null, 2));

  // Console summary
  const { criterion1: c1, criterion2: c2, criterion3: c3, overlay, dprChange, verdict } = results;
  console.log("=== FE-40 pretext spike results ===");
  console.log(
    `criterion1 parity : ${c1.checked} paragraphs, maxDelta=${c1.maxDeltaPx}px, wrapMismatches=${c1.lineCountMismatches} -> ${c1.pass ? "PASS" : "FAIL"}`,
  );
  console.log(
    `criterion2 CPU    : ${c2.words} words, prepare=${c2.prepareMs.toFixed(1)}ms, layout=${c2.layoutMs.toFixed(1)}ms, ${c2.msPer1000Words.toFixed(2)}ms/1000w -> ${c2.pass ? "PASS" : "FAIL"}`,
  );
  console.log(
    `criterion3 fonts  : flashDemonstrated=${c3.flashDemonstrated}, postLoadFailures=${c3.postLoadParityFailures}/${c3.paragraphs} -> ${c3.pass ? "PASS" : "FAIL"}`,
  );
  console.log(
    `overlay demo      : attach=${overlay.attachMs.toFixed(1)}ms, off=${overlay.instantOffMs.toFixed(1)}ms, hostUnchanged=${overlay.hostLayoutUnchanged}, bionicLines=${overlay.bionicLinesPainted}, spanParityMismatches=${overlay.bionicSpansParity.mismatches}/${overlay.bionicSpansParity.checked} -> ${overlay.pass ? "PASS" : "FAIL"}`,
  );
  console.log(
    `dpr change        : DSF=${dprChange.deviceScaleFactor}, failures=${dprChange.parityFailures} -> ${dprChange.pass ? "PASS" : "FAIL"}`,
  );
  for (const reason of verdict.reasons) console.log(`verdict: ${reason}`);
  console.log(`full results: ${outPath}`);

  process.exit(verdict.go ? 0 : 2);
} finally {
  await browser.close();
}
