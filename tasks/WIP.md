# In progress

Items being worked on right now, with who is on it. Move them to `DONE.md` when shipped.

- Amazon follow-ups (TODO §0b old orders, §0e details), branches `feat/amazon-followups`: providers
  `353a028` + manifest 1.0.29 unsigned (`9e9565e`); server: `FetchResult.blocked`, an order report
  without a status keeps the stored one, migration 0050 (old status words; Amazon orders over 90
  days without an open parcel delivered). Waits for the owner: sign and release providers 1.0.29,
  pin it, gate. Release order: the server's API change ships with or before the provider.

- Core-only image (TODO §0a, decision record 0007), branch `feat/core-image` (worktree
  `/workspace/work/op-core-image`): built and gated, waits for the owner's review. Not shipped,
  pushed or published. Needs the gate scripts to lay out a providers checkout (see the branch's
  report: `op-gate-nas.sh`, `op-gate.sh` on the PC, `op-quick.sh`; `op-pin-providers.sh` retires).

- TODO §2 provider logos: reviewed official logo-use policies (USPS, UPS, Canada Post, FedEx, DHL)
  on 2026-11-29. None grants clear general permission for an app's carrier-identification picker;
  do not add without permission. Continue checking other providers' terms, recording sources.

- DHL & Deutsche Post (TODO §0c), local branches `feat/dhl-deutsche-post` in rules (2.0.0-dev.20),
  providers (package manifest 1.0.27, not signed) and server (migration 0049, rules dev.20 vendored,
  providers pin still 1.0.26), with OP-099/OP-116 merged in. Waits for the owner: push rules, sign
  and release providers 1.0.27, pin it, gate, release. Supersedes `feat/deutsche-post`,
  `feat/deutsche-post-rules` and `feat/op-099-116`; rules `main`'s local dev.18/dev.19 commits are
  part of the rules branch. The Deutsche Post theme still needs its `preview.webp` (theme studio)
