# In progress

Items being worked on right now, with who is on it. Move them to `DONE.md` when shipped.

- TODO §2 provider logos: reviewed official logo-use policies (USPS, UPS, Canada Post, FedEx, DHL)
  on 2026-11-29. None grants clear general permission for an app's carrier-identification picker;
  do not add without permission. Continue checking other providers' terms, recording sources.

- DHL & Deutsche Post (TODO §0c), local branches `feat/dhl-deutsche-post` in rules (2.0.0-dev.20),
  providers (package manifest 1.0.27, not signed) and server (migration 0049, rules dev.20 vendored,
  providers pin still 1.0.26), with OP-099/OP-116 merged in. Waits for the owner: push rules, sign
  and release providers 1.0.27, pin it, gate, release. Supersedes `feat/deutsche-post`,
  `feat/deutsche-post-rules` and `feat/op-099-116`; rules `main`'s local dev.18/dev.19 commits are
  part of the rules branch. The Deutsche Post theme still needs its `preview.webp` (theme studio)
