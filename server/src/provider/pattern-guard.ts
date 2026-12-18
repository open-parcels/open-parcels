/**
 * Patterns from installed code run in the core (manifest `accepts` and `placeholders`, `pattern` in
 * a guest's JSON Schemas), so one that backtracks without end would freeze the server (AU-1-36).
 * A repeated group may hold neither a repetition nor alternatives, at any depth: `(a+)+`,
 * `((a+))+`, `(a|a)*` and `(?:x(?:y*)z){2,}` are refused; `(?:-[A-Z]{2})?` and `(\d{3})+` pass,
 * since an optional group or a fixed count cannot split a text more than one way.
 */

interface Group {
  /** Somewhere inside: a quantifier that can match more than one length, or a `|`. */
  ambiguous: boolean;
}

/** The quantifier starting at `at`: its length, and whether it repeats without a fixed count. */
function quantifierAt(
  pattern: string,
  at: number,
): { length: number; varies: boolean; many: boolean } | null {
  const char = pattern[at];
  if (char === "*" || char === "+") return withLazy(pattern, at, 1, true, true);
  if (char === "?") return withLazy(pattern, at, 1, true, false);
  if (char !== "{") return null;
  const match = /^\{(\d+)(,(\d*))?\}/u.exec(pattern.slice(at));
  if (match === null) return null;
  const low = Number(match[1]);
  const high = match[2] === undefined ? low : match[3] === "" ? Infinity : Number(match[3]);
  return withLazy(pattern, at, match[0].length, high !== low, high > 1);
}

function withLazy(
  pattern: string,
  at: number,
  length: number,
  varies: boolean,
  many: boolean,
): { length: number; varies: boolean; many: boolean } {
  return { length: pattern[at + length] === "?" ? length + 1 : length, varies, many };
}

/** Past the character class opening at `at` (escapes inside honoured). */
function afterClass(pattern: string, at: number): number {
  let index = at + 1;
  if (pattern[index] === "^") index += 1;
  if (pattern[index] === "]") index += 1;
  while (index < pattern.length && pattern[index] !== "]") {
    index += pattern[index] === "\\" ? 2 : 1;
  }
  return index + 1;
}

/** Past a group's opening at `at`: `(`, `(?:`, `(?=`, `(?!`, `(?<=`, `(?<!` or `(?<name>`. */
function afterOpening(pattern: string, at: number): number {
  const prefix = /^\((?:\?(?:[:=!]|<[=!]|<[^>]*>))?/u.exec(pattern.slice(at));
  return at + (prefix?.[0].length ?? 1);
}

/** Whether `pattern` holds a repeated group that can backtrack without end. */
export function backtracksBadly(pattern: string): boolean {
  const open: Group[] = [{ ambiguous: false }];
  const mark = (): void => {
    for (const group of open) group.ambiguous = true;
  };
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index];
    let closed: Group | undefined;
    if (char === "\\") {
      index += 2;
      continue;
    } else if (char === "[") {
      index = afterClass(pattern, index);
      continue;
    } else if (char === "(") {
      open.push({ ambiguous: false });
      index = afterOpening(pattern, index);
      continue;
    } else if (char === "|") {
      mark();
    } else if (char === ")") {
      closed = open.length > 1 ? open.pop() : undefined;
    }
    // A quantifier may follow any atom; after a group it repeats the whole group.
    const quantifier = quantifierAt(pattern, char === ")" ? index + 1 : index);
    if (quantifier === null) {
      index += 1;
      continue;
    }
    if (closed?.ambiguous === true && quantifier.many) return true;
    if (quantifier.varies) mark();
    index += quantifier.length + (char === ")" ? 1 : 0);
  }
  return false;
}

/** Every `pattern` and `patternProperties` key in a JSON Schema, at any depth. */
export function schemaPatterns(schema: unknown): string[] {
  if (Array.isArray(schema)) return schema.flatMap(schemaPatterns);
  if (schema === null || typeof schema !== "object") return [];
  return Object.entries(schema).flatMap(([key, value]) => [
    ...(key === "pattern" && typeof value === "string" ? [value] : []),
    ...(key === "patternProperties" && value !== null && typeof value === "object"
      ? Object.keys(value as object)
      : []),
    ...schemaPatterns(value),
  ]);
}
