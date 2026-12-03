/** Writes `src/i18n/messages.generated.ts` from the English catalog (`npm run l10n`). */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const folder = new URL("../src/i18n/", import.meta.url);
const catalog = JSON.parse(readFileSync(new URL("locales/en.json", folder), "utf8"));
const { module } = await runnerImport(fileURLToPath(new URL("message-types.ts", folder)));
writeFileSync(new URL("messages.generated.ts", folder), module.messageTypes(catalog));
