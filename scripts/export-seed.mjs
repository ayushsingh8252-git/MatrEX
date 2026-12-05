/**
 * Exports the researched company directory and the DEMO job listings from
 * src/data/*.ts into server/seed/*.json, which the API loads on startup.
 *
 * Usage: node scripts/export-seed.mjs
 *
 * Job timestamps are relative to "now" in the TS data, so the export records
 * `exportedAt`; the API shifts demo timestamps by (seed time − exportedAt) so
 * demo listings keep realistic recency.
 */
import { createServer } from "vite";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "server", "seed");

const vite = await createServer({ root, server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
try {
  const { companies } = await vite.ssrLoadModule("/src/data/companies.ts");
  const { jobs } = await vite.ssrLoadModule("/src/data/jobs.ts");
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, "companies.json"), JSON.stringify(companies, null, 2) + "\n");
  await writeFile(
    path.join(out, "demo-jobs.json"),
    JSON.stringify({ exportedAt: new Date().toISOString(), jobs }, null, 2) + "\n",
  );
  console.log(`exported ${companies.length} companies and ${jobs.length} demo jobs → server/seed/`);
} finally {
  await vite.close();
}
