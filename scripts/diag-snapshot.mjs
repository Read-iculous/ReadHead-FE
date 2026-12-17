import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-snapdiag-")), {
  channel: "chromium", headless: false, viewport: { width: 800, height: 600 },
});
const page = await ctx.newPage();
await page.setContent("<div id='a'>Xin chào các bạn — đoạn text dài hơn mười ký tự</div><span role='status'>Đã cắt còn 10 KB</span>");
await sleep(500);
const cdp = await ctx.newCDPSession(page);
const snap = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] });
let counts = {};
let sample = [];
for (const doc of snap.documents) {
  for (let i = 0; i < doc.nodes.nodeType.length; i++) {
    const nt = doc.nodes.nodeType[i];
    counts[nt] = (counts[nt] ?? 0) + 1;
    if (nt === 3) {
      const k = doc.nodes.nodeValue[i];
      const v = k >= 0 ? snap.strings[k] : "";
      if (v.length > 0) sample.push(v.slice(0, 40));
    }
  }
}
console.log("documents:", snap.documents.length, "nodeType counts:", JSON.stringify(counts));
console.log("text samples:", JSON.stringify(sample.slice(0, 5)));
// element nodeValue?
const docs = snap.documents[0];
for (let i = 0; i < docs.nodes.nodeType.length; i++) {
  if (docs.nodes.nodeType[i] === 1) {
    const attrs = (docs.nodes.attributes?.[i] ?? []).flat(2);
    const flat = Array.isArray(attrs) ? attrs.flat(2) : [];
    for (let k = 0; k + 1 < flat.length; k += 2) {
      if (snap.strings[flat[k]] === "role" && snap.strings[flat[k + 1]] === "status") {
        console.log("status span nodeValue index:", docs.nodes.nodeValue[i], "→", JSON.stringify(docs.nodes.nodeValue[i] >= 0 ? snap.strings[docs.nodes.nodeValue[i]] : ""));
      }
    }
  }
}
await ctx.close();
