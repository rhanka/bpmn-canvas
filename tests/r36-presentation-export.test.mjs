import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { readBusinessPolicy } from "../dist/index.js";
import { layoutProcess, parseProcesses } from "../dist/layout/index.js";
import { createModdle, parseDefinitions, export as exportDiagram } from "../dist/io/index.js";
import { runInBrowser } from "./browser/harness.mjs";
import { cases, diagram, policy } from "./fixtures/configured-layout/fixture.mjs";
import { fixtureOptions, fixturePolicy } from "./helpers/injected-policy.mjs";
import { fixtureDescriptor } from "./helpers/injected-descriptor.mjs";
import { fixture, model } from "./helpers/semantic.mjs";

const tokens = {
  docLinkArrow: "triangle-open", dataLinkArrow: true, dataLinkDash: "7 4",
  roleLabelCase: "upper", appLabelCase: "upper", appLabelWeight: 700,
  gatewayLabelWeight: 700, branchLabelText: "#123456", branchLabelCase: "upper", branchLabelWeight: 700,
};
const look = "look-annotated";
globalThis.DOMParser = new JSDOM().window.DOMParser;
const parser = new DOMParser();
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
  const ids = new Map(cells.map(cell => [cell.id, cell.getAttribute("value")]));
  const relations = cells.filter(cell => cell.getAttribute("edge") === "1").map(cell => {
    const style = Object.fromEntries(cell.getAttribute("style").split(";").filter(part => part.includes("=")).map(part => part.split("=")));
    return [ids.get(cell.getAttribute("source")), ids.get(cell.getAttribute("target")), cell.getAttribute("value"),
      style.startArrow, style.endArrow, style.endFill, style.dashed, style.dashPattern ?? ""];
  });
  const paint = {
    sequence: [undefined, undefined, undefined, undefined, ""],
    trigger: ["none", "block", "1", "0", ""], data: ["none", "none", "0", "1", "5 5"],
    doc: ["none", "block", "0", "1", "5 5"], neutral: ["none", "none", "0", "1", "1 2"],
  };
  const expected = [
    ["Start", "Choice", "", "sequence"], ["Choice", "Step #1", "via choice", "sequence"],
    ["Step #1", "External call", "", "sequence"], ["External call", "Step #2", "", "sequence"],
    ["Step #2", "End", "", "sequence"], ["Return call", "Start", "", "trigger"], ["End", "Notify", "", "trigger"],
    ["Shared record", "Step #1", "", "doc"], ["Shared record", "Step #2", "", "doc"],
    ["Shared record", "Step #1", "Stored neutral", "neutral"], ["Second record", "Step #1", "", "doc"],
    ["Return call", "Start", "", "neutral"], ["External call", "Step #1", "", "neutral"],
    ["Return call", "Input", "", "data"], ["Output", "External call", "", "data"],
    ["Input", "Step #1", "", "data"], ["Step #2", "Output", "", "data"], ["Step #2", "Internal item", "", "data"],
  ].map(([from, to, label, kind]) => [from, to, label, ...paint[kind]]);
  assert.deepEqual(relations.sort(), expected.sort());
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
  const configured = structuredClone(policy);
  configured.presentation.callMarker = { value: "lx-call", className: "lx-call-marker" };
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-presentation", page => page.evaluate(() => window.presentation()), { source, policy: configured, tokens, look });
  assert.deepEqual(result.editor, result.static);
  const { app, hidden, edges, neutralCaption, branch, role, gateway, callMarker } = result.editor;
  assert.deepEqual(callMarker, { value: "lx-call", className: "lx-call-marker annotated-marker" });
  assert.deepEqual(app, { count: 1, position: "translate(20 56)", width: 80, height: 66, weight: "700", lines: ["ONE", "", "TWO", "THREE"] });
  assert.deepEqual(hidden, ["none", "none", "none", "none"]);
  assert.equal(edges.flow.dash, null);
  assert.deepEqual(edges.trigger, edges.flow);
  assert.deepEqual(edges.outgoingTrigger, edges.flow);
  assert.deepEqual(edges.sharedDocument, edges.document);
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

