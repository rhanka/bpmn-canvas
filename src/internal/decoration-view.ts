import BaseRenderer from "diagram-js/lib/draw/BaseRenderer.js";
import { append as svgAppend, attr as svgAttr, classes as svgClasses, create as svgCreate, remove as svgRemove } from "tiny-svg";
import type { AnnotatedTokens, BpmnCanvasConfig, DiagramDecorations, NoteStyle } from "./contracts.js";
import { annotatedKind } from "../presentation/annotated/style.js";
import type { BusinessPolicy } from "./business-policy.js";
import {
  decorationMetrics,
  noteFrameOf,
  planDecorations,
  symbolPrimitives,
  type DecorationBox,
  type DecorationMetrics,
  type DecorationPlan,
  type HeaderPlan,
  type PlannedFrame,
  type PlannedText,
  type SymbolEntryPlan,
  type SymbolKeyPlan,
} from "./decorations.js";
import { diagramName } from "./engine.js";
import type { DiagramLike } from "./engine.js";
import { contentBounds, shapesOf } from "./viewbox.js";

// The opt-in decorations of a drawing, drawn by diagram-js: a header (title, title block, banner) above the
// diagram and a symbol key below or beside it, both inside the active layer, so the exported viewBox and the fit
// of the live canvas contain them; and the closed dashed frame a plain text annotation takes instead of the
// bracket of the engine.
//
// Nothing of this runs without the option: the module is registered on the engine only when the caller stated one.

const DECORATION_CLASS = "bpmn-canvas-decoration";
const NOTE_CLASS = "bpmn-canvas-note";
/** Render priority of the note frame: above the drawings that claim every annotation, so a plain annotation takes the frame; role annotations are excluded by canRender. */
const NOTE_PRIORITY = 1650;

type Any = any; // diagram-js and bpmn-js services are untyped here, as in the profiles.

type Attributes = Record<string, string | number>;

const set = (element: SVGElement, attributes: Attributes): void => {
  svgAttr(element, attributes);
};
const rounded = (value: number): number => Math.round(value * 100) / 100;

const frameAttributes = (frame: PlannedFrame): Attributes => ({
  fill: frame.fill,
  stroke: frame.stroke,
  "stroke-width": frame.strokeWidth,
});

/**
 * The text of a plan, one `tspan` per planned line, so the drawn lines are exactly the lines the geometry of the
 * plan reserved room for.
 */
function drawText(parent: SVGElement, text: PlannedText, x = text.box.x): SVGElement {
  const lineHeight = text.fontSize * 1.25;
  const top = text.box.y + (text.box.height - text.lines.length * lineHeight) / 2;
  const node = svgCreate("text");
  set(node, { x, y: 0, "font-family": text.fontFamily, "font-size": text.fontSize, "font-weight": text.fontWeight, fill: text.color });
  svgClasses(node).add(`${DECORATION_CLASS}-text`);
  text.lines.forEach((line, index) => {
    const span = svgCreate("tspan");
    set(span, { x, y: rounded(top + index * lineHeight + text.fontSize * 0.85) });
    span.textContent = line;
    svgAppend(node, span);
  });
  svgAppend(parent, node);
  return node;
}

function drawBanner(parent: SVGElement, header: HeaderPlan): void {
  if (!header.banner) return;
  const band = svgCreate("rect");
  set(band, { x: header.banner.box.x, y: header.banner.box.y, width: header.banner.box.width, height: header.banner.box.height, fill: "none", stroke: "none", "data-decoration": "bannerFrame" });
  svgAppend(parent, band);
  const text = svgCreate("g");
  set(text, { "data-decoration": "banner" });
  drawText(text, header.banner.text);
  svgAppend(parent, text);
}

