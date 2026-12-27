// 0.5.1: lines break at spaces only, never inside a word, and an external label the look draws in another weight
// or case is widened around its BPMNLabel centre instead of wrapping below its stated height.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { textWidth, wrapText, layoutProcess, parseProcesses } from "../dist/layout/index.js";
import { fitExternalLabel, defaultExternalLabelBounds } from "../dist/internal/textMetrics.js";
import { parseDefinitions, export as exportDiagram } from "../dist/io/index.js";
import { analyzeXml } from "../dist/index.js";
import { runInBrowser } from "./browser/harness.mjs";

globalThis.DOMParser ??= new JSDOM().window.DOMParser;

const profile = "legend";
const xml = readFileSync(new URL("./fixtures/label-wrap/labels.bpmn", import.meta.url), "utf8");
const collisionRecords = diagnostics => diagnostics.filter(d => d.code === "edge-label-collision");
const reference = JSON.parse(readFileSync(new URL("../policy/reference-look.json", import.meta.url), "utf8")).policy;
const lookTokens = { fontFamily: "Arial", branchLabelCase: "upper", branchLabelWeight: 700, gatewayLabelWeight: 700 };
/** The neutral reference look with the look tokens of an annotated caller policy. */
function withTokens(tokens) {
  const policy = structuredClone(reference);
  Object.assign(policy.presentation.looks.find(look => look.alias === profile).tokens, tokens);
  return policy;
}
const policy = withTokens(lookTokens);
const SIZE = 11;
const LINE = SIZE * reference.metrics.lineHeight;
const regular = line => textWidth(line, SIZE, false, reference);
const bold = line => textWidth(line, SIZE, true, reference);

// BPMNLabel bounds of the fixture.
const DI = {
  Gateway_Split_label: { x: 210, y: 138, width: 120, height: 30 },
  Flow_Web_label: { x: 297, y: 102, width: 96, height: 14 },
  Flow_Mail_label: { x: 313, y: 262, width: 64, height: 14 },
};
const MERGE = { x: 615, y: 175, width: 50, height: 50 };
const centre = b => b.x + b.width / 2;
// A one-line BPMNLabel 100 px wide: narrower than "Is the stock available?" in both weights.
const narrow100Xml = xml.replace('<dc:Bounds x="210" y="138" width="120" height="30" />', '<dc:Bounds x="220" y="150" width="100" height="14" />');

test("wrapText keeps a single word wider than the width whole", () => {
  assert.deepEqual(wrapText("Supercalifragilistic", SIZE, 20, false, reference), ["Supercalifragilistic"]);
  assert.deepEqual(wrapText("Merge", SIZE, 26, true, reference), ["Merge"]);
  assert.deepEqual(wrapText("a Supercalifragilistic b", SIZE, 30, false, reference), ["a", "Supercalifragilistic", "b"]);
});

test("wrapText breaks words with spaces at spaces only", () => {
  const width = regular("Is the stock");
  assert.deepEqual(wrapText("Is the stock available?", SIZE, width, false, reference), ["Is the stock", "available?"]);
  assert.deepEqual(wrapText("VIA WEB.SHOP", SIZE, bold("VIA"), true, reference), ["VIA", "WEB.SHOP"]);
  assert.deepEqual(wrapText("one  two\tthree", SIZE, 1000, false, reference), ["one two three"]);
  // Narrow width: every line is made of whole words, in order.
  const text = "Is the stock available? Check the order";
  const lines = wrapText(text, SIZE, 40, true, reference);
  assert.ok(lines.length > 1);
  assert.equal(lines.join(" "), text);
  const words = new Set(text.split(" "));
  for (const line of lines) for (const word of line.split(" ")) assert.ok(words.has(word), line);
});

test("wrapText keeps explicit newlines", () => {
  assert.deepEqual(wrapText("a b\nc", SIZE, 1000, false, reference), ["a b", "c"]);
  assert.deepEqual(wrapText("first\n\nthird", SIZE, 1000, false, reference), ["first", "", "third"]);
  assert.deepEqual(wrapText("", SIZE, 10, false, reference), [""]);
  assert.deepEqual(wrapText("Supercalifragilistic\nb", SIZE, 10, false, reference), ["Supercalifragilistic", "b"]);
});

