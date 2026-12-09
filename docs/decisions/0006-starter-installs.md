# 0006: The provider split: packages, the official tier and the starter copy

- **Status:** accepted 2026-12-04 (owner). Deploy 1 (themes) and deploy 2 (providers) built.
  **The starter copy is reversed by [0007](0007-core-only-image.md)** (2026-12-08): the image
  carries no providers or themes; a server installs the official set from the repository's
  releases. The rest of this record stands.
- **Builds on:** 0002 (installable providers, tiers, registry, sandbox), 0005 (consumers),
  [`registry-and-installs.md`](../registry-and-installs.md), [`themes.md`](../themes.md).
- **Goal (owner):** an image needs a rebuild only when the core server or web code changes.

## Decided (owner)

1. **Image = core only.** The image keeps a **starter copy** of the official set. It is installed
   once into `<data>/installs/` on the first start, without network; from then on the copy in the
   data folder counts and auto-updates like any verified install. Existing servers migrate on
   upgrade: the built-in items become verified installs. No compatibility paths.
2. **Uninstalled starter items stay uninstalled.** Every item is seeded once and recorded in
   `<data>/installs/starter.json`; a later image never restores it. An id that is new in a newer
   starter copy is seeded once.
3. **Packages.** A package may contain any number of carriers, shops, themes, providers and
   consumers; providers ship their own themes.
4. **Trust.** A signed package manifest: the SHA-256 of every file of every item, and an SSH
   signature with the registry key (the official tier). Signing happens on the NAS with the key in
   `~/.config/open-parcels-registry/`.
5. **Bundles.** The providers repository builds and gates bundles per release (reverses the
   2026-12-03 "sources only" decision in `official-providers-repo.md`). Needed for deploy 2.
6. **Deploy 2** moves the providers, their logos and translations. Process model: one shared
   process for the official repository, only providers with a connection loaded. Email rules travel
   as data with verified installs. Consumers, core and web translations and the default theme stay
   in the image.
7. **Deploy 1 scope:** the package format, the official signed-manifest tier, the starter install,
   the migration, and the carrier themes into the data folder.

## The package manifest (format 1)

`open-parcels-package.json` at the repository root, signed as `open-parcels-package.json.sig`
(`ssh-keygen -Y sign -n open-parcels-package`, the registry key `registry-1`):

```json
{
  "schema": 1,
  "package": "official",
  "name": "Open Parcels official",
  "version": "1.0.13",
  "items": [
    {
      "kind": "theme",
      "id": "carrier_dhl",
      "folder": "themes/dhl",
      "files": { "open-parcels-theme.json": "<sha256>", "theme.css": "<sha256>" }
    }
  ]
}
```

`kind` is `provider`, `theme` or `consumer`; `files` lists every file the item takes (notes, tests
and fixtures left out). The providers repository writes it with `tools/package-manifest.mjs` and
signs it with `tools/sign-package`; `tools/release.sh` refuses a release whose manifest is stale or
unsigned. Server: `server/src/installs/package.ts` (the only parser).

## What deploy 1 built

