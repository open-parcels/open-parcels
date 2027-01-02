<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/open-parcels/open-parcels/main/docs/branding/banner-on-dark.png">
    <img alt="Open Parcels" src="https://raw.githubusercontent.com/open-parcels/open-parcels/main/docs/branding/banner-on-light.png" width="640">
  </picture>
</p>
<p align="center">
  <a href="https://hub.docker.com/r/bluscream1/open-parcels"><img alt="Docker Hub pulls" src="https://img.shields.io/docker/pulls/bluscream1/open-parcels?logo=docker&label=pulls"></a>
  <a href="https://github.com/open-parcels/open-parcels/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/open-parcels/open-parcels?include_prereleases&sort=semver"></a>
  <a href="https://github.com/open-parcels/open-parcels/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/open-parcels/open-parcels?style=flat"></a>
  <a href="https://github.com/open-parcels/open-parcels/issues"><img alt="Open issues" src="https://img.shields.io/github/issues/open-parcels/open-parcels"></a>
  <a href="https://github.com/open-parcels/open-parcels/commits"><img alt="Last commit" src="https://img.shields.io/github/last-commit/open-parcels/open-parcels"></a>
</p>

# Open Parcels

**Self-hosted parcel and order tracking.** One service on your own hardware follows about 95
carriers, signs in to carrier and shop accounts, reads shipping emails, shows the courier live on a
map and keeps a delivery calendar (also as an ICS feed).

> **Status:** `2.0.0`, the first release of the rewrite.

This repository holds the server and the web UI: carrier providers, email parsing, the scheduler,
the REST API with its event stream, the Docker image and the Unraid template.

