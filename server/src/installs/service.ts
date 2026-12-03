import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Kysely } from "kysely";
import type { Logger } from "pino";
import type { Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import { libraryFolder } from "../builtin-themes.js";
import type { FetchLike } from "../net/guarded-fetch.js";
import { parseConsumerManifest } from "../consumers/manifest.js";
import { parseManifest } from "../provider/manifest.js";
import { parseThemeManifest } from "../themes/manifest.js";
import { loadTheme } from "../themes/loader.js";
import { readArchive } from "./archive.js";
import {
  CODE_CAP,
  CODE_FILE,
  CODE_MANIFEST,
  permissionsOf,
  type CodeKind,
  type InstalledCode,
} from "./code.js";
import { CommunitySearch } from "./community.js";
import { parseRepositoryUrl, rawFileUrl, releaseTags, type Repository } from "./forge.js";
import { inspectRepository, type Offer, type OfferedItem } from "./inspect.js";
import {
  blocked,
  RegistryClient,
  type InstallKind,
  type RegistryEntry,
  type RegistryState,
} from "./registry.js";
import { getBytes, getJson } from "./remote.js";
import type { ThemeCatalog } from "./themes.js";

/**
 * Installing providers, themes and consumers from git repositories (decision record 0002 §2.8):
 * check a repository, install one item it lists at a pinned commit, switch auto-update, update and
 * uninstall. Themes are declarative and checked by the theme loader; providers and consumers are
 * built code (`provider.mjs`, `consumer.mjs`) and run in a sandbox each (`code.ts`). One without
 * built code is refused with `needs_bundles`.
 */

/** Where an install was started; decides the tier unless the registry lists that commit. */
export type InstallSource = "url" | "community" | "verified" | "official";

export interface InstalledRecord {
  readonly kind: InstallKind;
  readonly id: string;
  readonly name: string;
  readonly tier: "verified" | "custom" | "community";
  readonly repository: string;
  readonly folder: string;
  readonly version: string;
  readonly commit: string;
  readonly autoUpdate: boolean;
  readonly installedAt: string;
  readonly updatedAt: string;
  readonly digest: string | null;
  /** The version before this one, to go back to. */
  readonly previous: { readonly version: string; readonly commit: string } | null;
  /** Why the registry's blocklist switched it off; null while it runs. */
  readonly blocked: string | null;
}

/** An update that waits for the owner, because it asks for more than the installed version. */
export interface WaitingUpdate {
  readonly version: string;
  readonly commit: string;
  readonly adds: readonly string[];
}

type NewRecord = Pick<
  InstalledRecord,
  "kind" | "id" | "name" | "tier" | "repository" | "folder" | "version" | "commit"
> & { readonly digest?: string | null };

/** The repository of an item that came as an uploaded file. */
const UPLOADED = "upload";

export class InstallError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = "InstallError";
    this.reason = reason;
  }
}

export const OFFICIAL_REPOSITORY = "https://github.com/open-parcels/open-parcels-providers";
const FILE_CAP = 1_000_000;
/** Auto-update looks for new versions this often (with up to an hour of jitter). */
const UPDATE_EVERY_MS = 12 * 60 * 60 * 1000;
const JITTER_MS = 60 * 60 * 1000;

export interface InstallDeps {
  readonly db: Kysely<Database>;
  readonly clock: Clock;
  readonly fetch: FetchLike;
  readonly dataDir: string;
  readonly registryUrl: string;
  /** OPENPARCELS_PROVIDERS_REMOTE: off, nothing is fetched (air-gapped). */
  readonly remote: boolean;
  /** OPENPARCELS_PROVIDERS_COMMUNITY: GitHub topic search. */
  readonly community: boolean;
  readonly themes: ThemeCatalog;
  readonly code: InstalledCode;
  readonly logger: Logger;
  /** Built-in ids per kind, which installs may not take. */
  readonly builtinIds: (kind: InstallKind) => ReadonlySet<string>;
}

export class InstallService {
  readonly registry: RegistryClient;
  readonly communitySearch: CommunitySearch;
  private readonly deps: InstallDeps;
  private nextUpdate = 0;
  readonly #waiting = new Map<string, WaitingUpdate>();