const singleTask = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  id="LX-Defs" targetNamespace="urn:lx:test"><process id="LX-P"><task id="LX-T" name="Step"/></process>
  <di:BPMNDiagram id="LX-D"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-P">
    <di:BPMNShape id="LX-T-DI" bpmnElement="LX-T"><dc:Bounds x="10" y="10" width="120" height="60"/></di:BPMNShape>
  </di:BPMNPlane></di:BPMNDiagram></definitions>`;

test("empty JavaScript policy preserves formatted export behavior", async () => {
  const options = { businessPolicy: {} };
  const baseline = (await parseDefinitions(singleTask)).rootElement;
  const parsed = (await parseDefinitions(singleTask, options)).rootElement;
  const expected = await exportDiagram(baseline, "sparx");
  assert.equal(createHash("sha256").update(expected).digest("hex"), "8ed7519c062c28b7dbd25252e0a590dc227f4ee95e4f98979b684973401bb797");
  assert.deepEqual(await exportDiagram(baseline, "sparx", options), expected);
  assert.deepEqual(await exportDiagram(parsed, "sparx", options), expected);
  for (const context of [undefined, options]) {
    await assert.rejects(exportDiagram(parsed, "drawio", context), { code: "profile-resource-missing" });
  }
});

test("configured moddle reader keeps the published executable reading beside companion admission", async () => {
  const options = { businessPolicy: policy };
  for (const [flag, reading] of [["true", true], ["1", false]]) {
    const parsed = await createModdle(options).fromXML(source.replace('isExecutable="false"', `isExecutable="${flag}"`));
    assert.equal(parsed.elementsById["LX-Other"].isExecutable, reading);
    await assert.rejects(exportDiagram(parsed.rootElement, "drawio", options), { code: "multiple-participants" });
  }
});

for (const id of ["LX-D1", "LX-R1", "LX-R3"]) {
  test(`companion document artifact ${id} requires main process ownership`, async () => {
    const options = { businessPolicy: policy };
    const artifact = new RegExp(`<(textAnnotation|association) id="${id}"[^>]*>[\\s\\S]*?</\\1>`).exec(source)[0];
    const moved = source.replace(artifact, "").replace("</collaboration>", artifact + "</collaboration>");
    const parsed = await createModdle(options).fromXML(moved);
    await assert.rejects(exportDiagram(parsed.rootElement, "drawio", options), { code: "invalid-semantics", ids: [id] });
    await assert.rejects(parseDefinitions(moved, options), { code: "invalid-semantics", ids: [id] });
  });
}

test("configured export rejects a second DI edge for an exported relation", async () => {
  const options = { businessPolicy: policy };
  const duplicate = '<di:BPMNEdge id="LX-Duplicate-DI" bpmnElement="LX-X6"><d:waypoint x="1" y="2"/><d:waypoint x="3" y="4"/></di:BPMNEdge>';
  const parsed = await parseDefinitions(source.replace("</di:BPMNPlane>", duplicate + "</di:BPMNPlane>"), options);
  await assert.rejects(exportDiagram(parsed.rootElement, "drawio", options), { code: "invalid-semantics", ids: ["LX-X6"] });
});

test("configured export checks stored DI endpoints on hidden application links", async () => {
  const options = { businessPolicy: policy };
  const parsed = await parseDefinitions(source.replace('bpmnElement="LX-AppLink2">', 'bpmnElement="LX-AppLink2" targetElement="LX-D1-DI">'), options);
  await assert.rejects(exportDiagram(parsed.rootElement, "drawio", options), { code: "invalid-semantics", ids: ["LX-AppLink2"] });
});

for (const direction of ["Both", "LX-Unknown", ""]) {
  test(`configured export refuses document direction ${JSON.stringify(direction)}`, async () => {
    const options = { businessPolicy: policy };
    const parsed = await parseDefinitions(source.replace(/(id="LX-R1"[^>]*associationDirection=")One/, `$1${direction}`), options);
    await assert.rejects(exportDiagram(parsed.rootElement, "drawio", options), { code: "unsupported-element", ids: ["LX-R1"] });
  });
}

test("runtime presentation overrides use the policy token rules", { timeout: 120000 }, async () => {
  await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-token-admission", page => page.evaluate(() => window.invalidTokens()), { source, policy, look });
});

for (const mode of ["first look", "second look", "runtime overrides"]) {
  test(`application fitting agrees across layout, SVG and formatted export with ${mode}`, { timeout: 120000 }, async () => {
    const mixed = source.replace("one\n\ntwo", "MixedCase\n\nTwo").replace("three</text>", "Three</text>");
    const configured = structuredClone(policy);
    const selected = configured.presentation.looks.find(value => value.alias === look);
    const typography = { appLabelCase: "none", appLabelWeight: 300 };
    let active = look;
    if (mode === "first look") Object.assign(selected.tokens, typography);
    if (mode === "second look") {
      active = "LX-Second";
      configured.presentation.looks.push({ ...selected, alias: active, tokens: { ...selected.tokens, ...typography } });
    }
    const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
      "r36-application-fit", page => page.evaluate(() => window.applicationFit()),
      { source: mixed, policy: configured, look: active, tokens: mode === "runtime overrides" ? typography : undefined });
    assert.deepEqual(result.editor, result.static);
    assert.deepEqual(result.editor.lines, ["MixedCase", "", "Two", "Three"]);
    assert.equal(result.editor.weight, "300");
    assert.deepEqual(result.layout, [result.editor.width, result.editor.height]);
    assert.deepEqual(result.drawio, { lines: result.editor.lines, size: result.layout, fontStyle: "0" });
  });
}

test("legacy call marker preserves saved SVG bytes and click callbacks", { timeout: 120000 }, async () => {
  const legacy = structuredClone(fixturePolicy);
  legacy.presentation.looks.find(value => value.alias === look).markerSelectors = [".annotated-process-icon"];
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-legacy-call-marker", page => page.evaluate(() => window.legacyCallMarker()),
    { source: singleTask.replace("<task ", "<callActivity "), policy: legacy, look });
  const digest = svg => createHash("sha256").update(svg).digest("hex");
  // Saved outputs captured from c719c764 with the same input and policy.
  assert.deepEqual([digest(result.editor), digest(result.staticSvg)], ["c4d1ae7c8201bd7767c325199add4398fa8104fc46c7152db7ad3654feb75ca0", "343edc0669ec07e63d4c31756a7c8ae13b0a04dab22dbb82145302c135052cb8"]);
  const click = { id: "LX-T", type: "bpmn:CallActivity", name: "Step" };
  assert.deepEqual(result.clicks, [{ ...click, marker: true }, { ...click, marker: false }]);
});

test("the empty canvas profile preserves configured export and layout", { timeout: 120000 }, async () => {
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-empty-profile", page => page.evaluate(() => window.renderTask()), { source: singleTask, policy });
  assert.equal(result.profile, "");
  const options = { businessPolicy: policy, profile: result.profile };
  const { rootElement } = await parseDefinitions(singleTask, options);
  const proc = parseProcesses(singleTask, policy)[0].proc;
  const actual = await Promise.allSettled([
    exportDiagram(rootElement, "drawio", options),
    Promise.resolve().then(() => parseProcesses(singleTask, policy, options)),
    Promise.resolve().then(() => layoutProcess(proc, options, policy)),
  ]);
  const digest = value => createHash("sha256").update(value).digest("hex");
  // Captured with the same fixture and explicit profile on c719c764.
  assert.deepEqual(actual.map(entry => entry.status === "rejected" ? entry.reason.code :
    digest(entry.value instanceof Uint8Array ? entry.value : JSON.stringify(entry.value))), [
    "9f865f03627705b5afb2df3e65e653c655554601b0c418e1a35665b28d42ea50",
    "e2c2a5b87df787493d0f9afebea0ce6af3fcb5a7fe6988c53aacb3f4f1166f02",
    "996ecc9738f093a722bf6b0f00c46ac92532128ce5456eebc9f963d51d671f23",
  ]);
  assert.deepEqual([digest(result.editor), digest(result.staticSvg)], Array(2).fill("f9449dc6bb12fad2e05dffc2fca575fc40b64e763504c994db97466c6381515e"));
});

for (const mode of ["runtime", "selected look", "look with runtime override"]) test(`a legacy annotated look applies ${mode} application casing in SVG, layout and export`, { timeout: 120000 }, async () => {
  const legacy = structuredClone(fixturePolicy);
  assert.equal(legacy.classification.metadata, undefined);
  const prefix = "[LX-App]";
  legacy.classification.annotationRoles.find(rule => rule.role === "application").prefix = prefix;
  const xml = singleTask.replace('width="120"', 'width="300"').replace("</process>", `<textAnnotation id="LX-App"><text>${prefix} Straße MixedCase</text></textAnnotation>
    <association id="LX-Link" sourceRef="LX-App" targetRef="LX-T"/></process>`)
    .replace("</di:BPMNPlane>", '<di:BPMNShape id="LX-App-DI" bpmnElement="LX-App"><dc:Bounds x="10" y="100" width="80" height="30"/></di:BPMNShape><di:BPMNEdge id="LX-Link-DI" bpmnElement="LX-Link" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="40" y="100"/><d:waypoint x="40" y="70"/></di:BPMNEdge></di:BPMNPlane>');
  const selected = legacy.presentation.looks.find(value => value.alias === look);
  if (mode !== "runtime") selected.tokens.appLabelCase = "upper";
  const tokens = mode === "runtime" ? { appLabelCase: "upper" }
    : mode === "look with runtime override" ? { appLabelCase: "none" } : undefined;
  const expected = mode === "look with runtime override" ? "Straße MixedCase" : "STRASSE MIXEDCASE";
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-legacy-casing", page => page.evaluate(() => window.renderTask()), { source: xml, policy: legacy, look, tokens });
  const svgLabel = svg => parser.parseFromString(svg, "image/svg+xml").querySelector('[data-element-id="LX-T"] .annotated-app text').textContent;
  const options = { businessPolicy: legacy, profile: look, tokens };
  const [{ proc }] = parseProcesses(xml, legacy, options);
  const task = proc.lanes.flatMap(lane => lane.nodes).find(node => node.label === "LX-T");
  const { rootElement } = await parseDefinitions(xml, options);
  const bytes = await exportDiagram(rootElement, "drawio", options);
  const cells = parser.parseFromString(new TextDecoder().decode(bytes), "application/xml");
  const host = cells.querySelector('mxCell[value="Step"]');
  const exported = cells.querySelector(`mxCell[parent="${host.id}"]`);
  assert.deepEqual([svgLabel(result.editor), svgLabel(result.staticSvg), task.application, exported.getAttribute("value")],
    Array(4).fill(expected));
});

const twoTasks = singleTask
  .replace('<task id="LX-T" name="Step"/>', `<task id="LX-T" name="Step"><outgoing>LX-F</outgoing></task>
    <task id="LX-U" name="Next"><incoming>LX-F</incoming></task>
    <sequenceFlow id="LX-F" sourceRef="LX-T" targetRef="LX-U"/>`)
  .replace("</di:BPMNPlane>", `<di:BPMNShape id="LX-U-DI" bpmnElement="LX-U"><dc:Bounds x="160" y="10" width="120" height="60"/></di:BPMNShape>
    <di:BPMNEdge id="LX-F-DI" bpmnElement="LX-F" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="130" y="40"/><d:waypoint x="160" y="40"/></di:BPMNEdge></di:BPMNPlane>`);

for (const profile of [undefined, ""]) {
  test(`M8: ordinary sequence flow retains main export bytes with profile ${JSON.stringify(profile)}`, async () => {
    const options = { businessPolicy: policy, ...(profile === undefined ? {} : { profile }) };
    const { rootElement } = await parseDefinitions(twoTasks, options);
    const bytes = await exportDiagram(rootElement, "drawio", options);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), "cb14ed42f5292f143eac1202a63c93259d8b2a87f3710603a911eeba22ff749f");
  });
}

test("configured export preserves the lane names and placement of the C3 golden", async () => {
  const { definitions } = await model("C3");
  const businessPolicy = { ...fixturePolicy, classification: { ...fixturePolicy.classification, metadata: policy.classification.metadata } };
  const bytes = await exportDiagram(definitions, "drawio", {
    ...fixtureOptions, businessPolicy, host: "test-host", drawio: { agent: "test-agent" },
  });
  assert.equal(new TextDecoder().decode(bytes), fixture("C3", "expected.drawio"));
});

const singleApp = singleTask.replace("</process>", `<textAnnotation id="LX-App"><text>[LX-A] mixedCase</text></textAnnotation>
  <association id="LX-Link" sourceRef="LX-App" targetRef="LX-T"/></process>`)
  .replace("</di:BPMNPlane>", '<di:BPMNShape id="LX-App-DI" bpmnElement="LX-App"><dc:Bounds x="15" y="58" width="90" height="22"/></di:BPMNShape></di:BPMNPlane>');

test("configured export preserves an existing single application badge with stored geometry", async () => {
  const options = { businessPolicy: policy };
  const { rootElement } = await parseDefinitions(singleApp, options);
  const bytes = await exportDiagram(rootElement, "drawio", options);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "291e18059f24d226f9e9949560468febaac830549d395202cf8228b98e59ec91");
});

test("configured export preserves plain data associations and application anchors", async () => {
  const xml = fixture("C4")
    .replace(/<bpmn:textAnnotation id="Doc_Guide"[\s\S]*?<\/bpmn:textAnnotation>/, "")
    .replace(/<bpmn:association id="DocLink_[\s\S]*?<\/bpmn:association>/g, "")
    .replace(/<bpmndi:BPMN(?:Shape|Edge)\b[^>]*bpmnElement="(?:Doc_Guide|DocLink_[^"]+)"[\s\S]*?<\/bpmndi:BPMN(?:Shape|Edge)>/g, "");
  const businessPolicy = { ...fixturePolicy, classification: { ...fixturePolicy.classification, metadata: policy.classification.metadata } };
  const options = { ...fixtureOptions, businessPolicy };
  const { rootElement } = await parseDefinitions(xml, options);
  const bytes = await exportDiagram(rootElement, "drawio", options);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "143250ad2378ae512d6435b5e9dad47767786fb7bc91b797bccd8d799b7670cc");
});

for (const profile of [" ", "LX-Unknown"]) {
  test(`formatted export and standalone layout preserve bytes for profile ${JSON.stringify(profile)}`, async () => {
    const options = { businessPolicy: policy, profile };
    const upstream = { businessPolicy: policy, profile: "" };
    const { rootElement } = await parseDefinitions(singleTask, options);
    const parsed = parseProcesses(singleTask, policy, upstream);
    const results = await Promise.allSettled([
      exportDiagram(rootElement, "drawio", options),
      exportDiagram(rootElement, "sparx", options),
      Promise.resolve().then(() => parseProcesses(singleTask, policy, options)),
      Promise.resolve().then(() => layoutProcess(parsed[0].proc, options, policy)),
    ]);
    assert.deepEqual(results.map(result => result.status === "fulfilled" ? result.value : result.reason.code), [
      await exportDiagram(rootElement, "drawio", upstream),
      await exportDiagram(rootElement, "sparx", upstream),
      parsed,
      await layoutProcess(parsed[0].proc, upstream, policy),
    ]);
  });
}

test("formatted export preserves accepted sequence flow endpoints", async () => {
  const xml = twoTasks.replace('<task id="LX-T"', '<endEvent id="LX-T"').replace('</task>', '</endEvent>')
    .replace('<task id="LX-U"', '<startEvent id="LX-U"').replace('</task>', '</startEvent>');
  const options = { businessPolicy: policy };
  const { rootElement } = await parseDefinitions(xml, options);
  const bytes = await exportDiagram(rootElement, "drawio", options);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "ecffab9db6215d27d2e69dab6cada1f7c030ab8b178d8017df49ddd77213e909");
});

test("a legacy selected weight controls application badge sizing in layout", async () => {
  const legacy = structuredClone(fixturePolicy);
  legacy.classification.annotationRoles.find(rule => rule.role === "application").prefix = "[LX-A]";
  legacy.presentation.looks.find(value => value.alias === look).tokens.appLabelWeight = 300;
  const xml = singleApp.replace("mixedCase", "WideApplicationLabel");
  const [{ proc }] = parseProcesses(xml, legacy, { profile: look });
  const [light, bold] = await Promise.all([
    layoutProcess(proc, { profile: look }, legacy),
    layoutProcess(proc, { profile: look, tokens: { appLabelWeight: 700 } }, legacy),
  ]);
  assert.ok(light.apps["LX-T"].w < bold.apps["LX-T"].w);
});

// --- review 5: main-accepted inputs keep their bytes; new features reach both exporters ---------

const sha = value => createHash("sha256").update(value).digest("hex");
const linkedApp = singleApp.replace("</di:BPMNPlane>",
  '<di:BPMNEdge id="LX-Link-DI" bpmnElement="LX-Link" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="40" y="58"/><d:waypoint x="40" y="70"/></di:BPMNEdge></di:BPMNPlane>');
const appRule = policy.classification.annotationRoles.find(rule => rule.role === "application");
const appPrefix = `${appRule.prefix}${policy.classification.insertSeparator}`;
const docRule = policy.classification.annotationRoles.find(rule => rule.role === "document");
const docPrefix = `${docRule.prefix}${policy.classification.insertSeparator}`;
const relationPair = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  id="LX-Defs" targetNamespace="urn:lx:test"><process id="LX-P">
    <laneSet id="LX-Lanes">
      <lane id="LX-Ext" name="External"><documentation>{"lx":{"band":"LX-X"}}</documentation><flowNodeRef>LX-C1</flowNodeRef></lane>
      <lane id="LX-Role" name="Role"><documentation>{"lx":{"band":"LX-R"}}</documentation><flowNodeRef>LX-T</flowNodeRef></lane>
    </laneSet>
    <task id="LX-T" name="Step"><dataOutputAssociation id="LX-AO"><targetRef>LX-D</targetRef></dataOutputAssociation></task>
    <dataObject id="LX-Obj"/><dataObjectReference id="LX-D" name="Record" dataObjectRef="LX-Obj"/>
    <ioSpecification><dataInput id="LX-I" name="Input"/><inputSet id="LX-IS"><dataInputRefs>LX-I</dataInputRefs></inputSet><outputSet id="LX-OS"/></ioSpecification>
    <callActivity id="LX-C1" name="External call"/>
    <association id="LX-X4" sourceRef="LX-C1" targetRef="LX-I" associationDirection="One"/>
  </process>
  <di:BPMNDiagram id="LX-Diag"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-P">
    <di:BPMNShape id="LX-Ext-DI" bpmnElement="LX-Ext" isHorizontal="true"><dc:Bounds x="0" y="120" width="400" height="120"/></di:BPMNShape>
    <di:BPMNShape id="LX-Role-DI" bpmnElement="LX-Role" isHorizontal="true"><dc:Bounds x="0" y="0" width="400" height="120"/></di:BPMNShape>
    <di:BPMNShape id="LX-T-DI" bpmnElement="LX-T"><dc:Bounds x="10" y="10" width="120" height="60"/></di:BPMNShape>
    <di:BPMNShape id="LX-D-DI" bpmnElement="LX-D"><dc:Bounds x="220" y="10" width="36" height="50"/></di:BPMNShape>
    <di:BPMNShape id="LX-I-DI" bpmnElement="LX-I"><dc:Bounds x="10" y="140" width="36" height="50"/></di:BPMNShape>
    <di:BPMNShape id="LX-C1-DI" bpmnElement="LX-C1"><dc:Bounds x="220" y="140" width="120" height="60"/></di:BPMNShape>
    <di:BPMNEdge id="LX-AO-DI" bpmnElement="LX-AO"><di:waypoint x="130" y="40"/><di:waypoint x="220" y="35"/></di:BPMNEdge>
    <di:BPMNEdge id="LX-X4-DI" bpmnElement="LX-X4"><di:waypoint x="220" y="170"/><di:waypoint x="46" y="165"/></di:BPMNEdge>
  </di:BPMNPlane></di:BPMNDiagram></definitions>`;

