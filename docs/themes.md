# Themes

Design note for TODO §3 "Themes". It narrows decision record [0002](decisions/0002-providers.md)
owner decision 10 to what is built now: the theme format, its checks, the built-in themes and the
theme pickers. Themes also install from git repositories and are listed under Integrations → Themes (§4).

## 1. Two pickers, in the footer

The web UI's footer has two dropdowns on every screen (owner 2026-12-09, reversing the single
combined picker of 2026-12-02):

- **Theme:** one entry per theme, by name.
- **Design:** Automatic (the default: light or dark as the device prefers, following its
  changes), Light or Dark. A theme with one variant fixes the design; the dropdown then shows it
  and is locked.

They are kept in the browser's local storage as the theme (`open-parcels.theme-id`, absent for the
default one) and the mode (`open-parcels.mode`: `light` or `dark`, absent for Automatic), like the
language. A theme that is no longer installed falls back to the default one.

**Migration** (`migrateStoredAppearance`, once): the light/dark-only setting from before themes
(`open-parcels.theme`: `system`, `light`, `dark`) became the mode with the default theme, and the
old key is removed.

**Integrations → Themes** lists every installed theme once (not per variant), with the same
Installed/Available filter and search as the other sections: its preview picture, a pill naming
where it comes from (a carrier theme: its provider; a built-in theme: Open Parcels; another: its
repository), and on a carrier theme its "Enable theme" switch.

## 2. The theme manifest (format 1)

Every theme is a folder with `open-parcels-theme.json` and the files it names. The schema is
`server/src/themes/manifest.ts` (zod), the only parser; it refuses unknown keys.

```json
{
  "schema": 1,
  "id": "paper",
  "name": "Paper",
  "description": "Warm paper tones, serif type. Light only.",
  "variants": { "light": { "tokens": { "bg": "#f5f0e6", "text": "#2b2118" } } },
  "font": "Georgia, \"Palatino Linotype\", serif",
  "radius": "6px",
  "space": "18px",
  "fonts": [{ "family": "Example Sans", "file": "example-sans.woff2", "weight": "400 700" }],
  "logo": "logo.svg",
  "icon": "logo.svg",
  "preview": "preview.webp"
}
```

- **Its own stylesheet (`css`).** A theme may bring one plain CSS file (nesting and variables included;
  no build step), applied after the web UI's own: it can restyle anything and change the layout.
  Pictures in `images` are used by file name (`url(pattern.svg)`); other addresses are refused.
- **Otherwise declarative.** Design tokens, font stacks, bundled fonts (WOFF2), a bundled logo and
  icon (SVG or PNG). No code, no URLs: file names have no path, token values are plain colours
  (`#rrggbb`, `rgb()`, `rgba()`), single box shadows, or the map filter's functions; nothing that
  could close a rule, `url(…)`, `var(…)` or `@import`. The web UI's CSP stays as it is: fonts and
  pictures come from this server (`/api/v1/themes/<id>/files/<file>`).
- **Preview (`preview`).** A picture of the parcels page in the theme (light variant if it has
  one), WebP or PNG, at most 64 KiB; 512×320 is shown at 256 px on the theme's card. The official
  themes' previews are made once with the theme studio from its fixtures (made-up data, never live
  data) at 1600×1000 and scaled down; like every file of a theme they are in the signed package
  manifest.
- **Variants:** `light`, `dark` or both. Tokens a variant leaves out take the default theme's value
  for the same mode, as do unset `font`, `mono`, `radius` and `space`.
- **Tokens:** the custom properties in `web/src/styles/tokens.css`, by name without `--`:
  surfaces, text, accents, status colours, shadows, and the map style (`map-filter` for the tiles
  in dark mode, `map-route*` for lines, `map-*` for markers). The web UI's rules use nothing else.