  constructor(deps: InstallDeps) {
    this.deps = deps;
    this.registry = new RegistryClient(deps.fetch, deps.clock, deps.registryUrl, deps.remote);
    this.communitySearch = new CommunitySearch(deps.fetch, deps.clock);
  }

  get remote(): boolean {
    return this.deps.remote;
  }

  get community(): boolean {
    return this.deps.remote && this.deps.community;
  }

  async list(): Promise<readonly InstalledRecord[]> {
    const rows = await this.deps.db.selectFrom("installs").selectAll().orderBy("name").execute();
    return rows.map((row) => ({
      kind: row.kind as InstallKind,
      id: row.id,
      name: row.name,
      tier: row.tier as InstalledRecord["tier"],
      repository: row.repository,
      folder: row.folder,
      version: row.version,
      commit: row.commit,
      autoUpdate: row.auto_update === 1,
      installedAt: row.installed_at,
      updatedAt: row.updated_at,
      digest: row.digest,
      previous:
        row.previous_commit === null
          ? null
          : { version: row.previous_version ?? "", commit: row.previous_commit },
      blocked: row.blocked,
    }));
  }

  /** The update of an item that waits for the owner's consent, if any. */
  waiting(kind: InstallKind, id: string): WaitingUpdate | null {
    return this.#waiting.get(`${kind}/${id}`) ?? null;
  }

  /** Runs the installed providers and consumers; one that fails stays off and is logged. */
  async start(): Promise<void> {
    for (const { kind, id, blocked: reason } of await this.list()) {
      if (kind === "theme" || reason !== null) continue;
      try {
        await this.deps.code.load(kind, id);
      } catch (error) {
        this.deps.logger.warn(
          { install: id, error: (error as Error).message },
          "An installed item could not start.",
        );
      }
    }
  }

  stop(): void {
    this.deps.code.stop();
  }

  /** Whether the item came with the server; installs never take its id. */
  isBuiltin(kind: InstallKind, id: string): boolean {
    return this.deps.builtinIds(kind).has(id);
  }

  private requireRemote(): void {
    if (!this.deps.remote) {
      throw new InstallError("remote_off", "Installing is off (OPENPARCELS_PROVIDERS_REMOTE).");
    }
  }

  private repository(url: string): Repository {
    try {
      return parseRepositoryUrl(url);
    } catch (error) {
      throw new InstallError("bad_url", (error as Error).message);
    }
  }

  /** What a repository offers at `ref` (default: its newest release tag). */
  async check(url: string, ref: string | undefined): Promise<Offer> {
    this.requireRemote();
    const repo = this.repository(url);
    const state = await this.registry.read();
    const block = blocked(state.index?.blocklist ?? [], { repository: repo.url });
    if (block !== null && block.severity !== "hidden") {
      throw new InstallError("blocked", block.reason);
    }
    try {
      return await inspectRepository(
        this.deps.fetch,
        repo,
        ref,
        (kind, id) => this.deps.builtinIds(kind).has(id),
        state.index?.blocklist ?? [],
      );
    } catch (error) {
      if (error instanceof InstallError) throw error;
      throw new InstallError("unreadable", (error as Error).message);
    }
  }

  /** The registry entry that lists this repository folder at this commit, if any. */
  private verifiedEntry(state: RegistryState, repository: string, folder: string, commit: string) {
    return state.index?.entries.find(
      (entry) =>
        parseRepositoryUrl(entry.repository).url === repository &&
        entry.path === folder &&
        entry.versions.some((version) => version.commit === commit),
    );
  }