test("M1: a stored data output association keeps its main paint beside a configured class", { timeout: 120000 }, async () => {
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-plain-data-association", page => page.evaluate(() => window.plainDataAssociation()),
    { source: relationPair, policy, look, tokens: { dataLinkArrow: true } });
  assert.deepEqual(result.editor, result.static);
  // Saved outputs captured from c719c764 with the same input and policy.
  const stored = { dash: "5 5", fill: "rgb(19, 19, 19)", path: "M0 0L10 5L0 10L2.5 5Z", stroke: "rgb(19, 19, 19)" };
  assert.deepEqual([result.editor.stored, result.static.stored], [stored, stored]);
  assert.equal(sha(JSON.stringify([result.editor.stored, result.static.stored])),
    "9fd341d9d16bfe47b772397a4685ddee6b15bd743d9ed0ada2f75b36a67a9336");
});

test("M2: a stored application badge keeps its main geometry and export bytes", { timeout: 120000 }, async () => {
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-stored-badge", page => page.evaluate(() => window.existingBadge()), { source: linkedApp, policy, look });
  // Saved outputs captured from c719c764 with the same input and policy.
  const badge = { count: 1, position: "translate(5 48)", width: 90, height: 22, weight: "700", lines: ["MIXEDCA", "SE"] };
  assert.deepEqual(result, { editor: badge, static: badge });
  assert.equal(sha(JSON.stringify([result.editor, result.static])),
    "c512a2e95040ed136ea32434b3f932ffacced2ce7ec45b35d553aae7d953fd73");
  const options = { businessPolicy: policy };
  const { rootElement } = await parseDefinitions(linkedApp, options);
  assert.equal(sha(await exportDiagram(rootElement, "drawio", options)),
    "291e18059f24d226f9e9949560468febaac830549d395202cf8228b98e59ec91");
});

for (const [weight, fontStyle] of [[300, "0"], [700, "1"]]) {
  test(`M3: the resolved application weight ${weight} is serialized by both formatted exporters`, async () => {
    const presentation = { profile: look, tokens: { appLabelWeight: weight } };
    const options = { businessPolicy: policy, ...presentation };
    const { rootElement } = await parseDefinitions(linkedApp, options);
    const [{ proc }] = parseProcesses(linkedApp, policy, presentation);
    const task = proc.lanes.flatMap(lane => lane.nodes).find(node => node.label === "LX-T");
    const fitted = task.application;
    const cells = parser.parseFromString(new TextDecoder().decode(await exportDiagram(rootElement, "drawio", options)), "application/xml");
    const host = cells.querySelector('mxCell[value="Step"]');
    const app = cells.querySelector(`mxCell[parent="${host.id}"]`);
    assert.equal(app.getAttribute("value"), fitted);
    assert.match(app.getAttribute("style"), new RegExp(`fontStyle=${fontStyle};$`));
    const sparx = new TextDecoder().decode(await exportDiagram(rootElement, "sparx", options));
    assert.ok(sparx.includes(`<bpmn:text>${appPrefix}${fitted}</bpmn:text>`), sparx);
  });
}

const configuredRelations = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  id="LX-Defs" targetNamespace="urn:lx:test"><process id="LX-P">
    <laneSet id="LX-Lanes">
      <lane id="LX-Ext" name="External"><documentation>{"lx":{"band":"LX-X"}}</documentation><flowNodeRef>LX-C1</flowNodeRef></lane>
      <lane id="LX-Role" name="Role"><documentation>{"lx":{"band":"LX-R"}}</documentation><flowNodeRef>LX-T</flowNodeRef></lane>
    </laneSet>
    <task id="LX-T" name="Step"/><callActivity id="LX-C1" name="External call"/>
    <ioSpecification><dataInput id="LX-I" name="Input"/><inputSet id="LX-IS"><dataInputRefs>LX-I</dataInputRefs></inputSet><outputSet id="LX-OS"/></ioSpecification>
    <textAnnotation id="LX-Doc"><text>${docPrefix}Manual</text></textAnnotation>
    <association id="LX-X1" sourceRef="LX-C1" targetRef="LX-I" associationDirection="One"/>
    <association id="LX-X2" sourceRef="LX-Doc" targetRef="LX-T" associationDirection="One"/>
  </process>
  <di:BPMNDiagram id="LX-D"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-P">
    <di:BPMNShape id="LX-Ext-DI" bpmnElement="LX-Ext" isHorizontal="true"><dc:Bounds x="0" y="120" width="400" height="120"/></di:BPMNShape>
    <di:BPMNShape id="LX-Role-DI" bpmnElement="LX-Role" isHorizontal="true"><dc:Bounds x="0" y="0" width="400" height="120"/></di:BPMNShape>
    <di:BPMNShape id="LX-T-DI" bpmnElement="LX-T"><dc:Bounds x="10" y="10" width="120" height="60"/></di:BPMNShape>
    <di:BPMNShape id="LX-C1-DI" bpmnElement="LX-C1"><dc:Bounds x="220" y="140" width="120" height="60"/></di:BPMNShape>
    <di:BPMNShape id="LX-I-DI" bpmnElement="LX-I"><dc:Bounds x="10" y="140" width="36" height="50"/></di:BPMNShape>
    <di:BPMNShape id="LX-Doc-DI" bpmnElement="LX-Doc"><dc:Bounds x="220" y="10" width="90" height="30"/></di:BPMNShape>
    <di:BPMNEdge id="LX-X1-DI" bpmnElement="LX-X1" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="220" y="170"/><d:waypoint x="46" y="165"/></di:BPMNEdge>
    <di:BPMNEdge id="LX-X2-DI" bpmnElement="LX-X2" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="220" y="25"/><d:waypoint x="130" y="40"/></di:BPMNEdge>
  </di:BPMNPlane></di:BPMNDiagram></definitions>`;

test("M4: configured relation paint resolves once and reaches both formatted exporters", async () => {
  const presentation = { profile: look, tokens: { dataLinkArrow: true, dataLinkDash: "7 4", docLinkArrow: "none" } };
  const options = { businessPolicy: policy, ...presentation };
  const { rootElement } = await parseDefinitions(configuredRelations, options);
  const cells = parser.parseFromString(new TextDecoder().decode(await exportDiagram(rootElement, "drawio", options)), "application/xml");
  const vertices = [...cells.querySelectorAll("mxCell")];
  const label = new Map(vertices.map(cell => [cell.id, cell.getAttribute("value")]));
  const edgeCells = vertices.filter(cell => cell.getAttribute("edge") === "1");
  assert.equal(edgeCells.length, 2);
  const paint = edgeCells.map(cell => {
    const style = Object.fromEntries(cell.getAttribute("style").split(";").filter(part => part.includes("=")).map(part => part.split("=")));
    return [`${label.get(cell.getAttribute("source"))}->${label.get(cell.getAttribute("target"))}`,
      style.startArrow, style.endArrow, style.endFill, style.dashed, style.dashPattern ?? ""];
  });
  assert.deepEqual(paint.sort(), [
    ["External call->Input", "none", "open", "0", "1", "7 4"],
    ["Manual->Step", "none", "none", "0", "1", "5 5"],
  ].sort());
  const sparx = parser.parseFromString(new TextDecoder().decode(await exportDiagram(rootElement, "sparx", options)), "application/xml");
  const associations = [...sparx.getElementsByTagName("*")].filter(element => element.localName === "association")
    .map(element => [element.getAttribute("sourceRef"), element.getAttribute("targetRef"), element.getAttribute("associationDirection")]);
  assert.deepEqual(associations.sort(), [["External_call", "Input", "One"], ["Manual", "Step", "None"]]);
});

const fixtureAppRule = fixturePolicy.classification.annotationRoles.find(rule => rule.role === "application");
const fixtureAppPrefix = `${fixtureAppRule.prefix}${fixturePolicy.classification.insertSeparator}`;
const pooledApp = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  id="LX-Defs" targetNamespace="urn:lx:test">
  <collaboration id="LX-Collab"><participant id="LX-Pool" name="Pool" processRef="LX-P"/></collaboration>
  <process id="LX-P"><laneSet id="LX-Lanes"><lane id="LX-Lane" name="Role"><flowNodeRef>LX-T</flowNodeRef></lane></laneSet>
    <task id="LX-T" name="Step"/>
    <textAnnotation id="LX-App"><text>${fixtureAppPrefix}wideMixedCaseApplication</text></textAnnotation>
    <association id="LX-Link" sourceRef="LX-App" targetRef="LX-T"/>
  </process>
  <di:BPMNDiagram id="LX-D"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-Collab">
    <di:BPMNShape id="LX-Pool-DI" bpmnElement="LX-Pool" isHorizontal="true"><dc:Bounds x="0" y="0" width="600" height="220"/></di:BPMNShape>
    <di:BPMNShape id="LX-Lane-DI" bpmnElement="LX-Lane" isHorizontal="true"><dc:Bounds x="30" y="0" width="570" height="220"/></di:BPMNShape>
    <di:BPMNShape id="LX-T-DI" bpmnElement="LX-T"><dc:Bounds x="60" y="60" width="120" height="60"/></di:BPMNShape>
    <di:BPMNShape id="LX-App-DI" bpmnElement="LX-App"><dc:Bounds x="70" y="110" width="90" height="22"/></di:BPMNShape>
    <di:BPMNEdge id="LX-Link-DI" bpmnElement="LX-Link" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="115" y="110"/><d:waypoint x="115" y="120"/></di:BPMNEdge>
  </di:BPMNPlane></di:BPMNDiagram></definitions>`;

