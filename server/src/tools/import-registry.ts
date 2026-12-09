import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { systemClock } from "../clock.js";
import { loadConfig } from "../config.js";
import { BUILTIN_CARRIERS } from "../engine/builtin-carriers.js";
import { ProviderRegistry } from "../engine/registry.js";
import { OfficialProviders } from "../installs/official.js";
import { CODE_FILE } from "../installs/code.js";
import { createLogger } from "../log/logger.js";
import { sandboxFilesIn } from "../sandbox/providers.js";

/** `dist/`: this module sits in `dist/tools/` built, and in a chunk at the root of `dist/` bundled. */
function distDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const built = (dir: string): boolean => existsSync(path.join(dir, "sandbox", "child.js"));
  return [here, path.dirname(here)].find(built) ?? here;
}

/**
 * The providers an import tool checks its connections against and maps old carriers to: the
 * built-in ones and the official ones this installation has installed
 * (`<data>/installs/providers/<id>/`, placed and checked by the server), served from the shared
 * sandbox while the import runs (decision record 0006). The image carries none (decision record
 * 0007): an import before the server ever reached the official repository knows only the built-in
 * providers, and maps nothing to the official ones.
 */
export async function withImportRegistry<T>(
  work: (registry: ProviderRegistry) => Promise<T>,
): Promise<T> {
  const registry = new ProviderRegistry(BUILTIN_CARRIERS);
  const dir = path.join(loadConfig().dataDir, "installs", "providers");
  const folders = new Map<string, string>();
  for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
    const folder = path.join(dir, entry.name);
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    if (existsSync(path.join(folder, CODE_FILE.provider))) folders.set(entry.name, folder);
  }
  const official = new OfficialProviders({
    dir,
    files: sandboxFilesIn(distDir()),
    clock: systemClock,
    logger: createLogger("warn"),
    registry,
  });
  try {
    await official.serve(folders);
    return await work(registry);
  } finally {
    official.stop();
  }
}
