# In progress

Items being worked on right now, with who is on it. Move them to `DONE.md` when shipped.

- TODO §2 provider logos: reviewed official logo-use policies (USPS, UPS, Canada Post, FedEx, DHL)
  on 2026-11-29. None grants clear general permission for an app's carrier-identification picker;
  do not add without permission. Continue checking other providers' terms, recording sources.

- Orders pages (TODO §0b): branch `feat/orders-ui` (worktree `../open-parcels-orders-ui`):
  `1b93e88` sortable orders API (migration 0047), `af765f2` table + layouts A/B/C, `e492584` CSS;
  gate passed. Now: shop link (+ providers branch `feat/order-url`), search, icon switch, the
  doubled tracking number, visual re-check on the PC
- Filter rows in DHL, Shopee Xpress, Slovenská pošta, Swiss Post, Ukrposhta: providers 1.0.24
  (`216a0c3`) signed and pinned; gate, release, deploy and publish running
- Held for the DHL & Deutsche Post merge (TODO §0c), local only: Deutsche Post providers branch
  `feat/deutsche-post` (`c3fae6b`, manifest 1.0.22), server `feat/deutsche-post-rules` (`48bc1b8`),
  rules dev.18/dev.19; OP-099/OP-116 branches `feat/op-099-116` in rules (`485674e`), providers
  (`2345377`) and server (`bdfda7b`)
