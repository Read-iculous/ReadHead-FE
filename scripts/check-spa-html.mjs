import { readFileSync } from "node:fs";
const src = readFileSync("scripts/probe-batchD-file02.mjs", "utf8");
const m = src.match(/const SPA_HTML = `([\s\S]*?)`;/);
if (!m) { console.log("not found"); process.exit(1); }
const html = m[1]
  .replace(/\$\{JSON\.stringify\(viParagraphs\((.*?)\)\)\}/g, '"paras"')
  .replace(/\$\{JSON\.stringify\(KB10\)\}/g, '"xxx"')
  .replace(/\$\{JSON\.stringify\(KB_OVER\)\}/g, '"yyy"')
  .replace(/\$\{JSON\.stringify\(UNICODE_TXT\)\}/g, '"uni"')
  .replace(/\$\{JSON\.stringify\((.*?)\)\}/g, '"mock"');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
import { writeFileSync } from "node:fs";
import vm from "node:vm";
scripts.forEach((s, i) => {
  writeFileSync(process.env.TEMP + "\\opencode\\spa-script-" + i + ".js", s[1]);
  try {
    new vm.Script(s[1], { filename: "spa-script-" + i + ".js" });
    console.log("script", i, "OK");
  } catch (e) {
    console.log("script", i, "SYNTAX ERROR:", e.stack.split("\n").slice(0, 4).join(" | "));
  }
});
