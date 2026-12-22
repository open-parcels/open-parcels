# In progress

Items being worked on right now, with who is on it. Move them to `DONE.md` when shipped.

Owner, 2026-12-18 ~16:00: keep working until everything in TODO and WIP is finished, deployed,
tested and released.

- Audit fixes (`tasks/audit-2026-12-17.md`), main thread, in batches. Live 2026-12-22 (server
  `12e8f20`): every start-up repair gone (AU-1-16, twin tracking connections now refused),
  migrations transactional (AU-1-30), history loaded lazily (AU-1-19), paused official sandbox
  on Status (AU-1-42), partial collages cached a minute (AU-6-10, HA 0.15.3), providers 1.0.49
  (AU-4-5), registry README (AU-8-3). Next: AU-1-41 (inspect only the requested item), AU-1-42
  scoped kill and abort signal, AU-6-9 (HA resync through `/sync`), AU-3-6 (needs a "known, no
  status" rules entry), AU-8-2 (hashes in registry versions). Owner to decide: AU-2-22 lookup
  preview in "Track a parcel".
- Android 0.4.0 (pushed `104ab53`: token expiry and always-read, paused official providers,
  "more than N stops", push change, current web texts): release after the owner's look on the
  tablet and a fresh signed APK.
