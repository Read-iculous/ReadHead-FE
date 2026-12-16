/**
 * K4 release guard — run BEFORE a staging/production build.
 *
 * The API and portal origins are inlined into the bundle AND into the
 * manifest (`externally_connectable`, handoff page) at build time. A release
 * build without them silently fell back to localhost: the popup home button
 * went dead and the token handoff could only talk to a developer machine.
 *
 * Usage: node scripts/check-build-env.mjs <mode>
 * Reads the same files Vite will (.env, .env.local, .env.<mode>,
 * .env.<mode>.local, plus already-exported VITE_* variables) and fails the
 * build when a required origin is missing, not an http(s) origin, or points
 * at localhost.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";

const REQUIRED = ["VITE_API_BASE_URL", "VITE_WEB_PORTAL_URL"];
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]"]);

export function checkBuildEnv(env, mode) {
  const problems = [];
  for (const name of REQUIRED) {
    const value = (env[name] ?? "").trim();
    if (!value) {
      problems.push(`${name} is not set`);
      continue;
    }
    let url;
    try {
      url = new URL(value);
    } catch {
      problems.push(`${name}="${value}" is not a valid URL`);
      continue;
    }
    if (!["http:", "https:"].includes(url.protocol)) {
      problems.push(`${name}="${value}" must be an http(s) origin`);
    } else if (LOCAL_HOSTS.has(url.hostname)) {
      problems.push(`${name}="${value}" points at localhost — not valid for a ${mode} build`);
    }
  }
  return problems;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const mode = process.argv[2];
  if (!mode) {
    console.error("usage: node scripts/check-build-env.mjs <staging|production>");
    process.exit(2);
  }
  const problems = checkBuildEnv(loadEnv(mode, process.cwd(), "VITE_"), mode);
  if (problems.length > 0) {
    console.error(`[ReadHead] ${mode} build refused — fix .env.${mode}:`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.info(`[ReadHead] ${mode} build env OK`);
}
