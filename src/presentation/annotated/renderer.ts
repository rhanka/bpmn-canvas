import { ProfileContractError } from "../../profile/canonical.js";
import { applicationHost, applicationPresentation, displayCase, groupsApplicationBadges, metadataEntry, metadataValue, relationPaints, roleLabel, type BusinessPolicy } from "../../internal/business-policy.js";
import { fitExternalLabel, measureApplication, textWidth, wrapWords } from "../../internal/textMetrics.js";
import { attachedAnnotations, badgeBoxes, layoutPolicy } from "../../internal/legacy-policy.js";
// `annotated` renderer for bpmn-js. Display only: the BPMN XML is never written by it.
// Adapted from an internal implementation of a draw.io-reference look.
//
// An "[LX-MK-2] X" text annotation associated to an activity is drawn as an
// application component box under that activity (part of the activity's
// graphics, so it moves and selects with it); the annotation and its
// association are hidden (display="none"). BPMN-in-Color attributes always win
// over the token defaults.
//
// The renderer draws only what `annotatedKind` / `annotatedConnectionKind` accept.
// Everything else falls through to the upstream bpmn-js renderer.

import BaseRenderer from "diagram-js/lib/draw/BaseRenderer.js";
import CommandInterceptor from "diagram-js/lib/command/CommandInterceptor.js";
import { getDi, is } from "bpmn-js/lib/util/ModelUtil.js";
import { getExternalLabelBounds } from "bpmn-js/lib/util/LabelUtil.js";
import { isExpanded, isHorizontal } from "bpmn-js/lib/util/DiUtil.js";
import { getFillColor, getLabelColor, getStrokeColor } from "bpmn-js/lib/draw/BpmnRenderUtil.js";
import { append as svgAppend, attr as svgAttr, classes as svgClasses, create as svgCreate, selectAll as svgSelectAll } from "tiny-svg";

import type { BpmnCanvasConfig, AnnotatedTokens } from "../../internal/contracts.js";
import {
  roleText,
  contrastText,
  documentPath,
  documentTextRect,
  hasApplicationRole,
  annotatedConnectionKind,
  annotatedKind,
  waypointsPath,
  type AnnotatedBoLike,
  type AnnotatedShapeKind,
} from "./style.js";

const RENDER_PRIORITY = 1500;
/** Sentinel default: tells "no BPMN-in-Color fill set" apart from a colour. */
const NO_COLOUR = "annotated-no-colour";

// diagram-js services and elements are structurally typed here: the package
// does not freeze bpmn-js internals in its own types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export interface DiagramElement {
  id?: string;
  type?: string;
  businessObject?: Any;
  x?: number;
  y?: number;
  width: number;
  height: number;
  label?: unknown;
  waypoints?: Array<{ x: number; y: number }>;
  source?: DiagramElement;
  target?: DiagramElement;
  incoming?: DiagramElement[];
  outgoing?: DiagramElement[];
  parent?: DiagramElement;
  hidden?: boolean;
}

// --- model helpers ------------------------------------------------------------

function isApplicationShape(el: DiagramElement | undefined, policy?: BusinessPolicy): boolean {
  const bo = el?.businessObject;
  return Boolean(bo) && bo.$type === "bpmn:TextAnnotation" && hasApplicationRole(typeof bo.text === "string" ? bo.text : "", policy);
}

function isActivity(el: DiagramElement | undefined, policy?: BusinessPolicy): boolean {
  return !!el?.businessObject && applicationHost(el.businessObject, policy);
}

/** Other ends of the bpmn:Association connections of an element. */
function associated(el: DiagramElement): DiagramElement[] {
  const out: DiagramElement[] = [];
  for (const c of [...(el.incoming ?? []), ...(el.outgoing ?? [])]) {
    if (c.type !== "bpmn:Association") continue;
    const other = c.source === el ? c.target : c.source;
    if (other) out.push(other);
  }
  return out;
}

/** [LX-MK-2] annotations associated to this activity (none for other types). */
export function applicationsOf(host: DiagramElement, policy?: BusinessPolicy): DiagramElement[] {
  return attachedAnnotations(host, policy) as DiagramElement[];
}

/** An [LX-MK-2] annotation linked to at least one activity. */
export function isAttachedApplication(el: DiagramElement | undefined, policy?: BusinessPolicy): boolean {
  return Boolean(el) && isApplicationShape(el, policy) && associated(el as DiagramElement).some(e => isActivity(e, policy));
}

/** Elements the annotated hides: linked [LX-MK-2] annotations and their links. */
export function isHiddenInAnnotated(el: DiagramElement, policy?: BusinessPolicy): boolean {
  if (el.waypoints) {
    return (
      el.type === "bpmn:Association" &&
      ((isAttachedApplication(el.source, policy) && isActivity(el.target, policy)) || (isAttachedApplication(el.target, policy) && isActivity(el.source, policy)))
    );
  }
  return isAttachedApplication(el, policy);
}

function shapeKind(element: object, policy?: BusinessPolicy): AnnotatedShapeKind | undefined {
  const bo = (element as DiagramElement).businessObject as AnnotatedBoLike | undefined;
  if (!bo) return undefined;
  const facts: { expanded?: boolean; horizontal?: boolean } = {};
  if (bo.$type === "bpmn:SubProcess" || bo.$type === "bpmn:Participant") {
    facts.expanded = Boolean(isExpanded(element as never, getDi(element as never)));
  }
  if (bo.$type === "bpmn:Participant" || bo.$type === "bpmn:Lane") {
    facts.horizontal = Boolean(isHorizontal(element as never));
  }
  return annotatedKind(bo, facts, policy);
}

