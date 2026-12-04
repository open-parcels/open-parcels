import { cpSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import type { SandboxFiles } from "../../src/sandbox/providers.js";

const SERVER = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));

/**
 * Builds the sandbox's child and the guests of installed code into `<root>/dist/sandbox/`, as the
 * image has them, so tests run installed providers in real sandboxes.
 */
export async function buildSandboxFiles(root: string): Promise<SandboxFiles> {
  const dist = path.join(root, "dist");
  const out = (name: string): string => path.join(dist, "sandbox", `${name}.js`);
  for (const name of ["child", "installed-guest", "official-guest"]) {
    await build({
      entryPoints: [path.join(SERVER, "src", "sandbox", `${name}.ts`)],
      outfile: out(name),
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node26",
      banner: {
        js: "import { createRequire as __openParcelsRequire } from 'node:module'; const require = __openParcelsRequire(import.meta.url);",
      },
      logLevel: "warning",
    });
  }
  const resolver = createRequire(path.join(SERVER, "package.json"));
  cpSync(
    resolver.resolve("open-parcels-rules/bundle.json"),
    path.join(dist, "sandbox", "bundle.json"),
  );
  cpSync(path.join(SERVER, "package.json"), path.join(dist, "package.json"));
  return {
    child: pathToFileURL(out("child")),
    guest: pathToFileURL(out("child")),
    installedGuest: pathToFileURL(out("installed-guest")),
    officialGuest: pathToFileURL(out("official-guest")),
    readable: [root],
  };
}
