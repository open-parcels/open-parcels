# To do

Everything that still has to happen before open-parcels is production-ready for thousands of
users. Work top to bottom; move an item to `WIP.md` when starting it and to `DONE.md` (with the
commit) when it is shipped. Ids refer to the audits (`OP-` server, `RU-` rules, `HA-` Home
Assistant integration, `AP-` Home Assistant app, `EX-` extension, `WS-` website, `GH-` org profile).

## 0a. Owner requests (2026-12-06 – 2026-12-08)

- [x] Published 2026-12-08 (Fable decision while the owner slept, owner had said "you decide"):
      server `45c96db` as `latest` (Docker Hub + both GHCR, amd64 + arm64), HA app 2.0.0.3+;
      providers v1.0.13–v1.0.20 releases; HA integration v0.14.0–v0.14.3 releases; the NAS runs
      the template's `latest` again. Deutsche Post (rules dev.18/19, providers 1.0.21) held back
- [x] Quickpac framed box (owner: "you decide", 2026-12-08): kept full width. The 1470 px box only
      framed empty space at wide screens, which the width audit set out to remove (`c93c860`)
- [x] Load test of live (2026-12-08, `~/scripts/op-loadtest.sh` on the NAS, temporary read token):
      30 rounds × 12 parallel over every parcel, its picture, lists, status and docs, 4 open
      event streams: memory 192–203 MiB of 512, no growth, healthy throughout. Orders and order
      pictures were not exercised (the script found no order ids)
- [x] Browser checks 2026-12-08: HA sidebar panel, Tailscale section (Funnel is on), Enable-theme
      switches, delivery column (fixed in `45c96db`), delivery photo, API docs
- [ ] Carrier themes: Fable review against the real sites when the account allows
- [x] No providers or themes in the image anymore (owner 2026-12-08; built 2026-12-09 on
      `feat/core-image`, decision record 0007, waits for the owner's review; reverses the 2026-12-04
      starter copy, `server/starter/`): image = core only, providers and themes only from the
      repository install. Owner answers: first start without network starts empty (useless
      offline anyway); the vendored providers tarball and the `openParcelsProviders` pin go;
      tests use fixtures; tests and fixtures never ship in the image (none do today, `f07f944`);
      providers keep their own tests, and the test suite deploys all providers and runs them
- [x] A newer image's starter copy does not update installed items (owner 2026-12-08: keep as is)

## 0b. Orders pages (owner 2026-12-09)

- [x] Order details page: three switchable layouts (later reduced to one by the owner, `b1832ff`) (a segmented control like the list filters):
      A compact header + two columns (items/parcels left, facts box right), B compact header + one
      column with one facts line, C like the parcel page (header card + detail cards). Default A.
      One title instead of two, the item title once, "Open at <shop>" link to the shop's own order
      page in the header
- [x] Orders overview: switchable table (default) or today's cards. Table = mockup 3: item titles
      first (order number as second line), status, parcels, total, return deadline, placed, a
      "↗ open at the shop" link per row; sortable like the parcels table
- [x] The chosen layouts are remembered per browser
- [x] Shop link (owner 2026-12-09): providers report an optional order URL, stored as `orders.url`
      and returned by the API; Amazon fills it from its storefront; a migration backfills existing
      Amazon orders from their connection's storefront
- [x] Orders get server-side search like the parcels table (order number, item titles, label)
- [x] Bug: an unlabelled parcel shows its tracking number twice in an order's parcel list
- [x] Old orders (11–13 months) still "Versandt"/"Bestellt" after the history import: find out why
      and fix. Cause: the import read only each year's first page (the mobile list has no "next"
      link: 80 of ~400 orders), its lines' status texts read as nothing (report null), and the
      pre-reported-status words (placed/arriving/confirmed/unknown) read as "ordered" and were
      wiped by such reports. Fixed on `feat/amazon-followups` (providers 1.0.29 unsigned, server
      migration 0050: 353 Amazon orders become delivered); waits for signing, release, pin
- [x] Amazon after 1.0.29 is live: run "Import history" once (owner only) and check
      `unknown_vocab` for `order_status:*` and `page:history_index_ignored` (whether the mobile
      list honours `startIndex`); Amazon orders that leave the 3-month list while "shipped" are
      only fixed by an import (no rule for them in the polling run)

