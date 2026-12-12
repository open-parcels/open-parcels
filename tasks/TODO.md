# To do

Everything that still has to happen before open-parcels is production-ready for thousands of
users, open items only, most important first. Move an item to `WIP.md` when starting it and to
`DONE.md` (with the commit) when it is shipped. Every deploy that fixes a bug also ships at least
one item from here (owner 2026-12-12). The web UI and the apps keep feature parity; only layout
and styling may differ (owner 2026-12-12). Ids refer to the audits (`OP-` server, `RU-` rules,
`HA-` Home Assistant integration, `AP-` Home Assistant app, `EX-` extension, `WS-` website, `GH-`
org profile).

## 1. Next up (no owner input needed)

- [ ] Check digits in tracking-number detection for the big carriers (owner agreed 2026-12-10,
      after the placeholder filter in rules 2.0.0-dev.22): UPU S10 (mod 11), UPS `1Z` (mod 10),
      USPS IMpb (mod 10), DHL Express 10 digits (mod 7), FedEx 12/15 digits, DPD and GLS where
      their formats carry one; in `open-parcels-rules` and its Python twin, with real-shaped test
      numbers, then a rules release and the server pin
- [ ] Amazon history paging: Amazon ignored `startIndex` 8 times in the 2026-12-10 import, so
      years stopped early there; find the mobile list's real paging (a page token?) before the
      next import
- [ ] Flaky web test under load: `orders.test.tsx` "loads further pages of orders from the
      server on request" ran into its 5 s timeout (5.2 s) in the gate on 2026-12-12 and passed
      on the next run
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
