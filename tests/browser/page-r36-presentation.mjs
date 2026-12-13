import { createBpmnCanvas, renderDiagrams } from "../../dist/index.js";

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
  return {
    app: { count: apps.length, position: apps[0]?.getAttribute("transform"),
      width: +rect?.getAttribute("width"), height: +rect?.getAttribute("height"),
      lines: [...(apps[0]?.querySelectorAll("tspan") ?? [])].map(span => span.textContent) },
    hidden: ["LX-App1", "LX-App2", "LX-AppLink1", "LX-AppLink2"].map(id => element(id)?.style.display),
    edges: { flow: edge("LX-F2"), trigger: edge("LX-X1"), data: edge("LX-X4"), document: edge("LX-R1"),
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