  /** Installs (or updates) one item; returns the record. */
  async install(input: {
    url: string;
    ref?: string | undefined;
    kind: InstallKind;
    id: string;
    source: InstallSource;
    /** An update nobody looks at: refused when it asks for more than the installed version. */
    unattended?: boolean;
  }): Promise<InstalledRecord> {
    if (input.source === "official") return this.installFromLibrary(input.kind, input.id);
    const offer = await this.check(input.url, input.ref);
    const item = offer.items.find((entry) => entry.kind === input.kind && entry.id === input.id);
    if (item === undefined) {
      throw new InstallError(
        "not_listed",
        `${offer.repository} does not list ${input.kind} ${input.id}`,
      );
    }
    if (item.refusal !== null) throw new InstallError(item.refusal, item.detail ?? item.refusal);
    const state = await this.registry.read();
    const verified = this.verifiedEntry(state, offer.repository, item.folder, offer.commit);
    if (input.source === "verified" && verified === undefined) {
      throw new InstallError("not_verified", "The registry does not list this version.");
    }
    const tier =
      verified !== undefined ? "verified" : input.source === "community" ? "community" : "custom";
    let digest: string | null = null;
    if (item.kind === "theme") {
      await this.placeTheme(this.repository(offer.repository), offer.commit, item);
    } else {
      const found = { ...item, kind: item.kind };
      digest = await this.placeCode(offer, found, input.unattended === true);
    }
    const { kind, id, name, folder } = item;
    const { repository, version, commit } = offer;
    return this.record({ kind, id, name, tier, repository, folder, version, commit, digest });
  }

  /** Installs a theme that came with the server: nothing is downloaded, and it updates with it. */
  private async installFromLibrary(kind: InstallKind, id: string): Promise<InstalledRecord> {
    const theme = kind === "theme" ? this.deps.themes.library.get(id) : undefined;
    if (theme === undefined) {
      throw new InstallError("not_listed", `open-parcels does not come with ${kind} ${id}`);
    }
    cpSync(libraryFolder(id), path.join(this.deps.themes.installDir, id), { recursive: true });
    const unversioned = { folder: "", version: "", commit: "" };
    const repository = OFFICIAL_REPOSITORY;
    return this.record({
      kind,
      id,
      name: theme.name,
      tier: "verified",
      repository,
      ...unversioned,
    });
  }

  /** Stores an install (or its new version) and offers it. */
  private async record(item: NewRecord): Promise<InstalledRecord> {
    const now = this.deps.clock.now().toISOString();
    const existing = await this.deps.db
      .selectFrom("installs")
      .select(["auto_update", "installed_at", "version", "commit", "previous_version"])
      .select("previous_commit")
      .where("kind", "=", item.kind)
      .where("id", "=", item.id)
      .executeTakeFirst();
    const moved = existing !== undefined && existing.commit !== item.commit;
    const row = {
      ...item,
      digest: item.digest ?? null,
      previous_version: moved ? existing.version : (existing?.previous_version ?? null),
      previous_commit: moved ? existing.commit : (existing?.previous_commit ?? null),
      blocked: null,
      auto_update: existing?.auto_update ?? (item.tier === "verified" ? 1 : 0),
      installed_at: existing?.installed_at ?? now,
      updated_at: now,
    };
    await this.deps.db
      .insertInto("installs")
      .values(row)
      .onConflict((conflict) => conflict.columns(["kind", "id"]).doUpdateSet(row))
      .execute();
    this.#waiting.delete(`${item.kind}/${item.id}`);
    this.deps.themes.reload();
    const record = (await this.list()).find(
      (entry) => entry.kind === item.kind && entry.id === item.id,
    );
    if (record === undefined) throw new Error("the install was not recorded");
    return record;
  }

  /** Downloads a provider's or consumer's manifest and code and runs it; its code's SHA-256. */
  private async placeCode(
    offer: Offer,
    item: OfferedItem & { readonly kind: CodeKind },
    unattended: boolean,
  ): Promise<string> {
    const repo = this.repository(offer.repository);
    const file = (name: string): URL => rawFileUrl(repo, offer.commit, `${item.folder}/${name}`);
    const raw = await getJson(this.deps.fetch, file(CODE_MANIFEST[item.kind]), 64 * 1024);
    const current = this.deps.code.manifest(item.kind, item.id);
    if (unattended && current !== undefined) {
      const had = new Set(permissionsOf(item.kind, current));
      const adds = permissionsOf(item.kind, raw).filter((permission) => !had.has(permission));
      if (adds.length > 0) {
        const { version, commit } = offer;
        this.#waiting.set(`${item.kind}/${item.id}`, { version, commit, adds });
        throw new InstallError("new_permissions", `It asks for more: ${adds.join(", ")}.`);
      }
    }
    const code = await getBytes(this.deps.fetch, file(CODE_FILE[item.kind]), CODE_CAP);
    return this.runCode(item.kind, item.id, raw, code);
  }