// --- renderer ------------------------------------------------------------------

export class AnnotatedRenderer extends BaseRenderer {
  static $inject = ["eventBus", "textRenderer", "canvas", "config.bpmnCanvas", "bpmnRenderer"];

  private readonly upstream: Any;
  private readonly textRenderer: Any;
  private readonly canvas: Any;
  private readonly instanceId: string;
  private readonly tokens: AnnotatedTokens;

  private readonly businessPolicy: BusinessPolicy | undefined;
  private importing = false;
  constructor(eventBus: Any, textRenderer: Any, canvas: Any, config: BpmnCanvasConfig | undefined, bpmnRenderer: Any) {
    super(eventBus, RENDER_PRIORITY);
    this.businessPolicy = config?.businessPolicy;
    this.upstream = bpmnRenderer;
    this.textRenderer = textRenderer;
    this.canvas = canvas;
    this.instanceId = config?.instanceId ?? `annotated-${Math.random().toString(36).slice(2, 8)}`;
    this.tokens = config?.lookTokens ?? (() => { throw new ProfileContractError("profile-resource-missing"); })();
    // The engine sizes an external label at import with its own style. A label the look draws in another weight or
    // case is refitted before it is drawn, so its box and its painted lines come from one measure.
    // A failed render fires `import.done` without `import.render.complete`: both end the import window.
    eventBus.on("import.render.start", () => { this.importing = true; });
    for (const end of ["import.render.complete", "import.done", "diagram.clear"]) eventBus.on(end, () => { this.importing = false; });
    eventBus.on("shape.add", 1500, (event: Any) => { if (this.importing) this.fitLabel(event.element); });
  }

  /** Text, weight and kind of an external label the look draws itself; undefined when the engine draws it. */
  private configuredLabel(shape: Any): { text: string; weight: number | undefined; metrics: boolean } | undefined {
    const t = this.tokens;
    const source = shape.labelTarget?.source?.businessObject;
    const branch = shape.businessObject?.$type === "bpmn:SequenceFlow" && source?.$instanceOf?.("bpmn:Gateway");
    const gateway = shape.businessObject?.$instanceOf?.("bpmn:Gateway");
    const weight = branch ? t.branchLabelWeight : gateway ? t.gatewayLabelWeight : undefined;
    if (weight === undefined && !(branch && (t.branchLabelCase !== undefined || t.branchLabelText !== undefined))) return undefined;
    const casing = branch ? t.branchLabelCase : undefined;
    const name = shape.businessObject.name ?? "";
    const text = displayCase(name, casing);
    // Only a weight other than the engine's, or a case that changes the text, changes the measure. A colour alone,
    // or the engine weight in the stored case, keeps the box and the lines of the engine, as an unstyled label.
    const base = this.textRenderer.getExternalStyle().fontWeight;
    const baseWeight = base === undefined || base === "normal" ? 400 : base === "bold" ? 700 : Number(base);
    return { text, weight, metrics: (weight !== undefined && weight !== baseWeight) || text !== name };
  }

  /**
   * Paint a label the engine sized (see `configuredLabel`): the engine layout as before, unless that layout breaks a
   * word (the engine cuts a word wider than its box, and breaks at hyphens). Then the lines break at white space only,
   * with the engine measure.
   */
  private engineText(text: string, shape: Any, style: Record<string, unknown>): SVGElement {
    const drawn = this.textRenderer.createText(text, { box: { width: shape.width, height: shape.height }, style }) as SVGElement;
    const words = (painted: string): string => painted.split(/\s+/).filter(Boolean).join(" ");
    const spans = (svgSelectAll(drawn, "tspan") as SVGElement[]).map(span => span.textContent ?? "");
    if (words(spans.join(" ")) === words(text)) return drawn;
    const measure = (line: string): number => this.textRenderer.getDimensions(line, { box: { width: 1e6, height: 1e6 }, style }).width as number;
    return this.wholeWords(wrapWords(text, shape.width, measure), shape, style, measure);
  }

  /**
   * Paint pre-wrapped lines. The engine lays out each line in a box at least as wide as that line in its own measure,
   * so it cannot wrap a line again; a line wider than the label box stays centred on the box.
   */
  private wholeWords(lines: string[], shape: Any, style: Record<string, unknown>, width: (line: string) => number): SVGElement {
    const painted = Math.max(shape.width, ...lines.map(line => Math.ceil(Math.max(width(line),
      this.textRenderer.getDimensions(line, { box: { width: 1e6, height: 1e6 }, style }).width as number))));
    const text = this.textRenderer.createText(lines.join("\n"), { box: { width: painted, height: shape.height }, style }) as SVGElement;
    if (painted > shape.width) svgAttr(text, { transform: `translate(${(shape.width - painted) / 2} 0)` });
    return text;
  }

  /** Style, width function and line height of an external label in `weight`: the policy metrics when it has them. */
  private labelMetrics(weight: number | undefined): { style: Record<string, unknown>; width: (line: string) => number; lineHeight: number } {
    const external = this.textRenderer.getExternalStyle();
    const style = { ...external, ...(weight === undefined ? {} : { fontWeight: weight }) };
    const size = parseInt(String(style.fontSize), 10);
    const lineHeight = Number(style.lineHeight ?? 1.2) * size;
    const policy = this.businessPolicy;
    const bold = weight !== undefined ? weight >= 600 : /^(bold|bolder|[6-9]00)$/.test(String(style.fontWeight));
    const width = policy?.metrics
      ? (line: string) => textWidth(line, size, bold, policy)
      : (line: string) => this.textRenderer.getDimensions(line, { box: { width: 1e6, height: 1e6 }, style }).width as number;
    return { style, width, lineHeight };
  }

