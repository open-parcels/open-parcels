# One repo for the official providers

TODO §3 "One repo with a folder per provider for the official providers; repo manifest lists
them". It narrows decision record [0002](decisions/0002-providers.md) §3.1 step 4 and P5 to the
owner decisions of 2026-11-23 (one repo, one folder per provider, a repo manifest, no
per-provider tags) and 2026-11-26 (below). **Built on 2026-11-26:** the repository exists, the
built-in providers live only there. Since [decision 0007](decisions/0007-core-only-image.md)
(2026-12-08) the server takes nothing of it into the image: servers install the official set
from its releases, and the tests lay out a checkout.

## Owner decisions (2026-11-26)

1. **Name:** `open-parcels-providers` in the GitHub organisation `open-parcels`
   (<https://github.com/open-parcels/open-parcels-providers>).
2. **Fresh start, no history:** the repository starts with one commit; the providers' history
   stays in this repository (everything before the commit that removed `server/src/carriers/`).
3. **A release on every change, one version for the whole repository:** each change to `main` is
   tagged `vX.Y.Z` with its tarball attached; a provider carries no version of its own.

## What it is

- **`open-parcels/open-parcels-providers`**: one folder per official provider
  (`providers/<name>/`), each with its `open-parcels-provider.json`, code, email rules, `test/`
  and made-up `fixtures/<kind>/`. The demo providers (`demo`, `demo_shop`) stay in this server:
  they serve made-up data for tests and the demo mode.
- **The repo manifest** (`open-parcels-repo.json` at the root) lists every provider (`id`,
  `kind` (`code` or `declarative`), `folder`), themes and consumers (0002 owner decision 10,
  0005). Its schema is `server/src/provider/repo-manifest.ts`; a folder may be two segments
  (`providers/dhl_deutsche_post`). The id is the provider's manifest id, so `17track` lives in
  `providers/seventeen_track`.
- **One version for the repo**, tags `vX.Y.Z` (`tools/release.sh` there tags and builds the
  tarball with `git archive --prefix=open-parcels-providers/`). GitHub Actions: one release
  workflow, `workflow_dispatch` only.
- **No built-in tier any more** (decision record 0006, deploy 2), **and nothing in the image**
  (0007): a server installs the official set (every provider and theme of the newest release) on
  its first start with network, as verified installs; a first start without network starts empty
  and installs it once the repository answers.

## How the server's tests take them (mechanism)

- **A checkout, not a vendored release** (0007; the vendored tarball and the
  `openParcelsProviders` pin are gone): `OPENPARCELS_PROVIDERS_DIR=<checkout>`, else
  `../open-parcels-providers` next to this repository. The gate exports the providers
  repository's newest release tag, so the suite runs what servers install.
- **`npm run providers`** (`server/src/tools/providers.ts`, plain Node; run it after `npm ci` and
  whenever the checkout changed, no `postinstall` runs it) lays the checkout out where the server
  tests it: `providers/<name>/` to `server/src/carriers/<name>/`, `test/` to
  `server/test/carriers/<name>/`, `fixtures/<kind>/` to `server/test/fixtures/<kind>/<name>/`,
  and the signed package with its items' files to `server/test/official-release/` (served by the
  install tests as a fake release). Those paths are git-ignored and kept out of the image context
  (`.dockerignore`); nothing of the providers is committed here.
  `server/test/unit/builtin-providers.test.ts` checks that every listed provider is registered
  and none is missing.
- **Checks:** format (`--ignore-path .prettierignore`, so the git-ignored layout is checked),
  ESLint (the provider API boundary), knip (`--no-gitignore`), tsc and vitest cover the providers
  as before: the server's gate is the providers' gate.
- **Working on a provider:** `npm run providers` with `OPENPARCELS_PROVIDERS_DIR` at the working
  copy, then the server's tests.
- **Releasing:** in the providers repo, commit, `tools/release.sh X.Y.Z`, push the tag, create the
  GitHub release. Servers pick it up with their next update pass; nothing changes here.

**Why not the plan's bundles yet:** bundles need the provider SDK package (precondition 2 below)
so that a bundle shares the core's error classes and kit instead of carrying copies. Until then
the providers compile with the server against `src/provider/api.ts`, which keeps one source of
truth and the full gate now; switching the release's content from sources to bundles later
changes only the tarball and the layout step. A git submodule was the other option; it was not
taken because every clone, worktree and gate copy would need `git submodule update`, while the
tarball travels with the files like the rules package.

**Decided 2026-12-03: the official providers stay sources.** Third-party providers are built files
with a kit of their own ([`provider-kit.md`](provider-kit.md)); the official ones ship inside the
image either way, so building them would add a step and a second gate and change nothing for users.
What follows is kept as the record of that plan.

**Reversed 2026-12-04 (owner, [decision 0006](decisions/0006-starter-installs.md)):** the
providers repository builds and gates bundles per release, and the official items leave the image
for verified installs in the data folder. Deploy 1 moved the carrier themes (signed
`open-parcels-package.json`, starter copy in `server/starter/`); deploy 2 moved the providers:
bundles (`tools/build-bundles.mjs`), their translations and the shared sandbox. The sources are
still laid out into `server/src/carriers/`, for the tests only.

## Declarative providers (2026-12-10)