  private async runCode(
    kind: CodeKind,
    id: string,
    manifest: unknown,
    code: Buffer,
  ): Promise<string> {
    const digest = createHash("sha256").update(code).digest("hex");
    const { index } = await this.registry.read();
    const block = blocked(index?.blocklist ?? [], { id, digest });
    if (block !== null && block.severity !== "hidden") {
      throw new InstallError("blocked", block.reason);
    }
    try {
      await this.deps.code.place(kind, id, manifest, code);
    } catch (error) {
      throw new InstallError("invalid", (error as Error).message);
    }
    return digest;
  }

  /** Installs an uploaded `.opp` file (`archive.ts`): one item's folder, no network needed. */
  async upload(packed: Buffer): Promise<InstalledRecord> {
    let files: ReadonlyMap<string, Buffer>;
    try {
      files = readArchive(packed);
    } catch (error) {
      throw new InstallError("invalid", (error as Error).message);
    }
    const kind = (["provider", "consumer"] as const).find((name) => files.has(CODE_MANIFEST[name]));
    const code = kind === undefined ? undefined : files.get(CODE_FILE[kind]);
    if (kind === undefined || code === undefined) {
      throw new InstallError("invalid", "The file holds no built provider or consumer.");
    }
    let manifest: { id: string; name: string };
    const raw = JSON.parse(files.get(CODE_MANIFEST[kind])?.toString("utf8") ?? "null") as unknown;
    try {
      manifest =
        kind === "provider" ? parseManifest(raw, "upload") : parseConsumerManifest(raw, "upload");
    } catch (error) {
      throw new InstallError("invalid", (error as Error).message);
    }
    const { id, name } = manifest;
    if (this.deps.builtinIds(kind).has(id)) {
      throw new InstallError("reserved", `open-parcels comes with ${kind} ${id}.`);
    }
    const digest = await this.runCode(kind, id, raw, code);
    const version = `sha-${digest.slice(0, 7)}`;
    const origin = { tier: "custom", repository: UPLOADED, folder: "", version, commit: digest };
    return this.record({ kind, id, name, ...origin, digest } as NewRecord);
  }

  /** Back to the version installed before this one, which then stays until updated by hand. */
  async rollback(kind: InstallKind, id: string): Promise<InstalledRecord | undefined> {
    const record = (await this.list()).find((entry) => entry.kind === kind && entry.id === id);
    if (record === undefined || record.previous === null) return undefined;
    const { repository: url, tier } = record;
    const source = tier === "custom" ? "url" : tier;
    const restored = await this.install({ url, ref: record.previous.commit, kind, id, source });
    await this.setAutoUpdate(kind, id, false);
    return { ...restored, autoUpdate: false };
  }

  /** Switches off what the registry's blocklist calls critical, and on again what it no longer does. */
  async enforceBlocklist(): Promise<void> {
    const { index } = await this.registry.read();
    if (index === null) return;
    for (const record of await this.list()) {
      const { kind, id, repository, version, digest } = record;
      if (kind === "theme") continue;
      const block = blocked(index.blocklist, {
        id,
        version,
        ...(URL.canParse(repository) ? { repository } : {}),
        ...(digest === null ? {} : { digest }),
      });
      const reason = block?.severity === "critical" ? block.reason : null;
      if (reason === record.blocked) continue;
      await this.deps.db
        .updateTable("installs")
        .set({ blocked: reason })
        .where("kind", "=", kind)
        .where("id", "=", id)
        .execute();
      if (reason === null) {
        await this.deps.code.load(kind, id);
      } else {
        this.deps.code.unload(kind, id);
        this.deps.logger.warn({ install: id, reason }, "The blocklist switched an item off.");
      }
    }
  }

