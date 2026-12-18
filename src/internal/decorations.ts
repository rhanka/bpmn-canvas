import type {
  DiagramDecorations,
  DiagramSymbolKind,
  HeaderDecorations,
  NoteDecorations,
  NoteStyle,
  SymbolKeyDecorations,
  SymbolKeyStyle,
} from "./contracts.js";
/** A page whose bottom edge waves, as the document glyph of the key. */
function pageGlyph(w: number, h: number): string {
  const edge = h * 0.85;
  return `M0 0H${w}V${edge}Q${w * 0.75} ${h * 0.63} ${w * 0.5} ${edge}Q${w * 0.25} ${h * 1.07} 0 ${edge}Z`;
}
// Pure helpers of the opt-in decorations: the closed shape of the option, where the header and the symbol key go,
// and the geometry of the symbols the key draws. No DOM, no bpmn-js: the drawing module and the canvas fit read
// the same plan, so what is drawn is exactly what the viewport is stretched to.

export interface DecorationBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Every symbol a key can draw, in the order the documentation lists them. */
export const SYMBOLS: readonly DiagramSymbolKind[] = [
  "task",
  "subprocess",
  "event",
  "gateway",
  "external",
  "data",
  "document",
  "application",
  "lane",
  "pool",
  "note",
];

const DEFAULT_FONT_FAMILY = "Arial, sans-serif";
const DEFAULT_FONT_SIZE = 12;
const DEFAULT_TEXT = "black";
const DEFAULT_LINE = "black";
const DEFAULT_FILL = "white";
/** Inner padding of a decoration box, in px. */
const PADDING = 10;
/** Space between the header (or the key) and the diagram, in px. */
const GAP = 16;
const LEADING = 1.25;
/** Room the title always keeps, so a title block never squeezes it out. */
const MIN_TITLE_WIDTH = 160;

/** A refused decoration configuration. The message names the field. */
export class DecorationConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecorationConfigError";
  }
}

// --- validation ---------------------------------------------------------------

// No width is stated for a character: an over-estimate keeps the drawn text inside the box the plan reserved.
const NARROW = new Set("ijltfrI.,:;'!|()[]-".split(""));
const WIDE = new Set("mwMW@%".split(""));

/** Width of a string in px, deliberately on the generous side (the geometry must contain the paint). */
export function estimateWidth(text: string, fontSize: number, bold = false): number {
  let em = 0;
  for (const char of text) {
    if (char === " ") em += 0.28;
    else if (NARROW.has(char)) em += 0.34;
    else if (WIDE.has(char)) em += 0.9;
    else if (char >= "A" && char <= "Z") em += 0.66;
    else if (char >= "0" && char <= "9") em += 0.58;
    else em += 0.55;
  }
  return em * fontSize * (bold ? 1.08 : 1) * 1.1;
}

/** Greedy word wrap at a stated size; a word wider than the line is broken by characters. */
export function wrapEstimate(text: string, fontSize: number, maxWidth: number, bold = false): string[] {
  const width = Math.max(8, maxWidth);
  const lines: string[] = [];
  for (const paragraph of String(text).split("\n")) {
    let current = "";
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = current ? `${current} ${word}` : word;
      if (estimateWidth(candidate, fontSize, bold) <= width) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      current = "";
      while (estimateWidth(word, fontSize, bold) > width && [...word].length > 1) {
        let cut = [...word].length;
        while (cut > 1 && estimateWidth([...word].slice(0, cut).join(""), fontSize, bold) > width) cut -= 1;
        lines.push([...word].slice(0, cut).join(""));
        word = [...word].slice(cut).join("");
      }
      current = word;
    }
    lines.push(current);
  }
  return lines.filter((line) => line !== "").length ? lines : [""];
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function refuse(path: string, requirement: string, value: unknown): never {
  const received = value === undefined ? "nothing" : typeof value === "string" ? JSON.stringify(value) : String(value);
  const prefix = path === "decorations" || path.startsWith("decorations.") || path.startsWith("decorations[") ? "" : "decorations.";
  throw new DecorationConfigError(`${prefix}${path} must be ${requirement} (received ${received})`);
}

function closed(value: unknown, path: string, keys: readonly string[]): Record<string, unknown> {
  if (!isObject(value)) refuse(path, "an object", value);
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) refuse(path === "" ? key : `${path}.${key}`, "a known field", value[key]);
  }
  return value;
}

