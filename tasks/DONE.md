# Done

Shipped work, newest first, with the commit that shipped it.

## 2027-01-02

- Public release: server `08e5e8d`, HA app 2.0.0.14, providers 1.0.51, Android 0.5.0 (looked at on the
  owner's tablet). Audited by Fable, twice
- Providers switched off (#33), sounds muted (#44), PostNL without an account (#43, pull request by
  Molier), urgent numbers first; replies posted on the fixed issues

## 2027-01-01

- Public release: server `d21b0ab`, HA app 2.0.0.13, providers 1.0.50. Audited by Fable (ten findings
  and one on the fixes, all fixed or answered)
- Bugs from GitHub: #27 inbox form without sign-in, #29 silent source says why (DPD itself still
  blocks public tracking), #30 in-store Amazon purchases (English), #34 USPS mail sender, #35 USPS
  password round (USPS may still answer 403), #39 and #40 17TRACK, #42 repeated returns
- Push pings are sent again after a failure; the log names the reason
- Account first: F8 (pickup point) and F9 (a working account before tracking). F5 (live fallback)
  waits for a provider that reads live without an account
- mailparser, glob, minimatch updated (Dependabot)
- Duplicate-code warning in the gates of rules, extension, HA and providers, and a baseline for
  Android (`~/scripts/op-duplicates.py`, a baseline per repository)

## 2026-12-29

- Lookup preview: "Check first" in "Track a parcel" (`5a7d316`, AU-2-22, the last audit finding);
  deployed `65afdbf`
- The calendar reads only the parcels' states to leave out archived orders (`eab3eaf`); deployed
  `65afdbf`

## 2026-12-28

- Link previews are a setting, off by default (`6e43ad5`, owner 2026-12-28); on for the owner's server
- Shipped order lines fold into their shipment although lookup services were asked about them
  (`43359ab`)
- Public release of `192c88c`: Docker Hub and GHCR, HA app 2.0.0.12, HA integration 0.16.0

## 2026-12-27

- Audit, the rest (deployed `e478de7`): legacy code out of mail, consumers, jobs, installs and the
  HA import (AU-1-77, 87, 94, 100; migrations 0061, 0062); the scheduler looks on while runs go
  (AU-1-76); shared predictor build (AU-1-83); imports hold the write lock (AU-1-85); raw payloads
  scrubbed by key words (AU-3-11, 0063); `GET /sync/cursor` (AU-6-9)
