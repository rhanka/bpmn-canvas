// The names a look gives its drawing: in the live canvas and in the SVG a caller saves.
//
// The drawing modules emit one class family and one defs-id family, both built on the module prefix. The look
// the shipped data restores publishes its own family (the names the 0.3 consumers style), so every shape the
// look draws takes those names as it is drawn, and the package CSS matches both families. The defs ids are
// anchored on the instance id as well, so no element id of a diagram can be rewritten: the drawn subtree and
// the <defs> of its canvas are renamed together, which keeps every live reference resolved.
const MODULE_PREFIX = "annotated-";
const SAFE_PREFIX = /^[a-zA-Z][a-zA-Z0-9-]*$/;

const tokenPattern = new RegExp(`(^|\\s)${MODULE_PREFIX}`, "g");

/**
 * The attributes of a drawn element that can carry a reference to a def. `style` is one of them: tiny-svg
 * writes the presentational attributes of a `svgAttr` call into the inline style, references included.
 */
const REFERENCE_ATTRIBUTES = ["marker-end", "marker-start", "fill", "stroke", "style", "href", "xlink:href"];

const urlReference = /url\((['"]?)#([^)'"]*)\1\)/g;
const fragmentReference = /^#(.*)$/;

/** `value` with the module prefix replaced: an id, and the value of a reference that carries one. */
function renameToken(value: string, prefix: string): string {
  return value.split(MODULE_PREFIX).join(prefix);
}

/** One attribute value with every reference to a renamed def: `url(#…)` and `#…` fragments alike. */
function renameReference(value: string, prefix: string): string {
  const named = value.replace(urlReference, (_all, quote: string, id: string) => `url(${quote}#${renameToken(id, prefix)}${quote})`);
  return named.replace(fragmentReference, (_all, id: string) => `#${renameToken(id, prefix)}`);
}

/** True when `prefix` is a class-name prefix a drawing may take. */
export function isLookPrefix(prefix: string | undefined): prefix is string {
  return !!prefix && prefix !== MODULE_PREFIX && SAFE_PREFIX.test(prefix);
}

/**
 * Renames the class names of the drawing modules to `prefix` in `root` and its descendants. Used on every
 * shape the renderer draws, so a re-render, a move or an undo carries the names of the look as well. Ids and
 * attributes are untouched.
 */
export function renameLookClasses(root: Element, prefix: string | undefined): void {
  if (!isLookPrefix(prefix)) return;
  const elements: Element[] = [root, ...root.querySelectorAll("[class]")];
  for (const element of elements) {
    const value = element.getAttribute("class");
    if (value?.includes(MODULE_PREFIX)) element.setAttribute("class", value.replace(tokenPattern, `$1${prefix}`));
  }
}

/**
 * Renames the defs ids of the canvas `root` is drawn in, and every reference the drawn subtree carries to
 * them, to `prefix`. The defs are anchored on the instance id, so only the ids of this canvas can take the
 * new names; an element id of the diagram is never one of them. A drawing module that writes its defs once per
 * draw looks them up by their own id, which the rename has removed, so the pass keeps the first def of a name
 * and drops the ones the following draws added: the canvas and every export from it carry one def per id.
 */
export function renameLookIds(root: Element, prefix: string | undefined): void {
  if (!isLookPrefix(prefix)) return;
  // The drawn gfx of a diagram-js canvas is an SVG element; a canvas root has no owner SVG, so it renames none.
  const svg = (root as SVGElement).ownerSVGElement;
  const named = new Set<string>();
  for (const def of svg ? [...svg.querySelectorAll(":scope > defs [id]")] : []) {
    const id = def.getAttribute("id");
    if (id?.includes(MODULE_PREFIX)) def.setAttribute("id", renameToken(id, prefix));
    const name = def.getAttribute("id");
    if (!name) continue;
    if (named.has(name)) def.remove();
    else named.add(name);
  }
  for (const element of [root, ...root.querySelectorAll("*")]) {
    for (const name of REFERENCE_ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (value?.includes(MODULE_PREFIX)) element.setAttribute(name, renameReference(value, prefix));
    }
  }
}

/** The diagram-js service every draw goes through: `update` clears the graphics of an element and redraws it. */
interface GraphicsFactory {
  update(type: string, element: unknown, gfx: Element): unknown;
}

/**
 * The diagram-js module that renames the drawing classes and the defs ids of `prefix` as the renderer draws
 * them, so the live canvas carries the names of the look and not only the saved SVG. It wraps the
 * `graphicsFactory` of THIS instance (never the prototype) after the redraw, so every path that draws an
 * element takes the names: the initial import, a re-render, an edit and an undo.
 */
export function lookClassesModule(prefix: string): Record<string, unknown> {
  class LookClasses {
    static $inject = ["graphicsFactory"];

    constructor(graphicsFactory: GraphicsFactory) {
      const update = graphicsFactory.update;
      graphicsFactory.update = function (this: GraphicsFactory, type: string, element: unknown, gfx: Element): unknown {
        const result = update.call(this, type, element, gfx);
        renameLookClasses(gfx, prefix);
        renameLookIds(gfx, prefix);
        return result;
      };
    }
  }
  return { __init__: ["lookClasses"], lookClasses: ["type", LookClasses] };
}

/**
 * The saved SVG with the class names, the defs ids and every reference to them of `prefix`, when the look data
 * names one. `instanceId` is the id of the render: the defs ids are anchored on it, so no element id of the
 * diagram can be rewritten. The drawing, the metrics and the layout are untouched. The classes are usually
 * already those of the look (see `lookClassesModule`); the rewrite is what gives a saved string the same names
 * the live canvas carries, whatever produced it.
 */
export function withLookClasses(svg: string, prefix: string | undefined, instanceId: string): string {
  if (!isLookPrefix(prefix)) return svg;
  const from = `${instanceId}-${MODULE_PREFIX}`;
  const to = `${instanceId}-${prefix}`;
  const renameId = (value: string): string => value.split(from).join(to);
  return svg
    .replace(/class="([^"]*)"/g, (_all, value: string) => `class="${value.replace(tokenPattern, `$1${prefix}`)}"`)
    .replace(/id="([^"]*)"/g, (_all, value: string) => `id="${renameId(value)}"`)
    .replace(urlReference, (_all, quote: string, value: string) => `url(${quote}#${renameId(value)}${quote})`)
    .replace(/(xlink:)?href="#([^"]*)"/g, (_all, xlink: string | undefined, value: string) => `${xlink ?? ""}href="#${renameId(value)}"`);
}