/** One line of text at an absolute position, as a `tspan` so the drawn run is a text run like the other labels. */
function drawRun(parent: SVGElement, x: number, y: number, value: string, style: { fontFamily: string; fontSize: number; fontWeight?: number; color: string }): void {
  const node = svgCreate("text");
  set(node, { "font-family": style.fontFamily, "font-size": style.fontSize, fill: style.color, ...(style.fontWeight === undefined ? {} : { "font-weight": style.fontWeight }) });
  const span = svgCreate("tspan");
  set(span, { x, y });
  span.textContent = value;
  svgAppend(node, span);
  svgAppend(parent, node);
}

function drawTitleBlock(parent: SVGElement, block: NonNullable<HeaderPlan["titleBlock"]>): void {
  const box = svgCreate("g");
  svgClasses(box).add(`${DECORATION_CLASS}-title-block`);
  set(box, { "data-decoration": "titleBlock" });
  const body = svgCreate("rect");
  set(body, { x: block.box.x, y: block.box.y, width: block.box.width, height: block.box.height, ...frameAttributes(block.frame), "data-decoration": "titleBlockBox" });
  svgAppend(box, body);
  block.rows.forEach((field, index) => {
    const row = svgCreate("g");
    set(row, { "data-decoration": "titleBlockRow" });
    const baseline = rounded(field.box.y + field.box.height / 2 + block.fontSize * 0.35);
    drawRun(row, block.box.x + 6, baseline, field.label, { fontFamily: block.fontFamily, fontSize: block.fontSize, fontWeight: block.fontWeight, color: block.color });
    drawRun(row, block.box.x + block.labelWidth, baseline, field.value, { fontFamily: block.fontFamily, fontSize: block.fontSize, color: block.color });
    if (index > 0) {
      const rule = svgCreate("line");
      set(rule, { x1: block.box.x, y1: rounded(field.box.y), x2: block.box.x + block.box.width, y2: rounded(field.box.y), stroke: block.frame.stroke, "stroke-width": block.frame.strokeWidth });
      svgAppend(row, rule);
    }
    svgAppend(box, row);
  });
  svgAppend(parent, box);
}

function drawHeader(parent: SVGElement, header: HeaderPlan): void {
  const group = svgCreate("g");
  svgClasses(group).add(DECORATION_CLASS);
  set(group, { "data-decoration": "header" });
  const frame = svgCreate("rect");
  set(frame, { x: header.box.x, y: header.box.y, width: header.box.width, height: header.box.height, ...frameAttributes(header.frame), "data-decoration": "headerFrame" });
  svgAppend(group, frame);
  drawBanner(group, header);
  const row = svgCreate("rect");
  set(row, { x: header.titleRow.x, y: header.titleRow.y, width: header.titleRow.width, height: header.titleRow.height, fill: "none", stroke: "none", "data-decoration": "titleFrame" });
  svgAppend(group, row);
  if (header.title) {
    const text = svgCreate("g");
    set(text, { "data-decoration": "title" });
    drawText(text, header.title);
    svgAppend(group, text);
  }
  if (header.titleBlock) drawTitleBlock(group, header.titleBlock);
  svgAppend(parent, group);
}

/** `body` takes the fill of the key and its stroke, a `line` is stroke only, a `solid` is the stroke colour filled. */
function drawSymbolEntry(parent: SVGElement, entry: SymbolEntryPlan, key: SymbolKeyPlan): void {
  const group = svgCreate("g");
  svgClasses(group).add(`${DECORATION_CLASS}-symbol`);
  set(group, { "data-decoration": "symbolEntry", "data-symbol": entry.symbol, transform: `translate(${entry.symbolBox.x} ${entry.symbolBox.y})` });
  const size = entry.symbolBox.width;
  for (const primitive of symbolPrimitives(entry.symbol, size)) {
    const fill = primitive.paint === "body" ? key.symbolFill : primitive.paint === "solid" ? key.symbolStroke : "none";
    const stroke = primitive.paint === "body" || primitive.paint === "line" ? key.symbolStroke : "none";
    const paint = { fill, stroke, "stroke-width": key.strokeWidth, ...(primitive.dash === undefined ? {} : { "stroke-dasharray": primitive.dash }) };
    let node: SVGElement;
    if (primitive.shape === "rect") {
      node = svgCreate("rect");
      set(node, { x: primitive.x ?? 0, y: primitive.y ?? 0, width: primitive.width ?? size, height: primitive.height ?? size, ...(primitive.radius ? { rx: primitive.radius } : {}), ...paint });
    } else if (primitive.shape === "circle") {
      node = svgCreate("circle");
      set(node, { cx: primitive.cx ?? size / 2, cy: primitive.cy ?? size / 2, r: primitive.r ?? size / 2, ...paint });
    } else {
      node = svgCreate("path");
      set(node, { d: primitive.d ?? "", ...paint });
    }
    svgAppend(group, node);
  }
  svgAppend(parent, group);
  const caption = svgCreate("g");
  set(caption, { "data-decoration": "symbolCaption" });
  drawText(caption, { box: entry.captionBox, lines: entry.captionLines, fontSize: key.fontSize, fontWeight: key.fontWeight, color: key.color, fontFamily: key.fontFamily });
  svgAppend(parent, caption);
}

