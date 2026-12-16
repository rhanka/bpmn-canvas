// The shipped look in a real browser: the two demo diagrams at the default size and at tokens.fontSize 15,
// the [App]/[Doc] parity diagram, plus the same diagram drawn with an explicit policy so the caller's data
// is proven to win. The live canvas is mounted as well: it must carry the 0.3 class names of the look and
// still report a marker click.
import B10 from "../../docs/demo/B.1.0.bpmn";
import C40 from "../../docs/demo/C.4.0.bpmn";
import APP_DOC from "../fixtures/legend-builtin/app-doc.bpmn";
import data from "../../policy/reference-look.json";
import { createBpmnCanvas, renderDiagrams } from "../../dist/index.js";

const svgs = async (xml, options) => (await renderDiagrams(xml, options)).diagrams.map((d) => ({ name: d.name ?? d.id, svg: d.svg }));

/** The shipped policy with another task fill: an explicit policy brings its own look. */
const explicit = () => {
  const policy = JSON.parse(JSON.stringify(data.policy));
  policy.presentation.looks[0].tokens.taskFill = "#101820";
  policy.presentation.looks[0].tokens.taskFillEnd = "#203040";
  return policy;
};

const live = { clicks: [] };

/** The live modeler on the demo diagram: the drawing classes and the marker hit areas are what it is asked. */
window.mountLive = async () => {
  const host = document.createElement("div");
  host.id = "live";
  host.style.cssText = "width:900px;height:600px;position:relative";
  document.getElementById("app").appendChild(host);
  const handle = createBpmnCanvas(host, { xml: B10, profile: "legend", onElementClick: (click) => live.clicks.push(click) });
  await handle.ready;
  handle.fit();
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  live.handle = handle;
  window.__live = live;
  return handle.state;
};

/** Class census of the live canvas, and the box a real click on the first marker has to hit. */
window.liveShape = () => {
  const host = document.getElementById("live");
  const count = (selector) => host.querySelectorAll(selector).length;
  const marker = host.querySelector('.legend-marker[data-marker="sub-process"]');
  const box = marker?.getBoundingClientRect();
  return {
    task: count(".legend-task"),
    marker: count(".legend-marker"),
    annotated: count('[class*="annotated-"]'),
    markerElement: marker ? { marker: marker.getAttribute("data-marker"), box: { x: box.x, y: box.y, width: box.width, height: box.height } } : null,
  };
};

window.liveClicks = () => live.clicks;

window.runBuiltInLook = async () => ({
  base: { b10: await svgs(B10, { profile: "legend" }), c40: await svgs(C40, { profile: "legend" }) },
  font15: { b10: await svgs(B10, { profile: "legend", tokens: { fontSize: 15 } }), c40: await svgs(C40, { profile: "legend", tokens: { fontSize: 15 } }) },
  explicit: { b10: await svgs(B10, { profile: "legend", businessPolicy: explicit() }) },
  parity: { appDoc: await svgs(APP_DOC, { profile: "legend" }) },
});
window.__ready = true;
