# Translations

Open Parcels speaks English, German, Spanish, French, Italian, Dutch and Polish. English is the
source; a text missing in another language is shown in English.

| Files | Texts |
| --- | --- |
| `web/src/i18n/locales/<language>.json` | The web UI |
| `server/src/i18n/locales/<language>.json` | Notifications, the calendar feed, map credits |
| `server/src/i18n/locales/providers.<language>.json` | The providers' forms and steps, keyed by their English text |

The texts are [ICU MessageFormat](https://unicode-org.github.io/icu/userguide/format_parse/messages/),
which translation tools such as Weblate read:

- `{name}` is filled in. Keep the name, move it where your language needs it.
- `{count, plural, one {# parcel} other {# parcels}}` picks a form by number; `#` is the number. Give
  every form your language has (Polish: `one`, `few`, `many`, `other`).
- `{commit, select, none {} other { ({commit})}}` picks by value: keep the option names, translate
  what is in their braces.
- Write apostrophes as ’. A straight one before `{` switches the placeholder off.
- The words for our terms are in [`glossary.md`](glossary.md). "Provider" and "Consumer" stay English.

The tests compare every language with English: the same texts, the same values, every plural form.

## Changing an English text

Edit `en.json`, then run `npm run l10n` in `web/`: it writes `messages.generated.ts`, so the compiler
knows each text and its values (`t.parcels.stopsAway({ stops: 3 })`). Then update the other languages.

## Adding a language

1. Copy the three English files (for the providers: the keys of `providers.de.json`) and translate them.
2. Add the language to `web/src/i18n/language.ts` with its flag (`web/src/components/Flag.tsx`), and to
   `server/src/i18n/language.ts`, `text.ts` and `translate.ts`.
