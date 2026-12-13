import { createBpmnCanvas, renderDiagrams } from "../../dist/index.js";
import { layoutProcess, parseProcesses } from "../../dist/layout/index.js";
import { parseDefinitions, export as exportDiagram } from "../../dist/io/index.js";

function capture(root) {
  const element = id => root.querySelector(`[data-element-id="${id}"]`);
  const label = id => {
    const text = element(id + "_label")?.querySelector("text");
    return { text: text?.textContent, weight: text?.style.fontWeight, fill: text?.style.fill || text?.getAttribute("fill") };
  };
  const edge = id => {
    const path = element(id)?.querySelector(".djs-visual path");
    const marker = (path?.getAttribute("marker-end") || path?.style.markerEnd)?.match(/#([^)"']*)/)?.[1];
    const head = marker && root.querySelector(`[id="${marker}"] path`);
    const dash = path?.style.strokeDasharray || path?.getAttribute("stroke-dasharray");
    return { dash: dash?.replaceAll(", ", " ") ?? null, fill: head?.style.fill || head?.getAttribute("fill") || null, path: head?.getAttribute("d") ?? null };
  };
  const apps = element("LX-T").querySelectorAll(".annotated-app");
  const rect = apps[0]?.querySelector("rect");
  const callMarker = element("LX-C1").querySelector(".annotated-marker");
  return {
    callMarker: { value: callMarker?.getAttribute("data-marker"), className: callMarker?.getAttribute("class") },
    app: { count: apps.length, position: apps[0]?.getAttribute("transform"),
      width: +rect?.getAttribute("width"), height: +rect?.getAttribute("height"),
      weight: apps[0]?.querySelector("text")?.style.fontWeight || apps[0]?.querySelector("text")?.getAttribute("font-weight"),
      lines: [...(apps[0]?.querySelectorAll("tspan") ?? [])].map(span => span.textContent) },
    hidden: ["LX-App1", "LX-App2", "LX-AppLink1", "LX-AppLink2"].map(id => element(id)?.style.display),
    edges: { flow: edge("LX-F2"), trigger: edge("LX-X1"), outgoingTrigger: edge("LX-X2"), data: edge("LX-X4"), document: edge("LX-R1"), sharedDocument: edge("LX-R2"),
      neutral: edge("LX-X6"), neutralDocument: edge("LX-R3") },
    neutralCaption: element("LX-R3")?.querySelector("text")?.textContent,
    branch: label("LX-F0"),
    role: element("LX-y")?.querySelector("text")?.textContent,
    gateway: label("LX-G"),
  };
}

window.presentation = async () => {
  const { source, policy, tokens, look } = window.__fixture;
  const host = document.getElementById("app");
  host.style.cssText = "width:1000px;height:600px;position:relative";
  const options = { businessPolicy: policy, profile: look, tokens };
  const handle = createBpmnCanvas(host, { ...options, xml: source, layoutOnLoad: false });
  try {
    await handle.ready;
    const editor = capture(host);
    const saved = (await handle.modeler.saveXML()).xml;
    await handle.modeler.importXML(saved);
    const reopened = (await handle.modeler.saveXML()).xml;
    const { diagrams, diagnostics } = await renderDiagrams(source, options);
    if (!diagrams.length) throw new Error(JSON.stringify(diagnostics));
    const doc = new DOMParser().parseFromString(diagrams[0].svg, "image/svg+xml");
    return { editor, static: capture(doc), saved, reopened };
  } finally {
    handle.destroy();
  }
};
window.__ready = true;

window.invalidTokens = async () => {
  const { source, policy, look } = window.__fixture;
  for (const [field, value] of Object.entries({
    docLinkArrow: "mystery", dataLinkDash: "", roleLabelCase: "lower", appLabelCase: "lower",
    appLabelWeight: 0, gatewayLabelWeight: 1001, branchLabelText: 42, branchLabelCase: "lower", branchLabelWeight: 1.5,
  })) {
    try {
      await renderDiagrams(source, { businessPolicy: policy, profile: look, tokens: { [field]: value } });
    } catch (error) {
      if (error.code === "profile-schema") continue;
      throw error;
    }
    throw new Error(`Accepted invalid runtime token ${field}`);
  }
};

window.applicationFit = async () => {
  const { source, policy, look, tokens } = window.__fixture;
  const { editor, static: staticView } = await window.presentation();
  const presentation = { profile: look, tokens };
  const [{ proc }] = parseProcesses(source, policy, presentation);
  const layout = await layoutProcess(proc, presentation, policy);
  const options = { businessPolicy: policy, ...presentation };
  const { rootElement } = await parseDefinitions(source, options);
  const bytes = await exportDiagram(rootElement, "drawio", options);
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), "application/xml");
  const task = doc.querySelector('mxCell[value="Step #1"]');
  const app = doc.querySelector(`mxCell[parent="${task.id}"]`);
  const geometry = app.querySelector("mxGeometry");
  const { w, h } = layout.apps["LX-T"];
  return { editor: editor.app, static: staticView.app, layout: [w, h],
    drawio: { lines: app.getAttribute("value").split("\n"), size: [+geometry.getAttribute("width"), +geometry.getAttribute("height")] } };
};

window.legacyCallMarker = async () => {
  const { source, policy, look } = window.__fixture;
  const host = document.getElementById("app");
  host.style.cssText = "width:1000px;height:600px;position:relative";
  const options = { businessPolicy: policy, profile: look };
  const clicks = [];
  const handle = createBpmnCanvas(host, {
    ...options, xml: source, layoutOnLoad: false, drilldown: "event",
    onElementClick: click => clicks.push(click),
  });
  try {
    await handle.ready;
    const call = host.querySelector('[data-element-id="LX-T"]');
    call.querySelector(".annotated-marker").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    call.querySelector(".djs-visual rect").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const { svg: editor } = await handle.modeler.saveSVG();
    const { diagrams: [{ svg: staticSvg }] } = await renderDiagrams(source, options);
    return { editor, staticSvg, clicks };
  } finally {
    handle.destroy();
  }
};

window.renderTask = async () => {
  const { source, policy, look, tokens } = window.__fixture;
  const host = document.getElementById("app");
  host.style.cssText = "width:1000px;height:600px;position:relative";
  const options = { businessPolicy: policy, profile: look, tokens };
  const handle = createBpmnCanvas(host, { ...options, xml: source, layoutOnLoad: false });
  try {
    await handle.ready;
    const { profile } = await handle.snapshot();
    const { svg: editor } = await handle.modeler.saveSVG();
    const { diagrams: [{ svg: staticSvg }] } = await renderDiagrams(source, { ...options, profile });
    return { profile, editor, staticSvg };
  } finally {
    handle.destroy();
  }
};
