import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { readBusinessPolicy } from "../dist/index.js";
import { parseDefinitions, export as exportDiagram } from "../dist/io/index.js";
import { runInBrowser } from "./browser/harness.mjs";
import { cases, diagram, policy } from "./fixtures/configured-layout/fixture.mjs";

const tokens = {
  docLinkArrow: "triangle-open", dataLinkArrow: true, dataLinkDash: "7 4",
  roleLabelCase: "upper", appLabelCase: "upper", appLabelWeight: 700,
  gatewayLabelWeight: 700, branchLabelText: "#123456", branchLabelCase: "upper", branchLabelWeight: 700,
};
const look = "look-annotated";
const parser = new (new JSDOM().window.DOMParser)();
const source = diagram(cases.combined)
  .replace('<startEvent id="LX-S" name="Start"/>', '<startEvent id="LX-S" name="Start"><outgoing>LX-F1</outgoing></startEvent>')
  .replace('<task id="LX-T" name="Step #1">', '<exclusiveGateway id="LX-G" name="Choice"><incoming>LX-F1</incoming><outgoing>LX-F0</outgoing></exclusiveGateway><task id="LX-T" name="Step #1"><incoming>LX-F0</incoming><outgoing>LX-F2</outgoing>')
  .replace('<callActivity id="LX-C1" name="External call"/>', '<callActivity id="LX-C1" name="External call"><incoming>LX-F2</incoming><outgoing>LX-F3</outgoing></callActivity>')
  .replace('<task id="LX-V" name="Step #2">', '<task id="LX-V" name="Step #2"><incoming>LX-F3</incoming><outgoing>LX-F5</outgoing>')
  .replace('<targetRef>LX-O</targetRef></dataOutputAssociation>', '<targetRef>LX-O</targetRef></dataOutputAssociation><dataOutputAssociation id="LX-ItemLink"><targetRef>LX-Item</targetRef></dataOutputAssociation>')
  .replace('<endEvent id="LX-E"', '<dataObject id="LX-Object"/><dataObjectReference id="LX-Item" name="Internal item" dataObjectRef="LX-Object"/><endEvent id="LX-E"')
  .replace('<endEvent id="LX-E" name="End"/>', '<endEvent id="LX-E" name="End"><incoming>LX-F5</incoming></endEvent>')
  .replace('name="LX-Flow" sourceRef="LX-S" targetRef="LX-T"/>', 'sourceRef="LX-S" targetRef="LX-G"/><sequenceFlow id="LX-F0" name="via choice" sourceRef="LX-G" targetRef="LX-T"/>')
  .replace('name="LX-y"', 'name="Role name"')
  .replace('</di:BPMNPlane>', '<di:BPMNShape id="LX-G-DI" bpmnElement="LX-G"><dc:Bounds x="290" y="100" width="55" height="55"/></di:BPMNShape><di:BPMNEdge id="LX-F0-DI" bpmnElement="LX-F0"><d:waypoint x="340" y="130"/><d:waypoint x="400" y="130"/></di:BPMNEdge><di:BPMNShape id="LX-Item-DI" bpmnElement="LX-Item"><dc:Bounds x="420" y="380" width="36" height="50"/></di:BPMNShape><di:BPMNEdge id="LX-ItemLink-DI" bpmnElement="LX-ItemLink"><d:waypoint x="410" y="360"/><d:waypoint x="420" y="380"/></di:BPMNEdge></di:BPMNPlane>')
  .replace(/(bpmnElement="LX-App1"[^>]*>)<dc:Bounds[^>]*\/>/, '$1<dc:Bounds x="295" y="353" width="80" height="30"/>');

test("injected annotated tokens admit the presentation fields and reject unknown values", () => {
  const configured = structuredClone(policy);
  const base = configured.presentation.looks.find(value => value.alias === look).tokens;
  Object.assign(base, tokens);
  assert.deepEqual(readBusinessPolicy(JSON.stringify(configured)).presentation.looks.find(value => value.alias === look).tokens, base);
  base.docLinkArrow = "filled";
  assert.throws(() => readBusinessPolicy(JSON.stringify(configured)));
});

