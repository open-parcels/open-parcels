/**
 * Small, dependency-free readers for server-rendered carrier pages: entity decoding, tag-free
 * text, attributes, a tokenizer and a table reader.
 */
import { UnexpectedResponseError } from "../errors.js";

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  auml: "ä",
  ouml: "ö",
  uuml: "ü",
  Auml: "Ä",
  Ouml: "Ö",
  Uuml: "Ü",
  szlig: "ß",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  ntilde: "ñ",
  Ntilde: "Ñ",
  ccedil: "ç",
  Ccedil: "Ç",
  ordf: "ª",
  ordm: "º",
};

function codePoint(value: number): string | undefined {
  return Number.isInteger(value) && value > 0 && value <= 0x10ffff
    ? String.fromCodePoint(value)
    : undefined;
}

/** Decodes numeric and common named entities. Unknown names and invalid numbers stay as they are. */
export function unescapeHtml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith("#x") || name.startsWith("#X")) {
      return codePoint(Number.parseInt(name.slice(2), 16)) ?? whole;
    }
    if (name.startsWith("#")) {
      return codePoint(Number.parseInt(name.slice(1), 10)) ?? whole;
    }
    // Own names only: `&constructor;` must not turn into Object's constructor (OP-104).
    const known = [name, name.toLowerCase()].find((key) => Object.hasOwn(ENTITIES, key));
    return known === undefined ? whole : (ENTITIES[known] ?? whole);
  });
}

/** Collapses whitespace, non-breaking spaces included, and trims. */
export function cleanText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Tag-free, unescaped, whitespace-collapsed text of an HTML fragment. */
export function textOf(fragment: string): string {
  return cleanText(unescapeHtml(fragment.replace(/<[^>]*>/g, " ")));
}

/** Attributes of one tag: lower-cased names, unescaped values; the first of a name wins. */
function attributes(source: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const match of source.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    const name = match[1]?.toLowerCase();
    if (name !== undefined && !result.has(name)) {
      result.set(name, unescapeHtml(match[2] ?? match[3] ?? match[4] ?? ""));
    }
  }
  return result;
}

export interface HtmlHandler {
  start(tag: string, attrs: Map<string, string>): void;
  end(tag: string): void;
  data(text: string): void;
}

const VOID_TAGS = new Set(["input", "img", "br", "hr", "meta", "link", "source", "wbr"]);
const RAW_TEXT_TAGS = new Set(["script", "style"]);

/** Feeds tags and decoded text to the handler, skipping comments, scripts and styles. */
export function walkHtml(html: string, handler: HtmlHandler): void {
  const token = /<!--[\s\S]*?-->|<!\w[^>]*>|<(\/?)([a-zA-Z][\w:-]*)([^>]*)>|([^<]+)|</g;
  for (let match = token.exec(html); match !== null; match = token.exec(html)) {
    const [whole, closing, rawTag, rest, data] = match;
    if (data !== undefined) {
      handler.data(unescapeHtml(data));
      continue;
    }
    if (rawTag === undefined) {
      continue;
    }
    const tag = rawTag.toLowerCase();
    if (closing === "/") {
      handler.end(tag);
      continue;
    }
    if (RAW_TEXT_TAGS.has(tag)) {
      // Skip the script or style body entirely; its text is never read.
      const close = html.toLowerCase().indexOf(`</${tag}`, token.lastIndex);
      token.lastIndex = close === -1 ? html.length : close;
      continue;
    }
    handler.start(tag, attributes(rest ?? ""));
    if (VOID_TAGS.has(tag) || whole.endsWith("/>")) {
      handler.end(tag);
    }
  }
}

/** One cell: its text, whether it is a header cell (`th`), and its attributes. */
export interface HtmlCell {
  readonly text: string;
  readonly header: boolean;
  readonly attrs: ReadonlyMap<string, string>;
}

/** One row's cells and the row's own attributes. */
export interface HtmlRow {
  readonly attrs: ReadonlyMap<string, string>;
  readonly cells: readonly HtmlCell[];
}

/**
 * One table on a page: its classes, id, the last heading before it, its rows of cell text, and
 * the same rows with attributes and header marks (`details`).
 */
export interface HtmlTable {
  readonly classes: ReadonlySet<string>;
  readonly id: string | null;
  readonly heading: string;
  readonly rows: string[][];
  readonly details: HtmlRow[];
}

export interface HtmlTables {
  readonly tables: readonly HtmlTable[];
  /** All visible text, whitespace collapsed. */
  readonly text: string;
  /** The text of every paragraph (`p`), with `paragraphs: true`; else empty. */
  readonly paragraphs: readonly string[];
}

