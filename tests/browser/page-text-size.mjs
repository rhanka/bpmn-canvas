// Text-size options: the drawn text of the static render and of the interactive canvas, measured in a real browser.
import { createBpmnCanvas as createBpmnCanvasBase, renderDiagrams as renderDiagramsBase } from "../../dist/index.js";
const createBpmnCanvas = (host, options = {}) => createBpmnCanvasBase(host, { businessPolicy: window.__fixture?.businessPolicy, ...options });
const renderDiagrams = (xml, options = {}) => renderDiagramsBase(xml, { businessPolicy: window.__fixture?.businessPolicy, ...options });

const app = document.getElementById("app");
const items = new Map();
let seq = 0;

const number = (value) => {
  const found = /(-?\d+(?:\.\d+)?)/.exec(String(value ?? ""));
  return found ? Number(found[1]) : NaN;
};
const fontSizeOf = (node) => number(window.getComputedStyle(node).fontSize);
const textOf = (node) => [...node.querySelectorAll("tspan")].map((s) => s.textContent).join("\n") || node.textContent;

/** Every `text` drawn in an element, with its font size and its box mapped into the element's own coordinates. */
function drawFacts(root, selector = ".djs-element[data-element-id]") {
  const out = {};
  for (const g of root.querySelectorAll(selector)) {
    const id = g.getAttribute("data-element-id");
    const visual = g.querySelector(":scope > .djs-visual");
    if (!visual) continue;
    out[id] = [...visual.querySelectorAll("text")].map((text) => {
      const box = text.getBBox();
      const m = g.getCTM().inverse().multiply(text.getCTM());
      return {
        text: textOf(text),
        fontSize: fontSizeOf(text),
        fontWeight: window.getComputedStyle(text).fontWeight,
        x: box.x + m.e,
        y: box.y + m.f,
        width: box.width,
        height: box.height,
      };
    });
  }
  return out;
}

/** The drawn text of an element within the box of that element: `true` when it stays inside (0.5 px of slack). */
function inside(fact, width, height) {
  return fact.x >= -0.5 && fact.y >= -0.5 && fact.x + fact.width <= width + 0.5 && fact.y + fact.height <= height + 0.5;
}

function mountHost() {
  const host = document.createElement("div");
  host.style.cssText = "width:1200px;height:700px;position:relative;margin:4px";
  app.appendChild(host);
  return host;
}

/** A saved SVG as a live document, or null when it holds no diagram. */
function inline(svg) {
  const host = mountHost();
  host.innerHTML = svg.slice(svg.indexOf("<svg"));
  return { host, svg: host.querySelector("svg") };
}

window.tso = {
  /** One SVG per diagram, with the text of each element and the text box of each external label. */
  async render(xml, options = {}) {
    const { diagrams, diagnostics } = await renderDiagrams(xml, options);
    const out = [];
    for (const diagram of diagrams) {
      const { host, svg } = inline(diagram.svg);
      out.push({ id: diagram.id, svg: diagram.svg, width: diagram.width, height: diagram.height, facts: drawFacts(svg) });
      host.remove();
    }
    return { diagrams: out, diagnostics: diagnostics.map((d) => d.code) };
  },
  async mount(xml, options = {}) {
    const host = mountHost();
    const id = ++seq;
    const handle = createBpmnCanvas(host, { xml, ...options });
    await handle.ready;
    items.set(id, { host, handle });
    return { id, state: handle.state };
  },
  /** Font sizes of the drawn text and the import-time box of every external label. */
  facts(id) {
    const { host, handle } = items.get(id);
    const registry = handle.modeler.get("elementRegistry");
    const labels = {};
    for (const element of registry.getAll()) {
      if (!element.labelTarget) continue;
      labels[element.id] = { x: element.x, y: element.y, width: element.width, height: element.height, target: element.labelTarget.id };
    }
    return { facts: drawFacts(host), labels };
  },
  /** `saveSVG` of the editor, and the document as `getXml()` returns it. */
  async export(id) {
    const { handle } = items.get(id);
    return { svg: (await handle.modeler.saveSVG()).svg, xml: await handle.getXml() };
  },
  /** Switch the look of a mounted canvas; `tokens` is left out when the caller states none. */
  async setProfile(id, profile, tokens) {
    const { handle } = items.get(id);
    await handle.setProfile(profile, tokens);
    return handle.state;
  },
  async destroy(id) {
    const item = items.get(id);
    item.handle.destroy();
    item.host.remove();
    items.delete(id);
    return true;
  },
};

/** Element ids that carry an external label in the fixture (event, gateway, flow, data object). */
window.tso.externalLabelIds = (facts) => Object.keys(facts).filter((id) => id.endsWith("_label")).sort();

window.__ready = true;