  /** Downloads a theme's manifest and files into a staging folder, checks it, then swaps it in. */
  private async placeTheme(repo: Repository, commit: string, item: OfferedItem): Promise<void> {
    const root = this.deps.themes.installDir;
    const staging = path.join(root, `.staging-${randomBytes(6).toString("hex")}`);
    mkdirSync(staging, { recursive: true });
    try {
      const raw = await getJson(
        this.deps.fetch,
        rawFileUrl(repo, commit, `${item.folder}/open-parcels-theme.json`),
        64 * 1024,
      );
      const manifest = parseThemeManifest(raw, item.folder);
      writeFileSync(path.join(staging, "open-parcels-theme.json"), JSON.stringify(raw));
      const files = [...manifest.fonts.map((font) => font.file), manifest.logo, manifest.icon];
      for (const file of files) {
        if (file === undefined) continue;
        const body = await getBytes(
          this.deps.fetch,
          rawFileUrl(repo, commit, `${item.folder}/${file}`),
          FILE_CAP,
        );
        writeFileSync(path.join(staging, file), body);
      }
      try {
        loadTheme(staging, this.deps.themes.defaultTheme);
      } catch (error) {
        throw new InstallError("invalid", (error as Error).message);
      }
      const target = path.join(root, item.id);
      rmSync(target, { recursive: true, force: true });
      renameSync(staging, target);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }

  async setAutoUpdate(kind: InstallKind, id: string, on: boolean): Promise<boolean> {
    const result = await this.deps.db
      .updateTable("installs")
      .set({ auto_update: on ? 1 : 0 })
      .where("kind", "=", kind)
      .where("id", "=", id)
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  async uninstall(kind: InstallKind, id: string): Promise<boolean> {
    const result = await this.deps.db
      .deleteFrom("installs")
      .where("kind", "=", kind)
      .where("id", "=", id)
      .executeTakeFirst();
    if (kind === "theme") {
      const dir = path.join(this.deps.themes.installDir, id);
      if (existsSync(dir)) rmSync(dir, { recursive: true });
      this.deps.themes.reload();
    } else {
      this.deps.code.remove(kind, id);
    }
    this.#waiting.delete(`${kind}/${id}`);
    return result.numDeletedRows > 0n;
  }

  /** The newest version an install could move to: the registry's newest reviewed one for verified installs, the newest release tag otherwise. */
  async newestVersion(
    record: InstalledRecord,
  ): Promise<{ version: string; commit: string } | null> {
    if (record.tier === "verified") {
      const entry: RegistryEntry | undefined = (await this.registry.read()).index?.entries.find(
        (candidate) => candidate.kind === record.kind && candidate.id === record.id,
      );
      const newest = entry?.versions[0];
      return newest === undefined ? null : { version: newest.version, commit: newest.commit };
    }
    const tag = (await releaseTags(this.deps.fetch, this.repository(record.repository)))[0];
    return tag === undefined ? null : { version: tag.name, commit: tag.commit };
  }

  /** `updateAll` when 12 hours (jittered) have passed since the last pass; called hourly. */
  async updateIfDue(): Promise<readonly { id: string; error: string | null }[]> {
    const now = this.deps.clock.now().getTime();
    if (now < this.nextUpdate) return [];
    this.nextUpdate = now + UPDATE_EVERY_MS + Math.floor(Math.random() * JITTER_MS);
    return this.updateAll();
  }

  /**
   * Auto-update (owner decision 2): every install with auto-update on moves to its newest version.
   * Failures are returned, never thrown: one broken repository must not stop the others.
   */
  async updateAll(): Promise<readonly { id: string; error: string | null }[]> {
    if (!this.deps.remote) return [];
    await this.enforceBlocklist();
    const results: { id: string; error: string | null }[] = [];
    for (const record of await this.list()) {
      if (!record.autoUpdate || record.repository === UPLOADED) continue;
      try {
        const newest = await this.newestVersion(record);
        if (newest === null || newest.commit === record.commit) continue;
        await this.install({
          url: record.repository,
          ref: newest.commit,
          kind: record.kind,
          id: record.id,
          source:
            record.tier === "verified"
              ? "verified"
              : record.tier === "community"
                ? "community"
                : "url",
          unattended: true,
        });
        results.push({ id: record.id, error: null });
      } catch (error) {
        results.push({ id: record.id, error: (error as Error).message });
      }
    }
    return results;
  }
}