- Link previews for chat apps on parcel and order pages (`ad2f38d`)
- La Poste DESBAL reads as delivered (rules 2.0.0-dev.29, contributor PR #6)
- Android 0.4.0 released on GitHub and in the owner's F-Droid repository; the website lists the app

## 2026-12-17

- Audit fixes, batch 1 (deployed `ba64f36`): secrets saved in the UI are logged as set/unset only
  (`c341346`, AU-1-6); a guest cannot crash the server through prototype capability names
  (`ba7cfe0`, AU-1-5); official providers stay registered while their sandbox restarts (`adadb1c`,
  AU-1-4); the scheduler claims a connection when queued and re-checks it before running
  (`6bdf331`, AU-1-3); a dropped inbox connection stops its timer and late syncs (`8820216`,
  `15f5f61`, AU-1-2); shutdown ends within seconds: streams closed, bounded grace for runs, every
  step runs, an 8 s deadline (`08f6b6b`, AU-1-10; Home Assistant app `timeout: 20`, ha-apps
  `46b1e01`, AU-6-1); the last good signed registry index is saved, a failed read retried within
  minutes, an older index refused, non-official installs wait for a blocklist (`4dcd9f1`, AU-8-1,
  AU-1-38); a quiet first inbox sync no longer reads the whole folder later (`823e037`, AU-1-1);
  connection state flips no longer resend all its data to clients (`e85a3b9`, migration 0055,
  AU-1-7); shared rules 2.0.0-dev.25 bound every mail part before any pattern runs (rules
  `3358adf`, `81f7786`; server `f3f2ed7`, `15f5f61`; AU-4-1, AU-4-2)
- Registry `build-index` checks every entry against the server's schema before signing and warns
  before expiry (registry `f5d6ef7`, `3afd472`, AU-8-4, AU-8-5); the website names the GitHub
  traffic and how to switch it off (website `1b61701`, AU-8-6)
- Inboxes keep their connection (a first drop reconnects quietly), no FedEx connection without a
  key, the Data page no longer stalls the server (`20ee750`); providers 1.0.42: universal_lookup's
  German "no details" filler is no status, 17TRACK warns once per quota answer (providers `2101319`)
- The delivered list opens with the latest delivery first (`256660e`)
- Full read-only audit of every open-parcels repository, nine chunks in sequence (Fable low for
  1–6, Opus medium for 7–9 after Fable credit ran out): 189 findings in
  `tasks/audit-2026-12-17.md`; fixes tracked in `TODO.md`

## 2026-12-13 and 2026-12-14

- Sources (decision record 0008, follow-ups): one parcel per number, no status taken back, safe
  relinks (`01676d7`); each source named by its connection's label (`323cdc9`); relinks on
  provider changes, no automatic connection for postcode carriers without Home's postcode
  (`d33dbaa`); forced lookups, "ask now" per source, admin lookups, placeholder answers
  (`3c28776`); look-alike links that never found the parcel are dropped, numbers lose separators
  (`ca24d6b`); the owner orders the lookup services and settings show them in that order
  (`904a422`)

## 2026-12-12

- Tracking rewrite, decision record 0008 (merged from `feat/accepts-0008`): providers declare the
  numbers they accept and the core matches them (`1ee6fa8`, `9a87aa3`); every accepting provider
  is asked, per-source ticks and backoff, the carrier leads (`4c725ba`); the web shows parcel
  sources with a tick each and scan sources in the timeline, no carrier picker (`0a7f3f2`);
  changelog, glossary and record status (`b14ef2d`)
- The server says how a parcel travels (`716210d`); Universal Parcel Scraper and Parcels
  (parcelsapp) as lookup services (`6a279e9`, `8f7dac3`); a long timeline folds (`b25000c`)
- Maps (web `638b399`…`14d4093`, Android `d57be18`…`1626cf9`): finer zoom with a magnifier
  slider and half steps, fullscreen on the web too; the slider opens on demand and no longer pans
  the map; CARTO styles end at 18 (their free key refuses 19/20, which left the map blank) and
  every map zooms one level past a style's deepest tiles; the app decodes tiles at 256 px and
  stops above levels a tile server refuses; route lines march at one speed at every size and stop
  for "reduce motion"; dots are easy to hit (the line took their clicks); "Recenter on every
  update" in the layer menu (per browser) and on the app's Live map (per device); the app's map
  keeps its view when the courier moves
- Speeds and distances, worked out by the server (`16f78c0`, `5eab4fa`, `99c8cc6`, `14d4093`):
  the courier's speed (`live.speed_kmh`, also in `parcel.live_position`), the distance between
  scans, the trip so far with its average, `home_km` on every location, scan and track point and
  `speed_kmh` on every scan and track point; every map popup shows when, how fast and how far
  from home; the web UI no longer measures distances
- Android app: live event stream while on screen (`07c2688`); themes colour the whole app from
  their tokens, with corners and bundled fonts (`9c3399d`); distance from home and tappable map
  points (`af572c8`, `1626cf9`)
- Check digits: already in the rules for every format with a published algorithm (UPU S10,
  UPS, USPS, FedEx, DHL Express, DHL Paket NVE/SSCC and 12-digit, DPD's check character, …);
  all 15 real DHL NVE numbers in the owner's data pass. The seven formats without one (Amazon DE,
  Deutsche Post Matrixcode, DHL JJD, DPD without check character, GLS 11, Hermes 20, PostNL 3S)
  have no published algorithm, and the data holds too few real numbers to prove one, so they
  stay unchecked rather than risk dropping real parcels
- Flaky `orders.test.tsx` "loads further pages": 200 cards rendered twice ran past 5 s under the
  gate's load; that test gets 15 s
- Task files sorted: `TODO.md` holds open items only, most important first; finished items moved
  out of it (their shipping is recorded in the entries below)

## 2026-12-10 and 2026-12-11

- Parcel page shows the pictures of the order's other items (`3549e40`); shared rules
  2.0.0-dev.22 (placeholder tracking numbers ignored); renames and unarchives announce a parcel
  update, so push pings follow (`a6d94bd`); providers 1.0.33
- Android app: sign in with an API token (`2442c13`); map and timeline side by side on wide
  screens, fullscreen maps, README with tablet and phone screenshots (`94cdb05`)

## 2026-12-10

- Footer below the page, Live Map too (`86f6621`, `5f85fba`); declarative providers: 19 shops as
  data-only providers (providers 1.0.32, rules 2.0.0-dev.21, `f284474`); all published as `5f85fba`
- Providers 1.0.31: USPS filters beside the search; Geniki, Speedee, Matkahuolto, NZ Post labels
- Amazon "Import history" run on the owner's request (2026-12-10): 385 orders (was 80); paging
  works, but Amazon ignored `startIndex` 8 times (`history_index_ignored`), so some years may be
  incomplete
- Gate runs on the owner's PC in a node:26 container (Docker on demand, budget-capped, ~6–13 min
  instead of ~45 on the NAS); NAS heavy jobs share `nas-heavy`

## 2026-12-09