function text(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim() === "") refuse(path, "a non-empty string", value);
  return value;
}

function paint(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim() === "") refuse(path, "a paint (a colour or none)", value);
  return value;
}

function number(value: unknown, path: string, minimum: number, strict = false): number {
  if (!isNumber(value)) refuse(path, `a finite number${strict ? ` greater than ${minimum}` : ` of at least ${minimum}`}`, value);
  if (strict ? value <= minimum : value < minimum) refuse(path, strict ? `a finite number greater than ${minimum}` : `a finite number of at least ${minimum}`, value);
  return value;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") refuse(path, "true or false", value);
  return value;
}

const STYLE_KEYS = ["fill", "stroke", "strokeWidth", "color", "fontFamily", "fontSize", "fontWeight"];
const SYMBOL_KEY_STYLE_KEYS = [...STYLE_KEYS, "symbolSize", "columnGap", "rowGap"];
const NOTE_STYLE_KEYS = [...STYLE_KEYS, "dash", "padding"];

function readStyle(value: unknown, path: string, keys: readonly string[]): void {
  const style = closed(value, path, keys);
  if (style.fill !== undefined) paint(style.fill, `${path}.fill`);
  if (style.stroke !== undefined) paint(style.stroke, `${path}.stroke`);
  if (style.color !== undefined) paint(style.color, `${path}.color`);
  if (style.strokeWidth !== undefined) number(style.strokeWidth, `${path}.strokeWidth`, 0, true);
  for (const key of ["fontSize", "symbolSize"] as const) {
    if (style[key] !== undefined) number(style[key], `${path}.${key}`, 1, true);
  }
  for (const key of ["columnGap", "rowGap", "padding"] as const) {
    if (style[key] !== undefined) number(style[key], `${path}.${key}`, 0);
  }
  if (style.fontWeight !== undefined && (!isNumber(style.fontWeight) || style.fontWeight < 100 || style.fontWeight > 900)) {
    refuse(`${path}.fontWeight`, "a weight from 100 to 900", style.fontWeight);
  }
  if (style.dash !== undefined) text(style.dash, `${path}.dash`);
  if (style.fontFamily !== undefined) text(style.fontFamily, `${path}.fontFamily`);
}

function readHeader(value: unknown): void {
  const header = closed(value, "header", ["title", "banner", "titleBlock", "style", "gap"]);
  if (header.title !== undefined) {
    if (typeof header.title === "string") text(header.title, "header.title");
    else {
      const title = closed(header.title, "header.title", ["fromDiagramName"]);
      if (title.fromDiagramName !== true) refuse("header.title.fromDiagramName", "true", title.fromDiagramName);
    }
  }
  if (header.gap !== undefined) number(header.gap, "header.gap", 0);
  if (header.style !== undefined) readStyle(header.style, "header.style", STYLE_KEYS);
  if (header.banner !== undefined) {
    const banner = closed(header.banner, "header.banner", ["text", "height", "style"]);
    text(banner.text, "header.banner.text");
    if (banner.height !== undefined) number(banner.height, "header.banner.height", 1, true);
    if (banner.style !== undefined) readStyle(banner.style, "header.banner.style", STYLE_KEYS);
  }
  if (header.titleBlock !== undefined) {
    const block = closed(header.titleBlock, "header.titleBlock", ["width", "height", "fields", "style", "labelWidth"]);
    const blockWidth = number(block.width, "header.titleBlock.width", 0, true);
    number(block.height, "header.titleBlock.height", 0, true);
    const statedLabelWidth = block.labelWidth === undefined ? undefined : number(block.labelWidth, "header.titleBlock.labelWidth", 0, true);
    const labelWidth = statedLabelWidth ?? Math.round(blockWidth * 0.45);
    if (labelWidth >= blockWidth) refuse("header.titleBlock.labelWidth", `less than the block width of ${blockWidth}`, statedLabelWidth);
    const blockStyle = isObject(block.style) ? block.style : undefined;
    const headerStyle = isObject(header.style) ? header.style : undefined;
    const blockSize = isNumber(blockStyle?.fontSize) ? blockStyle.fontSize : Math.max(9, Math.round((isNumber(headerStyle?.fontSize) ? headerStyle.fontSize : DEFAULT_FONT_SIZE) - 1));
    const labelBold = isNumber(blockStyle?.fontWeight) && blockStyle.fontWeight >= 600;
    if (!Array.isArray(block.fields)) refuse("header.titleBlock.fields", "an array of label/value rows", block.fields);
    block.fields.forEach((field, index) => {
      const row = closed(field, `header.titleBlock.fields[${index}]`, ["label", "value"]);
      const label = text(row.label, `header.titleBlock.fields[${index}].label`);
      const value = text(row.value, `header.titleBlock.fields[${index}].value`);
      if (estimateWidth(label, blockSize, labelBold) > labelWidth - 6) refuse(`header.titleBlock.fields[${index}].label`, `a width of at most ${labelWidth - 6} at the block size`, label);
      if (estimateWidth(value, blockSize) > blockWidth - labelWidth - 6) refuse(`header.titleBlock.fields[${index}].value`, `a width of at most ${blockWidth - labelWidth - 6} at the block size`, value);
    });
    if (block.style !== undefined) readStyle(block.style, "header.titleBlock.style", STYLE_KEYS);
  }
}

