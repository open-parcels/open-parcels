# Registry, installs and the Carrier plugins page

What TODO §3 "Registry repo …" and "Providers page …" built on 2026-11-26, narrowing decision
record [0002](decisions/0002-providers.md) §2.6, §2.8, §2.10 and §4 A–D. Code:
`server/src/installs/`, `server/src/api/routes/installs.ts`, `web/src/providers/`.

## The registry

- **`open-parcels/open-parcels-registry`**: `providers/<id>.json` (one verified entry each:
  `id`, `kind` (`provider`, `theme`, `consumer`), `name`, `repository`, `path`, reviewed
  `versions` newest first, each with its full commit), `blocklist.json`, `keys/allowed_signers`,
  and the generated `index.json` with its SSH signature `index.json.sig`
  (`scripts/sign-index <key>`, namespace `open-parcels-registry`). JSON rather than 0002's YAML:
  the server has no YAML parser and the files are small.
- **Signing key:** `registry-1` (Ed25519), embedded in `server/src/installs/registry.ts`. Its
  private half is on the NAS in `~/.config/open-parcels-registry/` (t3code container). The second,
  offline key from 0002 is not made yet; a new key ships with a server release.
- **The server** reads the index from `OPENPARCELS_REGISTRY_URL` (default the repository's raw
  `main`), verifies the signature with `node:crypto` (`installs/sshsig.ts`), re-reads it after
  12 hours, keeps the last good index when a read fails, and still uses an index past its
  `expires` with a notice of how many days it is over.
- **The blocklist** matches `repo` (host/owner/repo; GitHub without a host), `id` and versions
  (`*` or a list). `hidden` drops community hits, `block` and `critical` also refuse installs.
  Disabling an already installed `critical` item is not built yet.

## Installs

- **From a git URL** (`https://host/owner/repository`): GitHub, GitLab and Gitea/Forgejo, read
  through their HTTP API and raw file URLs (the image has no git), through the guarded fetch
  (public addresses only, no redirects, size and time limits). A release tag (`vX.Y.Z`) or a full
  commit; default the newest release tag. The commit is what is recorded.
- **Check, then install:** `POST /api/v1/providers/check` reads the repo manifest and every listed
  item's own manifest and answers names, hosts and why an item cannot be installed;
  `POST /api/v1/providers/install` installs one item. Tiers: `verified` when the registry lists
  that repository folder at that commit, else `community` (found by the topic search) or
  `custom` (typed URL).
- **Themes install for real:** the manifest and its bundled files at the pinned commit go to a
  staging folder, are checked by the theme loader, then replace `<data>/installs/themes/<id>/`.
  `GET /api/v1/themes` lists them after the built-in ones.
- **The official repository** (`open-parcels/open-parcels-providers`) is verified by its signed
  package manifest instead of the registry: an item installs only when
  `open-parcels-package.json.sig` (registry key, namespace `open-parcels-package`) and every
  file's SHA-256 match. Its providers and carrier themes are installed once from its newest
  release (the image carries none) and recorded in `<data>/installs/official-set.json`; an
  uninstalled one never comes back, an id new in a later release is installed once
  ([decision 0007](decisions/0007-core-only-image.md)). A fresh server without network starts
  empty and retries with backoff; `official_set` in `/api/v1/status` and
  `/api/v1/providers/installed` says where it stands. Auto-update reads its newest release tag
  and signed package once for all of its installs, and only when that tag is newer than an
  install (one info line names the installs it keeps); a tag or package it cannot read is one
  warning per pass, not one per install. Its providers share one sandbox process;
  other repositories may not take their ids.
- **Code providers and consumers are refused** with `needs_bundles`: the server cannot load
  installed code until bundles and the per-tier sandbox exist
  ([`official-providers-repo.md`](official-providers-repo.md)). The check still shows them with
  their hosts.
- **Auto-update** (owner decision 2): on by default for verified installs, off for custom and
  community; built-in items update with open-parcels itself (the switch shows on and fixed). The
  hourly maintenance runs a pass every 12 hours (jittered): verified installs move to the
  registry's newest reviewed commit, the others to the newest release tag. Never a downgrade: a
  release version (`vX.Y.Z`) that is not newer than the installed one is skipped (for example
  an install of a newer commit while the newest pushed tag lags behind); versions
  without an order (`sha-…`, `commit-…`) do not block a move.