  /** Refit the box of a configured external label at import (see `fitExternalLabel`). Display only: DI is not written. */
  private fitLabel(label: Any): void {
    if (label?.type !== "label" || !label.labelTarget || !label.businessObject) return;
    const configured = this.configuredLabel(label);
    if (!configured?.metrics || !configured.text) return;
    let di: Any;
    try {
      di = getDi(label.labelTarget);
    } catch {
      return;
    }
    if (!di) return;
    const stated = di.label?.bounds;
    const bounds = stated
      ? { x: stated.x, y: stated.y, width: stated.width, height: stated.height }
      : getExternalLabelBounds(di, label.labelTarget);
    const { width, lineHeight } = this.labelMetrics(configured.weight);
    const fitted = fitExternalLabel(configured.text, bounds, Boolean(stated), width, lineHeight).bounds;
    Object.assign(label, { x: fitted.x, y: fitted.y, width: fitted.width, height: fitted.height });
  }

  private get arrowId(): string {
    return `${this.instanceId}-annotated-arrow`;
  }

  private get gradientId(): string {
    return `${this.instanceId}-annotated-task-gradient`;
  }

  override canRender(element: Any): boolean {
    const el = element as DiagramElement;
    // External labels are separate diagram-js elements: the upstream renderer draws them, tinted only when asked.
    if (el.type === "label") return this.recolorsLabels && Boolean(el.businessObject);
    if (!el.businessObject) return false;
    if (el.waypoints) return this.connectionKind(el) !== undefined;
    return shapeKind(element, this.businessPolicy) !== undefined;
  }

  private endsOnDoc(el: DiagramElement): boolean {
    return [el.source, el.target].some((end) => end?.businessObject && annotatedKind(end.businessObject as AnnotatedBoLike, {}, this.businessPolicy) === "document");
  }

  /**
   * The annotated draws plain associations, and every association to a `[LX-MK-1]` annotation, whatever its
   * direction (the reference look has no arrow on it). Other directional ones stay upstream's.
   */
  private connectionKind(el: DiagramElement): ReturnType<typeof annotatedConnectionKind> {
    const kind = annotatedConnectionKind(el.businessObject, this.businessPolicy, el.source?.businessObject, el.target?.businessObject);
    // Keep main's annotated document-link fallback for unclassified directions (such as Both).
    if (kind === undefined && el.businessObject?.$type === "bpmn:Association" && this.endsOnDoc(el)) return "link";
    return kind;
  }

  private get recolorsLabels(): boolean {
    return true;
  }

  override drawConnection(parentGfx: Any, connection: Any): SVGElement {
    const el = connection as DiagramElement;
    const kind = this.connectionKind(el);
    const t = this.tokens;
    const path = svgCreate("path");
    if (kind === "sequence" || kind === "trigger") {
      svgAttr(path, {
        d: waypointsPath(el.waypoints),
        fill: "none",
        stroke: getStrokeColor(el as never, t.flow),
        "stroke-width": t.strokeWidth,
        "stroke-linejoin": "round",
        "marker-end": `url(#${this.arrowMarker(getStrokeColor(el as never, t.flow))})`,
      });
      svgClasses(path).add("annotated-flow");
    } else {
      // Associations. A plain data association is not a configured class: it keeps its reference paint.
      const configured = this.businessPolicy?.classification.metadata;
      const toDoc = configured ? kind === "document" || (kind === "link" && this.endsOnDoc(el)) : this.endsOnDoc(el);
      const colour = getStrokeColor(el as never, toDoc ? t.docLink : t.link);
      const paints = relationPaints(t);
      const classified = configured && el.businessObject?.$type === "bpmn:Association"
        ? kind === "data-link" ? paints.data : kind === "document" ? paints.document : kind === "neutral" ? paints.neutral : undefined
        : undefined;
      const separateData = kind === "data-link" && (classified !== undefined || t.dataLinkDash !== undefined);
      const arrow = classified ? classified.arrow
        : kind === "data-link" && t.dataLinkArrow ? (separateData ? "open" : "filled")
        : toDoc && el.businessObject?.associationDirection === "One" ? t.docLinkArrow ?? "none" : "none";
      svgAttr(path, {
        d: waypointsPath(el.waypoints),
        fill: "none",
        stroke: colour,
        "stroke-width": t.strokeWidth,
        "stroke-dasharray": classified ? classified.dash
          : kind === "neutral" ? "1 2" : toDoc ? t.docLinkDash : separateData ? t.dataLinkDash ?? "5 5" : "5 5",
        ...(arrow !== "none" ? { "marker-end": `url(#${this.arrowMarker(colour, arrow)})` } : {}),
      });
      svgClasses(path).add("annotated-link");
    }
    svgAppend(parentGfx, path);
    const metadata = this.businessPolicy?.classification.metadata;
    if (metadata && kind === "neutral") {
      const entry = metadataEntry(el.businessObject.documentation, metadata.labelPath);
      const label = entry && metadataValue([entry.text ?? ""], metadata.labelPath);
      if (label) {
        const points = el.waypoints ?? [];
        const index = Math.floor(points.length / 2);
        const a = points[index - 1], b = points[index];
        if (a && b) {
          const text = this.textRenderer.createText(label, {
            box: { width: 120, height: 30 }, align: "center-middle",
            style: { fill: getLabelColor(el as never, t.labelText), fontSize: t.fontSize, fontFamily: t.fontFamily },
          });
          svgAttr(text, { transform: `translate(${(a.x + b.x) / 2 - 60} ${(a.y + b.y) / 2 - 30})` });
          svgAppend(parentGfx, text);
        }
      }
    }
    return path as unknown as SVGElement;
  }