- Website, install guides and the carrier list: <https://open-parcels.github.io>
- Home Assistant integration: [open-parcels-ha](https://github.com/open-parcels/open-parcels-ha)
- Home Assistant app (runs the server inside Home Assistant, in the sidebar): [open-parcels-ha-apps](https://github.com/open-parcels/open-parcels-ha-apps)
- Shared carrier and email rules: [open-parcels-rules](https://github.com/open-parcels/open-parcels-rules)
- Browser extension for app-only carrier sign-ins: [open-parcels-extension](https://github.com/open-parcels/open-parcels-extension)
- Android app (no release yet): [open-parcels-android](https://github.com/open-parcels/open-parcels-android)
- The official providers, installed by the server: [open-parcels-providers](https://github.com/open-parcels/open-parcels-providers)

## Quick start

```sh
docker compose up -d   # uses docker-compose.yml from this repository
```

Then open <http://localhost:3000> and finish the setup with the code from `docker compose logs open-parcels`.
On its first start the server downloads the official providers (carriers, shops, themes) as a
signed package from GitHub, so it needs internet access once; until then only the demo
connections work. The
website has guides for Unraid and Home Assistant. For something to look at before
you add real accounts, add the **Demo shop** and **Demo courier** connections: three made-up parcels
in two orders, with a live courier on the map.

### Images

The image is published to Docker Hub as `bluscream1/open-parcels`, the main registry that
`docker-compose.yml`, the Unraid template and the guides use. GHCR carries the same image as a
mirror, `ghcr.io/open-parcels/open-parcels` (same tags): use it only when Docker Hub has problems
(an outage or its pull limit), by replacing the image name, for example
`image: ghcr.io/open-parcels/open-parcels:latest`.

## Access

Two passwords, both optional settings (environment, or **Settings → Security**):

| Setting | Allows | Unset |
| :--- | :--- | :--- |
| `OPENPARCELS_PASSWORD` | Reading: the web UI, the API, live updates, maps, images. | Anyone who can reach the server reads everything. |
| `OPENPARCELS_ADMIN_PASSWORD` | Everything that changes something (every non-GET request): connections, sign-ins, sync, parcel and order edits, settings, tokens. | First start prints a setup code to the log; entering it in the web UI chooses the admin password. |

The admin password may also be changed in the UI (it needs the current one). It is then stored
scrypt-hashed and wins over the environment until **Reset to environment**; changing or resetting
it logs every session out. Changing the reader password logs readers out. Home Assistant ingress
counts as the admin. The Home Assistant integration's optional sidebar item (for set-ups without
the HA app) signs Home Assistant admins in with the integration's API token; other Home Assistant
users see the login page. The sidebar passes each browser's address on in `X-Forwarded-For`; add
Home Assistant's address to `OPENPARCELS_TRUST_PROXY` (for example `192.168.1.4`) so the login
throttle sees each visitor, not Home Assistant.
API tokens keep their scopes: `read` reads, `write` or `admin` may change
things, and only `admin` manages tokens and server settings.

**Without a login** (no `OPENPARCELS_PASSWORD`), the server answers parcels, orders and returns
but not whose accounts they come from: connections and consumers are named by their provider or
consumer ("Amazon", "Inbox"), without account names, inbox addresses or settings, in the API and
live events alike. A login (reader or admin) or an API token sees them.

**Upgrading** from a version with a single owner password: nothing to do. The owner password
becomes the admin password (still hashed, shown as "saved in UI"), open sessions stay logged in as
admin, and reading is open until `OPENPARCELS_PASSWORD` is set. To keep reading private as before,
set `OPENPARCELS_PASSWORD` (or set it on the Security card right after upgrading).

## Privacy

Open Parcels talks to the carriers and shops you add (and the hosts of their item pictures), and
otherwise only to these:

- **Tracking links with your postcode:** some carriers only show a parcel together with the
  recipient's postcode, so the link to their tracking page that open-parcels stores and shows
  ("Open on the carrier's site") carries it: bpost, Colis Privé, DHL Netherlands, GLS Netherlands
  and Spain, Paack, PostNL (without an account) and Trunkrs. Anyone you share such a link with sees the postcode.
- **Home postcode** (Settings → Home): carriers that look parcels up by the recipient's postcode
  (GLS, Mondial Relay, bpost, Evri, Colis Privé, Dynalogic, Paack, PostNL, TIPSA, Trunkrs) send it to that
  carrier with each lookup, when their connection has no postcode of its own. Other providers
  never get it.
- **Address search** (Settings → Home location): the text you search for goes to the place search
  service, [OpenStreetMap Nominatim](https://nominatim.openstreetmap.org) unless
  `OPENPARCELS_GEOCODING_URL` names another Nominatim-compatible one, only when you press *Find*.
- **Courier addresses**: the courier's positions are looked up there too, for the street names in a
  parcel's timeline.
- **Background place lookup** (`OPENPARCELS_GEOCODING`, **off** by default): carrier events that
  name only a place ("Leipzig hub") are looked up on that service, so they can show on the map.
  Only those place names are sent, at most one a second, and each answer is cached. Turn it on
  under **Settings → Map** (admin only); preferably point it at your own Nominatim first.
- **Push pings for apps**: an app (e.g. the Android app over UnifiedPush) may register a push
  endpoint; when something changes the server sends it an empty message (`{}`), at most every 30
  seconds, so the app syncs. The ping goes to the push service the app chose (e.g. an ntfy server)
  and carries no parcel data.
- **Map tiles** are fetched by the server from the map provider you choose and cached. Built-in
  layers' addresses can be changed (`OPENPARCELS_MAP_OSM_URL`, `OPENPARCELS_MAP_TOPO_URL`,
  `OPENPARCELS_MAP_EOX_URL`); the satellite layer is for non-commercial use only.
- **DHL Poland** (region `PL` of a DHL tracking connection, **off** by default): Mój DHL's public
  lookup asks every client for a proof of work before it answers. open-parcels computes it (up to
  2,000,000 SHA-256 hashes, at most 4 seconds of CPU per lookup, a noticeable cost on a Raspberry
  Pi) and never answers a challenge meant for a person. With your own key for DHL's official
  tracking API (optional sign-in of the DHL tracking connection), Polish parcels come from that API
  instead and no proof of work is computed.

What each service receives, its terms and how to switch to your own:
[`docs/third-party-services.md`](docs/third-party-services.md). Set `OPENPARCELS_CONTACT_EMAIL`
to give their operators a way to reach you.

## Lookup services

Lookup services answer for numbers of any carrier. Every installed provider that accepts a number
is asked about it at once (decision record 0008), the number's own carriers ranked before lookup
services; you set the lookup services' order under **Settings**. Two of them need settings and are
off until you add them under **Connections**:

| Service | What you enter | Notes |
| :--- | :--- | :--- |
| **Universal lookup** | The address of a universal-lookup service (`GET <url>/api/parcel/<tracking number>`), e.g. one you host yourself | Each code is asked at most every 3 hours, one request every 5 seconds, at most 20 codes a run. The address must be reachable on a public address (the server refuses private network addresses). |
| **17TRACK** | Your own API key of the [17TRACK tracking API](https://api.17track.net) (v2.2) | Each number is registered once (that uses one unit of your quota) and then read at most every 6 hours. The quota is checked before registering (at most every 12 hours), today's cap is respected, and registering pauses for 12 hours once the quota is used up; parcels waiting for a registration keep their state. |

Their answers join the parcel's other sources: the best-ranked source that found it leads, the
others only add scans it lacks, and no source ever moves a status back. Each service sees the
tracking numbers it is asked about, and nothing else.

## Tailscale (built in)

The image can join your tailnet itself, so no sidecar container is needed. Set `TS_STATE_DIR`
(for example `/var/lib/tailscale`) and mount a persistent folder there, writable for uid 1000.
On the first start also set `TS_AUTHKEY`, or sign in later from Settings → Tailscale (an auth key
or a login link); later starts reuse the saved state. The web UI is then served at
`https://<TS_HOSTNAME>.<your-tailnet>.ts.net` (`TS_HOSTNAME` defaults to `open-parcels`).

Everything else is changed live, without a restart, under **Settings → Tailscale** (admins only):
on/off, sign-in and sign-out, the machine name, publishing (off, the tailnet, or public on the
internet through Funnel, which also needs the node attribute `funnel` in your tailnet policy),
http on port 80, Tailscale SSH, subnet routes, exit nodes, the serve port, protocol, port and path,
and further options for `tailscale up`/`set` and for tailscaled (applying those restarts it).
**A value saved there wins over the variable; the `TS_*` variables are only the defaults**, and
"Back to container defaults" goes back to them. The variables:

| Variable | Default | Panel field |
|---|---|---|
| `TS_HOSTNAME` | `open-parcels` | machine name |
| `TS_SERVE_PORT` | the server's port | local port |
| `TS_SERVE_PROTOCOL` | `https` | protocol (`https`, `http`, `tcp`) |
| `TS_SERVE_PROTOCOL_PORT` | `443` | tailnet port (Funnel: 443, 8443 or 10000) |
| `TS_SERVE_PATH` | `/` | path |
| `TS_SERVE_HTTP` | `true` | also publish on http, port 80 |
| `TS_SSH` | `false` | Tailscale SSH |
| `TS_ACCEPT_ROUTES` | `false` | accept routes |
| `TS_ROUTES` | none | subnet routes offered (CIDR, comma separated) |
| `TS_EXIT_NODE` | none | exit node used (its Tailscale IP) |
| `TS_ADVERTISE_EXIT_NODE` | `false` | offer this container as an exit node |
| `TS_EXTRA_ARGS` | none | more options for `tailscale up`/`set` (space separated, `--name=value`) |
| `TS_TAILSCALED_EXTRA_ARGS` | none | more options for tailscaled |

Options the panel sets itself, and `--auth-key`, `--socket`, `--reset`, `--force-reauth`, `--qr`,
`--json` and `--timeout`, are refused as extra options (tailscaled: `--socket`, `--statedir`,
`--state`, `--tun`, `--cleanup`). Tailscale runs in userspace mode here, so routes and exit nodes it
*uses* only carry traffic sent through Tailscale's proxy, not the server's own connections; offering
routes, an exit node and SSH work. It runs as the same unprivileged user, so the container needs no extra
capabilities and no `/dev/net/tun`. Without `TS_STATE_DIR` the image behaves as before.
Tailscale is not part of the image: the first start with `TS_STATE_DIR` set downloads the release
the image pins from `pkgs.tailscale.com`, checks its SHA-256 against the pinned one and keeps it in
`tailscale/<version>/` in the data folder; later starts reuse it. Without internet access, put the
archive (`tailscale_<version>_amd64.tgz` or `_arm64.tgz`, the version named in the log) into
`tailscale/` in the data folder yourself; it is checked the same way.
Tailnet visitors reach the server through `tailscale serve` on 127.0.0.1, so while it publishes
over HTTPS or HTTP the server believes the visitor address `tailscale serve` adds, and the login
throttle sees each visitor's own address. Published as raw TCP nothing is added, so nothing from
127.0.0.1 is believed then.
Set `OPENPARCELS_PUBLIC_URL` to the tailnet address so links point there.

## Backups and restore

open-parcels backs its database up by itself while it runs: every 24 hours
(`OPENPARCELS_BACKUP_HOURS`, 0 turns it off), keeping the newest 7 (`OPENPARCELS_BACKUP_KEEP`),
in `backups/` in the data folder unless `OPENPARCELS_BACKUP_DIR` names another folder (best on
another disk). All three can also be changed under **Settings → Backups**. Each backup is a
consistent copy taken with SQLite's `VACUUM INTO`, written as `.partial` and renamed when complete,
so a file named `openparcels-<UTC time>.db` is always whole. The Backups card on the Status page
shows the newest result and the files kept and has **Back up now**; the Status page and
`/api/v1/health` report failing backups, and each result is sent as the live event `backup.finished`.

**The encryption key is not in the backup.** Keep a copy of `secret.key` from the data folder (or
your `OPENPARCELS_SECRET_KEY`) somewhere safe; without it a restored database has every sign-in
and inbox password locked, and each connection must be signed in again.

To restore, **stop open-parcels**, then run the restore tool in a one-off container with the same
data volume and environment (it refuses while the server has the database open):

```sh
# Docker Compose (the service is stopped)
docker compose run --rm --entrypoint node open-parcels \
  server/dist/tools/restore-backup.js openparcels-2026-11-25T03-00-00-000Z.db --dry-run
# then without --dry-run, and start the service again
```

On Unraid, stop the container and run the same `docker run --rm -v <your data path>:/data
--entrypoint node <image> server/dist/tools/restore-backup.js <file>` from the terminal. A bare
file name is looked up in the backup folder; a path is used as given. The tool checks the backup
(SQLite's integrity check, an open-parcels database, no newer version than the one installed),
says whether the installation's key opens its sign-ins, keeps the replaced database next to it as
`openparcels.db.before-restore-<time>`, and copies the backup into place. `--dry-run` only checks.
`--force` restores although a `-wal` file is left next to the database, which happens only when the
server did not shut down cleanly. Newer database migrations run when the server starts again.

## Migrating

Two one-time tools carry data over from earlier setups. Both read the server's own `OPENPARCELS_*`
environment (data directory, encryption key), so run them inside the open-parcels container, and
both accept `--dry-run`, which works on a temporary copy and changes nothing.

- **The pre-rewrite open-parcels database (v1):** copy the old `data.db` into the data volume as
  `old.db` (readable by the container's user; it is only read, never changed), then run
  `node server/dist/tools/import-legacy.js /data/old.db --dry-run`, check the counts it prints,
  and run it again without `--dry-run`. This works on a fresh installation too, before the first
  start. Running it twice imports nothing twice. Its IMAP inboxes come over only when the old
  encryption key is set as `OPENPARCELS_LEGACY_KEY` in the container's environment; it is never
  taken from the command line. Amazon and AliExpress connections are signed in again by hand.
- **The Home Assistant parcel suite:** `node server/dist/tools/import-ha.js - --dry-run` reads
  Home Assistant's `.storage/core.config_entries` from stdin (or a path instead of `-`).

With Docker Compose, prefix the command with `docker compose exec -T open-parcels`; on Unraid,
with `docker exec -i open-parcels` (or use the container's console). Restart open-parcels after a
real import, so it picks up the new connections and inboxes. Back up the data folder first.

## API

Every path starts with `/api/v1`. The contract is [`docs/openapi.json`](docs/openapi.json); a running
server serves the same document at `/api/v1/openapi.json`, and an interactive reference of it at
**`/api/v1/docs`** (Admin menu → **API**). Both are public, like the document of each release: they
hold no data. The reference is [Scalar](https://github.com/scalar/scalar), served by the server
itself (nothing is loaded from elsewhere), light or dark as the web UI. To try a request, create a
token under **Admin → API tokens** and paste it as the bearer token: it stays in that browser tab and
goes only to this server, as `Authorization: Bearer …`. Under Home Assistant (ingress or the
integration's sidebar item) the reference sends its requests through the same prefix.

### Forcing a lookup

Sources keep their own waiting times: a connection runs on its schedule, a source that keeps
missing a parcel is asked less often, and lookup services ask each number at most every few hours.
To ask now anyway:

- **Check now** on a parcel (`POST /api/v1/parcels/{id}/check`) has every ticked source ask
  about it on a run started at once, skipping all of those waiting times.
- **Ask now** on one source of a parcel (`POST /api/v1/parcels/{id}/sources/{connection_id}/ask`)
  does the same for that source alone. The sources list says when each source asks next.
- **`POST /api/v1/lookups`** (admin) asks one installed provider (`{"tracking_number": "…",
  "provider": "dhl_deutsche_post"}`) or every provider that accepts the number (without `provider`) and
  returns their raw snapshots, without adding a parcel or storing anything. For testing providers.

A number just linked to a source is asked at once in the same way, even when the service asked it
recently for another parcel. What protects the carriers stays: requests are paced per host, and
after a 429 (or a captcha) a source waits as long as the carrier asked (`waiting`,
`deferred_until`).

## Development

```sh
npm install
# the providers' tests need a checkout of open-parcels-providers next to this one
OPENPARCELS_PROVIDERS_DIR=../open-parcels-providers npm run providers
npm run gate   # format check, lint, knip, duplicate check, type check, tests, build
```

API reference: [`docs/openapi.json`](docs/openapi.json) (see [API](#api)). Branding assets: [`docs/branding`](docs/branding).

## License

Released into the public domain under [The Unlicense](LICENSE).