- Website WS-017…WS-024 (`acbc85d`, `7590fde`, `950071a`), org profile GH-015…GH-017 (`2905a91`,
  `e39d12e`)
- Audit OP-110 to OP-114: kit helpers (oauthToken/BoundSession, trackEach/trackBatches, readTables
  options, readObject/mergeSnapshots, dates/weights, postcodeSchema) in 57 providers, migration 0051
  (`b7893f9`, providers 1.0.30 `60acceb…`), published
- Core-only image (decision 0007): no providers or themes in the image; a fresh server installs the
  official set (177 items in 38 s, 5 at a time, with progress); upgrade keeps installs
  (`starter.json` → `official-set.json`); flaky Menu test fixed (`258241b`, `318488d`), published
- Amazon: history import pages every year, old orders delivered after 90 days, details captcha
  pauses, refused sign-in fails (providers 1.0.29, migration 0050: 404 of 436 orders delivered;
  `497db29`), published
- DHL & Deutsche Post as one provider `dhl_deutsche_post` (migration 0049: 17 parcels, 2 connections,
  theme switches; account stayed signed in, synced 17:15 UTC), both themes, one switch per theme,
  OP-099/OP-116; parcels without a carrier link get the rules' public tracking page; providers
  1.0.28 (`b20d838`, 1.0.27 never released), rules 2.0.0-dev.20 pushed; server `498382a`, published
- Themes section with previews, Theme/Design pickers in the footer, no "Admin" badge (`87be2b3`,
  providers 1.0.26) and its polish incl. the GLS logo (`66cbe74`), published
- Orders: one order-page layout, icon view switch, search and shop link on cards (`b1832ff`); polish
  rounds (`371b0f7`, `bf577ca`), published
- Dependabot: rules minimatch 11.0.12 and cross-spawn 7.1.2, extension cross-spawn 7.1.2 (all closed)
- Orders, second round: parcel cards in an order by label else tracking number (order view's
  parcels carry `label`), phone pencil and two-line names, muted toolbar count, "Placed" on one
  line, `?display=` in the address (`bf577ca`, NAS only, healthy)
- Orders cosmetics: parcel cards by tracking number beside the items, order number breaks at
  dashes with the pencil beside it, ↗ in the table's name cell, "Return by" on one line, cards
  headed like their table row and aligned to the top, picture placeholders, one toolbar for table
  and cards, "All orders" back to the list as it was (`371b0f7`, NAS only, healthy)
- Order page: one layout (two columns; the one-column and cards layouts and their switch removed,
  other layouts via a custom theme); orders overview: icon-only Table/Cards switch, search box and
  ↗ shop link in the cards view (`b1832ff`, NAS only, healthy)
- Orders pages: table (sortable, search, ↗ shop link) and order page layouts A/B/C (B/C removed in `b1832ff`), shop link
  from providers 1.0.25 (`ba2ee0a`), migrations 0047/0048; server `04c113c`, browser-checked on the PC,
  published
- Providers 1.0.24: filter rows on one line in DHL, Shopee Xpress, Slovenská pošta, Swiss Post,
  Ukrposhta (`216a0c3`, server `0f1b577`; released, NAS on it, all 89 providers and 87 themes updated)
- NAS instance: every installed carrier theme switched on by hand (owner 2026-12-09)
- minimatch 11.0.12, Dependabot alert 164 fixed (`d884364`, published)

## 2026-12-08

