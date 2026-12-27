import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { analyzeXml, hasXmlComment } = await import(root + "dist/internal/diagnostics.js");
const read = (rel) => readFileSync(root + rel, "utf8");
const corpus = (name) => read(`tests/fixtures/corpus/${name}`);
const e3 = (name) => read(`experiments/e3/corpus/${name}`);
const codes = (r) => r.diagnostics.map((d) => d.code).sort();

test("hasXmlComment ignores CDATA and processing instructions", () => {
  assert.equal(hasXmlComment("<a><!-- x --></a>"), true);
  assert.equal(hasXmlComment("<a><![CDATA[ <!-- not a comment --> ]]></a>"), false);
  assert.equal(hasXmlComment('<?xml version="1.0"?><?pi <!-- ?><a/>'), false);
  assert.equal(hasXmlComment("<a/>"), false);
});

test("rogue element outside extensionElements is lossy and carries its name", async () => {
  const r = await analyzeXml(corpus("rogue-extension.bpmn"));
  assert.deepEqual(codes(r), ["unparsable-content"]);
  assert.equal(r.lossy, true);
  assert.deepEqual(r.diagnostics[0].ids, ["acme:rogue"]);
});

test("XML comment is lossy", async () => {
  const r = await analyzeXml(corpus("comments.bpmn"));
  assert.deepEqual(codes(r), ["comments-present"]);
  assert.equal(r.lossy, true);
});

test("unresolved reference is lossy and names both ids", async () => {
  const r = await analyzeXml(corpus("unresolved-reference.bpmn"));
  assert.deepEqual(codes(r), ["unresolved-reference"]);
  assert.equal(r.lossy, true);
  assert.ok(r.diagnostics[0].ids.includes("GONE"));
});

test("duplicate id is lossy", async () => {
  const r = await analyzeXml(corpus("duplicate-id.bpmn"));
  assert.deepEqual(codes(r), ["duplicate-id"]);
  assert.equal(r.lossy, true);
  assert.deepEqual(r.diagnostics[0].ids, ["T"]);
});

test("no DI: missing-di, not lossy", async () => {
  const r = await analyzeXml(corpus("no-di.bpmn"));
  assert.deepEqual(codes(r), ["missing-di"]);
  assert.equal(r.lossy, false);
  assert.deepEqual(r.diagnostics[0].ids, ["T"]);
});

test("partial DI lists exactly the undrawn ids, not lossy", async () => {
  const r = await analyzeXml(corpus("partial-di.bpmn"));
  assert.deepEqual(codes(r), ["partial-di"]);
  assert.equal(r.lossy, false);
  assert.deepEqual([...r.diagnostics[0].ids].sort(), ["F", "U"]);
});

test("extension attributes and extensionElements are preserved, so no diagnostic", async () => {
  const r = await analyzeXml(corpus("extension-ok.bpmn"));
  assert.deepEqual(r.diagnostics, []);
  assert.equal(r.lossy, false);
});

test("malformed XML is invalid-xml", async () => {
  const r = await analyzeXml("<bpmn:definitions");
  assert.deepEqual(codes(r), ["invalid-xml"]);
});

test("E3 corpus CE1, CE3, CE4, CE5 are clean (editable)", async () => {
  for (const f of readdirSync(root + "experiments/e3/corpus")) {
    const r = await analyzeXml(e3(f));
    assert.deepEqual(r.diagnostics, [], f);
    assert.equal(r.lossy, false, f);
  }
});

test("notation corpus has full DI", async () => {
  const r = await analyzeXml(corpus("notation.bpmn"));
  assert.equal(r.lossy, false);
  assert.ok(!codes(r).includes("missing-di"));
});

test("ioSpecification without inputSet/outputSet is reported, not fixed, not lossy", async () => {
  const r = await analyzeXml(corpus("io-specification-incomplete.bpmn"));
  assert.deepEqual(codes(r), ["incomplete-io-specification"]);
  assert.equal(r.lossy, false);
  assert.deepEqual(r.diagnostics[0].ids, ["P"]);
});

const { BpmnModdle } = await import("bpmn-moddle");
const { detectEdgeLabelCollisions } = await import("../dist/internal/di-collisions.js");