test("M5: editor auto-layout applies the runtime application typography", { timeout: 120000 }, async () => {
  const legacy = structuredClone(fixturePolicy);
  legacy.presentation.looks.find(value => value.alias === look).tokens.appLabelWeight = 700;
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-legacy-layout", page => page.evaluate(() => window.applicationLayout()),
    { source: pooledApp, policy: legacy, look, tokens: { appLabelWeight: 300 } });
  assert.ok(result.changed > 0);
  assert.equal(result.badge.weight, "300");
  assert.deepEqual([result.annotation.w, result.annotation.h], result.layout);
  assert.deepEqual([result.badge.width, result.badge.height], result.layout);
});

test("M6: a duplicate stored DI edge keeps main export bytes", async () => {
  const duplicated = twoTasks.replace("</di:BPMNPlane>",
    '<di:BPMNEdge id="LX-F2-DI" bpmnElement="LX-F" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="130" y="40"/><d:waypoint x="160" y="40"/></di:BPMNEdge></di:BPMNPlane>');
  const options = { businessPolicy: policy };
  const { rootElement } = await parseDefinitions(duplicated, options);
  // Saved output captured from c719c764 with the same input and policy: the last edge wins.
  assert.equal(sha(await exportDiagram(rootElement, "drawio", options)),
    "cb14ed42f5292f143eac1202a63c93259d8b2a87f3710603a911eeba22ff749f");
});

// --- review 6: wider executable spellings, hidden application links and one row per relation class ----

const executableSpelling = singleTask.replace('<process id="LX-P">', '<process id="LX-P" isExecutable="1">');

test("R6-M3: the wider executable spelling stays out of the model and its native bytes", async () => {
  const options = { businessPolicy: policy };
  const { rootElement } = await parseDefinitions(executableSpelling, options);
  assert.equal(rootElement.rootElements[0].isExecutable, false);
  const reader = await createModdle(options).fromXML(executableSpelling);
  assert.equal(reader.rootElement.rootElements[0].isExecutable, false);
  // Saved output captured from c719c764 with the same input and policy.
  assert.equal(sha(await exportDiagram(rootElement, "bpmn", options)),
    "8a3d5903366fd128b9a6763da99ed469c73f632549fd67e34393949f9bd3a7f0");
  const companion = await parseDefinitions(source.replace('isExecutable="false"', 'isExecutable="1"'), options);
  await assert.rejects(exportDiagram(companion.rootElement, "drawio", options), { code: "multiple-participants" });
});

test("R6-M4: a hidden application link keeps main's leniency for its stored DI", async () => {
  const options = { businessPolicy: policy };
  const stored = linkedApp.replace('bpmnElement="LX-Link"', 'bpmnElement="LX-Link" sourceElement="LX-T-DI"');
  const { rootElement } = await parseDefinitions(stored, options);
  // Saved outputs captured from c719c764 with the same input and policy.
  assert.equal(sha(await exportDiagram(rootElement, "drawio", options)),
    "291e18059f24d226f9e9949560468febaac830549d395202cf8228b98e59ec91");
  assert.equal(sha(await exportDiagram(rootElement, "sparx", options)),
    "3206db4c46374a9a76e3f9e4c99fad6367127100569af5e2286b2cafbb35500d");
});

const legacyApplications = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  id="LX-Defs" targetNamespace="urn:lx:test"><process id="LX-P">
    <task id="LX-T" name="Step"/>
    <textAnnotation id="LX-App1"><text>${fixtureAppPrefix}oneLabel</text></textAnnotation>
    <textAnnotation id="LX-App2"><text>${fixtureAppPrefix}twoLabel</text></textAnnotation>
    <association id="LX-Link1" sourceRef="LX-App1" targetRef="LX-T"/>
    <association id="LX-Link2" sourceRef="LX-App2" targetRef="LX-T"/>
  </process>
  <di:BPMNDiagram id="LX-D"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-P">
    <di:BPMNShape id="LX-T-DI" bpmnElement="LX-T"><dc:Bounds x="10" y="10" width="240" height="60"/></di:BPMNShape>
    <di:BPMNShape id="LX-App1-DI" bpmnElement="LX-App1"><dc:Bounds x="10" y="76" width="90" height="22"/></di:BPMNShape>
    <di:BPMNShape id="LX-App2-DI" bpmnElement="LX-App2"><dc:Bounds x="10" y="104" width="90" height="22"/></di:BPMNShape>
    <di:BPMNEdge id="LX-Link1-DI" bpmnElement="LX-Link1" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="55" y="76"/><d:waypoint x="55" y="70"/></di:BPMNEdge>
    <di:BPMNEdge id="LX-Link2-DI" bpmnElement="LX-Link2" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="55" y="104"/><d:waypoint x="55" y="70"/></di:BPMNEdge>
  </di:BPMNPlane></di:BPMNDiagram></definitions>`;

test("R6-M1: a legacy policy keeps one badge per stored application and main geometry", { timeout: 120000 }, async () => {
  const legacy = structuredClone(fixturePolicy);
  assert.equal(legacy.classification.metadata, undefined);
  const expected = (position, lines) => ({ position, width: 84, height: 28, weight: "700", lines });
  // Saved geometry captured from c719c764 with the same input and policy.
  const boxes = [expected("translate(33.5 51)", ["oneLab", "el"]), expected("translate(122.5 51)", ["twoLab", "el"])];
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-legacy-applications", page => page.evaluate(() => window.applicationBadges()),
    { source: legacyApplications, policy: legacy, look });
  assert.deepEqual([result.editor, result.static], [boxes, boxes]);
  const parsed = parseProcesses(legacyApplications, legacy);
  const [{ proc }] = parsed;
  // Saved outputs captured from c719c764 with the same input and policy.
  assert.deepEqual([sha(JSON.stringify(parsed)), sha(JSON.stringify(await layoutProcess(proc, {}, legacy)))],
    ["982008dead4a2fcfafeded3264f38e21b0d9f9d18d2afd8e5fcb0543ac5c2e5e",
      "350559088c8834953462cd92e7852c050b1b2bc97c8b00ea4d47116d82c0de94"]);
  const { rootElement } = await parseDefinitions(legacyApplications, { businessPolicy: legacy });
  for (const format of ["drawio", "sparx"]) {
    await assert.rejects(exportDiagram(rootElement, format, { businessPolicy: legacy }), { code: "unsupported-element" });
  }
});

const relationClasses = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  id="LX-Defs" targetNamespace="urn:lx:test"><process id="LX-P">
    <laneSet id="LX-Lanes">
      <lane id="LX-Ext" name="External"><documentation>{"lx":{"band":"LX-X"}}</documentation><flowNodeRef>LX-C1</flowNodeRef></lane>
      <lane id="LX-Role" name="Role"><documentation>{"lx":{"band":"LX-R"}}</documentation><flowNodeRef>LX-S</flowNodeRef><flowNodeRef>LX-T</flowNodeRef></lane>
    </laneSet>
    <startEvent id="LX-S" name="Start"/><task id="LX-T" name="Step"/>
    <callActivity id="LX-C1" name="External call"/>
    <ioSpecification><dataInput id="LX-I" name="Input"/><inputSet id="LX-IS"><dataInputRefs>LX-I</dataInputRefs></inputSet><outputSet id="LX-OS"/></ioSpecification>
    <textAnnotation id="LX-Doc"><text>${docPrefix}Manual</text></textAnnotation>
    <association id="LX-K1" sourceRef="LX-C1" targetRef="LX-I" associationDirection="One"/>
    <association id="LX-K2" sourceRef="LX-Doc" targetRef="LX-T" associationDirection="One"/>
    <association id="LX-K3" sourceRef="LX-C1" targetRef="LX-S" associationDirection="One"/>
    <association id="LX-K4" sourceRef="LX-T" targetRef="LX-C1" associationDirection="None"/>
  </process>
  <di:BPMNDiagram id="LX-D"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-P">
    <di:BPMNShape id="LX-Ext-DI" bpmnElement="LX-Ext" isHorizontal="true"><dc:Bounds x="0" y="120" width="560" height="120"/></di:BPMNShape>
    <di:BPMNShape id="LX-Role-DI" bpmnElement="LX-Role" isHorizontal="true"><dc:Bounds x="0" y="0" width="560" height="120"/></di:BPMNShape>
    <di:BPMNShape id="LX-T-DI" bpmnElement="LX-T"><dc:Bounds x="200" y="10" width="120" height="60"/></di:BPMNShape>
    <di:BPMNShape id="LX-S-DI" bpmnElement="LX-S"><dc:Bounds x="60" y="10" width="36" height="36"/></di:BPMNShape>
    <di:BPMNShape id="LX-C1-DI" bpmnElement="LX-C1"><dc:Bounds x="400" y="140" width="120" height="60"/></di:BPMNShape>
    <di:BPMNShape id="LX-I-DI" bpmnElement="LX-I"><dc:Bounds x="200" y="140" width="36" height="50"/></di:BPMNShape>
    <di:BPMNShape id="LX-Doc-DI" bpmnElement="LX-Doc"><dc:Bounds x="420" y="10" width="90" height="30"/></di:BPMNShape>
    <di:BPMNEdge id="LX-K1-DI" bpmnElement="LX-K1" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="400" y="170"/><d:waypoint x="236" y="165"/></di:BPMNEdge>
    <di:BPMNEdge id="LX-K2-DI" bpmnElement="LX-K2" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="420" y="25"/><d:waypoint x="320" y="40"/></di:BPMNEdge>
    <di:BPMNEdge id="LX-K3-DI" bpmnElement="LX-K3" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="400" y="150"/><d:waypoint x="96" y="46"/></di:BPMNEdge>
    <di:BPMNEdge id="LX-K4-DI" bpmnElement="LX-K4" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><d:waypoint x="200" y="40"/><d:waypoint x="400" y="140"/></di:BPMNEdge>
  </di:BPMNPlane></di:BPMNDiagram></definitions>`;

