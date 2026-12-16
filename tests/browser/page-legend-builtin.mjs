// The shipped look in a real browser: the two demo diagrams at the default size and at tokens.fontSize 15,
// the [App]/[Doc] parity diagram, plus the same diagram drawn with an explicit policy so the caller's data
// is proven to win. The published 0.3.0 package draws the same diagrams in the same browser run, so parity is
// measured against this browser, this font environment and this machine — never against bytes produced
// elsewhere. The live canvas is mounted as well: it must carry the 0.3 class names and defs ids of the look,
// an export from it must carry them too with every reference resolved, a marker click must still be reported,
// and the package CSS must style the marker inside the canvas only.
import B10 from "../../docs/demo/B.1.0.bpmn";
import C40 from "../../docs/demo/C.4.0.bpmn";
import APP_DOC from "../fixtures/legend-builtin/app-doc.bpmn";
import data from "../../policy/reference-look.json";
import { createBpmnCanvas, renderDiagrams } from "../../dist/index.js";
import { renderDiagrams as renderPublished } from "bpmn-canvas-v030";

const svgs = async (render, xml, options) => (await render(xml, options)).diagrams.map((d) => ({ name: d.name ?? d.id, svg: d.svg }));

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

/** What the live modeler exports: the defs ids and every reference to them, as a consumer receives them. */
window.liveExport = async () => (await live.handle.modeler.saveSVG()).svg;

/**
 * The computed style of a marker hit area inside the canvas, and of a host element that carries the same
 * attribute outside it: the package CSS styles the marker, never a host element.
 */
window.markerStyles = () => {
  const style = (element) => {
    const computed = getComputedStyle(element);
    return { cursor: computed.cursor, pointerEvents: computed.pointerEvents };
  };
  const outside = document.createElement("div");
  outside.id = "outside-marker";
  outside.setAttribute("data-marker", "sub-process");
  outside.textContent = "outside the canvas";
  document.body.appendChild(outside);
  return {
    inside: style(document.querySelector('#live .djs-visual [data-marker="sub-process"]')),
    outside: style(outside),
  };
};

// `published` is the 0.3.0 package drawing the same files with the same options in the same document; the
// 0.3 `legend` profile is a profile id of its own, so the same `{ profile: "legend" }` names its look there.
window.runBuiltInLook = async () => ({
  base: { b10: await svgs(renderDiagrams, B10, { profile: "legend" }), c40: await svgs(renderDiagrams, C40, { profile: "legend" }) },
  font15: { b10: await svgs(renderDiagrams, B10, { profile: "legend", tokens: { fontSize: 15 } }), c40: await svgs(renderDiagrams, C40, { profile: "legend", tokens: { fontSize: 15 } }) },
  explicit: { b10: await svgs(renderDiagrams, B10, { profile: "legend", businessPolicy: explicit() }) },
  parity: { appDoc: await svgs(renderDiagrams, APP_DOC, { profile: "legend" }), published: await svgs(renderPublished, APP_DOC, { profile: "legend" }) },
  published: { b10: await svgs(renderPublished, B10, { profile: "legend" }), c40: await svgs(renderPublished, C40, { profile: "legend" }) },
});
window.__ready = true;
