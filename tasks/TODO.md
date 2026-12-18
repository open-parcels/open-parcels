# To do

Everything that still has to happen before open-parcels is production-ready for thousands of
users, open items only, most important first. Move an item to `WIP.md` when starting it and to
`DONE.md` (with the commit) when it is shipped. Every deploy that fixes a bug also ships at least
one item from here (owner 2026-12-12). The web UI and the apps keep feature parity; only layout
and styling may differ (owner 2026-12-12). Ids refer to the audits (`OP-` server, `RU-` rules,
`HA-` Home Assistant integration, `AP-` Home Assistant app, `EX-` extension, `WS-` website, `GH-`
org profile).

## 1. Next up (no owner input needed)

- [x] DHL live tracking with the account: live 2026-12-18 12:22 (providers 1.0.45, verified on a real parcel: en route, "more than 10 stops", exact courier position). Was: (owner 2026-12-18, first: "make dhl soon", DPD later): the public
      dhl.de tracking answer (`/int-verfolgen/data/search?piececode=…`) carries
      `sendungsdetails.liveTracking` {state ok|reduced|finished, authorized, countdown,
      tourCoords, destinationCoords}; the van and stop count are only sent once `authorized`
      (signed in, or the recipient's postcode). Set `live` on DHL snapshots and read it through the
      existing live service (as Amazon); manifest `live: true`. Postcode/auth mechanism being
      captured from the owner's browser on 2026-12-18 (parcel 00340434515865846743 out for delivery).
      Built as providers 5419307 (amended, unpushed): account snapshots carry a live target,
      readLive asks the signed-in `/search` for one parcel; buckets CD10..CD50 read as "more than
      N". Next: gate, providers 1.0.44 (sign, release), update the live server, run the account.
- [ ] DHL live tracking without an account (owner 2026-12-18: "work with and without an
      account"): the public page unlocks it with the recipient's postcode
      (`POST /int-verfolgen/data/shipment` {piececode, zip, international}); plain requests get
      406, the browser's exact request is being captured. The stop count is bucketed
      ("Noch etwas mehr als 30 Zustellstopps", `countdownTextKey` CD50…CD01): show it as "more
      than N" above 10. Postcode source DECIDED (owner 2026-12-18): Home's postcode
      from the server settings, through the existing `home_postcode` manifest permission.
      Captured 2026-12-18 (owner's LibreWolf, needs canvas/WebGL on): one POST unlocks the
      cookie session (`verfolgenSL`/`verfolgenCsrfToken`); later `/search` calls (refresh with
      `cid=livetracking`, or a reload) carry `authorized: true` without the postcode. Akamai Bot
      Manager cookies (`_abck`, `bm_sz`) are likely why plain requests get 406. Fields seen:
      countdownTextKey, distance, timeframe {from,to}, tourCoords, destinationCoords, deliveryType;
      no `countdown` when far away. The map only loads tiles; the position comes from `/search`.
- [ ] DHL/Deutsche Post app research (owner 2026-12-18): the DHL Paket app APK (de.dhl.paket
      11.0.0.158) was pulled from the owner's phone on 2026-12-18 (`ssh phone-root`, root `cp` into
      Termux home, then scp; rish over a pty corrupts binaries) to
      /mnt/tertiary_cache/t3/dhl-app/apk; a subagent is decompiling it (notes in
      /mnt/tertiary_cache/t3/dhl-app/progress.md; the owner allows full NAS resources for it).
      Result (2026-12-18, decompiled to /mnt/tertiary_cache/t3/dhl-app/src): the app is a WebView
      around the same dhl.de tracking page; no app-only tracking API, no native live tracking, no
      bot-protection SDK. Signed in, it sets the `dhla0` (CIAM access token) and `dhlcs` cookies on
      www.dhl.de; the page then gets account-level data. So: the account route we use is the
      app's route too; without an account the postcode unlock needs a browser-like session
      (Akamai cookies). Native APIs (push, device registration, Packstation list) are not for
      tracking. Owner asked to look
      at the app's data partition too; not done (it holds login tokens). The owner offers their
      DHL account for tests of account-bound parcels (ask through a secret card, never chat).
- [~] Account first, no-account always as fallback, for every provider (owner 2026-12-18): an
      account connection finds which parcels belong to the account and tracks them first; every
      such parcel is also linked to its carrier's no-account tracking, so it is still tracked
      when the account path breaks (signed out, refused, changed page). Check that relinking links
      account parcels to tracking sources, that a failing account source lets the tracking
      source's answer stand, and that live tracking falls back the same way (DHL: account, else
      Home's postcode via `home_postcode`). Add a test per path.
      Done 2026-12-18 (de47b5e, live): F1/F3/F4/F10 (account parcels get tracking links, delete
      relinks, removals judged by listings). Open: F5 live fallback, F6/F7 providers without a
      working no-account path, F8 stale side fields, F9 lead order
      (/mnt/tertiary_cache/t3/audit-account-fallback/report.md).
- [ ] Tests that pick "the first connection" row (about ten files, e.g. engine, mail, api): with
      account parcels now also linked to tracking they can pick the wrong one at random (one hit in
      geo/resolver, fixed 402e7c3). Make each select the connection it means.
- [~] "more than N stops" in Home Assistant and Android: HA 0.15.1 released (2026-12-18), Android
      committed (740ffb7), ships with the Android release.
- [ ] DHL live follow-ups from the delivery watch (2026-12-18, report in the PC thread and
      ~/dhl-watch-progress.md on the PC): next release carries 3f… "delivery that removes the map
      reads as delivered" (providers, committed, unreleased). Open ideas: `distance` = remaining
      stops / ~30 as an estimate while only CD10 is given; "delivered to recipient" from
      zustellung.empfaenger/zugestelltAnEmpfaenger; a stalled courier (same tourCoords for 20+ min)
      has no flag; DHL never sends CD01/countdown 0, so "next stop" rarely shows.
- [ ] DPD live tracking (Predict map + stops), after DHL.
- [ ] PayPal provider (owner 2026-12-18, later): today `paypal` is email rules only (no
      connection); PayPal's own order/shipment tracking as an account provider.

- [ ] Timing regression tracker (owner 2026-12-17): every gate appends its timings (gate steps,
      per-test-file durations, a seeded ~5,000-parcel server response/start-up/mail-parse bench,
      and the rules, Android and providers builds) to `tasks/perf/history.jsonl` in the repo;
      compared with the median of the last 5 comparable runs (same machine, similar load), a
      warning (not a failure) above +20 % and +2 s; an accepted slowdown is recorded with a reason
      and becomes the baseline. Builds on hyperfine JSON, vitest's JSON reporter, autocannon.
      When every gate records timings and each has run at least once: report all numbers to the
      owner with outliers marked (owner 2026-12-17).
- [ ] Duplicate-code warning in every gate (owner 2026-12-17): jscpd, 5 lines / 50 tokens,
      warn-only; each duplicated block listed with both places and "could this be a shared
      function?"; existing duplicates recorded once as a baseline so only new ones warn.
- [ ] More gate checks (owner 2026-12-17, "all"), each warn-only with a baseline first, failing
      once the baseline is cleaned:
      - every repo: gitleaks, typos, lychee, editorconfig-checker, jscpd
      - open-parcels: npm audit + osv-scanner, madge, dependency-cruiser layer rules, Stryker
        (weekly, mail/scheduler/sync), size-limit, Lighthouse CI/axe, sqlfluff, hadolint,
        shellcheck, trivy image scan
      - rules: knip, regex backtracking check (recheck/safe-regex2) over all patterns, ruff +
        mypy for the Python port
      - providers: its own gate (AU-3-3), regex check over email-rules.json, manifest host check
      - providers-nc: ESLint, prettier, knip, licence check (AU-9-2)
      - extension: prettier, knip
      - ha: hassfest + HACS validation locally, pytest with coverage in the gate, bandit
      - ha-apps: hadolint, shellcheck, yamllint + config.yaml schema
      - android: detekt, ktlint/ktfmt, OWASP dependency-check, dependency analysis plugin
      - registry + website: schema check before signing (AU-8-4), html-validate, lychee
- [ ] AU-6-9 (owner 2026-12-18): a cheap "current sync cursor" endpoint on the server; the Home
      Assistant integration then loads once at start and follows `/api/v1/sync` changes only,
      instead of a full reload every 30 minutes
- [ ] Rest of the audit findings in `tasks/audit-2026-12-17.md` (batch 1 and the "fix first"
      list shipped; see `WIP.md` for what is being fixed now). Owner decisions so far: AU-3-1 /
      AU-9-1 skip a number's own odd answer, stop on sign-in, rate limit, captcha, network; AU-9-2
      providers-nc stays unpublished

- [ ] Decision record 0008, the open rest (matching, asking, ticks, backoff and the lead shipped
      2026-12-12/13): the per-provider queue with the manifest's `limits` (record §7)
- [ ] Thousands of installed providers (the noncommercial port of universal-parcel-scraper's
      ~3200 carriers, local repo `/mnt/tertiary_cache/t3/repos/open-parcels-providers-nc`, its
      `docs/install.md`): one shared sandbox per installed repository instead of one process per
      provider; bulk install and a higher item limit than `MAX_ITEMS` 250; shared code between
      bundles (core, cheerio, luxon repeat in each, ~1.1 MB × 3200); pass a 429's body to the
      provider when it asks (DSV's puzzle); and under 0008 a broad number must not wake hundreds
      of providers (rank and cap who is asked). Licensing of that repo (PolyForm NC code, AGPL
      catalog data): stays private and unpublished (owner 2026-12-17, AU-9-2)
- [ ] After the tracking rewrite: new carrier providers. First the carriers of the owner's
      parcels that matched no carrier (or only a lookup service), then the big EU ones missing
      (Asendia, Chronopost, Correos Express, Allegro One), then a full comparison with
      universal-parcel-scraper's carrier list (1000+, aliases and courier codes included) for a
      ranked shortlist. Candidates seen 2026-12-12 by name only: Australia Post, CouriersPlease,
      CDEK, CJ Logistics, Coupang, Andreani, Chilexpress, Coordinadora, 99minutos, Aras Kargo,
      Amazon Logistics outside DE (`amazon` owns `DE` + 10 digits through the account; its public
      tracker does not serve them, so a DE number not in the owner's orders is only seen by lookup
      services)
- [ ] Own `checkTrackingNumber` for ACS, Geniki and Vinted Go, so shared digit-only shapes stop
      reaching them: needs real numbers first. The mod-7 / Luhn named here before had no source
      (2026-12-14: not in the shared rules, universal-parcel-scraper only checks ACS as ten
      digits); a wrong check hides real parcels. ACS's "found" on a DHL number was its Greek
      not-found answer (fixed in providers 1.0.41)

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
