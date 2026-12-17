import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Kysely } from "kysely";
import type { Logger } from "pino";
import type { Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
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
import {
  isUpgrade,
  parseRepositoryUrl,
  rawFileUrl,
  releaseTags,
  type Repository,
} from "./forge.js";
import { inspectRepository, type Offer, type OfferedItem } from "./inspect.js";
import {
  blocked,
  RegistryClient,
  type InstallKind,
  type RegistryEntry,
  type RegistryState,
} from "./registry.js";
import { getBytes, getJson } from "./remote.js";
import { SandboxFilesMissingError } from "../sandbox/installed.js";
import type { OfficialProviders } from "./official.js";
import {
  fetchItemFiles,
  fetchPackage,
  OFFICIAL_REPOSITORY,
  PackageError,
  placePackageProvider,
  placePackageTheme,
  type PackageItem,
  type PackageManifest,
} from "./package.js";
import {
  readSeeded,
  RETRY_FIRST_MS,
  RETRY_MAX_MS,
  seedKey,
  writeSeeded,
  type OfficialSetStatus,
} from "./official-set.js";
import { keepRetiredUninstalled } from "./retired.js";
import type { ThemeCatalog } from "./themes.js";

/**
 * Installing providers, themes and consumers from git repositories (decision record 0002 §2.8):
 * check a repository, install one item it lists at a pinned commit, switch auto-update, update and
 * uninstall. Themes are declarative and checked by the theme loader; providers and consumers are
 * built code (`provider.mjs`, `consumer.mjs`) and run in a sandbox each (`code.ts`). One without
 * built code is refused with `needs_bundles`. The official repository's providers share one
 * sandbox (`official.ts`, decision record 0006).
 */

/** Where an install was started; decides the tier unless the registry lists that commit. */
export type InstallSource = "url" | "community" | "verified";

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

const FILE_CAP = 1_000_000;
/** Auto-update looks for new versions this often (with up to an hour of jitter). */
const UPDATE_EVERY_MS = 12 * 60 * 60 * 1000;
const JITTER_MS = 60 * 60 * 1000;
/** The last good signed registry index, in the data folder. */
const REGISTRY_FILE = "registry-index.json";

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
  /** The official repository's providers, in one shared sandbox. */
  readonly official: OfficialProviders;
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
  /** `kind/id` of every item of the official package: no other repository may take these ids. */
  #officialKeys = new Set<string>();
  /** Installing the official set (decision record 0007). */
  #officialSet: OfficialSetStatus = {
    state: "ready",
    error: null,
    checkedAt: null,
    retryAt: null,
    version: null,
    progress: null,
  };
  /** The running pass over the official set, so two never overlap. */
  #officialSetRun: Promise<number> | null = null;
  #retryTimer: NodeJS.Timeout | undefined;
  #stopped = false;

  constructor(deps: InstallDeps) {
    this.deps = deps;
    this.registry = new RegistryClient(
      deps.fetch,
      deps.clock,
      deps.registryUrl,
      deps.remote,
      path.join(deps.dataDir, REGISTRY_FILE),
    );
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

  /**
   * Runs the installed providers and consumers; one that fails stays off and is logged. Without
   * network: the official set is installed later, by `beginOfficialSet`.
   */
  async start(): Promise<void> {
    this.#officialKeys = readSeeded(this.installsDir);
    const records = await this.list();
    this.sweepProviderFolders(records);
    await this.startOfficial(records);
    for (const { kind, id, blocked: reason, repository } of records) {
      if (kind === "theme" || reason !== null) continue;
      if (kind === "provider" && repository === OFFICIAL_REPOSITORY) continue;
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

  /**
   * Removes provider folders no install row names: those of a provider a migration retired (as
   * `dhl` became `dhl_deutsche_post`, migration 0049). Staging folders start with a dot.
   */
  private sweepProviderFolders(records: readonly InstalledRecord[]): void {
    const dir = this.deps.official.dir;
    if (!existsSync(dir)) return;
    const installed = new Set(
      records.filter((record) => record.kind === "provider").map((record) => record.id),
    );
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || installed.has(entry.name)) continue;
      rmSync(path.join(dir, entry.name), { recursive: true, force: true });
      this.deps.logger.info({ provider: entry.name }, "Removed the folder of a retired provider.");
    }
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#retryTimer);
    this.deps.code.stop();
    this.deps.official.stop();
  }

  /**
   * (Re)starts the shared sandbox of the official providers that are installed and not blocked.
   * A provider seeded just now that does not start is taken out again and stays unseeded, so a
   * fixed release installs it.
   */
  private async startOfficial(
    records?: readonly InstalledRecord[],
    seededNow: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    const ids = (records ?? (await this.list()))
      .filter((record) => isOfficialProvider(record) && record.blocked === null)
      .map((record) => record.id);
    let failed: readonly string[];
    try {
      failed = await this.deps.official.start(ids);
    } catch (error) {
      if (!(error instanceof SandboxFilesMissingError)) throw error;
      this.deps.logger.warn("The official providers need the built server; they stay off.");
      return;
    }
    const undo = failed.filter((id) => seededNow.has(id));
    if (undo.length === 0) return;
    const dir = this.installsDir;
    const seeded = readSeeded(dir);
    for (const id of undo) {
      await this.deps.db
        .deleteFrom("installs")
        .where("kind", "=", "provider")
        .where("id", "=", id)
        .execute();
      rmSync(this.deps.official.folder(id), { recursive: true, force: true });
      seeded.delete(`provider/${id}`);
    }
    writeSeeded(dir, seeded);
  }

  /** Refuses an id of the official package for an item of any other origin. */
  private requireNotOfficial(kind: InstallKind, id: string): void {
    if (this.#officialKeys.has(`${kind}/${id}`)) {
      throw new InstallError("reserved", `The official ${kind} ${id} has this id.`);
    }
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

  /**
   * With remote installs on, nothing outside the official set installs before a signed blocklist
   * was read once: a blocked item would otherwise install while the registry is unreachable.
   */
  private requireBlocklist(): void {
    if (this.deps.remote && !this.registry.known) {
      throw new InstallError(
        "registry_unavailable",
        "The registry's blocklist could not be read yet; try again in a few minutes.",
      );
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
    this.requireBlocklist();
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
    const offer = await this.check(input.url, input.ref);
    if (offer.repository === OFFICIAL_REPOSITORY) return this.installOfficial(offer, input);
    this.requireNotOfficial(input.kind, input.id);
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

  /** Stores an install (or its new version) and offers it. */
  private async record(item: NewRecord): Promise<InstalledRecord> {
    await this.store(item);
    this.deps.themes.reload();
    const record = (await this.list()).find(
      (entry) => entry.kind === item.kind && entry.id === item.id,
    );
    if (record === undefined) throw new Error("the install was not recorded");
    return record;
  }

  /** Stores an install (or its new version); the caller reloads the themes. */
  private async store(item: NewRecord): Promise<void> {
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
    this.requireBlocklist();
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
    this.requireNotOfficial(kind, id);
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
      if (isOfficialProvider(record)) {
        await this.startOfficial();
      } else if (reason === null) {
        await this.deps.code.load(kind, id);
      } else {
        this.deps.code.unload(kind, id);
      }
      if (reason !== null) {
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
      const files = [
        ...manifest.fonts.map((font) => font.file),
        ...manifest.images,
        manifest.css,
        manifest.logo,
        manifest.icon,
        manifest.preview,
      ];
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
    } else if (kind === "provider" && this.deps.official.running.includes(id)) {
      rmSync(this.deps.official.folder(id), { recursive: true, force: true });
      await this.startOfficial();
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
    const records = (await this.list()).filter((record) => record.autoUpdate);
    const official = records.filter((record) => record.repository === OFFICIAL_REPOSITORY);
    const results = [...(await this.updateOfficial(official))];
    // Ids new in the newest release join once; a failure is logged and shown on the status.
    await this.syncOfficialSet().catch(() => 0);
    for (const record of records) {
      if (record.repository === UPLOADED || record.repository === OFFICIAL_REPOSITORY) continue;
      try {
        const newest = await this.newestVersion(record);
        if (newest === null || newest.commit === record.commit) continue;
        if (!isUpgrade(newest.version, record.version)) {
          this.deps.logger.debug(
            { install: record.id, installed: record.version, newest: newest.version },
            "The newest version is not newer than the installed one; kept it.",
          );
          continue;
        }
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

  /**
   * Places one item of the official package from its files (checked against the signed hashes)
   * and stores its record. A provider's new code is tried in a sandbox of its own first, unless it
   * is a first install of the official set (the shared sandbox checks those when it starts); the
   * caller restarts the shared sandbox.
   */
  private async placeOfficial(
    item: PackageItem,
    files: ReadonlyMap<string, Buffer>,
    origin: Pick<InstalledRecord, "version" | "commit">,
    tried: boolean,
  ): Promise<void> {
    const { kind, id, folder } = item;
    const base = { tier: "verified", repository: OFFICIAL_REPOSITORY, folder, ...origin } as const;
    if (kind === "theme") {
      const theme = placePackageTheme(this.deps.themes, item, files);
      await this.store({ kind, id, name: theme.name, ...base });
      return;
    }
    if (kind !== "provider") throw new PackageError(`${kind} ${id} cannot be installed yet`);
    const { official } = this.deps;
    const check = tried
      ? async (each: string, at: string) => {
          try {
            await official.try(each, at);
          } catch (error) {
            throw new InstallError("invalid", (error as Error).message);
          }
        }
      : undefined;
    const placed = await placePackageProvider(
      path.dirname(official.folder(id)),
      item,
      files,
      check,
    );
    await this.store({ kind, id, name: placed.name, ...base, digest: placed.digest });
  }

  /**
   * The official repository (decision record 0006): an item installs as verified only when the
   * signed package at that commit lists it and every file matches its hash: its themes and its
   * providers (which then run in the shared sandbox).
   */
  private async installOfficial(
    offer: Offer,
    input: { kind: InstallKind; id: string },
  ): Promise<InstalledRecord> {
    const repo = this.repository(offer.repository);
    try {
      const manifest = await fetchPackage(this.deps.fetch, repo, offer.commit);
      const item = manifest.items.find(
        (entry) => entry.kind === input.kind && entry.id === input.id,
      );
      if (item === undefined || item.kind === "consumer") {
        throw new InstallError("not_verified", "The signed package lists no such item.");
      }
      const files = await fetchItemFiles(this.deps.fetch, repo, offer.commit, item);
      const { version, commit } = offer;
      await this.placeOfficial(item, files, { version, commit }, true);
      this.deps.themes.reload();
      if (item.kind === "provider") await this.startOfficial();
      const record = (await this.list()).find((r) => r.kind === item.kind && r.id === item.id);
      if (record === undefined) throw new Error("the install was not recorded");
      return record;
    } catch (error) {
      if (error instanceof PackageError) throw new InstallError("not_verified", error.message);
      throw error;
    }
  }

  /**
   * Auto-update of the official repository's installs: one read of its newest release tag and
   * signed package for all of them, then the files of each item that changed. Never a downgrade:
   * an install whose version is not older than the tag (say, while the newest tag lags behind a
   * manual install of a newer commit) stays. A provider whose new version asks for more waits for the owner, as for any installed
   * code; the shared sandbox restarts once when a provider changed. A failure to read the tag or
   * package is one warning for the pass, not one per install.
   */
  private async updateOfficial(
    records: readonly InstalledRecord[],
  ): Promise<{ id: string; error: string | null }[]> {
    if (records.length === 0) return [];
    const repo = this.repository(OFFICIAL_REPOSITORY);
    let tag: { name: string; commit: string } | undefined;
    let manifest: PackageManifest;
    let due: InstalledRecord[];
    try {
      tag = (await releaseTags(this.deps.fetch, repo))[0];
      if (tag === undefined) return [];
      const newest = tag;
      due = records.filter(
        (record) => record.commit !== newest.commit && isUpgrade(newest.name, record.version),
      );
      const kept = records.filter((record) => record.commit !== newest.commit).length - due.length;
      if (kept > 0) {
        this.deps.logger.info(
          { newest: newest.name, kept },
          "The official release is not newer than some installs; kept them.",
        );
      }
      if (due.length === 0) return [];
      manifest = await fetchPackage(this.deps.fetch, repo, tag.commit);
    } catch (error) {
      this.deps.logger.warn(
        { installs: records.length, error: (error as Error).message },
        "Reading the official release failed; its installs stay as they are.",
      );
      return [];
    }
    const results: { id: string; error: string | null }[] = [];
    let providers = 0;
    for (const record of due) {
      const item = manifest.items.find(
        (entry) => entry.kind === record.kind && entry.id === record.id,
      );
      if (item === undefined || item.kind === "consumer") {
        results.push({ id: record.id, error: "the signed package no longer lists it" });
        continue;
      }
      try {
        const files = await fetchItemFiles(this.deps.fetch, repo, tag.commit, item);
        if (item.kind === "provider") this.requireNoNewPermissions(item, files, tag);
        await this.placeOfficial(item, files, { version: tag.name, commit: tag.commit }, true);
        if (item.kind === "provider") providers += 1;
        results.push({ id: record.id, error: null });
      } catch (error) {
        results.push({ id: record.id, error: (error as Error).message });
      }
    }
    this.deps.themes.reload();
    if (providers > 0) await this.startOfficial();
    return results;
  }

  /** An official provider's update waits when its manifest asks for more than the installed one. */
  private requireNoNewPermissions(
    item: PackageItem,
    files: ReadonlyMap<string, Buffer>,
    tag: { name: string; commit: string },
  ): void {
    const current = this.deps.code.manifest("provider", item.id);
    if (current === undefined) return;
    const raw: unknown = JSON.parse(files.get(CODE_MANIFEST.provider)?.toString("utf8") ?? "null");
    const had = new Set(permissionsOf("provider", current));
    const adds = permissionsOf("provider", raw).filter((permission) => !had.has(permission));
    if (adds.length === 0) return;
    this.#waiting.set(`provider/${item.id}`, { version: tag.name, commit: tag.commit, adds });
    throw new InstallError("new_permissions", `It asks for more: ${adds.join(", ")}.`);
  }

  /** `<data>/installs/`. */
  private get installsDir(): string {
    return path.dirname(this.deps.themes.installDir);
  }

  /** Where installing the official set stands (decision record 0007). */
  get officialSet(): OfficialSetStatus {
    return this.deps.remote ? this.#officialSet : { ...this.#officialSet, state: "off" };
  }

  /**
   * Installs the official set in the background after the server started: one pass now, and
   * while the repository cannot be read, again after 1, 2, 4 … minutes (at most an hour) until
   * one pass read it. A fresh server without network starts empty and fills up once it can reach
   * the repository; the update pass (`updateAll`) runs it again for ids new in later releases.
   */
  beginOfficialSet(): void {
    if (!this.deps.remote) return;
    const attempt = (delay: number): void => {
      this.#retryTimer = undefined;
      if (this.#stopped) return;
      this.syncOfficialSet().catch(() => {
        if (this.#stopped) return;
        const retryAt = new Date(this.deps.clock.now().getTime() + delay).toISOString();
        this.#officialSet = { ...this.#officialSet, retryAt };
        this.#retryTimer = setTimeout(() => {
          attempt(Math.min(delay * 2, RETRY_MAX_MS));
        }, delay);
        this.#retryTimer.unref();
      });
    };
    attempt(RETRY_FIRST_MS);
  }

  /**
   * One pass over the official set: reads the official repository's newest release and its signed
   * package, and installs every item the record has not offered yet (all of them on a fresh
   * server). An item the user installed already is only recorded; one that fails its checks is
   * logged and stays unrecorded, so the next pass tries it again. Returns how many it installed;
   * throws when the release could not be read (the status then says `unreachable`).
   */
  syncOfficialSet(): Promise<number> {
    this.#officialSetRun ??= this.runOfficialSet().finally(() => {
      this.#officialSetRun = null;
    });
    return this.#officialSetRun;
  }

  private async runOfficialSet(): Promise<number> {
    this.requireRemote();
    const repo = this.repository(OFFICIAL_REPOSITORY);
    const status = (state: OfficialSetStatus["state"], more: Partial<OfficialSetStatus> = {}) => {
      this.#officialSet = { ...this.#officialSet, state, ...more };
    };
    status("checking");
    let tag: { name: string; commit: string };
    let manifest: PackageManifest;
    try {
      const newest = (await releaseTags(this.deps.fetch, repo))[0];
      if (newest === undefined) throw new Error("the official repository has no release");
      tag = newest;
      manifest = await fetchPackage(this.deps.fetch, repo, tag.commit);
    } catch (error) {
      const message = (error as Error).message;
      status("unreachable", {
        error: message,
        checkedAt: this.deps.clock.now().toISOString(),
        progress: null,
      });
      this.deps.logger.warn({ error: message }, "Reading the official repository failed.");
      throw error;
    }
    for (const item of manifest.items) this.#officialKeys.add(seedKey(item));
    const dir = this.installsDir;
    mkdirSync(dir, { recursive: true });
    const seeded = readSeeded(dir);
    await keepRetiredUninstalled(this.deps.db, seeded);
    const installed = new Set((await this.list()).map(seedKey));
    // Consumers stay built in (owner, decision record 0006).
    const due = manifest.items.filter(
      (item) => !seeded.has(seedKey(item)) && item.kind !== "consumer",
    );
    for (const item of due) if (installed.has(seedKey(item))) seeded.add(seedKey(item));
    const missing = due.filter((item) => !installed.has(seedKey(item)));
    const progress = { done: 0, total: missing.length };
    if (missing.length > 0) status("installing", { progress: { ...progress } });
    const providersNow = new Set<string>();
    const started = Date.now();
    // A few items at a time: the release is ~180 items of a few files each, and one at a time
    // took minutes on a slow link; more than this would not be polite to GitHub.
    await eachLimited(missing, SET_CONCURRENCY, async (item) => {
      const ok = await this.installSetItem(repo, tag, item);
      progress.done += 1;
      this.#officialSet = { ...this.#officialSet, progress: { ...progress } };
      if (!ok) return;
      if (item.kind === "provider") providersNow.add(item.id);
      seeded.add(seedKey(item));
    });
    const added = missing.filter((item) => seeded.has(seedKey(item))).length;
    writeSeeded(dir, seeded);
    if (added > 0) {
      this.deps.themes.reload();
      if (providersNow.size > 0) await this.startOfficial(undefined, providersNow);
      this.deps.logger.info(
        { added, of: missing.length, version: tag.name, ms: Date.now() - started },
        "Installed the official set.",
      );
    }
    status("ready", {
      error: null,
      checkedAt: this.deps.clock.now().toISOString(),
      retryAt: null,
      version: tag.name,
      progress: null,
    });
    return added;
  }

  /** Installs one item of the official set; false (and logged) when it fails. */
  private async installSetItem(
    repo: Repository,
    tag: { name: string; commit: string },
    item: PackageItem,
  ): Promise<boolean> {
    try {
      const files = await fetchItemFiles(this.deps.fetch, repo, tag.commit, item);
      await this.placeOfficial(item, files, { version: tag.name, commit: tag.commit }, false);
      return true;
    } catch (error) {
      this.deps.logger.warn(
        { install: item.id, error: (error as Error).message },
        "An item of the official set could not be installed.",
      );
      return false;
    }
  }
}

/** Items of the official set installed at once. */
const SET_CONCURRENCY = 5;

/** Runs `work` over `items`, at most `limit` at a time. */
async function eachLimited<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next] as T;
      next += 1;
      await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

function isOfficialProvider(record: Pick<InstalledRecord, "kind" | "repository">): boolean {
  return record.kind === "provider" && record.repository === OFFICIAL_REPOSITORY;
}
