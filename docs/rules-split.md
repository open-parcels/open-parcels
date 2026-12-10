# Splitting the rules: email rules move into providers

Migration plan for TODO §3 "Split `open-parcels-rules`". It narrows decision record
[0002](decisions/0002-providers.md) §3.2 to the email rules and builds on email routing
([`provider-manifest-and-sandbox.md`](provider-manifest-and-sandbox.md) §3).

## What moves, what stays

- **Moves:** the email rules of a shop or carrier that has a provider, with their test vectors
  and `.eml` fixtures. They become the provider's `emailRules` (same format as the rules'
  `data/mail/*.yaml`, `schema/mail-rule.schema.json`), and its manifest names their sender
  domains in `email.from_domains`. Fixtures move to `server/test/fixtures/email/<provider>/` (since 2026-11-26 `providers/<name>/fixtures/email/` in `open-parcels-providers`).
- **Stays in the rules (the shared core):** the rule engine, tracking-number formats, carriers,
  status tables, locales, the `ignore` rules, schema.org and the format-detection fallback for
  unknown senders, and the email rules of shops and carriers without a provider. Rules for
  senders that relay for many shops (`allegromail.pl`, eBay member relays, Shopify) stay too:
  no single provider may claim those domains.
- **Not yet:** status tables, keys and carrier entries (0002 §3.2, P5).

## How a provider reads with rules

A shop that only reads its own emails needs no code: a **declarative provider** is its manifest
(no connections, no hosts, `email.from_domains`) and `email-rules.json`
([`provider-manifest-and-sandbox.md`](provider-manifest-and-sandbox.md) §1). A code provider brings
its rules in its bundle as `emailRules`; both are read the same way:

A provider declares either `parseEmail` (code) or `emailRules` (data), never both; its manifest
has `email` exactly when it has one of them. The core runs `emailRules` itself, as 0002 §2.14
asks for declarative rules: never in the sandbox, with no call to the provider. It reads the
email with `withEmailRules(rules, emailRules)` (the shared rules with the provider's email rules
in place of the shared ones; the `ignore` rules stay) through the same interpreters the inbox
uses for the shared rules (parcels, orders, returns).

## One email, never two parcels

- An email whose sender is routed to a provider is read by that provider only; when it gives
  anything, the shared rules never see it (`routing.ts`, unchanged).
- A moved rule leaves the rules package in the same release that the provider gains it, and the
  server bumps to that release in the same commit (no version of the server has both).
- A provider's rules see the email exactly as the shared rules saw it before: the same rules,
  the same `ignore` rules, the same schema.org reading and fallback, the same interpreters. So
  their reading is complete even when it finds nothing, and the email never falls through to
  the shared rules (which would run the fallback on an email a moved rule had already claimed).
- Sender domains of two providers never overlap (a test checks the built-ins).

## Unauthenticated senders

Routing needs the receiving server's DKIM or DMARC pass. An email from a moved sender that
fails it now goes to the shared rules, which no longer read it. That is wanted for forged
senders, but a mail server that adds no `Authentication-Results` would lose those emails. So
this split ships with the per-inbox switch from 0002 §2.14: "Check senders (DKIM/DMARC)", on
by default; off, that inbox routes by the sender's domain alone.

## Steps

1. **Engine:** `withEmailRules` and the `EmailRuleDefinition` type in the rules package.
2. **Per-inbox sender check** (above), before any rule moves.
3. **First providers, most common emails first:** Amazon (order, shipping, return and dunning
   emails), DHL and Hermes. Their rules and fixtures leave the rules package; it is released as
   `2.0.0-dev.15`, and the server moves to it in lockstep.
4. **Carriers with providers and one sender of their own:** DPD Germany, UPS, FedEx, USPS,
   Evri and Canada Post, released as rules `2.0.0-dev.16` with the server in lockstep.
5. **Shops as declarative providers** (2026-12-10, rules `2.0.0-dev.21`, providers `1.0.32`): the
   shops with a sender domain of their own: AliExpress, BerryBase, boykisser.gg, Eneba, Fanatical,
   GAMIVO, GOG.com, Humble Bundle, Instant Gaming, JLCPCB, MediaMarkt, Mindfactory, Netto Online,
   OTTO, PayPal, reichelt, Steam, Temu and Zalando (32 rules, 44 fixtures). Each provider's sender
   domains are exactly the domains its rules read, with a leading dot (a rule's domain matches
   its subdomains), so no email reads differently: re-reading 1,088 real emails of these shops
   gave the same parcels, orders and returns as rules `2.0.0-dev.20` did, with "Check senders" on
   and off (30 of them failed DKIM/DMARC and read nothing either way). A test checks that no
   shared rule reads a sender a provider is routed.

   **Stayed in the shared rules**, and why:
   - **eBay:** its own emails come from subdomains (`reply.ebay.de`, `info.ebay.com`, …) and its
     member relays from `members.ebay.*`, all under one suffix. A provider claiming `.ebay.de`
     would take the relays too; claiming the exact domains would leave the subdomains' emails to
     no rule. Needs either an exclusion in `from_domains` or the relay rule moving into an eBay
     provider (an owner decision).
   - **MMOGA and Rasppishop:** every one of their emails in the owner's backup fails DKIM and
     DMARC (no signature for their domain). Routed, an inbox that checks senders (the default)
     would give them to no provider and the shared rules would no longer know them: 38 orders and
     a parcel of the sample would have gone. They move once a declarative provider can accept
     unauthenticated senders, or when the shops sign their mail.
   - **KSP** (`dunning-ksp`): a debt collector writing for PayPal, not a shop; its domain is not
     PayPal's.
   - **Relays** (`allegromail.pl`, eBay member relays, Shopify) and the **carriers without a
     provider** (Australia Post, Royal Mail; DPD Poland, GLS, InPost and Poczta Polska read
     relayed Allegro emails).
