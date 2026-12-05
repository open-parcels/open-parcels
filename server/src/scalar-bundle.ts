import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The Scalar API reference's standalone browser build, which the API reference page serves
 * (`api/docs-page.ts`). The image's bundle copies it to `server/api-docs/` (`tools/bundle.ts`); this
 * file sits at the top of `src`, so `../api-docs` resolves the same from `dist` there. Unbundled
 * (development, tests), it comes from the installed package. Null when neither has it.
 */
export function scalarBundlePath(): string | null {
  const bundled = fileURLToPath(new URL("../api-docs/scalar.js", import.meta.url));
  if (existsSync(bundled)) return bundled;
  try {
    // The package exports only its module entry (dist/index.js); the browser build sits next to it.
    const entry = import.meta.resolve("@scalar/api-reference");
    const file = fileURLToPath(new URL("browser/standalone.js", entry));
    return existsSync(file) ? file : null;
  } catch {
    return null;
  }
}
