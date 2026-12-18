import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import type { Clock } from "../clock.js";
import type { Consumer } from "../consumers/api.js";
import type { ConsumerManifest } from "../consumers/manifest.js";
import { sandboxedConsumer } from "../consumers/sandboxed.js";
import { parseWith, type RegisteredProvider } from "../engine/registry.js";
import { fileUnderTracked } from "../engine/tracked.js";
import type { EmailRuleDefinition } from "../provider/api.js";
import { networkAllowList, type ProviderManifest } from "../provider/manifest.js";
import { backtracksBadly, schemaPatterns } from "../provider/pattern-guard.js";
import { Sandbox } from "./host.js";
import { descriptionSchema, type ProviderDescription } from "./installed-wire.js";
import { isolated, type ProviderFacts, type SandboxFiles } from "./providers.js";
import { rebuildProviderError } from "./provider-wire.js";

/**
 * Installed code in the core's eyes (`docs/registry-and-installs.md`): each installed provider or
 * consumer runs in a sandbox child of its own, which may read only itself and has no network.
 */

export const DESCRIBE_TIMEOUT_MS = 15_000;
const MEMORY_MB = 96;

export interface Running<T> {
  readonly item: T;
  readonly sandbox: Sandbox;
}

/** Installed code runs only from the built server (the image); from the sources it stays off. */
export class SandboxFilesMissingError extends Error {
  override readonly name = "SandboxFilesMissingError";
}

export function available(files: SandboxFiles, guest: URL = files.installedGuest): void {
  if (!existsSync(fileURLToPath(guest))) {
    throw new SandboxFilesMissingError(
      "Installed code needs the built server (the sandbox's files are missing).",
    );
  }
}

/** A guest's JSON Schema, compiled for the core; a pattern that could hang it is refused (AU-1-36). */
function fromJson(schema: Readonly<Record<string, unknown>>): z.ZodType {
  const bad = schemaPatterns(schema).find(backtracksBadly);
  if (bad !== undefined) {
    throw new Error(`A schema pattern can backtrack without end: ${bad.slice(0, 80)}`);
  }
  return z.fromJSONSchema(schema);
}

/** What a described provider is, answered by the core without a call. */
function factsOf(manifest: ProviderManifest, description: ProviderDescription): ProviderFacts {
  const configSchema = fromJson(description.config);
  const secretSchema = fromJson(description.secret);
  const flows = description.flows.map((flow) => ({
    ...flow,
    fields: flow.fields === null ? null : fromJson(flow.fields),
  }));
  const actions = new Map(
    Object.entries(description.actions).map(([id, schema]) => [id, fromJson(schema)]),
  );
  const { id } = manifest;
  return {
    info: {
      id,
      name: manifest.name,
      countries: manifest.countries,
      connectionKinds: manifest.provides.connections,
      aliases: manifest.aliases ?? [],
      logoUrl: manifest.logo_url ?? null,
      brandColors: manifest.brand_colors ?? null,
      signIn: description.signIn,
      signInFlows: flows,
      configSchema,
      secretSchema,
      imageHosts: manifest.permissions.image_hosts,
      pollIntervalMs: description.pollIntervalMs,
      fallback: manifest.provides.fallback,
      actions: manifest.actions,
    },
    manifest,
    http: {
      limits: description.http.limits,
      ...(manifest.permissions.user_agent && description.http.userAgent !== undefined
        ? { userAgent: description.http.userAgent }
        : {}),
    },
    hostsFor: (rawConfig) => networkAllowList(manifest, rawConfig),
    canFetchAccount: description.canFetchAccount,
    canTrack: description.canTrack,
    canReadLive: description.canReadLive,
    canCheckNumber: description.canCheckNumber,
    canParseEmail: description.canParseEmail,
    // Only the official guest sends them; the core compiles them against the rule schema.
    emailRules: description.emailRules as EmailRuleDefinition[] | null,
    validateConfig: (raw) => parseWith(configSchema, raw, "configuration", id),
    validateSecret: (raw) => parseWith(secretSchema, raw, "sign-in data", id),
    actionInput: (actionId) => actions.get(actionId),
  };
}

/**
 * A provider served from `sandbox`, from the description its guest gave (checked here, since the
 * code that answered is not trusted) and its manifest.
 */
export function describedProvider(
  manifest: ProviderManifest,
  answer: unknown,
  sandbox: Pick<Sandbox, "call">,
): RegisteredProvider {
  const provider = isolated(factsOf(manifest, descriptionSchema.parse(answer)), sandbox);
  return {
    ...provider,
    async track(base, rawConfig, rawSecret, trackingNumbers) {
      const result = await provider.track(base, rawConfig, rawSecret, trackingNumbers);
      // Again on this side: an answer can only be about the parcels asked for.
      return fileUnderTracked(manifest.id, trackingNumbers, result, base.logger);
    },
  };
}

/** Starts an installed provider's sandbox and asks what it is; throws when it does not fit. */
export async function startProvider(
  files: SandboxFiles,
  folder: string,
  manifest: ProviderManifest,
  clock: Clock,
): Promise<Running<RegisteredProvider>> {
  available(files);
  const sandbox = new Sandbox({
    child: files.child,
    guest: files.installedGuest,
    args: [folder],
    readable: [...files.readable, folder],
    memoryMb: MEMORY_MB,
    clock,
    rebuildError: rebuildProviderError,
  });
  try {
    const answer = await sandbox.call("describe", null, {
      capabilities: {},
      timeoutMs: DESCRIBE_TIMEOUT_MS,
    });
    return { item: describedProvider(manifest, answer, sandbox), sandbox };
  } catch (error) {
    sandbox.stop();
    throw error;
  }
}

const consumerDescription = z.object({
  config: z.record(z.string(), z.unknown()),
  secret: z.record(z.string(), z.unknown()).nullable().default(null),
});

/** Starts an installed consumer: its `consumer.mjs` is the sandbox's guest itself. */
export async function startConsumer(
  files: SandboxFiles,
  folder: string,
  manifest: ConsumerManifest,
  clock: Clock,
): Promise<Running<Consumer>> {
  available(files);
  if (manifest.permissions.smtp) throw new Error("Only the built-in email consumer sends email.");
  const sandbox = new Sandbox({
    child: files.child,
    guest: pathToFileURL(path.join(folder, "consumer.mjs")),
    memoryMb: MEMORY_MB,
    clock,
    rebuildError: rebuildProviderError,
  });
  try {
    const answer = consumerDescription.parse(
      await sandbox.call("describe", null, { capabilities: {}, timeoutMs: DESCRIBE_TIMEOUT_MS }),
    );
    const description = {
      manifest,
      configSchema: fromJson(answer.config),
      secretSchema: answer.secret === null ? null : fromJson(answer.secret),
    };
    return { item: sandboxedConsumer(description, sandbox), sandbox };
  } catch (error) {
    sandbox.stop();
    throw error;
  }
}
