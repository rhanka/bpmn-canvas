// Text-size options: enlarging the BPMN text of the static render and of the interactive canvas.
//
// (a) without a text option every output stays byte-identical to the code before the option existed: the
//     hashes below are the SVGs and the layout of that code. bpmn-js draws marker ids with a random prefix,
//     so ids are dropped before hashing and nothing else is.
// (b) defaultStyle 15 / externalStyle 14: the task text is drawn at 15 px, the external labels (event,
//     gateway, sequence flow, data object) at 14 px, the lane and pool titles at 17 px. The flat drawing of
//     the recolour look takes the same default size for the text it writes itself.
// (c) every drawn external label stays inside the bounds computed at import, which are the bounds of the
//     external style (a single-line label is 1.2 x fontSize high, rounded up: 17 px at 14 px).
// (d) tokens.fontSize derives the two styles, and an explicit textRenderer wins field by field: the external
//     size stays the one the look-token size derives unless the caller names it.
// (e) the same checks on the interactive canvas.
// (f) a profile switch keeps the resolved sizes, and the tokens it is given feed the derivation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runInBrowser as runPage } from "./browser/harness.mjs";
import { fixtureOptions, fixturePolicy } from "./helpers/injected-policy.mjs";

const runInBrowser = (entry, name, fn) => runPage(entry, name, fn, fixtureOptions);
const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(root + path, "utf8");
const sha = (text) => createHash("sha256").update(text).digest("hex");

const POOL = read("tests/fixtures/io/pool-lanes.bpmn");
const R1 = read("tests/fixtures/ui/R1.bpmn");