- [x] Orders follow-ups from the browser check (2026-12-09, live in `04c113c`):
      parcel card repeats the item title; phone: order number breaks mid-number and the rename
      pencil drops to its own line; ↗ off-screen in the phone table; "Return by" date wraps on
      desktop. Decided (owner 2026-12-09): the order page keeps only the two-column layout (other
      layouts via a custom theme); the overview's Table/Cards switch shows icons; the cards view
      gets the search box and the ↗ shop link (`feat/order-one-layout`)

- [x] Orders cosmetics from the second browser check (2026-12-09): order card headed "Amazon
      <number>" while its table row shows the product; item thumbnail an empty square until it
      loads; search panel 25 px wider in cards view with no gap above the cards; cards stretch to
      the tallest in their row; "All orders" back link drops the list's filter
      (`fix/orders-polish`; layouts B/C obsolete: one two-column layout)

- [x] Flaky web test under load: `Menu.test.tsx` "mark only the section in view…" got
      ['Settings'] instead of ['Status'] in the full gate (2026-12-09), passes alone. Fixed on
      `feat/core-image`: the scrollspy's mount effect could still be pending and overwrite the
      section the test set; the test now waits for it

- [ ] Amazon history paging: Amazon ignored `startIndex` 8 times in the 2026-12-10 import, so
      years stopped early there; find the mobile list's real paging (a page token?) before the next
      import
- [ ] Declarative providers follow-ups (owner to decide): eBay (own mail and member relays share
      domains), MMOGA/Rasppishop (all mail fails DKIM/DMARC), declarative providers from other
      repositories, logos for the 19 shops; the HTML-only mail wrap at 80 columns cuts item titles

## 0c. DHL & Deutsche Post as one provider (owner 2026-12-09)

- [x] Merge the `dhl` provider and the (unreleased) `deutsche_post` provider into ONE provider
      "DHL & Deutsche Post", new id `dhl_deutsche_post`, with a migration of every existing `dhl`
      parcel, connection, setting and theme switch to the new id (migration 0049; branches
      `feat/dhl-deutsche-post` in all three repositories, waiting for the owner's release: rules
      2.0.0-dev.20, providers 1.0.27 signed, then the server pin)
- [x] The provider routes tracking numbers itself (DHL APIs or deutschepost.de); the shared rules
      know only one carrier `dhl_deutsche_post` (Deutsche Post names, `deutschepost.de`, the letter
      formats). The unreleased rules dev.18/dev.19 `deutsche_post` carrier work is reworked
- [x] It ships both themes (DHL and Deutsche Post), each with its own "Enable theme" switch
- [x] DHL theme: title on the left, filter buttons on one row, a shorter banner (orders page wraps)
      (providers 1.0.24, `88c9efb`)

## 0d. Themes section, theme pickers, header (owner 2026-12-09)

- [x] Integrations: themes leave "Carrier plugins" and get their own "Themes" section (same
      Installed/Available filter and search), one card per theme with a 256 px preview thumbnail and
      a pill naming the provider it comes from
- [x] Thumbnails are shipped with each theme (a preview image in the theme folder, made once with
      the theme studio, covered by the signed package manifest), never rendered from live data.
      Made (providers branch feat/theme-previews); waits for the providers release (package
      manifest and signature), then the server pin
- [x] Back to two pickers: theme, and design (Automatic / Light / Dark), as two dropdowns, moved
      to the footer (reverses the single combined dropdown of 2026-12-02)
- [x] Header: drop the "Admin" text; the "Log out" button is enough
- [x] Switch on every installed theme on the deployed instance (NAS; done by hand 2026-12-09,
      89 in the menu). HA and Pi run no instance

## 0e. Follow-ups and decisions to confirm (2026-12-08/09)

- [x] Same 3-column filter grid as DHL in Shopee Xpress, Slovenská pošta, Swiss Post, Ukrposhta
      (fix in progress, see WIP); release with the DHL header as providers 1.0.24
- [x] Amazon order-details follow-ups (Fable for the owner): a captcha on a details page pauses
      the connection at once (small server API change: `FetchResult.blocked`); a refused sign-in
      there fails the run; remove the mobile list's per-item return-window parsing; check how the
      mobile list pages (no paging list at all; the import now pages it by `startIndex`, unverified
      live) — `feat/amazon-followups`, waits for providers 1.0.29
- [x] OP-099/OP-116 ship with the DHL & Deutsche Post merge (rules release after its rules work):
      merged into the `feat/dhl-deutsche-post` branches, released with them