A shop that only reads its own emails is a folder with `open-parcels-provider.json` (no
connections) and `email-rules.json`, `kind: "declarative"` in the repo manifest, no code and no
bundle (`provider-manifest-and-sandbox.md` §1). `tools/build-bundles.mjs` skips them;
`tools/package-manifest.mjs` lists their manifest and rules. `npm run providers` lays them out
like any provider (manifest and rules into `server/src/carriers/<id>/`, fixtures into
`server/test/fixtures/email/<id>/`); the tests read them from there
(`test/official-carriers.ts`), run their vectors (`test/carriers/email-rules.test.ts`) and check
that no two providers share a sender domain and that no shared rule reads one.

- **The official set** installs them as it installs every item: verified, files checked against
  the signed package, recorded in `official-set.json`; they then update with the releases. The
  shared sandbox is not involved: `OfficialProviders` registers them in the core before it starts
  the child for the code providers, so they run even when that child cannot start (a server run
  from its sources).
- **An older server** (the published `b7893f9` and before) reads the same signed package: its
  item format is unchanged (no new keys, which its strict parser would refuse), so the package
  verifies and every other item installs and updates as before. A declarative item fails its
  install ("has no provider.mjs"), is logged as "An item of the official set could not be
  installed" and stays unrecorded, so each later pass (start, every 12 hours) downloads its two
  files and logs it again; nothing else changes. Checked on 2026-12-10 by loading package 1.0.32
  (signed with a throwaway key the old code was made to trust) into `b7893f9` in `node:26`: 177 of
  196 items installed, the 19 declarative ones left out, the status `ready`, a second pass
  installed nothing, an update pass to a newer tag had no errors.
  That server keeps reading those shops' emails with the rules it vendors (`2.0.0-dev.20`), which
  still have them.
- **Older servers and the moved rules:** the rules leave `open-parcels-rules` in `2.0.0-dev.21`,
  and only a server that vendors dev.21 also knows declarative providers, so no server version
  loses the shops' emails. Before such a server reaches the repository (a fresh start without
  network), it reads those shops' emails with no rule, as it reads every carrier's then
  (decision 0007).

## Renaming or retiring an official provider (DHL & Deutsche Post, 2026-12-09)

`dhl` and the unreleased `deutsche_post` became one provider, `dhl_deutsche_post` (TODO §0c). A
provider id is never renamed in place: the new one is a new id in the package, the old one leaves
it, and the server migrates its data.

- **A server with the migration** (0049 and later): the migration moves parcels, returns,
  connections (their sign-in data is bound to the connection's id, so a signed-in account stays
  signed in), jobs, unknown status texts, inboxes' muted providers and the theme switch to the new
  id, and deletes the old provider's install row. The official set's pass installs the new id (it
  is new to `official-set.json`, formerly `starter.json`), and the install service removes provider folders that no
  install row names (the old `providers/dhl/`). Names and ids users or older API clients send
  ("DHL", "Deutsche Post", "dhl") resolve to the new id through the provider's aliases
  (`POST /api/v1/parcels`, the `carrier` filter of `GET /api/v1/parcels`,
  `POST /api/v1/connections`). The DHL theme keeps its id, `carrier_dhl`, so a browser that wears
  it keeps it.
- **An older server** (without the migration) keeps its installed `dhl` and its data as they
  are: its update pass finds no `dhl` in the newer package, reports "the signed package no longer
  lists it" for that install and leaves it at its last version, which still works with the rules
  that server bundles. It never installs `dhl_deutsche_post` on its own (an update touches only
  installed ids; installing it by hand would fail the older manifest check of the `themes` field).
  The `carrier_dhl` theme keeps updating. Upgrading the server image then migrates as above.
- **No withdrawal through the package:** format 1 has no way to withdraw an item; leaving it out
  is the withdrawal. The registry's blocklist would uninstall it, which is not wanted while the
  older server has no successor.

## Preconditions left for bundles (in this order)

1. **Providers import only the provider API.** Done for the code (ESLint); their tests still reach
   into `server/src/` and `server/test/` (harness, registry, guarded fetch) by relative path.
2. **The provider API as a package** (`@open-parcels/provider-sdk`, P3): the API, kit, manifest
   schema and test helpers, versioned, so the providers repo builds and tests on its own.
3. **Bundles, not sources** (0002 §2): each provider builds to a `dist/provider.mjs`; the server
   loads built-in providers from bundles in both `in-process` and `pool` mode.
4. **Status tables, keys and carrier entries** of `open-parcels-rules` move into the providers
   (P5, rules 3.0).

## Steps

1. Done: repo manifest with `providers`, the repository, the move (one commit pair), the pinned
   release `1.0.0`, the server test.
2. Next: the SDK package and the providers' imports switched to it in one step (no alias kept),
   then the providers repo's own gate (format, ESLint, knip, tsc, vitest per provider).
3. Then bundles (precondition 3), with a check that `dist/` matches the sources.
4. **Done 2026-11-26:** installs from git URLs read the same repo manifest; the registry pins
   `repository + path + commit`; auto-update is on for built-in and verified providers
   ([`registry-and-installs.md`](registry-and-installs.md)). Installed code waits for step 3.

## Risks

- **Gate time:** the providers run in the server's gate; the full run stays on the NAS SSD copy
  with one test worker.
- **Shared helpers** that several carriers use today (`kit/`) belong to the SDK, not to one
  provider; a helper only one provider uses moves into it.
- **Two commits for one change:** a provider change and the server change that needs it land as
  a release there and a pin bump here.