const associationRows = bytes => [...parser.parseFromString(new TextDecoder().decode(bytes), "application/xml").getElementsByTagName("*")]
  .filter(element => element.localName === "association")
  .map(element => [`${element.getAttribute("sourceRef")}->${element.getAttribute("targetRef")}`, element.getAttribute("associationDirection")]);

test("R6-M2: a configured trigger keeps its stored direction in the Sparx file", async () => {
  const options = { businessPolicy: policy, profile: look, tokens: { dataLinkArrow: true, dataLinkDash: "7 4", docLinkArrow: "none" } };
  const { rootElement } = await parseDefinitions(relationClasses, options);
  assert.deepEqual(associationRows(await exportDiagram(rootElement, "sparx", options)),
    [["External_call->Start", "One"], ["External_call->Input", "One"], ["Manual->Step", "None"], ["Step->External_call", "None"]]);
});

for (const [selection, tokens, drawio, sparx] of [
  ["first relation tokens", { dataLinkArrow: true, dataLinkDash: "7 4", docLinkArrow: "none" }, [
    ["External call->Start", "none", "block", "1", "0", ""],
    ["External call->Input", "none", "open", "0", "1", "7 4"],
    ["Manual->Step", "none", "none", "0", "1", "5 5"],
    ["Step->External call", "none", "none", "0", "1", "1 2"],
  ], [["External_call->Start", "One"], ["External_call->Input", "One"], ["Manual->Step", "None"], ["Step->External_call", "None"]]],
  ["second relation tokens", { dataLinkArrow: false, dataLinkDash: "3 1", docLinkArrow: "triangle-open" }, [
    ["External call->Start", "none", "block", "1", "0", ""],
    ["External call->Input", "none", "none", "0", "1", "3 1"],
    ["Manual->Step", "none", "block", "0", "1", "5 5"],
    ["Step->External call", "none", "none", "0", "1", "1 2"],
  ], [["External_call->Start", "One"], ["External_call->Input", "None"], ["Manual->Step", "One"], ["Step->External_call", "None"]]],
]) test(`R6-N1: every configured relation class serializes its own row with the ${selection}`, async () => {
  const options = { businessPolicy: policy, profile: look, tokens };
  const { rootElement } = await parseDefinitions(relationClasses, options);
  const cells = [...parser.parseFromString(new TextDecoder().decode(await exportDiagram(rootElement, "drawio", options)), "application/xml")
    .querySelectorAll("mxCell")];
  const label = new Map(cells.map(cell => [cell.id, cell.getAttribute("value")]));
  const edgeCells = cells.filter(cell => cell.getAttribute("edge") === "1");
  assert.equal(edgeCells.length, drawio.length);
  const painted = edgeCells.map(cell => {
    const style = Object.fromEntries(cell.getAttribute("style").split(";").filter(part => part.includes("=")).map(part => part.split("=")));
    return [`${label.get(cell.getAttribute("source"))}->${label.get(cell.getAttribute("target"))}`,
      style.startArrow, style.endArrow, style.endFill, style.dashed, style.dashPattern ?? ""];
  });
  assert.deepEqual(painted.sort(), [...drawio].sort());
  const sparxRows = associationRows(await exportDiagram(rootElement, "sparx", options));
  assert.equal(sparxRows.length, sparx.length);
  assert.deepEqual(sparxRows.sort(), [...sparx].sort());
});

// --- review 7: whitespace executable flags, gated badge grouping, layout compatibility and dash validation ---

test("R7-M1: whitespace-padded executable flags stay out of the model and native bytes while blocking companion admission", async () => {
  const options = { businessPolicy: policy };
  for (const flag of [" true ", "\ttrue\n", " 1 "]) {
    const xml = singleTask.replace('<process id="LX-P">', `<process id="LX-P" isExecutable="${flag}">`);
    const { rootElement } = await parseDefinitions(xml, options);
    assert.equal(rootElement.rootElements[0].isExecutable, false);
    const moddle = await createModdle(options).fromXML(xml);
    assert.equal(moddle.rootElement.rootElements[0].isExecutable, false);
    // Saved output captured from c719c764 with the same input and policy.
    assert.equal(sha(await exportDiagram(rootElement, "bpmn", options)),
      "8a3d5903366fd128b9a6763da99ed469c73f632549fd67e34393949f9bd3a7f0");
    const companionXml = source.replace('isExecutable="false"', `isExecutable="${flag}"`);
    const parsed = await parseDefinitions(companionXml, options);
    await assert.rejects(exportDiagram(parsed.rootElement, "drawio", options), { code: "multiple-participants" });
    const viaModdle = await createModdle(options).fromXML(companionXml);
    assert.equal(viaModdle.elementsById["LX-Other"].isExecutable, false);
    await assert.rejects(exportDiagram(viaModdle.rootElement, "drawio", options), { code: "multiple-participants" });
  }
});

const normalizeSvgInstance = svg => svg.replace(/bc[0-9a-z]+-annotated-/g, "bc-annotated-");
const normalizeSvg = svg => normalizeSvgInstance(svg).replace(/marker-[0-9a-z]+/g, "marker-id");
const metaApplications = legacyApplications.replaceAll(fixtureAppPrefix, appPrefix);

test("R7-M2: metadata-enabled policy without an explicit new feature keeps main two-badge SVGs", { timeout: 120000 }, async () => {
  const metaOnly = structuredClone(policy);
  delete metaOnly.presentation.callMarker;
  assert.ok(metaOnly.classification.metadata);
  const expected = [
    { position: "translate(34 51)", width: 83, height: 30, weight: "700", lines: ["ONELAB", "EL"] },
    { position: "translate(122 51)", width: 84, height: 30, weight: "700", lines: ["TWOLAB", "EL"] },
  ];
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-meta-only-applications", page => page.evaluate(() => window.applicationBadgesWithSvg()),
    { source: metaApplications, policy: metaOnly, look });
  // Saved badges and normalized SVG bytes captured from c719c764 with the same input and policy.
  assert.deepEqual([result.editor, result.static], [expected, expected]);
  assert.deepEqual([sha(normalizeSvgInstance(result.editorSvg)), sha(normalizeSvgInstance(result.staticSvg))],
    Array(2).fill("e07a63b28010c190a927e7b6f57849158c9f20deabd0493bb6fd7bb3d3455090"));
  const { rootElement } = await parseDefinitions(metaApplications, { businessPolicy: metaOnly });
  for (const format of ["drawio", "sparx"]) {
    await assert.rejects(exportDiagram(rootElement, format, { businessPolicy: metaOnly }), { code: "unsupported-element" });
  }
});

test("R7-M2: legacy multi-badge runtime typography fits each badge independently without grouping", { timeout: 120000 }, async () => {
  const legacy = structuredClone(fixturePolicy);
  assert.equal(legacy.classification.metadata, undefined);
  const { result: baseline } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-legacy-multi-baseline", page => page.evaluate(() => window.applicationBadgesWithSvg()),
    { source: legacyApplications, policy: legacy, look });
  // Saved normalized SVG bytes captured from c719c764 with the same legacy input and policy.
  assert.deepEqual([sha(normalizeSvgInstance(baseline.editorSvg)), sha(normalizeSvgInstance(baseline.staticSvg))],
    Array(2).fill("f979f355d03b596eb55105e2333ac637a2a69ea942f6aaeaeab747f53b0a272b"));
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-legacy-multi-typography", page => page.evaluate(() => window.applicationBadges()),
    { source: legacyApplications, policy: legacy, look, tokens: { appLabelWeight: 300 } });
  assert.deepEqual(result.editor, result.static);
  assert.equal(result.editor.length, 2);
  assert.deepEqual(result.editor.map(badge => badge.weight), ["300", "300"]);
  assert.deepEqual(result.editor.map(badge => badge.lines), [["oneLabel"], ["twoLabel"]]);
  assert.notEqual(result.editor[0].position, result.editor[1].position);
  const { rootElement } = await parseDefinitions(legacyApplications, { businessPolicy: legacy, profile: look, tokens: { appLabelWeight: 300 } });
  for (const format of ["drawio", "sparx"]) {
    await assert.rejects(exportDiagram(rootElement, format, { businessPolicy: legacy, profile: look, tokens: { appLabelWeight: 300 } }),
      { code: "unsupported-element" });
  }
});

