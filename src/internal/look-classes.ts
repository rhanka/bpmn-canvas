// The names a look gives its drawing: in the live canvas and in the SVG a caller saves.
//
// The drawing modules emit one class family. The look the shipped data restores publishes its own family (the
// class names the 0.3 consumers style), so every shape the look draws takes those names as it is drawn, and
// the package CSS matches both families. The defs ids stay anchored on the instance id: only the saved SVG
// rewrites them, where no live reference can break.
const MODULE_PREFIX = "annotated-";
const SAFE_PREFIX = /^[a-zA-Z][a-zA-Z0-9-]*$/;

const tokenPattern = new RegExp(`(^|\\s)${MODULE_PREFIX}`, "g");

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

/** The diagram-js service every draw goes through: `update` clears the graphics of an element and redraws it. */
interface GraphicsFactory {
  update(type: string, element: unknown, gfx: Element): unknown;
}

/**
 * The diagram-js module that renames the drawing classes of `prefix` as the renderer draws them, so the live
 * canvas carries the class names of the look and not only the saved SVG. It wraps the `graphicsFactory` of THIS
 * instance (never the prototype) after the redraw, so every path that draws an element takes the names: the
 * initial import, a re-render, an edit and an undo.
 */
export function lookClassesModule(prefix: string): Record<string, unknown> {
  class LookClasses {
    static $inject = ["graphicsFactory"];

    constructor(graphicsFactory: GraphicsFactory) {
      const update = graphicsFactory.update;
      graphicsFactory.update = function (this: GraphicsFactory, type: string, element: unknown, gfx: Element): unknown {
        const result = update.call(this, type, element, gfx);
        renameLookClasses(gfx, prefix);
        return result;
      };
    }
  }
  return { __init__: ["lookClasses"], lookClasses: ["type", LookClasses] };
}

/**
 * The saved SVG with the class names and the defs ids of `prefix`, when the look data names one.
 * `instanceId` is the id of the render: the defs ids are anchored on it, so no element id of the diagram
 * can be rewritten. The drawing, the metrics and the layout are untouched. The classes are usually already
 * those of the look (see `lookClassesModule`); the rewrite is what gives the defs ids their names.
 */
export function withLookClasses(svg: string, prefix: string | undefined, instanceId: string): string {
  if (!isLookPrefix(prefix)) return svg;
  const from = `${instanceId}-${MODULE_PREFIX}`;
  const to = `${instanceId}-${prefix}`;
  const renameId = (value: string): string => value.split(from).join(to);
  return svg
    .replace(/class="([^"]*)"/g, (_all, value: string) => `class="${value.replace(tokenPattern, `$1${prefix}`)}"`)
    .replace(/id="([^"]*)"/g, (_all, value: string) => `id="${renameId(value)}"`)
    .replace(/url\((['"]?)#([^)'"]*)\1\)/g, (_all, quote: string, value: string) => `url(${quote}#${renameId(value)}${quote})`);
}
