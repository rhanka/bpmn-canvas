// External label wrap (0.5.1): the lines and boxes of the external labels on the static render and on the live
// canvas, read from the same fixture and policy. A variant may replace the policy and the diagram.
import { createBpmnCanvas, renderDiagrams } from "../../dist/index.js";
import fixtureXml from "../fixtures/label-wrap/labels.bpmn";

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

window.labelWrap = async (variant = {}) => {
  const policy = variant.policy ?? window.__fixture.policy;
  const xml = variant.xml ?? fixtureXml;
  const options = { businessPolicy: policy, profile: window.__fixture.profile };
  const { diagrams, diagnostics } = await renderDiagrams(xml, options);
  if (!diagrams.length) throw new Error(JSON.stringify(diagnostics));
  const holder = document.createElement("div");
  holder.innerHTML = diagrams[0].svg;
  document.body.appendChild(holder);
  const rendered = labels(holder);
  holder.remove();
  const host = document.getElementById("app");
  host.style.cssText = "width:1000px;height:600px;position:relative";
  const emittedDiagnostics = [];
  const handle = createBpmnCanvas(host, { ...options, xml, layoutOnLoad: false, onDiagnostic: d => emittedDiagnostics.push(d) });
  try {
    await handle.ready;
    const sameBytes = (await handle.getXml()) === xml;
    const registry = handle.modeler.get("elementRegistry");
    const boxes = Object.fromEntries(registry.filter(e => e.type === "label").map(e => [e.id, { x: e.x, y: e.y, width: e.width, height: e.height }]));
    const saved = (await handle.modeler.saveXML()).xml;
    let importWindow;
    if (variant.failImport) {
      // A render that throws after `import.render.start` (a diagram without a plane) must not leave the import open.
      const renderer = handle.modeler.get("annotatedRenderer");
      const failure = await handle.modeler.importXML(xml, {}).then(() => null, error => error.message);
      importWindow = { failure, importing: renderer.importing };
    }
    if (variant.failDefinitions) {
      // `importDefinitions` fires no `import.done`: a render that throws must still close the import window.
      const renderer = handle.modeler.get("annotatedRenderer");
      const definitions = handle.modeler.getDefinitions();
      const failure = await handle.modeler.importDefinitions(definitions, {}).then(() => null, error => error.message);
      importWindow = { failure, importing: renderer.importing };
    }
    if (variant.staleMicrotask) {
      // Two imports start in one turn: the microtask of the first runs while the second is still open.
      const renderer = handle.modeler.get("annotatedRenderer");
      const eventBus = handle.modeler.get("eventBus");
      let during;
      eventBus.fire("import.render.start", { definitions: {} });
      queueMicrotask(() => { during = Boolean(renderer.importing); });
      eventBus.fire("import.render.start", { definitions: {} });
      await new Promise(resolve => setTimeout(resolve, 0));
      importWindow = { during, after: renderer.importing };
    }
    const fills = Object.fromEntries([...host.querySelectorAll('[data-element-id$="_label"] text')]
      .map(text => [text.closest("[data-element-id]").getAttribute("data-element-id"), text.style.fill || text.getAttribute("fill")]));
    return {
      diagnostics, rendered, editor: labels(host), boxes, saved, importWindow, fills, sameBytes,
      canvasDiagnostics: handle.getDiagnostics(), emittedDiagnostics, readOnly: handle.isReadOnly(),
    };
  } finally {
    handle.destroy();
  }
};

window.labelCollisionUpdates = async (clearXml, commentedXml) => {
  const businessPolicy = structuredClone(window.__fixture.policy);
  businessPolicy.presentation.looks.push({ alias: "look-plain", renderer: "upstream" });
  const options = { businessPolicy, profile: "look-plain" };
  const { diagrams, diagnostics } = await renderDiagrams(fixtureXml, options);
  const host = document.getElementById("app");
  host.style.cssText = "width:1000px;height:600px;position:relative";
  const emitted = [];
  const handle = createBpmnCanvas(host, {
    ...options, xml: fixtureXml, revision: "original", onDiagnostic: d => emitted.push(d),
  });
  let layoutRuns = 0;
  const snapshot = () => ({
    stored: handle.getDiagnostics(),
    emitted: emitted.splice(0),
    readOnly: handle.isReadOnly(),
    reason: handle.getReadOnlyReason(),
    layoutRuns,
  });
  try {
    await handle.ready;
    const layoutService = handle.modeler.get("bpmnCanvasLayout");
    const runLayout = layoutService.run.bind(layoutService);
    layoutService.run = (...args) => {
      layoutRuns++;
      return runLayout(...args);
    };
    const initial = snapshot();
    const echoResult = await handle.setXml(clearXml, { revision: "original", layoutOnLoad: true });
    const echo = snapshot();
    const clearResult = await handle.setXml(clearXml, { revision: "clear" });
    const clear = snapshot();
    const layoutResult = await handle.setXml(fixtureXml, { revision: "layout", layoutOnLoad: true });
    const layout = snapshot();
    const lossyResult = await handle.setXml(commentedXml, { revision: "comment" });
    const lossy = snapshot();
    return {
      diagnostics, svg: diagrams[0]?.svg,
      initial, echoResult, echo, clearResult, clear, layoutResult, layout, lossyResult, lossy,
    };
  } finally {
    handle.destroy();
  }
};
window.__ready = true;
