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

## What it may do

It runs in a process of its own without network, files or environment. Requests go through
`context.http`, which the server holds to the manifest's hosts and to one request a second per host.
Read email with `parseEmail`; email rules are for built-in providers. Throw `SignInRejectedError`
only when the carrier refused the sign-in itself, never after a network error.

Give the repository the GitHub topic `open-parcels-provider` to be listed under Community.