function drawSymbolKey(parent: SVGElement, key: SymbolKeyPlan): void {
  const group = svgCreate("g");
  svgClasses(group).add(DECORATION_CLASS);
  set(group, { "data-decoration": "symbolKey" });
  const box = svgCreate("rect");
  set(box, { x: key.box.x, y: key.box.y, width: key.box.width, height: key.box.height, ...frameAttributes(key.frame), "data-decoration": "symbolKeyBox" });
  svgAppend(group, box);
  for (const entry of key.entries) drawSymbolEntry(group, entry, key);
  svgAppend(parent, group);
}

function drawPlan(parent: SVGElement, plan: DecorationPlan): void {
  if (plan.header) drawHeader(parent, plan.header);
  if (plan.symbolKey) drawSymbolKey(parent, plan.symbolKey);
}

/** The decorations of the active diagram, kept inside the active layer where the drawing, the export and the fit read them. */
export class DecorationView {
  static $inject = ["eventBus", "canvas", "elementRegistry", "bpmnjs", "config.bpmnCanvas"];

  private readonly canvas: Any;
  private readonly registry: Any;
  private readonly bpmnjs: Any;
  private readonly decorations: DiagramDecorations | undefined;
  private readonly metrics: DecorationMetrics;

  constructor(eventBus: Any, canvas: Any, elementRegistry: Any, bpmnjs: Any, config?: BpmnCanvasConfig) {
    this.canvas = canvas;
    this.registry = elementRegistry;
    this.bpmnjs = bpmnjs;
    this.decorations = config?.decorations;
    this.metrics = decorationMetrics(config?.lookTokens);
    // Without the option nothing is ever drawn and no listener is installed.
    if (!this.decorations) return;
    // import.render.complete: after importXML and after every open(diagram).
    eventBus.on("import.render.complete", () => this.redraw());
    // After ChangeSupport (priority 1000) redrew the changed elements.
    eventBus.on("elements.changed", 500, () => this.redraw());
  }

  /** The name the document stores for the active diagram, for the explicit opt-in title. */
  private storedName(): string | undefined {
    const root = this.canvas.getRootElement?.();
    const businessObject = root?.businessObject;
    const diagrams: DiagramLike[] = this.bpmnjs?.getDefinitions?.()?.diagrams ?? [];
    const diagram = diagrams.find((candidate) => candidate.plane?.bpmnElement === businessObject) ?? diagrams.find((candidate) => candidate.id === root?.id);
    return diagram ? diagramName(diagram) : undefined;
  }

  /** Drops the decorations of the previous drawing and lays out those of the current diagram again. */
  redraw(): void {
    const layer = this.canvas.getActiveLayer?.() as SVGElement | null | undefined;
    if (!layer) return;
    const previous = layer.querySelector("[data-decoration-group]");
    if (previous) svgRemove(previous);
    if (!this.decorations) return;
    const content: DecorationBox | null = contentBounds(shapesOf(this.registry.getAll() as never));
    if (!content) return;
    const plan = planDecorations(content, this.decorations, this.metrics, this.storedName());
    if (!plan.bounds) return;
    const group = svgCreate("g");
    svgClasses(group).add(DECORATION_CLASS);
    set(group, { "data-decoration-group": "1" });
    drawPlan(group, plan);
    svgAppend(layer, group);
  }
}