- [ ] Owner to confirm decisions Fable made while the owner slept (2026-12-08):
  - published everything except Deutsche Post
  - wider status matching kept (table decides), with per-carrier scope and pinning tests
  - Purolator: only `DEL` on a package or shipment means delivered (9000/9500 stay delivered
    events)
  - DHL Iberia and GLS tables left as they are
  - an order's return deadline is its earliest item's
  - a failed details page is reported, not fatal; Import history reads no details pages
  - private vulnerability reporting on, no personal email in SECURITY.md

## 0. Owner requests (2026-12-02, evening)

- [x] Theming: one dropdown (Automatic or one fixed look per theme and variant), `b942ad1`

- [x] Proof-of-delivery photo (providers 1.0.8, file cache `<data>/delivery-photos`, 2 GB)
- [x] Courier map: logs why a reading gave nothing. The log level did apply live; nothing on that
      path logged at all.

- [x] Home postcode for providers (`1d4afbd`, providers 1.0.8): from the Home search, editable;
      `home_postcode` providers get it for Home's country; OP-115 settled

## 1. Core hardening (server + web, audit "Now" items not yet shipped)

Groups 1–24 are shipped (see `DONE.md`). Left, optional:

- [x] `styles.css` per feature: 22 partials in `web/src/styles/`, imported in cascade order (2026-11-28)

## 2. Production readiness

- [x] Internationalisation leftovers: settings problems many providers share (postcode missing or
      not fitting, country missing) are state reasons the clients translate (`InvalidConfigError`
      with a reason); other provider and carrier words stay as written, shown inside a translated
      frame ("The carrier said: …"): a carrier's own text is not ours to translate
