/**
 * Warns about code duplicated since the baseline (owner 2026-12-17): `npm run duplicates`. New
 * duplicates never fail a gate; `npm run duplicates -- --accept` makes what there is now the
 * baseline (`tools/duplicates-baseline.json`).
 *
 * A duplicate is known by its two files and its text without whitespace, so moving it within a
 * file or formatting it does not make it new.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const BASELINE = path.join(ROOT, "tools", "duplicates-baseline.json");
/** Frozen, generated or translated files, and the providers, which have a repository of their own. */
const IGNORED = ["**/migrations/**", "**/generated.ts", "**/i18n/**", "server/src/carriers/**"];

const placeSchema = z.object({ name: z.string(), start: z.number() });
const reportSchema = z.object({
  duplicates: z.array(
    z.object({
      lines: z.number(),
      fragment: z.string(),
      firstFile: placeSchema,
      secondFile: placeSchema,
    }),
  ),
});
type Duplicate = z.infer<typeof reportSchema>["duplicates"][number];

function findDuplicates(): readonly Duplicate[] {
  const output = mkdtempSync(path.join(tmpdir(), "open-parcels-jscpd-"));
  try {
    const args = ["server/src", "web/src", "--min-lines", "5", "--min-tokens", "50"];
    args.push("--reporters", "json", "--output", output, "--silent", "--ignore", IGNORED.join(","));
    const bin = path.join(ROOT, "node_modules", ".bin", "jscpd");
    const run = spawnSync(bin, args, { cwd: ROOT, encoding: "utf8" });
    if (run.error !== undefined) throw run.error;
    if (run.status !== 0) throw new Error(`jscpd failed: ${run.stderr}`);
    const report = readFileSync(path.join(output, "jscpd-report.json"), "utf8");
    return reportSchema.parse(JSON.parse(report)).duplicates;
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

function keyOf({ firstFile, secondFile, fragment }: Duplicate): string {
  const files = [firstFile.name, secondFile.name].sort().join(" ");
  const text = createHash("sha256").update(fragment.replace(/\s+/gu, "")).digest("hex");
  return `${files} ${text.slice(0, 16)}`;
}

const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const found = findDuplicates();
if (process.argv.includes("--accept")) {
  const keys = [...new Set(found.map(keyOf))].sort();
  writeFileSync(BASELINE, `${JSON.stringify(keys, null, 2)}\n`);
  print(`duplicates: ${String(keys.length)} recorded as the baseline`);
} else {
  const known = new Set(z.array(z.string()).parse(JSON.parse(readFileSync(BASELINE, "utf8"))));
  const fresh = found.filter((duplicate) => !known.has(keyOf(duplicate)));
  const at = (file: Duplicate["firstFile"]): string => `${file.name}:${String(file.start)}`;
  for (const { firstFile, secondFile, lines } of fresh) {
    print(
      `duplicate: ${String(lines)} lines at ${at(firstFile)} and ${at(secondFile)}: could this be a shared function?`,
    );
  }
  print(`duplicates: ${String(fresh.length)} new, ${String(found.length)} in all`);
}
