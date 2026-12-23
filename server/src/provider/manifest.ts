import { z } from "zod";
import { CONNECTION_KINDS } from "./api.js";
import { backtracksBadly } from "./pattern-guard.js";

/**
 * The provider manifest, format 1 (`docs/provider-manifest-and-sandbox.md`): what a provider is and
 * what it may do. Every provider has one (`open-parcels-provider.json` in its folder); this schema
 * is the only parser.
 */

/** `api.example.com` exactly, or `.example.com` for the domain and every subdomain. */
const HOST_PATTERN = /^\.?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const reason = z.string().trim().min(3).max(200);

const networkEntry = z.union([
  z.strictObject({ host: z.string().regex(HOST_PATTERN), reason }),
  /** The host of a URL the user typed into this config field (a self-hosted server). */
  z.strictObject({
    config: z.string().regex(/^[a-z][a-z0-9_]*$/),
    reason,
    /**
     * A boolean config field: when the user turns it on, that host may be an address on their
     * own network (refused otherwise, like every non-public address).
     */
    private_network_opt_in: z
      .string()
      .regex(/^[a-z][a-z0-9_]*$/)
      .optional(),
  }),
]);

const SECRET_KINDS = ["credentials", "api_key", "token"] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

/** Connection states an action may start in (`when_state`); see `docs/connection-actions-and-jobs.md`. */
const ACTION_STATES = ["ok", "idle", "needs_sign_in", "error"] as const;

const actionText = z.string().trim().min(1).max(300);

const actionCommon = {
  id: z.string().regex(/^[a-z0-9_]{1,40}$/),
  label: z.string().trim().min(1).max(60),
  description: actionText.optional(),
  connection_kinds: z.array(z.enum(CONNECTION_KINDS)).min(1),
  when_state: z.array(z.enum(ACTION_STATES)).min(1).default(["ok", "idle"]),
};

/** A button on the provider's connection cards (`docs/connection-actions-and-jobs.md` §1). */
const actionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...actionCommon,
    kind: z.literal("task"),
    /** `heavy`: one at a time per server, the rest wait as queued. */
    weight: z.enum(["light", "heavy"]).default("light"),
    confirm: actionText.optional(),
    /** Never an HA button; the HA service needs `confirm: true`. */
    destructive: z.boolean().default(false),
    expose_to_ha: z.boolean().default(false),
    /** Earliest re-run after a finished (`done`) job, in minutes. */
    cooldown_minutes: z.number().int().min(0).max(525_600).default(0),
  }),
  z.strictObject({
    ...actionCommon,
    kind: z.literal("link"),
    /** https only; `{field}` placeholders take the connection's config values. */
    url: z
      .string()
      .regex(/^https:\/\/[^\s]+$/)
      .max(500),
  }),
]);
export type ManifestAction = z.infer<typeof actionSchema>;

/**
 * Domains that send email for anyone: a provider naming one would read the user's private email.
 * A provider must name the shop or carrier whose emails it reads.
 */
const WEBMAIL_DOMAINS: ReadonlySet<string> = new Set([
  "aol.com",
  "gmail.com",
  "gmx.de",
  "gmx.net",
  "googlemail.com",
  "hotmail.com",
  "icloud.com",
  "live.com",
  "mail.com",
  "me.com",
  "outlook.com",
  "proton.me",
  "protonmail.com",
  "t-online.de",
  "web.de",
  "yahoo.com",
]);

/** A sender domain: exact (`example.com`) or a leading-dot suffix (`.example.com`). */
const senderDomain = z
  .string()
  .regex(HOST_PATTERN)
  .refine((domain) => !WEBMAIL_DOMAINS.has(domain.replace(/^\./, "")), {
    message: "a webmail domain sends for anyone, not for one shop or carrier",
  });

/** Compared without case, as plain text: a manifest brings no patterns of its own. */
const filterText = z.string().trim().min(2).max(200);

/** The longest normalised tracking number a manifest's patterns are ever run against. */
export const MAX_TRACKING_NUMBER_LENGTH = 40;

/** A regular expression a manifest brings: compiles, bounded, without nested repetition. */
const manifestPattern = z
  .string()
  .min(1)
  .max(4000)
  .refine((pattern) => !backtracksBadly(pattern), {
    message: "a repeated group must not repeat again (catastrophic backtracking)",
  })
  .refine(
    (pattern) => {
      try {
        new RegExp(pattern, "u");
        return true;
      } catch {
        return false;
      }
    },
    { message: "not a valid regular expression" },
  );

/**
 * The numbers a tracking provider accepts (decision record 0008): one regular expression over the
 * normalised number (upper case, no spaces), its alternatives the carrier's formats; `.*` for a
 * lookup service that takes any number, `^$` for a provider asked only when an email or the user
 * names it. Anything a pattern cannot say (check digits, hashing) is the provider's
 * `checkTrackingNumber`.
 */