function readSymbolKey(value: unknown): void {
  const key = closed(value, "symbolKey", ["enabled", "entries", "style", "placement", "gap"]);
  if (key.enabled !== undefined) boolean(key.enabled, "symbolKey.enabled");
  if (key.placement !== undefined && key.placement !== "below" && key.placement !== "right") refuse("symbolKey.placement", "below or right", key.placement);
  if (key.gap !== undefined) number(key.gap, "symbolKey.gap", 0);
  if (key.style !== undefined) readStyle(key.style, "symbolKey.style", SYMBOL_KEY_STYLE_KEYS);
  if (!Array.isArray(key.entries)) refuse("symbolKey.entries", "an array of entries", key.entries);
  key.entries.forEach((entry, index) => {
    const row = closed(entry, `symbolKey.entries[${index}]`, ["symbol", "caption"]);
    if (!SYMBOLS.includes(row.symbol as DiagramSymbolKind)) refuse(`symbolKey.entries[${index}].symbol`, `one of ${SYMBOLS.join(", ")}`, row.symbol);
    text(row.caption, `symbolKey.entries[${index}].caption`);
  });
}

function readNote(value: unknown): void {
  const note = closed(value, "note", ["enabled", "style"]);
  if (note.enabled !== undefined) boolean(note.enabled, "note.enabled");
  if (note.style !== undefined) readStyle(note.style, "note.style", NOTE_STYLE_KEYS);
}

/**
 * The decoration configuration of a caller, checked field by field. A closed shape: an unknown field, a missing
 * dimension or a text that is not a string is refused with an error that names the field, rather than drawn wrong.
 */
export function readDiagramDecorations(value: unknown): DiagramDecorations {
  const root = closed(value, "decorations", ["header", "symbolKey", "note"]);
  if (root.header !== undefined) readHeader(root.header);
  if (root.symbolKey !== undefined) readSymbolKey(root.symbolKey);
  if (root.note !== undefined) readNote(root.note);
  return structuredClone(value) as DiagramDecorations;
}

// --- geometry -----------------------------------------------------------------

export interface DecorationMetrics {
  readonly fontFamily?: string;
  readonly fontSize?: number;
  /** Text colour. */
  readonly text?: string;
  /** Line colour. */
  readonly line?: string;
  /** Fill of a box the decoration draws. */
  readonly fill?: string;
}

export interface PlannedText {
  readonly box: DecorationBox;
  readonly lines: readonly string[];
  readonly fontSize: number;
  readonly fontWeight: number;
  readonly color: string;
  readonly fontFamily: string;
}

export interface PlannedFrame {
  readonly fill: string;
  readonly stroke: string;
  readonly strokeWidth: number;
}

export interface HeaderPlan {
  readonly box: DecorationBox;
  readonly frame: PlannedFrame;
  readonly banner?: { readonly box: DecorationBox; readonly text: PlannedText };
  readonly title?: PlannedText;
  /** The row the title and the title block share, below the banner. */
  readonly titleRow: DecorationBox;
  readonly titleBlock?: {
    readonly box: DecorationBox;
    readonly frame: PlannedFrame;
    readonly labelWidth: number;
    readonly fontSize: number;
    readonly fontWeight: number;
    readonly color: string;
    readonly fontFamily: string;
    readonly rows: readonly { readonly label: string; readonly value: string; readonly box: DecorationBox }[];
  };
}

