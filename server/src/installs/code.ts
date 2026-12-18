import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Logger } from "pino";
import type { Clock } from "../clock.js";
import type { Consumer } from "../consumers/api.js";
import { parseConsumerManifest } from "../consumers/manifest.js";
import type { ProviderRegistry } from "../engine/registry.js";
import { isDeclarative, parseManifest } from "../provider/manifest.js";
import type { Sandbox } from "../sandbox/host.js";
import { startConsumer, startProvider } from "../sandbox/installed.js";
import type { SandboxFiles } from "../sandbox/providers.js";

/**
 * The installed providers and consumers (`docs/registry-and-installs.md`): their files under
 * `<data>/installs/<kind>s/<id>/`, and their sandboxes while the server runs.
 */

export type CodeKind = "provider" | "consumer";

/** An item's built code: one ES module next to its manifest. */
export const CODE_FILE: Readonly<Record<CodeKind, string>> = {
  provider: "provider.mjs",
  consumer: "consumer.mjs",
};
export const CODE_CAP = 2 * 1024 * 1024;
export const CODE_MANIFEST: Readonly<Record<CodeKind, string>> = {
  provider: "open-parcels-provider.json",
  consumer: "open-parcels-consumer.json",
};

/**
 * Every permission a manifest asks for, one short text each, to compare two versions. `wide` adds
 * what else widens the code's reach (connection kinds, the courier map, actions, the numbers it
 * takes, its logo address): for code the owner did not sign, an update that changes those waits
 * for them too (AU-1-39). Official releases, signed by the owner, are held for permissions only.
 */
export function permissionsOf(kind: CodeKind, raw: unknown, wide = false): string[] {
  const hosts = (
    entries: readonly (
      { host: string } | { config: string; private_network_opt_in?: string | undefined }
    )[],
  ): string[] =>
    entries.flatMap((entry) =>
      "host" in entry
        ? [`host ${entry.host}`]
        : [
            `host from ${entry.config}`,
            ...(entry.private_network_opt_in === undefined
              ? []
              : [`own network via ${entry.private_network_opt_in}`]),
          ],
    );
  if (kind === "consumer") {
    const manifest = parseConsumerManifest(raw, "the installed consumer");
    return [
      ...hosts(manifest.permissions.network),
      ...manifest.fields.map((field) => `field ${field}`),
    ];
  }
  const manifest = parseManifest(raw, "the installed provider");
  const { permissions, email } = manifest;
  const switches = { session: permissions.session, user_agent: permissions.user_agent };
  // Not only permissions: anything that widens what the code is given or asked (AU-1-39).
  const reach = !wide
    ? []
    : [
        ...manifest.provides.connections.map((kind) => `connection ${kind}`),
        ...(manifest.provides.live ? ["courier map"] : []),
        ...manifest.actions.map((action) => `action ${action.id}`),
        ...(manifest.tracking === undefined ? [] : [`numbers ${manifest.tracking.accepts}`]),
        ...(manifest.logo_url === undefined ? [] : [`logo ${manifest.logo_url}`]),
      ];
  return [
    ...reach,
    ...hosts(permissions.network),
    ...permissions.image_hosts.map((host) => `pictures from ${host}`),
    ...permissions.secrets.map((secret) => `stores ${secret}`),
    ...(email?.from_domains ?? []).map((domain) => `emails from ${domain}`),
    ...(permissions.home_postcode === true ? ["home postcode"] : []),
    ...Object.entries(switches).flatMap(([name, on]) => (on ? [name] : [])),
  ];
}

export interface CodeDeps {
  readonly dataDir: string;
  readonly files: SandboxFiles;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly registry: ProviderRegistry;
  /** The consumers the Consumers page offers; installed ones are added. */
  readonly consumers: Map<string, Consumer>;
}

export class InstalledCode {
  readonly #sandboxes = new Map<string, Sandbox>();

  constructor(private readonly deps: CodeDeps) {}

  #folder(kind: CodeKind, id: string): string {
    return path.join(this.deps.dataDir, "installs", `${kind}s`, id);
  }

  /** The manifest of the installed version, or undefined when there is none. */
  manifest(kind: CodeKind, id: string): unknown {
    const file = path.join(this.#folder(kind, id), CODE_MANIFEST[kind]);
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as unknown) : undefined;
  }

  /** Starts an item from its folder; throws when its code does not fit its manifest. */
  async #start(kind: CodeKind, folder: string): Promise<{ sandbox: Sandbox; add: () => void }> {
    const { files, clock, registry, consumers } = this.deps;
    const raw = JSON.parse(readFileSync(path.join(folder, CODE_MANIFEST[kind]), "utf8")) as unknown;
    if (kind === "provider") {
      const manifest = parseManifest(raw, folder);
      if (isDeclarative(manifest)) {
        throw new Error("Declarative providers come only from the official repository for now.");
      }
      const { item, sandbox } = await startProvider(files, folder, manifest, clock);
      const add = (): void => {
        registry.set(item);
      };
      return { sandbox, add };
    }
    const manifest = parseConsumerManifest(raw, folder);
    const { item, sandbox } = await startConsumer(files, folder, manifest, clock);
    const add = (): void => {
      consumers.set(manifest.id, item);
    };
    return { sandbox, add };
  }

  /** Runs an installed item; on failure it stays off and the reason is logged. */
  async load(kind: CodeKind, id: string): Promise<void> {
    this.unload(kind, id);
    const { sandbox, add } = await this.#start(kind, this.#folder(kind, id));
    this.#sandboxes.set(`${kind}/${id}`, sandbox);
    add();
  }

  /** Tries new code in a folder of its own, then puts it in the installed one's place. */
  async place(kind: CodeKind, id: string, manifest: unknown, code: Buffer): Promise<string> {
    const target = this.#folder(kind, id);
    const staging = path.join(path.dirname(target), `.staging-${randomBytes(6).toString("hex")}`);
    mkdirSync(staging, { recursive: true });
    try {
      writeFileSync(path.join(staging, CODE_MANIFEST[kind]), JSON.stringify(manifest));
      writeFileSync(path.join(staging, CODE_FILE[kind]), code);
      const { sandbox } = await this.#start(kind, staging);
      sandbox.stop();
      rmSync(target, { recursive: true, force: true });
      renameSync(staging, target);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
    await this.load(kind, id);
    return createHash("sha256").update(code).digest("hex");
  }

  /** Stops an item and takes it off the lists; its files stay. */
  unload(kind: CodeKind, id: string): void {
    const key = `${kind}/${id}`;
    const sandbox = this.#sandboxes.get(key);
    if (sandbox === undefined) return;
    sandbox.stop();
    this.#sandboxes.delete(key);
    if (kind === "provider") this.deps.registry.remove(id);
    else this.deps.consumers.delete(id);
  }

  remove(kind: CodeKind, id: string): void {
    this.unload(kind, id);
    rmSync(this.#folder(kind, id), { recursive: true, force: true });
  }

  stop(): void {
    for (const sandbox of this.#sandboxes.values()) sandbox.stop();
    this.#sandboxes.clear();
  }
}