- Published (Fable's decision for the owner, who had said "you decide"): server images `latest`
  amd64 + arm64 on Docker Hub and both GHCR, HA app 2.0.0.3–2.0.0.6, providers releases
  v1.0.13–v1.0.23, HA integration releases v0.14.0–v0.14.3, `.github` fixes; the NAS runs the
  template's `latest` again. Private vulnerability reporting on all 9 repositories
- Amazon delivery photo read from `data-src` (providers 1.0.20, `f07f944`); the stand-in photo of
  parcel `7bce6031` replaced by hand from the owner's link
- Delivery column readable, hand-marked deliveries dated by `manual_at`, header "Delivery"
  (`45c96db`, migration 0046), checked in the browser
- Shopee Xpress keeps error codes out of the asked codes (OP-080/OP-119), audit tests OP-098 and
  OP-119 (providers 1.0.21, `952e3da`, `faa2d4d`)
- Amazon return deadlines and order totals from the MOBILE order-details page (the server gets
  only mobile pages): providers 1.0.22 → 1.0.23 (`5172d31`); first live run filled 7 deadlines and
  8 totals; an order gets its earliest item's deadline
- Load test of live: 192–203 MiB of 512 under 30 × 12 parallel requests
- Theme installs owned by the wrong user since a hand refresh on 2026-12-06 (updates failed with
  EACCES): ownership fixed

- Audit items OP-098 and OP-119 tested: myDPD stops when the session ends mid-run, Mój DHL
  says when its observed list is missing, the OP-087 tests pin the provider's own settings error,
  and a parcel no run asked about is never archived (OP-080); providers branch
  `test/audit-098-119`, not released
- Delivery column shows when a delivered parcel arrived and sorts by it (index
  `parcels_delivery_desc`, migration 0045); a sync that sees a parcel unchanged no longer moves
  "Last change"; migration 0044 drops Amazon's grey-pixel placeholder kept as a delivery photo
  (`5f88f3b`, on the NAS, not published)

## 2026-12-03 – 2026-12-06 (on the NAS, not published; owner looks first)

- Email routing follow-ups, 87 carrier themes and briefs, installed code in sandboxes, provider
  kit, return reminder, orders↔parcels many-to-many (0039) (`114f411`)
- HA sidebar panel through the integration proxy, admins auto-signed-in (`87e7147`, integration
  0.14.0–0.14.3); real client address via `OPENPARCELS_TRUST_PROXY` (`17be0c9`)
- Server-side live tracking every 30 s while out for delivery, stopped after 8 h; status changes
  as timeline entries (`792c383`, `17be0c9`)
- Provider split: carrier themes (`a1886d8`) and providers (`e74c1bd`) as verified installs in
  `/data`; never-downgrade guard (`7af34f2`)
- German header overlap fixed in all themes (`16644f7`, providers 1.0.14); Tailscale admin
  section (`0a732b7`); menu clipping (`e6f9993`) and menu redesign (`af0c194`); API docs page,
  Scalar (`e108cf3`); per-provider "Enable theme" switch, migration 0043 (`02d096b`)
- Memory: heap a third of the limit, bash health check, sandbox stops after 10 min idle, limit
  512 MiB (`7b6a848`); width audit, 90/90 pages (`5fa7655`, providers 1.0.19)

## 2026-12-02

Owner requests of 2026-12-02 (`4d5b4cc`):

- Timeline (was "Tracking history"): order placed and status changes first, then scans, courier-map
  updates ("2 stops away", with the courier's position, owner's decision) and returns and refunds,
  oldest first; kept in `timeline_entries` (migration 0035)
- "Usually arrives": learned from earlier parcels' times from the same step to delivery: by the
  courier's distance from home and stops left, by place (one depot takes longer than another,
  owner), then by step for the carrier and all carriers; its own box when far from the expected date
- One picture per parcel and order drawn by the server from its items' pictures (3 = two on top,
  one across the bottom) in place of the "AMA" monogram everywhere; `GET /api/v1/orders/{id}/picture`
- Carrier lookup "waiting for the carrier, not asked yet" on Amazon parcels: listed by the carrier's
  own shop now counts as found
- Parcel page: empty details hidden; fits the window also with the reader-password notice; long
  titles smaller, "Mark delivered" and the status on their own line

## 2026-11-28

- Release 2.0.0 (`ea86927`, tag `2.0.0`): images `2.0.0`, `2.0`, `latest` (and `dev`) for amd64
  and arm64 on Docker Hub, `ghcr.io/open-parcels/open-parcels` and `ghcr.io/bluscream/open-parcels`
  (whose `latest` was version 1); GitHub release with `openapi-2.0.0.json`; HA app 2.0.0.1
  (open-parcels-ha-apps `a5fb994`); website `0d0d895`; the NAS runs `:latest` (status: 2.0.0,
  ea86927, healthy)