export interface SymbolEntryPlan {
  readonly symbol: DiagramSymbolKind;
  readonly caption: string;
  readonly box: DecorationBox;
  readonly symbolBox: DecorationBox;
  readonly captionBox: DecorationBox;
  readonly captionLines: readonly string[];
}

export interface SymbolKeyPlan {
  readonly box: DecorationBox;
  readonly frame: PlannedFrame;
  readonly entries: readonly SymbolEntryPlan[];
  /** Paint of the symbols: the style of the key, else the look tokens. */
  readonly symbolFill: string;
  readonly symbolStroke: string;
  readonly strokeWidth: number;
  readonly fontSize: number;
  readonly fontWeight: number;
  readonly color: string;
  readonly fontFamily: string;
}

/** Everything a decoration draws, in canvas coordinates. `bounds` is the union of the drawn boxes. */
export interface DecorationPlan {
  readonly header?: HeaderPlan;
  readonly symbolKey?: SymbolKeyPlan;
  readonly bounds: DecorationBox | null;
}

const frameOf = (style: { fill?: string; stroke?: string; strokeWidth?: number } | undefined, metrics: DecorationMetrics): PlannedFrame => ({
  fill: style?.fill ?? metrics.fill ?? DEFAULT_FILL,
  stroke: style?.stroke ?? metrics.line ?? DEFAULT_LINE,
  strokeWidth: style?.strokeWidth ?? 1,
});

/**
 * The paint a decoration inherits from the look of the drawing, so a header is not a foreign body on a re-tinted
 * diagram. An absent token keeps the neutral default of the decoration.
 */
export function decorationMetrics(tokens?: { text?: string; stroke?: string; fill?: string; fontSize?: number; fontFamily?: string } | undefined): DecorationMetrics {
  return {
    ...(tokens?.fontSize === undefined ? {} : { fontSize: tokens.fontSize }),
    ...(tokens?.fontFamily === undefined ? {} : { fontFamily: tokens.fontFamily }),
    ...(tokens?.text === undefined ? {} : { text: tokens.text }),
    ...(tokens?.stroke === undefined ? {} : { line: tokens.stroke }),
    ...(tokens?.fill === undefined ? {} : { fill: tokens.fill }),
  };
}

const union = (boxes: readonly DecorationBox[]): DecorationBox | null => {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x, y, width: right - x, height: bottom - y };
};

/** The visible title, or nothing when the caller stated none. */
function titleText(header: HeaderDecorations, diagramName: string | undefined): string | undefined {
  const title = header.title;
  if (title === undefined) return undefined;
  if (typeof title === "string") return title;
  return diagramName;
}

