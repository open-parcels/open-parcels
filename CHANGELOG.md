# Changelog

## Unreleased (2.0.1-dev)

### Added: link previews in chat apps

Off by default; switch it on under Settings, Security (`OPENPARCELS_LINK_PREVIEWS`), at once and
without a restart. A link to a parcel or an order pasted into Discord, Telegram, Slack and the like shows its name,
status, carrier, expected or actual delivery day, shop, the last scan's town, up to three item
names and the item pictures. **Anyone who has such a link, and the chat app itself, sees these
without signing in**, on a server the internet can reach. The receiver, account names, email
addresses and street addresses are never part of it. The pictures are served at signed addresses
that cannot be guessed.

### Added: check a number before tracking it

"Track a parcel" has a "Check first" button for admins: it shows what each service knows about the
number before the parcel is saved.

### Added: switch providers off

Every provider has an "In use" switch under Carrier plugins (#33). Switched off, it stays installed
and updated and keeps its name on old parcels, but it is never asked, reads no emails and is not
offered for new connections; its connections pause. Switched on, everything goes on. Pick a country to switch its
providers, or those of all other countries, at once. API: `PUT /api/v1/providers/switches`.

### Added: mute the sounds

The footer has a switch for the sound of messages, per browser (#44). `OPENPARCELS_SOUNDS=false`
(Settings, Server) switches them off for everyone.

### Added: the delta sync's current cursor

`GET /api/v1/sync/cursor` gives the current cursor without data, for clients that load their own
lists and then follow only what changes (`docs/sync.md`). The Home Assistant integration 0.16.0
needs it.

### Changed

- An order line that ships is folded into its shipment also when lookup services were asked about
  it; it used to stay beside the shipment as a second parcel.
- The calendar answers about twice as fast with a long history: it no longer loads whole orders to
  see whether they are archived.
- An inbox can be added in the web UI again: the form asks for its username and password (#27).
- A return the shop keeps reporting after its refund no longer starts a new return, and a new
  notification, on every sync (#42). Returns doubled before stay in the list as
  closed; deleting the order removes them.
- A "sync now" ping to an app that fails is sent again after 30 seconds, 2 and 10 minutes, and the
  log says why it failed.
- A parcel's source that never answered says why when its connection is off, signed out or failing,
  instead of only "not answered yet" (#29).
- While a carrier account works, public tracking beside it no longer takes a status back, and an
  answer older than the status no longer brings an old pickup point back.
- Dependencies with known vulnerabilities updated: mailparser (which no longer needs `domutils`),
  glob and minimatch.
- Tracking providers learn which carrier a number is filed under (`context.carriers`); 17TRACK uses
  it for numbers it cannot place by itself (#40).
- A slow carrier no longer holds up connections that come due while it is asked.
- Raw carrier answers lose personal data under key names the carrier made up as well (such as
  `versender`); stored ones are cleaned once (migration 0063).
- What a sandboxed provider answers is checked before it is stored, and bounded in size.
- La Poste: a parcel left in the letterbox (`DESBAL`) reads as delivered (shared rules
  2.0.0-dev.29).
- The import tools hold the database's write lock from their start, so an import next to a running
  server no longer fails halfway.
- Inboxes that still have the old default name ("Mailbox") are renamed once (migration 0061).

### Added: "more than N stops away"

Far away, some carriers give only a lower bound for the stops left (DHL: "more than 10 stops").
Live states, live position messages and live timeline entries carry `stops_more` (migration 0057);
the web app says "more than 10 stops away" in every language, and delivery predictions do not learn
from such counts. Providers set `stopsMore` on a reading.

### Changed: an account's parcels are tracked without the account too

A parcel a carrier account lists is now also linked to the carrier's public tracking and the
lookup services that take its number, so it keeps updating when the account needs a new sign-in,
is paused or is removed (the account is still asked; the newest scan wins). Removing an account
relinks its parcels at once. "Removed from the account" is still judged by the account's own
listing; tracking links never decide it. Parcels a shop lists keep getting only the providers
whose number format takes them.

### Fixed: findings of the 2026-12-17 audit, first batch

- A secret saved or reset in the UI (reader password, map keys) is logged as set or unset, never
  its value.
- Shutdown ends within seconds: open event streams are closed, queued carrier runs no longer
  start, runs in flight get a few seconds to save what they read, and the process exits after
  8 s whatever hangs. The Home Assistant app gives it 20 s before a kill.
- One mail can no longer stall the server: every mail part is cut to a sane size and long runs of
  spaces and blank lines are cut short before any rule's pattern runs (shared rules
  2.0.0-dev.25).
- An inbox whose first sync found nothing in its window no longer reads the whole folder as new
  mail on the next sync. A dropped inbox connection can no longer tear down its reconnection.
- Two overlapping scheduler cycles no longer run a connection twice or past its backoff.
- Installing or updating a provider no longer stops a connection that ran meanwhile.
- Installed provider code can no longer crash the server through the sandbox's messages.
- The last good signed registry index is kept in the data folder (`registry-index.json`) and used
  after a restart; a failed read is retried within minutes; an older signed index is refused;
  nothing outside the official set installs before a blocklist was read once (refusal
  `registry_unavailable`).
- A connection's state changing (ok, error, idle) no longer makes every client download all its
  parcels, orders and returns again (migration 0055).

### Changed: the delivered list opens with the latest delivery first

### Changed: you order the lookup services

Settings list the lookup services in the order you choose; that order ranks them among a parcel's
sources.

### Changed: every provider that accepts a number is asked (decision record 0008)

A parcel is linked to the tracking connection of every installed provider whose
`tracking.accepts` takes its number (at most 12, the number's carriers before any-number
services; a connection is made when the provider needs no settings, a lookup service or a carrier
that needs settings only when you added its connection), and all of them are asked at once. The
fallback chain ("a fallback only after 24 hours, one after another") is gone. Parcels stored before
gain their other sources on the next runs (50 per pass), and again whenever providers or your own
tracking connections change. Numbers are matched without spaces, dashes, dots or slashes.

The source that leads a parcel is the best-ranked one that found it (a passed check digit, a
specific format, a failed check, then any-number services): it sets status and dates and is
marked `lead` on its link; `carrier` stays the parcel's own, and an email, a shop or a second add
naming any of a parcel's sources finds that parcel. The others only add scans it lacks, and the
same scan from two sources is shown once. No email, shop, other source or source that takes over
the lead ever moves a status back or clears Delivered: only you can. "Check now" asks every ticked
source at once. A source that does not find a parcel is asked less often (from half an hour, doubling
up to a day), never dropped. A provider may answer "known, nothing to say yet"
(`ParcelSnapshot.empty`, the kit's `emptyAnswer`): it never counts as found.

API, for clients:

- `POST /api/v1/parcels`: there is no carrier to choose; `carrier` is still accepted and ignored.
  `carrier_not_detected` now means no installed provider takes the number.
- `parcel.connections[]` gains `provider_name`, `ignored`, `answer` (`found`, `empty`,
  `not_found` or null), `answered_at` and `lead`.
- `PATCH /api/v1/parcels/{id}/sources/{connection_id}` with `{ "ignored": true | false }` unticks
  or ticks one tracking source of a parcel (an unticked one is never asked about it again; its
  scans stay) and returns the parcel; not a tracking source: 400 `invalid_request`.
- History entries (`parcel.history[]`, sync `events[]`) gain `connection_id` and `provider`, the
  source that reported the scan; timeline lines gain `provider`.
- A connection's `fallback` flag now means a lookup service (its connection is never made on its
  own).

The web UI drops the carrier field from "Track a parcel", lists the parcel's sources with a tick
each, and names each scan's source in the timeline.

### Added: push pings for apps

Apps can register a UnifiedPush endpoint (`PUT /api/v1/push/endpoints/{id}`, readers too, and
`DELETE` to remove it). When something changes, the server posts an empty message to it, at most
one every 30 seconds per endpoint, so the app syncs at once instead of polling. The ping carries no
parcel data. An endpoint goes with the token login that registered it, and is dropped when the push
service answers 404 or 410 or after 20 failed pings in a row; at most 50 are kept.

### Added: speeds and distances

A parcel's page shows the courier's speed while one is on the road (over the last two minutes),
how far each scan with coordinates is from the one before ("+255 km", a straight line), and the
way so far with its average ("300 km in 1 day 2 hr, on average 11 km/h", time in depots
included). The API carries them as `live.speed_kmh` (also in `parcel.live_position` messages),
`distance_km` on timeline lines and `trip` on `GET /api/v1/parcels/{id}`. Stored events never
carry the speed.

### Added: Parcels (parcelsapp.com) as a fallback tracking service

Providers 1.0.35 add `parcelsapp`: the Parcels API v5 with your own API key, asked after your own
services and before 17TRACK. The Universal Parcel Scraper no longer fails a run when no source
answers for a number (HTTP 502), and asks again with Home's postcode when a carrier needs one.

### Changed: a long timeline folds

A parcel's timeline shows its newest 8 entries and a "Show more (N)" button for the rest, so a
courier's hundred updates no longer bury the page; the Android app does the same in its one-column
layout and puts the timeline last.

### Fixed: no map holes past zoom 14 with Borders & labels

EOX's border and label overlays end at zoom 14 (from 15 they answer 404, which the tile proxy
passed on as 502 and the maps showed as holes); the layers now say so, and the overlay hides one
level past it instead of growing into blurred giant labels.

### Added: Universal Parcel Scraper as a fallback tracking service

Providers 1.0.34 add `parcel_scraper`: a Universal Parcel Scraper server you run yourself (the
engine behind Peek, github.com/plhery/universal-parcel-scraper), added with its address and token.
It is asked after your universal lookup and before 17TRACK, only for parcels no carrier here
follows.

### Changed: the server says how a parcel travels

Every parcel carries `transport` (plane, ship, heli, train, bike, van, truck or unknown), guessed
by the server from its newest scan that says; the web UI's map icons and the Android app use it
instead of reading the history themselves.

### Added: speed at every point of the map

On a parcel's map every courier position and every scan with coordinates says how fast it was
reached from the one before ("5 minutes ago · 32 km/h · 1.4 km away"): `speed_kmh` on each
point of `courier_track` and each `history` entry of `GET /api/v1/parcels/{id}`, worked out by
the server (straight line over the time between; scans include time in depots).

### Added: "Recenter on every update"

The map's style menu has a switch, kept per browser (and per device in the Android app): off,
a map follows new places, such as a moving courier, until you pan or zoom it; on, every update
fits it to all places again.

### Fixed: map dots are easy to hit

The animated route line lay over the courier's dots and took the clicks on half of each; it no
longer takes clicks, and each dot answers in a ring around it too.

### Fixed: map lines march at one speed

The animated route lines moved by a share of the map's size per cycle, so a larger map (and
fullscreen above all) made them several times faster. They now move about 80 px a second at any
size and zoom, and stand still for "reduce motion".

### Changed: the server works out distances from home

Every `location` (and `last_scan`), every scan in `history` and every point of `courier_track`
carries `home_km`, the straight-line kilometres from the home location, and
`parcel.live_position` messages carry it too, so the web UI and the apps show "680 m away"
without working it out themselves; the web UI no longer measures distances at all. Map popups of
the courier show its speed.

### Changed: finer map zoom, fullscreen, no blank tiles

Maps zoom in quarter steps (pinch, wheel) and have a magnifier that opens a zoom slider with
half steps and "show everything" (closed until the magnifier is pressed); Leaflet's whole-level
buttons are gone. A fullscreen button
shows the map on the whole screen. The CARTO styles now say they end at level 18, where CARTO's
free key stops (it refused 19 and 20, which left the map blank), and every map zooms one level
past a style's deepest tiles by drawing them larger.

### Changed: archived parcels and orders leave the calendar

Archived parcels no longer show in the calendar or its feed, not even on their delivery day. An
archived order takes its parcels and its "return by" day with it; unarchiving brings them back.

### Changed: shared rules 2.0.0-dev.22

Tracking-number detection (mail watcher, carrier guessing) skips numbers nobody ships with: one
repeated digit, a straight run like `123456789` (also before a check digit) or a sample word such
as EXAMPLE. Carriers answer them with old test scans. SEUR and UniUni parcels get tracking links.

### Fixed: renaming or unarchiving a parcel reaches other screens

A new label or a parcel brought back from the archive now sends `parcel.updated`, so open pages
and apps (by a push ping) see it at once instead of on their next sync.

### Fixed: pictures of an order's other items on the parcel page

"Also in this order" showed empty picture boxes for items whose picture only their own parcel had
(an order mail names items without pictures). It now takes that picture, as the order page did.

### Fixed: the API reference page

\`/api/v1/docs\` drew an empty copy of itself above the real reference, and its "Open API Client"
button handed the page's address to client.scalar.com; both are gone. Its start script is now
checked on every visit, so an update cannot leave a cached old one behind (a blank page).

### Changed: the footer sits below the page

The theme and design pickers no longer take room at the bottom of the screen: the footer starts
below a full screen of content and shows when you scroll down to it, on the Live Map too.

### Added: declarative providers; 19 shops read their emails in them

- **A provider can be data only** (`docs/provider-manifest-and-sandbox.md` §1): a manifest with no
  connections, hosts or permissions but `email.from_domains`, and `email-rules.json`. No code: the
  core registers it without a sandbox and runs its email rules as it runs a code provider's
  `emailRules`. Only the official repository's signed package may bring one for now; another
  repository's is offered as invalid.
- **19 shops moved** from the shared rules into declarative providers (providers 1.0.32, rules
  `2.0.0-dev.21`, vendored here in the same step): AliExpress, BerryBase, boykisser.gg, Eneba,
  Fanatical, GAMIVO, GOG.com, Humble Bundle, Instant Gaming, JLCPCB, MediaMarkt, Mindfactory,
  Netto Online, OTTO, PayPal, reichelt, Steam, Temu and Zalando. Their emails read exactly as
  before (1,088 real emails compared); parcels found in them now say which shop read them. eBay,
  MMOGA and Rasppishop stay in the shared rules (`docs/rules-split.md` step 5).
- **Providers page:** a declarative provider's card says "Email rules only" and which senders it
  reads; it is not offered as a connection. API: `reads_email_from` and `declarative` on
  `GET /api/v1/providers/installed`.
- **Older servers** install every other item of providers 1.0.32 and skip the declarative ones
  (logged on each pass); their vendored rules still read those shops.

### Changed: provider kit helpers (audit items OP-110 … OP-114)

- **New in the provider API** (`docs/provider-kit.md`, "Kit helpers"): `oauthToken` (one OAuth
  token request; only the carrier's refusal is a sign-in problem), `BoundSession` and `bindingOf`
  (a stored session bound to the sign-in it came from), `trackBatches` (the batch variant of
  `trackEach`), `mergeSnapshots` (one parcel as several back ends saw it), `readTables` options
  (`nested`, `headings`, `paragraphs`; every table also gives `details` with cell and row
  attributes), `readDate`, `readClock` and `localDateTime` (a date and a time of day as two
  fields, 12-hour clocks too), `weightKg` and `postcodeSchema`.
- **Migration 0051:** a connection whose settings still say `postcode` gets it as `postalCode`,
  whatever its provider (0036 renamed Mondial Relay's only).
- **Providers 1.0.30** use them (57 providers, behaviour unchanged; `docs/audit-rewrite-items.md`). Their bundles carry the new helpers themselves,
  so they run on servers before this one too.

### Fixed: old Amazon orders no longer read as ordered or shipped

- **Migration 0050:** order statuses from before the reported-status words take their meaning
  (`placed`/`confirmed` → ordered, `arriving`/`sent` → shipped, `unknown` → none), and an Amazon
  order placed over 90 days ago that is not cancelled or refunded and has no parcel still on its
  way becomes delivered (the rule the Amazon provider 1.0.29 applies to what it reports).
- **An order report without a status** keeps the stored status; before, a status outside the
  reported words was wiped.
- **Providers:** `FetchResult.blocked: "captcha"`: the run's result is stored, then the connection
  pauses as after a captcha (Amazon: a captcha on an order-details page).
- **Amazon (providers 1.0.29):** "Import history" pages the mobile orders list by `startIndex` (it
  read only each year's first page); old orders are reported delivered unless a line says still
  open; unread line statuses are reported; a refused sign-in on an order-details page fails the
  run; the list's per-item return-window parsing is gone.

### Changed: the image carries no providers or themes

- **The image is core only** ([decision 0007](docs/decisions/0007-core-only-image.md)): the
  providers and carrier themes are no longer in it (no starter copy, `server/starter/`). A fresh
  server installs the official set (every provider and theme of the newest release of
  `open-parcels/open-parcels-providers`) from the repository after it starts, as verified
  installs; a first start without network starts with the built-in themes and demo providers
  only, and installs the set as soon as the repository answers (retried after 1, 2, 4 … minutes,
  at most hourly). The Providers page says "Installing the official providers and themes…" or
  that the repository could not be reached; the Status page shows it under Background work.
  `official_set` in `GET /api/v1/status` and `GET /api/v1/providers/installed` carries it.
- **The official set installs five items at a time** instead of one after another, and the
  Providers page and `official_set.progress` show how far it got ("12 of 180 done").
- **An existing server keeps everything it installed** and keeps updating it from the releases.
  Its `installs/starter.json` becomes `installs/official-set.json` (same content: an uninstalled
  item never comes back); ids new in a later release are installed once by the update pass.
- **The import tools** serve the official providers installed in the data folder.
- **Development:** the vendored providers tarball and the `openParcelsProviders` pin are gone, and
  `npm ci` no longer lays out providers. `npm run providers` lays out an
  `open-parcels-providers` checkout (`OPENPARCELS_PROVIDERS_DIR`, else
  `../open-parcels-providers`) for the tests, including the signed release they serve as a fake
  repository (`server/test/official-release/`); none of it reaches the image.
- **Test:** the admin menu's "mark only the section in view" test waits for the page's scrollspy
  before it sets a section, so it no longer fails under load.

### Changed: DHL & Deutsche Post are one provider

- **A parcel no lookup has found yet** links to its carrier's public tracking page from the
  shared rules (`url` in the parcel API and the calendar); before, it showed its number as plain
  text until the carrier answered.

- **DHL and Deutsche Post** become one provider, "DHL & Deutsche Post" (`dhl_deutsche_post`,
  providers 1.0.27, rules 2.0.0-dev.20). It tracks DHL's parcels as before and Deutsche Post's
  letters (Einschreiben, Warenpost International, Matrixcode and Prio letters) through
  deutschepost.de, choosing by the number; it reads both companies' emails. **Migration 0049**
  moves every parcel, return, connection, job, unknown status text, inbox's muted provider and the
  theme switch of `dhl` to it; a DHL account stays signed in. Parcels of the old ids sharing a tracking number become one.
  Where DHL had been uninstalled, the new provider and theme are not installed either. The old provider's folder is removed
  on the next start, and the new one is installed from the starter copy.
- **Old names keep working:** "DHL", "Deutsche Post" and `dhl` given as a carrier in
  `POST /api/v1/parcels`, the `carrier` filter of `GET /api/v1/parcels` or as the provider of
  `POST /api/v1/connections` resolve to `dhl_deutsche_post` (any provider's name and aliases do).
- **Two themes, two switches:** the provider ships the DHL theme (`carrier_dhl`, unchanged) and a
  Deutsche Post theme (`carrier_deutsche_post`), each with its own "Enable theme" switch; a server
  whose DHL theme was on gets both on. A provider manifest lists its themes in `themes`.
- API (breaking, the web UI changes with it): `GET /api/v1/carriers` returns `themes`
  (`[{ id, name, enabled }]`) instead of `theme`, and `PUT /api/v1/carriers/{id}/themes/{theme}`
  replaces `PUT /api/v1/carriers/{id}/theme`.
- Status knowledge the providers kept in code moved into the shared tables, and tracking links
  providers built by hand come from the rules (audit items OP-099, OP-116).

### Changed: themes

- **Integrations → Themes**: themes leave Carrier plugins for a section of their own (same
  Installed/Available filter and search, in the section menu): one card per theme with a
  preview picture and a pill naming where it comes from (the carrier, Open Parcels, or the
  repository); a carrier theme's "Enable theme" switch is on its card.
- **Theme pickers back to two**, theme and design (Automatic, Light, Dark), now in the footer on
  every screen; the combined dropdown of 2.0.1 and the phone menu's Theme list are gone. The
  header no longer shows "Admin"; Log out is enough.
- Theme format: optional `preview` (WebP or PNG, ≤ 64 KiB), served like the theme's other files;
  `preview` URL in `GET /api/v1/themes` and on themes in `GET /api/v1/providers/installed`. The
  built-in themes ship one; the official ones from the next providers release.

### Changed: the orders pages

- **Orders** shows a table by default, like the parcel list: the item titles first (with "+N"
  for more, the shop and order number under them), status, parcels arrived, total, return
  deadline, when it was placed, and a link to the order on the shop's site. Columns sort on the
  server. A switch beside the filters (icons, named on hover) shows the cards instead; this
  browser remembers the choice. The cards keep the same search box and search, and carry the
  ↗ link to the order on the shop's site.
- **An order's page** has one layout: items, parcels and returns in two columns beside a facts
  box (a custom theme can rearrange it). The title shows once, an item's title no longer repeats as "In <parcel>" (the
  parcel is named by its tracking number when the order has several), and the header carries
  **Open at <shop>** next to Archive and Delete (all seven languages).
- API: `sort` on `GET /api/v1/orders`: `placed` (default `-placed`), `name`, `status`, `total`,
  `return_until`, a leading `-` for descending. Migration 0047 adds the return-deadline index.
- **Open at <shop>**: providers report an order's page with the order (`order.url` in the
  provider API, optional); the server keeps it in `orders.url` (migration 0048) and the API
  returns `url`. Migration 0048 also gives Amazon orders already stored the order page of the
  storefront of the Amazon connection that reported them. Only web addresses are kept.
- **Search** in the orders table: `q` on `GET /api/v1/orders` keeps orders in which every word
  appears in the order number, the label or an item's title, as the parcel search does.
- The layout switch on an order's page shows icons (two columns, one column, cards), named in a
  tooltip and for screen readers. An unlabelled parcel in an order's list shows its tracking
  number once.

### Fixed: the container filling its memory limit under many page loads

- Node's heap is sized to a third of the container's memory limit (170 MB at 512 MiB) instead
  of Node's own ~70 %, so the server collects in time and leaves room for the provider sandbox,
  tailscaled and the page cache. A `--max-old-space-size` in `NODE_OPTIONS` still wins.
- The provider sandbox's child stops after ten minutes without a call and starts again with the
  next; calls in flight and live tracking's polls keep it up.
- The Docker health check runs in bash instead of starting Node (about 40 MB) every 30 seconds.
- Collages: sharp keeps no operation cache and uses one thread; glibc gets two malloc arenas
  (`MALLOC_ARENA_MAX=2`). `/api/v1/openapi.json` is serialized once, not per request.
- Recommended container limit: 512 MiB.

### Added: "Enable theme" per carrier

- Each provider with a carrier theme has an **Enable theme** checkbox, the same server-wide
  setting on its Carrier plugins card and on its connection cards (all seven languages); only an
  admin changes it. The theme menu offers a carrier's theme exactly while it is on. Adding a
  connection of the provider switches it on, deleting its last connection switches it off;
  pausing a connection no longer takes its theme out of the menu. Migration 0043 switches it on
  for the providers with a connection that is not paused, so the menu stays as it was.
- API: `theme` (boolean, null without a theme) in `GET /api/v1/carriers`; new admin route
  `PUT /api/v1/carriers/{id}/theme` with `{ "enabled": … }` (`docs/themes.md`).

### Added: interactive API reference

- **`/api/v1/docs`**, linked as **API** in the Admin menu (all seven languages): the OpenAPI
  document drawn by Scalar (`@scalar/api-reference` 1.82.1), served by the server itself, no CDN.
  Public, as the document is: `/api/v1/openapi.json` no longer needs a reader login. "Try it"
  takes a pasted API token as the bearer token; it stays in the browser tab, never on the server.
  Light or dark follows the web UI's mode; works under Home Assistant ingress and the sidebar
  proxy. Scalar's telemetry, AI agent and request proxy are off; the page runs under the web UI's
  own content security policy, unchanged, which also blocks the web fonts Scalar declares (system
  fonts show). The image grows by Scalar's 4.6 MB browser build
  (sent gzipped, 1.3 MB).

### Changed: menus beside a side rail

- A theme whose nav is a vertical side rail sets `--menu-placement: side` on it, and its menus
  open beside the entry (to the right, flipped to the left at the screen's edge) instead of below
  it; open menus carry `data-placement` (`docs/themes.md`). Planzer, Hrvatska pošta (their nav
  rails) and Deutsche Post (its tools rail on wide screens) use it (providers 1.0.18).

### Changed: header menus redesigned; Connections is now Integrations

- **Integrations** (was Connections) holds **Sources** (connections), **Notifications**
  (consumers) and **Carrier plugins** (providers); **Admin** has a gear icon and lists
  **Settings** first, then Status and API tokens. Both stay one long page each, now with a sticky
  row of their sections that marks the one in view. New addresses: `/integrations#sources`,
  `#notifications`, `#carrier-plugins`; `/connections`, `/consumers` and `/providers` redirect
  there, `/status`, `/settings` and `/tokens` to the Admin page as before. Labels in all seven
  languages.
- In the header, Integrations and Admin are split controls: the label opens the page, the chevron
  a menu of its sections. Choosing a section scrolls there and moves the focus to its heading;
  only the section in view is marked current.
- One menu for the section menus and the language list: the full menu button keyboard model
  (arrows, Home/End, first letter, Escape back to the trigger), closes on a click outside, when the
  focus leaves it or when its trigger scrolls away, a 120 ms fade (none with reduced motion), 4 px
  below its trigger and left-aligned, flipped at the screen's edge. The languages are radio
  entries.
- Phones: the five pages are labelled entries of at least 44 px; the menu button opens a sheet
  with the account first, then the Integrations and Admin sections, then Theme and Language as
  lists inside it; the page behind is locked.
- **Themes:** menus are drawn from new `--menu-*` custom properties (`docs/themes.md`); the old
  classes `.nav-menu-list`, `.menu-option`, `.header-menu-list`, `.header-menu-item` and
  `.header-menu-heading` are gone. The official themes are migrated (providers 1.0.17); a theme of
  your own that styled those classes sets the tokens on `.menu, .sheet` instead.

### Added: Tailscale settings in the admin panel, applied live

Settings → **Tailscale** (admins only; API tokens need the `admin` scope, so the Home Assistant
integration's write token cannot change it) shows the built-in Tailscale's state, tailnet, machine
name, addresses, link and what is published, and changes it without a container restart: on/off,
sign in with an auth key (used once, never stored or returned) or a login link, sign out, the
machine name, publishing (off, tailnet with `tailscale serve`, or public on the internet with
Funnel, which needs the tailnet policy's `funnel` node attribute), http on port 80, Tailscale SSH,
subnet routes, exit node use and offer, serve port, protocol, port and path, and further options for
`tailscale up`/`set` and for tailscaled (which is restarted for them, falling back to the previous
options when it does not start). New endpoints: `GET`/`PATCH /api/v1/tailscale`,
`DELETE /api/v1/tailscale/settings`, `POST /api/v1/tailscale/sign-in` and `/sign-out`.

**Precedence:** a value saved in the panel wins; every other value comes from the container's
`TS_*` variables, which are the defaults, and then from the built-in default. "Back to container
defaults" forgets the saved values. New variables: `TS_SERVE_PROTOCOL`, `TS_SERVE_PROTOCOL_PORT`,
`TS_SERVE_PATH`, `TS_SERVE_HTTP`, `TS_SSH`, `TS_ACCEPT_ROUTES`, `TS_ROUTES`, `TS_EXIT_NODE`,
`TS_ADVERTISE_EXIT_NODE`, `TS_EXTRA_ARGS` and `TS_TAILSCALED_EXTRA_ARGS`; an invalid value stops the
start with a message.

**Changed:** the server now runs tailscaled, signs in and publishes; the entrypoint only installs
the pinned Tailscale (still only when `TS_STATE_DIR` is set). Nothing to do when upgrading: a
machine that was signed in stays signed in, under the same name, and is published as before
(https on 443 and http on 80). Tailscale's `up` is now run with `--reset`, so options set by hand
with `tailscale up` inside the container are replaced by the panel's; use the extra options field.

### Changed: the official providers are verified installs in the data folder

The official carrier and shop providers are no longer built into the server (decision record
0006, deploy 2). On the first start of this version they are installed once from the image's
starter copy into `<data>/installs/providers/` (no network needed): each one's manifest, built
bundle (`provider.mjs`) and translations, every file checked against the signed package manifest
of the official providers repository (providers 1.0.15). Provider ids are unchanged, so every
connection keeps working. All of them run in one shared sandbox process, which loads a provider
only once it is called (in practice: those with a connection); their email rules still run in the
core. Uninstalling one on the Providers page keeps it away, as for the carrier themes. From the
sources (`npm run dev`) the official providers stay off: they need the built server.

### Fixed: auto-update never installs an older version

Auto-update of installs (official ones included) skips a release whose version is not newer than
the installed one, so official providers and themes installed from a newer image's starter copy
(1.0.15) are no longer replaced by an older newest pushed tag (v1.0.9). When the official
repository's newest tag has no signed package, the update pass logs one warning instead of one per
install (about 176 before).

### Fixed: carrier theme headers with German labels

Header items no longer run into each other with the longer German labels (e.g. Cainiao on the
map page): the carrier themes (providers 1.0.14) wrap their header rows instead, and the theme
list no longer widens the header with long theme names.

### Changed: carrier themes are verified installs in the data folder

The carrier themes are no longer built into the image. On the first start of this version they
are installed once from the image's starter copy into `<data>/installs/themes/` (no network
needed) and from then on update from the official providers repository like any verified install;
each file is checked against the repository's signed package manifest. Uninstalling one on the
Providers page now keeps it away: `<data>/installs/starter.json` records what was seeded. Theme ids
are unchanged, so a theme picked in a browser stays picked (decision record 0006).

### Changed: live tracking stops after 8 hours out for delivery

A parcel's status changes (and its first status) are now kept in its timeline, shown as "Status"
lines on the parcel's page. Once a parcel has been out for delivery for 8 hours, counted from that
entry, its courier map is no longer read; full polls go on, and a status change back to out for
delivery starts a fresh 8 hours. Migration 0042 dates parcels already out for delivery from the
upgrade.

### Changed: real visitor addresses through the Home Assistant sidebar

The integration's sidebar proxy (0.14.1) sends each browser's address in `X-Forwarded-For`. Add
Home Assistant's address to `OPENPARCELS_TRUST_PROXY` so the login throttle and the log see each
visitor instead of Home Assistant.

### Changed: live courier tracking every 30 s until the status changes

A parcel out for delivery whose carrier offers a courier map is now read every 30 s from the start,
not probed every 5 min until the carrier's map shows the courier. Positions reach Home Assistant's
courier trackers without any map page being open. Three failed passes in a row still stop reading
until the next full poll.

### New: the web UI in Home Assistant's sidebar without the HA app

The Home Assistant integration (0.14.0) can show the web UI as a sidebar item and passes it through
Home Assistant, so it works remotely too while the server stays on the LAN. The server takes that
proxy's base path from the `X-Open-Parcels-Base` header, accepted only in the shape
`/api/open_parcels/ui/<entry id>`.

### Fixed: times in browsers that hide their time zone

LibreWolf and others report UTC to every page, so all times in the web UI were an hour or two early.
The UI now shows times in the server's zone (`OPENPARCELS_TIMEZONE`). A tracking step the carrier
gives only a day for no longer shows a made-up midnight.

### Fixed: distance while the courier map leaves out the position

Amazon stops sending the van's position at times; the parcel then counted as still at the depot
("25 km away"). Its last place now holds.

### New: themes with their own CSS

A theme can bring a stylesheet and change the layout too ([`docs/themes.md`](docs/themes.md)). The 87
carrier themes use it: each has its carrier's header, colours and shapes. They need no installing any
more: a carrier's theme is in the menu while you have a connection of it. More carriers show their
logo (Amazon and GLS among them), each on a background it is visible on. The themes keep the
parcel list in view (at least three rows on a laptop screen), show no seasonal pictures and no drawn
people, and the parcel count is plain text instead of a button.

### New: more languages

Spanish, French, Italian, Dutch and Polish, chosen with the flag beside the theme. All texts are now
ICU MessageFormat files that translation tools read ([`docs/translations.md`](docs/translations.md)).

### Changed: a shorter menu

Connections, Consumers and Providers are sections of one page, and so are Status, Settings and API
tokens ("Admin", which only the admin sees). Both menu entries open a list that jumps to a section.
Old links keep working.

### Changed: providers and consumers are a grid

Each is a small card with its logo instead of a row across the page.

### Changed: the Status page is a grid

Its cards fill the width in columns, as on the Settings page, and the Data
and Backups cards moved there from Settings.

### Changed: relative times

Times show as "5 minutes ago" everywhere; pointing at one shows the exact time and its zone.

### New: "Check now" on a parcel's page

Asks every connection that knows the parcel or its orders, and the courier map, for news at once.

### New: the street where the courier was

The timeline names the address of every courier position, looked up on the place search service.

### New: toasts for news

New parcels, orders and returns, and every change to them, show for a few seconds in the corner of
the open web UI, with a sound. Failures show too: of connections, inboxes, jobs, backups and
the server itself, of anything done on the page, and a lost connection to the server.

### Changed: the Live Map shows only where a parcel is now

With the parcel in the courier's van, the depot it came from and the line from there are gone, and the
map zooms in on the van and your home. The parcel's own page shows its whole journey, now with
every place the courier was at (`courier_track`, migration 0040). Both maps follow every
update of the courier, gliding instead of jumping.
On the parcel's page the home turns gold once the parcel is delivered, and red when the delivery
failed or the parcel waits at a pickup point.

### New: `parcel.updated` and `order.updated` for every change

Every change to a parcel or order (each new tracking step too, which fired nothing before when the
status stayed the same) is announced once per run, with what changed (`changes`).

### Breaking: a parcel can carry items of several orders

Amazon ships several orders in one parcel ("2 orders in this shipment"); open-parcels kept one order
per parcel, so the others' items were missing from it. Orders and parcels are now linked
many-to-many (`order_parcels`, migration 0039), each item in a parcel names its order, and both order
pages show the parcel. API: a parcel's `order` is now the list `orders`. The Home Assistant
integration needs 0.13.0.

### New: installed providers and consumers run

A provider or consumer from a git repository (or an uploaded `.opp` file) now runs, each in a
sandbox process of its own without network or file access. An update that asks for more waits for
your consent, and an item can go back to its previous version. Migration 0038.

### New: a reminder before a return is due

Consumers can notify two days before the last day to hand a return in ("Return due soon").

### New: a theme for every carrier

87 themes, light and dark, made from each carrier's own website. They come with the server: choose
one under Providers → Available → Carrier themes, and it appears in the theme menu.

### Fixed: a blocked request is never "not found" (providers 1.0.10)

Trunkrs, Paack, Colisweb, Hermes, DHL Iberia, GLS North America and BOX NOW no longer take a refused request
for an unknown parcel. Accounts ask for at most 25 parcel details per run, and unrecognised texts
are recorded without names, places and numbers.

### New: choose which providers read an inbox's emails

An inbox's card lists the providers that read emails, with their sender domains and a switch each.
"Read old emails again" can be limited to one provider, the parcel page says which provider found a
parcel in an email, and the install dialog lists the sender domains a provider would get emails
from. Provider manifests may narrow their emails down (`from_local`, `subject`, `body_contains`)
and set a `priority`. Migration 0037 (`parcel_connections.read_by`).

### Changed: provider logos come from the carrier's own address

No logo is bundled any more (the eight from simple-icons are gone). A provider's manifest names
its carrier's logo address (`logo_url`); the server fetches it through a logo proxy (only those
hosts, cached in `<data>/logos`, SVG served under a no-script policy). A logo that cannot be had
shows the monogram, as for carriers without one.

### New: the parcel timeline

"Tracking history" is now "Timeline" and tells the parcel's whole story, newest on top (the API
sends it oldest first): when the
order was placed and how its status moved on, the carrier's scans, the courier map's updates
("2 stops away"), and the order's returns and refunds. Each courier-map change keeps where the
courier was (latitude and longitude; the live position itself stays in memory as before). Order status changes, courier-map updates
and return and refund changes are now kept with their time (migration 0035, `timeline_entries`);
older ones are told from what is stored (order date, return start, issued refund, delivery time).
`GET /api/v1/parcels/{id}` has `timeline`.

### New: "Usually arrives", learned from earlier parcels

The server learns how long earlier parcels took from each step to delivery (the scan's text or
status, or the courier map's stops away) and predicts when a parcel arrives from its newest step:
for the courier map's last stops from earlier couriers as far from home with as many stops left,
for scans from earlier parcels at the same place (one depot takes longer than another); else from
the same step anywhere for that carrier, else for all carriers, only counting parcels that were still on their way after as
long as this one. When that is far from the carrier's or shop's expected delivery, or there is
none, the parcel page shows it in its own box. `GET /api/v1/parcels/{id}` has `prediction`.

### Changed: one picture per parcel and order, made from its item pictures

The server draws a parcel's or order's item pictures into one picture: one alone, two side by
side, three as two on top and one across the bottom, then rows of three, more than nine as eight
and "+N"; each scaled whole onto white. It replaces the carrier's or shop's monogram ("AMA")
wherever a parcel or order is shown: the parcel table, cards, the order cards and both detail
pages. A parcel only uses the pictures of its own items. New: `GET /api/v1/orders/{id}/picture`.

### Changed: one theme picker

The header's Theme and Mode pickers are one: Automatic (the default theme, light or dark as the
device prefers) or one look, a theme in one of its variants ("Open Parcels · Dark", "Paper"),
which then stays whatever the device prefers. A theme other than the default one kept with the
old automatic mode keeps the variant the device preferred when this version first loads.

### Changed: the parcel page

The page fits the window at any size, also with a notice above it; only the panels scroll. A long
title gets a smaller heading, and "Mark delivered", the status and Archive/Delete sit on their own
line under it. Details without a value (pickup point, sender, order) are left out.

### New: the proof-of-delivery photo (providers 1.0.8)

When a carrier shows a delivery photo (Amazon: on the tracking page once delivered), the server
downloads it right away, since its address expires (Amazon's after 3 days), and the parcel page
shows it in the "Delivered" card. Photos live in their own file cache (`<data>/delivery-photos`,
up to 2 GB, oldest pruned first), not in the database; the parcel keeps only the first address
(migration 0036). New: `delivery_photo` on parcels and `GET /api/v1/parcels/{id}/delivery-photo`.

### New: Home's postcode for carriers that need it

The Home search in Settings now also keeps the address's postcode and country (editable). Carriers
that look parcels up by the recipient's postcode (GLS, Mondial Relay, bpost, Evri, Colis Privé,
Dynalogic, Paack, TIPSA, Trunkrs) use it when their connection has none, and only when they serve
Home's country; a connection's own postcode still wins. Providers get it only when their manifest
declares `home_postcode`. Mondial Relay's setting is now `postalCode` like every other carrier's
(OP-115); migration 0036 moves saved settings over.

### Fixed: an order line appeared twice once it shipped

A shop line known by its title alone (Amazon, not shipped yet) was added a second time when the
shop later named it by its own id, so the order and its picture showed the item twice. The line
now takes the id; migration 0036 merges lines already stored twice.

### Changed: Amazon's courier map says why it gave no position

A courier-map reading without a position is logged with its reason (`no_token`, `no_session`,
`refused`, `no_details`) instead of being dropped silently.

### Fixed: Amazon's courier map was never read (providers 1.0.7)

The live courier position of Amazon's own deliveries never showed: the provider sent the map the
wrong one of the page's tokens (`aapi` instead of `window.csrfToken`) and a JSON body where the
map expects a form, and Amazon's refusal was dropped without a word. The courier's position is
also kept at "You're the next stop" now.

### Fixed: an Amazon line that shipped stood beside its shipment for six hours

A line not shipped yet is its own parcel until Amazon lists the shipment it goes out in. The line's
parcel then waited for the removal grace period (6 hours) beside the shipment. Once a complete
listing no longer has it and exactly one listed parcel of the same order carries all its items,
it is now folded into that shipment at once, history and timeline included. A folded parcel's
order lines now move to the parcel it is folded into (they were left in no parcel).

### Fixed: an order showed the bag icon although its parcels had item pictures

An order line without its own picture now takes the picture of the same item in one of the
order's parcels, so the order's picture is drawn from it too.

### Fixed: "Carrier lookup: waiting for the carrier, not asked yet" on a parcel its own shop lists

A parcel whose carrier is also the shop listing it (Amazon) was never asked through public
tracking, so the page kept saying it waited for the carrier. Such a parcel now counts as found
since it was first listed, as one listed by a carrier account already did, without "not asked
yet".

### Faster: sorting by expected delivery and deep order pages

Migration 0034 adds indexes for the expected-date sort and the order list's date; parcel counts are
one query. On a Raspberry Pi 4 at 10,000 parcels and 5,000 orders the expected-date sort is twice
as fast (102 ms p95) and orders at offset 2000 about 30 % faster (169 ms); see
`docs/performance.md`.

### Fixed: a shop's parcel appeared twice when its tracking number changed

A shop or account connection that first lists a shipment under its own id and later under the
carrier's number (Amazon, once the tracking page names it) made a second parcel, the first one
only going away after the removal grace period. The server now also finds the parcel by the
connection's own reference for that listing and gives it the new number.

### Fixed: Amazon lines not yet shipped still appeared twice (providers 1.0.5)

Amazon reorders an order's lines between reads, so keying a line by its place in the order
(providers 1.0.4) still moved it to a new parcel. Such a line is now keyed by its item (`<order>-`
and a short hash of its title). Its key changes once more with this update.

### Fixed: an Amazon line not yet shipped appeared twice (providers 1.0.4)

On the orders page's line layout, a line not yet shipped has neither a shipment id nor a line id,
and its parcel was keyed by the line's place on the whole listing. A newer order above it moved
it, so the same line showed up as a second parcel until the removal grace period took the first
one away. Such a line is now keyed by its place within its own order (`<order>-line<n>`). Its key
changes once with this update: the parcel from before is removed after the grace period (6 hours)
or can be deleted by hand.

## 2.0.0 (2026-11-28)

The first release of the rewrite. The tags `2.0.0`, `2.0` and `latest` point to it on Docker Hub
(`bluscream1/open-parcels`) and on GHCR (`ghcr.io/open-parcels/open-parcels`, the mirror, and
`ghcr.io/bluscream/open-parcels`, where `latest` was version 1 until now).

**Upgrading from version 1:** version 2 does not read version 1's database on its own. A container
on `ghcr.io/bluscream/open-parcels:latest` starts version 2 with an empty database next to the old
`data.db`, which stays as it is. Carry the data over once with the legacy import (README,
"Migrating": copy `data.db` to `old.db` in the data volume, run `import-legacy.js` with `--dry-run`,
then without it), and sign in to Amazon and AliExpress again. To stay on version 1 for now, pin the
image to `ghcr.io/bluscream/open-parcels:1.0.10`, the last version 1 release.

The sections below list what changed during the 2.0.0 development builds (`2.0.0-dev.<date>`).

### Fixed: Amazon "Import history" stopped at once (providers 1.0.3)

The job failed right after it started with "Amazon's orders page lists no years", recorded as
`unexpected`. The provider reads the orders page with a mobile browser's User-Agent, and that
page has no time filter (`select#time-filter`), from which the job took its years. Without the
filter the job now reads the current year and goes back one year at a time until a year shows no
order (an empty current year is passed), down to "Oldest year". Paging followed `startIndex`
links the page no longer has (it pages with `page=<n>`); polling runs and the import follow the
"next" link now, so the poll reads its second orders page again. A page that changed its shape
now fails a job with the reason `page_changed` ("The carrier changed a page the provider reads")
through the new provider API error `PageChangedError`, instead of `unexpected`. Manual step:
resume or restart the failed "Import history" job after the update; it starts over (its
checkpoint changed shape).

### Fixed: Amazon reads the current orders page (providers 1.0.2)

Amazon's orders page now lists each order as an order card (order placed, total, order number,
one delivery box per shipment with its status, items, return window and "Track package" link).
The provider only knew the older compact order lines, so polls found no order and still ended
"ok": no order since then got a date, a total or its delivery from the poll. It now reads order
cards (English and German accounts) and the compact lines alike, reads the first two orders
pages, and reports each order with placed date, total and status (`delivered`, `shipped`,
`cancelled`), its parcels with the placed date and the return window ("Return window closed
on …", "Return, Replace or Withdraw: Eligible through …"). "Import history" reports the same.
Manual step: orders older than the first two pages are not read by the poll; run "Import
history" once on the Amazon connection to bring them up to date (no database migration: only
Amazon knows which of them were delivered or cancelled).

### Added: the Providers page, the registry and installs from git repositories

A Providers page lists the installed providers, themes and consumers with their tier (Built in,
Verified, Custom, Community · unreviewed) and what can be installed: verified items from the
signed registry (`open-parcels/open-parcels-registry`) and community repositories with the
GitHub topic `open-parcels-provider` (yellow, with a warning and a review-prompt copy button).
"Install from URL" checks a GitHub, GitLab or Gitea repository at a release tag or commit.
Themes install; code providers and consumers are listed but refused until installed code can
run. Auto-update is on for verified installs and opt-in for custom and community ones. New API
routes under `/api/v1/providers/` (admin for changes), the `install_refused` error code, the
settings `OPENPARCELS_PROVIDERS_REMOTE`, `OPENPARCELS_PROVIDERS_COMMUNITY` (both on) and
`OPENPARCELS_REGISTRY_URL`, and the `installs` table (migration 0033).

### Changed: the built-in providers come from open-parcels-providers

The 89 built-in providers moved to their own repository,
[`open-parcels/open-parcels-providers`](https://github.com/open-parcels/open-parcels-providers)
(one folder each, listed by its repo manifest, one version for the repository). The server
vendors release `1.0.0` (`server/vendor/`, pinned by SHA-256 in `server/package.json`) and lays
it out with `npm run providers`, which `npm ci` runs. Nothing changes for users. Manual step for
existing checkouts: run `npm ci` (or `npm run providers`) after pulling, since
`server/src/carriers/` is no longer tracked.

### Added: the parcel list is searched, sorted and counted by the server

`GET /api/v1/parcels` takes `q` (every word must appear in the tracking number, label, carrier,
status, the carrier's status text, an item name or the order's shop, number or name) and `sort`
(`updated_at`, `name`, `status`, `lookup`, `carrier`, `expected`; `-` for descending; default
`-updated_at`). Without them it answers as before, so the Home Assistant integration's full sync
is unchanged. `GET /api/v1/parcels/counts` gives the parcels on the way, delivered and archived,
per carrier and per connection. The web UI's parcel table loads 200 parcels per "Show more" (the
count reads "200+"), the map loads only the parcels on the way, and the Connections page reads
the counts instead of every parcel. Sorting is by one column; links with `?sort=label` or
`?sort=eta` fall back to the newest change first (the columns are `name` and `expected` now).

### Changed: the Status page's database error is a code

`GET /api/v1/status` reports why the database does not answer as `database.error`, a code
(`busy`, `corrupt`, `no_space`, `read_only`, `cannot_open`, `failed`; the server log has the
details), instead of the driver's English message in `database.detail`, which is gone. The web
UI shows its own text in English or German. The Home Assistant integration does not read it.

### Fixed: dialogs announced a second page banner

A dialog's title bar was a `<header>`, which outside the main content is a banner landmark, so
screen readers listed two page banners while "Track a parcel" was open. It is a plain block now.

### Added: returns of other shops, PayPal refunds matched to orders (rules 2.0.0-dev.17)

What a return or refund email says about the return (return-by day, drop-off options, cost,
refund, label link, the shop's return id and reason, how far it is) is now read by the rules
(`EmailParseResult.return`), for every return rule and every provider's rules; the server's own
readers are gone. Return emails of shops no rule knows ("Return requested for order #1042") start
or update that order's return under the sender's domain. PayPal refunds that quote the shop's
invoice id join that order; those that name none are matched by the purchase's total and the
payee, and touch nothing when that is ambiguous. BerryBase delivery emails mark the order
delivered. A shop's order email whose tracking number belongs to a carrier no rule knows now
files the parcel under the first fallback service (dropped as before without one).

### Added: "Read old emails again" on inboxes

Every inbox has the action "Read old emails again" (input: days, default 365): a heavy,
resumable job that reads the inbox's emails of those days again in paced batches, so past
orders, parcels and returns appear (after "Clear data", or for an inbox added with a short first
sync). What it finds is stored as history, like an import. `GET /api/v1/inbox-form` gains
`actions`; `GET /api/v1/connections/{id}/actions` lists it for inboxes. Job batches may now carry
returns (`ActionBatch.returns`).

### Added: fallback services on your own network

The universal lookup's new setting "Allow an address on your own network" (off by default) lets
that connection reach its server at a LAN address; every other non-public address stays refused.
A manifest's `config` network entry declares such an opt-in with `private_network_opt_in`.

### Added: consumers and notification rules

Consumers send notifications about parcels to a service the user chooses
([`docs/consumers.md`](docs/consumers.md), decision record 0005): ntfy (with click link and view
action), email over SMTP (HTML and text), a webhook (JSON signed with HMAC-SHA256 in
`X-Open-Parcels-Signature`) and Apprise via `apprise-api`. Each has notification rules (events,
directions, connections, quiet hours, an hourly or daily digest, English or German) and a "Send
test notification" button on the new Consumers page. Notifications come from the live event
outbox, one per parcel state change however many connections report it, with retries and backoff
per consumer; the Status page shows each consumer's last delivery (`GET /api/v1/status` gains
`consumers` and the `consumers` check). Database migration 0031 adds the tables; nothing is sent
until a consumer is added, and the first start does not send old news.

### Changed: Home Assistant import markers with an unkeyed fingerprint become adopted

The HA importer no longer recognises the unkeyed credential fingerprint that versions before
2026-11-19 stored. Database migration 0032 rewrites such markers (last written before the keyed
fingerprint shipped) into adopted markers: they cannot be re-keyed, because the fingerprint hashes
the sign-in data as Home Assistant had it, which the database does not hold, and deleting them
would make a re-import create a second connection. A re-import now keeps those connections, labels
and tokens as they are; a Home Assistant sign-in changed since is not carried over, so sign in
again in the web UI if needed.

### Changed: themes, and the light/dark setting becomes the mode

The header's light/dark-only setting is replaced by two settings: Theme (the default theme or an
installed one) and Mode (Automatic, Light, Dark); see [`docs/themes.md`](docs/themes.md). The
stored choice moves to the mode by itself on the first start (`system` becomes Automatic) and the
old local-storage key is removed. Themes are declarative manifests checked on load (schema,
contrast, bundled files only); the server ships the default theme and the example theme Paper
(`GET /api/v1/themes`). The web UI's styles now use design tokens only, so status tags, map
markers and lines follow the theme.

