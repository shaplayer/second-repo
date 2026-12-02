import { spawnSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const excludedTests = new Set([
  "lib/alerts/test-alerts.ts",
  "lib/ingest/test-support.ts",
]);

async function findTests(directory: string): Promise<string[]> {
  const entries = await readdir(resolve(projectRoot, directory), { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return findTests(path);
      if (entry.isFile() && /^test-.*\.ts$/.test(entry.name)) return [path];
      return [];
    }),
  );
  return nested.flat();
}

async function main() {
  const scope = process.argv[2] ?? "all";
  const roots = scope === "all" ? ["lib", "scripts"] : scope === "ingest" ? ["lib/ingest"] : null;
  if (!roots) throw new Error(`Unknown test scope "${scope}". Use "all" or "ingest".`);

  const tests = (await Promise.all(roots.map(findTests)))
    .flat()
    .map((path) => relative(projectRoot, resolve(projectRoot, path)).split("\\").join("/"))
    .filter((path) => !excludedTests.has(path))
    .sort();
  if (tests.length === 0) throw new Error(`No tests found for scope "${scope}".`);

  const tsxCli = createRequire(import.meta.url).resolve("tsx/cli");
  console.log(`Running ${tests.length} ${scope} tests`);
  for (const test of tests) {
    console.log(`\n> ${test}`);
    const result = spawnSync(
      process.execPath,
      [tsxCli, resolve(projectRoot, test)],
      { cwd: projectRoot, stdio: "inherit" },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      return;
    }
  }
}

main().catch((error: unknown) => {
  console.error("Test runner failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
