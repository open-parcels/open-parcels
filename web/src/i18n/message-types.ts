import { hasValues, parse, type Catalog } from "./catalog";

/** What is read of FormatJS's parsed text. Types: 1 argument, 2 number, 5 select, 6 plural. */
interface Element {
  readonly type: number;
  readonly value: string;
  readonly options?: Readonly<Record<string, { readonly value: readonly Element[] }>>;
}

/** The values of a text with their types, from how the text uses them. */
export function valueTypes(text: string): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  const add = (name: string, ...types: string[]): void => {
    found.set(name, new Set([...(found.get(name) ?? []), ...types]));
  };
  const walk = (elements: readonly Element[]): void => {
    for (const element of elements) {
      if (element.type === 1) add(element.value, "string");
      if (element.type === 2) add(element.value, "number");
      if (element.options === undefined) continue;
      const options = Object.keys(element.options);
      if (element.type === 6) add(element.value, "number");
      else if (options.includes("true")) add(element.value, "boolean");
      else if (options.includes("none")) add(element.value, "string", "null");
      else add(element.value, "string");
      for (const option of Object.values(element.options)) walk(option.value);
    }
  };
  if (hasValues(text)) walk(parse(text, "en").getAst() as readonly Element[]);
  return found;
}

function typeOf(node: string | Catalog, indent: string): string {
  if (typeof node === "string") {
    const values = [...valueTypes(node)].map(
      ([name, types]) => `${name}: ${[...types].join(" | ")}`,
    );
    return values.length === 0 ? "string" : `(values: { ${values.join("; ")} }) => string`;
  }
  const lines = Object.entries(node).map(
    ([key, child]) => `${indent}  readonly ${key}: ${typeOf(child, `${indent}  `)};\n`,
  );
  return `{\n${lines.join("")}${indent}}`;
}

/** The TypeScript source of `messages.generated.ts`, from the English catalog. */
export function messageTypes(catalog: Catalog): string {
  return `// Generated from locales/en.json by \`npm run l10n\`. Do not edit.\nexport interface Messages ${typeOf(catalog, "")}\n`;
}