function planHeader(content: DecorationBox, header: HeaderDecorations, metrics: DecorationMetrics, diagramName: string | undefined): HeaderPlan | undefined {
  const fontSize = header.style?.fontSize ?? metrics.fontSize ?? DEFAULT_FONT_SIZE;
  const fontFamily = header.style?.fontFamily ?? metrics.fontFamily ?? DEFAULT_FONT_FAMILY;
  const gap = header.gap ?? GAP;
  const title = titleText(header, diagramName);
  const block = header.titleBlock;
  const banner = header.banner;
  if (title === undefined && block === undefined && banner === undefined) return undefined;

  const bannerStyle = banner?.style;
  const bannerFontSize = bannerStyle?.fontSize ?? fontSize;
  const titleFontSize = Math.round(fontSize * 1.6);
  const titleFontWeight = header.style?.fontWeight ?? 700;
  const blockFontSize = Math.max(9, Math.round(fontSize - 1));
  const blockGap = block === undefined ? 0 : GAP;
  const blockWidth = block?.width ?? 0;
  const blockHeight = block?.height ?? 0;
  const width = Math.max(
    content.width,
    blockWidth + blockGap + MIN_TITLE_WIDTH + 2 * PADDING,
    banner === undefined ? 0 : estimateWidth(banner.text, bannerFontSize, bannerStyle?.fontWeight !== undefined) + 2 * PADDING,
    title === undefined ? 0 : Math.min(estimateWidth(title, titleFontSize, true), 520) + 2 * PADDING,
  );
  const bannerLines = banner === undefined ? [] : wrapEstimate(banner.text, bannerFontSize, width - 2 * PADDING, bannerStyle?.fontWeight !== undefined);
  // A stated band height below one line grows to hold the text it draws.
  const bannerHeight = banner === undefined ? 0 : Math.max(banner.height ?? 0, Math.ceil(bannerLines.length * bannerFontSize * LEADING + 12));
  const titleBoxWidth = Math.max(MIN_TITLE_WIDTH, width - 2 * PADDING - blockGap - blockWidth);
  const titleLines = title === undefined ? [] : wrapEstimate(title, titleFontSize, titleBoxWidth, true);
  const titleTextHeight = titleLines.length === 0 ? 0 : Math.ceil(titleLines.length * titleFontSize * LEADING);
  const titleRowHeight = Math.max(titleTextHeight, blockHeight) + 2 * PADDING;
  const height = bannerHeight + titleRowHeight;
  const box = { x: content.x, y: content.y - gap - height, width, height };
  const titleRow = { x: box.x, y: box.y + bannerHeight, width, height: titleRowHeight };
  const color = header.style?.color ?? metrics.text ?? DEFAULT_TEXT;
  const plan: HeaderPlan = {
    box,
    frame: frameOf(header.style, metrics),
    titleRow,
    ...(banner === undefined ? {} : {
      banner: {
        box: { x: box.x, y: box.y, width, height: bannerHeight },
        text: {
          box: { x: box.x + PADDING, y: box.y + 6, width: width - 2 * PADDING, height: Math.max(1, bannerHeight - 12) },
          lines: bannerLines,
          fontSize: bannerFontSize,
          fontWeight: bannerStyle?.fontWeight ?? 400,
          color: bannerStyle?.color ?? color,
          fontFamily: bannerStyle?.fontFamily ?? fontFamily,
        },
      },
    }),
    ...(title === undefined ? {} : {
      title: {
        box: { x: box.x + PADDING, y: titleRow.y + PADDING, width: titleBoxWidth, height: Math.max(1, titleRowHeight - 2 * PADDING) },
        lines: titleLines,
        fontSize: titleFontSize,
        fontWeight: titleFontWeight,
        color: header.style?.color ?? metrics.text ?? DEFAULT_TEXT,
        fontFamily: header.style?.fontFamily ?? fontFamily,
      },
    }),
    ...(block === undefined ? {} : {
      titleBlock: {
        box: { x: box.x + width - PADDING - block.width, y: titleRow.y + PADDING, width: block.width, height: block.height },
        frame: frameOf(block.style, metrics),
        labelWidth: block.labelWidth ?? Math.round(block.width * 0.45),
        fontSize: block.style?.fontSize ?? blockFontSize,
        fontWeight: block.style?.fontWeight ?? 400,
        color: block.style?.color ?? color,
        fontFamily: block.style?.fontFamily ?? fontFamily,
        rows: block.fields.map((field, index) => {
          const rowHeight = block.height / block.fields.length;
          return {
            label: field.label,
            value: field.value,
            box: { x: box.x + width - PADDING - block.width, y: titleRow.y + PADDING + index * rowHeight, width: block.width, height: rowHeight },
          };
        }),
      },
    }),
  };
  return plan;
}

