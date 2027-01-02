import { z } from "zod";
import { editDistance } from "../../installs/community.js";
import { InstallError } from "../../installs/install-error.js";
import type { InstalledRecord, WaitingUpdate } from "../../installs/service.js";
import { restartNotFound } from "../../engine/providers-off.js";
import { blocked, INSTALL_KINDS, type InstallKind } from "../../installs/registry.js";
import { isDeclarative } from "../../provider/manifest.js";
import type { Services } from "../../services.js";
import type { TypedApp } from "../app.js";
import { themeFileUrl } from "./themes.js";
import { requireScope } from "../auth-plugin.js";
import { ApiError, errorBodySchema, notFound } from "../errors.js";
import { officialSetView } from "../../installs/official-set.js";
import { officialSetSchema } from "../schemas.js";

/**
 * The Providers page (decision record 0002 §2.8, §4 A–D): what is installed, what the registry and
 * the community offer, checking a repository, installing, auto-update and uninstalling. Providers,
 * themes and consumers go through the same routes, told apart by `kind`.
 */

const kind = z.enum(INSTALL_KINDS);
const tier = z.enum(["builtin", "verified", "custom", "community"]);

const installedSchema = z.object({
  kind,
  id: z.string(),
  name: z.string(),
  tier,
  version: z.string().nullable().describe("Null for built-in items: they update with the server."),
  repository: z.string().nullable(),
  commit: z.string().nullable(),
  auto_update: z.boolean(),
  auto_update_fixed: z
    .boolean()
    .describe("True for built-in items: always updated with open-parcels itself."),
  previous_version: z
    .string()
    .nullable()
    .describe("The version before this one; `POST …/rollback` goes back to it."),
  blocked: z
    .string()
    .nullable()
    .describe("Why the registry's blocklist switched it off; null while it runs."),
  update: z
    .object({ version: z.string(), commit: z.string(), adds: z.array(z.string()) })
    .nullable()
    .describe("An update that waits for consent, with the permissions it adds."),
  preview: z
    .string()
    .nullable()
    .describe("A theme's picture of the parcels page (URL); null for other kinds or without one."),
  reads_email_from: z
    .array(z.string())
    .describe(
      "A running provider's sender domains, whose emails inboxes hand it; empty otherwise.",
    ),
  switched_off: z
    .boolean()
    .describe("The admin does not use this provider: installed, but never asked (providers only)."),
  countries: z
    .array(z.string())
    .describe(
      "A running provider's countries (ISO alpha-2, `*` worldwide); empty for other kinds.",
    ),
  declarative: z
    .boolean()
    .describe(
      "A running provider that is data only: it reads email with its rules and offers no connection.",
    ),
});

const registrySchema = z.object({
  checked_at: z.string().nullable(),
  stale_days: z.number().int().describe("Days past the signed index's expiry; 0 while valid."),
  error: z.string().nullable(),
});

const availableSchema = z.object({
  kind: kind.nullable().describe("Null for community hits: their manifest is read on checking."),
  id: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  tier: z.enum(["verified", "community"]),
  repository: z.string(),
  version: z.string().nullable(),
  commit: z
    .string()
    .nullable()
    .describe("The reviewed commit of a verified item's newest version."),
  stars: z.number().int().nullable(),
  updated_at: z.string().nullable(),
  installed: z.boolean(),
  similar_to: z
    .string()
    .nullable()
    .describe("A verified or built-in id this community hit's name is close to (typosquatting)."),
});

const offerSchema = z.object({
  repository: z.string(),
  version: z.string(),
  commit: z.string(),
  items: z.array(
    z.object({
      kind,
      id: z.string(),
      folder: z.string(),
      name: z.string(),
      description: z.string().nullable(),
      hosts: z.array(z.string()),
      email_domains: z.array(z.string()).describe("Sender domains whose emails it would read."),
      refusal: z.enum(["needs_bundles", "invalid", "reserved", "blocked"]).nullable(),
      detail: z.string().nullable(),
    }),
  ),
});

const sourceSchema = z.enum(["url", "community", "verified"]);
const itemParams = z.object({ kind, id: z.string() });
const errors = { 400: errorBodySchema, 404: errorBodySchema };

/** Replace the same id installed from another source; refused with `other_source` otherwise. */
const replaceField = z
  .boolean()
  .optional()
  .describe("Replace the same id installed from another source (refused with `other_source`).");

