import type { BpmnCanvasConfig } from "./contracts.js";
import { getVisual } from "diagram-js/lib/util/GraphicsUtil.js";
import { append as svgAppend, attr as svgAttr, classes as svgClasses } from "tiny-svg";

type Any = any; // diagram-js and bpmn-js services are untyped here, as in the profiles.

interface RegistryLike {
  getAll(): Any[];
  getGraphics(element: Any): SVGElement | undefined;
}

/** bpmn-js `isExpanded` for the one type it matters to here: a pool with a process reference. */
const isExpandedPool = (element: Any): boolean => Boolean(element?.businessObject?.processRef);

/** bpmn-js `isHorizontal`: the header of a pool or lane lies along its top edge unless its DI says otherwise. */
const isHorizontal = (element: Any): boolean => element?.di?.isHorizontal !== false;

/**
 * Lane and pool titles of the profiles the upstream renderer draws: the header label is set at the title size the
 * caller asked for, two points above the default text, the rule the profiles that draw their own headers follow.
 *
 * A renderer returns its visual from `render.shape` and stops the propagation of that event, so the titles are
 * settled when the drawing is done: after an import, and after the change support redrew a changed element. A
 * header already drawn at that size is left alone, so a profile with its own header keeps its layout, and without
 * `titleFontSize` this module does nothing at all.
 */
export class LaneTitles {
  static $inject = ["eventBus", "elementRegistry", "textRenderer", "config.bpmnCanvas"];

  private readonly registry: RegistryLike;

  private readonly textRenderer: Any;

  private readonly titleFontSize: number | undefined;

  constructor(eventBus: Any, elementRegistry: RegistryLike, textRenderer: Any, config?: BpmnCanvasConfig) {
    this.registry = elementRegistry;
    this.textRenderer = textRenderer;
    this.titleFontSize = config?.titleFontSize;
    if (this.titleFontSize === undefined) return;
    // import.render.complete: after importXML and after every open(diagram).
    eventBus.on("import.render.complete", () => this.refresh());
    // After ChangeSupport (priority 1000) redrew the changed elements.
    eventBus.on("element.changed", 500, (event: { element?: Any }) => this.title(event.element));
  }

  private refresh(): void {
    for (const element of this.registry.getAll()) this.title(element);
  }

  private title(element: Any): void {
    const type = element?.type;
    if (type !== "bpmn:Lane" && !(type === "bpmn:Participant" && isExpandedPool(element))) return;
    const fontSize = this.titleFontSize as number;
    const gfx = this.registry.getGraphics(element);
    const visual = gfx ? getVisual(gfx) : undefined;
    const drawn = visual?.querySelector("text");
    if (!visual || !drawn || drawn.style.fontSize === `${fontSize}px`) return;
    const name = element.businessObject?.name;
    if (typeof name !== "string") return;
    // The box, the alignment and the colour of the upstream header label (`renderLaneLabel`), at the title size.
    // Its transform, which turns the label along a horizontal header, is the one the renderer computed for it.
    const label = this.textRenderer.createText(name, {
      box: { height: 30, width: isHorizontal(element) ? element.height : element.width },
      align: "center-middle",
      style: { ...(drawn.style.fill ? { fill: drawn.style.fill } : {}), fontSize },
    });
    const transform = drawn.getAttribute("transform");
    if (transform) svgAttr(label, { transform });
    svgClasses(label).add("djs-label");
    svgAppend(visual, label as unknown as SVGElement);
    drawn.remove();
  }
}

/** Adds the title rule to a Viewer or Modeler only; see `LaneTitles`. */
export const LaneTitleModule = {
  __init__: ["laneTitles"],
  laneTitles: ["type", LaneTitles],
};