- TODO §2: the scale benchmark run on the Pi 4 (`docs/performance.md`, with how to repeat it
  there); peak 292 MB; four endpoints are over 200 ms p95 there (commit "docs: performance on
  the Pi")
- TODO §1: `web/src/styles.css` split per feature into 22 partials in `web/src/styles/`, imported
  from `styles.css` in the old order, so the cascade is unchanged (the partials together are the
  old file line for line); a test checks every partial is imported once (commit "refactor(web):
  styles.css per feature")

## 2026-11-26

- Owner decisions: "Provider" and "Consumer" stay English in German texts (glossary, web UI,
  server texts); without a login the API and live events name connections and consumers only by
  their provider or consumer, without labels, addresses or settings (`api/privacy.ts`); OP-108
  decided as option C plus D (proof of work disclosed in the region setting and README; with a
  DHL API key the official API answers Polish parcels and no proof of work is computed)

- TODO §2 and §2b leftovers: the Status page's database error is a code with English and German
  texts (`database.error`, was the driver's message in `database.detail`); the HA integration's
  return sensor attributes and return events word drop-off and cost in HA's language; dialogs
  tested from the keyboard and with axe while open (fixed: a dialog's header was a second banner
  landmark); the order list re-measured on the NAS (`docs/performance.md`); the arm64 image
  measured on the Pi (decision record 0004 §2); the Status page looked at in the NAS browser
  (commit: see the log, "TODO §2 leftovers")
- TODO §3: the audit's "rewrite" items OP-088 … OP-139 checked against the provider kit, with
  acceptance tests (`server/test/unit/rewrite-acceptance.test.ts`) and the map item → test →
  status in `docs/audit-rewrite-items.md`; fixed OP-089, OP-090, OP-091, OP-092, OP-094, OP-095,
  OP-096, OP-097, OP-100, OP-103, OP-104, OP-126, OP-134, OP-139, partly OP-098, OP-107, OP-117,
  OP-119; the rest is in TODO §3; OP-108's options written up for the owner (commit: see the
  log, "audit rewrite items")
- TODO §3: Amazon "Import history" job (`docs/connection-actions-and-jobs.md` §6–§7): all years
  from the orders page's time filter, page by page, paced, resumable, tracking pages only for
  recent shipments; imported history flagged (`imported_at`, migration 0030), quiet
  (`imported: true`, old deliveries archived without events, `parcel.imported`) and kept by
  retention; a cancel drops the job's request in flight; `ActionContext.wait`; provider-texts
  test covers action input fields; HA integration skips imported events (commit: see the log,
  "import history")
- TODO §3: connection actions and jobs (`docs/connection-actions-and-jobs.md`): `actions` in the
  manifest, `jobs` table (migration 0029), job service sharing the connection lock between
  pages, pauses, retries, cancel, resume, restart and the 12 h ceiling, `runAction` in the
  sandbox, API routes and `job.*` live events, web UI on the connection cards (EN/DE), demo
  "Import history"; HA integration: action buttons, job sensor, `run_action`/`cancel_job`,
  `open_parcels_job_paused`/`_finished` (commit: see the log, "jobs"). Also: in pool mode the core
  validates a finished sign-in's secret again (commit: see the log, "sandbox")
- TODO §3: provider sandbox. The built-in providers can run in one sandbox child under the Node
  permission model (`OPENPARCELS_PROVIDER_ISOLATION=pool`; default `off`, reasons in
  `docs/provider-manifest-and-sandbox.md` §2): the provider guest, brokered HTTP, session, log and
  unknown-value reports, error classes kept across, bundle entries for the child and the guest,
  start-up check of the pool and a pool start in the image build, every carrier suite run in
  both modes (commit: see the log, "sandbox")
- TODO §3: glossary pass in the other repos: HA integration `e14747d`, HA app `cfdf033`,
  extension `b13f25d`, website `1b28cf3`, org profile `6274398`; the last leftover, the
  "mail connection" docstring in the HA integration, fixed in open-parcels-ha `476acb6` and
  `63722d0`
- TODO §3: provider manifest format 1 and capabilities model
  (`docs/provider-manifest-and-sandbox.md`); every built-in provider has
  `open-parcels-provider.json`, checked against its code at start-up; `ProviderHttp` refuses
  requests and redirect hops to undeclared hosts; providers without `permissions.session` keep no
  session; the demo shop moved to its own folder (commit: see the log, "manifest")
- TODO §1: OP-060 knip in the gate (`7d02e38`), OP-053 one camelCase → snake_case mapper
  (`7125b00`), OP-138 one new-parcel row builder (`279556a`), OP-159 shared list and detail
  components, inbox forms from the server (`be31304`), OP-161 `token.used` and `health.changed`
  live events, tokens and status pages stop polling (`2dabcd3`); OP-067 twin folding moved out
  of the reconciler into `engine/twins.ts` (commit: see the log, "OP-067")
- TODO §2: the order list picks its page in SQL (`orders/list-query.ts`, status and archiving
  derived from the visible parcels in one grouped query, held to `order-lifecycle.ts` by a test
  over 300 generated orders; not stored, so it cannot drift); the web orders page loads one server
  page per "Show more" (commit: see the log, "orders")
- TODO §2b: `--target server` builds the server-only image without the web UI; `op-publish.sh
  attach-openapi <tag>` attaches `openapi-<version>.json` to an existing GitHub release (script
  outside the repository, `~/scripts/`)

## 2026-11-25

- TODO §2: upgrade path from v1 checked on a copy of a real v1 database (409 orders, 69 parcels,
  296 events imported; a repeat imports nothing; the server starts on the result); the dry run
  now works on a fresh installation; made-up v1 database in the tests (`49aeef8`)
- TODO §2: performance at 10,000 parcels / 5,000 orders: seed and measuring tools, visibility
  as one list subquery, sort index (migration 0028), "Show 200 more" in long lists, scale test;
  numbers in `docs/performance.md` (commit: see the log, "perf:")

- TODO §2: "Add a connection" picker like Home Assistant's "Add integration" (search over name,
  aliases, countries; logo or monogram, country badges; inbox and fallback services apart;
  keyboard, axe test; full height on phones; EN/DE); provider `aliases` and `logo`, logos
  served under a content-hashed path, sources in `server/logos/manifest.json` (`bf90f29`)
- TODO §2b: HA app builds the bundled server without npm/npx (open-parcels-ha-apps `95be083`,
  amd64 347 → 283 MB; no Tailscale there, the HA app never shipped it)
- TODO §2b (decision record 0004 §6): token logins (access + rotating refresh, admin/reader,
  revocable on the Tokens page; 0003 §6), `OPENPARCELS_CORS_ORIGINS`, live event stream with a
  login's access token, delta sync `GET /api/v1/sync` with trigger-kept tombstones
  (`docs/sync.md`), API v1 + server version in the OpenAPI document (`ef3c24f`); slimmer image:
  Tailscale downloaded on demand (pinned, SHA-256 checked), no npm/npx, bundled server with only
  native modules: amd64 427 → 284 MB (`4fb0498`)
- Codes instead of English texts: calendar entries without `details`, ICS feed in English or German
  (`?lang`, `Accept-Language`); connection `state_reason` + `carrier_message` (migration
  `0025-state-reasons`); scheduler `last_error` and backup errors as codes; web EN/DE texts; HA
  integration 0.8.0 in lockstep (calendar words from HA translations). Settings source `app` →
  `ha_app`; "app" alone replaced across the server, web UI and docs.
- Phone layout pass (360–480 px CSS, calendar list view on phones); real-device checks in TODO §2.
- Server texts by language: setting groups as ids with web texts per setting key; provider
  sign-in labels, step texts and form field titles (every field titled) and map layer labels and
  attributions in EN/DE by `Accept-Language`, which the web sends; calendar returns carry
  `drop_off`/`cost` (`decc545`). Accessibility: axe-core checks on every page, design token
  contrast test, darker dark accent and light ok/yellow tokens (`0f89902`)
- Server error codes with `params`; the web UI shows its own English/German text per code, the
  server's `message` stays English for scripts (`572434b`, orval enums as unions `bd19c84`);
  "Expected delivery" on the parcel page and one `formatMoney` (`e82ee97`); `install_id` in
  `GET /api/v1/status` for HA-010 (`7901b6a`); test timeouts for slow runners (`28c10e5`, `a2798ab`)
- Rules 2.0.0-dev.14 on the server: every tracking number of a plural multi-number sentence
  (`4e83baf`); backups and the backup folder private (0600/0700, existing ones fixed on start,
  `f0c9eed`); version 2.0.0-dev.20261125 with the image's commit on the Status page (`6ab1715`)
- TODO §2 internationalisation: web UI in English and German, language setting, locale formats,
  German glossary terms, lint rule against hard-coded UI text (`6290f9e`; leftovers in
  `TODO.md`)

- TODO §2 production readiness: scheduled database backups with retention, folder setting, back up
  now, `backup.finished` and the restore tool (`b5918b6`); status API and health levels, inbox
  backoff fix (`c584917`); rate-limit review of every provider with a per-host pause after 429,
  documented in `docs/third-party-services.md` (`c7819e2`); Backups card and status page
  (`7d47392`); accounts decided as one household per installation, `docs/decisions/0003-accounts.md`
- OP-079 third-party services: background place lookup opt-in with migration 0023, configurable
  Nominatim endpoint and contact (`24fe477`); tile cache headers, conditional refresh, built-in tile
  URL overrides, OSM map-issue link, EOX non-commercial label and year (`6cd2b6a`);
  `docs/third-party-services.md` (`c6c33b8`)

## 2026-11-25

- TODO §1 tests: OP-070 start-up/shutdown over broken connections (`main.ts` → `startServer`),
  IMAP client, throttle per forwarded client (`cdb1527`); OP-142 CLI tools with injected argv,
  mail interpreter details (`a8eb732`); OP-071 base path and `apiFetch` (`4f9099a`); OP-163
  `useLiveUpdates` with a fake EventSource, schema helpers, `regressions.test.tsx` split beside its
  modules (`4ee05d4`)
- Group 24 clean-ups: OP-058 (`673c02d`), OP-052 with `parcel.archived`/`order.created` now
  refreshing the UI (`a28b048`), OP-159/160/161 (`7b93639`), OP-048, OP-049, OP-053, OP-054,
  OP-056, OP-059 (unused routes removed), OP-060, OP-062, OP-138, OP-140, OP-141 (`5b3aa9c`);
  remainders in TODO §1

## 2026-11-24

- TODO §1 remainder: build, styles and tooling OP-045 (`8d58625`), OP-046 (`d5bc19c`), OP-047
  (`6f7a5ff`), OP-072 (`a37b133`), OP-076 (`b640936`), OP-077 (`1d875fa`), OP-158 (`03cb315`);
  scheduler and live tracking OP-034 (`d9f6e0d`), OP-039 and OP-031 (`a6ae9b0`), OP-030
  (`2e1c366`), OP-033 (`95dfdb3`); resolver, tiles, images, tokens OP-027, OP-028, OP-029, OP-068;
  migrations and deployment OP-025, OP-065, OP-066, OP-069, OP-136, OP-137; tests OP-162
  (`8236b21`), OP-164 (`a873065`), OP-149 (`170bb92`), OP-153 (`03134e7`), OP-073 (`7e84afe`);
  fixtures OP-014 and OP-121 (`c5b4d63`); docs OP-143, OP-015, OP-075, OP-078 (`eca0df8`)
- Migrate, don't keep legacy code (owner decision): the glossary rename's one-release aliases are
  gone (`/api/v1/sources`, `plugin`, `source_kinds`, `sources`/`source_id`, `barcode`,
  `planned_*`, `legacy_direction`, old-named live events, `positionAt`, `/sources` redirect;
  `53148a0`), Home Assistant import markers migrated (0020, `2367cbd`), rule in AGENT.md, glossary
  and changelog (`862cb55`)
- Orders from order emails (TODO §4 order emails, §5 shop emails of rules dev.11): confirmations,
  shipping and delivery notices, cancellations, refunds without a return, digital orders, PayPal
  receipts merged into the shop's order, Shopify shops by sender, `order.created`
  (`ffb09f8`, web `3ed764e`, `256e7fe`)
- Rules 2.0.0-dev.13 (email API names, released from open-parcels-rules `d0e95c7`) with order
  totals from emails (shop's total wins over PayPal's, migration 0021) and Boykisser.gg
  (`938fde4`, `ef643c1`)
- Fallback services: engine hand-over (`a730d6e`), Universal lookup (`a09a5e8`), 17TRACK with the
  user's API key (`fdb9eb4`), README, glossary and changelog (`4b8686d`)
- Glossary pass in the server repo (TODO §3 first item, with OP-044): migration 0019 (sources →
  connections, barcode → tracking_number, planned → expected, incoming/outgoing →
  receiving/sending; `e32802c`), API with the old names kept for one release (`/api/v1/sources`
  paths, `barcode`, `planned_*`, `legacy_direction`, `sources`/`plugin`/`source_kinds`, old-named
  live event twins; `cf60b56`), `expected_days` for whole-day expected deliveries (OP-044,
  `daa51ca`), code identifiers and texts (`1315582`), web UI (`457bc87`), lint boundary
  (`371c662`), README, agent notes, decision records and `CHANGELOG.md` (`c52a191`). The other
  repos' share is listed in TODO §3
- Rules 2.0.0-dev.11 on the server: order, shipping and return emails for AliExpress, PayPal
  receipts (matched by shop reference), Steam, Humble, GOG, Instant Gaming, GAMIVO, MMOGA, Eneba,
  Fanatical, eBay, Temu, MediaMarkt, Mindfactory, reichelt, Netto, Rasppishop and KSP; the new
  `order_delivered` event is ignored like every order event for now (TODO §4) (`486eac6`)
- Web correctness: route map redraws only on change (OP-149, `8eb9ab1`); settings editor, secrets
  and reader password (OP-152, `29ed45b`); sign-in loose ends, extension 0.2.0 hints for enabling
  it, `busy`/`error` reasons and the Home Assistant frame (OP-154, OP-038, `a57d551`); split orders
  and unknown currencies, sources section (OP-151, OP-157, `2f76956`); maps follow a mode change
  (OP-150, `f3095a6`); "All" orders tab, calendar asks once for the right range (OP-153,
  `db55eca`); session and live-stream recovery, Retry-After dates, live courier position (OP-073,
  OP-043, OP-041, OP-061, `fbf4bd6`)
- Home Assistant app follow-ups on the server: only the app's options are mapped (time zone,
  archive and delete days dropped), data folder `/data/open-parcels`, "Home Assistant app option"
  as a value's origin, a log line when a saved setting overrides an option (`fbc9538`)