const labelWrap = read("tests/fixtures/label-wrap/labels.bpmn");
const collisionCode = "edge-label-collision";
const collisions = (result) => result.diagnostics.filter(d => d.code === collisionCode);
const fixtureCollision = {
  code: collisionCode,
  severity: "warning",
  message: "Edge 'Flow_Web' intersects the stored label bounds of 'Gateway_Split'.",
  ids: ["Flow_Web", "Gateway_Split"],
  diagramId: "BPMNDiagram_Labels",
};

test("the label-wrap fixture reports the incident edge crossing and stays lossless", async () => {
  assert.deepEqual(await analyzeXml(labelWrap), { diagnostics: [fixtureCollision], lossy: false });
  const clear = labelWrap.replace('x="210" y="138" width="120" height="30"', 'x="60" y="138" width="120" height="30"');
  assert.deepEqual(await analyzeXml(clear), { diagnostics: [], lossy: false });
});

test("the collision helper produces identical results on unchanged definitions", async () => {
  const moddle = new BpmnModdle();
  const { rootElement } = await moddle.fromXML(labelWrap);
  const before = (await moddle.toXML(rootElement)).xml;
  assert.deepEqual(detectEdgeLabelCollisions(rootElement), [fixtureCollision]);
  assert.deepEqual(detectEdgeLabelCollisions(rootElement), [fixtureCollision]);
  assert.equal((await moddle.toXML(rootElement)).xml, before);
});

test("an unresolved DI edge reference is reported separately from collisions", async () => {
  const unresolved = labelWrap.replace('id="Flow_Web_di" bpmnElement="Flow_Web"', 'id="Flow_Web_di" bpmnElement="Missing"');
  const result = await analyzeXml(unresolved);
  assert.ok(codes(result).includes("unresolved-reference"));
  assert.deepEqual(collisions(result), []);
});

test("the diagnostic corpus has no edge-label collisions", async () => {
  for (const file of readdirSync(root + "tests/fixtures/corpus").filter(f => f.endsWith(".bpmn"))) {
    assert.deepEqual(collisions(await analyzeXml(corpus(file))), [], file);
  }
});

const moddle = new BpmnModdle();
const create = (type, properties) => moddle.create(type, properties);
const label = (bounds = {}) => create("bpmndi:BPMNLabel", {
  bounds: create("dc:Bounds", { x: 1, y: 0, width: 1, height: 2, ...bounds }),
});
const shape = (id = "G", type = "bpmn:ExclusiveGateway", name = "Label") =>
  create("bpmndi:BPMNShape", { bpmnElement: create(type, { id, name }), label: label() });
const edge = (points = [[0, 1], [3, 1]], id = "F", type = "bpmn:SequenceFlow") =>
  create("bpmndi:BPMNEdge", {
    bpmnElement: create(type, { id }),
    waypoint: points.map(([x, y]) => create("dc:Point", { x, y })),
  });
const diagram = (id, ...planeElement) => create("bpmndi:BPMNDiagram", {
  id,
  plane: create("bpmndi:BPMNPlane", { planeElement }),
});
const detect = (...diagrams) => detectEdgeLabelCollisions(create("bpmn:Definitions", { diagrams }));
const pairs = (records) => records.map(d => d.ids);

test("only positive-length intersection with the open rectangle counts", () => {
  const cases = [
    ["border travel", [[0, 2], [3, 2]], false],
    ["vertical border travel", [[1, -1], [1, 3]], false],
    ["corner touch", [[0, 1], [2, 3]], false],
    ["docking from outside", [[0, 1], [1, 1]], false],
    ["diagonal crossing", [[0, -1], [3, 2]], true],
    ["reversed diagonal crossing", [[3, 2], [0, -1]], true],
    ["ending inside", [[0, 1], [1.5, 1]], true],
    ["starting inside", [[1.5, 1], [0, 1]], true],
    ["wholly inside", [[1.25, 1], [1.75, 1]], true],
    ["entering from the boundary", [[1, 1], [3, 1]], true],
    ["repeated points before a crossing", [[0, 1], [0, 1], [3, 1]], true],
    ["zero length inside", [[1.5, 1], [1.5, 1]], false],
    ["long segment with tiny parameter interval", [[0, 1], [2_000_000_000, 1]], true],
    ["single waypoint", [[1.5, 1]], false],
    ["non-finite waypoint after a crossing", [[0, 1], [3, 1], [Infinity, 1]], false],
    ["non-finite coordinate", [[0, NaN], [3, 1]], false],
    ["overflowing difference", [[-Number.MAX_VALUE, 1], [Number.MAX_VALUE, 1]], false],
  ];
  for (const [description, points, hit] of cases) {
    assert.deepEqual(pairs(detect(diagram("D", edge(points), shape()))), hit ? [["F", "G"]] : [], description);
  }
});