test("drawio projects one page with a companion, grouped applications and five relation kinds", async () => {
  const options = { businessPolicy: policy };
  const { rootElement: definitions } = await parseDefinitions(source, options);
  const bytes = await exportDiagram(definitions, "drawio", options);
  const dom = parser.parseFromString(new TextDecoder().decode(bytes), "application/xml");
  const cells = [...dom.querySelectorAll("mxCell")];
  const value = text => cells.find(cell => cell.getAttribute("value") === text);
  const styled = pattern => cells.filter(cell => pattern.test(cell.getAttribute("style")));
  assert.equal(dom.querySelectorAll("diagram").length, 1);
  const companion = value("Stored caption");
  const lane = value("LX-Reference");
  assert.equal(lane.getAttribute("parent"), companion.id);
  assert.equal(value("Shared record").getAttribute("parent"), lane.id);
  assert.equal(value("ONE\n\nTWO\nTHREE").getAttribute("parent"), value("Step #1").id);
  assert.match(value("Stored neutral").getAttribute("style"), /endArrow=none;.*dashPattern=1 2/);
  assert.equal(styled(/endArrow=open;.*endFill=0/).length, 5);
  assert.equal(styled(/endArrow=block;endFill=0/).length, 3);
  assert.equal(styled(/bpmnTransferType=input/).length, 1);
  assert.equal(styled(/bpmnTransferType=output/).length, 1);
  assert.doesNotMatch(value("Internal item").getAttribute("style"), /bpmnTransferType/);
  assert.equal(cells.filter(cell => cell.getAttribute("edge") === "1").length, 18);
  await assert.rejects(exportDiagram(definitions, "sparx", options), { code: "multiple-participants" });
  const unrelated = await parseDefinitions(source.replace('"LX-C"', '"LX-R"'), options);
  await assert.rejects(exportDiagram(unrelated.rootElement, "drawio", options), { code: "multiple-participants" });
  for (const flag of ["true", "1"]) {
    const executable = await parseDefinitions(source.replace('isExecutable="false"', `isExecutable="${flag}"`), options);
    await assert.rejects(exportDiagram(executable.rootElement, "drawio", options), { code: "multiple-participants" });
  }
  const saved = new TextDecoder().decode(await exportDiagram(definitions, "bpmn", options));
  const reopened = await parseDefinitions(saved, options);
  assert.deepEqual(await exportDiagram(reopened.rootElement, "drawio", options), bytes);
  assert.match(saved, /id="LX-AppLink2"[^>]*sourceRef="LX-App2"[^>]*targetRef="LX-T"/);
  assert.match(saved, /id="LX-X6"[^>]*associationDirection="None"/);
  const mismatch = await parseDefinitions(source.replace('bpmnElement="LX-X6">', 'bpmnElement="LX-X6" sourceElement="LX-D1-DI">'), options);
  await assert.rejects(exportDiagram(mismatch.rootElement, "drawio", options), { code: "invalid-semantics" });
});

test("editor and static output share fitted text, marker paint and display casing", { timeout: 120000 }, async () => {
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-presentation", page => page.evaluate(() => window.presentation()), { source, policy, tokens, look });
  assert.deepEqual(result.editor, result.static);
  const { app, hidden, edges, neutralCaption, branch, role, gateway } = result.editor;
  assert.deepEqual(app, { count: 1, position: "translate(20 56)", width: 80, height: 66, lines: ["ONE", "", "TWO", "THREE"] });
  assert.deepEqual(hidden, ["none", "none", "none", "none"]);
  assert.equal(edges.flow.dash, null);
  assert.deepEqual(edges.trigger, edges.flow);
  assert.equal(edges.data.dash, "7 4");
  assert.equal(edges.data.fill, "none", JSON.stringify(edges.data));
  assert.ok(edges.data.path);
  assert.equal(edges.document.fill, "none");
  assert.match(edges.document.path, /Z$/);
  assert.notEqual(edges.document.path, edges.data.path);
  assert.deepEqual(edges.neutral, { dash: "1 2", fill: null, path: null });
  assert.deepEqual(edges.neutralDocument, edges.neutral);
  assert.equal(neutralCaption, "Stored neutral");
  assert.deepEqual(branch, { text: "VIA CHOICE", weight: "700", fill: "rgb(18, 52, 86)" });
  assert.equal(role, "ROLE NAME");
  assert.equal(gateway.weight, "700");
  assert.equal(result.saved, result.reopened);
  assert.match(result.saved, /via choice/);
});