- [ ] Accessibility pass: axe on every page and in every add dialog, token contrast, and the
      dialogs from the keyboard (opened with Enter, modal, named, Escape closes, focus returns to
      the opener) are tested (see `DONE.md`). Still to do by hand, in a real browser: Tab order
      through the top bar, each page and each dialog (initial focus, focus kept inside the modal
      dialog), the edit dialogs and the job input dialog, the map (Leaflet's controls and
      markers) and the calendar (FullCalendar's toolbar and events) by keyboard, the connection
      picker's search and the sign-in steps; a screen-reader pass (NVDA/Orca) of live updates
      (the live badge, toasts, "Show more") and the sign-in steps
- [ ] Mobile layout pass: phone CSS at 360–480 px done (nav on its own row, icons only; tables
      scroll inside their card; smaller paddings; dialogs nearly full width; calendar toolbar
      wraps and opens the list view on phones; map menu kept clear). Still to look at on a real
      phone: the parcels table (scrolls, maybe cards), the split map/list pages and Leaflet's
      controls, FullCalendar's week/day views, the sign-in dialog's steps, the Settings place
      picker map, and Safari's dialog height (`100dvh`)
- [x] Performance measurement (`docs/performance.md`): the parcel list is searched, sorted, counted
      and paged in SQL, the map and Connections page read only what they show (NAS, 2026-11-26);
      Pi 4 benchmark 2026-11-28 (four endpoints over 200 ms p95)
- [x] Owner-requested Pi optimizations (2026-11-29, finished 2026-12-02): migration 0034's
      expression indexes for the expected-date sort and the order list's date, parcel counts in one
      grouped query. Pi before/after in `docs/performance.md`: expected sort 208 -> 102 ms p95, orders
      at offset 2000 239 -> 169 ms; every endpoint under 200 ms p95 on the Pi
- [x] Release 2.0.0 (2026-11-28, `ea86927`): changelog with the version 1 upgrade note, GitHub
      release with `openapi-2.0.0.json`, tags `2.0.0`, `2.0`, `latest` on Docker Hub and GHCR,
      website and the NAS's Unraid template on `:latest`, HA app 2.0.0.1 on the release
- [x] GHCR: `ghcr.io/open-parcels/open-parcels` is public; owner decision 2026-11-26: Docker Hub
      stays the main registry everywhere, GHCR is named only as the mirror (server README and
      Compose file, HA app README/DOCS, website)
- [ ] Backups: the Status page was looked at in the NAS browser (2026-11-26); the Backups card on
      Settings is admin-only and still needs one look while signed in (owner's manual check). The HA
      app already leaves `backups/` out of Home Assistant's backups, and now `logos/` too; the new
      `delivery-photos/` stays in, as those photos cannot be fetched again

- [x] Provider logos by address (`0849031`, providers 1.0.9): 82 of 91 providers name one; Česká pošta,
      GLS, Helthjem and Mondial Relay refuse the server's request and keep the monogram
- [ ] Connection picker: look at it on a real phone (full-height dialog via `:has(.picker)`)

## 2b. Early groundwork for decision record 0004 (do soon: shapes the API and data model)

Token login, CORS, token on the live event stream, delta sync, API versioning and the slimmer
image are shipped (see `DONE.md`). Left:

- [x] Measure the arm64 image on the Pi: `sha-34a60c0`, 324 MB unpacked, 99 MB to download
      (decision record 0004 §2)

## 3. Provider rewrite (decision record draft 0002, provider ecosystem)

- [x] Themes: installable themes, separate Theme and Mode settings, declarative validated manifests,
      bundled assets, repository manifest and Providers page installation shipped 2026-11-26
      (`c3461db`; details in `docs/themes.md` and `DONE.md`).
- [x] Email routing: inboxes dispatch matching emails to providers' `parseEmail` (sender domain +
      DKIM/DMARC check, `OPENPARCELS_EMAIL_ROUTING` on by default); design note §3
- [x] Email routing follow-ups: filters and priority, switches per provider on the inbox card,
      "found in an email by", backfill for one provider, sender domains in the install dialog
      (`docs/provider-manifest-and-sandbox.md` §3)
- [ ] Split `open-parcels-rules`: provider data into providers, slim shared core stays
      (`docs/rules-split.md`). Email rules of Amazon, DHL and Hermes (rules
      2.0.0-dev.15) and DPD Germany, UPS, FedEx, USPS, Evri, Canada Post (2.0.0-dev.16) moved;
      19 shops as declarative providers (2.0.0-dev.21, providers 1.0.32; needs the signed
      package and both releases); open: eBay (relay suffix), MMOGA and Rasppishop (unsigned
      mail), declarative providers from other repositories; status tables, keys and carrier
      entries later (P5)
- [x] One repo with a folder per provider for the official providers; repo manifest lists them
      (`open-parcels/open-parcels-providers`, release 1.0.0 vendored and pinned;
      `docs/official-providers-repo.md`)
- [x] Provider kit for third parties (`docs/provider-kit.md`, `npm run sdk`): types, a local copy to
      test against and `open-parcels build`. The official providers stay sources in the server's
      gate: built files would gain them nothing, as they ship inside the image either way
- [x] Registry repo (`open-parcels/open-parcels-registry`: verified entries, SSH-signed index,
      blocklist), custom git URLs (GitHub, GitLab, Gitea), community discovery via the
      `open-parcels-provider` topic (on by default, yellow warning, review-prompt copy button);
      `docs/registry-and-installs.md`
- [x] Providers page: installed / available tabs, tier badges, install from URL, auto-update
      (on for built-in and verified, opt-in for custom and community)
- [x] Installs: installed providers and consumers run in a sandbox each, consent for new
      permissions on update, rollback, `.opp` uploads, the blocklist's `critical`, HA app options
      (`docs/registry-and-installs.md`)
- [ ] Owner: make a second registry key and keep it offline; its public half then ships here
- [ ] Audit rewrite items, rest (item → test → status in `docs/audit-rewrite-items.md`):
  - OP-093: record one real answer per carrier (BRT history with `eventDateAndTimeZoneId`, GOFO's
    European routes, CTT, CTT Express, GLS DE/NA, Better Trucks, Poste Italiane, Pošta Slovenije,
    Posten Bring, Nova Post), decide the zone and write the evidence into the comment
  - [x] OP-099, OP-116: status literals and tracking-link templates into `open-parcels-rules`
  - [x] OP-110, OP-111, OP-112, OP-113, OP-114 (branch `feat/kit-helpers`, providers 1.0.30): kit `oauthToken`/`BoundSession`,
    `trackEach`/`trackBatches` everywhere, `readTables` options, `readObject`/`mergeSnapshots`,
    time and unit helpers, `postcodeSchema` (with a config migration `postcode` → `postalCode`);
    best done while moving the providers into the official providers repository

- [x] Consumers (decision record 0005, [`docs/consumers.md`](../docs/consumers.md)): `consumers:`
      in the repo manifest, notification rules in the core (events, direction, connections,
      quiet hours, digest, language, no duplicates), delivery from the outbox with backoff per
      consumer, built-in ntfy, email (SMTP), webhook (HMAC-signed) and Apprise consumers, "Send
      test notification", last delivery on the Status page, the Consumers page
- [x] Consumers, rest: installable consumers, the return-by reminder

## 4. Returns follow-ups

- [x] Return mails of other shops (generic rules), PayPal refunds matched to orders (rules
      2.0.0-dev.17: `generic-return`; refunds by invoice id, else by purchase total and payee)
- [x] Move return detail reading (deadline, drop-off, cost) from the server into the rules/providers
      (`EmailParseResult.return`, rules `src/mail/returns.ts`)
- [x] Amazon "Import history" verified live: the 2026-12-01 run finished, 419 orders back to 2019
- [x] Amazon return windows verified live 2026-12-08: the server gets Amazon's MOBILE pages (iPhone
      User-Agent), whose list has no deadline or total; providers 1.0.23 reads the mobile
      order-details page (up to 10 recent orders per run, each once). First run: 7 orders got
      `return_until`, 8 a total, no unknown shapes. Follow-ups (Fable, for the owner to confirm):
      a details captcha pauses the connection, a refused sign-in there fails the run, the list's
      per-item window parsing goes; the mobile list's paging is unverified
