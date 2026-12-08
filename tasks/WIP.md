# In progress

Items being worked on right now, with who is on it. Move them to `DONE.md` when shipped.

- TODO §2 provider logos: reviewed official logo-use policies (USPS, UPS, Canada Post, FedEx, DHL)
  on 2026-11-29. None grants clear general permission for an app's carrier-identification picker;
  do not add without permission. Continue checking other providers' terms, recording sources.

- Amazon delivery photo: providers `fe756b2` reads `data-src` (the page's `src` is a grey-pixel
  placeholder). Not released; needs a providers release and server pin. Owner to choose the
  version (Deutsche Post holds 1.0.20 on its branch). Parcel `7bce6031` gets its photo only if
  this ships before its link expires (about 2026-12-10 13:15).
- Deutsche Post provider: branch `feat/deutsche-post` (`962fcc3`, manifest 1.0.20). Open owner
  questions: auto-detection (rules change or server hook), keep Warenpost as a DHL name, a real
  tracking number. Server follow-ups: official-carriers and email-rules tests; re-sign after
  the theme edits.