- **Official tier.** An item of `open-parcels/open-parcels-providers` installs as `verified` only
  when the package manifest at that commit carries a valid registry-key signature and every file
  matches its hash; the theme loader's checks run as for any theme. Auto-update reads the newest
  release tag and its signed package once for all official installs, then the files of each item
  that changed. It never downgrades: installs whose version is not older than that tag (a newer
  image's starter copy while the newest pushed tag lags behind) stay, logged once per pass at
  info; when the tag has no readable package, the pass logs one warning instead of one per
  install. Rollback and manual installs from the repository take the same path.
- **Starter copy.** `npm run providers` lays out the signed manifest, its signature and the listed
  files into `server/starter/` (same paths as in the repository) and
  `open-parcels-starter.json` (repository, version, commit); the bundle copies the folder into the
  image. On every start `InstallService.start()` seeds what `starter.json` does not list yet: it
  checks the signature and hashes, installs into `<data>/installs/themes/<id>/`, records a
  `verified` row (repository, folder, `v<version>`, commit). An item that fails is logged and tried
  again on the next start; one the user installed already is only marked seeded.
- **Migration.** A server from before 0006 has no `starter.json`, so its first start on the new
  image seeds the whole copy: the carrier themes it used to carry built in become verified
  installs with the same ids, so a theme picked in a browser stays picked.
- **Theme menu.** Unchanged for the user: a carrier theme (`carrier_<provider id>`) is offered
  while a connection of that provider is switched on; other installed themes follow.
- **`server/theme-library/` is gone**; the runtime reads carrier themes only from the data folder.

## AFK decisions (orchestrator, 2026-12-04; the owner may revise)

- **`paper` stays built in** with `default`: it is the format's example and small.
- **No new tier name.** Official installs are `verified` (badge, auto-update default on); the
  repository URL tells them apart. A separate "Official" badge would need texts in every language.
- **Seeding runs on every start**, not only on an empty data folder: that is what seeds new ids of
  a newer starter copy and migrates existing servers with one code path.
- **A starter item that fails its checks is not marked seeded**, so a fixed image installs it.
- **Providers and consumers in the package** are skipped by seeding and refused by the official
  install path until deploy 2; the package lists only themes for now.

## What deploy 2 built

- **Bundles in the providers repository.** `tools/build-bundles.mjs` builds each provider into
  `providers/<id>/provider.mjs` (esbuild from a server checkout, so the server's lockfile pins it;
  the provider API becomes the import `open-parcels/provider`, `zod` stays an import, both served
  by the server; everything else is bundled). The bundles are committed; `tools/release.sh` refuses
  a release whose bundles differ from a fresh build (`--check`).
- **Translations move with the providers.** `providers/<id>/i18n/<lang>.json` holds the texts
  that provider uses (flow labels, field titles, action texts, step messages). The server's
  `providers.<lang>.json` keeps only the texts the core itself uses (sign-in kit, inbox, consumers,
  demo providers). `i18n/translate.ts` looks a text up in the core's table, then in the installed
  providers' tables.
- **The package lists the providers** (`kind: "provider"`): manifest, `provider.mjs` and
  `i18n/*.json` only, never sources, tests or fixtures. Providers 1.0.15.
- **Seeding and the official path take providers.** The starter copy seeds them into
  `<data>/installs/providers/<id>/` as `verified` installs (digest = SHA-256 of `provider.mjs`);
  installing or updating from the repository checks the signed hashes, then starts the new files
  in a sandbox of their own before they replace the installed ones. An update that asks for more
  (hosts, secrets, sender domains) waits for the owner, as for any installed code.
- **One shared sandbox** (`installs/official.ts`, `sandbox/official-guest.ts`). At start the core
  asks every installed official provider for its description in one child (registering it and
  its texts), then stops that child; the next call starts a fresh one that imports a provider on
  its first call, so the process holds only the providers in use. The core keeps their email
  rules (data in the description) and runs them as before; code-based `parseEmail` runs in the
  sandbox. Which sign-in flows apply is now always asked of the provider (`signInFlows` is
  asynchronous), so conditional flows (DHL) work across the boundary.
- **Built in** are only the demo providers. `test/official-carriers.ts` registers the official
  providers from their laid-out sources for the tests; `test/installs/official.test.ts` checks
  that each signed bundle describes itself exactly as its sources do (schemas, flows, email rules).
- **The import tools** (`import-legacy`, `import-ha`) serve the starter copy's providers from the
  shared sandbox while they run, so an import before the first start still knows every carrier.
- **Other repositories may not take an official id** (`reserved`), now that those ids are no
  longer built in.

## AFK decisions, deploy 2 (2026-12-04; the owner may revise)

- **Providers release 1.0.15, not 2.0.0:** the package format (schema 1) is unchanged; servers
  before deploy 2 skip provider items when seeding and updating.
- **Providers are loaded on their first call**, not by a connection list: a provider is called
  only for a connection, an inbox email routed to it, or a sign-in, so this is the owner's "only
  providers with a connection" without the core tracking connection changes.
- **The shared child is described in full at every start, then restarted.** No description cache
  on disk (nothing to go stale); costs one second of start-up and a short memory peak.
- **Starter providers are not tried one by one** (89 extra processes); the shared child's start
  describes them, and a provider seeded in this start that fails is taken out and left unseeded
  (as for themes).
- **Reloading the shared child** after an install, update or uninstall of an official provider
  stops calls running in it (they fail as "stopped" and retry with the next run).
- **`OPENPARCELS_PROVIDER_ISOLATION` stays**; it now decides only where the demo providers run.
- **From the sources (`tsx`) the official providers stay off**, like any installed code; the
  tests use their sources.
- **A newer image's starter copy still does not refresh installed official items** (deploy 1's
  policy, unchanged): they update from the repository's release tags.

## What else could move (analysis, unchanged)

| Item | Today | Recommendation |
|---|---|---|
| Built-in consumers (ntfy, email, webhook, Apprise) | core code, `consumers/builtin/` | Stay (owner). |
| `default` and `paper` themes | `server/themes/` | Stay. `default` must equal the web UI's stylesheet (a test checks it). |
| Carrier logos | manifest `logo_url` | Moved with the providers' manifests (deploy 2). |
| Provider translations | each provider's `i18n/<lang>.json` | Moved (deploy 2); the core keeps its own. |
| `open-parcels-rules` data | vendored npm package | After providers; needs its own decision. |
