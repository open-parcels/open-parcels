import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Logger } from "pino";
import { z } from "zod";
import type { Clock } from "../clock.js";
import type { ProviderRegistry } from "../engine/registry.js";
import {
  removeProviderTexts,
  setProviderTexts,
  TRANSLATED_LANGUAGES,
  type ProviderTables,
} from "../i18n/translate.js";
import { declarativeProvider, readEmailRules } from "../engine/declarative.js";
import { isDeclarative, parseManifest, type ProviderManifest } from "../provider/manifest.js";
import { Sandbox } from "../sandbox/host.js";
import { available, DESCRIBE_TIMEOUT_MS, describedProvider } from "../sandbox/installed.js";
import type { SandboxFiles } from "../sandbox/providers.js";
import { rebuildProviderError } from "../sandbox/provider-wire.js";

/**
 * The official repository's providers (decision record 0006): verified installs in
 * `<data>/installs/providers/<id>/` (manifest, `provider.mjs`, `i18n/<lang>.json`), served from
 * ONE sandbox child for all of them (`sandbox/official-guest.ts`). A declarative provider (manifest
 * and `email-rules.json`, no code) runs in the core, without the sandbox. At start the core asks each for
 * its description, registers it and adds its texts, then stops the child: the next call starts a
 * fresh one that loads only the providers called, which are those with a connection.
 */

/** Heap of the shared child: the providers in use, a few connections' results at a time. */
const MEMORY_MB = 256;
const TEXTS_CAP = 256 * 1024;
const textsSchema = z.record(z.string().max(2000), z.string().max(4000));

/** A provider's own translations, next to its manifest. */
export function readProviderTexts(folder: string): ProviderTables {
  const tables: Partial<Record<(typeof TRANSLATED_LANGUAGES)[number], Record<string, string>>> = {};
  for (const language of TRANSLATED_LANGUAGES) {
    const file = path.join(folder, "i18n", `${language}.json`);
    if (!existsSync(file)) continue;
    const body = readFileSync(file);
    if (body.length > TEXTS_CAP) throw new Error(`${file} is too large`);
    tables[language] = textsSchema.parse(JSON.parse(body.toString("utf8")));
  }
  return tables;
}

export interface OfficialDeps {
  /** `<data>/installs/providers`. */
  readonly dir: string;
  readonly files: SandboxFiles;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly registry: ProviderRegistry;
}

export class OfficialProviders {
  #sandbox: Sandbox | undefined;
  #running: readonly string[] = [];

  constructor(private readonly deps: OfficialDeps) {}

  /** `<data>/installs/providers/`: every installed provider's folder. */
  get dir(): string {
    return this.deps.dir;
  }

  folder(id: string): string {
    return path.join(this.deps.dir, id);
  }

  /** Until when the shared sandbox is paused after crashing too often; null while it runs. */
  get pausedUntil(): string | null {
    return this.#sandbox?.pausedUntil ?? null;
  }

  /** The ids served now. */
  get running(): readonly string[] {
    return this.#running;
  }

