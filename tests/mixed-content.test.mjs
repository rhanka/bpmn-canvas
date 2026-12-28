import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { analyzeXml } = await import(root + "dist/internal/diagnostics.js");
const { detectMixedExtensionContent } = await import(root + "dist/internal/mixed-content.js");
const io = await import(root + "dist/io/index.js");
const { BpmnModdle } = await import("bpmn-moddle");

const MESSAGE =
  "Saving BPMN can move extension text before its child elements and change whitespace. Keep the original XML to preserve the order.";
const HEAD = `<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:probe="urn:probe" id="Defs" targetNamespace="http://example.org/mixed">`;
const DIAGRAM = (planeChildren) =>
  `<bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="Plane" bpmnElement="P">${planeChildren}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>`;
const bpmnDoc = (payload) =>
  `${HEAD}<bpmn:process id="P"><bpmn:task id="A"><bpmn:extensionElements>${payload}</bpmn:extensionElements></bpmn:task></bpmn:process>${DIAGRAM(
    `<bpmndi:BPMNShape id="A_di" bpmnElement="A"><dc:Bounds x="0" y="0" width="100" height="80"/></bpmndi:BPMNShape>`,
  )}</bpmn:definitions>`;
const diDoc = (payload) =>
  `${HEAD}<bpmn:process id="P"><bpmn:task id="A"/></bpmn:process>${DIAGRAM(
    `<bpmndi:BPMNShape id="A_di" bpmnElement="A"><di:extension>${payload}</di:extension><dc:Bounds x="0" y="0" width="100" height="80"/></bpmndi:BPMNShape>`,
  )}</bpmn:definitions>`;
const noDiDoc = (payload) =>
  `${HEAD}<bpmn:process id="P"><bpmn:task id="A"><bpmn:extensionElements>${payload}</bpmn:extensionElements></bpmn:task></bpmn:process></bpmn:definitions>`;

// The defect pair: both orders collapse to one $body before the child on save.
const PAIR = [`<probe:x>before<probe:y/>after</probe:x>`, `<probe:x>beforeafter<probe:y/></probe:x>`];
const mixed = (extra) => ({ code: "mixed-extension-content", severity: "warning", destructive: true, message: MESSAGE, ...extra });
const bpmnExpected = mixed({ ids: ["A"] });
const diExpected = mixed({ ids: ["A_di"], diagramId: "D" });
const missingDi = (ids) => ({
  code: "missing-di",
  severity: "error",
  ids,
  message: "The document has no BPMNDiagram, so there is nothing to draw. DI is not generated implicitly.",
});

test("the four paired inputs warn once each, stay lossy, and export identically within each pair", async () => {
  for (const [owner, build, expected] of [
    ["bpmn extensionElements", bpmnDoc, bpmnExpected],
    ["di extension", diDoc, diExpected],
  ]) {
    const parsed = [];
    for (const payload of PAIR) {
      const xml = build(payload);
      const result = await io.parseDefinitions(xml);
      assert.deepEqual(result.warnings, [expected], `${owner}: ${payload}`);
      const analysis = await analyzeXml(xml);
      assert.deepEqual(analysis.diagnostics, [expected], `${owner} analysis: ${payload}`);
      assert.equal(analysis.lossy, true, owner);
      parsed.push(result);
    }
    const [first, second] = parsed;
    assert.deepEqual(
      await io.export(first.rootElement, "bpmn"),
      await io.export(second.rootElement, "bpmn"),
      `${owner}: the pair exports byte-identically (order already lost)`,
    );
    // Detection is pure: running it again changes nothing in the graph.
    const moddle = io.createModdle();
    const before = (await moddle.toXML(first.rootElement, { format: false })).xml;
    assert.deepEqual(detectMixedExtensionContent(first.rootElement), [expected], owner);
    assert.equal((await moddle.toXML(first.rootElement, { format: false })).xml, before, owner);
  }
});

test("trailing CDATA and nested generic nodes warn on the wrapper owner", async () => {
  for (const payload of [
    `<probe:x>before<probe:y/><![CDATA[after]]></probe:x>`,
    `<probe:x><probe:y/><![CDATA[after]]></probe:x>`,
    `<probe:x><probe:y>text<probe:z/></probe:y></probe:x>`,
    `<probe:x flag="v">before<probe:y/>after</probe:x>`,
  ]) {
    const xml = bpmnDoc(payload);
    assert.deepEqual((await io.parseDefinitions(xml)).warnings, [bpmnExpected], payload);
    const analysis = await analyzeXml(xml);
    assert.deepEqual(analysis.diagnostics, [bpmnExpected], payload);
    assert.equal(analysis.lossy, true, payload);
  }
});

test("namespace alias spelling still warns", async () => {
  const xml = bpmnDoc(PAIR[0]).replace('xmlns:probe="urn:probe"', 'xmlns:p="urn:probe"').replaceAll("probe:", "p:");
  assert.deepEqual((await io.parseDefinitions(xml)).warnings, [bpmnExpected]);
  assert.deepEqual((await analyzeXml(xml)).diagnostics, [bpmnExpected]);
});