function planSymbolKey(content: DecorationBox, key: SymbolKeyDecorations, metrics: DecorationMetrics): SymbolKeyPlan | undefined {
  if (key.enabled === false) return undefined;
  if (key.entries.length === 0) return undefined;
  const style: SymbolKeyStyle = key.style ?? {};
  const fontSize = style.fontSize ?? Math.max(9, Math.round((metrics.fontSize ?? DEFAULT_FONT_SIZE) * 0.95));
  const symbolSize = style.symbolSize ?? Math.round((metrics.fontSize ?? DEFAULT_FONT_SIZE) * 1.5);
  const columnGap = style.columnGap ?? 18;
  const rowGap = style.rowGap ?? 8;
  const captionGap = 6;
  const gap = key.gap ?? GAP;
  const lineHeight = Math.ceil(fontSize * LEADING);
  const bold = style.fontWeight !== undefined;
  const captionOf = (entry: { caption: string }) => wrapEstimate(entry.caption, fontSize, Math.max(120, content.width / 2), bold);
  const entryWidth = (entry: { caption: string }) => symbolSize + captionGap + Math.max(...captionOf(entry).map((line) => estimateWidth(line, fontSize, bold)));
  const entryHeight = (entry: { caption: string }) => Math.max(symbolSize, captionOf(entry).length * lineHeight);
  const entries: SymbolEntryPlan[] = [];
  const paint = {
    frame: { fill: "none", stroke: "none", strokeWidth: 0 },
    symbolFill: style.fill ?? metrics.fill ?? DEFAULT_FILL,
    symbolStroke: style.stroke ?? metrics.line ?? DEFAULT_LINE,
    strokeWidth: style.strokeWidth ?? 1,
    fontSize,
    fontWeight: style.fontWeight ?? 400,
    color: style.color ?? metrics.text ?? DEFAULT_TEXT,
    fontFamily: style.fontFamily ?? metrics.fontFamily ?? DEFAULT_FONT_FAMILY,
  };
  if (key.placement === "right") {
    const width = Math.max(...key.entries.map(entryWidth)) + 2 * PADDING;
    let y = content.y;
    for (const entry of key.entries) {
      const height = entryHeight(entry);
      const lines = captionOf(entry);
      entries.push({
        symbol: entry.symbol,
        caption: entry.caption,
        box: { x: content.x + content.width + gap, y, width, height },
        symbolBox: { x: content.x + content.width + gap + PADDING, y, width: symbolSize, height: symbolSize },
        captionBox: { x: content.x + content.width + gap + PADDING + symbolSize + captionGap, y, width: width - 2 * PADDING - symbolSize - captionGap, height },
        captionLines: lines,
      });
      y += height + rowGap;
    }
    return { box: { x: content.x + content.width + gap, y: content.y, width, height: y - rowGap - content.y }, ...paint, entries };
  }
  const maxRowWidth = Math.max(content.width - 2 * PADDING, MIN_TITLE_WIDTH);
  const rows: Array<Array<{ entry: (typeof key.entries)[number]; width: number; height: number; lines: string[] }>> = [[]];
  let rowWidth = 0;
  for (const entry of key.entries) {
    const width = entryWidth(entry);
    if (rowWidth > 0 && rowWidth + columnGap + width > maxRowWidth) {
      rows.push([]);
      rowWidth = 0;
    }
    const row = rows[rows.length - 1] as Array<{ entry: (typeof key.entries)[number]; width: number; height: number; lines: string[] }>;
    rowWidth += (row.length > 0 ? columnGap : 0) + width;
    row.push({ entry, width, height: entryHeight(entry), lines: captionOf(entry) });
  }
  const rowsHeight = rows.reduce((total, row) => total + Math.max(...row.map((item) => item.height)), 0) + rowGap * Math.max(0, rows.length - 1);
  const widest = Math.max(...rows.map((row) => row.reduce((total, item, index) => total + item.width + (index > 0 ? columnGap : 0), 0)));
  let y = content.y + content.height + gap + PADDING;
  for (const row of rows) {
    const height = Math.max(...row.map((item) => item.height));
    let x = content.x + PADDING;
    for (const item of row) {
      entries.push({
        symbol: item.entry.symbol,
        caption: item.entry.caption,
        box: { x, y, width: item.width, height },
        symbolBox: { x, y, width: symbolSize, height: symbolSize },
        captionBox: { x: x + symbolSize + captionGap, y, width: item.width - symbolSize - captionGap, height },
        captionLines: item.lines,
      });
      x += item.width + columnGap;
    }
    y += height + rowGap;
  }
  return {
    box: { x: content.x, y: content.y + content.height + gap, width: widest + 2 * PADDING, height: rowsHeight + 2 * PADDING },
    ...paint,
    entries,
  };
}

/**
 * Where the decorations of a diagram go, from the bounds of the drawing alone. The header is placed above the
 * diagram and the key below or beside it, so nothing ever covers a diagram element, and the returned `bounds`
 * is exactly what the fit and the export viewBox have to contain.
 */
export function planDecorations(content: DecorationBox | null, decorations: DiagramDecorations, metrics: DecorationMetrics = {}, diagramName?: string): DecorationPlan {
  if (!content) return { bounds: null };
  const header = decorations.header === undefined ? undefined : planHeader(content, decorations.header, metrics, diagramName);
  const symbolKey = decorations.symbolKey === undefined ? undefined : planSymbolKey(content, decorations.symbolKey, metrics);
  return {
    ...(header ? { header } : {}),
    ...(symbolKey ? { symbolKey } : {}),
    bounds: union([...(header ? [header.box] : []), ...(symbolKey ? [symbolKey.box] : [])]),
  };
}

// --- symbols ------------------------------------------------------------------