  /** Upstream label, with the colour of the `labelText` token unless the user tinted that label. */
  private drawLabel(parentGfx: Any, shape: Any): SVGElement {
    let userTinted = false;
    try {
      userTinted = !!getDi(shape.labelTarget ?? shape).get("label")?.get("color:color");
    } catch {
      /* no DI: keep the token */
    }
    const t = this.tokens;
    const source = shape.labelTarget?.source?.businessObject;
    const branch = shape.businessObject?.$type === "bpmn:SequenceFlow" && source?.$instanceOf?.("bpmn:Gateway");
    const configured = this.configuredLabel(shape);
    if (configured) {
      const fill = userTinted ? getLabelColor(shape) : (branch ? t.branchLabelText : undefined) ?? t.labelText;
      const { style: external, width } = this.labelMetrics(configured.weight);
      const style = { ...external, fill };
      // A refitted box: lines break at spaces only, with the measure that sized the box (see `fitLabel`).
      const text = configured.metrics
        ? this.wholeWords(wrapWords(configured.text, shape.width, width), shape, style, width)
        : this.engineText(configured.text, shape, style);
      svgAttr(text, { fill });
      svgClasses(text).add("djs-label");
      svgAppend(parentGfx, text);
      return text;
    }
    const drawn = this.upstream.drawShape(parentGfx, shape) as SVGElement;
    if (!userTinted) {
      for (const text of svgSelectAll(parentGfx, "text") as SVGElement[]) {
        svgAttr(text, { fill: this.tokens.labelText });
        for (const span of svgSelectAll(text, "tspan") as SVGElement[]) if (span.style.fill) svgAttr(span, { fill: this.tokens.labelText });
      }
    }
    return drawn;
  }

  override getConnectionPath(connection: Any): string {
    return waypointsPath((connection as DiagramElement).waypoints);
  }

  override drawShape(parentGfx: Any, shape: Any): SVGElement {
    if ((shape as DiagramElement).type === "label") return this.drawLabel(parentGfx, shape);
    const gfx = svgCreate("g");
    svgClasses(gfx).add("annotated-shape");
    svgAppend(parentGfx, gfx);
    this.draw(gfx, shape as DiagramElement);
    return gfx as unknown as SVGElement;
  }

