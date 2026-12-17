import { createBpmnCanvas } from "../../dist/index.js";
const { cases, diagrams, policy, removeLane, diagramIds, selectDiagramIds, secondDiagramIds, watch } = window.__fixture;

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
    const sets = root.laneSets ?? [];
    for (const set of sets) {
      for (const lane of set.lanes ?? []) {
        const owner = lane.$parent;
        if (!owner) parents[lane.id] = null;
        else if (owner.id) parents[lane.id] = owner.id;
        else {
          const ownerSets = owner.$parent?.laneSets ?? sets;
          parents[lane.id] = `${owner.$parent?.id ?? root.id}#${ownerSets.indexOf(owner)}`;
        }
      }
    }
  }
  return parents;
}

/**
 * The business objects the definitions own, indexed by id: a restored owner must stay the object
 * that was imported, so a test needs the identity, not only the serialized id.
 */
function owners(modeler) {
  const index = new Map();
  const seen = new Set();
  const visit = element => {
    if (!element?.$type || seen.has(element)) return;
    seen.add(element);
    if (element.id) index.set(element.id, [...(index.get(element.id) ?? []), element]);
    for (const property of element.$descriptor?.properties ?? []) {
      if (property.isAttr || property.isReference || property.isBody) continue;
      const value = element.get(property.name);
      for (const child of Array.isArray(value) ? value : [value]) if (child?.$type) visit(child);
    }
  };
  for (const element of modeler.getDefinitions().rootElements ?? []) visit(element);
  return index;
}

/** Whether a watched business object survived the command once, and still owns its id. */
function identityOf(modeler, captured, watched) {
  const live = owners(modeler);
  const registered = modeler.get("moddle").ids;
  return Object.fromEntries(watched.map(id => {
    const before = captured.get(id) ?? [], after = live.get(id) ?? [];
    return [id, {
      count: after.length,
      retained: before.length === 1 && after.length === 1 && after[0] === before[0],
      claimed: after.length === 1 && registered.assigned(id) === after[0],
    }];
  }));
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
      const watched = watch?.[name] ?? [];
      const captured = watched.length ? owners(modeler) : undefined;
      const first = await h.autoLayout();
      const saved = await save();
      const containmentAfter = containment(modeler);
      const identity = watched.length ? identityOf(modeler, captured, watched) : undefined;
      const geometry = capture(modeler, saved);
      const repeated = await h.autoLayout();
      // Containment and identity are read straight after each history operation: the serialized
      // XML cannot tell a restored owner from a copy, nor where a transferred lane came from.
      h.undo();
      const undone = await save();
      const containmentUndone = containment(modeler);
      const identityUndone = watched.length ? identityOf(modeler, captured, watched) : undefined;
      h.redo();
      const redone = await save();
      const containmentRedone = containment(modeler);
      const identityRedone = watched.length ? identityOf(modeler, captured, watched) : undefined;
      await modeler.importXML(saved, diagramIds?.[name] ?? selectDiagramIds?.[name]);
      const reopenedXml = await save();
      const reopened = capture(modeler, reopenedXml);
      const afterReopen = await h.autoLayout();
      let second;
      if (secondDiagramIds?.[name]) {
        const firstId = diagramIds?.[name] ?? selectDiagramIds?.[name];
        const secondId = secondDiagramIds[name];
        await h.selectDiagram(secondId);
        const beforeSecond = await save();
        const firstSecond = await h.autoLayout();
        const savedSecond = await save();
        const repeatedSecond = await h.autoLayout();
        h.undo();
        const undoneSecond = await save();
        h.redo();
        const redoneSecond = await save();
        await h.selectDiagram(firstId);
        const backToFirst = await h.autoLayout();
        await modeler.importXML(savedSecond, secondId);
        const reopenedSecondXml = await save();
        const afterReopenSecond = await h.autoLayout();
        await modeler.importXML(savedSecond, firstId);
        const reopenedFirstXml = await save();
        const afterReopenFirst = await h.autoLayout();
        await modeler.importXML(saved, secondId);
        const importedSecondXml = await save();
        const afterImportSecond = await h.autoLayout();
        second = {
          before: beforeSecond, first: firstSecond, saved: savedSecond, repeated: repeatedSecond,
          undone: undoneSecond, redone: redoneSecond, backToFirst,
          reopenedSecondXml, afterReopenSecond, reopenedFirstXml, afterReopenFirst,
          importedSecondXml, afterImportSecond,
        };
      }
      result[name] = { first, geometry, before, saved, repeated, undone, redone, reopened, reopenedXml, afterReopen,
        containment: { before: containmentBefore, saved: containmentAfter, undone: containmentUndone, redone: containmentRedone },
        identity, identityUndone, identityRedone, second };
    } finally {
      h.destroy();
    }
  }
  return result;
};
window.__ready = true;
