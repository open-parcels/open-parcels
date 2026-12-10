import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { loadRules, withEmailRules } from "open-parcels-rules";
import { z } from "zod";
import { register, type RegisteredProvider } from "./registry.js";
import type { CarrierProvider, EmailRuleDefinition } from "../provider/api.js";
import { isDeclarative, type ProviderManifest } from "../provider/manifest.js";

/**
 * Declarative providers (`docs/provider-manifest-and-sandbox.md` §1, `docs/rules-split.md`): a
 * manifest and `email-rules.json`, no code. The core runs their email rules itself, never in a
 * sandbox and with no call to the provider (decision record 0002 §2.14), exactly as it runs the
 * email rules of an official code provider. Only the official repository's signed package brings
 * them for now: their patterns run in the core.
 */

/** The email rules of a declarative provider, next to its manifest. */
export const EMAIL_RULES_FILE = "email-rules.json";
const EMAIL_RULES_CAP = 512 * 1024;
/** As many as an official code provider may hand over (`sandbox/installed-wire.ts`). */
const MAX_RULES = 50;

const definitionsSchema = z.array(z.record(z.string(), z.unknown())).min(1).max(MAX_RULES);

/**
 * Parses `email-rules.json` and checks every rule against the email rule schema by compiling it
 * once (`withEmailRules` throws on a rule that does not match, or on two with one id).
 */
export function parseEmailRules(body: Buffer, source: string): EmailRuleDefinition[] {
  if (body.length > EMAIL_RULES_CAP) throw new Error(`${source} is too large`);
  const parsed = definitionsSchema.safeParse(JSON.parse(body.toString("utf8")));
  if (!parsed.success) {
    throw new Error(`${source} must list 1 to ${String(MAX_RULES)} email rules`);
  }
  const definitions = parsed.data as EmailRuleDefinition[];
  withEmailRules(loadRules(), definitions);
  return definitions;
}

/** Reads a declarative provider's email rules from its folder. */
export function readEmailRules(folder: string): EmailRuleDefinition[] {
  const file = path.join(folder, EMAIL_RULES_FILE);
  if (!existsSync(file)) throw new Error(`${file} is missing`);
  return parseEmailRules(readFileSync(file), file);
}


/**
 * A declarative provider in the registry: the manifest and its rules, registered like any provider
 * (so the manifest checks apply), with no connections, sign-in, network or code of its own.
 */
export function declarativeProvider(
  manifest: ProviderManifest,
  emailRules: readonly EmailRuleDefinition[],
): RegisteredProvider {
  if (!isDeclarative(manifest)) throw new Error(`${manifest.id} is not a declarative provider`);
  const code: CarrierProvider<Record<string, unknown>, null> = {
    id: manifest.id,
    // As every keyless provider's: it has no connections to configure or sign in.
    configSchema: z.looseObject({}),
    secretSchema: z.null(),
    signIn: { type: "none" },
    http: { limits: {} },
    emailRules,
  };
  return register(code, manifest);
}
