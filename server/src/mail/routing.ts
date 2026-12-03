import type { Logger } from "pino";
import type { Clock } from "../clock.js";
import type { RegisteredProvider } from "../engine/registry.js";
import type {
  EmailContext,
  EmailResult,
  OrderSnapshot,
  ParcelSnapshot,
  ProviderEmail,
  ReturnSnapshot,
} from "../provider/api.js";
import { hostMatches, type ProviderManifest } from "../provider/manifest.js";
import { mailId, senderDomain, senderName } from "./interpret.js";
import type { EmailRuleReader } from "./rule-reader.js";
import type { MailConfig, MailInput } from "./types.js";

/**
 * Email routing (`docs/provider-manifest-and-sandbox.md` §3): an inbox hands an email to the
 * providers whose manifest names its sender's domain, once the receiving server confirmed that the
 * sender is who it claims to be. An email a provider read is not read by the shared email rules as
 * well, so one email never gives a parcel twice.
 */

/** Drops comments (`(p=REJECT sp=REJECT)`); one level of nesting is all real headers use. */
function withoutComments(value: string): string {
  return value.replace(/\((?:[^()]|\([^()]*\))*\)/g, " ");
}

/**
 * DMARC's relaxed alignment without the public suffix list: the signer is the sender's domain, a
 * parent of it or a child of it. A signer without a dot (a top-level domain) never aligns.
 */
function aligned(signer: string, domain: string): boolean {
  return (
    signer.includes(".") &&
    (signer === domain || domain.endsWith(`.${signer}`) || signer.endsWith(`.${domain}`))
  );
}

/** `header.i=@example.com` or `header.i=user@example.com`: the domain after the `@`. */
function domainOf(identity: string | undefined): string | undefined {
  const domain = identity?.slice(identity.lastIndexOf("@") + 1);
  return domain === "" ? undefined : domain;
}

/**
 * True when an `Authentication-Results` header (RFC 8601) says DKIM passed for a signer aligned
 * with `domain`, or DMARC passed for `domain` itself.
 */
export function authenticatedSender(header: string | null, domain: string): boolean {
  if (header === null) return false;
  // The first part names the server that checked (authserv-id); each other part is one method.
  for (const part of withoutComments(header).split(";").slice(1)) {
    const [result = "", ...properties] = part.trim().split(/\s+/);
    const [method, outcome] = result.toLowerCase().split("=");
    if (outcome !== "pass") continue;
    const values = new Map(
      properties.map((property) => {
        const at = property.indexOf("=");
        return [
          property.slice(0, at).toLowerCase(),
          property
            .slice(at + 1)
            .replace(/^"|"$/g, "")
            .toLowerCase(),
        ] as const;
      }),
    );
    if (method === "dkim") {
      const signer = values.get("header.d") ?? domainOf(values.get("header.i"));
      if (signer !== undefined && aligned(signer, domain)) return true;
    }
    if (method === "dmarc" && values.get("header.from") === domain) return true;
  }
  return false;
}

/** The address of a From header (`Name <address>` or a bare address). */
function senderAddress(from: string): string {
  return (/<([^>]+)>\s*$/.exec(from)?.[1] ?? from).trim();
}

/** What a provider receives of an email: no headers besides these, no attachments. */
function providerEmail(mail: MailInput): ProviderEmail {
  return {
    id: mailId(mail),
    messageId: mail.messageId,
    date: mail.date?.toISOString() ?? null,
    from: { address: senderAddress(mail.from), name: senderName(mail.from) },
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
  };
}

/** True when the email passes every filter the manifest sets; texts are compared without case. */
function wanted(filters: NonNullable<ProviderManifest["email"]>, mail: MailInput): boolean {
  const contains = (texts: readonly string[] | undefined, value: string): boolean => {
    const lower = value.toLowerCase();
    return texts === undefined || texts.some((text) => lower.includes(text.toLowerCase()));
  };
  const local = senderAddress(mail.from).split("@")[0]?.toLowerCase();
  return (
    (filters.from_local === undefined ||
      filters.from_local.some((name) => name.toLowerCase() === local)) &&
    contains(filters.subject, mail.subject) &&
    contains(filters.body_contains, `${mail.text ?? ""}\n${mail.html ?? ""}`)
  );
}

function priority(provider: RegisteredProvider): number {
  return provider.manifest.email?.priority ?? 50;
}

/** How an inbox routes: its settings, and the one provider to read for, when only one is asked. */
export type RouteOptions = Pick<MailConfig, "checkSenders" | "mutedProviders"> & {
  readonly only?: string | undefined;
};