function refused(error: unknown): never {
  if (error instanceof InstallError) {
    throw new ApiError(400, "install_refused", error.message, {
      reason: error.reason,
      detail: error.message,
    });
  }
  throw error;
}

/** The URL of a theme's preview picture, when the item is a loaded theme that has one. */
function previewUrl(services: Services, itemKind: InstallKind, id: string): string | null {
  const theme = itemKind === "theme" ? services.themes.find(id) : undefined;
  return theme === undefined || theme.preview === null ? null : themeFileUrl(theme, theme.preview);
}

function installedView(
  services: Services,
  record: InstalledRecord,
  waiting: WaitingUpdate | null = null,
): z.infer<typeof installedSchema> {
  return {
    kind: record.kind,
    id: record.id,
    name: record.name,
    tier: record.tier,
    version: record.version === "" ? null : record.version,
    repository: record.repository,
    commit: record.commit === "" ? null : record.commit,
    auto_update: record.autoUpdate,
    // A theme that came with the server (no commit of its own) updates with it.
    auto_update_fixed: record.commit === "",
    previous_version: record.previous?.version ?? null,
    blocked: record.blocked,
    update: waiting === null ? null : { ...waiting, adds: [...waiting.adds] },
    preview: previewUrl(services, record.kind, record.id),
    ...providerFacts(services, record.kind, record.id),
  };
}

/** A provider's own facts: its switch, its countries, and the emails it reads. */
function providerFacts(
  services: Services,
  itemKind: InstallKind,
  id: string,
): Pick<
  z.infer<typeof installedSchema>,
  "reads_email_from" | "declarative" | "switched_off" | "countries"
> {
  const manifest = itemKind === "provider" ? services.registry.get(id)?.manifest : undefined;
  return {
    reads_email_from: [...(manifest?.email?.from_domains ?? [])],
    declarative: manifest !== undefined && isDeclarative(manifest),
    switched_off: itemKind === "provider" && !services.registry.isOn(id),
    countries: [...(manifest?.countries ?? [])],
  };
}

/** Saves the switches, links parcels anew and runs the providers' connections once. */
async function switchProviders(
  services: Services,
  ids: readonly string[],
  on: boolean,
): Promise<void> {
  const known = new Set(ids.filter((id) => services.registry.get(id) !== undefined));
  if (known.size === 0) throw notFound("route");
  await services.settings.switchProviders([...known], on);
  if (on) await restartNotFound(services.db, services.clock, [...known]);
  services.registry.switched();
  // Both ways at once: on, they ask again; off, they say why they do not.
  for (const connection of await services.connections.list()) {
    if (known.has(connection.provider) && connection.state !== "disabled") {
      if (!on) services.live.setTargets(connection.id, []);
      await services.connections.requestRun(connection.id);
    }
  }
  services.jobs.wake();
  services.scheduler.wake();
}

function builtinItems(services: Services): z.infer<typeof installedSchema>[] {
  const item = (itemKind: InstallKind, id: string, name: string) => ({
    kind: itemKind,
    id,
    name,
    tier: "builtin" as const,
    version: null,
    repository: null,
    commit: null,
    auto_update: true,
    auto_update_fixed: true,
    previous_version: null,
    blocked: null,
    update: null,
    preview: previewUrl(services, itemKind, id),
    ...providerFacts(services, itemKind, id),
  });
  return [
    ...services.registry
      .list()
      .filter((provider) => services.installs.isBuiltin("provider", provider.info.id))
      .map((provider) => item("provider", provider.info.id, provider.info.name)),
    ...services.themes.builtin.map((theme) => item("theme", theme.id, theme.name)),
    ...[...services.consumerCatalog.values()]
      .map((consumer) => consumer.describe().manifest)
      .filter((manifest) => services.installs.isBuiltin("consumer", manifest.id))
      .map((manifest) => item("consumer", manifest.id, manifest.name)),
  ];
}

/** The verified and built-in ids a community hit is checked against. */
function knownIds(services: Services, verified: readonly string[]): readonly string[] {
  return [...services.registry.list().map((provider) => provider.info.id), ...verified];
}