/** Whether the element is a text annotation no role claims: the one the note frame draws. */
function isPlainAnnotation(element: Any, policy?: BusinessPolicy): boolean {
  const bo = element?.businessObject;
  if (!bo || bo.$type !== "bpmn:TextAnnotation") return false;
  return annotatedKind(bo, {}, policy) === undefined;
}

/** The closed dashed frame of a plain text annotation, in place of the bracket the engine draws. */
export class NoteFrameRenderer extends BaseRenderer {
  static $inject = ["eventBus", "textRenderer", "config.bpmnCanvas"];

  private readonly textRenderer: Any;
  private readonly note: NoteStyle | undefined;
  private readonly metrics: DecorationMetrics;
  private readonly tokens: AnnotatedTokens | undefined;
  private readonly policy: BusinessPolicy | undefined;

  constructor(eventBus: Any, textRenderer: Any, config?: BpmnCanvasConfig) {
    super(eventBus, NOTE_PRIORITY);
    this.textRenderer = textRenderer;
    this.note = noteFrameOf(config?.decorations?.note);
    this.metrics = decorationMetrics(config?.lookTokens);
    this.tokens = config?.lookTokens;
    this.policy = config?.businessPolicy;
  }

  override canRender(element: Any): boolean {
    return Boolean(this.note) && isPlainAnnotation(element, this.policy);
  }

  override getShapePath(shape: Any): string {
    const box = shape as { width: number; height: number };
    return `M0 0h${box.width}v${box.height}h-${box.width}Z`;
  }

  override drawShape(parentGfx: Any, shape: Any): SVGElement {
    const element = shape as { width: number; height: number; businessObject?: { text?: unknown } };
    const style = this.note ?? {};
    const group = svgCreate("g");
    svgClasses(group).add(NOTE_CLASS);
    set(group, { "data-decoration": "noteFrame" });
    const frame = svgCreate("rect");
    set(frame, {
      x: 0,
      y: 0,
      width: element.width,
      height: element.height,
      fill: style.fill ?? "none",
      stroke: style.stroke ?? style.color ?? this.metrics.line ?? "black",
      "stroke-width": style.strokeWidth ?? 1,
      "stroke-dasharray": style.dash ?? "6 4",
    });
    svgAppend(group, frame);
    const padding = style.padding ?? 6;
    const padX = Math.min(padding, Math.max(0, (element.width - 1) / 2));
    const padY = Math.min(padding, Math.max(0, (element.height - 1) / 2));
    const noteSize = style.fontSize ?? this.tokens?.fontSize;
    const noteFamily = style.fontFamily ?? this.tokens?.fontFamily;
    const text = this.textRenderer.createText(String(element.businessObject?.text ?? ""), {
      box: { width: Math.max(1, element.width - 2 * padX), height: Math.max(1, element.height - 2 * padY) },
      align: "left-middle",
      padding: 0,
      style: {
        fill: style.color ?? this.metrics.text ?? "black",
        ...(noteSize === undefined ? {} : { fontSize: noteSize }),
        ...(noteFamily === undefined ? {} : { fontFamily: noteFamily }),
        ...(style.fontWeight === undefined ? {} : { fontWeight: style.fontWeight }),
      },
    });
    svgClasses(text).add("djs-label");
    set(text, { transform: `translate(${padX} ${padY})` });
    svgAppend(group, text);
    svgAppend(parentGfx, group);
    return group;
  }
}

/** The whole decoration option: the header and the symbol key, plus the note frame. */
export const DiagramDecorationsModule = {
  __init__: ["decorationView", "noteFrameRenderer"],
  decorationView: ["type", DecorationView],
  noteFrameRenderer: ["type", NoteFrameRenderer],
};