const bothDocXml = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
    xmlns:d="http://www.omg.org/spec/DD/20100524/DI" id="LX-Defs" targetNamespace="urn:lx:test">
    <process id="LX-P">
      <laneSet id="LX-Lanes"><lane id="LX-Role" name="Role"><documentation>{"lx":{"band":"LX-R"}}</documentation><flowNodeRef>LX-T</flowNodeRef></lane></laneSet>
      <task id="LX-T" name="Step"/>
      <textAnnotation id="LX-Doc"><text>${docPrefix}Manual</text></textAnnotation>
      <association id="LX-Both" sourceRef="LX-Doc" targetRef="LX-T" associationDirection="Both"/>
    </process>
    <di:BPMNDiagram id="LX-Diag"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-P">
      <di:BPMNShape id="LX-Role-DI" bpmnElement="LX-Role" isHorizontal="true"><dc:Bounds x="0" y="0" width="400" height="200"/></di:BPMNShape>
      <di:BPMNShape id="LX-T-DI" bpmnElement="LX-T"><dc:Bounds x="40" y="40" width="120" height="60"/></di:BPMNShape>
      <di:BPMNShape id="LX-Doc-DI" bpmnElement="LX-Doc"><dc:Bounds x="220" y="40" width="90" height="40"/></di:BPMNShape>
      <di:BPMNEdge id="LX-Both-DI" bpmnElement="LX-Both"><d:waypoint x="220" y="60"/><d:waypoint x="160" y="70"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram></definitions>`;

test("R7-M3: metadata-enabled document association with Both keeps main layout while export still rejects it", async () => {
  const parsed = parseProcesses(bothDocXml, policy);
  assert.deepEqual(parsed[0].proc.connections, [{ id: "LX-Both", source: "LX-Doc", target: "LX-T", kind: "document" }]);
  // Saved outputs captured from c719c764 with the same input and policy.
  assert.deepEqual([sha(JSON.stringify(parsed)), sha(JSON.stringify(await layoutProcess(parsed[0].proc, {}, policy)))], [
    "7668a5117be22b98da7f6eedb0bed446e21d8d668410aea411a4d021b3e430d3",
    "f7323d7049d08f3a9b4445b110153e7ab78213607abb2c96ef3537a7c8bc603b",
  ]);
  const options = { businessPolicy: policy };
  const { rootElement } = await parseDefinitions(bothDocXml, options);
  for (const format of ["drawio", "sparx"]) {
    await assert.rejects(exportDiagram(rootElement, format, options), { code: "unsupported-element", ids: ["LX-Both"] });
  }
});

test("R7-N1: dataLinkDash requires a numeric dash list in schema and runtime while docLinkDash stays compatible", async () => {
  for (const valid of ["7 4", "4", "2.5 1.5", "0 4"]) {
    const configured = structuredClone(policy);
    configured.presentation.looks.find(value => value.alias === look).tokens.dataLinkDash = valid;
    assert.equal(readBusinessPolicy(JSON.stringify(configured)).presentation.looks.find(value => value.alias === look).tokens.dataLinkDash, valid);
  }
  // Historical docLinkDash keeps accepting existing nonempty strings.
  const historicDoc = structuredClone(policy);
  historicDoc.presentation.looks.find(value => value.alias === look).tokens.docLinkDash = "5,5";
  assert.equal(readBusinessPolicy(JSON.stringify(historicDoc)).presentation.looks.find(value => value.alias === look).tokens.docLinkDash, "5,5");
  const malformed = ["", "7 4;endArrow=none", "7,4", "-1 2", "abc", " 7 4", "7 4 "];
  for (const value of malformed) {
    const configured = structuredClone(policy);
    configured.presentation.looks.find(item => item.alias === look).tokens.dataLinkDash = value;
    assert.throws(() => readBusinessPolicy(JSON.stringify(configured)), { code: "profile-schema" });
  }
  const { rootElement } = await parseDefinitions(configuredRelations, { businessPolicy: policy });
  for (const format of ["drawio", "sparx"]) {
    await assert.rejects(exportDiagram(rootElement, format, { businessPolicy: policy, profile: look, tokens: { dataLinkDash: "7 4;endArrow=none" } }),
      { code: "profile-schema" });
    const rawPolicy = structuredClone(policy);
    rawPolicy.presentation.looks.find(item => item.alias === look).tokens.dataLinkDash = "7 4;endArrow=none";
    await assert.rejects(exportDiagram(rootElement, format, { businessPolicy: rawPolicy, profile: look }),
      { code: "profile-schema" });
  }
});

test("R7M-M1: historical artifacts with facts lanes keep main first-incident selection under metadata", async () => {
  const metaFixturePolicy = {
    ...fixturePolicy,
    classification: { ...fixturePolicy.classification, metadata: policy.classification.metadata },
  };
  const options = { ...fixtureOptions, businessPolicy: metaFixturePolicy };
  const fixtureDocRule = fixturePolicy.classification.annotationRoles.find(rule => rule.role === "document");
  const fixtureDocPrefix = `${fixtureDocRule.prefix}${fixturePolicy.classification.insertSeparator}`;
  const extTag = fixturePolicy.exportFacts.extensionType;
  const laneProp = fixturePolicy.exportFacts.properties.lane;
  const info = laneId => `<extensionElements><${extTag} ${laneProp}="${laneId}"/></extensionElements>`;

  const itemWithEarlierDoc = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:${fixtureDescriptor.prefix}="${fixtureDescriptor.uri}"
    xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
    xmlns:d="http://www.omg.org/spec/DD/20100524/DI" id="LX-Defs" targetNamespace="urn:lx:test">
    <process id="LX-P">
      <laneSet id="LX-LS"><lane id="LX-L1" name="L1"><flowNodeRef>LX-T</flowNodeRef></lane></laneSet>
      <task id="LX-T" name="Step"><dataOutputAssociation id="LX-DO"><targetRef>LX-D</targetRef></dataOutputAssociation></task>
      <dataObject id="LX-Obj"/><dataObjectReference id="LX-D" name="Item" dataObjectRef="LX-Obj">${info("LX-L1")}</dataObjectReference>
      <textAnnotation id="LX-Doc">${info("LX-L1")}<text>${fixtureDocPrefix}Manual</text></textAnnotation>
      <association id="LX-A1" sourceRef="LX-Doc" targetRef="LX-D" associationDirection="One"/>
    </process>
    <di:BPMNDiagram id="LX-Diag"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-P">
      <di:BPMNShape id="LX-L1-DI" bpmnElement="LX-L1" isHorizontal="true"><dc:Bounds x="0" y="0" width="400" height="200"/></di:BPMNShape>
      <di:BPMNShape id="LX-T-DI" bpmnElement="LX-T"><dc:Bounds x="40" y="40" width="120" height="60"/></di:BPMNShape>
      <di:BPMNShape id="LX-D-DI" bpmnElement="LX-D"><dc:Bounds x="200" y="40" width="36" height="50"/></di:BPMNShape>
      <di:BPMNShape id="LX-Doc-DI" bpmnElement="LX-Doc"><dc:Bounds x="280" y="40" width="90" height="40"/></di:BPMNShape>
      <di:BPMNEdge id="LX-DO-DI" bpmnElement="LX-DO"><d:waypoint x="160" y="70"/><d:waypoint x="200" y="65"/></di:BPMNEdge>
      <di:BPMNEdge id="LX-A1-DI" bpmnElement="LX-A1"><d:waypoint x="280" y="60"/><d:waypoint x="236" y="65"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram></definitions>`;
  const parsedA = await parseDefinitions(itemWithEarlierDoc, options);
  await assert.rejects(exportDiagram(parsedA.rootElement, "drawio", options), { code: "invalid-semantics", ids: ["LX-D"] });

  const docWithTwoHosts = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:${fixtureDescriptor.prefix}="${fixtureDescriptor.uri}"
    xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
    xmlns:d="http://www.omg.org/spec/DD/20100524/DI" id="LX-Defs" targetNamespace="urn:lx:test">
    <process id="LX-P">
      <laneSet id="LX-LS"><lane id="LX-L1" name="L1"><flowNodeRef>LX-T1</flowNodeRef><flowNodeRef>LX-T2</flowNodeRef></lane></laneSet>
      <task id="LX-T1" name="First"/>
      <task id="LX-T2" name="Second"/>
      <textAnnotation id="LX-Doc">${info("LX-L1")}<text>${fixtureDocPrefix}Manual</text></textAnnotation>
      <association id="LX-A1" sourceRef="LX-Doc" targetRef="LX-T1" associationDirection="None"/>
      <association id="LX-A2" sourceRef="LX-Doc" targetRef="LX-T2" associationDirection="One"/>
    </process>
    <di:BPMNDiagram id="LX-Diag"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-P">
      <di:BPMNShape id="LX-L1-DI" bpmnElement="LX-L1" isHorizontal="true"><dc:Bounds x="0" y="0" width="500" height="200"/></di:BPMNShape>
      <di:BPMNShape id="LX-T1-DI" bpmnElement="LX-T1"><dc:Bounds x="40" y="40" width="120" height="60"/></di:BPMNShape>
      <di:BPMNShape id="LX-T2-DI" bpmnElement="LX-T2"><dc:Bounds x="200" y="40" width="120" height="60"/></di:BPMNShape>
      <di:BPMNShape id="LX-Doc-DI" bpmnElement="LX-Doc"><dc:Bounds x="360" y="40" width="90" height="40"/></di:BPMNShape>
      <di:BPMNEdge id="LX-A1-DI" bpmnElement="LX-A1"><d:waypoint x="360" y="60"/><d:waypoint x="160" y="70"/></di:BPMNEdge>
      <di:BPMNEdge id="LX-A2-DI" bpmnElement="LX-A2"><d:waypoint x="360" y="60"/><d:waypoint x="320" y="70"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram></definitions>`;
  const parsedB = await parseDefinitions(docWithTwoHosts, options);
  const cells = [...parser.parseFromString(new TextDecoder().decode(await exportDiagram(parsedB.rootElement, "drawio", options)), "application/xml")
    .querySelectorAll('mxCell[vertex="1"]')].map(cell => cell.getAttribute("value"));
  assert.deepEqual(cells, ["Process 1", "L1", "First", "Manual", "Second"]);
});

test("R7M-M2: grouped application export rejects shared annotation ownership and duplicate link DI", async () => {
  const options = { businessPolicy: policy };
  const sharedApp = source
    .replace('<association id="LX-AppLink2"', '<association id="LX-AppLink3" sourceRef="LX-App1" targetRef="LX-V" associationDirection="One"/><association id="LX-AppLink2"')
    .replace("</di:BPMNPlane>", '<di:BPMNEdge id="LX-AppLink3-DI" bpmnElement="LX-AppLink3"><d:waypoint x="140" y="170"/><d:waypoint x="180" y="210"/></di:BPMNEdge></di:BPMNPlane>');
  const parsedShared = await parseDefinitions(sharedApp, options);
  await assert.rejects(exportDiagram(parsedShared.rootElement, "drawio", options), { code: "unsupported-element", ids: ["LX-AppLink3"] });

  const dupAppDi = source.replace("</di:BPMNPlane>",
    '<di:BPMNEdge id="LX-AppLink2-Dup" bpmnElement="LX-AppLink2"><d:waypoint x="140" y="170"/><d:waypoint x="180" y="210"/></di:BPMNEdge></di:BPMNPlane>');
  const parsedDup = await parseDefinitions(dupAppDi, options);
  await assert.rejects(exportDiagram(parsedDup.rootElement, "drawio", options), { code: "invalid-semantics", ids: ["LX-AppLink2"] });
});

test("R7M-M4: call activity in an ordinary lane stays unclassified across all five surfaces", { timeout: 120000 }, async () => {
  const roleCallXml = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
    xmlns:d="http://www.omg.org/spec/DD/20100524/DI" id="LX-Defs" targetNamespace="urn:lx:test">
    <process id="LX-P">
      <laneSet id="LX-Lanes">
        <lane id="LX-Ext" name="External"><documentation>{"lx":{"band":"LX-X"}}</documentation></lane>
        <lane id="LX-Role" name="Role"><documentation>{"lx":{"band":"LX-R"}}</documentation><flowNodeRef>LX-C</flowNodeRef></lane>
      </laneSet>
      <ioSpecification><dataInput id="LX-I" name="Input"/><inputSet id="LX-IS"><dataInputRefs>LX-I</dataInputRefs></inputSet><outputSet id="LX-OS"/></ioSpecification>
      <callActivity id="LX-C" name="Inner call"/>
      <association id="LX-Dir" sourceRef="LX-C" targetRef="LX-I" associationDirection="One"/>
    </process>
    <di:BPMNDiagram id="LX-Diag"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-P">
      <di:BPMNShape id="LX-Ext-DI" bpmnElement="LX-Ext" isHorizontal="true"><dc:Bounds x="0" y="0" width="400" height="120"/></di:BPMNShape>
      <di:BPMNShape id="LX-Role-DI" bpmnElement="LX-Role" isHorizontal="true"><dc:Bounds x="0" y="120" width="400" height="140"/></di:BPMNShape>
      <di:BPMNShape id="LX-I-DI" bpmnElement="LX-I"><dc:Bounds x="60" y="40" width="36" height="50"/></di:BPMNShape>
      <di:BPMNShape id="LX-C-DI" bpmnElement="LX-C"><dc:Bounds x="180" y="160" width="120" height="60"/></di:BPMNShape>
      <di:BPMNEdge id="LX-Dir-DI" bpmnElement="LX-Dir"><d:waypoint x="180" y="190"/><d:waypoint x="96" y="65"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram></definitions>`;
  const parsed = parseProcesses(roleCallXml, policy);
  assert.deepEqual(parsed[0].proc.connections, []);
  // Saved layout outputs captured from main (b02c0a81) with the same input and policy.
  assert.deepEqual([sha(JSON.stringify(parsed)), sha(JSON.stringify(await layoutProcess(parsed[0].proc, {}, policy)))], [
    "86edf385959264c6080bf1315ec8773597a02a99e4757f0c67b538057ae66b28",
    "2d1764180e1e6eb1501153e8bd05d416a974ca91260998c8c8b438db767b36ab",
  ]);
  const metaOnly = structuredClone(policy);
  delete metaOnly.presentation.callMarker;
  const { result: baseline } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-role-call-baseline", page => page.evaluate(() => window.edgeWithSvg()),
    { source: roleCallXml, policy: metaOnly, look, edgeId: "LX-Dir" });
  assert.equal(baseline.editor.annotated, false);
  assert.equal(baseline.static.annotated, false);
  // Saved normalized editor and static SVG bytes captured from main (b02c0a81).
  assert.deepEqual([sha(normalizeSvg(baseline.editorSvg)), sha(normalizeSvg(baseline.staticSvg))], [
    "4cb23ea56703cd476762ac93a145f4a41aa082f578439ab638c5b5cf7697dbec",
    "3031084da0accf2bd54b076421d87c45a99d0a59f2a802b8404ed927e14ed460",
  ]);
  const { result: configured } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-role-call-tokens", page => page.evaluate(() => window.edgeWithSvg()),
    { source: roleCallXml, policy, look, tokens, edgeId: "LX-Dir" });
  assert.equal(configured.editor.annotated, false);
  assert.equal(configured.static.annotated, false);
  const options = { businessPolicy: policy };
  const { rootElement } = await parseDefinitions(roleCallXml, options);
  for (const format of ["drawio", "sparx"]) {
    await assert.rejects(exportDiagram(rootElement, format, options), { code: "unsupported-element", ids: ["LX-Dir"] });
  }
});

