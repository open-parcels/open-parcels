# 0007: A core-only image: the official set comes from its repository

- **Status:** accepted 2026-12-08 (owner), built 2026-12-09.
- **Reverses:** the starter copy of [0006](0006-starter-installs.md) (`server/starter/`, seeded
  from the image). Everything else of 0006 (the package format, the official tier, bundles, the
  shared sandbox, auto-update) stays.
- **Builds on:** [0002](0002-providers.md), [`registry-and-installs.md`](../registry-and-installs.md),
  [`official-providers-repo.md`](../official-providers-repo.md).

## Decided (owner)

1. **The image is core only.** It carries no providers and no themes but the built-in ones: the
   demo providers, the consumers, and the `default` and `paper` themes. Providers and themes come
   only from the repository install: the official repository `open-parcels/open-parcels-providers`,
   verified, from its GitHub releases, as updates already did.
2. **A first start without network starts empty** (no providers, no carrier themes) and installs
   the official set as soon as it can reach the repository. Offline the server is of little use
   anyway.
3. **The vendored providers tarball and the `openParcelsProviders` pin go.**
4. **Tests use fixtures, and tests and fixtures never ship in the image.** The providers keep their
   own tests in their repository; the server's test suite lays out a providers checkout and runs
   all of them.
5. **The carrier rules** (`open-parcels-rules`) stay a vendored package; unchanged here.

## What a server does

- **Fresh server.** After it listens, `InstallService.beginOfficialSet()` runs one pass in the
  background: it reads the official repository's newest release tag and its signed package, and
  installs every item (providers and themes) as a verified install, exactly as the starter copy
  did, but with the files fetched from the release (each checked against the signed hashes).
  While the repository cannot be read, the pass is tried again after 1, 2, 4 … minutes, at most
  hourly, until one pass read it. The server is usable meanwhile; its pages show only the built-in
  themes and the demo providers.
- **Existing server (upgrade).** Keeps everything in `<data>/installs/`; its official installs
  keep updating from the releases as before. Its record `starter.json` is renamed to
  `official-set.json` on the first read and keeps its meaning: every id ever offered, so an item
  the user uninstalled never comes back. The first pass finds nothing new (every id is recorded)
  and only reports the state.
- **Ids new in a later release** are installed once, by the same pass: it also runs at the end of
  every auto-update pass (`updateAll`, every 12 hours). Before 0007 a newer image's starter copy
  did this.
- **State.** `GET /api/v1/status` and `GET /api/v1/providers/installed` carry `official_set`:
  `off` (OPENPARCELS_PROVIDERS_REMOTE=false), `checking`, `installing`, `ready` (with the release
  read last) or `unreachable` (with the error and when it tries again). The Providers page shows
  "Installing the official providers and themes…" and "Couldn't reach the official repository …";
  the Status page lists it under Background work.
- **Providers installed by the pass** are not tried in a sandbox each (89 extra processes): the
  shared sandbox describes them when it restarts, and one that fails is taken out again and left
  unrecorded, so a fixed release installs it (as with the starter copy).
- **The import tools** (`import-legacy`, `import-ha`) serve the official providers installed in
  the data folder. An import before the server ever reached the repository knows only the
  built-in providers.

## Tests and the gate

- `npm run providers` (`server/src/tools/providers.ts`) lays out an `open-parcels-providers`
  checkout: `OPENPARCELS_PROVIDERS_DIR`, else `../open-parcels-providers` next to this repository.
  It is no longer run by `npm ci` (no `postinstall`): the gate and a developer run it once after
  `npm ci`. Sources go to `server/src/carriers/`, tests to `server/test/carriers/`, fixtures to
  `server/test/fixtures/`, and the signed package with its items' files to
  `server/test/official-release/`, which the install tests serve as a fake GitHub release
  (`test/installs/official-release.ts`). All git-ignored; `.dockerignore` keeps them out of the
  image context.
- The gate lays out a checkout of the providers repository's newest release tag (so the suite runs
  what servers install); a provider developer points `OPENPARCELS_PROVIDERS_DIR` at their working
  copy.

## AFK decisions (2026-12-09; the owner may revise)

- **The record stays a list of offered ids** rather than going away: it is what keeps an
  uninstalled item uninstalled across releases, and it already migrated every existing server.
- **The pass runs on every start**, not only on an empty data folder: two GitHub requests, and it
  is what shows the state and picks up new ids early.
- **Retries back off from one minute to one hour** and stop after one successful read; the
  12-hourly update pass covers later releases.
- **No Status check of its own** (`checks` unchanged): an unreachable repository is shown but
  does not turn the server's health to "needs attention".

## Declarative providers in the official set (2026-12-10)

- **Installed by the same pass**, verified, from the release: a declarative provider is an item
  of the signed package with its manifest and `email-rules.json` instead of a bundle
  (`docs/official-providers-repo.md`, "Declarative providers"). It needs no sandbox, so it runs
  in the core as soon as it is placed, also where the shared sandbox cannot start.
- **Older servers** skip it: the package format is unchanged, the item fails its install there
  and is tried again with every pass, with a warning each time; nothing else changes and their
  vendored rules still read those shops. Accepted rather than a new item kind, which their strict
  package parser would refuse as a whole, failing every install and update.