test("fitExternalLabel widens a stated label around its centre and keeps its top", () => {
  const stated = { x: 313, y: 262, width: 64, height: 14 };
  const text = "VIA A MUCH LONGER BRANCH";
  const { lines, bounds } = fitExternalLabel(text, stated, true, bold, LINE);
  assert.deepEqual(lines, [text]);
  assert.equal(bounds.y, stated.y);
  assert.equal(bounds.height, Math.ceil(LINE));
  assert.equal(bounds.width, Math.ceil(bold(text)));
  assert.ok(Math.abs(centre(bounds) - centre(stated)) <= 0.5, JSON.stringify(bounds));
  // Two stated lines: the text breaks at spaces within them instead of widening.
  const two = fitExternalLabel("Is the stock available today?", { x: 210, y: 138, width: 90, height: 30 }, true, bold, LINE);
  assert.deepEqual(two.lines, ["Is the stock", "available today?"]);
  assert.equal(two.bounds.height, Math.ceil(2 * LINE));
  // The height grows only when a break is still needed: explicit lines beyond the stated height.
  const broken = fitExternalLabel("FIRST LINE\nSECOND", stated, true, bold, LINE);
  assert.deepEqual(broken.lines, ["FIRST LINE", "SECOND"]);
  assert.equal(broken.bounds.height, Math.ceil(2 * LINE));
});

test("fitExternalLabel without a BPMNLabel is at least as wide as the longest word", () => {
  const word = "Supercalifragilisticexpialidocious";
  const { lines, bounds } = fitExternalLabel(`A ${word}`, defaultExternalLabelBounds(MERGE), false, bold, LINE);
  assert.deepEqual(lines, ["A", word]);
  assert.ok(bounds.width >= bold(word));
  assert.ok(Math.abs(centre(bounds) - centre(MERGE)) <= 0.5);
  assert.equal(bounds.y, MERGE.y + MERGE.height);
});

test("fitExternalLabel finds the narrowest fitting width by bisection, measuring each line once", () => {
  const texts = [
    "Is the stock available today for the customer?", "a bb ccc dddd eeeee ffffff ggggggg hhhhhhhh",
    "VIA A MUCH LONGER BRANCH\nAND A SECOND LINE OF TEXT", "one two three four five six seven eight nine ten",
  ];
  for (const text of texts) for (const height of [14, 20, 30]) for (const w of [40, 64, 90, 120]) {
    const stated = { x: 0, y: 0, width: w, height };
    const calls = new Map();
    const counted = line => { calls.set(line, (calls.get(line) ?? 0) + 1); return bold(line); };
    const fitted = fitExternalLabel(text, stated, true, counted, LINE);
    for (const [line, n] of calls) assert.equal(n, 1, line);
    // Reference: the linear scan over every run of consecutive words.
    const room = Math.max(1, Math.floor(height / LINE + 1e-9), text.split("\n").length);
    const start = Math.max(w, 90);
    let expected = wrapText(text, SIZE, start, true, reference);
    if (expected.length > room) {
      const widths = [];
      for (const para of text.split("\n")) {
        const words = para.split(" ");
        for (let i = 0; i < words.length; i += 1) for (let j = i + 1; j <= words.length; j += 1) widths.push(bold(words.slice(i, j).join(" ")));
      }
      const first = widths.filter(x => x > start).sort((a, b) => a - b).find(x => wrapText(text, SIZE, x, true, reference).length <= room);
      expected = wrapText(text, SIZE, first, true, reference);
    }
    assert.deepEqual(fitted.lines, expected, `${text} ${w}x${height}`);
  }
});

