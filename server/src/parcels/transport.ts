/** How a parcel travels, as its map icon shows it. */
export const TRANSPORTS = [
  "plane",
  "ship",
  "heli",
  "train",
  "bike",
  "van",
  "truck",
  "unknown",
] as const;
export type Transport = (typeof TRANSPORTS)[number];

/**
 * Whole words or phrases in the carrier's text: "transport" is not "port", "shipment" not
 * "ship". German compounds are listed as they are written.
 */
const TRANSPORT_WORDS: readonly (readonly [Transport, readonly string[]])[] = [
  [
    "plane",
    ["plane", "flight", "aircraft", "airplane", "air freight", "luftfracht", "flugzeug", "flying"],
  ],
  ["ship", ["ship", "boat", "schiff", "ocean", "sea freight", "seefracht", "vessel", "container"]],
  ["heli", ["helicopter", "hubschrauber"]],
  ["train", ["train", "rail", "bahn", "railway"]],
  ["bike", ["bike", "bicycle", "fahrrad", "cycling", "radfahrer"]],
  ["van", ["van", "delivery vehicle", "zustellfahrzeug", "delivery", "courier", "filiale"]],
  ["truck", ["truck", "lkw", "hauler", "laster", "freight", "cargo", "transit", "sorting"]],
];

function hasWord(text: string, word: string): boolean {
  const isLetter = (char: string): boolean => /\p{L}/u.test(char);
  let from = text.indexOf(word);
  while (from !== -1) {
    const before = from === 0 ? "" : text.charAt(from - 1);
    const after = text.charAt(from + word.length);
    if (!isLetter(before) && !isLetter(after)) return true;
    from = text.indexOf(word, from + 1);
  }
  return false;
}

/**
 * How a parcel travels, guessed from the newest scan whose text says anything about it (worked
 * out here so the web UI and the apps draw the same icon without reading the history).
 */
export function transportOf(
  events: readonly { readonly raw_status: string; readonly timestamp: string }[],
): Transport {
  const newestFirst = [...events].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  for (const event of newestFirst) {
    const text = event.raw_status.toLowerCase();
    const match = TRANSPORT_WORDS.find(([, words]) => words.some((word) => hasWord(text, word)));
    if (match !== undefined) return match[0];
  }
  return "unknown";
}
