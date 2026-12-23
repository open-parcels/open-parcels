# Provider manifests and the sandbox

Design note for TODO §3 "Manifest format and capabilities model" and "Provider sandbox". It
narrows decision record [0002](decisions/0002-providers.md) (§2.2, §2.3, §2.7, §3.1 steps 1–3) to
what is built now, and says how consumers ([0005](decisions/0005-consumers.md)) reuse it.

## 1. The manifest (format 1)

Every provider has one manifest, `open-parcels-provider.json`, at the root of its folder. Built-in
providers keep theirs in `providers/<name>/` of `open-parcels-providers`, laid out into `server/src/carriers/<name>/`; one folder is one provider (the demo shop
moves to its own folder). The schema is `server/src/provider/manifest.ts` (zod), the only parser.
Installed providers (P3) bring the same document; YAML is only another spelling of it and is
parsed into the same schema then. The schema moves to the engine package with the split (P5).

```json
{
  "schema": 1,
  "id": "hermes",
  "name": "Hermes",
  "countries": ["DE"],
  "aliases": ["myHermes"],
  "logo_url": "https://www.myhermes.de/logo.svg",
  "provides": { "connections": ["account", "tracking"], "live": false, "fallback": false },
  "permissions": {
    "network": [
      { "host": ".my-deliveries.de", "reason": "Public tracking API and myHermes account." }
    ],
    "image_hosts": [],
    "secrets": ["credentials"],
    "session": true,
    "user_agent": false
  }
}
```

- **The manifest is the one source of what a provider is and may do.** Name, countries,
  aliases, logo, connection kinds and image hosts leave the code (`defineCarrier`); the code keeps
  behaviour only (schemas, sign-in flows, pacing in `http.limits`, `fetchAccount`/`track`/
  `readLive`).
- **No `version` yet:** a built-in provider is versioned by the image it ships in. `version`,
  `engine` and `entry` come with installs (P3), as additions to format 1.
- **Capabilities** (`provides`): the connection kinds (`account`, `tracking`, `shop`), `live`
  (courier map) and `fallback` (a lookup service: its connection is the user's own, never made on
  its own). Data capabilities (status tables, email
  rules, tracking-number patterns) are added to `provides` by the phases that build them (P2c,
  P5); format 1 refuses unknown keys, so a manifest cannot claim them early.
- **Email** (`email`, optional): `{ "from_domains": ["example-shop.de", ".example-shop.com"] }`,
  the sender domains whose emails the provider reads (§3), with `parseEmail` or with email rules
  (`emailRules`, [`rules-split.md`](rules-split.md)). Exact or a leading-dot suffix, as
  `network` hosts; webmail domains (`gmail.com`, `web.de`, …) are refused.
