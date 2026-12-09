# In progress

Items being worked on right now, with who is on it. Move them to `DONE.md` when shipped.

- TODO §2 provider logos: reviewed official logo-use policies (USPS, UPS, Canada Post, FedEx, DHL)
  on 2026-11-29. None grants clear general permission for an app's carrier-identification picker;
  do not add without permission. Continue checking other providers' terms, recording sources.

- Orders pages (TODO §0b): subagent "Orders pages: table + switchable layouts", branch
  `feat/orders-ui` (worktree `../open-parcels-orders-ui`)
- DHL theme header (TODO §0c) done on providers branch `fix/dhl-header` (`88c9efb`); the same
  agent fixes the 3-column filter grid in Shopee Xpress, Slovenská pošta, Swiss Post and Ukrposhta;
  then release as providers 1.0.24
- Held for the DHL & Deutsche Post merge (TODO §0c), local only: Deutsche Post providers branch
  `feat/deutsche-post` (`c3fae6b`, manifest 1.0.22), server `feat/deutsche-post-rules` (`48bc1b8`),
  rules dev.18/dev.19; OP-099/OP-116 branches `feat/op-099-116` in rules (`485674e`), providers
  (`2345377`) and server (`bdfda7b`)
