import { createBpmnCanvas } from "../../dist/index.js";
const { cases, diagrams, policy, removeLane, diagramIds, selectDiagramIds } = window.__fixture;

function capture(modeler, xml) {
  const result = { shapes: {}, edges: {}, labels: {} };
  for (const e of modeler.get("elementRegistry").getAll()) {
    if (e.type === "label" || !e.parent) continue;
    if (e.waypoints) result.edges[e.id] = e.waypoints.map(({ x, y }) => [x, y]);
    else result.shapes[e.id] = { x: e.x, y: e.y, w: e.width, h: e.height };
  }
  const saved = new DOMParser().parseFromString(xml, "application/xml");
  for (const label of saved.getElementsByTagNameNS("http://www.omg.org/spec/BPMN/20100524/DI", "BPMNLabel")) {
    const bounds = label.getElementsByTagNameNS("http://www.omg.org/spec/DD/20100524/DC", "Bounds")[0];
    const id = label.parentElement.getAttribute("bpmnElement");
    if (id && bounds) {
      const [x, y, w, h] = ["x", "y", "width", "height"].map(key => Number(bounds.getAttribute(key)));
      result.labels[id] = { x, y, w, h };
    }
  }
  return result;
}

/** Lane containment of the live model: the lane set each lane belongs to. */
function containment(modeler) {
  const parents = {};
  for (const root of modeler.getDefinitions().rootElements ?? []) {
    for (const set of root.laneSets ?? []) {
      for (const lane of set.lanes ?? []) parents[lane.id] = lane.$parent?.id ?? null;
    }
  }
  return parents;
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
      if (diagramIds?.[name]) await modeler.importXML(diagrams[name], diagramIds[name]);
      if (selectDiagramIds?.[name]) await h.selectDiagram(selectDiagramIds[name]);
      if (removeLane?.[name]) {
        const lane = modeler.get("elementRegistry").get(removeLane[name]);
        modeler.get("modeling").removeElements([lane]);
      }
      const save = async () => (await modeler.saveXML()).xml;
      const before = await save();
      const containmentBefore = containment(modeler);
      const first = await h.autoLayout();
      const saved = await save();
      const containmentAfter = containment(modeler);
      const geometry = capture(modeler, saved);
      const repeated = await h.autoLayout();
      h.undo();
      const undone = await save();
      h.redo();
      const redone = await save();
      await modeler.importXML(saved, diagramIds?.[name] ?? selectDiagramIds?.[name]);
      const reopenedXml = await save();
      const reopened = capture(modeler, reopenedXml);
      const afterReopen = await h.autoLayout();
      result[name] = { first, geometry, before, saved, repeated, undone, redone, reopened, reopenedXml, afterReopen,
        containment: { before: containmentBefore, saved: containmentAfter } };
    } finally {
      h.destroy();
    }
  }
  return result;
};
window.__ready = true;