test("label wrap on the fixture: static render and canvas share lines and widened boxes", { timeout: 120000 }, async (t) => {
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-label-wrap.mjs", import.meta.url)), "label-wrap",
    page => page.evaluate(() => window.labelWrap()), { policy, profile });
  const { rendered, editor, boxes, saved } = result;
  await t.test("import reports the same collision in render, stored diagnostics and the callback", async () => {
    const { diagnostics, lossy } = await analyzeXml(xml);
    assert.deepEqual(diagnostics.map(d => d.code), ["edge-label-collision"]);
    for (const records of [result.diagnostics, result.canvasDiagnostics, result.emittedDiagnostics]) {
      assert.deepEqual(collisionRecords(records), diagnostics);
    }
    assert.equal(lossy, false);
    assert.equal(result.readOnly, false);
  });
  await t.test("lines", () => {
    assert.deepEqual(rendered.Gateway_Merge_label.lines, ["Merge"]);
    assert.deepEqual(rendered.Flow_Web_label.lines, ["VIA WEB.SHOP"]);
    assert.deepEqual(rendered.Flow_Mail_label.lines, ["VIA MAIL"]);
    assert.deepEqual(rendered.Gateway_Split_label.lines, ["Is the stock available?"]);
    for (const id of ["Gateway_Merge_label", "Flow_Web_label", "Flow_Mail_label", "Gateway_Split_label"]) assert.equal(rendered[id].weight, "700", id);
    // Labels the look does not restyle keep the engine output.
    assert.deepEqual(rendered.Start_label, { lines: ["Order received"], weight: "normal", at: [134, 225] });
    assert.deepEqual(rendered.End_label, { lines: ["Order confirmed"], weight: "normal", at: [730, 225] });
  });
  await t.test("canvas and static render agree", () => assert.deepEqual(editor, rendered));
  await t.test("each box is fitted to the measured text, centred on the BPMNLabel centre, with its top", () => {
    const texts = { Gateway_Split_label: "Is the stock available?", Flow_Web_label: "VIA WEB.SHOP", Flow_Mail_label: "VIA MAIL" };
    for (const [id, di] of Object.entries(DI)) {
      const box = boxes[id];
      assert.ok(Math.abs(centre(box) - centre(di)) <= 0.5, `${id} ${JSON.stringify(box)}`);
      assert.equal(box.y, di.y, id);
      assert.equal(box.width, Math.ceil(bold(texts[id])), id);
      assert.equal(box.height, 14, id);
      assert.deepEqual(rendered[id].at, [box.x, box.y], id);
    }
    // Wider than the 0.5.0 box, which the engine measured in the regular weight and the stored case.
    assert.ok(boxes.Flow_Web_label.width > Math.ceil(regular("via web.shop")));
    assert.ok(boxes.Flow_Mail_label.width > Math.ceil(regular("via mail")));
    const merge = boxes.Gateway_Merge_label;
    assert.ok(merge.width >= bold("Merge"));
    assert.ok(Math.abs(centre(merge) - centre(MERGE)) <= 0.5, JSON.stringify(merge));
    assert.equal(merge.y, MERGE.y + MERGE.height);
  });
  await t.test("branch labels stay clear of their horizontal flow segment", () => {
    assert.ok(boxes.Flow_Web_label.y + boxes.Flow_Web_label.height <= 120);
    assert.ok(boxes.Flow_Mail_label.y + boxes.Flow_Mail_label.height <= 280);
    assert.ok(boxes.Gateway_Split_label.y + boxes.Gateway_Split_label.height <= 175);
  });
  await t.test("the refit is display only: the saved BPMNLabel bounds are unchanged", () => {
    assert.match(saved, /<dc:Bounds x="297" y="102" width="96" height="14" \/>/);
    assert.match(saved, /<dc:Bounds x="313" y="262" width="64" height="14" \/>/);
    assert.match(saved, /<dc:Bounds x="210" y="138" width="120" height="30" \/>/);
  });
  await t.test("import preserves the XML bytes and saved waypoints", () => {
    assert.equal(result.sameBytes, true);
    const waypoints = text => [...text.matchAll(/<di:waypoint x="([^"]+)" y="([^"]+)"\s*\/>/g)]
      .map(([, x, y]) => [Number(x), Number(y)]);
    assert.equal(waypoints(xml).length, 16);
    assert.deepEqual(waypoints(saved), waypoints(xml));
  });
});

