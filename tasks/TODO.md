# To do

Everything that still has to happen before open-parcels is production-ready for thousands of
users, open items only, most important first. Move an item to `WIP.md` when starting it and to
`DONE.md` (with the commit) when it is shipped. Every deploy that fixes a bug also ships at least
one item from here (owner 2026-12-12). The web UI and the apps keep feature parity; only layout
and styling may differ (owner 2026-12-12). Ids refer to the audits (`OP-` server, `RU-` rules,
`HA-` Home Assistant integration, `AP-` Home Assistant app, `EX-` extension, `WS-` website, `GH-`
org profile).

## 1. Next up (no owner input needed)

- [ ] Tracking rewrite, decision record 0008 (in progress on `feat/accepts-0008`): ask every
      provider whose `accepts` matches, merge with the carrier leading, per-parcel source
      checkbox, per-provider queue and backoff, no carrier picker (web and app)
- [ ] Number normalisation also drops dashes, dots and slashes (patterns are written without
      them; SPS, scraper ports)
- [ ] Thousands of installed providers (the noncommercial port of universal-parcel-scraper's
      ~3200 carriers, local repo `/workspace/work/open-parcels-providers-nc`, its
      `docs/install.md`): one shared sandbox per installed repository instead of one process per
      provider; bulk install and a higher item limit than `MAX_ITEMS` 250; shared code between
      bundles (core, cheerio, luxon repeat in each, ~1.1 MB × 3200); pass a 429's body to the
      provider when it asks (DSV's puzzle); and under 0008 a broad number must not wake hundreds
      of providers (rank and cap who is asked). Licensing of that repo (PolyForm NC code, AGPL
      catalog data) stays private and unpublished until the owner decides
- [ ] After the tracking rewrite: new carrier providers. First the carriers of the owner's
      parcels that matched no carrier (or only a lookup service), then the big EU ones missing
      (Asendia, Chronopost, Correos Express, Allegro One), then a full comparison with
      universal-parcel-scraper's carrier list (1000+, aliases and courier codes included) for a
      ranked shortlist. Candidates seen 2026-12-12 by name only: Australia Post, CouriersPlease,
      CDEK, CJ Logistics, Coupang, Andreani, Chilexpress, Coordinadora, 99minutos, Aras Kargo,
      Amazon Logistics outside DE (`amazon` owns `DE` + 10 digits through the account; its public
      tracker does not serve them, so a DE number not in the owner's orders is only seen by lookup
      services)
- [ ] Own `checkTrackingNumber` for ACS and Geniki (mod-7) and Vinted Go (Luhn), so shared
      digit-only shapes stop reaching them; Slovak Parcel Service must strip dashes before
      sending (its `accepts` takes the dashed form)

- [ ] Amazon history paging: Amazon ignored `startIndex` 8 times in the 2026-12-10 import, so
      years stopped early there; find the mobile list's real paging (a page token?) before the
      next import
- [ ] Android app parity gaps (`open-parcels-android/docs/parity.md`, the ❌ rows that are not a
      deliberate phone decision): overlay map layers (borders & labels), the animated route and
      vehicle icons of the web's maps, which providers read the inbox
- [ ] Android app: first signed GitHub release (APK + Obtainium), so the README's install
      section is true; then the store listings (see §2)
- [ ] OP-093: record one real answer per carrier (BRT history with `eventDateAndTimeZoneId`,
      GOFO's European routes, CTT, CTT Express, GLS DE/NA, Better Trucks, Poste Italiane, Pošta
      Slovenije, Posten Bring, Nova Post), decide the zone and write the evidence into the comment
- [ ] Split `open-parcels-rules`, rest (`docs/rules-split.md`): status tables, keys and carrier
      entries (P5); declarative providers from other repositories
- [ ] Provider logos: only where a carrier's terms clearly permit it, with the source recorded
      (USPS, UPS, Canada Post, FedEx and DHL checked 2026-11-29: none does); keep checking the
      others

- [ ] Uploaded provider with `"user_agent": true` crashes the sandbox at install ("The sandbox
      ended before it was ready") instead of a clear refusal (seen 2026-12-12 with the private
      parcelsapp_app/pkge uploads); find out why and say what is wrong
- [ ] Links made before `amazon` owned `DE` + 10 digits (Colis Privé, Aramex, Budbee, GoBolt on
      such parcels) stay linked, unranked; drop unanswered look-alike links on relink
- [ ] Fallback order for providers it does not name (uploaded ones such as the owner's private
      parcelsapp_app and pkge) is last, after 17TRACK: let the user order fallback services

## 2. Needs the owner

- [ ] Confirm the decisions Fable made while the owner slept (2026-12-08): published everything
      except Deutsche Post; wider status matching kept (table decides) with per-carrier scope and
      pinning tests; Purolator: only `DEL` on a package or shipment means delivered (9000/9500
      stay delivered events); DHL Iberia and GLS tables left as they are; an order's return
      deadline is its earliest item's; a failed details page is reported, not fatal, and Import
      history reads no details pages; private vulnerability reporting on, no personal email in
      SECURITY.md
- [ ] Declarative providers, decide: eBay (its own mail and member relays share domains), MMOGA
      and Rasppishop (all their mail fails DKIM/DMARC), logos for the 19 shops; the HTML-only mail
      wrap at 80 columns cuts item titles
- [ ] Carrier themes: review against the real carrier sites in the owner's browser
- [ ] Hermes password once in the Hermes connection; DHL API key (approved?) into the DHL
      connection
- [ ] Make a second registry key and keep it offline; its public half then ships here
- [ ] Store publishing, walked through with the owner: Android app (F-Droid, IzzyOnDroid,
      Accrescent; no Google Play) and the browser extension (signed releases, stores)
- [ ] Website and org profile, owner's call: GH-018 (repo diagram without providers/registry),
      WS-023 (image size shown as the compressed download)
- [ ] Manual checks only a person can do:
  - accessibility by hand in a real browser: Tab order through the top bar, each page and dialog
    (initial focus, focus kept inside modal dialogs), the edit and job input dialogs, the map and
    calendar by keyboard, the connection picker's search and the sign-in steps; a screen-reader
    pass (NVDA/Orca) of live updates (live badge, toasts, "Show more") and the sign-in steps
  - on a real phone: the parcels table, the split map/list pages and the map controls, the
    calendar's week/day views, the sign-in dialog's steps, the Settings place picker, Safari's
    dialog height (`100dvh`), the connection picker (full-height dialog via `:has(.picker)`)
  - the Backups card on Settings while signed in as admin
- [ ] Banggood email rules: blocked until a real Banggood order arrives (2026-12-08: only
      newsletters, a sign-up and cart reminders in both mailboxes)
- [ ] Backlog, only when the owner asks (2026-12-14: "I might want it later", fine with how it
      works now): 0008 merge rule. Status, delivered and expected date follow the first source
      that reports a change; status never goes backwards automatically (only by hand), so
      Delivered stays Delivered; a source reporting a different expected day changes it. Also
      goes into decision record 0008 then

## 3. After everything above: split and clients (decision record 0004)

- [ ] Rename `open-parcels` → `open-parcels-server` and every reference (the `Dockerfile` label
      `org.opencontainers.image.source` too); split off `open-parcels-web` (own image + static
      zip), a Compose file for both, the all-in-one image stays the default
- [ ] Unraid: all-in-one template (default) plus server-only and web-only templates; Compose
      Manager Plus documented (Unraid has no native Compose)
- [ ] Website "Install" chooser: all-in-one (Docker / Unraid / Home Assistant), server only, web
      only, apps, libraries
- [ ] Client libraries from the released OpenAPI: `open-parcels-client-typescript`, `-python`,
      `-csharp` (+ SSE helper), published to npm, PyPI, NuGet
