/** Writes `src/i18n/messages.generated.ts` from the English catalog (`npm run l10n`). */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const folder = new URL("../src/i18n/", import.meta.url);
/** @type {Record<string, string>} */
// JSDoc casts are not applied to this plain .mjs (no checkJs); the catalog is plain JSON of strings.
// eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
const catalog = /** @type {Record<string, string>} */ (
  JSON.parse(readFileSync(new URL("locales/en.json", folder), "utf8"))
);
/** @type {{ module: { messageTypes: (catalog: Record<string, string>) => string } }} */
const loaded = /** @type {never} */ (
  await runnerImport(fileURLToPath(new URL("message-types.ts", folder)))
);
writeFileSync(new URL("messages.generated.ts", folder), loaded.module.messageTypes(catalog));
