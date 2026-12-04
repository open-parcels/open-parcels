import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STARTER_DIR } from "../builtin-themes.js";
import { systemClock } from "../clock.js";
import { BUILTIN_CARRIERS } from "../engine/builtin-carriers.js";
import { ProviderRegistry } from "../engine/registry.js";
import { OfficialProviders } from "../installs/official.js";
import { checkFiles } from "../installs/package.js";
import { readStarterCopy, starterFiles } from "../installs/starter.js";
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
 * built-in ones and the official ones of the image's starter copy (signature and hashes checked),
 * served from the shared sandbox while the import runs (decision record 0006). An import may run
 * before the server ever started, when the data folder holds no installs yet.
 */
export async function withImportRegistry<T>(
  work: (registry: ProviderRegistry) => Promise<T>,
): Promise<T> {
  const registry = new ProviderRegistry(BUILTIN_CARRIERS);
  const copy = readStarterCopy(STARTER_DIR);
  const folders = new Map<string, string>();
  for (const item of copy?.manifest.items ?? []) {
    if (copy === null || item.kind !== "provider") continue;
    checkFiles(item, starterFiles(copy, item));
    folders.set(item.id, path.join(copy.dir, item.folder));
  }
  const official = new OfficialProviders({
    dir: path.join(STARTER_DIR, "providers"),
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
