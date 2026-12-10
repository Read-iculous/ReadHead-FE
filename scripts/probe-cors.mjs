/** One-off: does a content-script (isolated world) fetch to :8001 bypass CORS on real Chrome? */
import { chromium } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";

const server = http.createServer((_q, r) => {
  r.writeHead(200);
  r.end("<html><body><p>hi</p></body></html>");
});
await new Promise((r) => server.listen(8897, r));
const DIST = "C:/Users/Asus/Desktop/ReadHead/ReadHead-FE/dist-extension";
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "cors-")), {
  channel: "chrome",
  headless: true,
  args: ["--disable-extensions-except=" + DIST, "--load-extension=" + DIST],
});
const page = await ctx.newPage();
await page.goto("http://localhost:8897/");
await page.waitForTimeout(1500);
const cdp = await ctx.newCDPSession(page);
const contexts = [];
cdp.on("Runtime.executionContextCreated", (e) => contexts.push(e.context));
await cdp.send("Runtime.enable");
await page.reload();
await page.waitForTimeout(2500);
console.log("contexts:", JSON.stringify(contexts.map((c) => c.name + "|" + c.origin.slice(0, 45))));
for (const c of contexts) {
  if (c.name.includes("playwright")) continue;
  try {
    const r = await cdp.send("Runtime.evaluate", {
      contextId: c.id,
      expression: `fetch("http://localhost:8001/api/v1/reading/highlights?page=1&page_size=5&page_url=http://localhost:8897/", { headers: { "X-User-ID": "00000000-0000-0000-0000-000000000000" } }).then(r => "OK " + r.status).catch(e => "FAIL " + e.message)`,
      returnByValue: true,
      awaitPromise: true,
    });
    console.log("world:", JSON.stringify(c.name).slice(0, 40), c.origin.slice(0, 50), "→", r.result?.value);
  } catch {
    /* destroyed context */
  }
}
await ctx.close();
server.close();