// --- review 8: Both document SVG fallback, shared external-lane rule, grouped link DI geometry ----

test("R8-M1: Both document association keeps main editor and static SVG fallback without new presentation tokens", { timeout: 120000 }, async () => {
  const expectedEdge = { dash: "5 5", fill: null, path: null, stroke: "rgb(22, 22, 22)", annotated: true };
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-both-doc-svg", page => page.evaluate(() => window.edgeWithSvg()),
    { source: bothDocXml, policy, look, edgeId: "LX-Both" });
  assert.deepEqual([result.editor, result.static], [expectedEdge, expectedEdge]);
  // Saved normalized editor and static SVG bytes captured from main (b02c0a81) with the same input and policy.
  assert.deepEqual([sha(normalizeSvg(result.editorSvg)), sha(normalizeSvg(result.staticSvg))], [
    "955d7fec8a64e3742cc796d3b14360d8e314bd783c9ed788b17c690bf0cde53d",
    "db77ae9a64c0fc3c7f1c8b28fee81b6f85525b5c21125c921cd79ca77543e0d3",
  ]);
});

test("R8-M2: unlaned processes exclude call-to-port data classification across all five surfaces while external-lane calls admit it", { timeout: 120000 }, async () => {
  const unlanedCallXml = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
    xmlns:d="http://www.omg.org/spec/DD/20100524/DI" id="LX-Defs" targetNamespace="urn:lx:test">
    <process id="LX-P">
      <ioSpecification><dataInput id="LX-I" name="Input"/><inputSet id="LX-IS"><dataInputRefs>LX-I</dataInputRefs></inputSet><outputSet id="LX-OS"/></ioSpecification>
      <callActivity id="LX-C" name="Inner call"/>
      <association id="LX-Dir" sourceRef="LX-C" targetRef="LX-I" associationDirection="One"/>
    </process>
    <di:BPMNDiagram id="LX-Diag"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-P">
      <di:BPMNShape id="LX-I-DI" bpmnElement="LX-I"><dc:Bounds x="60" y="40" width="36" height="50"/></di:BPMNShape>
      <di:BPMNShape id="LX-C-DI" bpmnElement="LX-C"><dc:Bounds x="180" y="160" width="120" height="60"/></di:BPMNShape>
      <di:BPMNEdge id="LX-Dir-DI" bpmnElement="LX-Dir"><d:waypoint x="180" y="190"/><d:waypoint x="96" y="65"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram></definitions>`;
  const parsedUnlaned = parseProcesses(unlanedCallXml, policy);
  assert.deepEqual(parsedUnlaned[0].proc.connections, []);
  // Saved layout outputs captured from main (b02c0a81) with the same unlaned input and policy.
  assert.deepEqual([sha(JSON.stringify(parsedUnlaned)), sha(JSON.stringify(await layoutProcess(parsedUnlaned[0].proc, {}, policy)))], [
    "016b6487b270581b69753381eec30126e01ada5106abcd30cf597644a158a0ce",
    "d5dc9080e3d0142417932a7f83602000879bb2efcf19729c7159abd4db14e824",
  ]);
  const metaOnly = structuredClone(policy);
  delete metaOnly.presentation.callMarker;
  const { result: unlanedSvg } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-unlaned-call-svg", page => page.evaluate(() => window.edgeWithSvg()),
    { source: unlanedCallXml, policy: metaOnly, look, edgeId: "LX-Dir" });
  assert.equal(unlanedSvg.editor.annotated, false);
  assert.equal(unlanedSvg.static.annotated, false);
  // Saved normalized editor and static SVG bytes captured from main (b02c0a81).
  assert.deepEqual([sha(normalizeSvg(unlanedSvg.editorSvg)), sha(normalizeSvg(unlanedSvg.staticSvg))],
    Array(2).fill("e59bd431ecb325b02831c219f541b8fbeb5abd76d274cdd63ead55010da74b4e"));
  const options = { businessPolicy: policy };
  const { rootElement: unlanedRoot } = await parseDefinitions(unlanedCallXml, options);
  for (const format of ["drawio", "sparx"]) {
    await assert.rejects(exportDiagram(unlanedRoot, format, options), { code: "unsupported-element", ids: ["LX-Dir"] });
  }

  // Positive control: placing the same call activity in the external lane admits the data relation on all five surfaces.
  const externalCallXml = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
    xmlns:d="http://www.omg.org/spec/DD/20100524/DI" id="LX-Defs" targetNamespace="urn:lx:test">
    <process id="LX-P">
      <laneSet id="LX-Lanes">
        <lane id="LX-Ext" name="External"><documentation>{"lx":{"band":"LX-X"}}</documentation><flowNodeRef>LX-C</flowNodeRef></lane>
        <lane id="LX-Role" name="Role"><documentation>{"lx":{"band":"LX-R"}}</documentation></lane>
      </laneSet>
      <ioSpecification><dataInput id="LX-I" name="Input"/><inputSet id="LX-IS"><dataInputRefs>LX-I</dataInputRefs></inputSet><outputSet id="LX-OS"/></ioSpecification>
      <callActivity id="LX-C" name="External call"/>
      <association id="LX-Dir" sourceRef="LX-C" targetRef="LX-I" associationDirection="One"/>
    </process>
    <di:BPMNDiagram id="LX-Diag"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-P">
      <di:BPMNShape id="LX-Ext-DI" bpmnElement="LX-Ext" isHorizontal="true"><dc:Bounds x="0" y="0" width="400" height="120"/></di:BPMNShape>
      <di:BPMNShape id="LX-Role-DI" bpmnElement="LX-Role" isHorizontal="true"><dc:Bounds x="0" y="120" width="400" height="140"/></di:BPMNShape>
      <di:BPMNShape id="LX-I-DI" bpmnElement="LX-I"><dc:Bounds x="60" y="40" width="36" height="50"/></di:BPMNShape>
      <di:BPMNShape id="LX-C-DI" bpmnElement="LX-C"><dc:Bounds x="180" y="30" width="120" height="60"/></di:BPMNShape>
      <di:BPMNEdge id="LX-Dir-DI" bpmnElement="LX-Dir"><d:waypoint x="180" y="60"/><d:waypoint x="96" y="65"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram></definitions>`;
  assert.deepEqual(parseProcesses(externalCallXml, policy)[0].proc.connections, [
    { id: "LX-Dir", source: "LX-C", target: "LX-I", kind: "data" },
  ]);
  const { result: externalSvg } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-external-call-svg", page => page.evaluate(() => window.edgeWithSvg()),
    { source: externalCallXml, policy, look, tokens: { dataLinkArrow: true, dataLinkDash: "7 4" }, edgeId: "LX-Dir" });
  assert.equal(externalSvg.editor.annotated, true);
  assert.equal(externalSvg.static.annotated, true);
  assert.equal(externalSvg.editor.dash, "7 4");
  assert.equal(externalSvg.static.dash, "7 4");
  const { rootElement: externalRoot } = await parseDefinitions(externalCallXml, options);
  for (const format of ["drawio", "sparx"]) {
    assert.ok((await exportDiagram(externalRoot, format, options)).byteLength > 0);
  }
});