test("stored collisions follow the imported revision in the plain look", { timeout: 120000 }, async () => {
  const clearXml = xml.replace('x="210" y="138" width="120" height="30"', 'x="60" y="138" width="120" height="30"');
  const commentedXml = xml.replace("<bpmn:process", "<!-- review note --><bpmn:process");
  const { diagnostics } = await analyzeXml(xml);
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-label-wrap.mjs", import.meta.url)), "label-collision-updates",
    page => page.evaluate(([clear, commented]) => window.labelCollisionUpdates(clear, commented), [clearXml, commentedXml]), { policy, profile });

  assert.match(result.svg, /<svg\b/);
  assert.deepEqual(collisionRecords(result.diagnostics), diagnostics);
  for (const state of [result.initial, result.layout, result.lossy]) {
    assert.deepEqual(collisionRecords(state.stored), diagnostics);
    assert.deepEqual(collisionRecords(state.emitted), diagnostics);
  }
  assert.deepEqual(result.echoResult, { applied: false, reason: "echo" });
  assert.deepEqual(collisionRecords(result.echo.stored), diagnostics);
  assert.deepEqual(collisionRecords(result.echo.emitted), []);
  assert.deepEqual(result.clearResult, { applied: true });
  assert.deepEqual(collisionRecords(result.clear.stored), []);
  assert.deepEqual(collisionRecords(result.clear.emitted), []);
  assert.deepEqual(result.layoutResult, { applied: true });
  assert.ok(!result.layout.stored.some(d => d.code === "load-layout-failed"));
  assert.equal(result.echo.layoutRuns, 0);
  assert.equal(result.layout.layoutRuns, 1);
  for (const state of [result.initial, result.echo, result.clear, result.layout]) assert.equal(state.readOnly, false);

  assert.deepEqual(result.lossyResult, { applied: true });
  assert.equal((await analyzeXml(commentedXml)).lossy, true);
  assert.equal(result.lossy.readOnly, true);
  assert.equal(result.lossy.reason, "lossy");
  assert.ok(result.lossy.stored.some(d => d.code === "comments-present" && d.destructive));
  assert.ok(result.lossy.emitted.some(d => d.code === "read-only-lossy"));
});