/** The saved SVG without what changes from one run to the next: the ids bpmn-js generates. */
const stable = (svg) => svg.replace(/ id="[^"]*"/g, "").replace(/marker-[a-z0-9]+/g, "marker-X").replace(/url\(["']?#[^)"']+["']?\)/g, "url(#X)");

/** The SVGs and the layout of the code before the text option existed. */
const BASELINE = {
  "pool:plain": "65ff43c8aaa167d31f08987fcd0bcad8a86d41e0c8bad71c2f5b42b08e0b2381",
  "pool:look-annotated": "c0b1de36ac599e8bdd80646c0c4b41dac53ffa755217320527302e9723e3f022",
  "pool:look-recolor": "65ff43c8aaa167d31f08987fcd0bcad8a86d41e0c8bad71c2f5b42b08e0b2381",
  "r1:plain": "1a72b0e711d2bed8d2645cbb95425093a1df7ad2672ddfc3549c718ebc5f3564",
  "r1:look-annotated": "4802eab8adc39482b3b0ef0f32b7344045af0ea4a526cddd45e6692f5f07987b",
  "r1:look-recolor": "1a72b0e711d2bed8d2645cbb95425093a1df7ad2672ddfc3549c718ebc5f3564",
  "pool:look-recolor-flat": "9f04a440ee4355194cbb40288e089e1e09a2d45e21e158f95ae88bb1e7b6317e",
  "r1:look-recolor-flat": "a628005012af51419f3789ae24c5b39455657624d6c9af73fe5f617db31caf06",
  "editor:plain": "7f1a2d70bbfe1cf4da4f3e1d92f5bc15ce706f9b914fa292b6a494262d3e85ad",
  "editor:look-annotated": "24923c4332d48f9280dc7d916fee6eddc1fa8559187511564ad304f5b9efa0b1",
};
const LAYOUT_SHA = "9db860bf6ad84cb6ef5bce22ece4a0d6715ef12df399b3be34838007b9f80526";

/** The caller values of the brief: they are test inputs, not package defaults. */
const BIG = { textRenderer: { defaultStyle: { fontSize: 15 }, externalStyle: { fontSize: 14 } } };
const FROM_TOKENS = { tokens: { fontSize: 16 } };
const OVERRIDDEN = { tokens: { fontSize: 16 }, textRenderer: { defaultStyle: { fontSize: 15 } } };
const FIELD_BY_FIELD = { tokens: { fontSize: 16 }, textRenderer: { externalStyle: { fontSize: 13 } } };
const ANNOTATED_BIG = { profile: "look-annotated", ...BIG };
/** The flat drawing is the recolour look with the drawing selector of the fixture policy. */
const FLAT = { profile: "look-recolor", profileOptions: { drawing: "drawing-flat" } };
const FLAT_BIG = { ...FLAT, ...BIG };
/** A canvas that keeps the text size it was created with across a profile switch. */
const KEEPS_SIZE = { textRenderer: { defaultStyle: { fontSize: 15 } } };

/** Element ids of the fixture: a task, the four external labels, the annotation, the two lanes and the pool. */
const TASK = "Fill";
const EXTERNAL = ["Start_label", "Gate_label", "F2_label", "Data_label"];
const ANNOTATION = "App";
const TITLES = ["Pool", "LaneA", "LaneB"];

globalThis.DOMParser = new JSDOM().window.DOMParser;
const { layoutProcess, parseProcesses } = await import("../dist/layout/index.js");
const { normalize } = await import("../dist/internal/processModel.js");

const sizes = (facts, id) => (facts[id] ?? []).map((text) => text.fontSize);
const textOf = (facts, id) => (facts[id] ?? []).map((text) => text.text).join(" | ");
const only = (facts, id) => {
  const list = facts[id] ?? [];
  assert.equal(list.length, 1, `${id}: exactly one text drawn`);
  return list[0];
};

/** A single text box of an element stays inside a box of the given size (0.5 px of slack). */
const inside = (box, width, height) => box.x >= -0.5 && box.y >= -0.5 && box.x + box.width <= width + 0.5 && box.y + box.height <= height + 0.5;

async function measure() {
  const entry = root + "tests/browser/page-text-size.mjs";
  const { result: o, consoleLines } = await runInBrowser(entry, "text-size", async (page) => {
    const run = (fn, arg) => page.evaluate(fn, arg);
    const out = { render: {}, editor: {}, canvas: {}, switch: {} };
    for (const [name, xml] of [["pool", POOL], ["r1", R1]]) {
      for (const [look, options] of [["plain", {}], ["look-annotated", { profile: "look-annotated" }], ["look-recolor", { profile: "look-recolor" }], ["look-recolor-flat", FLAT]]) {
        const rendered = await run(([x, op]) => window.tso.render(x, op), [xml, options]);
        out.render[`${name}:${look}`] = rendered;
      }
    }
    for (const [look, options] of [["plain", {}], ["look-annotated", { profile: "look-annotated" }]]) {
      const mounted = await run(([x, op]) => window.tso.mount(x, op), [POOL, options]);
      const exported = await run((id) => window.tso.export(id), mounted.id);
      out.editor[look] = exported;
      await run((id) => window.tso.destroy(id), mounted.id);
    }
    for (const [key, options] of [["plain", {}], ["big", BIG], ["tokens", FROM_TOKENS], ["overridden", OVERRIDDEN], ["fieldByField", FIELD_BY_FIELD], ["annotated", ANNOTATED_BIG], ["flat", FLAT_BIG], ["flatPlain", FLAT]]) {
      const rendered = await run(([x, op]) => window.tso.render(x, op), [POOL, options]);
      const mounted = await run(([x, op]) => window.tso.mount(x, op), [POOL, options]);
      const facts = await run((id) => window.tso.facts(id), mounted.id);
      out.canvas[key] = { rendered, mounted: facts };
      await run((id) => window.tso.destroy(id), mounted.id);
    }
    // A profile switch: the canvas keeps the text size it was created with, and the tokens the switch is given
    // feed the derivation of a canvas created without any.
    for (const [key, options, profile, tokens] of [
      ["keepsSize", KEEPS_SIZE, "look-plain", undefined],
      ["keepsSizeAnnotated", KEEPS_SIZE, "look-annotated", undefined],
      ["switchTokens", {}, "look-plain", { fontSize: 16 }],
      ["switchDropsTokens", { tokens: { fontSize: 16 } }, "look-plain", undefined],
    ]) {
      const mounted = await run(([x, op]) => window.tso.mount(x, op), [POOL, options]);
      await run(([id, look, tk]) => window.tso.setProfile(id, look, tk), [mounted.id, profile, tokens]);
      out.switch[key] = await run((id) => window.tso.facts(id), mounted.id);
      await run((id) => window.tso.destroy(id), mounted.id);
    }
    return out;
  });
  return { measured: o, consoleLines };
}

test("text-size options", { timeout: 300000 }, async (t) => {
  const { measured, consoleLines } = await measure();
  const factsOf = (key) => measured.render[key].diagrams[0].facts;

  await t.test("(a) without a text option every output is byte-identical to the code before the option", async (t2) => {
    for (const [key, expected] of Object.entries(BASELINE)) {
      if (key.startsWith("editor:")) {
        await t2.test(`${key}: editor SVG`, () => assert.equal(sha(stable(measured.editor[key.slice("editor:".length)].svg)), expected));
        continue;
      }
      await t2.test(`${key}: static SVG`, () => assert.equal(sha(stable(measured.render[key].diagrams[0].svg)), expected));
    }
    await t2.test("layout", async () => {
      const proc = parseProcesses(POOL)[0].proc;
      assert.equal(sha(JSON.stringify(await layoutProcess(normalize(proc), undefined, fixturePolicy))), LAYOUT_SHA);
    });
    await t2.test("the document of an untouched canvas is the input bytes", () => assert.equal(measured.editor.plain.xml, POOL));
    await t2.test("the render reports no diagnostic", () => assert.deepEqual(measured.render["pool:plain"].diagnostics, []));
  });

  await t.test("(b) the static render draws the enlarged text and the titles two points above it", async (t2) => {
    const facts = factsOf("pool:plain");
    await t2.test("the option is not needed to draw the plain document", () => assert.deepEqual(sizes(facts, TASK), [12]));
    const big = measured.canvas.big.rendered.diagrams[0].facts;
    await t2.test("task text at defaultStyle.fontSize", () => {
      assert.deepEqual(sizes(big, TASK), [15]);
      assert.equal(textOf(big, TASK), "Fill form");
    });
    await t2.test("external labels at externalStyle.fontSize", () => {
      for (const id of EXTERNAL) assert.deepEqual(sizes(big, id), [14], id);
      assert.deepEqual(EXTERNAL.map((id) => textOf(big, id)), ["Need", "Valid?", "submit", "Form data"]);
    });
    await t2.test("lane and pool titles at defaultStyle.fontSize + 2", () => {
      for (const id of TITLES) assert.deepEqual(sizes(big, id), [17], id);
    });
    await t2.test("without the option the titles keep their upstream size", () => {
      for (const id of TITLES) assert.deepEqual(sizes(facts, id), [12], id);
    });
    await t2.test("the annotated look follows the same sizes", () => {
      const annotated = measured.canvas.annotated.rendered.diagrams[0].facts;
      // The annotated activity carries its own name and the badge of its applications, both at the default style.
      assert.deepEqual(sizes(annotated, TASK), [15, 15], "task name and application badge");
      assert.deepEqual(textOf(annotated, TASK), "Fill form | CRM");
      for (const id of TITLES) assert.deepEqual(sizes(annotated, id), [17], id);
      for (const id of EXTERNAL) assert.deepEqual(sizes(annotated, id), [14], id);
    });
    await t2.test("the flat drawing takes the default text size for the text it writes itself", () => {
      for (const [surface, facts] of [["static render", measured.canvas.flat.rendered.diagrams[0].facts], ["interactive canvas", measured.canvas.flat.mounted.facts]]) {
        assert.deepEqual(sizes(facts, TASK), [15], `${surface}: task text`);
        assert.equal(textOf(facts, TASK), "Fill form", surface);
        assert.deepEqual(sizes(facts, ANNOTATION), [15], `${surface}: annotation`);
        for (const id of TITLES) assert.deepEqual(sizes(facts, id), [17], `${surface}: ${id}`);
      }
    });
    await t2.test("without the option the flat drawing keeps its own sizes", () => {
      for (const [surface, facts] of [["static render", measured.canvas.flatPlain.rendered.diagrams[0].facts], ["interactive canvas", measured.canvas.flatPlain.mounted.facts]]) {
        assert.deepEqual(sizes(facts, TASK), [12], `${surface}: task text`);
        assert.deepEqual(sizes(facts, ANNOTATION), [11], `${surface}: annotation`);
        assert.deepEqual(sizes(facts, "Pool"), [14], `${surface}: pool title`);
        assert.deepEqual(sizes(facts, "LaneA"), [12.5], `${surface}: lane title`);
      }
    });
  });

  await t.test("(c) every external label is drawn inside the bounds computed at import", async (t2) => {
    const labels = measured.canvas.big.mounted.labels;
    await t2.test("a single-line external label is as high as the external style", () => {
      for (const id of EXTERNAL) assert.equal(labels[id].height, 17, `${id}: 1.2 x 14 px rounded up`);
    });
    for (const surface of ["static render", "interactive canvas"]) {
      const facts = surface === "static render" ? measured.canvas.big.rendered.diagrams[0].facts : measured.canvas.big.mounted.facts;
      await t2.test(`${surface}: the text stays inside the label`, () => {
        for (const id of EXTERNAL) {
          const box = only(facts, id);
          assert.ok(inside(box, labels[id].width, labels[id].height), `${id}: ${JSON.stringify(box)} inside ${labels[id].width}x${labels[id].height}`);
        }
      });
    }
    await t2.test("the plain document keeps the upstream bounds", () => {
      for (const id of EXTERNAL) assert.equal(measured.canvas.plain.mounted.labels[id].height, 14, id);
    });
  });

  await t.test("(d) tokens.fontSize derives the styles and textRenderer wins field by field", async (t2) => {
    const derived = measured.canvas.tokens.rendered.diagrams[0].facts;
    await t2.test("tokens.fontSize: defaultStyle is that size, externalStyle one point less", () => {
      assert.deepEqual(sizes(derived, TASK), [16]);
      for (const id of EXTERNAL) assert.deepEqual(sizes(derived, id), [15], id);
      for (const id of TITLES) assert.deepEqual(sizes(derived, id), [18], id);
    });
    await t2.test("its import-time bounds follow externalStyle", () => {
      for (const id of EXTERNAL) assert.equal(measured.canvas.tokens.mounted.labels[id].height, 18, id);
    });
    await t2.test("an explicit defaultStyle wins over the derived size, and the external size stays derived from the token", () => {
      const facts = measured.canvas.overridden.rendered.diagrams[0].facts;
      assert.deepEqual(sizes(facts, TASK), [15]);
      for (const id of EXTERNAL) assert.deepEqual(sizes(facts, id), [15], id);
      for (const id of TITLES) assert.deepEqual(sizes(facts, id), [17], id);
      for (const id of EXTERNAL) assert.equal(measured.canvas.overridden.mounted.labels[id].height, 18, id);
    });
    await t2.test("an explicit externalStyle wins over the derived one, alone", () => {
      const facts = measured.canvas.fieldByField.rendered.diagrams[0].facts;
      assert.deepEqual(sizes(facts, TASK), [16], "defaultStyle keeps the look-token size");
      for (const id of EXTERNAL) assert.deepEqual(sizes(facts, id), [13], id);
      for (const id of TITLES) assert.deepEqual(sizes(facts, id), [18], id);
      for (const id of EXTERNAL) assert.equal(measured.canvas.fieldByField.mounted.labels[id].height, 16, id);
    });
  });

  await t.test("(e) the interactive canvas draws the same sizes and keeps the labels inside their bounds", async (t2) => {
    const facts = measured.canvas.big.mounted.facts;
    const labels = measured.canvas.big.mounted.labels;
    await t2.test("task, external labels and titles", () => {
      assert.deepEqual(sizes(facts, TASK), [15]);
      for (const id of EXTERNAL) assert.deepEqual(sizes(facts, id), [14], id);
      for (const id of TITLES) assert.deepEqual(sizes(facts, id), [17], id);
    });
    await t2.test("the same text as the static render", () => {
      for (const id of [TASK, ...EXTERNAL, ...TITLES]) assert.equal(textOf(facts, id), textOf(measured.canvas.big.rendered.diagrams[0].facts, id), id);
    });
    await t2.test("the canvas is the plain one without the option", () => {
      const plain = measured.canvas.plain.mounted.facts;
      assert.deepEqual(sizes(plain, TASK), [12]);
      for (const id of TITLES) assert.deepEqual(sizes(plain, id), [12], id);
      for (const id of EXTERNAL) assert.deepEqual(sizes(plain, id), [11], id);
    });
    await t2.test("no console error", () => assert.deepEqual(consoleLines.filter((line) => /^\[(error|pageerror)\]/.test(line)), []));
  });

  await t.test("(f) a profile switch keeps the text sizes", async (t2) => {
    await t2.test("a canvas created at 15 px keeps 15 px, 14 px and 17 px on another look", () => {
      const facts = measured.switch.keepsSize.facts;
      assert.deepEqual(sizes(facts, TASK), [15]);
      for (const id of EXTERNAL) assert.deepEqual(sizes(facts, id), [14], id);
      for (const id of TITLES) assert.deepEqual(sizes(facts, id), [17], id);
      for (const id of EXTERNAL) assert.equal(measured.switch.keepsSize.labels[id].height, 17, id);
    });
    await t2.test("the look that draws its own text keeps the size too", () => {
      const facts = measured.switch.keepsSizeAnnotated.facts;
      assert.deepEqual(sizes(facts, TASK), [15, 15], "task name and application badge");
      for (const id of EXTERNAL) assert.deepEqual(sizes(facts, id), [14], id);
      for (const id of TITLES) assert.deepEqual(sizes(facts, id), [17], id);
    });
    await t2.test("the tokens of the switch feed the derivation of a canvas created without one", () => {
      const facts = measured.switch.switchTokens.facts;
      assert.deepEqual(sizes(facts, TASK), [16]);
      for (const id of EXTERNAL) assert.deepEqual(sizes(facts, id), [15], id);
      for (const id of TITLES) assert.deepEqual(sizes(facts, id), [18], id);
      for (const id of EXTERNAL) assert.equal(measured.switch.switchTokens.labels[id].height, 18, id);
    });
    await t2.test("a switch without tokens does not inherit the tokens the canvas was created with", () => {
      const facts = measured.switch.switchDropsTokens.facts;
      const plain = measured.canvas.plain.mounted.facts;
      for (const id of [TASK, ...EXTERNAL, ...TITLES]) assert.deepEqual(sizes(facts, id), sizes(plain, id), id);
    });
  });
});