/** One paint of a symbol, in the local coordinates of its own box. */
export interface SymbolPrimitive {
  readonly shape: "rect" | "path" | "circle";
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly radius?: number;
  readonly cx?: number;
  readonly cy?: number;
  readonly r?: number;
  readonly d?: string;
  /** `body` takes the fill of the key, `line` the stroke, `solid` the stroke as a fill. */
  readonly paint: "body" | "line" | "solid";
  readonly dash?: string;
}

const round = (value: number): number => Math.round(value * 100) / 100;

/**
 * The primitives of one symbol of the key, inside a box of `size` px at its own origin. The shapes are the ones the
 * `annotated` drawing uses (document wave, data page, gateway diamond), scaled to the key.
 */
export function symbolPrimitives(symbol: DiagramSymbolKind, size: number): SymbolPrimitive[] {
  const s = size;
  const body = { paint: "body" as const };
  const line = { paint: "line" as const, width: 1 };
  const rect = (x: number, y: number, width: number, height: number, radius = 0, paint: SymbolPrimitive["paint"] = "body"): SymbolPrimitive =>
    ({ shape: "rect", x, y, width, height, radius, paint });
  const path = (d: string, paint: SymbolPrimitive["paint"] = "line"): SymbolPrimitive => ({ shape: "path", d, paint });
  switch (symbol) {
    case "task":
      return [rect(0, 0, s, s, s * 0.15)];
    case "subprocess":
      return [rect(0, 0, s, s, s * 0.15), path(`M${round(s / 2 - s * 0.15)} ${round(s - s * 0.22)}h${round(s * 0.3)}M${round(s / 2)} ${round(s - s * 0.37)}v${round(s * 0.3)}`)];
    case "event":
      return [{ shape: "circle", cx: s / 2, cy: s / 2, r: s / 2, paint: "body" }];
    case "gateway":
      return [path(`M${round(s / 2)} 0L${round(s)} ${round(s / 2)}L${round(s / 2)} ${round(s)}L0 ${round(s / 2)}Z`, "body"),
        path(`M${round(s * 0.3)} ${round(s * 0.3)}l${round(s * 0.4)} ${round(s * 0.4)}M${round(s * 0.7)} ${round(s * 0.3)}l${round(-s * 0.4)} ${round(s * 0.4)}`)];
    case "external":
      return [rect(0, 0, s, s, s * 0.15), path(`M${round(s - s * 0.42)} ${round(s * 0.18)}h${round(s * 0.24)}l${round(s * 0.18)} ${round(s * 0.16)}l${round(-s * 0.18)} ${round(s * 0.16)}h${round(-s * 0.24)}Z`)];
    case "data":
      return [path(`M0 0H${round(s * 0.75)}l${round(s * 0.25)} ${round(s * 0.25)}V${round(s)}H0Z`, "body"),
        path(`M${round(s * 0.75)} 0v${round(s * 0.25)}h${round(s * 0.25)}`)];
    case "document":
      return [path(pageGlyph(s, s), "body"), path(`M0 ${round(s * 0.22)}H${round(s)}`)];
    case "application":
      return [rect(0, 0, s, s), path(`M${round(s - s * 0.55)} ${round(s * 0.12)}h${round(s * 0.4)}v${round(s * 0.55)}h${round(-s * 0.4)}ZM${round(s - s * 0.7)} ${round(s * 0.2)}h${round(s * 0.28)}v${round(s * 0.1)}h${round(-s * 0.28)}ZM${round(s - s * 0.7)} ${round(s * 0.36)}h${round(s * 0.28)}v${round(s * 0.1)}h${round(-s * 0.28)}Z`)];
    case "lane":
      return [rect(0, 0, s, s), path(`M${round(s * 0.25)} 0v${round(s)}`)];
    case "pool":
      return [rect(0, 0, s, s), path(`M${round(s * 0.25)} 0v${round(s)}M0 ${round(s * 0.25)}h${round(s)}`)];
    case "note":
      return [{ shape: "rect", x: 0, y: 0, width: s, height: s, radius: 0, paint: "body", dash: "4 2" }];
    default:
      return [rect(0, 0, s, s)];
  }
}

/** Whether the note frame draws at all. */
export function noteFrameOf(note: NoteDecorations | undefined): NoteStyle | undefined {
  if (!note || note.enabled === false) return undefined;
  return note.style ?? {};
}