  private draw(gfx: Any, element: DiagramElement): void {
    const kind = shapeKind(element, this.businessPolicy);
    if (!kind) return;
    const t = this.tokens;
    const defaultFill = this.defaultFill(kind);
    const ownFill = getFillColor(element as never, NO_COLOUR);
    const fill = ownFill === NO_COLOUR ? defaultFill : ownFill;
    const stroke = getStrokeColor(element as never, this.lineFor(kind));
    const sw = t.strokeWidth;
    const w = element.width;
    const h = element.height;

    switch (kind) {
      case "task":
      case "subprocess": {
        const rect = svgCreate("rect");
        const body = ownFill === NO_COLOUR ? `url(#${this.taskGradient()})` : fill;
        svgAttr(rect, { x: 0, y: 0, width: w, height: h, rx: 10, fill: body, stroke, "stroke-width": sw });
        svgClasses(rect).add("annotated-task");
        svgAppend(gfx, rect);
        if (kind === "subprocess") this.subprocessMarker(gfx, w, h, stroke, applicationsOf(element, this.businessPolicy).length ? layoutPolicy(this.businessPolicy).appBadge.overlap : 0);
        this.label(gfx, element, fill, stroke, w, h);
        this.drawApps(gfx, element);
        break;
      }
      case "external": {
        const rect = svgCreate("rect");
        svgAttr(rect, { x: 0, y: 0, width: w, height: h, rx: 10, fill, stroke, "stroke-width": sw });
        svgAppend(gfx, rect);
        // Process icon (arrow, top-right).
        const marker = this.businessPolicy?.presentation?.callMarker;
        const icon = svgCreate("path");
        svgAttr(icon, {
          d: `M${w - 24} ${9}h9v-3l6 5l-6 5v-3h-9Z`,
          fill: "none",
          stroke,
          "stroke-width": sw,
          "pointer-events": "all",
          "data-marker": marker?.value ?? "process-icon",
        });
        svgClasses(icon).add(marker?.className ?? "annotated-process-icon");
        svgClasses(icon).add("annotated-marker");
        svgAppend(gfx, icon);
        this.label(gfx, element, fill, stroke, w, h);
        this.drawApps(gfx, element);
        break;
      }
      case "event": {
        const cx = w / 2;
        const cy = h / 2;
        const r = Math.min(w, h) / 2;
        const end = is(element as object, "bpmn:EndEvent");
        const start = is(element as object, "bpmn:StartEvent");
        const circle = svgCreate("circle");
        svgAttr(circle, { cx, cy, r: end ? r - 1.5 : r, fill, stroke, "stroke-width": end ? 3 * sw : sw });
        svgAppend(gfx, circle);
        if (!end && !start) {
          const inner = svgCreate("circle");
          svgAttr(inner, { cx, cy, r: Math.max(1, r - 3), fill: "none", stroke, "stroke-width": sw });
          svgAppend(gfx, inner);
        }
        break;
      }
      case "gateway": {
        this.diamond(gfx, w, h, fill, stroke, sw);
        this.gatewayMarker(gfx, element, w, h, stroke);
        break;
      }
      case "data":
        this.dataPage(gfx, w, h, fill, stroke);
        break;
      case "input":
      case "output": {
        this.dataPage(gfx, w, h, fill, stroke);
        const arrow = svgCreate("path");
        svgAttr(arrow, {
          d: "M4 7h6v-3l6 5l-6 5v-3h-6Z",
          fill: kind === "output" ? stroke : "none",
          stroke,
          "stroke-width": 1.2,
        });
        svgClasses(arrow).add(kind === "output" ? "annotated-output" : "annotated-input");
        svgAppend(gfx, arrow);
        break;
      }
      case "document": {
        const body = svgCreate("path");
        svgAttr(body, { d: documentPath(w, h), fill, stroke, "stroke-width": sw });
        svgAppend(gfx, body);
        const bar = svgCreate("line");
        svgAttr(bar, { x1: 0, y1: layoutPolicy(this.businessPolicy).document.band, x2: w, y2: layoutPolicy(this.businessPolicy).document.band, stroke, "stroke-width": sw });
        svgAppend(gfx, bar);
        // Text between the band and the wave crest (the layout sized the height for it).
        const inner = documentTextRect(w, h, this.businessPolicy);
        const docText = this.textRenderer.createText(roleText(element.businessObject?.text, this.businessPolicy), {
          box: { width: inner.width, height: inner.height },
          align: "center-top",
          padding: 0,
          style: {
            fill: getLabelColor(element as never, t.text, stroke),
            fontSize: Math.max(8, t.fontSize - 1),
            fontFamily: t.fontFamily,
            lineHeight: this.businessPolicy!.metrics.lineHeight,
          },
        });
        svgAttr(docText, { transform: `translate(${inner.x} ${inner.y})` });
        svgClasses(docText).add("djs-label");
        svgAppend(gfx, docText);
        break;
      }
      case "application": {
        // Unlinked [LX-MK-2] annotation (linked ones are hidden and drawn under their activity).
        this.appBox(gfx, { name: roleText(element.businessObject?.text, this.businessPolicy), x: 0, y: 0, width: w, height: h }, fill, stroke);
        break;
      }
      case "lane": {
        const rect = svgCreate("rect");
        svgAttr(rect, { x: 0, y: 0, width: w, height: h, fill: "none", stroke, "stroke-width": sw });
        svgAppend(gfx, rect);
        const header = svgCreate("rect");
        svgAttr(header, { x: 0, y: 0, width: layoutPolicy(this.businessPolicy).laneHeaderWidth, height: h, fill: t.laneHeaderFill, stroke, "stroke-width": sw });
        svgClasses(header).add("annotated-lane-header");
        svgAppend(gfx, header);
        this.verticalHeader(gfx, element, h, layoutPolicy(this.businessPolicy).laneHeaderWidth, t.fontSize + 2);
        break;
      }
      case "pool": {
        const body = svgCreate("rect");
        svgAttr(body, { x: 0, y: 0, width: w, height: h, fill: "none", stroke, "stroke-width": sw });
        svgAppend(gfx, body);
        const strip = svgCreate("rect");
        svgAttr(strip, { x: 0, y: 0, width: layoutPolicy(this.businessPolicy).poolStrip, height: h, fill, stroke, "stroke-width": sw });
        svgClasses(strip).add("annotated-pool-strip");
        svgAppend(gfx, strip);
        this.verticalHeader(gfx, element, h, layoutPolicy(this.businessPolicy).poolStrip, t.fontSize + 2);
        break;
      }
    }
  }

  private defaultFill(kind: AnnotatedShapeKind): string {
    const t = this.tokens;
    switch (kind) {
      case "task":
      case "subprocess":
        return t.taskFill;
      case "external":
      case "input":
      case "output":
        return t.externalFill;
      case "event":
        return t.eventFill;
      case "gateway":
        return t.gatewayFill;
      case "data":
        return t.dataFill;
      case "document":
        return t.docFill;
      case "application":
        return t.appFill;
      case "lane":
        return t.laneFill;
      case "pool":
        return t.poolFill;
    }
  }

  private lineFor(kind: AnnotatedShapeKind): string {
    const t = this.tokens;
    switch (kind) {
      case "task":
      case "subprocess":
        return t.taskLine;
      case "external":
      case "input":
      case "output":
        return t.externalLine;
      case "event":
        return t.eventLine;
      case "gateway":
        return t.gatewayLine;
      case "data":
        return t.dataLine;
      case "document":
        return t.docLine;
      case "application":
        return t.appLine;
      case "lane":
        return t.laneLine;
      case "pool":
        return t.poolLine;
    }
  }

