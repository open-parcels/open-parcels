# 0008: Ask every provider that accepts a number, merge their answers

Status: accepted by the owner, 2026-12-12; being built. Built: matching (`engine/accepts.ts`),
asking every accepting provider with a cap of 12 sources (`engine/sources.ts`), per-source answers,
ticks and backoff (`engine/source-answers.ts`, migration 0053), merging with the lead
(`merge.ts`, `scan-dedup.ts`). Open: the per-provider queue with manifest `limits` (7), the apps.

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
   asked, but that provider does not lead the merge. Declarative providers (no code) match on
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
   the parcel's carrier (the provider whose `accepts` matched and whose check digit passed, else
   any whose `accepts` matched other than a `".*"` one, or the one the user chose)
   is the authority for status and dates; the others are secondary and only add scans it lacks.
   Duplicate scans (same moment, same text after normalising) are kept once; each scan shows which
   source reported it.
5. **Per parcel, per source.** The parcel page lists its sources (as its connections today) with a
   checkbox each: unticked, that source no longer looks the parcel up (stored on the link; an
   ignored link is not asked again and its earlier scans stay). Every linked source that is ticked
   is asked again whenever the parcel is due.
6. **Misses back off, they do not unlink.** A source answering "not found" again and again is asked
   less often (doubling up to a day), never dropped: numbers often become known later. An
   ignored or deleted link is the only end.
7. **A queue with the providers' limits.** Lookups go through a queue per provider instead of being
   sent at once. A provider declares its limits in the manifest (`limits`: requests per interval,
   concurrency, a daily or monthly quota and what counts against it) on top of today's per-host
   pacing and 429/Retry-After pauses; errors back off exponentially per provider. What does not fit
   waits its turn, in order of due time, with hand-added and out-for-delivery parcels first.

This replaces "a fallback only after 24 hours, one after another" (`engine/fallback.ts`).

## Consequences

- Each number is sent to every matching source, the user's quota services included; the per-parcel
  checkbox is how the user stops that for one parcel. Private uploads take part like any other.
- Carrier detection reads the installed providers' `accepts` instead of the shared rules' format
  data; the rules' `tracking-numbers` data moves into the providers' manifests (with their test
  vectors), one provider at a time, as part of the rules split.
- Migration: existing parcels keep their links; on the next due run the core adds the other
  accepting sources.
- The web UI and the apps show sources per parcel with the checkbox (parity rule), and the timeline
  marks each scan's source.