### Changed: DPD Germany, UPS, FedEx, USPS, Evri and Canada Post read their own emails (rules 2.0.0-dev.16)

The next step of splitting the shared rules ([`docs/rules-split.md`](docs/rules-split.md)): the
shipping email rules of DPD Germany (`dpd.de`, `dpd.at`), UPS, FedEx, USPS, Evri (`evri.com`,
`myhermes.co.uk`) and Canada Post and their fixtures moved out of `open-parcels-rules` (released
as `2.0.0-dev.16`) into those providers, whose manifests now name their sender domains. Routed
emails read exactly as before; as with Amazon, DHL and Hermes, an email from those senders that
fails the DKIM/DMARC check is no longer read by their rules.

### Changed: Amazon, DHL and Hermes read their own emails (rules 2.0.0-dev.15)

The first step of splitting the shared rules ([`docs/rules-split.md`](docs/rules-split.md)):
providers may bring email rules (`emailRules`, the rules' email rule format) instead of
`parseEmail`, which the core runs with the shared engine. Amazon's order, shipping, return and
dunning rules, DHL's and Hermes' shipping rules and their fixtures moved out of
`open-parcels-rules` (released as `2.0.0-dev.15`, with the new `withEmailRules`) into those
providers, whose manifests now name their sender domains. Routed emails read exactly as before;
an email from those senders that fails the DKIM/DMARC check is no longer read by their rules
(turn the inbox's sender check off for a mail server that adds no `Authentication-Results`).

### Added: per-inbox sender check switch

Inboxes get the setting "Check senders (DKIM/DMARC)" (`checkSenders`, on by default). Off, for a
mail server that adds no `Authentication-Results` header, that inbox hands emails to the provider
of their sender's domain without the DKIM/DMARC check. Stored inboxes keep the check on.

### Added: email routing to providers

Inboxes hand an email to the providers whose manifest names its sender's domain
(`email.from_domains`, exact or `.suffix`; webmail domains are refused), once the receiving mail
server's topmost `Authentication-Results` header says DKIM (aligned with the sender) or DMARC
passed. The provider's `parseEmail` gets the email without network, sign-in data or session, in
both isolation modes (sandbox method `parseEmail`). An email a provider read is not read by the
shared email rules as well, so one email never gives a parcel twice; an email no provider read
(ignored, failed, unauthenticated, unknown sender) goes to the rules as before. The new live
setting `OPENPARCELS_EMAIL_ROUTING` (on by default) switches routing off. The demo shop is the
first provider that reads email ([`docs/provider-manifest-and-sandbox.md`](docs/provider-manifest-and-sandbox.md) §3).

### Added: Amazon "Import history"; imported history is flagged, quiet and kept

Amazon shop connections get the action "Import history": every year of the orders page, newest
first, paced (6–10 s a page, a 2-minute break every 25 pages, an hour's rest after 300), resumable
from a checkpoint after every batch, and the link "Your orders"
([`docs/connection-actions-and-jobs.md`](docs/connection-actions-and-jobs.md) §6, §7). What a job
stores is history: parcels and orders get `imported_at` (migration 0030), the live events of a
job's batch carry `imported: true`, new parcels delivered more than 30 days ago are stored
archived without events, each batch fires the new live event `parcel.imported`, and retention
never deletes imported parcels. The HA integration (updated in lockstep) fires no Home Assistant
event for imported live events and reloads after `parcel.imported`.

### Changed: cancelling a job drops its request in flight

A job's requests are bound to its cancel: the one waiting or in flight is dropped at once and every
further one refused, instead of the job stopping only at its next progress, results or checkpoint.
Providers get `ActionContext.wait(ms)` for paced rests (sandbox capability `job.wait`).

### Added: connection actions and jobs

Providers declare actions in their manifest (`actions`): links ("Your orders") and tasks that run
as resumable **jobs** with progress, cancel, resume and start over
([`docs/connection-actions-and-jobs.md`](docs/connection-actions-and-jobs.md)). New: table `jobs`
(migration 0029); `GET /api/v1/carriers` lists each provider's `actions`;
`GET /api/v1/connections/{id}/actions`, `POST /api/v1/connections/{id}/actions/{action}`,
`GET /api/v1/jobs`, `GET /api/v1/jobs/{id}`, `POST /api/v1/jobs/{id}/cancel|resume|restart`;
live events `job.queued`, `job.started`, `job.progress`, `job.paused`, `job.finished`; error codes
`no_such_action`, `action_unavailable`, `action_cooldown`, `invalid_input`, `job_running`,
`job_state`. The web UI shows actions and the newest job on each connection card; the HA
integration adds action buttons, a job sensor per connection, the services
`open_parcels.run_action` and `open_parcels.cancel_job`, and the Home Assistant events
`open_parcels_job_paused` and `open_parcels_job_finished` (HA integration updated in lockstep:
it reads `/jobs` on every load). The demo courier has "Import history" to try them.

### Changed: the pool checks a finished sign-in's secret itself

With `OPENPARCELS_PROVIDER_ISOLATION=pool`, the secret a sign-in finishes with is validated again
against the provider's schema in the server, not only in the sandbox child, before it is stored.

### Added: `OPENPARCELS_PROVIDER_ISOLATION` runs the built-in providers in a sandbox

`pool` runs every built-in provider in one separate Node process under the permission model: no
files beyond its own code, no network, no child processes. It reaches the carriers only through
the server, which checks every request against the provider's manifest, and gets a connection's
settings, sign-in data and session only for the call that needs them. The default, `off`, keeps
them in the server's process ([`docs/provider-manifest-and-sandbox.md`](docs/provider-manifest-and-sandbox.md)
§2 says why). Environment only; nothing changes in the API apart from the new setting key.

### Added: provider manifests; providers reach only the hosts they declare

Every built-in provider has a manifest (`server/src/carriers/<folder>/open-parcels-provider.json`,
format in [`docs/provider-manifest-and-sandbox.md`](docs/provider-manifest-and-sandbox.md)): its
name, countries, connection kinds, live and fallback capabilities, and its permissions (network
hosts with a reason, image hosts, secret kinds, session store, User-Agent override). The server
checks each manifest against its code at start-up and refuses every request, and every redirect
hop, to a host the manifest does not list. Nothing changes in the API.

### Added: live events `token.used` and `health.changed`

- `token.used` (`{kind: "token" | "login", id, last_used_at}`) when an API token or token login
  is used, at most once per touch interval; kept 15 minutes like other short-lived events.
- `health.changed` (`{status, checks}`) when the overall status, a check or an inbox's connection
  changes; the server compares once every 30 seconds.

The Tokens and Status pages no longer poll every 30 seconds; they refresh on these events.

### Added: the inbox forms come from the server

`GET /api/v1/inbox-form` returns the inbox's configuration and sign-in forms as JSON Schema, in
the language asked for, like a carrier's in `GET /api/v1/carriers`. The web UI no longer keeps
its own copy of them.

### Changed: faster lists at 10,000 parcels

Measured with 10,000 parcels and 5,000 orders in a 384 MB container
([`docs/performance.md`](docs/performance.md)): every list endpoint stays under 200 ms p95.
Migration `0028-list-order-index` adds an index for the parcel list's order; parcel and order
visibility is checked once per query instead of per row. The web UI's parcel table and order list
draw 200 entries at a time with a "Show 200 more" button; search and counts cover all of them.

### Fixed: the v1 import's dry run on a fresh installation

`import-legacy --dry-run` (README, "Migrating") failed with "There is no encryption key" until the
server had started once. On an installation without a key and without a database it now runs with
a throwaway key and still creates nothing. Checked on a copy of a real v1 database; a made-up v1
database of the same schema is now part of the tests.

### Added: a searchable connection picker with provider logos

"Add a connection" opens a picker like Home Assistant's "Add integration": a search over name,
aliases and countries (in the page's language, accents ignored), one row per provider with its
logo, country badges and a chevron, and the inbox and fallback services in their own section.
Arrow keys move between rows, Enter in the search picks the first match; on phones the picker
fills the screen.

- `GET /api/v1/carriers` lists `aliases` (other names to search for) and `logo`: the path of the
  provider's bundled logo with its content hash (`/api/v1/carriers/<id>/logo?v=<hash>`, cached for
  good, no login needed), or null; the web UI then draws a monogram tile.
- Logos live in `server/logos/` with their source and licence per file in `manifest.json`. The
  first ones come from simple-icons (CC0): DHL, DPD, FedEx, Hermes, Shopee Xpress, UPS, USPS and
  Vinted Go. Carrier marks identify the carrier only.

### Changed: a third smaller image, Tailscale on demand

The amd64 image went from 427 MB to 284 MB (−143 MB): Tailscale is no longer in the image, npm,
npx and corepack are removed, and the server and its tools are ESM bundles (`server/dist`) next to
only the native modules (better-sqlite3, sharp; 22 MB instead of the whole `node_modules`). The
build starts the bundled server once and fails if it does not answer ready.

**Tailscale users:** nothing to change. The first start with `TS_STATE_DIR` set downloads the
pinned Tailscale release (SHA-256 checked) into `tailscale/<version>/` in the data folder, so that
start needs internet access once; without it, place the archive there by hand (README, "Tailscale").
The tools keep their paths (`node server/dist/tools/restore-backup.js` and the importers).

### Added: token logins, CORS and delta sync for clients elsewhere (decision record 0004 §6)

- **Token logins** for clients without cookies (a web UI on another origin, the Android app,
  client libraries): `POST /api/v1/logins` with the admin or reader password returns a 15-minute
  access token and a refresh token; `POST /api/v1/logins/refresh` rotates both,
  `POST /api/v1/logins/logout` ends the login. A refresh token used twice ends its login. Logins
  are listed and ended on the Tokens page (`GET`/`DELETE /api/v1/logins`) and end when a password
  changes. API tokens are unchanged; how both relate: decision record 0003 §6.
- **`OPENPARCELS_CORS_ORIGINS`**: exact origins (never `*`) that may call the API from a browser,
  without cookies. Changeable on the Settings page.
- **Live event stream with a token login:** `GET /api/v1/events?access_token=<access token>` for
  browsers' EventSource; API tokens still go in the `Authorization` header only.
- **Delta sync:** `GET /api/v1/sync?since=<cursor>` returns the parcels, events, orders, returns
  and connections changed after the cursor and the deleted ones ([`docs/sync.md`](docs/sync.md)).
  Migration `0027-sync-changes` lists every existing row once, so a client's first sync gets
  everything. Events now carry `updated_at` in the database.
- Unchanged items and order lines are no longer rewritten on every provider run, so return items
  keep their link to the order line.
- `docs/openapi.json` is published with each release ([`AGENT.md`](AGENT.md), "The API contract").

### Changed (breaking): one word per concept ([`docs/glossary.md`](docs/glossary.md))

Code, API, database, live events, web UI and docs now use the glossary's terms. The old names are
**gone, not deprecated**: the server neither sends nor accepts them.

| Old (removed)                                                                       | New                                                                              |
| :---------------------------------------------------------------------------------- | :------------------------------------------------------------------------------- |
| `/api/v1/sources…`                                                                  | `/api/v1/connections…`                                                           |
| `plugin` (connection, connection ref; `POST /api/v1/connections` body)              | `provider` (required when adding a connection)                                   |
| `source_kinds` (`GET /api/v1/carriers`)                                             | `connection_kinds`                                                               |
| parcel `sources` with `source_id`                                                   | `connections` with `connection_id`                                               |
| `barcode` (parcels, orders' parcels, calendar entries; `POST /api/v1/parcels` body) | `tracking_number` (required when adding a parcel)                                |
| `planned_from` / `planned_to`                                                       | `expected_from` / `expected_to`                                                  |
| `direction` `incoming` / `outgoing`, `legacy_direction`                             | `direction` `receiving` / `sending`                                              |
| live events `source.*`                                                              | `connection.*`                                                                   |
| live events `parcel.outgoing_registered` / `parcel.outgoing_delivered`              | `parcel.sending_registered` / `parcel.sending_delivered`                         |
| `positionAt` in `parcel.live_position`                                              | `position_at`                                                                    |
| `invalid_source`, `source_backing_off` error codes                                  | `invalid_connection`, `connection_backing_off` (same HTTP statuses, 400 and 429) |
| web UI address `/sources`                                                           | `/connections` (no redirect)                                                     |

**Stored data is migrated on start:** migration `0019-glossary-names` renames tables, columns and
directions; `0020-ha-import-markers` rewrites Home Assistant import markers to the new shape. Live
events stored before the upgrade are dropped, so a client reconnecting with an older
`Last-Event-ID` gets `resync` once and reloads over REST.

**What clients must do:** use the new names above. The Home Assistant integration, the Home
Assistant app and the browser extension are released in lockstep with this server version; an
older Home Assistant integration stops seeing connections and live events until it is updated.
Scripts that call the API by hand must switch paths and fields; nothing else is needed.

### Added: the web UI in English and German

The web UI follows the browser's language (English or German) and can be set under
**Settings → Language**; dates, times, numbers and amounts are formatted in the user's locale.
German texts use the German terms in [`docs/glossary.md`](docs/glossary.md). Error texts written
by individual providers or carriers stay as they are.

### Changed (breaking): error bodies carry `params`, the UI shows its own texts

Every error body is now `{ error, message, params }`. `error` is one of a fixed list of codes (see
`docs/openapi.json`); `message` stays an English explanation for scripts and logs; `params` holds the
values a client's own text needs (`resource` for `not_found`, `seconds`, `reason`, `detail`, …). The
web UI shows an English or German text per code instead of the server's message.

- Fastify's own refusals (unknown content type, bad JSON, body too large) are `invalid_request`
  with the status they had, no longer `fst_err_…` codes.
- A failed backup before deleting everything is `delete_backup_failed` (was `backup_failed`).
- `DELETE /api/v1/settings/config/{key}` for a key that is no setting stays 404 `not_found`; other
  refusals of that call are 400 `invalid_setting` with a `reason`.

### Changed (breaking): server texts by language, setting groups as ids

- `GET /api/v1/settings/config`: `group` is an id (`storage`, `server`, `security`, `tracking`,
  `retention`, `backups`, `map`; was the English name, e.g. `Storage`) and `key` is a fixed list.
  `description` stays English; the web UI has its own text per setting key.
- The server reads `Accept-Language` (English or German, English otherwise) for the texts it
  writes itself: sign-in flow labels, sign-in step texts and field labels, the `title` and
  `description` of every field in `config_schema` and `secret_schema` (`GET /api/v1/carriers`,
  `GET /api/v1/connections/{id}/sign-in/flows`), and map layer `label` and `attribution`
  (`GET /api/v1/map/layers`). Every provider form field now has a `title`. A flow without its own
  label is named `No sign-in`, `Username and password` or `API key` (was its type).
- Calendar entries (`GET /api/v1/calendar`) add `drop_off` and `cost`, shaped as on the return
  (parcels: `[]` and `null`), for clients with their own texts.

**What clients must do:** read setting groups as ids. The Home Assistant integration does not use
them.

### Changed (breaking): codes instead of English texts for states and errors

- Calendar entries (`GET /api/v1/calendar`) lose `details` (the English drop-off and cost lines):
  clients build their own text from `drop_off` and `cost`. The ICS feed writes its summaries and
  descriptions in English or German, chosen by `?lang=en|de` on the feed address, else by
  `Accept-Language`, else English; statuses are words now (`Status: Out for delivery`, was
  `out for delivery`) and `Tracking:` reads `Tracking number:`.
- Connections (`GET /api/v1/connections`, `/api/v1/status`) and connection live events lose
  `state_detail` / `detail`. `state_reason` is a code (`not_run_yet`, `not_signed_in_yet`,
  `sign_in_rejected`, `sign_in_unreadable`, `imported_without_sign_in`, `rate_limited`, `captcha`,
  `invalid_config`, `provider_missing`, `update_failed`, `provider_idle`,
  `inbox_sign_in_rejected`, `inbox_settings_invalid`, `inbox_unreachable`); what a provider or
  carrier wrote (an HTTP status, why it did nothing, a settings complaint) comes as
  `carrier_message`, untranslated.
- `/api/v1/status`: `scheduler.last_error` is the code `cycle_failed` and `backups.last_error`, the
  backup result's `error` (`/api/v1/data/backups`, `backup.finished`) and the `error` param of
  `backup_failed` / `delete_backup_failed` (was `detail`) are `no_space`, `permission_denied`,
  `read_only`, `not_a_folder` or `failed`. The server log keeps the full error.
- The web UI shows its own English or German text for every code.
- `GET /api/v1/settings/config`: a setting's `source` `app` is now `ha_app` (an option of the HA
  app), so "app" never stands alone.

**Stored data is migrated on start:** migration `0025-state-reasons` maps the stored English texts
to codes (the provider's part of "The last update failed: …" moves to `carrier_message`), drops
`state_detail`, sets a stored failed backup's error to `failed`, and empties the outbox (clients
resync once).

**What clients must do:** read `state_reason` and `carrier_message` instead of `state_detail` /
`detail`, and build calendar texts from `drop_off` and `cost`. The Home Assistant integration 0.8.0
does both and is released in lockstep.

### Changed: backups are private, versions name their commit

- Backups (and the unfinished `.partial`) are written with mode 0600 and the backup folder with
  0700; on start, the server restricts backups written earlier the same way.
- Versions are `2.0.0-dev.<date>` until 2.0.0. The image bakes in its commit
  (`OPENPARCELS_COMMIT`, a build argument); `GET /api/v1/status` and diagnostics return it as
  `commit`, and the Status page shows `Version 2.0.0-dev.20261125 (abc1234)`.
- `GET /api/v1/status` returns `install_id`, a random id kept for the life of the install, so
  clients such as the Home Assistant integration can recognise the same server (HA-010).

### Changed: third-party services (OP-079)

- **Background place lookup is off by default** for new installs (`OPENPARCELS_GEOCODING`).
  Migration `0023-geocoding-opt-in` saves `true` as a Settings page value for an existing install
  that ran with the old default and does not set the variable in its environment, so nothing
  changes there until you switch it off under **Settings → Map**.
- New settings: `OPENPARCELS_GEOCODING_URL` (Nominatim-compatible search endpoint),
  `OPENPARCELS_CONTACT_EMAIL` (added to the User-Agent), and `OPENPARCELS_MAP_OSM_URL`,
  `OPENPARCELS_MAP_TOPO_URL`, `OPENPARCELS_MAP_EOX_URL` to move the built-in layers elsewhere.
- The tile cache honours `Cache-Control` / `Expires` (a week when absent) and refreshes stale tiles
  with conditional requests. Tiles cached before keep aging by their file time.
- The OpenStreetMap credit links "Report a map issue"; the satellite layer is labelled
  "non-commercial use only" and credits the imagery year it serves; the address search shows the
  OpenStreetMap/ODbL credit. Terms and switching: [`docs/third-party-services.md`](docs/third-party-services.md).

### Removed (breaking): unused older routes (OP-059)

- `GET /tiles/{z}/{x}/{y}.png` (use `GET /tiles/osm/{z}/{x}/{y}`), and
  `POST /api/v1/connections/{id}/sign-in/start` / `…/sign-in/finish` (use the sign-in attempts:
  `POST …/sign-in/attempts`, then `…/attempts/{attempt}/continue` with `{"input": {"pasted": "…"}}`). No
  client of ours called them.
- Migration `0024-dead-schema` drops the unused `image_cache` table and the never-read
  `parcels.dimensions` and `parcels.manual_until` columns.

### Fixed

- **A carrier host that answers 429 (or 503 with `Retry-After`) is left alone by every
  connection** until the pause it asked for is over (at least 60 s, at most 24 h). Before, only
  the connection that met the limit waited, and a second account, a live read or a sign-in step
  could ask the same host again at once. The pacing of every provider is documented in
  [`docs/third-party-services.md`](docs/third-party-services.md).
- An inbox whose mail server accepts the connection but fails every sync backs off up to 15
  minutes instead of reconnecting every 30 seconds: the backoff now resets only after a whole sync.
- The web UI refreshes when retention archives a parcel (`parcel.archived`) and when an email
  starts an order (`order.created`); it ignored both before. The stream's message types are now
  listed in the API document, so the UI's handling is checked against the server's list (OP-052).
- `X-Next-Offset` on `GET /api/v1/parcels` is sent only when another page really follows, not on
  every full page (OP-053).
- Diagnostics, the API document and every User-Agent report the running version from
  `server/package.json` instead of three hard-coded ones (OP-056).
- Folding a shop's parcel into its carrier's keeps the time the owner set a manual status
  (`manual_at`) with that status (OP-058).
- **Live courier sessions survive a restart.** A stored session now names the connection that
  follows it, so the first run of another connection of the same parcel no longer ends it
  (migration `0022-live-state-connection`; sessions stored before the upgrade are dropped once and
  start again on their connection's next poll).
- Connections leaving the quiet window poll a few minutes after 00:00 and 06:00 instead of on the
  hour; a stale map tile is served at once while it refreshes in the background; parcel collages
  are only cached when every picture loaded, and pruned after 30 days; API tokens record their use
  at most once a minute.

### Added

- **Scheduled database backups** while the server runs (`OPENPARCELS_BACKUP_HOURS`, default 24;
  `OPENPARCELS_BACKUP_KEEP`, default 7; `OPENPARCELS_BACKUP_DIR`, default `backups/` in the data
  folder; all three also under **Settings → Backups**). A Backups card on the Settings page shows
  the newest result and the files kept and has **Back up now**; `GET`/`POST /api/v1/data/backups`;
  live event `backup.finished` (`ok`, `reason`, `file`, `bytes`, `error`). A restore tool,
  `node server/dist/tools/restore-backup.js <file> [--dry-run] [--force]`, checks a backup and puts
  it in place with the server stopped (README, "Backups and restore"). "Delete everything" now uses
  the same backup and deletes nothing when it fails (500 `backup_failed`); its backups count
  towards the number kept.
- **Status of every part:** `GET /api/v1/status` (readers) lists every connection and inbox with
  its state, failures, next run and any pause a carrier asked for, the scheduler, the live event
  stream and backups; `GET /api/v1/health` (public, no details) answers `ok`, `degraded` (a
  connection or inbox in error or needing sign-in, failing backups, a stalled scheduler) or
  `unavailable` (503, the database does not answer). `/api/v1/health/ready`, which the Docker
  health check uses, still only checks the database, so a carrier's bad day never marks the
  container unhealthy. The Status page shows all of it and refreshes on live events.
- [`docs/decisions/0003-accounts.md`](docs/decisions/0003-accounts.md): one household per
  installation (admin and reader password, API tokens), no user accounts.

- **Orders from order emails.** Inbox connections now act on the rules' order emails
  (`order_placed`, `order_confirmed`, `order_shipped`, `order_delivered`, `order_cancelled`):
  confirmations of AliExpress, Temu, eBay, MediaMarkt, Mindfactory, reichelt, Netto Online,
  Rasppishop, KSP, Shopify shops and the digital stores start an order with its items and date,
  later emails move it on, and an order email's tracking numbers are filed under its order.
  Orders merge by shop and order number; a PayPal receipt that quotes a shop's reference joins
  that shop's order (whichever email comes first) and keeps its own order only while no shop
  claims the number. Shops on Shopify are named after the sender, so two shops' `#1042` differ.
- Order statuses `cancelled` (nothing of it arrived) and `refunded` (money back without a
  return); both archive the order. An order without parcels takes the shop's word for `shipped`
  and `delivered`.
- `digital` on orders: orders of digital stores (Steam, GOG, Humble, Fanatical, Eneba, GAMIVO,
  Instant Gaming, MMOGA) are delivered when bought and never wait for a parcel.
- Order totals as the emails state them (rules 2.0.0-dev.12): an order's `total` is the shop's
  stated total, else a payment receipt's until the shop states one, else the sum of its priced
  lines (migration `0021-order-totals`). Boykisser.gg order confirmations.
- **Fallback services** (optional connections, off until added): **Universal lookup** (a
  universal-lookup service's address) and **17TRACK** (your own API key, API v2.2). They are asked
  only about parcels no built-in carrier follows, or that their carrier has not found for a day,
  one service at a time, cached and paced (see the README); their answers are filed under the
  parcel's own carrier. A code no carrier recognises can be added while one exists.
  `GET /api/v1/carriers` says `fallback` per provider.
- Live event `order.created` when an email starts an order; its data is the order like
  `order.updated` (without parcels).

- `expected_days` on parcels (and orders' parcels): the expected delivery as local days
  (`YYYY-MM-DD`, server time zone) when it is whole days, else null. The web UI shows these days
  instead of guessing from the times in the browser's zone (OP-044).