export interface ReadTablesOptions {
  /**
   * A table inside a table: `reject` (default) throws `UnexpectedResponseError`; `allow` reads it
   * as a table of its own, listed after the one around it, which goes on after it closes.
   */
  readonly nested?: "reject" | "allow";
  /** Tags whose text is the heading of the tables after them. Default `["h3"]`. */
  readonly headings?: readonly string[];
  /** Collect each paragraph's text in `paragraphs`. Default false. */
  readonly paragraphs?: boolean;
}

interface OpenCell {
  readonly header: boolean;
  readonly attrs: ReadonlyMap<string, string>;
  readonly parts: string[];
}

interface OpenTable {
  readonly table: HtmlTable;
  row: { readonly attrs: ReadonlyMap<string, string>; readonly cells: HtmlCell[] } | null;
  cell: OpenCell | null;
}

/** Mutable state of the scan; kept in one object so each step stays small. */
interface Scan {
  readonly carrier: string;
  readonly options: ReadTablesOptions;
  heading: string;
  headingParts: string[] | null;
  /** The tables open around the current point, innermost last. */
  readonly open: OpenTable[];
  paragraph: string[] | null;
  readonly tables: HtmlTable[];
  readonly text: string[];
  readonly paragraphs: string[];
}

function closeCell(open: OpenTable): void {
  if (open.cell !== null && open.row !== null) {
    const { header, attrs, parts } = open.cell;
    open.row.cells.push({ text: cleanText(parts.join("")), header, attrs });
  }
  open.cell = null;
}

function closeRow(open: OpenTable | undefined): void {
  if (open === undefined) {
    return;
  }
  closeCell(open);
  if (open.row !== null) {
    open.table.rows.push(open.row.cells.map((cell) => cell.text));
    open.table.details.push(open.row);
  }
  open.row = null;
}

function addText(scan: Scan, value: string): void {
  scan.text.push(value);
  scan.open.at(-1)?.cell?.parts.push(value);
  scan.headingParts?.push(value);
  scan.paragraph?.push(value);
}

function openTable(scan: Scan, attrs: Map<string, string>): void {
  if (scan.open.length > 0 && scan.options.nested !== "allow") {
    throw new UnexpectedResponseError(`${scan.carrier} page has a nested table.`);
  }
  const classes = new Set((attrs.get("class") ?? "").split(/\s+/));
  const table: HtmlTable = {
    classes,
    id: attrs.get("id") ?? null,
    heading: scan.heading,
    rows: [],
    details: [],
  };
  scan.tables.push(table);
  scan.open.push({ table, row: null, cell: null });
}

function openTag(scan: Scan, tag: string, attrs: Map<string, string>): void {
  const current = scan.open.at(-1);
  if (tag === "table") {
    openTable(scan, attrs);
  } else if (tag === "tr" && current !== undefined) {
    closeRow(current);
    current.row = { attrs, cells: [] };
  } else if ((tag === "td" || tag === "th") && current !== undefined && current.row !== null) {
    closeCell(current);
    current.cell = { header: tag === "th", attrs, parts: [] };
  } else if ((scan.options.headings ?? ["h3"]).includes(tag)) {
    scan.headingParts = [];
  } else if (tag === "p" && scan.options.paragraphs === true) {
    scan.paragraph = [];
  } else if (tag === "br") {
    addText(scan, " ");
  }
}

function closeTag(scan: Scan, tag: string): void {
  const current = scan.open.at(-1);
  if ((tag === "td" || tag === "th") && current !== undefined) {
    closeCell(current);
  } else if (tag === "tr") {
    closeRow(current);
  } else if (tag === "table" && current !== undefined) {
    closeRow(current);
    scan.open.pop();
  } else if (scan.headingParts !== null && (scan.options.headings ?? ["h3"]).includes(tag)) {
    scan.heading = cleanText(scan.headingParts.join("")).toLowerCase();
    scan.headingParts = null;
  } else if (tag === "p" && scan.paragraph !== null) {
    scan.paragraphs.push(cleanText(scan.paragraph.join("")));
    scan.paragraph = null;
  }
}

/**
 * Collects every table (rows of cell text, and the same rows with attributes) and the visible
 * text of a page. Scripts, styles and comments are skipped. A nested table is an unexpected
 * response naming `carrier`, unless `options.nested` allows it (OP-112).
 */
export function readTables(
  html: string,
  carrier: string,
  options: ReadTablesOptions = {},
): HtmlTables {
  const scan: Scan = {
    carrier,
    options,
    heading: "",
    headingParts: null,
    open: [],
    paragraph: null,
    tables: [],
    text: [],
    paragraphs: [],
  };
  walkHtml(html, {
    start: (tag, attrs) => {
      openTag(scan, tag, attrs);
    },
    end: (tag) => {
      closeTag(scan, tag);
    },
    data: (data) => {
      addText(scan, data);
    },
  });
  for (const open of scan.open) {
    closeRow(open);
  }
  return { tables: scan.tables, text: cleanText(scan.text.join(" ")), paragraphs: scan.paragraphs };
}
