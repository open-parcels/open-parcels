# 0008: Ask every provider that accepts a number, merge their answers

Status: accepted by the owner, 2026-12-12; being built. Built: matching (`engine/accepts.ts`),
asking every accepting provider with a cap of 12 sources (`engine/sources.ts`), per-source answers,
ticks and backoff (`engine/source-answers.ts`, migration 0053), merging with the lead
(`merge.ts`, `scan-dedup.ts`). Open: a quota in the manifest (7), once a provider needs it.

## Context

Today a parcel is tracked by one carrier, picked from its tracking number by the shared rules (or by
the user in the add dialog). Fallback services (universal lookup, Universal Parcel Scraper, Parcels,
17TRACK, private uploads) are linked one after another, only once the carrier has not found the
parcel for 24 hours. The owner does not want to pick "a lookup provider" when adding a parcel, and
wants every source that knows a parcel to feed it.

## Decision

1. **Every provider says which numbers it accepts, in its manifest.** The provider manifest gets
   `tracking.accepts`: **one** regular expression over the normalised number (upper case, no
   spaces), its alternatives holding the carrier's formats, `".*"` meaning any number; required for
   every provider that tracks (owner: as much as possible in parsable manifests, not in code or
   shared rules where it does not belong). Carrier providers write their own (moved out of the
   shared rules' tracking-number data, as the rules split already plans); aggregators and lookup
   services write `".*"`; a provider without a known format writes `"^$"` (asked only when an
   email names it; to be replaced by a real pattern, see 2). The pattern is the cheap filter the core runs itself. Anything a
   pattern cannot say (check digits, hashing, lookup tables) is the provider's optional
   `checkTrackingNumber(number) → true | false | null` (owner, 2026-12-12): called only for
   numbers its `accepts` matched, pure and quick (no network, no secrets), remembered per number;
   the kit's `checkDigit` runs the shared rules' algorithms (`s10`, `mod10`, …). A provider has
   one when its code defines it, as with `track`. A number that fails a provider's check is still
   asked, but that provider leads the merge only when no passed check and no specific format found
   it (it still comes before any-number services, see 4). Declarative providers (no code) match on
   `accepts` alone. Like Grayjay's `isContentDetailsUrl`, the provider decides in code, but
   behind a declared pattern, since every call crosses the sandbox.
2. **Every accepting provider is asked.** When a parcel is added (by hand, from an email, from a
   shop) the core links it to every installed provider with a tracking connection whose `accepts`
   matches, and queues a lookup for each, at once. There is no carrier picker (owner, 2026-12-12): the
   core alone decides which providers to ask and links every one that answers. So every
   tracking provider needs a real `accepts` pattern; `"^$"` is only a migration placeholder.
3. **"Not found" is not an answer, and neither is an empty one.** A provider reports not found as
   today. It may also mark an answer as empty (known, but nothing to say, such as pkge's "Pending:
   your package may not have been sent yet"): the link stays, the answer does not count as found
   and never overrides real data. Providers name such answers themselves; the kit gets a helper.
4. **Merging: the carrier leads.** Answers are merged into one parcel with the existing `merge.ts`:
   of the ticked sources that found the parcel, the best ranked leads (a passed check digit, then a
   specific format, then a failed check, then any-number services; a link without a rank last) and
   is the authority for status and dates, under the carrier's usual rules; the others are
   followers and only add scans it lacks. Duplicate scans (same moment, same text after
   normalising) are kept once; each scan shows which source reported it. The lead is shown on the
   parcel's link (`connections[].lead`); the parcel stays filed under its own carrier, so an email,
   a shop or a second add naming any of its sources finds it (numbers compared normalised).
   **A status never goes backwards on its own** (owner, 2026-12-12): no email, shop, follower or
   source that takes over the lead moves a parcel to an earlier stage or clears Delivered; only
   the owner can. Open: the lead going on with its own story still may (a missed delivery back in
   transit, OP-022, which also ends live tracking; the demo starting over); whether it should too
   is the owner's to decide. A follower's Delivered is not applied yet either (it only adds its
   scan); the owner decides the final rule after seeing it live.
5. **Per parcel, per source.** The parcel page lists its sources (as its connections today) with a
   checkbox each: unticked, that source no longer looks the parcel up (stored on the link; an
   ignored link is not asked again and its earlier scans stay; an answer already on its way when it
   was unticked only adds scans). Every linked source that is ticked is asked again whenever the
   parcel is due, and by "Check now" at once, held back or not (6).
6. **Misses back off, they do not unlink.** A source answering "not found" again and again is asked
   less often (doubling up to a day), never dropped: numbers often become known later. An
   ignored or deleted link is the only end.
7. **A queue with the providers' limits.** Lookups go through a queue per provider instead of being
   sent at once. A provider declares its limits in the manifest (`limits`: requests per interval,
   concurrency, a daily or monthly quota and what counts against it) on top of today's per-host
   pacing and 429/Retry-After pauses; errors back off exponentially per provider. What does not fit
   waits its turn, in order of due time, with hand-added and out-for-delivery parcels first.
   As built (2027-01-01): one run at a time per provider's tracking connection is the queue; numbers
   are handed to it in that order, hosts are paced and paused per provider (`http.limits`, 429),
   and errors back off per connection. A quota in the manifest waits for a provider that needs the
   core to count: 17TRACK, the only one with a quota, reads its own from the service.

This replaces "a fallback only after 24 hours, one after another" (`engine/fallback.ts`).

## Consequences

- Each number is sent to every matching source, the user's quota services included; the per-parcel
  checkbox is how the user stops that for one parcel. Private uploads take part like any other.
- Carrier detection reads the installed providers' `accepts` instead of the shared rules' format
  data; the rules' `tracking-numbers` data moves into the providers' manifests (with their test
  vectors), one provider at a time, as part of the rules split.
- Migration: existing parcels keep their links; the tracking links of a parcel that was found
  count as having found it, the server ranks every unranked link at startup, and the relink passes
  after runs add the other accepting sources. A parcel found before stays found while one of its
  ticked sources has not answered yet.
- The web UI and the apps show sources per parcel with the checkbox (parity rule), and the timeline
  marks each scan's source.
