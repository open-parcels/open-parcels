import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { loadRules, withEmailRules, type EmailRuleDefinition } from "open-parcels-rules";
import { describe, expect, it } from "vitest";
import { ALL_CARRIERS } from "../official-carriers.js";
import { emailResults, senderDomain } from "../../src/mail/interpret.js";
import { toMailInput } from "../../src/mail/watcher.js";
import { hostMatches } from "../../src/provider/manifest.js";

/*
 * The email rules of built-in providers (`docs/rules-split.md`): each rule's test vectors against
 * its made-up fixtures in `test/fixtures/email/<provider>/`, read as an inbox reads them.
 */

const FIXTURES = path.join(import.meta.dirname, "..", "fixtures", "email");
const rules = loadRules();

interface Vector {
  readonly fixture: string;
  readonly time_zone?: string;
  readonly now?: string;
  readonly expect: readonly Record<string, unknown>[];
}

const ruled = ALL_CARRIERS.flatMap((provider) =>
  provider.emailRules === null
    ? []
    : [{ id: provider.info.id, manifest: provider.manifest, definitions: provider.emailRules }],
);

function vectors(definition: EmailRuleDefinition): readonly Vector[] {
  return definition.tests as readonly Vector[];
}

/** Every sender a rule reads: its domains, and the domains of its addresses. */
function senderDomains(definition: EmailRuleDefinition): string[] {
  const { domains = [], addresses = [] } = definition.senders as {
    domains?: string[];
    addresses?: string[];
  };
  return [...domains, ...addresses.map((address) => address.slice(address.indexOf("@") + 1))];
}

describe("email rules of built-in providers", () => {
  it("are those of the providers whose rules have moved so far", () => {
    expect(ruled.map((provider) => provider.id).sort()).toEqual([
      "aliexpress",
      "amazon",
      "berrybase",
      "boykisser",
      "canadapost",
      "dhl_deutsche_post",
      "dpd",
      "eneba",
      "evri",
      "fanatical",
      "fedex",
      "gamivo",
      "gog",
      "hermes",
      "humble_bundle",
      "instant_gaming",
      "jlcpcb",
      "mediamarkt",
      "mindfactory",
      "netto_online",
      "otto",
      "paypal",
      "reichelt",
      "steam",
      "temu",
      "ups",
      "usps",
      "vodafone",
      "zalando",
    ]);
  });

  it("leave no shared rule that reads a sender routed to a provider", () => {
    // Such a rule would never see those emails again: the provider reads them in full.
    const readers = ALL_CARRIERS.flatMap((provider) => provider.manifest.email?.from_domains ?? []);
    const shared = rules.mailRules
      .filter((rule) => rule.kind !== "ignore")
      .flatMap((rule) =>
        [...rule.domains, ...[...rule.addresses].map((a) => a.slice(a.indexOf("@") + 1))].map(
          (domain) => ({ id: rule.id, domain }),
        ),
      );
    const overlaps = shared.filter(({ domain }) =>
      readers.some(
        (pattern) =>
          hostMatches(pattern, domain) || hostMatches(`.${domain}`, pattern.replace(/^\./u, "")),
      ),
    );
    expect(overlaps).toEqual([]);
  });

  for (const provider of ruled) {
    const own = withEmailRules(rules, provider.definitions);
    describe(provider.id, () => {
      for (const definition of provider.definitions) {
        for (const vector of vectors(definition)) {
          it(`${definition.id}: ${vector.fixture}`, async () => {
            const raw = readFileSync(path.join(FIXTURES, provider.id, vector.fixture));
            const read = await toMailInput(raw, null, new Date("2027-01-01T00:00:00Z"));
            // The fixtures stand for genuine mail: its sender's domain signed it (AU-4-4).
            const domain = senderDomain(read.from) ?? "";
            const mail = { ...read, authentication: `mx.test; dmarc=pass header.from=${domain}` };
            const dated = vector.now === undefined ? mail : { ...mail, date: new Date(vector.now) };
            const results = emailResults(own, dated, vector.time_zone ?? "UTC");
            expect(results).toHaveLength(vector.expect.length);
            vector.expect.forEach((expected, index) => {
              expect(results[index]).toMatchObject(expected);
            });
          });
        }
      }

      it("uses every fixture in its folder", () => {
        const used = new Set(
          provider.definitions.flatMap((definition) =>
            vectors(definition).map((vector) => vector.fixture),
          ),
        );
        expect(
          readdirSync(path.join(FIXTURES, provider.id)).filter((name) => !used.has(name)),
        ).toEqual([]);
      });

      it("reads only senders its manifest routes to it", () => {
        const routed = provider.manifest.email?.from_domains ?? [];
        // A rule domain also matches its subdomains, so it needs a leading-dot pattern.
        const uncovered = provider.definitions
          .flatMap(senderDomains)
          .filter((domain) => !routed.some((pattern) => hostMatches(pattern, `x.${domain}`)));
        expect(uncovered).toEqual([]);
      });
    });
  }

  it("never route one sender domain to two providers", () => {
    const readers = ALL_CARRIERS.filter((provider) => provider.manifest.email !== undefined);
    const clashes = readers.flatMap((provider) =>
      (provider.manifest.email?.from_domains ?? []).flatMap((pattern) =>
        readers
          .filter((other) => other !== provider)
          .filter((other) =>
            (other.manifest.email?.from_domains ?? []).some(
              (theirs) =>
                hostMatches(theirs, pattern.replace(/^\./u, "")) ||
                hostMatches(pattern, theirs.replace(/^\./u, "")),
            ),
          )
          .map((other) => `${provider.info.id} ${pattern} / ${other.info.id}`),
      ),
    );
    expect(clashes).toEqual([]);
  });
});