/** A provider that reads emails, as the inbox's card lists it. */
export interface EmailReader {
  readonly id: string;
  readonly name: string;
  /** Sender domains; a leading dot covers the subdomains too. */
  readonly domains: readonly string[];
}

interface EmailRouterDeps {
  /** Read on every email: the registry's providers. */
  readonly providers: () => readonly RegisteredProvider[];
  /** The global switch (`OPENPARCELS_EMAIL_ROUTING`), read on every email. */
  readonly enabled: () => boolean;
  /** Runs the email rules of providers that bring rules instead of `parseEmail`. */
  readonly ruleReader: EmailRuleReader;
  readonly clock: Clock;
  readonly logger: Logger;
}

/** What the providers found in one email. */
export interface RoutedEmail {
  readonly snapshots: readonly ParcelSnapshot[];
  readonly orders: readonly OrderSnapshot[];
  readonly returns: readonly ReturnSnapshot[];
}

export class EmailRouter {
  constructor(private readonly deps: EmailRouterDeps) {}

  /** The providers that read emails, by name; none while routing is off. */
  readers(): EmailReader[] {
    if (!this.deps.enabled()) return [];
    return this.deps
      .providers()
      .flatMap((provider) =>
        provider.manifest.email === undefined
          ? []
          : [
              {
                id: provider.info.id,
                name: provider.info.name,
                domains: provider.manifest.email.from_domains,
              },
            ],
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * The providers an email goes to, lowest priority first (the reconciler lets later values win):
   * its sender's domain is theirs, their filters want it, the inbox has not switched them off, and
   * the sender is real. An inbox whose server adds no `Authentication-Results` turns
   * `checkSenders` off and is routed by the domain alone.
   */
  routes(mail: MailInput, options: RouteOptions): RegisteredProvider[] {
    if (!this.deps.enabled()) return [];
    const domain = senderDomain(mail.from);
    if (domain === undefined) return [];
    const claiming = this.deps
      .providers()
      .filter((provider) => {
        const { id } = provider.info;
        const filters = provider.manifest.email;
        return (
          (provider.canParseEmail || provider.emailRules !== null) &&
          !options.mutedProviders.includes(id) &&
          (options.only === undefined || options.only === id) &&
          filters?.from_domains.some((pattern) => hostMatches(pattern, domain)) === true &&
          wanted(filters, mail)
        );
      })
      .sort((a, b) => priority(a) - priority(b));
    if (claiming.length === 0) return [];
    if (options.checkSenders && !authenticatedSender(mail.authentication, domain)) {
      // Only the shop's or carrier's domain is logged, never the sender's address or the subject.
      this.deps.logger.info(
        { domain, providers: claiming.map((provider) => provider.info.id) },
        "An email from a provider's sender domain failed DKIM and DMARC; the shared email rules read it.",
      );
      return [];
    }
    return claiming;
  }

  /**
   * Hands the email to every provider it goes to. Null when it goes to none, or when each of them
   * ignored it or failed on it: the shared email rules read it then.
   */
  async read(
    connectionId: string,
    mail: MailInput,
    options: RouteOptions,
  ): Promise<RoutedEmail | null> {
    const routes = this.routes(mail, options);
    if (routes.length === 0) return null;
    const email = providerEmail(mail);
    const read: EmailResult[] = [];
    for (const provider of routes) {
      const logger = this.deps.logger.child({
        connection: connectionId,
        provider: provider.info.id,
      });
      const context: EmailContext = {
        clock: this.deps.clock,
        logger,
        reportUnknown: (kind, key) => {
          logger.warn({ kind, key }, "A provider met a value in an email that it cannot map.");
        },
      };
      try {
        const result: EmailResult =
          provider.emailRules === null
            ? await provider.parseEmail(context, email)
            : this.deps.ruleReader.read(provider.emailRules, mail);
        if (result.ignored !== undefined) continue;
        const snapshots = result.snapshots.map((parcel) => ({
          ...parcel,
          readBy: provider.info.id,
        }));
        read.push({ ...result, snapshots });
        logger.debug(
          {
            parcels: result.snapshots.length,
            orders: result.orders?.length ?? 0,
            returns: result.returns?.length ?? 0,
          },
          "A provider read an email.",
        );
      } catch (error) {
        // One odd email must not stop the inbox; the content is never logged.
        logger.warn(
          { error: error instanceof Error ? error.name : "unknown" },
          "A provider could not read an email.",
        );
      }
    }
    if (read.length === 0) return null;
    return {
      snapshots: read.flatMap((result) => result.snapshots),
      orders: read.flatMap((result) => result.orders ?? []),
      returns: read.flatMap((result) => result.returns ?? []),
    };
  }
}
