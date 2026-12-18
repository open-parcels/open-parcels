/** Drops comments (`(p=REJECT sp=REJECT)`); one level of nesting is all real headers use. */
function withoutComments(value: string): string {
  return value.replace(/\((?:[^()]|\([^()]*\))*\)/g, " ");
}

/**
 * Splits on a separator outside quoted strings (RFC 8601 values may quote `;` and spaces), so a
 * crafted quoted value cannot start a result of its own (AU-1-43).
 */
function splitOutsideQuotes(value: string, separator: RegExp): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < value.length; index += 1) {
    const char = value.charAt(index);
    if (char === "\\" && quoted) {
      current += char + value.charAt(index + 1);
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
      current += char;
    } else if (!quoted && separator.test(char)) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
}

/**
 * DMARC's relaxed alignment without the public suffix list: the signer is the sender's domain, a
 * parent of it or a child of it. A signer without a dot (a top-level domain) never aligns.
 */
function aligned(signer: string, domain: string): boolean {
  return (
    signer.includes(".") &&
    (signer === domain || domain.endsWith(`.${signer}`) || signer.endsWith(`.${domain}`))
  );
}

/** `header.i=@example.com` or `header.i=user@example.com`: the domain after the `@`. */
function domainOf(identity: string | undefined): string | undefined {
  const domain = identity?.slice(identity.lastIndexOf("@") + 1);
  return domain === "" ? undefined : domain;
}

/**
 * True when an `Authentication-Results` header (RFC 8601) says DKIM passed for a signer aligned
 * with `domain`, or DMARC passed for `domain` itself.
 */
export function authenticatedSender(header: string | null, domain: string): boolean {
  if (header === null) return false;
  // The first part names the server that checked (authserv-id); each other part is one method.
  for (const part of splitOutsideQuotes(withoutComments(header), /;/).slice(1)) {
    const [result = "", ...properties] = splitOutsideQuotes(part.trim(), /\s/).filter(
      (token) => token !== "",
    );
    const [method, outcome] = result.toLowerCase().split("=");
    if (outcome !== "pass") continue;
    const values = new Map(
      properties.map((property) => {
        const at = property.indexOf("=");
        return [
          property.slice(0, at).toLowerCase(),
          property
            .slice(at + 1)
            .replace(/^"|"$/g, "")
            .toLowerCase(),
        ] as const;
      }),
    );
    if (method === "dkim") {
      const signer = values.get("header.d") ?? domainOf(values.get("header.i"));
      if (signer !== undefined && aligned(signer, domain)) return true;
    }
    if (method === "dmarc" && values.get("header.from") === domain) return true;
  }
  return false;
}