/** The Available tab: the registry's verified items, or community repositories from GitHub. */
async function availableItems(
  services: Services,
  source: "verified" | "community",
  refresh: boolean,
) {
  const installs = services.installs;
  const state = await installs.registry.read(refresh);
  const index = state.index;
  const installed = await installs.list();
  const isInstalled = (repository: string, id: string | null) =>
    installed.some(
      (record) => record.repository === repository && (id === null || record.id === id),
    );
  if (source === "verified") {
    const items = (index?.entries ?? [])
      .filter(
        (entry) =>
          blocked(index?.blocklist ?? [], { repository: entry.repository, id: entry.id }) === null,
      )
      .map((entry) => ({
        kind: entry.kind,
        id: entry.id,
        name: entry.name,
        description: null,
        tier: "verified" as const,
        repository: entry.repository,
        version: entry.versions[0]?.version ?? null,
        commit: entry.versions[0]?.commit ?? null,
        stars: null,
        updated_at: entry.versions[0]?.reviewed ?? null,
        installed: isInstalled(entry.repository, entry.id),
        similar_to: null,
      }));
    return { items, checked_at: state.checkedAt, error: state.error };
  }
  if (!installs.community) return { items: [], checked_at: null, error: null };
  const search = await installs.communitySearch.read(refresh);
  const verified = (index?.entries ?? []).map((entry) => entry.id);
  const known = knownIds(services, verified);
  const items = search.hits
    .filter((hit) => blocked(index?.blocklist ?? [], { repository: hit.repository }) === null)
    .filter((hit) => !(index?.entries ?? []).some((entry) => entry.repository === hit.repository))
    .map((hit) => {
      const name = hit.fullName.split("/")[1] ?? hit.fullName;
      const plain = name
        .toLowerCase()
        .replace(/^(op|open-parcels)[-_]/, "")
        .replace(/-/g, "_");
      return {
        kind: null,
        id: null,
        name,
        description: hit.description,
        tier: "community" as const,
        repository: hit.repository,
        version: null,
        commit: null,
        stars: hit.stars,
        updated_at: hit.updatedAt,
        installed: isInstalled(hit.repository, null),
        similar_to: known.find((id) => id !== plain && editDistance(id, plain) <= 2) ?? null,
      };
    });
  return { items, checked_at: search.checkedAt, error: search.error };
}

/** `POST /api/v1/providers/upload`: an item from an uploaded `.opp` file. */
function registerUploadRoute(app: TypedApp, services: Services): void {
  const admin = requireScope("admin");
  app.post(
    "/api/v1/providers/upload",
    {
      preHandler: admin,
      bodyLimit: 6 * 1024 * 1024,
      schema: {
        tags: ["providers"],
        summary: "Installs a provider or consumer from an uploaded `.opp` file (a gzipped tar).",
        body: z.object({
          file: z.base64().describe("The file's bytes as base64."),
          replace: replaceField,
        }),
        response: { 200: installedSchema, ...errors },
      },
    },
    async (request) =>
      installedView(
        services,
        await services.installs
          .upload(Buffer.from(request.body.file, "base64"), request.body.replace === true)
          .catch(refused),
      ),
  );
}

