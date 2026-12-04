# 0006: The provider split: packages, the official tier and the starter copy

- **Status:** accepted 2026-12-04 (owner). Deploy 1 (themes) built; deploy 2 (providers) next.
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
  that changed. Rollback and manual installs from the repository take the same path.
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

## What else could move (analysis, unchanged)

| Item | Today | Recommendation |
|---|---|---|
| Built-in consumers (ntfy, email, webhook, Apprise) | core code, `consumers/builtin/` | Stay (owner). |
| `default` and `paper` themes | `server/themes/` | Stay. `default` must equal the web UI's stylesheet (a test checks it). |
| Carrier logos | in each provider's folder | Move with the providers (deploy 2). |
| Provider translations (`providers.<lang>.json`) | server `i18n/locales` | Move into each provider (deploy 2). |
| `open-parcels-rules` data | vendored npm package | After providers; needs its own decision. |
