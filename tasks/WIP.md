# In progress

Items being worked on right now, with who is on it. Move them to `DONE.md` when shipped.

Owner, 2026-12-18 ~16:00: keep working until everything in TODO and WIP is finished, deployed,
tested and released.

- Audit (`tasks/audit-2026-12-17.md`): every finding is fixed or closed except AU-2-22 (lookup
  preview in "Track a parcel"), which the owner decides. Live 2026-12-27: server `e478de7`.
- Public release of `e478de7` (Docker Hub and GHCR still have the image of 2026-12-10), then the HA
  app on the same commit, then the HA integration 0.16.0 (`afa5631`, committed, not pushed: it
  needs `GET /api/v1/sync/cursor`). Waits for the owner: link previews show parcel details to
  anyone holding a link, on for every server or off by default with a setting (asked 2026-12-27).