test("label wrap variants: engine weight, colour only, hyphens and a failed import", { timeout: 240000 }, async (t) => {
  const plainPolicy = withTokens({ fontFamily: "Arial" });
  const hyphenXml = xml.replace('name="Merge"', 'name="Supercalifragilistic-expialidocious"').replace('name="via web.shop"', 'name="via web-shop"');
  const colourXml = xml.replace('name="via mail"', 'name="via-a-very-long-hyphenated-branch"');
  const colourPolicy = withTokens({ fontFamily: "Arial", branchLabelText: "#123456" });
  // A one-line BPMNLabel narrower than the text: the engine wraps it at 90 px, a refit would widen it instead.
  const narrowXml = xml.replace('<dc:Bounds x="210" y="138" width="120" height="30" />', '<dc:Bounds x="220" y="150" width="60" height="14" />');
  const regularPolicy = withTokens({ fontFamily: "Arial", gatewayLabelWeight: 400, branchLabelWeight: 400 });
  // Words the engine breaks: a hyphenated word wider than 90 px, a hyphen in a short label, and a word wider than
  // its box without a hyphen (the engine cuts it).
  const wordsXml = xml.replace('name="Merge"', 'name="Supercalifragilistic-expialidocious"').replace('name="via web.shop"', 'name="via web-shop"')
    .replace('name="via mail"', 'name="viasupercalifragilisticexpialidocious"');
  const mediumPolicy = withTokens({ fontFamily: "Arial", gatewayLabelWeight: 500 });
  // A look that sets only the label colour, and one that sets both colours: no label is restyled in weight or case.
  const labelPolicy = withTokens({ fontFamily: "Arial", labelText: "#654321" });
  const bothPolicy = withTokens({ fontFamily: "Arial", labelText: "#654321", branchLabelText: "#123456" });
  // The document tints the gateway label: that colour wins over the look, as in 0.5.0.
  const tintedXml = xml.replace(' xmlns:di="http://www.omg.org/spec/DD/20100524/DI"',
    ' xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:color="http://www.omg.org/spec/BPMN/non-normative/color/1.0"')
    .replace('<bpmndi:BPMNLabel>\n          <dc:Bounds x="210" y="138"', '<bpmndi:BPMNLabel color:color="#aa0000">\n          <dc:Bounds x="210" y="138"');
  const variants = {
    plain: { policy: plainPolicy },
    regular: { policy: regularPolicy },
    plainNarrow: { policy: plainPolicy, xml: narrowXml },
    regularNarrow: { policy: regularPolicy, xml: narrowXml },
    colour: { policy: colourPolicy },
    hyphen: { policy, xml: hyphenXml },
    colourHyphen: { policy: colourPolicy, xml: colourXml },
    plainHyphen: { policy: plainPolicy, xml: colourXml },
    failed: { failImport: true },
    failedDefinitions: { failDefinitions: true },
    plainWords: { policy: plainPolicy, xml: wordsXml },
    regularWords: { policy: regularPolicy, xml: wordsXml },
    colourWords: { policy: colourPolicy, xml: wordsXml },
    mediumNarrow: { policy: mediumPolicy, xml: narrow100Xml },
    label: { policy: labelPolicy },
    labelWords: { policy: labelPolicy, xml: wordsXml },
    both: { policy: bothPolicy },
    regularTinted: { policy: regularPolicy, xml: tintedXml },
    plainTinted: { policy: plainPolicy, xml: tintedXml },
    stale: { staleMicrotask: true },
  };
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-label-wrap.mjs", import.meta.url)), "label-wrap-variants",
    page => page.evaluate(async (all) => {
      const out = {};
      for (const [key, variant] of Object.entries(all)) out[key] = await window.labelWrap(variant);
      return out;
    }, variants), { policy, profile });
  const ids = ["Start_label", "Gateway_Split_label", "Flow_Web_label", "Flow_Mail_label", "Gateway_Merge_label", "End_label"];
  const layout = (run, list = ids) => Object.fromEntries(list.map(id => [id, { lines: run.rendered[id]?.lines, at: run.rendered[id]?.at, box: run.boxes[id] }]));
  const branches = ["Flow_Web_label", "Flow_Mail_label"];
  // The engine breaks each of these words: the parity checks below compare broken lines, not only clean ones.
  await t.test("the engine breaks the hyphenated and over-long words of the unstyled run", () => {
    assert.ok(result.plainWords.rendered.Gateway_Merge_label.lines.length >= 2, JSON.stringify(result.plainWords.rendered.Gateway_Merge_label));
    assert.ok(result.plainWords.rendered.Flow_Mail_label.lines.length >= 2, JSON.stringify(result.plainWords.rendered.Flow_Mail_label));
    assert.ok(result.plainHyphen.rendered.Flow_Mail_label.lines.length >= 2, JSON.stringify(result.plainHyphen.rendered.Flow_Mail_label));
  });
  // The reference look sets `labelText`; it is the 0.5.0 fill of every label the look does not tint otherwise.
  const lookLabel = reference.presentation.looks.find(look => look.alias === profile).tokens.labelText;
  assert.equal(lookLabel, "#22242a");
  const restyled = ["Gateway_Split_label", "Flow_Web_label", "Flow_Mail_label", "Gateway_Merge_label"];
  await t.test("the engine weight in the stored case keeps the 0.5.0 output: engine lines and boxes, look colour", () => {
    for (const [regular, plain] of [["regular", "plain"], ["regularNarrow", "plainNarrow"], ["regularWords", "plainWords"]]) {
      assert.deepEqual(layout(result[regular]), layout(result[plain]), regular);
      assert.deepEqual(result[regular].boxes, result[plain].boxes, regular);
      assert.deepEqual(result[regular].editor, result[regular].rendered, regular);
      // 0.5.0 paints these labels with the engine call and the look weight, in the `labelText` colour.
      for (const id of restyled) assert.equal(result[regular].rendered[id].weight, "400", `${regular} ${id}`);
      for (const id of ["Start_label", "End_label"]) assert.equal(result[regular].rendered[id].weight, "normal", `${regular} ${id}`);
      for (const id of ids) assert.equal(result[regular].fills[id], "rgb(34, 36, 42)", `${regular} ${id}`);
    }
    assert.ok(result.plainNarrow.rendered.Gateway_Split_label.lines.length >= 2);
  });
  await t.test("a look with only labelText, or with both label colours, tints every label as 0.5.0", () => {
    assert.deepEqual(layout(result.label), layout(result.plain));
    assert.deepEqual(layout(result.labelWords), layout(result.plainWords));
    assert.deepEqual(layout(result.both), layout(result.plain));
    for (const run of [result.label, result.labelWords, result.both]) assert.deepEqual(run.editor, run.rendered);
    for (const id of ids) {
      assert.equal(result.label.fills[id], "rgb(101, 67, 33)", id);
      assert.equal(result.labelWords.fills[id], "rgb(101, 67, 33)", id);
      assert.equal(result.both.fills[id], branches.includes(id) ? "rgb(18, 52, 86)" : "rgb(101, 67, 33)", id);
    }
  });
  await t.test("a label the document tints keeps its colour and the engine lines and boxes", () => {
    assert.notEqual(result.regularTinted.saved, result.regular.saved);
    for (const run of [result.regularTinted, result.plainTinted]) {
      assert.equal(run.fills.Gateway_Split_label, "rgb(170, 0, 0)");
      assert.deepEqual(layout(run), layout(result.plain));
      assert.deepEqual(run.editor, run.rendered);
    }
    assert.equal(result.regularTinted.rendered.Gateway_Split_label.weight, "400");
  });
  await t.test("the import-window microtask of an earlier import does not close a later one", () => {
    assert.deepEqual(result.stale.importWindow, { during: true, after: false });
  });
  await t.test("a colour-only branch token keeps the engine lines and boxes, broken words included", () => {
    assert.deepEqual(layout(result.colour), layout(result.plain));
    assert.deepEqual(result.colour.editor, result.colour.rendered);
    assert.deepEqual(layout(result.colourWords), layout(result.plainWords));
    assert.deepEqual(layout(result.colourHyphen), layout(result.plainHyphen));
    for (const run of [result.colour, result.colourWords, result.colourHyphen]) {
      for (const id of branches) assert.equal(run.fills[id], "rgb(18, 52, 86)", id);
      assert.deepEqual(run.editor, run.rendered);
    }
  });
  await t.test("a gateway weight between regular and bold refits with the regular measure, as the export", () => {
    const text = "Is the stock available?";
    assert.ok(regular(text) > 100);
    assert.equal(result.mediumNarrow.boxes.Gateway_Split_label.width, Math.ceil(regular(text)));
    assert.deepEqual(result.mediumNarrow.rendered.Gateway_Split_label.lines, [text]);
  });
  await t.test("a restyled label is never broken at a hyphen", () => {
    const word = "Supercalifragilistic-expialidocious";
    assert.deepEqual(result.hyphen.rendered.Gateway_Merge_label.lines, [word]);
    assert.deepEqual(result.hyphen.rendered.Flow_Web_label.lines, ["VIA WEB-SHOP"]);
    assert.deepEqual(result.hyphen.editor, result.hyphen.rendered);
    const merge = result.hyphen.boxes.Gateway_Merge_label;
    assert.equal(merge.width, Math.ceil(bold(word)));
    assert.ok(Math.abs(centre(merge) - centre(MERGE)) <= 0.5, JSON.stringify(merge));
  });
  await t.test("a failed render closes the import window, through importXML and importDefinitions", () => {
    for (const run of [result.failed, result.failedDefinitions]) {
      assert.match(run.importWindow.failure ?? "", /no diagram to display/);
      assert.equal(run.importWindow.importing, false);
    }
  });
});

