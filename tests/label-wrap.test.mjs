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

test("label wrap variants: engine weight, colour only, hyphens and a failed import", { timeout: 180000 }, async (t) => {
  const plainPolicy = withTokens({ fontFamily: "Arial" });
  const hyphenXml = xml.replace('name="Merge"', 'name="Supercalifragilistic-expialidocious"').replace('name="via web.shop"', 'name="via web-shop"');
  const colourXml = xml.replace('name="via mail"', 'name="via-a-very-long-hyphenated-branch"');
  const colourPolicy = withTokens({ fontFamily: "Arial", branchLabelText: "#123456" });
  // A one-line BPMNLabel narrower than the text: the engine wraps it at 90 px, a refit would widen it instead.
  const narrowXml = xml.replace('<dc:Bounds x="210" y="138" width="120" height="30" />', '<dc:Bounds x="220" y="150" width="60" height="14" />');
  const regularPolicy = withTokens({ fontFamily: "Arial", gatewayLabelWeight: 400, branchLabelWeight: 400 });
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
  };
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-label-wrap.mjs", import.meta.url)), "label-wrap-variants",
    page => page.evaluate(async (all) => {
      const out = {};
      for (const [key, variant] of Object.entries(all)) out[key] = await window.labelWrap(variant);
      return out;
    }, variants), { policy, profile });
  const ids = ["Start_label", "Gateway_Split_label", "Flow_Web_label", "Flow_Mail_label", "Gateway_Merge_label", "End_label"];
  const layout = (run, list = ids) => Object.fromEntries(list.map(id => [id, { lines: run.rendered[id]?.lines, at: run.rendered[id]?.at, box: run.boxes[id] }]));
  await t.test("the engine weight in the stored case behaves as an unstyled label", () => {
    assert.deepEqual(layout(result.regular), layout(result.plain));
    assert.equal(result.regular.rendered.Gateway_Merge_label.weight, "400");
    assert.ok(result.plainNarrow.rendered.Gateway_Split_label.lines.length >= 2);
    assert.deepEqual(layout(result.regularNarrow), layout(result.plainNarrow));
  });
  await t.test("a colour-only branch token keeps the engine lines and boxes", () => {
    assert.deepEqual(layout(result.colour), layout(result.plain));
    assert.deepEqual(result.colour.editor, result.colour.rendered);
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
  await t.test("a colour-only branch label wider than its engine box stays whole, in the engine box", () => {
    assert.deepEqual(result.colourHyphen.rendered.Flow_Mail_label.lines, ["via-a-very-long-hyphenated-branch"]);
    assert.deepEqual(result.colourHyphen.editor, result.colourHyphen.rendered);
    assert.deepEqual(result.colourHyphen.boxes.Flow_Mail_label, result.plainHyphen.boxes.Flow_Mail_label);
  });
  await t.test("a failed render closes the import window", () => {
    assert.ok(result.failed.importWindow.failure, "the import must fail");
    assert.equal(result.failed.importWindow.importing, false);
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
  // A one-line BPMNLabel narrower than the bold text is widened to it.
  const narrow = xml.replace('<dc:Bounds x="210" y="138" width="120" height="30" />', '<dc:Bounds x="220" y="150" width="100" height="14" />');
  assert.notEqual(narrow, xml);
  assert.deepEqual(widths(await exported(withTokens({}), narrow)), { ...plain, "Is the stock available?": 100 });
  assert.deepEqual(widths(await exported(policy, narrow)), { ...plain, "Is the stock available?": Math.ceil(bold("Is the stock available?")) });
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