- Rules 2.0.0-dev.10 on the server: Amazon "Refund on order …" mails (`4879801`)
- Installable themes with a separate mode recorded: TODO §3, decision 10 in 0002, glossary
  (`8cf7a65`)
- open-parcels-ha 0.5.0: returns sensor, events and calendar, HA-009…HA-031 lows; released and
  deployed to the owner's Home Assistant
- open-parcels-ha-apps: AP-005, AP-007, AP-008, AP-011, AP-013, AP-015, AP-018…AP-022 (app
  2.0.0-dev.20261124.3: cold backups, watchdog, admin-only panel, pinned base image; open-parcels-ha-apps
  `6ac768e`); AP-017 (non-root) skipped, needs testing on a real Home Assistant install
- Website WS-006…WS-016; org profile GH-011…GH-014
- Orders: only the page's orders are built, the view is decided from the order rows and their
  parcels' states; the web reads every page instead of stopping at 1,000 parcels / 500 orders
  (OP-063, OP-064, `3ebf2ea`)
- Hardening and lifecycle: base images pinned by digest and `sharp` exactly (OP-010, `0fccb4f`),
  `nosniff` on every answer (OP-005, `e7c9f18`), an expected delivery the carrier withdrew is
  cleared (OP-022, `dad0d1d`), an order total with unpriced items says "from" (OP-042, `9a3750c`)