- [x] Re-read old emails on demand so past returns appear: the inbox job "Read old emails again"
      (`docs/connection-actions-and-jobs.md` §8)
- [x] PayPal refund emails name no order number (rule `return-paypal`): match them to orders by
      amount and payee, or have the rules extract the shop's reference (both)
- [x] Order emails whose shipping part has a tracking number but no carrier the rules detect are
      filed under the first fallback service (dropped without one)

## 5. New connections (from the email backup inventory)

- [x] Berrybase, sertronics.shop: email rules (orders, shipping, delivery; sertronics.shop is
      BerryBase's sender). Its credit notes ("Gutschrift GU-…") carry no order number in the
      text (PDF only), so they cannot be filed
- [ ] Banggood: needs sample emails before rules can be written. Searched both live mailboxes
      again 2026-12-08: newsletters, a 2023 sign-up and cart reminders only, no order was ever
      placed. Blocked until a real Banggood order arrives
- [x] Fallback services on a private network: per-connection opt-in "Allow an address on your
      own network" (universal lookup; manifest `private_network_opt_in`)
- [x] Unkeyed fingerprints of Home Assistant import markers: migration 0032 turns them into
      adopted markers (they cannot be re-keyed without the HA credentials); the fallback is gone

## 6. Home Assistant integration (open-parcels-ha)

- [x] Source actions as buttons/services once the server has them (HA integration 0.9.0)
- [x] HA-032 (fixed in open-parcels-ha 966da56, released with 0.5.0)
- [x] Buttons for the inbox's "Read old emails again" (HA integration 0.12.0)

## 7. Home Assistant app (open-parcels-ha-apps)

- [x] AP-017: runs as non-root (`1711583`), tested 2026-12-03 on the owner's Home Assistant
- [x] The app is bumped with every server release (`op-publish.sh` with a version tag)

## 8. Browser extension (open-parcels-extension)

- [x] Server follow-ups of extension 0.2.0: `docs/extension-protocol.md` (bridge only on sites
      enabled from the toolbar; enable + per-request approval with Allow once / Always allow /
      Deny and a 10-minute cool-down after Deny; cancel reasons `busy` and `error`; main-frame
      watching, results only to the requesting origin; stored state = approval choices, refused
      hosts, storage.session)
- [ ] Signed releases; store publishing (walk the owner through it)

## 9. Website and org profile

- [x] Remaining WS and GH low findings (fresh review 2026-12-09: WS-017…WS-024, GH-015…GH-017 fixed;
      open for the owner: GH-018 repo diagram without providers/registry, WS-023 image size shown
      as the compressed download)

## 10. Owner actions

- [ ] Hermes password once in the Hermes connection
- [ ] DHL API key (approved?) into the DHL connection

## 11. After everything above: split, clients, Android app (decision record 0004)

- [ ] Rename `open-parcels` → `open-parcels-server` and every reference; split repositories: `open-parcels-web` (own image + static zip),
      Compose file for both, all-in-one image stays the default. The `Dockerfile` label
      `org.opencontainers.image.source` must follow the rename to `open-parcels-server`
- [ ] Unraid: all-in-one template (default) plus server-only and web-only templates; Compose
      Manager Plus documented (Unraid has no native Compose)
- [ ] Website "Install" chooser: all-in-one (Docker / Unraid / Home Assistant), server only, web
      only, apps, libraries
- [ ] Client libraries from the released OpenAPI: `open-parcels-client-typescript`, `-python`,
      `-csharp` (+ SSE helper), published to npm, PyPI, NuGet
- [ ] Native Android app `open-parcels-android` (Kotlin, Compose, Room offline copy, WorkManager
      sync, UnifiedPush via ntfy.sh by default with no personal data in pushes); GitHub Releases +
      Obtainium, F-Droid, IzzyOnDroid, Accrescent (no Google Play)