test("label wrap on the fixture: the layout measures branch and gateway labels in the look weight and case", async () => {
  const run = async (tokens) => {
    const look = withTokens(tokens);
    const presentation = { profile };
    const [{ proc }] = parseProcesses(xml, look, presentation);
    return layoutProcess(proc, presentation, look);
  };
  const plain = await run({});
  const styled = await run(lookTokens);
  const flows = styled.connections.map(c => c.id ?? `${c.source}->${c.target}`);
  const at = (layout, id) => layout.edgeLabels[layout.connections.findIndex(c => c.id === id)];
  assert.ok(flows.includes("Flow_Web"));
  assert.equal(at(plain, "Flow_Web").w, Math.ceil(regular("via web.shop") + 4));
  assert.equal(at(styled, "Flow_Web").w, Math.ceil(bold("VIA WEB.SHOP") + 4));
  assert.equal(at(styled, "Flow_Mail").w, Math.ceil(bold("VIA MAIL") + 4));
  assert.equal(at(styled, "Flow_Web").h, at(plain, "Flow_Web").h);
  assert.equal(styled.labels.Gateway_Merge.w, Math.ceil(bold("Merge") + 4));
  assert.equal(plain.labels.Gateway_Merge.w, Math.ceil(regular("Merge") + 4));
  assert.equal(styled.labels.Start.w, plain.labels.Start.w);
  // Centred on the node, as before.
  const node = styled.nodes.Gateway_Merge;
  assert.ok(Math.abs(styled.labels.Gateway_Merge.x + styled.labels.Gateway_Merge.w / 2 - (node.x + node.w / 2)) <= 1);
});

