// node scripts/check-db-no-store.mjs — runs before every `next build` (package.json "build").
//
// Why: the Neon driver talks to the database over fetch(), and Next.js saves a fetch() answer in its
// data cache for ever, keyed by the query and its values. A server page that read the database before
// it touched cookies (Bills) then showed old data: "Yesterday" returned what "Today" had been asked
// the afternoon before. The fix is that nothing may be saved: the one database client says
// cache "no-store", and the root layout makes "no-store" the default for every other fetch.
// This check fails the build if either is removed, or if a second database client appears.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const problems = [];

// 1. the one database client never lets Next.js keep an answer
if (!/neon\(\s*url\s*,\s*\{[^}]*fetchOptions\s*:\s*\{[^}]*cache\s*:\s*["']no-store["']/s.test(read("lib/db.ts"))) {
  problems.push('lib/db.ts: neon(url, …) must pass { fetchOptions: { cache: "no-store" } } — otherwise Next.js keeps every query answer for ever.');
}

// 2. every other fetch() on a page also defaults to no-store
if (!/export\s+const\s+fetchCache\s*=\s*["']default-no-store["']/.test(read("app/layout.tsx"))) {
  problems.push('app/layout.tsx: must have export const fetchCache = "default-no-store" — the second layer against saved answers.');
}

// 3. there is only one database client (a second one would not have the setting above)
const walk = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
  const rel = `${dir}/${e.name}`;
  if (e.isDirectory()) return e.name === "node_modules" || e.name.startsWith(".") ? [] : walk(rel);
  return /\.(ts|tsx|js|jsx|mjs)$/.test(e.name) ? [rel] : [];
});
for (const f of ["app", "lib", "components"].flatMap(walk)) {
  if (f !== "lib/db.ts" && /\bneon\s*\(/.test(read(f))) {
    problems.push(`${f}: creates its own database client — use sql from "@/lib/db" so the no-store setting applies.`);
  }
}

if (problems.length) {
  console.error("\nDatabase answers could be saved by Next.js (this showed old bills on 19 Dec 2026):\n");
  for (const p of problems) console.error(`  ✗ ${p}`);
  console.error("\nSee the comment at the top of scripts/check-db-no-store.mjs.\n");
  process.exit(1);
}
console.log("db no-store: ok");
