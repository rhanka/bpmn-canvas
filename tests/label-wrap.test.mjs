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
import { runInBrowser } from "./browser/harness.mjs";

globalThis.DOMParser ??= new JSDOM().window.DOMParser;

const profile = "legend";
const xml = readFileSync(new URL("./fixtures/label-wrap/labels.bpmn", import.meta.url), "utf8");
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

test("label wrap on the fixture: static render and canvas share lines and widened boxes", { timeout: 120000 }, async (t) => {
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-label-wrap.mjs", import.meta.url)), "label-wrap",
    page => page.evaluate(() => window.labelWrap()), { policy, profile });
  const { rendered, editor, boxes, saved } = result;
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

test("label wrap on the fixture: the formatted export writes the fitted gateway label width", async () => {
  const widths = async (look) => {
    const options = { businessPolicy: look, profile };
    const { rootElement } = await parseDefinitions(xml, options);
    const out = new TextDecoder().decode(await exportDiagram(rootElement, "drawio", options));
    return Object.fromEntries([...out.matchAll(/value="([^"]*)" style="[^"]*labelWidth=([\d.]+);/g)].map(m => [m[1], Number(m[2])]));
  };
  assert.deepEqual(await widths(withTokens({})), { "Order received": 78, "Is the stock available?": 120, "Order confirmed": 80 });
  assert.deepEqual(await widths(policy), {
    "Order received": 78, "Is the stock available?": Math.ceil(bold("Is the stock available?")),
    Merge: Math.ceil(bold("Merge")), "Order confirmed": 80,
  });
});