test("label candidates need a resolved named external owner and valid explicit bounds", () => {
  const cases = [
    ["unresolved", { bpmnElement: undefined }],
    ["missing label", { label: undefined }],
    ["missing bounds", { label: create("bpmndi:BPMNLabel", {}) }],
    ["zero width", { label: label({ width: 0 }) }],
    ["negative height", { label: label({ height: -2 }) }],
    ["non-finite bounds", { label: label({ y: NaN }) }],
    ["overflowing extent", { label: label({ x: Number.MAX_VALUE, width: Number.MAX_VALUE }) }],
  ];
  for (const [description, properties] of cases) {
    assert.deepEqual(detect(diagram("D", edge(), Object.assign(shape(), properties))), [], description);
  }
  for (const owner of [
    shape("G", "bpmn:Task"),
    shape("G", "bpmn:Group"),
    shape("G", "bpmn:StartEvent", " \t "),
    shape("", "bpmn:StartEvent"),
  ]) {
    assert.deepEqual(detect(diagram("D", edge(), owner)), []);
  }
  assert.deepEqual(detect(diagram("D", Object.assign(edge(), { bpmnElement: undefined }), shape())), []);
});

test("all resolved edge paths can cross another flow's label, with self-pairs excluded", () => {
  for (const ownerType of ["bpmn:SequenceFlow", "bpmn:MessageFlow"]) {
    const owner = edge(undefined, "Labelled", ownerType);
    owner.bpmnElement.name = "Label";
    owner.label = label();
    assert.deepEqual(detect(diagram("D", owner)), []);
    for (const crossingType of ["bpmn:Association", "bpmn:MessageFlow", "bpmn:DataOutputAssociation"]) {
      assert.deepEqual(pairs(detect(diagram("D", edge(undefined, "Crossing", crossingType), owner))), [
        ["Crossing", "Labelled"],
      ]);
    }
  }
  const association = edge([], "Association", "bpmn:Association");
  association.bpmnElement.name = "Label";
  association.label = label();
  assert.deepEqual(detect(diagram("D", edge(), association)), []);
});

test("distinct pairs keep diagram, edge and label document order across duplicate DI", () => {
  const elements = [
    edge([[0, 1], [3, 1], [0, 1]], "Z"),
    shape("Y", "bpmn:StartEvent"),
    edge(undefined, "A"),
    shape("B"),
    edge(undefined, "Z"),
    shape("Y"),
  ];
  const orderedPairs = [["Z", "Y"], ["Z", "B"], ["A", "Y"], ["A", "B"]];
  const records = detect(diagram("Second", ...elements), diagram("First", ...elements));
  assert.deepEqual(pairs(records), [...orderedPairs, ...orderedPairs]);
  assert.deepEqual(records.map(d => d.diagramId), ["Second", "Second", "Second", "Second", "First", "First", "First", "First"]);

  const missingIds = detect(diagram(undefined, ...elements), diagram(" \t ", ...elements));
  assert.deepEqual(pairs(missingIds), [...orderedPairs, ...orderedPairs]);
  assert.ok(missingIds.every(d => !Object.hasOwn(d, "diagramId")));

  assert.deepEqual(detect(diagram("EdgeOnly", edge()), diagram("LabelOnly", shape())), []);
  const laterGeometry = detect(diagram("D",
    edge([[0, 9], [3, 9]]), edge(), Object.assign(shape(), { label: label({ y: 5 }) }), shape()));
  assert.deepEqual(pairs(laterGeometry), [["F", "G"]]);
});

test("the document cap applies to distinct pairs across all planes", () => {
  const labels = Array.from({ length: 101 }, (_, index) => shape(`G${index}`));
  for (const count of [99, 100, 101]) {
    const records = detect(
      diagram("First", edge(), edge(), ...labels.slice(0, 99)),
      diagram("Second", edge(), ...labels.slice(99, count)),
    );
    assert.deepEqual(pairs(records), labels.slice(0, Math.min(count, 100)).map(l => ["F", l.bpmnElement.id]));
    assert.ok(records.slice(0, 99).every(d => d.diagramId === "First"));
    if (count >= 100) assert.equal(records[99].diagramId, "Second");
  }
});