- **Menus:** the header's menus (`.menu`, entries `.menu-item`, `.menu-heading`,
  `.menu-separator`) and the phone menu's sheet (`.sheet`, rows `.sheet-row`) are drawn from the
  `--menu-*` custom properties at the end of `tokens.css` (background, border, radius, shadow,
  type, the entries' hover, current and chosen states, the open trigger). They are not manifest
  tokens: a theme sets them in its stylesheet on `.menu, .sheet` and leaves the parts alone. The
  web UI places a menu itself (4 px below its trigger, left-aligned, flipped at the screen's edge)
  and draws the triggers' chevrons, so a theme adds no carets and no offsets. A theme whose nav is
  a vertical side rail sets `--menu-placement: side` on the nav (`.nav-links`, scoped to the widths
  that show the rail): its menus then open beside the entry, to the right with the tops aligned,
  flipped to the left at the screen's edge. The open menu carries `data-placement="below"` or
  `"side"`.
- **Checked on load** (`server/src/themes/loader.ts`); a theme that fails is not loaded and the
  server logs why: the manifest parses; every variant passes the contrast check (WCAG 2.2 AA, as
  the web UI's own test: text 4.5:1 on the page and on panels, text on accent buttons 4.5:1, the
  focus ring 3:1); every named file exists, is at most 256 KiB (images) or 512 KiB (fonts), and is
  what its extension says; an SVG has no script, event handler, foreign content, entity, import,
  or link and `url()` other than to its own `#fragments`; the id matches the repo manifest's and
  is not `default`.

## 3. Built-in themes and the repo manifest

- `server/themes/open-parcels-repo.json` is a repo manifest (`server/src/provider/repo-manifest.ts`,
  format 1, `themes: [{ id, folder }]`), the same format a provider repository will use; it also
  takes `consumers: [{ id, folder }]` ([`consumers.md`](consumers.md)), and `providers` is added by
  the step that reads it ([`official-providers-repo.md`](official-providers-repo.md)).
- **`default`:** the web UI's own look. Its manifest holds the same values as the stylesheet, and a
  test keeps both equal; the stylesheet paints the page before the theme list arrives.
- **`paper`:** an example with one light variant, its own font stack, radius, spacing and logo.
- **Carrier themes** (`carrier_<name>`): one per carrier look, after its website, written by
  hand in the providers repository's `themes/<id>/` (stylesheet, tokens and its own drawings).
  A provider ships the themes its manifest lists in `themes` (unset: the one named after it,
  `carrier_<provider id>`); DHL & Deutsche Post ships two, `carrier_dhl` and
  `carrier_deutsche_post`. They are not built in: they are verified installs of the official
  repository in `<data>/installs/themes/`, installed once from the repository's newest release and
  updated from its signed package ([decisions 0006](decisions/0006-starter-installs.md),
  [0007](decisions/0007-core-only-image.md)). The
  theme menu offers one while its **Enable theme** switch is on, so the menu stays short.
  The switch is one server-wide setting per carrier theme, shown on the theme's card under
  Integrations → Themes and on each of its provider's connection cards under Sources (named after
  the theme when the provider ships several). Only an admin changes it. Adding a connection of the
  provider switches all its themes on, deleting its last connection switches them off (database
  triggers, migrations 0043 and 0049: the provider's row in `carrier_themes`, and per theme an
  override in `carrier_theme_overrides` that the triggers clear); in between the admin decides,
  and pausing a connection changes nothing. The setting is `themes` in `GET /api/v1/carriers`
  (empty: no theme) and `PUT /api/v1/carriers/{id}/themes/{theme}`.
- `GET /api/v1/themes` lists the loaded themes (public, like the web UI's files) with complete
  token sets; the web UI puts the chosen variant's tokens on the root element.

## 4. Installing from repositories

Installing themes from git repositories is built (2026-11-26, `docs/registry-and-installs.md`):
Carrier plugins (under Integrations) checks a repository, downloads the theme's manifest and bundled files at the
pinned commit into `<data>/installs/themes/<id>/` and loads it with
`loadTheme(folder, defaultTheme)`, which runs every check above; a theme that fails is not
installed.