  /** Application component boxes of an activity, under its bottom edge. */
  private drawApps(gfx: Any, element: DiagramElement): void {
    const apps = applicationsOf(element, this.businessPolicy);
    if (apps.length === 0) return;
    const t = this.tokens;
    const policy = this.businessPolicy!;
    const hasTypography = t.appLabelCase !== undefined || t.appLabelWeight !== undefined;
    // Grouping several stored applications requires both classification metadata and an explicit
    // new presentation feature: metadata alone or typography tokens alone keep independent badges.
    const grouped = groupsApplicationBadges(policy, t) && new Set(apps).size > 1;
    if (grouped) {
      const hostOwner = element.businessObject?.$parent;
      const ordered = [...new Set(apps)].sort((a, b) => {
        const left = a.businessObject, right = b.businessObject;
        if (left.$parent === right.$parent) {
          const artifacts = left.$parent?.artifacts ?? [];
          return artifacts.indexOf(left) - artifacts.indexOf(right);
        }
        return Number(right.$parent === hostOwner) - Number(left.$parent === hostOwner);
      });
      const { casing, bold } = applicationPresentation(t);
      const name = ordered.map(app => roleLabel(app.businessObject.text, policy, true, casing)).join("\n");
      const badge = layoutPolicy(policy).appBadge;
      const fit = measureApplication(name, element.width, policy, bold, true);
      const app = ordered[0]!;
      this.appBox(gfx, { name, x: (element.width - fit.width) / 2, y: element.height - badge.overlap, ...fit },
        getFillColor(app as never, t.appFill), getStrokeColor(app as never, t.appLine));
      return;
    }
    if (hasTypography) {
      const { casing, bold } = applicationPresentation(t);
      const badge = layoutPolicy(policy).appBadge;
      const fitted = apps.map(app => {
        const name = roleLabel(app.businessObject?.text, policy, true, casing);
        return { app, name, ...measureApplication(name, element.width, policy, bold, true) };
      });
      let x = (element.width - fitted.reduce((n, item) => n + item.width, 0) - badge.gap * Math.max(0, fitted.length - 1)) / 2;
      for (const item of fitted) {
        this.appBox(gfx, { name: item.name, x, y: element.height - badge.overlap, width: item.width, height: item.height, lines: item.lines },
          getFillColor(item.app as never, t.appFill), getStrokeColor(item.app as never, t.appLine));
        x += item.width + badge.gap;
      }
      return;
    }
    const names = apps.map((a) => roleText(a.businessObject?.text, this.businessPolicy));
    // The layout stores the annotation where the box goes (text-fitted, space
    // reserved): use that DI when it sits in the activity's bottom band, else
    // compute the box (applications added in the editor).
    const one = apps.length === 1 ? (apps[0] as DiagramElement) : null;
    const rel = one ? { x: (one.x ?? 0) - (element.x ?? 0), y: (one.y ?? 0) - (element.y ?? 0) } : null;
    const boxes =
      one && rel && rel.y >= element.height - 20 && rel.y <= element.height + 5 && rel.x >= -5 && rel.x + one.width <= element.width + 5
        ? [{ name: names[0] as string, x: rel.x, y: rel.y, width: one.width, height: one.height }]
        : badgeBoxes(names, element.width, element.height, this.businessPolicy);
    boxes.forEach((box, i) => {
      const app = apps[i] as DiagramElement;
      this.appBox(gfx, box, getFillColor(app as never, this.tokens.appFill), getStrokeColor(app as never, this.tokens.appLine));
    });
  }

  private appBox(gfx: Any, box: { name: string; x: number; y: number; width: number; height: number; lines?: readonly string[] }, fill: string, stroke: string): void {
    const t = this.tokens;
    const g = svgCreate("g");
    svgClasses(g).add("annotated-app");
    svgAttr(g, { transform: `translate(${box.x} ${box.y})` });
    const rect = svgCreate("rect");
    svgAttr(rect, { x: 0, y: 0, width: box.width, height: box.height, fill, stroke, "stroke-width": t.strokeWidth });
    svgAppend(g, rect);
    // Component icon (top-right): body + two tabs.
    const ix = box.width - 17;
    const icon = svgCreate("path");
    svgAttr(icon, {
      d: `M${ix + 3} 5h9v12h-9ZM${ix} 7.5h6v2.5h-6ZM${ix} 12h6v2.5h-6Z`,
      fill,
      stroke,
      "stroke-width": t.strokeWidth,
    });
    svgAppend(g, icon);
    if (box.lines) {
      const badge = layoutPolicy(this.businessPolicy).appBadge;
      const step = badge.font * this.businessPolicy!.metrics.lineHeight;
      const text = svgCreate("text");
      svgAttr(text, { fill: contrastText(fill, t.text, t.fill), "font-size": badge.font,
        "font-family": t.fontFamily, "font-weight": t.appLabelWeight ?? 700, "text-anchor": "end" });
      box.lines.forEach((line, i) => {
        const span = svgCreate("tspan");
        svgAttr(span, { x: box.width - badge.chrome + 5, y: (box.height - step * box.lines!.length) / 2 + badge.font + i * step });
        span.textContent = line;
        svgAppend(text, span);
      });
      svgClasses(text).add("djs-label");
      svgAppend(g, text);
      svgAppend(gfx, g);
      return;
    }
    const text = this.textRenderer.createText(box.name, {
      box: { width: Math.max(10, box.width - 27), height: box.height },
      align: "right-middle",
      padding: 2,
      style: { fill: contrastText(fill, t.text, t.fill), fontSize: t.fontSize, fontFamily: t.fontFamily, fontWeight: 700 },
    });
    svgAttr(text, { transform: "translate(5 0)" });
    svgClasses(text).add("djs-label");
    svgAppend(g, text);
    svgAppend(gfx, g);
  }

  /** The canvas <defs> when `id` is not defined yet, else null. */
  private defsFor(id: string): SVGElement | null {
    const svg = this.canvas?._svg as SVGSVGElement | undefined;
    if (!svg || svg.querySelector(`[id="${id}"]`)) return null;
    let defs = svg.querySelector(":scope > defs");
    if (!defs) {
      defs = svgCreate("defs") as unknown as SVGDefsElement;
      svgAppend(svg, defs as unknown as SVGElement);
    }
    return defs as unknown as SVGElement;
  }

