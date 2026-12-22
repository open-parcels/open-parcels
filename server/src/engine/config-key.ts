function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, entry]) => [key, canonical(entry)]),
    );
  }
  return value;
}

/**
 * A connection configuration in one spelling, key order aside, so two connections can be compared. Takes
 * the stored JSON text or the parsed value; unreadable text is its own key.
 */
export function configKey(config: unknown): string {
  if (typeof config === "string") {
    try {
      return JSON.stringify(canonical(JSON.parse(config)));
    } catch {
      return `invalid:${config}`;
    }
  }
  return JSON.stringify(canonical(config ?? {}));
}
