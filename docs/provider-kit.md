# Write a provider for open-parcels

A provider is a folder with a manifest and one built file. Put it in a git repository, tag a release,
and anyone can install it from their server's Carrier plugins page (Integrations).

```
open-parcels-repo.json                          lists the repository's providers
providers/example_post/open-parcels-provider.json   what it is, and every host it may reach
providers/example_post/src/index.ts             your code
providers/example_post/provider.mjs             built; this is what servers run
```

## Set up

The kit is attached to every open-parcels release:

```sh
npm install --save-dev https://github.com/open-parcels/open-parcels/releases/download/v<version>/open-parcels-<version>.tgz
```

`open-parcels-repo.json`:

```json
{
  "schema": 1,
  "providers": [{ "id": "example_post", "kind": "code", "folder": "providers/example_post" }]
}
```

`open-parcels-provider.json` (every field: `docs/provider-manifest-and-sandbox.md` §1):

```json
{
  "schema": 1,
  "id": "example_post",
  "name": "Example Post",
  "countries": ["DE"],
  "provides": { "connections": ["tracking"], "live": false, "fallback": false },
  "permissions": {
    "network": [{ "host": "api.example-post.example", "reason": "Public tracking." }],
    "image_hosts": [],
    "secrets": [],
    "session": false,
    "user_agent": false
  }
}
```

## The code

```ts
import { z } from "zod";
import { defineCarrier, requestJson, snapshot, trackEach } from "open-parcels/provider";

export default defineCarrier({
  id: "example_post",
  configSchema: z.looseObject({}),
  secretSchema: z.null(),
  signIn: { type: "none" },
  http: { limits: { "api.example-post.example": { intervalMs: 5_000, burst: 2 } } },
  track: (context, codes) =>
    trackEach(codes, /^EP\d{10}$/, async (code) => {
      const url = new URL(`https://api.example-post.example/parcels/${code}`);
      const answer = await requestJson(context.http, url, "Example Post", { notFound: [404] });
      if (answer === null) return null;
      return snapshot({
        carrier: "example_post",
        trackingNumber: code,
        status: "in_transit",
        rawStatus: "On its way",
        raw: answer,
      });
    }),
});
```

Build it, commit `provider.mjs`, and tag the release:

```sh
npx open-parcels build providers/example_post/src/index.ts providers/example_post/provider.mjs
git tag v1.0.0 && git push --tags
```

To hand it over as a file instead: `tar -czf example_post.opp -C providers example_post`.

## Kit helpers

Everything below comes from `open-parcels/provider`. Use the kit instead of writing your own copy;
the official providers do (audit items OP-110 … OP-114).

| Helper | What it does |
| --- | --- |
| `trackEach(codes, plausible, lookUp)` | One code at a time: checks, de-duplicates (with options), files each answer under the code as tracked |
| `trackBatches(codes, plausible, size, lookUp)` | The same for carriers that answer several codes per request: `lookUp(codes)` returns a `Map` from code as sent to snapshot (or null) |
| `requestJson`, `readJson`, `readObject` | One request read as JSON; a body that is not JSON (or not an object) is an `UnexpectedResponseError` |
| `oauthToken(http, url, { carrier, grant, refused?, json? })` | One OAuth token request: an OAuth refusal (`invalid_grant`, …) or a status in `refused` is `SignInRejectedError`, any other failure is transient |
| `BoundSession(context.session, schema, signedInWith)` | The stored session, bound to the sign-in it came from (`{ base, ...value }`): `load()` gives null after the user signed in again |
| `mergeSnapshots(answers, fill)` | One parcel as several back ends saw it: the newest scan decides, `fill` fields come from the others, histories are joined |
| `readTables(html, carrier, { nested, headings, paragraphs })` | Every table's rows (`rows`: text; `details`: cells with `header` and attributes, rows with attributes) and the page's text |
| `isoTime`, `parseLocal`, `zonedIso`, `localDay`, `dayWindow` | Carrier timestamps; a time without an offset is read in the zone the provider names, never the server's |
| `readDate(value, "DMY" \| "MDY" \| "YMD")`, `readClock(value)`, `localDateTime(date, time, zone, order)` | A date and a time of day sent as two fields (12-hour clocks too) as wall-clock time in a zone |
| `weightKg(value, "g" \| "kg" \| "lb" \| "oz", { digits?, positive? })` | A weight as `weightKg` carries it; zero or less is null unless `positive: false` |
| `postcodeSchema({ pattern?, clean? })`, `recipientPostcode` | The connection's `postalCode` setting, and the fallback to Home's postcode through the same check |
| `RecheckLog.from(session).due(codes, now, intervalMs, context.forced)` | A lookup service's own per-number cooldown: codes asked within `intervalMs` wait, except the ones the core forces |
| `emptyAnswer(carrier, code)` | The service knows the number but has nothing to say yet (a placeholder page): never counts as found |

**Forced lookups.** `context.forced` lists the numbers the core wants asked on this run whatever
the provider's own cooldowns say: "Check now" on a parcel, a source's "ask now", a number just
linked to the source, and the admin endpoint `POST /api/v1/lookups`. Pass it to
`RecheckLog.due` (forced codes come first, so a per-run cap keeps them). Only cooldowns yield:
keep pacing requests, and keep stopping on a 429.

**Known carriers.** `context.carriers` names the carrier each number is filed under, for a lookup
service that must be told one (17TRACK, for a number it cannot place). It is what an email, an
account or the owner said, so let the service detect the carrier first.

**Asking again soon.** A service that answers only a while after it is first told about a number
(17TRACK registers it on one run) returns `askAgainInMs` (one minute to an hour) and leaves those
numbers out of `asked`; the connection then runs again that soon instead of on its usual
schedule.

**Server versions.** A built provider imports the kit from the server it runs on. The helpers
`trackBatches`, `oauthToken`, `BoundSession`, `bindingOf`, `mergeSnapshots`, `readDate`,
`readClock`, `localDateTime`, `weightKg`, `postcodeSchema` and the `readTables` options are new
in 2.0.1 (after `2.0.1-dev.20261209`): a provider that uses them needs that server, or bundles
them (the official providers' `tools/build-bundles.mjs` does, so they run on older servers too).

## What it may do

It runs in a process of its own without network, files or environment. Requests go through
`context.http`, which the server holds to the manifest's hosts and to one request a second per host.
Read email with `parseEmail`; email rules are for built-in providers. Throw `SignInRejectedError`
only when the carrier refused the sign-in itself, never after a network error.

Give the repository the GitHub topic `open-parcels-provider` to be listed under Community.
