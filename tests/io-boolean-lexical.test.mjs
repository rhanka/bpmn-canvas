import { test } from "node:test";
import assert from "node:assert/strict";
import { BpmnModdle } from "bpmn-moddle";
import { createModdle, parseDefinitions, export as exportDiagram } from "../dist/io/index.js";

const text = (bytes) => new TextDecoder().decode(bytes);

// The same three xs:boolean attributes are written with `lex` in every case:
// Process.isExecutable, Process.isClosed and Task.isForCompensation.
const documentWith = (lex) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Defs" targetNamespace="http://probe.example/bpmn">
  <bpmn:process id="P" isExecutable="${lex}" isClosed="${lex}">
    <bpmn:task id="T1" isForCompensation="${lex}"/>
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diag1"><bpmndi:BPMNPlane id="Plane1" bpmnElement="P">
    <bpmndi:BPMNShape id="T1_di" bpmnElement="T1"><dc:Bounds x="100" y="100" width="100" height="80"/></bpmndi:BPMNShape>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;

const readBooleans = (parsed) => ({
  isExecutable: parsed.elementsById.P?.isExecutable,
  isClosed: parsed.elementsById.P?.isClosed,
  isForCompensation: parsed.elementsById.T1?.isForCompensation,
});

for (const [lex, expected] of [["1", true], ["true", true], ["0", false], ["false", false]]) {
  test(`xs:boolean lexical "${lex}" survives parseDefinitions -> io.export -> reopen as ${expected}`, async () => {
    const parsed = await parseDefinitions(documentWith(lex));
    assert.deepEqual(parsed.warnings, []);
    assert.deepEqual(readBooleans(parsed), { isExecutable: expected, isClosed: expected, isForCompensation: expected },
      `model right after parseDefinitions for lexical "${lex}"`);
    const exported = text(await exportDiagram(parsed.rootElement, "bpmn"));
    const reopened = await parseDefinitions(exported);
    assert.deepEqual(readBooleans(reopened), { isExecutable: expected, isClosed: expected, isForCompensation: expected },
      `model after reopening the exported bytes for lexical "${lex}"; exported=${exported.match(/<bpmn:process[^>]*>/)?.[0]}`);
  });
}

test("parallel reads keep strict JS booleans and correct values", async () => {
  const lexicals = [["1", true], ["false", false], ["0", false], ["true", true]];
  const results = await Promise.all(lexicals.map(([lex]) => parseDefinitions(documentWith(lex))));
  for (const [[lex, expected], parsed] of lexicals.map((entry, i) => [entry, results[i]])) {
    const booleans = readBooleans(parsed);
    for (const [name, value] of Object.entries(booleans)) {
      assert.strictEqual(typeof value, "boolean", `${name} for lexical "${lex}" under Promise.all`);
    }
    assert.deepEqual(booleans, { isExecutable: expected, isClosed: expected, isForCompensation: expected },
      `parallel model for lexical "${lex}"`);
  }
  // A second reader whose getType runs inside the await window must not be poisoned.
  const pending = createModdle().fromXML(documentWith("1"));
  const concurrent = new BpmnModdle();
  concurrent.getType("bpmn:Process");
  const [, poisonCheck] = await Promise.all([pending, concurrent.fromXML(documentWith("false"))]);
  assert.strictEqual(typeof poisonCheck.elementsById.P.isExecutable, "boolean", "concurrent raw reader isExecutable type");
  assert.strictEqual(poisonCheck.elementsById.P.isExecutable, false, "concurrent raw reader isExecutable value");
  assert.strictEqual(typeof poisonCheck.elementsById.P.isClosed, "boolean", "concurrent raw reader isClosed type");
  assert.strictEqual(poisonCheck.elementsById.P.isClosed, false, "concurrent raw reader isClosed value");
});

const flagBagDescriptor = {
  name: "Custom",
  uri: "http://example.com/custom",
  prefix: "cust",
  xml: { tagAlias: "lowerCase" },
  types: [{ name: "FlagBag", superClass: ["Element"], properties: [{ name: "flag", type: "Boolean", isMany: true }] }],
};
const flagBagDocument = (lex) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:cust="http://example.com/custom" id="Defs" targetNamespace="http://probe.example/bpmn">
  <bpmn:process id="P" isExecutable="true">
    <bpmn:task id="T1"><bpmn:extensionElements><cust:flagBag><cust:flag>${lex}</cust:flag></cust:flagBag></bpmn:extensionElements></bpmn:task>
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diag1"><bpmndi:BPMNPlane id="Plane1" bpmnElement="P">
    <bpmndi:BPMNShape id="T1_di" bpmnElement="T1"><dc:Bounds x="100" y="100" width="100" height="80"/></bpmndi:BPMNShape>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;

for (const [lex, expected] of [["1", true], ["0", false], ["true", true], ["false", false]]) {
  test(`custom Boolean isMany lexical "${lex}" reads as [${expected}]`, async () => {
    const parsed = await parseDefinitions(flagBagDocument(lex), { descriptor: flagBagDescriptor });
    const bag = parsed.elementsById.T1.extensionElements.values[0];
    assert.ok(Array.isArray(bag.flag), `flag is an array for lexical "${lex}"`);
    assert.deepEqual(bag.flag, [expected], `flag values for lexical "${lex}"`);
    for (const item of bag.flag) assert.strictEqual(typeof item, "boolean", `flag item type for lexical "${lex}"`);
  });
}