/** "In use" per provider (#33). */
function registerSwitchRoute(app: TypedApp, services: Services): void {
  app.put(
    "/api/v1/providers/switches",
    {
      preHandler: requireScope("admin"),
      schema: {
        tags: ["providers"],
        summary: "Switches providers on or off.",
        description:
          "A provider switched off stays installed and updated, but is never asked, is linked to no " +
          "parcel, reads no email and is not offered for new connections. Its connections and what " +
          "they brought stay; switched on again, they go on. Ids that are not installed are ignored.",
        body: z.object({ ids: z.array(z.string().max(64)).min(1).max(5000), on: z.boolean() }),
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      await switchProviders(services, request.body.ids, request.body.on);
      return reply.code(204).send(null);
    },
  );
}

export function registerInstallRoutes(app: TypedApp, services: Services): void {
  registerSwitchRoute(app, services);
  const read = requireScope("read");
  const admin = requireScope("admin");
  const installs = services.installs;

  app.get(
    "/api/v1/providers/installed",
    {
      preHandler: read,
      schema: {
        tags: ["providers"],
        summary: "Installed providers, themes and consumers, built-in ones first.",
        response: {
          200: z.object({
            items: z.array(installedSchema),
            registry: registrySchema,
            remote: z
              .boolean()
              .describe("False: nothing is fetched (OPENPARCELS_PROVIDERS_REMOTE)."),
            community: z
              .boolean()
              .describe("Community discovery is on (OPENPARCELS_PROVIDERS_COMMUNITY)."),
            official_set: officialSetSchema,
          }),
        },
      },
    },
    async () => {
      const state = await installs.registry.read();
      const list = await installs.list();
      return {
        items: [
          ...builtinItems(services),
          ...list.map((record) =>
            installedView(services, record, installs.waiting(record.kind, record.id)),
          ),
        ],
        registry: { checked_at: state.checkedAt, stale_days: state.staleDays, error: state.error },
        remote: installs.remote,
        community: installs.community,
        official_set: officialSetView(installs.officialSet, installs.officialPausedUntil()),
      };
    },
  );

  app.get(
    "/api/v1/providers/available",
    {
      preHandler: read,
      schema: {
        tags: ["providers"],
        summary: "What can be installed: the registry's verified items, or community repositories.",
        querystring: z.object({
          source: z.enum(["verified", "community"]).default("verified"),
          refresh: z.stringbool().default(false).describe("Search again (at most once a minute)."),
        }),
        response: {
          200: z.object({
            items: z.array(availableSchema),
            checked_at: z.string().nullable(),
            error: z.string().nullable(),
          }),
        },
      },
    },
    async (request) => availableItems(services, request.query.source, request.query.refresh),
  );

  app.post(
    "/api/v1/providers/check",
    {
      preHandler: admin,
      schema: {
        tags: ["providers"],
        summary:
          "Reads what a git repository offers at a release tag or commit, for the consent screen.",
        body: z.object({
          url: z.string().max(300),
          ref: z
            .string()
            .max(100)
            .optional()
            .describe("Release tag or full commit; default: the newest release tag."),
        }),
        response: { 200: offerSchema, ...errors },
      },
    },
    async (request) => {
      const offer = await installs.check(request.body.url, request.body.ref).catch(refused);
      const items = offer.items.map(({ emailDomains, ...item }) => ({
        ...item,
        hosts: [...item.hosts],
        email_domains: [...emailDomains],
      }));
      return { ...offer, items };
    },
  );

  app.post(
    "/api/v1/providers/install",
    {
      preHandler: admin,
      schema: {
        tags: ["providers"],
        summary: "Installs (or updates) one provider, theme or consumer a repository lists.",
        body: z.object({
          url: z.string().max(300),
          ref: z.string().max(100).optional(),
          kind,
          id: z.string().max(40),
          source: sourceSchema.describe(
            "Where the user found it: the URL dialog, the community list, or the registry.",
          ),
          replace: replaceField,
        }),
        response: { 200: installedSchema, ...errors },
      },
    },
    async (request) => installedView(services, await installs.install(request.body).catch(refused)),
  );

  registerUploadRoute(app, services);

  app.post(
    "/api/v1/providers/:kind/:id/rollback",
    {
      preHandler: admin,
      schema: {
        tags: ["providers"],
        summary: "Goes back to the version installed before; auto-update is then off.",
        params: itemParams,
        response: { 200: installedSchema, ...errors },
      },
    },
    async (request) => {
      const { kind: itemKind, id } = request.params;
      const record = await installs.rollback(itemKind, id).catch(refused);
      if (record === undefined) throw notFound("route");
      return installedView(services, record);
    },
  );

  app.patch(
    "/api/v1/providers/:kind/:id",
    {
      preHandler: admin,
      schema: {
        tags: ["providers"],
        summary: "Switches auto-update of an installed item.",
        params: itemParams,
        body: z.object({ auto_update: z.boolean() }),
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      const { kind: itemKind, id } = request.params;
      if (!(await installs.setAutoUpdate(itemKind, id, request.body.auto_update)))
        throw notFound("route");
      return reply.code(204).send(null);
    },
  );

  app.delete(
    "/api/v1/providers/:kind/:id",
    {
      preHandler: admin,
      schema: {
        tags: ["providers"],
        summary: "Uninstalls an installed item; built-in ones cannot be uninstalled.",
        params: itemParams,
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      if (!(await installs.uninstall(request.params.kind, request.params.id)))
        throw notFound("route");
      return reply.code(204).send(null);
    },
  );
}