const trackingSchema = z.strictObject({
  accepts: manifestPattern,
  /**
   * Answers only for a number plus the recipient's postcode: the connection's `postalCode`, else
   * Home's (`permissions.home_postcode`). Its tracking connection is then made on its own only
   * while Home has a postcode for it; otherwise the user adds it with one.
   */
  needs_postcode: z.boolean().optional(),
  /**
   * Scan texts that only say the service has nothing yet ("Your package may not have been sent
   * yet", "Enter the recipient's postal code to track with GLS"): regular expressions, without
   * case, searched in each scan's raw status. The core drops such scans, and an answer left with
   * none counts as empty (`ParcelSnapshot.empty`), never as found. For services that do not mark
   * such answers themselves; a provider that can tell from the answer's own markers returns
   * `emptyAnswer` instead.
   */
  placeholders: z.array(manifestPattern).max(50).optional(),
});

const providerManifestSchema = z.strictObject({
  schema: z.literal(1),
  id: z.string().regex(/^[a-z0-9_]{2,40}$/),
  name: z.string().trim().min(1).max(80),
  /** ISO 3166-1 alpha-2 codes, or `*` for worldwide. */
  countries: z.array(z.string().regex(/^(?:[A-Z]{2}|\*)$/)).min(1),
  /** Other names people search for (former names, sub-brands, local names). */
  aliases: z.array(z.string().trim().min(1)).optional(),
  /**
   * Address of the carrier's logo (SVG or PNG over https), fetched and cached by the server; never
   * bundled. Unset: the UI draws a monogram.
   */
  logo_url: z.url({ protocol: /^https$/ }).optional(),
  /**
   * The carrier's brand colours for its monogram when there is no logo: background and text, as
   * `#rrggbb`. Unset: a colour from the id (AU-2-18).
   */
  brand_colors: z
    .tuple([z.string().regex(/^#[0-9a-f]{6}$/i), z.string().regex(/^#[0-9a-f]{6}$/i)])
    .optional(),
  provides: z.strictObject({
    /** None: a declarative provider (`isDeclarative`), which only reads email with its rules. */
    connections: z.array(z.enum(CONNECTION_KINDS)),
    /** Reads the courier map (`readLive`). */
    live: z.boolean(),
    /**
     * A lookup service rather than a carrier: its tracking connection is the user's own (a service
     * address, an API key), never made on its own; once added it is asked about every number its
     * `tracking.accepts` takes, and its answers are filed under the parcel it was asked about.
     */
    fallback: z.boolean(),
  }),
  permissions: z.strictObject({
    network: z.array(networkEntry),
    /** Hosts the image proxy may fetch this provider's pictures from (same patterns). */
    image_hosts: z.array(z.string().regex(HOST_PATTERN)),
    /** What its sign-in flows store: a password, an API key, or a token from an interactive sign-in. */
    secrets: z.array(z.enum(SECRET_KINDS)),
    /** Keeps a per-connection encrypted session store. */
    session: z.boolean(),
    /** Overrides the honest User-Agent (the value and its reason are in the code). */
    user_agent: z.boolean(),
    /**
     * Gets the owner's home postcode and country (Settings → Home) in its context, for carriers
     * that look parcels up by the recipient's postcode. Off unless declared.
     */
    home_postcode: z.boolean().optional(),
  }),
  /**
   * The emails it reads (`parseEmail`): inboxes hand it the emails from these sender domains that
   * the receiving server authenticated (DKIM or DMARC). Unset: it never receives email.
   */
  email: z
    .strictObject({
      from_domains: z.array(senderDomain).min(1),
      /** Only these senders' part before the `@` (`shipment-tracking`). */
      from_local: z.array(filterText).min(1).optional(),
      /** Only subjects containing one of these texts. */
      subject: z.array(filterText).min(1).optional(),
      /** Only emails whose text or HTML contains one of these texts. */
      body_contains: z.array(filterText).min(1).optional(),
      /** Where several providers read one email, the highest number's values win (default 50). */
      priority: z.number().int().min(0).max(100).optional(),
    })
    .optional(),
  /**
   * The carrier themes it ships (`docs/themes.md`), each with its own "Enable theme" switch.
   * Unset: the one named after it, `carrier_<id>`.
   */
  themes: z
    .array(z.string().regex(/^carrier_[a-z0-9_]{2,40}$/))
    .min(1)
    .refine((themes) => new Set(themes).size === themes.length, {
      message: "a theme is listed twice",
    })
    .optional(),
  /** The tracking numbers it accepts (decision record 0008); required once every provider has one. */
  tracking: trackingSchema.optional(),
  /** Buttons on its connection cards: links, and tasks that run as jobs. */
  actions: z
    .array(actionSchema)
    .default([])
    .refine((actions) => new Set(actions.map((action) => action.id)).size === actions.length, {
      message: "two actions share an id",
    }),
});
export type ProviderManifest = z.infer<typeof providerManifestSchema>;

/**
 * A declarative provider (`docs/provider-manifest-and-sandbox.md` §1): no connections, no code, only
 * email rules (`email-rules.json` next to the manifest) that the core runs itself for the emails
 * of its sender domains. It offers nothing else, so it asks for nothing else either.
 */
export function isDeclarative(manifest: Pick<ProviderManifest, "provides">): boolean {
  return manifest.provides.connections.length === 0;
}

/** Why a declarative manifest is not one, one message each; empty when it is fine. */
function declarativeProblems(manifest: ProviderManifest): string[] {
  const { provides, permissions } = manifest;
  const problems: [boolean, string][] = [
    [manifest.email === undefined, "email: a declarative provider reads email, or it does nothing"],
    [
      provides.live || provides.fallback,
      "provides: a declarative provider is neither live nor a fallback",
    ],
    [permissions.network.length > 0, "permissions.network: a declarative provider reaches no host"],
    [
      permissions.image_hosts.length > 0,
      "permissions.image_hosts: a declarative provider shows no pictures",
    ],
    [
      permissions.secrets.length > 0 || permissions.session,
      "permissions: a declarative provider signs in nowhere",
    ],
    [
      permissions.user_agent || permissions.home_postcode === true,
      "permissions: a declarative provider sends no request",
    ],
    [manifest.actions.length > 0, "actions: a declarative provider has no connection cards"],
  ];
  return problems.flatMap(([wrong, message]) => (wrong ? [message] : []));
}

/** The ids of the carrier themes a provider ships: its manifest's `themes`, else `carrier_<id>`. */
export function carrierThemeIds(
  manifest: Pick<ProviderManifest, "id" | "themes">,
): readonly string[] {
  return manifest.themes ?? [`carrier_${manifest.id}`];
}

/**
 * A link action's URL for one connection: its `{field}` placeholders filled from the config, or
 * undefined when a field is missing or the result is not an https URL the manifest allows.
 */
export function linkUrl(
  manifest: ProviderManifest,
  template: string,
  config: unknown,
): string | undefined {
  const values =
    config !== null && typeof config === "object" ? (config as Record<string, unknown>) : {};
  const missing: string[] = [];
  const filled = template.replace(/\{([a-z][a-z0-9_]*)\}/g, (_, field: string) => {
    const value = values[field];
    if (typeof value !== "string" && typeof value !== "number") {
      missing.push(field);
      return "";
    }
    return encodeURIComponent(String(value));
  });
  if (missing.length > 0 || !URL.canParse(filled)) return undefined;
  const url = new URL(filled);
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return undefined;
  return networkAllowList(manifest, config).admit(url) === undefined ? undefined : url.toString();
}

/** Parses a manifest; the error names the provider and every field that is wrong. */
export function parseManifest(raw: unknown, source: string): ProviderManifest {
  const parsed = providerManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const paths = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`The provider manifest ${source} is invalid: ${paths}.`);
  }
  const problems = isDeclarative(parsed.data) ? declarativeProblems(parsed.data) : [];
  if (problems.length > 0) {
    throw new Error(`The provider manifest ${source} is invalid: ${problems.join("; ")}.`);
  }
  return parsed.data;
}

/** True when `hostname` is `pattern`, or under it for a leading-dot pattern. */
export function hostMatches(pattern: string, hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return pattern.startsWith(".")
    ? host === pattern.slice(1) || host.endsWith(pattern)
    : host === pattern;
}

/** The hosts a consumer may reach. */
export interface HostAllowList {
  allows(hostname: string): boolean;
}

/** The addresses a provider connection may reach: the manifest's hosts plus its config's. */
export interface NetworkAllowList {
  /**
   * The key a request to `url` is paced and paused by, or undefined when it is not allowed. A
   * manifest host takes https on the default port and keys by its pattern, so the subdomains
   * under a `.example.com` share one budget; a config URL admits its own origin only.
   */
  admit(url: URL): string | undefined;
  /** Whether `url` may be a non-public address (the user opted in for that origin). */
  allowsPrivate(url: URL): boolean;
}

/**
 * The allow-list for one connection. A `config` entry adds the origin of that config field's
 * URL; a field that is not a URL adds nothing.
 */
export function networkAllowList(manifest: ProviderManifest, config: unknown): NetworkAllowList {
  const patterns: string[] = [];
  const origins = new Set<string>();
  const privateOrigins = new Set<string>();
  const field = (name: string): unknown =>
    config !== null && typeof config === "object"
      ? (config as Record<string, unknown>)[name]
      : undefined;
  for (const entry of manifest.permissions.network) {
    if ("host" in entry) {
      patterns.push(entry.host);
      continue;
    }
    const value = field(entry.config);
    if (typeof value === "string" && URL.canParse(value)) {
      const origin = new URL(value).origin;
      origins.add(origin);
      const optIn = entry.private_network_opt_in;
      if (optIn !== undefined && field(optIn) === true) privateOrigins.add(origin);
    }
  }
  return {
    admit: (url) => {
      if (origins.has(url.origin)) return url.origin;
      if (url.protocol !== "https:" || url.port !== "") return undefined;
      return patterns.find((pattern) => hostMatches(pattern, url.hostname));
    },
    allowsPrivate: (url) => privateOrigins.has(url.origin),
  };
}