- Glossary: one word for every concept, the owner's choices (`docs/glossary.md`, `6d72b58`)
- Audit leftovers of groups 9, 12 and 15: only real refusals ask for a new sign-in and one
  renewal per run (OP-085, OP-086, `cfefd66`); start-up repairs fire events (OP-130, `77e5369`);
  a refused parcel edit is shown and reloads the parcel (OP-148, `3b5277c`)
- "Now" audit ids verified against `main`; the open ones are listed in `TODO.md` §1 (`6ad61d2`)
- Decision record 0002, installable providers with trust tiers (`4bdd26b`)
- open-parcels-ha v0.4.0 released for HACS users
- open-parcels-ha-apps: prebuilt image `bluscream1/open-parcels-ha-app` (amd64 + arm64) instead of
  building on the host (AP-016), `run.sh` removed and the options read by the server's supervised
  mode (AP-010); app 2.0.0-dev.20261124.2 on server `10d7e31` (open-parcels-ha-apps `5bc9001`)
- open-parcels-extension 0.2.0: EX-001…004, EX-006…018 and EX-020 fixed; EX-005 documented as not
  supported (Home Assistant ingress shares its origin) (open-parcels-extension `c770dc6`)
- Org profile: issue forms with a personal-data check, PR template, SUPPORT, CODE_OF_CONDUCT
  (open-parcels/.github `4d2d154`); website pages for returns, the Data page, privacy and
  Tailscale (open-parcels.github.io `0a0ac40`)