- **Declarative providers** (no code): `provides.connections` is empty, and then the manifest must
  have `email`, `live` and `fallback` false, no `network`, `image_hosts`, `secrets`, `session`,
  `user_agent`, `home_postcode` or `actions`. The folder holds the manifest and
  `email-rules.json` (the rules' email rule format, 1 to 50 rules with their test vectors), and
  no `provider.mjs`: the core registers it without a sandbox (`server/src/engine/declarative.ts`)
  and runs its rules as it runs a code provider's `emailRules` (§3). An empty connection list is
  the one signal, so a manifest cannot say "declarative" and ask for more.
  - **Package and signature:** the signed package lists its manifest and `email-rules.json` (and
    `i18n/` if it had texts) with their SHA-256, as a code provider's manifest and bundle; the
    install refuses one without `email-rules.json`, with a `provider.mjs`, or with a rule that
    does not compile against the rule schema. The blocklist digest is that of `email-rules.json`.
  - **Where from:** only the official repository's signed package, for now: their patterns run in
    the core, which 0002 §2.7 allows only for reviewed rules (the same reason an installed code
    provider's `emailRules` stay in its sandbox). Another repository's declarative provider is
    offered as `invalid` ("Declarative providers come only from the official repository for
    now").
  - **In the UI:** a card on the Providers page like any installed provider, with the badge
    "Email rules only" and "Reads emails from …"; it is not in the add-connection picker (there
    is nothing to connect), and every inbox lists it among the providers that read emails, with
    its switch. Chosen over a connection of its own because it reads every inbox's emails of its
    senders anyway, as the shared rules did, and a connection would add a step that does nothing.
- **Themes** (`themes`, optional): the ids of the carrier themes the provider ships
  (`carrier_<name>`), each with its own "Enable theme" switch ([`themes.md`](themes.md)). Unset:
  the one named after it, `carrier_<id>`.
- **Actions** (`actions`, optional): buttons on the provider's connection cards, links and tasks
  that run as jobs ([`connection-actions-and-jobs.md`](connection-actions-and-jobs.md) §1).
  Registration checks that the manifest's tasks are exactly the code's `actions`.
- **Permissions:**
  - `network`: every host the provider may reach, each with a reason. `host` is exact
    (`api.example.com`) or a leading-dot suffix (`.example.com`: the domain and its subdomains),
    reached over https on the default port only; the subdomains under one suffix share its pace
    and its pauses unless `http.limits` names a host. `{ "config": "<field>", "reason": … }`
    allows the origin (scheme, host and port) of a URL the user typed into that config field
    (the universal lookup's server). There is no `*`. Every request to a
    non-public address (loopback, private, link-local) is refused, at the URL and again at
    connect time; such an entry may add `"private_network_opt_in": "<boolean field>"`, and a
    connection whose config turns that field on may reach that one origin on the user's own
    network (the universal lookup's "Allow an address on your own network", off by default).
  - `image_hosts`: what the image proxy may fetch for this provider (as today's `imageHosts`).
  - `secrets`: the secret kinds its sign-in flows produce: `credentials`, `api_key`, `token`
    (interactive).
  - `session`: whether it keeps a per-connection session store.
  - (top level) `logo_url`: the address of the carrier's own logo (SVG or PNG over https). The
    server fetches it through a logo proxy that allows only the hosts these addresses name,
    caches it in `<data>/logos` and serves it under a no-script policy; logos are never bundled in
    our code or repositories (owner 2026-12-02). Without one, or when it cannot be fetched, the
    UI draws a monogram.
  - `user_agent`: whether it overrides the honest User-Agent (the reason stays next to the value
    in the code).
  - `home_postcode` (optional, off by default): it gets the owner's Home postcode and country
    (Settings → Home) as `context.home`, for carriers that look parcels up by the recipient's
    postcode. Only when Home's country is one of its `countries`; a postcode in the connection's
    own settings wins (`recipientPostcode` in `server/src/provider/postcode.ts`).
  - (in `tracking`) `needs_postcode` (optional): it answers only for a number plus the
    recipient's postcode. Its tracking connection is then made on its own (decision record 0008)
    only while Home has a postcode it gets (`home_postcode`); otherwise the user adds the
    connection with a postcode. Without it, a provider whose settings validate empty counts as
    needing no settings.
  - (in `tracking`) `placeholders` (optional): regular expressions, without case, searched in
    each scan's raw status, for texts that only say the service has nothing yet ("Your package may
    not have been sent yet", "Enter the recipient's postal code to track with GLS"). The core drops
    such scans; an answer left with none is empty (`ParcelSnapshot.empty`), never found. For
    services that do not mark such answers themselves; a provider that can tell from the answer
    (parcelsapp's `require_fields`, pkge's `status: 0`) returns `emptyAnswer` in code instead.
  - (in `tracking`) `accepts` on a provider **without** tracking connections (a shop): the
    numbers are its own though it cannot look them up by number (Amazon Logistics' `DE` + 10
    digits, followed through the owner's Amazon account). Such a parcel is filed under it, and
    other carriers whose formats merely look alike are not asked; any-number lookup services are.
- **Checked at registration** (start-up fails, and a test registers every built-in): the
  manifest parses; its `id` equals the code's; `provides.connections` covers exactly the kinds the
  code implements (`account`/`shop` need `fetchAccount`, `tracking` needs `track`); `live` iff
  `readLive`; `secrets` equals what the sign-in flows produce; `user_agent` iff the code sets one;
  every host in `http.limits` is covered by `network`; `email` iff `parseEmail` or `emailRules`
  (never both); the logo exists. A declarative provider passes the same checks with its rules as
  the only "code".
- **Enforced at run time:** `ProviderHttp` refuses any request, and any redirect hop, to a host
  the manifest does not list (`HostNotAllowedError`: not a transient error, so the run is logged
  as a bug, and never a sign-in problem). A session store of a provider without `session` refuses
  to save. The image proxy takes its hosts from the manifests.

## 2. The sandbox

A generic host for untrusted modules, `server/src/sandbox/`, that knows nothing about carriers.
Providers are its first user; consumers its second.

- **Process:** `child_process.fork` of `sandbox/child.js` with
  `--permission --allow-fs-read=<the runtime's files>,<the package folder>` (no write, no network,
  no child processes, no workers, no addons, no WASI), `--max-old-space-size`, and
  `--disallow-code-generation-from-strings`. The core refuses to start a sandbox on a Node release
  without the permission model's network flag.
- **Protocol** (IPC, structured clone): the host sends `call {id, method, args}`; the child answers
  `result {id, value}` or `error {id, error}`; while a call runs the child may send
  `request {id, call, capability, args}` and the host answers `reply {id, value | error}`. Errors
  cross as `{name, message, retryAfter?}` and are rebuilt into the provider API's error classes,
  so the runner's classification does not change.
- **Broker:** each call carries its own capability handlers on the host side. A request for a
  capability the call did not grant is refused. Nothing is ambient: no handler outlives its call.
- **Secrets per call:** config, secret and session travel with the call that needs them; the
  child holds no store. Its memory only ever holds connections of the provider(s) it hosts.
- **HTTP:** `ProviderHttp` is split into the client (redirect loop, cookie jar, `allowRedirect`,
  decoding; runs where the provider runs) and the hop transport (allow-list, non-public address
  check, host token buckets, pauses, User-Agent, body cap; always in the core). In the sandbox the
  client sends each hop over IPC, so the allow-list is checked by the core for every hop and the
  child never holds a socket.
- **Limits:** a timeout per call. The call fails as transient, the HTTP hops it started are
  aborted and its later capability requests refused; the child is killed (failing the other calls
  in it) only when it does not answer a ping within two seconds, a stuck loop. Three crashes in ten
  minutes pause the sandbox, ten minutes doubling up to six hours, shown on Status.
- **Idle:** a child that ran no call for ten minutes is stopped to give its memory back; the next
  call starts it again. A call in flight, however long, keeps it up, and live tracking's 30-second
  polls keep it running.
- **Providers in it:** the provider guest (`sandbox/provider-guest.ts`) holds the built-in
  providers and serves `fetchAccount`, `track`, `readLive` and sign-in turns; the core keeps a
  `RegisteredProvider` per provider whose four calls go to the guest (`sandbox/providers.ts`),
  while what a provider is (manifest, schemas, flows) is answered without a call. Each call
  carries config, secret and the session as loaded, and is granted `http` (one hop, answered with
  the core's time, which is the guest's clock until the next hop), `log`, `report-unknown` and,
  only with `permissions.session`, `session.save`. A task action's leg (`runAction`) is also
  granted `job.progress`, `job.emit`, `job.checkpoint` and `job.wait`. A finished sign-in's secret is
  validated again by the core against the provider's schema before it is stored. Errors keep their class across: a provider's
  own subclass (`BotGuardError extends TransientError`) travels with its nearest known class as
  `kind` and is rebuilt as that class under its own name; request timeouts are their own class
  (`RequestTimeoutError`), since an error's `cause` does not cross.
- **The switch:** `OPENPARCELS_PROVIDER_ISOLATION=off|pool` (environment only) runs the built-ins
  in-process or in one pool child for all of them. With `pool` the server starts the child at
  start-up and refuses to start unless it comes up under the permission model and its guest
  serves exactly the core's built-in providers; the image build starts the bundled server once
  in each mode (`Dockerfile`, smoke test). The bundle builds `dist/sandbox/child.js` on its own
  (in a shared chunk it would not be the entry module) and `dist/sandbox/provider-guest.js` with
  the server's chunks; the child may read `dist/` and `package.json`, nothing else. `pool` needs
  the built server; from the sources (`tsx`) the server refuses it.
- **Default `off`, and why:** the fixture suites pass in both modes (vitest project
  `providers-pool` runs every carrier suite through a sandbox child), so correctness no longer
  holds it back. It stays `off` because built-in providers are reviewed code shipped in the same
  image as the core, so isolating them guards against a bug, not against a stranger; `pool` costs
  a second Node process (about 60 MB), which counts on the HA app's Raspberry Pi; and a 10-minute
  run or 2-minute turn timeout kills the one child for every provider at once when the child is
  stuck. The sandbox's
  real job is installed providers (P3): those always run in it, whatever the switch says. Owners
  who want the defence in depth for the built-ins turn on `pool`.
- **Consumers (0005) reuse it unchanged:** a consumer module exports `deliver`/`test`, its manifest
  lists `network` hosts like a provider's, and its calls are brokered with `http` (and nothing
  else): the same process, protocol, allow-list and limits.

## 3. Email routing

Narrows decision record 0002 §2.14 to what is built now.

- **Match:** an inbox hands an email to every registered provider whose
  `email.from_domains` covers the domain of its `From` address, if the receiving server
  authenticated the sender: the topmost `Authentication-Results` header (the one the receiving
  server added; any below it may be the sender's own) says `dkim=pass` for a signer aligned with
  that domain (the same domain, a parent or a child of it), or `dmarc=pass` with
  `header.from` equal to it. An email whose sender is not authenticated goes to no provider.
  An inbox whose mail server adds no `Authentication-Results` turns the check off (inbox setting
  "Check senders (DKIM/DMARC)", `checkSenders`, on by default); it then routes by the domain alone.
- **What the provider gets:** `parseEmail(context, email)`. `email` holds an id (Message-ID, else
  a digest; the id for the events it gives), Message-ID, date, sender address and name, subject,
  text and HTML: no other headers, no attachments. `context` has the clock, the log and
  `reportUnknown`, no network, sign-in data or session. In `pool` mode it is the guest's
  `parseEmail` method, granted `log` and `report-unknown` only, with a 30-second timeout.
- **No email read twice:** a result without `ignored` means the provider read the email in full;
  the shared email rules (`open-parcels-rules`, which today read the email of most shops and
  carriers) then never see it. An email every matching provider ignored or failed on, or one no
  provider matches, goes to the rules as before. Several matching providers all read it; their
  parcels merge in the reconciler like any two connections' views of one parcel. So a provider that
  declares a shop's domain takes that shop's emails over from the rules completely: it must read
  every kind of email the rules read from there (shipping, order, return), or ignore those it does
  not.
- **Email rules:** a provider may bring email rules (`emailRules`, the rules' email rule format)
  instead of `parseEmail`. The core runs them itself, never in the sandbox: the shared rules with
  the provider's email rules in place of the shared ones (the `ignore` rules stay), through the
  same interpreters as unrouted email. Their reading is complete even when it finds nothing, so a
  routed email never reaches the shared rules too ([`rules-split.md`](rules-split.md)). Amazon,
  DHL, Hermes, DPD Germany, UPS, FedEx, USPS, Evri and Canada Post read their emails this way, and
  the declarative shop providers (§1; AliExpress, PayPal, Steam, Zalando and 15 more) do nothing
  else.
- **Filed under the inbox:** results are ingested under the inbox connection (role `mail`), as the
  rules' results are.
- **The switch:** `OPENPARCELS_EMAIL_ROUTING` (live, on by default). Off: the rules read every
  email, as before routing existed.
- **Filters** (optional, all must fit): `email.from_local` (the part before the `@`), `subject` and
  `body_contains` (one of the texts, without case; no patterns, so a manifest cannot slow the inbox
  down). An email they leave out goes to the shared rules.
- **`email.priority`** (0–100, default 50): where several providers read one email, the highest
  number's values win.
- **Per inbox:** the inbox's card lists the providers that read emails with their sender domains and
  a switch each (config `mutedProviders`); `GET /api/v1/inbox-form` has them as `readers`. A
  provider that is switched off leaves its emails to the shared rules.
- **Attribution:** `parcel_connections.read_by` (migration 0037) keeps the provider that read the
  email; the parcel page says "found in an email by Amazon" (API: `connections[].read_by`).
- **Backfill:** "Read old emails again" can be limited to one provider; the mail server then only
  searches that provider's senders, and the shared rules are left out.
- **Consent:** the install dialog lists the sender domains a provider would get emails from.
- **Left out (0002 §2.14):** header filters and offering the backfill when a provider is installed or
  updated (installed providers do not run yet).