  #sandboxFor(folders: ReadonlyMap<string, string>): Sandbox {
    const { files, clock } = this.deps;
    available(files, files.officialGuest);
    return new Sandbox({
      child: files.child,
      guest: files.officialGuest,
      args: [...folders].flat(),
      readable: [...files.readable, ...folders.values()],
      memoryMb: MEMORY_MB,
      clock,
      rebuildError: rebuildProviderError,
    });
  }

  /**
   * (Re)starts the shared child for these installed providers and registers each that describes
   * itself and fits its manifest. Returns the ids that did not; they stay off and are logged.
   * Throws `SandboxFilesMissingError` when the server runs from its sources.
   */
  start(ids: readonly string[]): Promise<readonly string[]> {
    return this.serve(new Map(ids.map((id) => [id, this.folder(id)])));
  }

  /**
   * As `start`, for providers in other folders (the import tools serve a data folder's installs).
   * Declarative providers need no sandbox: they are registered first, so they read email even when
   * the server runs from its sources (then the code providers stay off and this throws).
   */
  async serve(folders: ReadonlyMap<string, string>): Promise<readonly string[]> {
    if (folders.size === 0) {
      this.stop();
      return [];
    }
    // The providers served now stay registered until their replacements are: a run during the
    // restart finds its provider instead of failing as "not installed" (AU-1-4).
    const previous = this.#running;
    const previousSandbox = this.#sandbox;
    const running: string[] = [];
    const failed: string[] = [];
    const code = new Map<string, string>();
    const fail = (id: string, error: unknown): void => {
      this.deps.registry.remove(id);
      removeProviderTexts(id);
      failed.push(id);
      this.deps.logger.warn(
        { install: id, error: (error as Error).message },
        "An official provider could not start.",
      );
    };
    for (const [id, folder] of folders) {
      try {
        const manifest = this.#manifest(id, folder);
        if (!isDeclarative(manifest)) {
          code.set(id, folder);
          continue;
        }
        this.deps.registry.set(declarativeProvider(manifest, readEmailRules(folder)));
        setProviderTexts(id, readProviderTexts(folder));
        running.push(id);
      } catch (error) {
        fail(id, error);
      }
    }
    this.#running = [...new Set([...previous, ...running])];
    if (code.size > 0) {
      const sandbox = this.#sandboxFor(code);
      try {
        for (const [id, folder] of code) {
          await this.#describe(sandbox, id, folder).then(
            () => running.push(id),
            (error: unknown) => {
              fail(id, error);
            },
          );
        }
      } finally {
        // Every provider was loaded to describe it: the next call starts a child that loads only
        // the providers it is asked for.
        sandbox.stop();
      }
      this.#sandbox = sandbox;
    } else {
      this.#sandbox = undefined;
    }
    if (previousSandbox !== this.#sandbox) previousSandbox?.stop();
    for (const id of previous) {
      if (running.includes(id) || failed.includes(id)) continue;
      this.deps.registry.remove(id);
      removeProviderTexts(id);
    }
    this.#running = running;
    this.deps.logger.info(
      { providers: running.length, code: code.size, failed: failed.length },
      "The official providers run in one shared sandbox, the declarative ones in the core.",
    );
    return failed;
  }

  /** Asks the shared child what a code provider is and registers it. */
  async #describe(sandbox: Sandbox, id: string, folder: string): Promise<void> {
    this.#register(sandbox, id, folder);
    const answer = await sandbox.call("describe", id, {
      capabilities: {},
      timeoutMs: DESCRIBE_TIMEOUT_MS,
    });
    this.#register(sandbox, id, folder, answer);
  }

  /** The manifest in a provider's folder, which must be the provider `id`. */
  #manifest(id: string, folder: string): ProviderManifest {
    const file = path.join(folder, "open-parcels-provider.json");
    const manifest = parseManifest(JSON.parse(readFileSync(file, "utf8")), file);
    if (manifest.id !== id) throw new Error(`The folder ${id} holds provider ${manifest.id}.`);
    return manifest;
  }

  /** Checks the manifest and texts; with the guest's answer, registers the provider. */
  #register(sandbox: Sandbox, id: string, folder: string, answer?: unknown): void {
    const manifest = this.#manifest(id, folder);
    if (isDeclarative(manifest))
      throw new Error(`${id} is a declarative provider: it has no code.`);
    const texts = readProviderTexts(folder);
    if (answer === undefined) return;
    this.deps.registry.set(describedProvider(manifest, answer, sandbox));
    setProviderTexts(id, texts);
  }

  /**
   * Tries a provider's new files in a child of their own before they replace the installed ones:
   * it must load, describe itself and fit its manifest. Throws when it does not. A declarative
   * provider's rules must compile instead.
   */
  async try(id: string, folder: string): Promise<void> {
    const manifest = this.#manifest(id, folder);
    if (isDeclarative(manifest)) {
      declarativeProvider(manifest, readEmailRules(folder));
      readProviderTexts(folder);
      return;
    }
    const sandbox = this.#sandboxFor(new Map([[id, folder]]));
    try {
      this.#register(sandbox, id, folder);
      const answer = await sandbox.call("describe", id, {
        capabilities: {},
        timeoutMs: DESCRIBE_TIMEOUT_MS,
      });
      describedProvider(manifest, answer, sandbox);
    } finally {
      sandbox.stop();
    }
  }

  /** Stops the shared child and takes its providers and their texts off the lists. */
  stop(): void {
    this.#sandbox?.stop();
    this.#sandbox = undefined;
    for (const id of this.#running) {
      this.deps.registry.remove(id);
      removeProviderTexts(id);
    }
    this.#running = [];
  }
}