  /** Flat end arrow, one per canvas and colour. The id is prefixed by the instance id. */
  private arrowMarker(colour: string, shape: "filled" | "open" | "triangle-open" = "filled"): string {
    const base = colour === this.tokens.flow ? this.arrowId : `${this.arrowId}-${colour.replace(/[^0-9a-zA-Z]/g, "")}`;
    const id = shape === "filled" ? base : `${base}-${shape}`;
    const defs = this.defsFor(id);
    if (!defs) return id;
    const marker = svgCreate("marker");
    svgAttr(marker, { id, viewBox: "0 0 10 10", refX: "9.5", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto" });
    const head = svgCreate("path");
    if (shape === "filled") svgAttr(head, { d: "M0 0L10 5L0 10L2.5 5Z", fill: colour, stroke: "none" });
    else svgAttr(head, { d: shape === "open" ? "M1 1L9 5L1 9" : "M1 1L9 5L1 9Z",
      fill: "none", stroke: colour, "stroke-width": 1.2, "stroke-linejoin": "round" });
    svgAppend(marker, head);
    svgAppend(defs, marker);
    return id;
  }

  private taskGradient(): string {
    const id = this.gradientId;
    const defs = this.defsFor(id);
    if (!defs) return id;
    const gradient = svgCreate("linearGradient");
    svgAttr(gradient, { id, x1: "0", y1: "0", x2: "1", y2: "0" });
    for (const [offset, colour] of [
      ["0", this.tokens.taskFill],
      ["1", this.tokens.taskFillEnd],
    ] as const) {
      const stop = svgCreate("stop");
      svgAttr(stop, { offset, "stop-color": colour });
      svgAppend(gradient, stop);
    }
    svgAppend(defs, gradient);
    return id;
  }

  private label(gfx: Any, element: DiagramElement, fill: string, stroke: string, w: number, h: number): void {
    const t = this.tokens;
    // Above the application band when the activity has one (the layout reserved that height).
    const band = applicationsOf(element, this.businessPolicy).length ? layoutPolicy(this.businessPolicy).appBadge.overlap : 0;
    const text = this.textRenderer.createText((element.businessObject?.name as string) || "", {
      box: { width: w, height: h - band },
      align: "center-middle",
      padding: 7,
      style: { fill: getLabelColor(element as never, contrastText(fill, t.text, t.fill), stroke), fontSize: t.fontSize, fontFamily: t.fontFamily },
    });
    svgClasses(text).add("djs-label");
    svgAppend(gfx, text);
  }

  private verticalHeader(gfx: Any, element: DiagramElement, h: number, width: number, fontSize: number): void {
    const t = this.tokens;
    const bo = element.businessObject;
    const metadata = this.businessPolicy?.classification.metadata;
    const band = metadata && metadataEntry(bo?.documentation, metadata.kindPath);
    const isRole = bo?.$type === "bpmn:Lane" && (!band || metadataValue([band.text ?? ""], metadata!.kindPath) === metadata!.role);
    const name = displayCase(bo?.name || "", isRole ? t.roleLabelCase : undefined);
    const label = this.textRenderer.createText(name, {
      box: { width: h, height: width },
      align: "center-middle",
      padding: 6,
      style: { fill: getLabelColor(element as never, t.headerText), fontSize, fontFamily: t.fontFamily, fontWeight: 700 },
    });
    svgAttr(label, { transform: `translate(0 ${h}) rotate(-90)` });
    svgClasses(label).add("djs-label");
    svgAppend(gfx, label);
  }

  /** The [+] marker, kept above the application band when the activity has one (`band`, its overlap). */
  private subprocessMarker(gfx: Any, w: number, h: number, stroke: string, band = 0): void {
    h -= band;
    const group = svgCreate("g");
    svgClasses(group).add("annotated-subprocess-marker");
    svgClasses(group).add("annotated-marker");
    svgAttr(group, { "data-marker": "sub-process", "pointer-events": "all" });
    group.setAttribute("pointer-events", "all");
    const box = svgCreate("rect");
    svgAttr(box, { x: w / 2 - 7, y: h - 18, width: 14, height: 14, fill: "transparent", stroke, "stroke-width": 1.2, "pointer-events": "all" });
    svgClasses(box).add("annotated-marker");
    svgAppend(group, box);
    const plus = svgCreate("path");
    svgAttr(plus, { d: `M${w / 2 - 4} ${h - 11}h8M${w / 2} ${h - 15}v8`, stroke, "stroke-width": 1.2, "pointer-events": "all" });
    svgClasses(plus).add("annotated-marker");
    svgAppend(group, plus);
    svgAppend(gfx, group);
  }

  private diamond(gfx: Any, w: number, h: number, fill: string, stroke: string, width: number): void {
    const cx = w / 2;
    const cy = h / 2;
    const diamond = svgCreate("path");
    svgAttr(diamond, { d: `M${cx} 0L${w} ${cy}L${cx} ${h}L0 ${cy}Z`, fill, stroke, "stroke-width": width });
    svgAppend(gfx, diamond);
  }

  /** `+` for parallel, `X` for exclusive. `annotatedKind` admits no other gateway. */
  private gatewayMarker(gfx: Any, element: DiagramElement, w: number, h: number, colour: string): void {
    const cx = w / 2;
    const cy = h / 2;
    const parallel = is(element as object, "bpmn:ParallelGateway");
    const mark = svgCreate("path");
    svgAttr(mark, {
      d: parallel ? `M${cx - 10} ${cy}h20M${cx} ${cy - 10}v20` : `M${cx - 8} ${cy - 8}l16 16M${cx + 8} ${cy - 8}l-16 16`,
      stroke: colour,
      "stroke-width": 5 * this.tokens.strokeWidth,
      "stroke-linecap": "butt",
    });
    svgAppend(gfx, mark);
  }

  /** Data object: page with a small dog-ear top-right (20 % of the width). */
  private dataPage(gfx: Any, w: number, h: number, fill: string, stroke: string): void {
    const sw = this.tokens.strokeWidth;
    const path = svgCreate("path");
    const dog = Math.round(Math.min(w, h) * 0.2);
    svgAttr(path, { d: `M0 0h${w - dog}l${dog} ${dog}v${h - dog}h-${w}Z`, fill, stroke, "stroke-width": sw });
    svgClasses(path).add("annotated-data-page");
    svgAppend(gfx, path);
    const fold = svgCreate("path");
    svgAttr(fold, { d: `M${w - dog} 0v${dog}h${dog}`, fill: "none", stroke, "stroke-width": sw });
    svgClasses(fold).add("annotated-data-fold");
    svgAppend(gfx, fold);
  }

  override getShapePath(shape: Any): string {
    const element = shape as DiagramElement;
    const kind = shapeKind(shape, this.businessPolicy);
    const w = element.width;
    const h = element.height;
    // Hit/interaction outlines follow the drawn shape, not the bounding box.
    if (kind === "event") {
      const r = Math.min(w, h) / 2;
      const cx = w / 2;
      const cy = h / 2;
      return `M${cx - r} ${cy}` + `a${r} ${r} 0 1 0 ${2 * r} 0` + `a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
    }
    if (kind === "gateway") return `M${w / 2} 0L${w} ${h / 2}L${w / 2} ${h}L0 ${h / 2}Z`;
    if (kind === "document") return documentPath(w, h);
    return `M0 0h${w}v${h}h-${w}Z`;
  }
}

// --- sync: hide linked [LX-MK-2] annotations, redraw their hosts -------------------

interface Registry {
  getAll(): DiagramElement[];
  getGraphics(el: DiagramElement): SVGElement | undefined;
}

export class AnnotatedSync {
  static $inject = ["eventBus", "elementRegistry", "graphicsFactory", "config.bpmnCanvas"];

  private readonly registry: Registry;
  private readonly graphicsFactory: Any;

  private readonly businessPolicy: BusinessPolicy | undefined;
  constructor(eventBus: Any, elementRegistry: Registry, graphicsFactory: Any, config?: BpmnCanvasConfig) {
    this.businessPolicy = config?.businessPolicy;
    this.registry = elementRegistry;
    this.graphicsFactory = graphicsFactory;
    // import.render.complete: after importXML and after every open(diagram).
    eventBus.on("import.render.complete", () => this.refresh(true));
    // After ChangeSupport (priority 1000) redrew the changed elements: a new or
    // removed association changes which annotation is absorbed where.
    eventBus.on("elements.changed", 500, () => this.refresh(false));
  }

  refresh(all: boolean): void {
    for (const el of this.registry.getAll()) {
      if (el.type === "label" || !el.parent) continue;
      const gfx = this.registry.getGraphics(el);
      if (!gfx) continue;
      // diagram-js `hidden`: GraphicsFactory.update sets display="none" (kept
      // across ChangeSupport redraws; display-only, never exported to XML).
      const hide = isHiddenInAnnotated(el, this.businessPolicy);
      const toggled = Boolean(el.hidden) !== hide;
      el.hidden = hide;
      const kind = shapeKind(el, this.businessPolicy);
      const host = !el.waypoints && (isActivity(el, this.businessPolicy) || kind === "data" || kind === "input" || kind === "output");
      if (all || host || toggled) {
        try {
          this.graphicsFactory.update(el.waypoints ? "connection" : "shape", el, gfx);
        } catch {
          // Element being removed mid-command: skip, the next change redraws.
        }
      }
    }
  }
}

// --- editing: the hidden annotation follows its activity -----------------------

export class AnnotatedAppFollow {
  static $inject = ["eventBus", "config.bpmnCanvas"];

  private readonly businessPolicy: BusinessPolicy | undefined;
  constructor(eventBus: Any, config?: BpmnCanvasConfig) {
    this.businessPolicy = config?.businessPolicy;
    const interceptor = new CommandInterceptor(eventBus);
    interceptor.preExecute("elements.move", (event: { context: { shapes: DiagramElement[] } }) => {
      const shapes = event.context.shapes;
      for (const shape of [...shapes]) {
        for (const app of applicationsOf(shape, this.businessPolicy)) {
          if (!shapes.includes(app)) shapes.push(app);
        }
      }
    });
  }
}

/** Renderer + sync. Safe in a render-only Viewer. */
export const AnnotatedRendererModule = {
  __init__: ["annotatedRenderer", "annotatedSync"],
  annotatedRenderer: ["type", AnnotatedRenderer],
  annotatedSync: ["type", AnnotatedSync],
};

/** Editing behaviour on top of the renderer. Modeler only. */
export const AnnotatedFollowModule = {
  __init__: ["annotatedAppFollow"],
  annotatedAppFollow: ["type", AnnotatedAppFollow],
};

