# In progress

Items being worked on right now, with who is on it. Move them to `DONE.md` when shipped.

Owner, 2026-12-18 ~16:00: keep working until everything in TODO and WIP is finished, deployed,
tested and released.

- Audit fixes (`tasks/audit-2026-12-17.md`), main thread, in batches. Batches 1-22 live (server
  `70ca633`, 2026-12-21): returns paged (HA 0.15.2 follows the pages), AU-1-16 start-up repairs
  (times and raw scrub as frozen migration 0059; tracking-number, order-shop and revival repairs
  removed, causes fixed; owner's rule 2026-12-21: a repair whose cause is fixed runs once by hand
  and goes, else a migration without events). Next: the remaining start-up repairs (mail cleanup,
  twins, connection merge, link ranking) by the same rule, AU-1-30, the open parts of
  AU-1-19/41/42, then the other repositories' findings.
- Providers 1.0.48 live (brand colours for GLS, Amazon, PostNL). Official updates now skip
  unchanged items (AU-1-41).
- Android 0.4.0: "more than N stops", the push change (AU-1-21) and today's web texts on top;
  release after the owner's look on the tablet and a fresh signed APK.
