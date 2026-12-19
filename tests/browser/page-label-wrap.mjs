// External label wrap (0.5.1): the lines and boxes of the external labels on the static render and on the live
// canvas, read from the same fixture and policy.
import { createBpmnCanvas, renderDiagrams } from "../../dist/index.js";
import xml from "../fixtures/label-wrap/labels.bpmn";

function labels(root) {
  const out = {};
  for (const g of root.querySelectorAll('[data-element-id$="_label"]')) {
    const text = g.querySelector("text");
    if (!text) continue;
    const transform = (g.getAttribute("transform") ?? "").match(/matrix\(1 0 0 1 (-?[\d.]+) (-?[\d.]+)\)/);
    out[g.getAttribute("data-element-id")] = {
      lines: [...text.querySelectorAll("tspan")].map(span => span.textContent),
      weight: text.style.fontWeight || null,
      at: transform ? [Number(transform[1]), Number(transform[2])] : null,
    };
  }
  return out;
}

window.labelWrap = async () => {
  const { policy, profile } = window.__fixture;
  const options = { businessPolicy: policy, profile };
  const { diagrams, diagnostics } = await renderDiagrams(xml, options);
  if (!diagrams.length) throw new Error(JSON.stringify(diagnostics));
  const holder = document.createElement("div");
  holder.innerHTML = diagrams[0].svg;
  document.body.appendChild(holder);
  const rendered = labels(holder);
  holder.remove();
  const host = document.getElementById("app");
  host.style.cssText = "width:1000px;height:600px;position:relative";
  const handle = createBpmnCanvas(host, { ...options, xml, layoutOnLoad: false });
  try {
    await handle.ready;
    const registry = handle.modeler.get("elementRegistry");
    const boxes = Object.fromEntries(registry.filter(e => e.type === "label").map(e => [e.id, { x: e.x, y: e.y, width: e.width, height: e.height }]));
    const saved = (await handle.modeler.saveXML()).xml;
    return { diagnostics, rendered, editor: labels(host), boxes, saved };
  } finally {
    handle.destroy();
  }
};
window.__ready = true;
