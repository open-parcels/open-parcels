/**
 * Builds the provider kit (`docs/provider-kit.md`): the npm package `open-parcels` with the types
 * of `open-parcels/provider`, a copy of it to test against, and `open-parcels build`, which turns a
 * provider's TypeScript into the one file a server runs. At run time a provider gets the server's
 * own copy of the API, never this one.
 *
 * Usage, from `server/`: node dist/tools/sdk.js <output folder>   (then `npm pack` in it)
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { build } from "esbuild";
import { runTool, type ToolMain } from "./cli.js";

/** `open-parcels build [entry] [output]`: plain JavaScript, so the package needs no build step. */
const CLI = `#!/usr/bin/env node
import { build } from "esbuild";
const [command, entry = "src/index.ts", outfile = "provider.mjs"] = process.argv.slice(2);
if (command !== "build") {
  console.error("Usage: open-parcels build [src/index.ts] [provider.mjs]");
  process.exit(2);
}
await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
  external: ["open-parcels/provider", "zod"],
  legalComments: "none",
  logLevel: "info",
});
`;

interface ServerPackage {
  readonly version: string;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly devDependencies: Readonly<Record<string, string>>;
}

export const main: ToolMain = async ([target]) => {
  if (target === undefined) throw new Error("Pass the output folder.");
  const out = path.resolve(target);
  const server = process.cwd();
  rmSync(out, { recursive: true, force: true });
  mkdirSync(path.join(out, "bin"), { recursive: true });

  const resolver = createRequire(path.join(server, "package.json"));
  const tsc = path.join(path.dirname(resolver.resolve("typescript/package.json")), "bin", "tsc");
  const config = path.join(server, "tsconfig.sdk.json");
  const types = ["--outDir", path.join(out, "types")];
  execFileSync(process.execPath, [tsc, "-p", config, ...types], { stdio: "inherit" });

  await build({
    entryPoints: [path.join(server, "src", "provider", "api.ts")],
    outfile: path.join(out, "dist", "provider.js"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node26",
    external: ["zod", "tough-cookie", "undici"],
    legalComments: "none",
    logLevel: "warning",
  });
  // The rules read their bundle next to their own module; their types travel with the package.
  const rules = resolver.resolve("open-parcels-rules/bundle.json");
  cpSync(rules, path.join(out, "dist", "bundle.json"));
  const rulesRoot = path.dirname(path.dirname(rules));
  const bundled = path.join(out, "node_modules", "open-parcels-rules");
  for (const name of ["package.json", "dist"]) {
    cpSync(path.join(rulesRoot, name), path.join(bundled, name), { recursive: true });
  }

  const own = JSON.parse(readFileSync(path.join(server, "package.json"), "utf8")) as ServerPackage;
  const version = (name: string): string =>
    own.dependencies[name] ?? own.devDependencies[name] ?? "*";
  const manifest = {
    name: "open-parcels",
    version: own.version,
    description: "Write providers for open-parcels.",
    type: "module",
    license: "Unlicense",
    repository: "https://github.com/open-parcels/open-parcels",
    engines: { node: ">=26" },
    bin: { "open-parcels": "bin/open-parcels.mjs" },
    exports: {
      "./provider": { types: "./types/provider/api.d.ts", default: "./dist/provider.js" },
    },
    dependencies: Object.fromEntries([
      ...["esbuild", "tough-cookie", "undici", "zod", "@types/node"].map((name) => [
        name,
        version(name),
      ]),
      ["open-parcels-rules", "*"],
    ]) as Record<string, string>,
    bundleDependencies: ["open-parcels-rules"],
  };
  writeFileSync(path.join(out, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(path.join(out, "bin", "open-parcels.mjs"), CLI, { mode: 0o755 });
  cpSync(path.join(server, "..", "docs", "provider-kit.md"), path.join(out, "README.md"));
  cpSync(path.join(server, "..", "LICENSE"), path.join(out, "LICENSE"));
};

if (import.meta.main) {
  runTool("Building the provider kit failed", main);
}
