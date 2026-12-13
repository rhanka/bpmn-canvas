import { createBpmnCanvas } from "../../dist/index.js";
const { cases, diagrams, policy } = window.__fixture;

function capture(modeler) {
  const result = { shapes: {}, edges: {} };
  for (const e of modeler.get("elementRegistry").getAll()) {
    if (e.type === "label" || !e.parent) continue;
    if (e.waypoints) result.edges[e.id] = e.waypoints.map(({ x, y }) => [x, y]);
    else result.shapes[e.id] = { x: e.x, y: e.y, w: e.width, h: e.height };
  }
  return result;
}

window.configuredLayout = async () => {
  const host = document.getElementById("app");
  host.style.cssText = "width:1000px;height:600px;position:relative";
  const result = {};
  for (const name of cases) {
    const h = createBpmnCanvas(host, { xml: diagrams[name], businessPolicy: policy, layoutOnLoad: false });
    try {
      await h.ready;
      const { modeler } = h;
      const save = async () => (await modeler.saveXML()).xml;
      const before = await save();
      const first = await h.autoLayout();
      const geometry = capture(modeler);
      const saved = await save();
      const repeated = await h.autoLayout();
      h.undo();
      const undone = await save();
      h.redo();
      const redone = await save();
      await modeler.importXML(saved);
      const reopened = capture(modeler);
      const reopenedXml = await save();
      const afterReopen = await h.autoLayout();
      result[name] = { first, geometry, before, saved, repeated, undone, redone, reopened, reopenedXml, afterReopen };
    } finally {
      h.destroy();
    }
  }
  return result;
};
window.__ready = true;