test("R8-M3: grouped application links validate present DI waypoints and finite coordinates while single links keep leniency", async () => {
  const options = { businessPolicy: policy };
  const oneWaypoint = source.replace(
    '<di:BPMNEdge id="LX-AppLink2-DI" bpmnElement="LX-AppLink2"><d:waypoint x="140" y="170"/><d:waypoint x="180" y="210"/></di:BPMNEdge>',
    '<di:BPMNEdge id="LX-AppLink2-DI" bpmnElement="LX-AppLink2"><d:waypoint x="140" y="170"/></di:BPMNEdge>',
  );
  assert.notEqual(oneWaypoint, source);
  await assert.rejects(exportDiagram((await parseDefinitions(oneWaypoint, options)).rootElement, "drawio", options),
    { code: "element-without-di", ids: ["LX-AppLink2"] });

  const nonFinite = source.replace(
    '<di:BPMNEdge id="LX-AppLink2-DI" bpmnElement="LX-AppLink2"><d:waypoint x="140" y="170"/><d:waypoint x="180" y="210"/></di:BPMNEdge>',
    '<di:BPMNEdge id="LX-AppLink2-DI" bpmnElement="LX-AppLink2"><d:waypoint x="NaN" y="170"/><d:waypoint x="180" y="210"/></di:BPMNEdge>',
  );
  assert.notEqual(nonFinite, source);
  await assert.rejects(exportDiagram((await parseDefinitions(nonFinite, options)).rootElement, "drawio", options),
    { code: "invalid-geometry", ids: ["LX-AppLink2"] });

  // Single-participant grouped host covers both draw.io and Sparx exporters.
  const singleGroupedOneWp = metaApplications.replace(
    '<d:waypoint x="55" y="104"/><d:waypoint x="55" y="70"/>',
    '<d:waypoint x="55" y="104"/>',
  );
  const singleGroupedNaN = metaApplications.replace(
    '<d:waypoint x="55" y="104"/><d:waypoint x="55" y="70"/>',
    '<d:waypoint x="55" y="NaN"/><d:waypoint x="55" y="70"/>',
  );
  for (const format of ["drawio", "sparx"]) {
    await assert.rejects(exportDiagram((await parseDefinitions(singleGroupedOneWp, options)).rootElement, format, options),
      { code: "element-without-di", ids: ["LX-Link2"] });
    await assert.rejects(exportDiagram((await parseDefinitions(singleGroupedNaN, options)).rootElement, format, options),
      { code: "invalid-geometry", ids: ["LX-Link2"] });
  }

  // Historical single-link leniency: one waypoint or non-finite coordinates on a single hidden link keep main bytes.
  for (const singleMutated of [
    linkedApp.replace('<d:waypoint x="40" y="58"/><d:waypoint x="40" y="70"/>', '<d:waypoint x="40" y="58"/>'),
    linkedApp.replace('<d:waypoint x="40" y="58"/><d:waypoint x="40" y="70"/>', '<d:waypoint x="NaN" y="58"/><d:waypoint x="40" y="70"/>'),
  ]) {
    const { rootElement } = await parseDefinitions(singleMutated, options);
    assert.equal(sha(await exportDiagram(rootElement, "drawio", options)),
      "291e18059f24d226f9e9949560468febaac830549d395202cf8228b98e59ec91");
    assert.equal(sha(await exportDiagram(rootElement, "sparx", options)),
      "3206db4c46374a9a76e3f9e4c99fad6367127100569af5e2286b2cafbb35500d");
  }
});

// --- review 9: empty association direction, parsing-policy-free executable evidence, draw.io dash translation ---

const emptyDirectionXml = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
    xmlns:d="http://www.omg.org/spec/DD/20100524/DI" id="LX-Defs" targetNamespace="urn:lx:test">
    <process id="LX-P">
      <laneSet id="LX-Lanes"><lane id="LX-Role" name="Role"><documentation>{"lx":{"band":"LX-R"}}</documentation><flowNodeRef>LX-T</flowNodeRef><flowNodeRef>LX-U</flowNodeRef></lane></laneSet>
      <task id="LX-T" name="Step"/><task id="LX-U" name="Next"/>
      <association id="LX-Empty" sourceRef="LX-T" targetRef="LX-U" associationDirection=""/>
    </process>
    <di:BPMNDiagram id="LX-Diag"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-P">
      <di:BPMNShape id="LX-Role-DI" bpmnElement="LX-Role" isHorizontal="true"><dc:Bounds x="0" y="0" width="400" height="200"/></di:BPMNShape>
      <di:BPMNShape id="LX-T-DI" bpmnElement="LX-T"><dc:Bounds x="40" y="40" width="120" height="60"/></di:BPMNShape>
      <di:BPMNShape id="LX-U-DI" bpmnElement="LX-U"><dc:Bounds x="220" y="40" width="120" height="60"/></di:BPMNShape>
      <di:BPMNEdge id="LX-Empty-DI" bpmnElement="LX-Empty"><d:waypoint x="160" y="70"/><d:waypoint x="220" y="70"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram></definitions>`;

test("R9-M1: an empty association direction keeps main's annotated link rendering on editor and static surfaces", { timeout: 120000 }, async () => {
  const metaOnly = structuredClone(policy);
  delete metaOnly.presentation.callMarker;
  // No new presentation token either: the association only carries classification metadata.
  delete metaOnly.presentation.looks.find(value => value.alias === look).tokens.dataLinkArrow;
  const { result } = await runInBrowser(fileURLToPath(new URL("./browser/page-r36-presentation.mjs", import.meta.url)),
    "r36-empty-direction-svg", page => page.evaluate(() => window.edgeWithSvg()),
    { source: emptyDirectionXml, policy: metaOnly, look, edgeId: "LX-Empty" });
  const expectedEdge = { dash: "5 5", fill: null, path: null, stroke: "rgb(19, 19, 19)", annotated: true };
  assert.deepEqual([result.editor, result.static], [expectedEdge, expectedEdge]);
  // Saved normalized editor and static SVG bytes captured from main (b02c0a81) with the same input and policy.
  assert.deepEqual([sha(normalizeSvg(result.editorSvg)), sha(normalizeSvg(result.staticSvg))], [
    "17724ee9afb570a4a71ceb7ac5bef79d3c0be1afbec2e47bd7c461fd6f2cc530",
    "c3a5f5e8331f0739689d9d44af2e085b04c94f53fb2318a40b9d63470f3e8d28",
  ]);
});

test("R9-M2: companion executable evidence ignores the parsing options and never outlives an explicit write", async () => {
  const options = { businessPolicy: policy };
  const executableCompanion = source.replace('isExecutable="false"', 'isExecutable="1"');
  const plain = await parseDefinitions(executableCompanion);
  assert.equal(plain.elementsById["LX-Other"].isExecutable, false);
  // Saved output captured from main (b02c0a81) with the same input and policy.
  assert.equal(sha(await exportDiagram(plain.rootElement, "bpmn", options)),
    "32140316a1b7be0d7e21ecaed438723f1c7811cba8cedaee9bcb57415ee75384");
  await assert.rejects(exportDiagram(plain.rootElement, "drawio", options), { code: "multiple-participants" });
  const moddle = await createModdle().fromXML(executableCompanion);
  const reference = moddle.elementsById["LX-Other"];
  assert.equal(reference.isExecutable, false);
  await assert.rejects(exportDiagram(moddle.rootElement, "drawio", options), { code: "multiple-participants" });
  // Reading the wire spelling is evidence, not ownership: the first explicit write spends it, and the
  // caller's own `false` then admits the reference pool exactly as a stored non-executable process does.
  reference.isExecutable = true;
  await assert.rejects(exportDiagram(moddle.rootElement, "drawio", options), { code: "multiple-participants" });
  reference.isExecutable = false;
  assert.ok((await exportDiagram(moddle.rootElement, "drawio", options)).byteLength > 0);
});

test("R9-N1: draw.io translates historical SVG dash syntax and falls back deterministically otherwise", async () => {
  const rows = async tokens => {
    const options = { businessPolicy: policy, profile: look, tokens };
    const { rootElement } = await parseDefinitions(relationClasses, options);
    const cells = [...parser.parseFromString(new TextDecoder().decode(await exportDiagram(rootElement, "drawio", options)),
      "application/xml").querySelectorAll("mxCell")];
    const label = new Map(cells.map(cell => [cell.id, cell.getAttribute("value")]));
    return Object.fromEntries(cells.filter(cell => cell.getAttribute("edge") === "1").map(cell =>
      [`${label.get(cell.getAttribute("source"))}->${label.get(cell.getAttribute("target"))}`,
        (cell.getAttribute("style").match(/dashPattern=([^;]*)/) ?? ["", ""])[1]]));
  };
  const expected = documentDash => ({
    "External call->Start": "", "External call->Input": "5 5", "Manual->Step": documentDash, "Step->External call": "1 2",
  });
  // The historical comma syntax stays admitted by the policy while draw.io receives space-separated numbers.
  const comma = structuredClone(policy);
  comma.presentation.looks.find(value => value.alias === look).tokens.docLinkDash = "5,5";
  assert.equal(readBusinessPolicy(JSON.stringify(comma)).presentation.looks.find(value => value.alias === look).tokens.docLinkDash, "5,5");
  for (const [dash, translated] of [["5,5", "5 5"], ["5, 5", "5 5"], ["5 5", "5 5"], ["4", "4"]]) {
    assert.deepEqual(await rows({ docLinkDash: dash }), expected(translated), dash);
  }
  // Unrepresentable patterns keep the profile dash instead of serializing a style draw.io cannot read.
  for (const dash of ["dash", "5px 2", "-1 2"]) assert.deepEqual(await rows({ docLinkDash: dash }), expected("5 5"), dash);
});