- **Table `installs`** (migration 0033): `kind`, `id`, `name`, `tier`, `repository`, `folder`,
  `version`, `commit`, `auto_update`, `installed_at`, `updated_at`; built-in items have no row.
- **Settings** (environment, `apply: env`): `OPENPARCELS_PROVIDERS_REMOTE` (default on; off
  fetches nothing), `OPENPARCELS_PROVIDERS_COMMUNITY` (default on, owner decision 3),
  `OPENPARCELS_REGISTRY_URL`.

## Community discovery

- GitHub search `topic:open-parcels-provider archived:false`, sorted by update, 100 per page,
  asked by the server (cached 6 hours, "Refresh" at most once a minute), the blocklist applied,
  repositories the registry lists left out. A hit whose name (without an `op-` prefix) is within
  two edits of a built-in or verified id says "Looks similar to …".
- **Community items are yellow with a warning sign** and installing one needs the "I understand
  this code is unreviewed" box; the warning links to the source at the exact commit and has the
  copy button for the review prompt of owner decision 6.

### Why the official providers repo has no `open-parcels-provider` topic

The topic is the community channel: everything it finds is shown as "Community · unreviewed",
yellow, with a warning. The official providers are built in (their themes are verified
installs from the signed package), so listing them there would label reviewed code as unreviewed
and offer to install copies of what the server already has (refused as `reserved` anyway). Verified
third-party items are reached through the registry, not the topic. So the topic stays off
`open-parcels/open-parcels-providers` (and off the registry repository).

## The Carrier plugins page (Integrations)

`/providers`, in the navigation after Consumers. Tabs Installed and Available (Verified or
Community), tier badges (Built in, Verified, Custom, Community · unreviewed), search, "Install
from URL" (URL, optional version, check, then install per item, with hosts and refusals),
auto-update switches and uninstall. Texts in every language; "Provider" and "Consumer" stay
untranslated in German.

## Running installed code

A provider or consumer is installable when its built code lies next to its manifest: one ES module,
`provider.mjs` or `consumer.mjs` (2 MB at most). Without it, it is refused as `needs_bundles`.

- **A provider** exports its definition as default (`defineCarrier`, as a built-in one). It imports
  `open-parcels/provider` (the provider API) and `zod`, both served by the server's own copies, and
  Node's built-in modules; anything else is bundled in. Email is read with `parseEmail`; email rules
  (which the core runs) are taken only from the official repository's providers.
- **A consumer** exports `describe()` (its settings and secret forms as JSON Schema: `config`,
  `secret`), `deliver(args, broker)` and `test(args, broker)`; requests go through
  `broker.request("http", { url, method, headers, body })`.
- **Each runs in a sandbox process of its own** (`sandbox/installed.ts`; the official repository's
  providers share one, `installs/official.ts`): it may read only its own
  folder and the server's code, has no network, no writes and no environment. The core makes every
  request, holds it to the manifest's hosts and at most one a second per host, checks the
  description it gives of itself, and files its answers only under the parcels it was asked about.
- **New code is tried before it replaces the old:** it must start and fit its manifest, else the
  running version stays.
- **Updates that ask for more wait.** Auto-update never adds a host, a secret, a sender domain or
  another permission; the Carrier plugins page names what a waiting update adds and has the button.
- **Back to the previous version** switches auto-update off for that item.
- **From a file:** an `.opp` file is a gzipped tar of the item's folder
  (`tar -czf my.opp -C providers my_provider`); it needs no network and never updates by itself.
- **The blocklist's `critical`** entries (by repository, id or SHA-256 of the code) switch installed
  items off at the next update check, and on again when the entry is gone.

Files: `<data>/installs/providers|consumers/<id>/`. Needs the built server; from the sources (`tsx`)
installed code stays off.

## Not built yet

The offline second registry key (the owner makes and keeps it) and the `provider.*` live events.