test("label wrap on the fixture: the formatted export widens only a gateway BPMNLabel too narrow for its bold text", async () => {
  const exported = async (look, source = xml) => {
    const options = { businessPolicy: look, profile };
    const { rootElement } = await parseDefinitions(source, options);
    return new TextDecoder().decode(await exportDiagram(rootElement, "drawio", options));
  };
  const widths = out => Object.fromEntries([...out.matchAll(/value="([^"]*)" style="[^"]*labelWidth=([\d.]+);/g)].map(m => [m[1], Number(m[2])]));
  const plain = { "Order received": 78, "Is the stock available?": 120, "Order confirmed": 80 };
  assert.deepEqual(widths(await exported(withTokens({}))), plain);
  // The stated 120 px box holds the bold text (about 117 px), and draw.io does not wrap a label without a label
  // width: the restyled export keeps the unstyled widths, so labels that already fit keep their output.
  assert.ok(bold("Is the stock available?") <= 120);
  assert.deepEqual(widths(await exported(policy)), plain);
  assert.deepEqual(widths(await exported(withTokens({ gatewayLabelWeight: 400 }))), plain);
  // A one-line BPMNLabel narrower than the text is widened to it, in the weight the drawing measures.
  const narrow = narrow100Xml;
  const text = "Is the stock available?";
  assert.notEqual(narrow, xml);
  assert.deepEqual(widths(await exported(withTokens({}), narrow)), { ...plain, [text]: 100 });
  assert.deepEqual(widths(await exported(policy, narrow)), { ...plain, [text]: Math.ceil(bold(text)) });
  assert.deepEqual(widths(await exported(withTokens({ gatewayLabelWeight: 500 }), narrow)), { ...plain, [text]: Math.ceil(regular(text)) });
  assert.deepEqual(widths(await exported(withTokens({ gatewayLabelWeight: 400 }), narrow)), { ...plain, [text]: 100 });
});

test("label wrap on the fixture: the formatted export keeps a gateway BPMNLabel that already holds the text", async () => {
  const exported = async (look, source) => {
    const options = { businessPolicy: look, profile };
    const { rootElement } = await parseDefinitions(source, options);
    return new TextDecoder().decode(await exportDiagram(rootElement, "drawio", options));
  };
  const widthOf = (out, name) => Number(out.match(new RegExp(`value="${name.replace(/[?.]/g, "\\$&")}" style="[^"]*labelWidth=([\\d.]+);`))?.[1]);
  const text = "Is the stock available?";
  // A 60 px BPMNLabel three lines high: below the 90 px wrap width of the drawing, but the text holds in it at 60 px,
  // in bold as in regular, so it is exported as stored for any weight.
  const height = Math.ceil(3 * LINE);
  const tall = xml.replace('<dc:Bounds x="210" y="138" width="120" height="30" />', `<dc:Bounds x="240" y="138" width="60" height="${height}" />`);
  for (const measure of [bold, regular]) {
    const lines = wrapText(text, SIZE, 60, measure === bold, reference);
    assert.ok(lines.length <= 3 && lines.every(line => measure(line) <= 60), JSON.stringify(lines));
  }
  // Without the check, the bold fit wraps at 90 px on fewer lines and exports a box wider than 60.
  assert.ok(fitExternalLabel(text, { x: 240, y: 138, width: 60, height }, true, bold, LINE).bounds.width > 60);
  for (const tokens of [{}, { gatewayLabelWeight: 700 }, { gatewayLabelWeight: 500 }, { gatewayLabelWeight: 400 }]) {
    assert.equal(widthOf(await exported(withTokens(tokens), tall), text), 60, JSON.stringify(tokens));
  }
  // A word wider than the stated width does not fit it, even within the stated lines: the box widens to that word.
  const word = "Supercalifragilisticexpialidocious";
  const long = tall.replace(`name="${text}"`, `name="${word}"`);
  assert.notEqual(long, tall);
  assert.equal(widthOf(await exported(withTokens({ gatewayLabelWeight: 700 }), long), word), Math.ceil(bold(word)));
  assert.equal(widthOf(await exported(withTokens({ gatewayLabelWeight: 500 }), long), word), Math.ceil(regular(word)));
  assert.equal(widthOf(await exported(withTokens({}), long), word), 60);
});

test("label wrap on the fixture: the formatted export writes branch edge labels as values without geometry", async () => {
  const options = { businessPolicy: policy, profile };
  const { rootElement } = await parseDefinitions(xml, options);
  const out = new TextDecoder().decode(await exportDiagram(rootElement, "drawio", options));
  for (const name of ["via web.shop", "via mail"]) {
    const cell = out.match(new RegExp(`<mxCell [^>]*value="${name}"[^>]*>([\\s\\S]*?)</mxCell>`));
    assert.ok(cell, name);
    // An edge label has no label width, no wrap style and no label geometry: draw.io lays it out on one line.
    assert.match(cell[0], /edge="1"/);
    assert.doesNotMatch(cell[0], /labelWidth|whiteSpace=wrap/);
    assert.doesNotMatch(cell[1], /width=|as="offset"/);
  }
});

test("label wrap on the fixture: the formatted export counts explicit lines in the stated height", async () => {
  const exported = async (look, source) => {
    const options = { businessPolicy: look, profile };
    const { rootElement } = await parseDefinitions(source, options);
    return new TextDecoder().decode(await exportDiagram(rootElement, "drawio", options));
  };
  const widthOf = out => Number(out.match(/value="First[^"]*Second words here" style="[^"]*labelWidth=([\d.]+);/)?.[1]);
  const named = xml.replace('name="Is the stock available?"', 'name="First&#10;Second words here"');
  const box = (w, h) => named.replace('<dc:Bounds x="210" y="138" width="120" height="30" />', `<dc:Bounds x="210" y="138" width="${w}" height="${h}" />`);
  assert.notEqual(named, xml);
  const look = withTokens({ gatewayLabelWeight: 700 });
  // One line high, but two explicit lines that each hold in 120 px: exported as stored.
  assert.ok(bold("Second words here") <= 120);
  assert.equal(widthOf(await exported(look, box(120, 14))), 120);
  // At 60 px the second explicit line needs a break: the box widens to that line, not to the 90 px wrap width.
  assert.ok(bold("Second words here") > 60);
  assert.equal(widthOf(await exported(look, box(60, 14))), Math.ceil(bold("Second words here")));
  const fitted = fitExternalLabel("First\nSecond words here", { x: 210, y: 138, width: 60, height: 14 }, true, bold, LINE);
  assert.deepEqual(fitted.lines, ["First", "Second words here"]);
  assert.equal(fitted.bounds.width, Math.ceil(bold("Second words here")));
});