- Rules: Amazon "Refund on order …" mails (open-parcels-rules `603a404`; reaches the server with
  the next rules release)
- Returns: return records per order (deadline, drop-off options, free or cost, label, refund,
  return parcel), Amazon return window, Amazon return mails, `/api/v1/returns`, `return.*` events,
  "Return by" calendar/ICS entries, Returns page and order section; never on the map (`10d7e31`)
- Rules 2.0.0-dev.9: no catastrophic backtracking on whitespace, no crash on bad character
  references or deep JSON-LD, linear HTML-to-text, schema.org only from known senders with http(s)
  links (`5a60118`)
- Audit fixes (34 commits, `47fcf25`…`a2b5d58`): unreadable mailbox no longer stops the server,
  validated configs and secrets, UPS without a key, order-shop repair keeps items, access rule on
  encoded paths, Retry-After 0, one guarded transport, sign-out clears data, honest imports,
  manual delivery archived, geocoding switch, courier shown until delivery, stable HA discovery
  token, reader-password warning once, secure cookies over HTTPS, private mail subjects, calendar
  pictures through the proxy, carrier fixes (six tracking plug-ins, Amazon US dates, missing account
  lists, Poczta Polska), mail over STARTTLS only, join indexes, web keyboard and link fixes
- Licence: the Unlicense on every repo

## 2026-11-23

- Data page: sizes and counts, delete archived / older / raw / scans, clear caches, delete
  everything with backup (`e021a7f`)
- No automatic deletion by default, "Clear data" per source, bounded event outbox (`1841233`)
- Parcels and orders of disabled sources are hidden everywhere (`61d0e93`)
- Strict content security policy and security headers (`5e7f73f`)
- Built-in Tailscale, no sidecar (`5b98e88`); default branch renamed to `main`
- Look-alike tracking links that never found their parcel are dropped on relink, and do not count
  against the source cap; numbers lose dashes, dots and slashes when the carrier's own pattern
  then accepts them (providers 1.0.41: ACS's not-found in any language, accepts without
  separators for SPS, CDL and Planzer) (this commit)
- Code that throws while loading in the sandbox says why ("The code did not start: …") instead of
  "The sandbox ended before it was ready" (`398c290`)
- The owner orders the lookup services (Settings → Lookup services, web and app): the first one's
  answer counts most; every active parcel is ranked again when the order changes (this commit)