test("repeated hits on one owner emit a single warning", async () => {
  for (const payload of [
    `<probe:x>before<probe:y/>after</probe:x><probe:x>one<probe:y/>two</probe:x>`,
    `<probe:x>outer<probe:y>inner<probe:z/></probe:y></probe:x>`,
  ]) {
    const xml = bpmnDoc(payload);
    assert.deepEqual((await io.parseDefinitions(xml)).warnings, [bpmnExpected], payload);
    assert.deepEqual((await analyzeXml(xml)).diagnostics, [bpmnExpected], payload);
  }
});

test("no-DI documents still warn in parse and analysis", async () => {
  const xml = noDiDoc(PAIR[0]);
  assert.deepEqual((await io.parseDefinitions(xml)).warnings, [bpmnExpected]);
  const analysis = await analyzeXml(xml);
  assert.deepEqual(analysis.diagnostics, [bpmnExpected, missingDi(["A"])]);
  assert.equal(analysis.lossy, true);
});

test("text-only, attribute-only, indentation-only and descendant-only text stay silent", async () => {
  for (const payload of [
    `<probe:x>hello</probe:x>`,
    `<probe:x flag="v">hello</probe:x>`,
    `<probe:x flag="v"/>`,
    `<probe:x>\n  <probe:y/>\n</probe:x>`,
    `<probe:x><probe:y/><![CDATA[ ]]></probe:x>`,
    `<probe:x><probe:y/>&#x20;</probe:x>`,
    `<probe:x><probe:y>text</probe:y></probe:x>`,
    `<probe:x><probe:y/></probe:x>`,
  ]) {
    const xml = bpmnDoc(payload);
    assert.deepEqual((await io.parseDefinitions(xml)).warnings, [], payload);
    const analysis = await analyzeXml(xml);
    assert.deepEqual(analysis.diagnostics, [], payload);
    assert.equal(analysis.lossy, false, payload);
  }
  const diXml = diDoc(`<probe:x>hello</probe:x>`);
  assert.deepEqual((await io.parseDefinitions(diXml)).warnings, []);
  assert.deepEqual((await analyzeXml(diXml)).diagnostics, []);
});

test("a typed simple extension stays silent on parse and in the detector", async () => {
  const descriptor = {
    name: "ProbeTyped",
    prefix: "pt",
    uri: "urn:probe-typed",
    types: [
      {
        name: "Note",
        superClass: ["Element"],
        properties: [
          { name: "text", type: "String", isBody: true },
          { name: "flag", type: "String", isAttr: true },
        ],
      },
    ],
  };
  const xml = bpmnDoc(`<pt:Note flag="v">hello</pt:Note>`).replace(
    'xmlns:probe="urn:probe"',
    'xmlns:probe="urn:probe" xmlns:pt="urn:probe-typed"',
  );
  assert.deepEqual((await io.parseDefinitions(xml, { descriptor })).warnings, []);
  // Even a typed node carrying both slots by hand is not generic mixed content.
  const moddle = new BpmnModdle({ pt: descriptor });
  const note = moddle.create("pt:Note", { text: "hello" });
  note.$body = "before";
  note.$children = [moddle.create("bpmn:Task", { id: "inner" })];
  const task = moddle.create("bpmn:Task", {
    id: "A",
    extensionElements: moddle.create("bpmn:ExtensionElements", { values: [note] }),
  });
  const definitions = moddle.create("bpmn:Definitions", {
    id: "Defs",
    rootElements: [moddle.create("bpmn:Process", { id: "P", flowElements: [task] })],
  });
  assert.deepEqual(detectMixedExtensionContent(definitions), []);
});

test("an owner without an id still warns and sets the gate, naming no ids", async () => {
  const xml = noDiDoc(PAIR[0]).replace('<bpmn:task id="A">', "<bpmn:task>");
  const parsed = await io.parseDefinitions(xml);
  assert.equal(parsed.warnings.length, 1);
  assert.equal(parsed.warnings[0].code, "mixed-extension-content");
  assert.equal(parsed.warnings[0].destructive, true);
  assert.equal(Object.hasOwn(parsed.warnings[0], "ids"), false);
  const analysis = await analyzeXml(xml);
  assert.deepEqual(analysis.diagnostics, [mixed({})]);
  assert.equal(analysis.lossy, true);

  const shapeNoId = diDoc(PAIR[0]).replace('<bpmndi:BPMNShape id="A_di" bpmnElement="A">', '<bpmndi:BPMNShape bpmnElement="A">');
  const diWarnings = (await io.parseDefinitions(shapeNoId)).warnings;
  assert.equal(diWarnings.length, 1);
  assert.equal(diWarnings[0].diagramId, "D");
  assert.equal(Object.hasOwn(diWarnings[0], "ids"), false);
});

test("records are capped at 100 in traversal order", async () => {
  const tasks = Array.from({ length: 101 }, (_, i) =>
    `<bpmn:task id="T${i}"><bpmn:extensionElements>${PAIR[0]}</bpmn:extensionElements></bpmn:task>`,
  ).join("");
  const xml = `${HEAD}<bpmn:process id="P">${tasks}</bpmn:process></bpmn:definitions>`;
  const expectedIds = Array.from({ length: 100 }, (_, i) => `T${i}`);
  assert.deepEqual((await analyzeXml(xml)).diagnostics, [
    ...expectedIds.map((id) => mixed({ ids: [id] })),
    missingDi(expectedIds),
  ]);
  assert.equal((await io.parseDefinitions(xml)).warnings.length, 100);
});
