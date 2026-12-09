/**
 * Spike bundle entry (FE-40) — exposes the harness to the runner script
 * (scripts/spike-pretext.mjs) on a blank page. NOT part of the extension or
 * web-portal builds; the IIFE bundle lives in dist-spike/ (gitignored).
 */
import fontDataUrl from "./OpenDyslexic-Regular.woff2?url";
import { runDprRecheck, runSpike, type SpikeResults } from "./harness";

declare global {
  interface Window {
    __pretextSpike: {
      run: () => Promise<SpikeResults>;
      runDprRecheck: (deviceScaleFactor: number) => SpikeResults;
    };
  }
}

window.__pretextSpike = {
  run: () => runSpike(fontDataUrl),
  runDprRecheck: (deviceScaleFactor) => runDprRecheck(deviceScaleFactor),
};
