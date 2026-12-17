// Browser twin of tests/diagram-decorations.test.mjs: every drawing the test compares is produced
// here, in a real Chromium, on one fixture set. The page only wires the package; the assertions live
// in the test file.
import { createBpmnCanvas, renderDiagrams } from "../../dist/index.js";
import { renderDiagrams as renderPublished } from "bpmn-canvas-v041";

const live = new Map();

/** Every diagram of a static render, as the caller receives it. */
const drawings = async (xml, options) => (await renderDiagrams(xml, options)).diagrams.map((d) => ({ id: d.id, name: d.name, svg: d.svg, width: d.width, height: d.height }));

window.dd = {
  /** The static render of one document with a set of options. */
  render: (xml, options = {}) => drawings(xml, options),
  /** The same static render by the published package that predates the option, in this browser run. */
  published: async (xml, options = {}) => (await renderPublished(xml, options)).diagrams.map((d) => ({ id: d.id, name: d.name, svg: d.svg, width: d.width, height: d.height })),
  /** What a refused option looks like from the static render. */
  renderError: async (xml, options) => {
    try {
      await renderDiagrams(xml, options);
      return null;
    } catch (error) {
      return String(error?.message ?? error);
    }
  },
  /** A refused static render, with the body child count before and after it. */
  refusedRender: async (xml, options) => {
    const before = document.body.childElementCount;
    let message = null;
    try {
      await renderDiagrams(xml, options);
    } catch (error) {
      message = String(error?.message ?? error);
    }
    return { message, before, after: document.body.childElementCount };
  },
  /** What a refused option looks like from the live canvas (the constructor is synchronous). */
  canvasError: (xml, options) => {
    const host = document.createElement("div");
    host.style.cssText = "width:600px;height:400px";
    document.getElementById("app").appendChild(host);
    try {
      const handle = createBpmnCanvas(host, { xml, ...options });
      handle.destroy();
      return null;
    } catch (error) {
      return String(error?.message ?? error);
    } finally {
      host.remove();
    }
  },
  /** Mounts a canvas of a fixed size and keeps the handle for the later queries. */
  mount: async (xml, options, size = { width: 900, height: 600 }) => {
    const host = document.createElement("div");
    const id = `live-${live.size + 1}`;
    host.id = id;
    host.style.cssText = `width:${size.width}px;height:${size.height}px;position:relative`;
    document.getElementById("app").appendChild(host);
    const handle = createBpmnCanvas(host, { xml, ...options });
    await handle.ready;
    live.set(id, { host, handle });
    return { id, state: handle.state };
  },
  destroy: (id) => {
    const entry = live.get(id);
    if (!entry) return false;
    entry.handle.destroy();
    entry.host.remove();
    live.delete(id);
    return true;
  },
  /** Fit the canvas, let the layout settle, and report where every decoration landed on screen. */
  fit: async (id) => {
    const entry = live.get(id);
    entry.handle.fit();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return true;
  },
  /**
   * The decoration elements of a canvas, in screen coordinates, with the canvas viewport they must
   * sit inside. `data-decoration` is on the decoration group and on each of its parts.
   */
  boxes: (id) => {
    const entry = live.get(id);
    const frame = entry.host.getBoundingClientRect();
    const parts = [...entry.host.querySelectorAll("[data-decoration]")].map((node) => {
      const box = node.getBoundingClientRect();
      return { part: node.getAttribute("data-decoration"), x: box.x - frame.x, y: box.y - frame.y, width: box.width, height: box.height };
    });
    return { canvas: { width: frame.width, height: frame.height }, parts };
  },
  /** The drawing of the live canvas as a consumer exports it. */
  export: async (id) => (await live.get(id).handle.modeler.saveSVG()).svg,
  /** The canvas viewbox of the live canvas: what the fit set. */
  viewbox: (id) => live.get(id).handle.modeler.get("canvas").viewbox(),
};

window.__ready = true;
