import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";
import { readFileSync, writeFileSync } from "node:fs";
import { layoutProcess, parseProcesses } from "../dist/layout/index.js";
import { readBusinessPolicy } from "../dist/internal/policy-admission.js";
import { cases, policy, xml } from "./fixtures/configured-layout/fixture.mjs";

globalThis.DOMParser = new JSDOM().window.DOMParser;

// SHA-256 of JSON.stringify(layoutProcess(...)) from the public API at dc99c7f5.
const legacyBytes = {
  trigger: "1397e9c7048b096445c0d8f16d9993f8512a981525fb732c68760ff894063bb0",
  neutral: "064b1f585c4f3327ae925503fa1c1a7d76d742783a58be5b47e78d55d55fc463",
};
for (const [kind, expected] of Object.entries(legacyBytes)) {
  test(`the unconfigured public API preserves main's ${kind} layout bytes`, async () => {
    const legacyPolicy = unconfiguredPolicy();
    const proc = {
      lanes: [{ nodes: [{ type: "start", label: "LX-S" }, { type: "call", label: "LX-C" }] }],
      connections: [{ source: "LX-C", target: "LX-S", kind, label: "LX-Edge" }],
    };
    const digest = async () => createHash("sha256").update(JSON.stringify(await layoutProcess(proc, {}, legacyPolicy))).digest("hex");
    assert.equal(await digest(), expected);
    Object.assign(proc.lanes[0], { id: "LX-L", kind: "external" });
    assert.equal(await digest(), expected);
  });
}

function unconfiguredPolicy() {
  const legacyPolicy = structuredClone(policy);
  delete legacyPolicy.classification.metadata;
  delete legacyPolicy.presentation.layout.reservedBands;
  return legacyPolicy;
}

test("M9 explicitly unset layout settings preserve main's parse bytes", () => {
  const omitted = unconfiguredPolicy();
  const expected = JSON.stringify(parseProcesses(xml(), omitted));
  assert.equal(createHash("sha256").update(expected).digest("hex"),
    "7f183a3a33741e8d35bf5263b4360b9cf948657abf0cceb7204f78e4039ebf9e");
  const unset = unconfiguredPolicy();
  unset.classification.metadata = undefined;
  unset.presentation.layout.reservedBands = undefined;
  assert.equal(JSON.stringify(parseProcesses(xml(), unset)), expected);
});

test("M9 explicitly unset layout settings preserve main's layout bytes", async () => {
  const proc = { lanes: [{ nodes: [{ type: "task", label: "LX-T" }] }], connections: [] };
  const omitted = unconfiguredPolicy();
  const expected = JSON.stringify(await layoutProcess(proc, {}, omitted));
  assert.equal(createHash("sha256").update(expected).digest("hex"),
    "2cd073baa95a69f61fe03d5791bf3273e60ad67709772756a996cf8a7fa62b31");
  const unset = unconfiguredPolicy();
  unset.presentation.layout.reservedBands = undefined;
  assert.equal(JSON.stringify(await layoutProcess(proc, {}, unset)), expected);
});

test("M9 explicitly unset optional configured fields behave like omission", async () => {
  const unset = structuredClone(policy);
  unset.classification.metadata.normalization = undefined;
  Object.assign(unset.presentation.layout.reservedBands, {
    referenceMargin: undefined, referenceDepartureOffset: undefined, itemDepartureOffset: undefined,
    hostApproachOffset: undefined, routeBelowApplication: undefined, dataOrder: undefined,
  });
  const expected = parseProcesses(xml(), policy);
  assert.equal(JSON.stringify(parseProcesses(xml(), unset)), JSON.stringify(expected));
  assert.equal(JSON.stringify(await layoutProcess(expected[0].proc, {}, unset)),
    JSON.stringify(await layoutProcess(expected[0].proc, {}, policy)));
});

test("the unconfigured public API preserves main's fractional badge height", async () => {
  const legacyPolicy = unconfiguredPolicy();
  legacyPolicy.presentation.layout.appBadge.height = 30.5;
  const proc = { lanes: [{ nodes: [{ type: "task", label: "LX-T", application: "LX-A" }] }], connections: [] };
  const layout = await layoutProcess(proc, {}, legacyPolicy);
  assert.equal(createHash("sha256").update(JSON.stringify(layout)).digest("hex"),
    "31e5ac4fff7df3ae0f570be5d7f3cffd0aae6919d10003d4f0e8b0c5dcf1bef8");
});

test("trigger classification follows directed endpoints outside the external lane", () => {
  const moved = xml().replace("<flowNodeRef>LX-C2</flowNodeRef>", "")
    .replace("<flowNodeRef>LX-T</flowNodeRef>", "<flowNodeRef>LX-T</flowNodeRef><flowNodeRef>LX-C2</flowNodeRef>");
  const [{ proc }] = parseProcesses(moved, policy);
  assert.ok(proc.lanes.find(lane => lane.id === "LX-z").nodes.some(node => node.label === "LX-C2"));
  assert.equal(proc.connections.find(c => c.id === "LX-X1")?.kind, "trigger");
  assert.equal(proc.connections.find(c => c.id === "LX-X3")?.kind, "neutral");
  assert.ok(proc.diagnostics.some(d => d.code === "reserved-lane" && d.id === "LX-C2" && d.laneId === "LX-z"));
});

for (const value of ["true", "1"]) {
  test(`an executable process (${value}) cannot become a reference companion`, () => {
    const parsed = parseProcesses(xml().replace('isExecutable="false"', `isExecutable="${value}"`), policy);
    assert.deepEqual(parsed.map(p => p.id), ["LX-Main", "LX-Other"]);
    assert.equal(parsed[0].proc.companion, undefined);
  });
}

test("a reference process with a child lane cannot become a companion", () => {
  const nested = xml().replace("</lane></laneSet></process>",
    '<childLaneSet id="LX-ChildLanes"><lane id="LX-Child"/></childLaneSet></lane></laneSet></process>');
  const parsed = parseProcesses(nested, policy);
  assert.equal(parsed[0].proc.companion, undefined);
  assert.deepEqual(parsed.map(p => p.id), ["LX-Main", "LX-Other"]);
});

test("a reference process with an empty child lane set can become a companion", () => {
  const empty = xml().replace("</lane></laneSet></process>",
    '<childLaneSet id="LX-ChildLanes"/></lane></laneSet></process>');
  const parsed = parseProcesses(empty, policy);
  assert.deepEqual(parsed.map(p => p.id), ["LX-Main"]);
  assert.equal(parsed[0].proc.companion?.participantId, "LX-OtherPool");
});

test("reserved relations dock on the sides prescribed by each band", async () => {
  const [{ proc }] = parseProcesses(xml(), policy);
  const { connections, edges, nodes } = await layoutProcess(proc, {}, policy);
  for (const [id, source, target, artifactFirst, reference] of [
    ["LX-X4", "LX-I", "LX-C2", false, false],
    ["LX-X5", "LX-O", "LX-C1", true, false],
    ["LX-R1", "LX-D1", "LX-T", true, true],
  ]) {
    const [artifact, activity] = [nodes[source], nodes[target]];
    const path = edges[connections.findIndex(c => c.id === id)];
    assert.deepEqual(path[artifactFirst ? 0 : path.length - 1],
      [artifact.x + Math.floor(artifact.w / 2), artifact.y + (reference ? 0 : artifact.h)], id);
    assert.deepEqual(path[artifactFirst ? path.length - 1 : 0],
      [activity.x + 5, activity.y + (reference ? activity.h : 0)], id);
  }
});

test("configured parsing preserves storage identity and distinguishes relations by direction and owner", () => {
  const admitted = readBusinessPolicy(JSON.stringify(policy));
  const parsed = parseProcesses(xml({ invalid: true }), admitted);
  assert.deepEqual(parsed.map(p => p.id), ["LX-Main", "LX-Stranger"]);
  const { proc } = parsed[0];
  assert.equal(proc.participantId, "LX-MainPool");
  assert.deepEqual(proc.lanes.map(l => [l.id, l.kind]), [["LX-a", "external"], ["LX-z", "role"], ["LX-m", "role"]]);
  assert.deepEqual(
    [proc.companion.kind, proc.companion.participantId, proc.companion.processId, proc.companion.laneId, proc.companion.name],
    ["reference", "LX-OtherPool", "LX-Other", "LX-Reference", "Stored caption"],
  );
  const nodes = Object.fromEntries([...proc.lanes.flatMap(l => l.nodes), ...proc.companion.nodes].map(n => [n.label, n]));
  assert.equal(nodes["LX-D1"].text, "Shared record");
  assert.equal(nodes["LX-D1"].actor, "LX-z");
  assert.equal(nodes["LX-D1"]._task, "LX-T");
  assert.equal(nodes["LX-U"].actor, "Unmapped role");
  assert.equal(nodes["LX-I"]._task, "LX-T");
  assert.equal(nodes["LX-O"]._task, "LX-V");
  assert.equal(nodes["LX-T"].application, "ONE\n\nTWO\nTHREE");
  assert.equal(nodes["LX-T"].text, "Step #1");
  assert.deepEqual(proc.lanes[0].nodes.map(n => n.label), ["LX-I", "LX-O", "LX-C1", "LX-C2", "LX-C3", "LX-U"]);
  const connections = Object.fromEntries(proc.connections.map(c => [c.id, c.kind]));
  assert.deepEqual(connections, {
    "LX-AI": "data", "LX-AO": "data",
    "LX-F1": "sequence", "LX-F2": "sequence", "LX-F3": "sequence", "LX-F5": "sequence",
    "LX-R1": "document", "LX-R2": "document", "LX-R3": "neutral", "LX-R4": "document",
    "LX-X1": "trigger", "LX-X2": "trigger", "LX-X3": "neutral", "LX-X4": "data", "LX-X5": "data", "LX-X6": "neutral",
  });
  assert.equal(proc.connections.find(c => c.id === "LX-R3").label, "Stored neutral");
  assert.equal(proc.diagnostics.filter(d => d.code === "reserved-lane").length, 1);
  assert.equal(proc.diagnostics.filter(d => d.code === "invalid-sequence").length, 3);
});

const contains = (outer, inner) => outer.x <= inner.x && outer.y <= inner.y &&
  outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h;

const layoutGolden = new URL("./fixtures/configured-layout/1/layout.json", import.meta.url);
if (process.env.UPDATE_CONFIGURED_LAYOUT_GOLDENS === "1") {
  test("regenerate the configured layout golden", async () => {
    const output = {};
    for (const [name, options] of Object.entries(cases)) {
      const [{ proc }] = parseProcesses(xml(options), policy);
      output[name] = await layoutProcess(proc, {}, policy);
    }
    writeFileSync(layoutGolden, JSON.stringify(output, null, 1) + "\n");
  });
}

for (const [name, options] of Object.entries(cases)) {
  test(`configured layout matches the versioned ${name} geometry`, async () => {
    const [{ proc }] = parseProcesses(xml(options), policy);
    const layout = await layoutProcess(proc, {}, policy);
    const expected = JSON.parse(readFileSync(layoutGolden, "utf8"));
    assert.deepEqual(layout, expected[name]);
    assert.deepEqual(await layoutProcess(structuredClone(proc), {}, policy), layout);
    if (options.companion !== false) {
      assert.equal(layout.pmt.w, layout.pool.w);
      assert.equal(layout.pmt.y, layout.pool.y + layout.pool.h + 20);
      assert.equal(layout.pmt_lane.x, layout.pool.x + 30);
      assert.ok(contains(layout.pmt_lane, layout.nodes["LX-D1"]));
      assert.equal(layout.nodes["LX-D1"].h, layout.nodes["LX-D2"].h);
      assert.equal(layout.nodes["LX-D2"].x - (layout.nodes["LX-D1"].x + layout.nodes["LX-D1"].w), 10);
      assert.deepEqual(layout.edges[layout.connections.findIndex(c => c.id === "LX-R1")].at(-1),
        [layout.nodes["LX-T"].x + 5, layout.nodes["LX-T"].y + layout.nodes["LX-T"].h]);
    }
    if (options.external !== false) {
      const [, band] = layout.lanes[0];
      for (const id of ["LX-I", "LX-O", "LX-C1", "LX-C2"]) assert.ok(contains(band, layout.nodes[id]), id);
      assert.ok(layout.nodes["LX-I"].y > layout.nodes["LX-C1"].y + layout.nodes["LX-C1"].h);
      assert.ok(layout.nodes["LX-C2"].x < layout.nodes["LX-S"].x);
      const primary = layout.connections.filter(c => ["sequence", "trigger"].includes(c.kind));
      assert.deepEqual(layout.connections.slice(0, primary.length), primary);
    }
    if (options.applications !== false) assert.equal(layout.apps["LX-T"].h, 66);
  });
}

test("configured reference rows and reserved relation clearances use caller geometry", async () => {
  const configured = structuredClone(policy);
  Object.assign(configured.presentation.layout.reservedBands, {
    referenceMargin: 24, referenceDepartureOffset: 8, itemDepartureOffset: 6,
    hostApproachOffset: 8, routeBelowApplication: true,
  });
  const admitted = readBusinessPolicy(JSON.stringify(configured));
  for (const applications of [true, false]) {
    const [{ proc }] = parseProcesses(xml({ applications }), admitted);
    const { connections, edges, nodes, apps, pmt } = await layoutProcess(proc, {}, admitted);
    const reference = nodes["LX-D1"];
    const host = nodes["LX-T"];
    const clearanceFrom = apps["LX-T"] ?? host;
    assert.equal(pmt.h, reference.h + 48);
    assert.equal(reference.y, pmt.y + 24);
    const path = edges[connections.findIndex(c => c.id === "LX-R1")];
    assert.equal(path[1][1], reference.y - 8);
    assert.equal(path.at(-2)[1], clearanceFrom.y + clearanceFrom.h + 8);
    assert.deepEqual(path.at(-1), [host.x + 5, host.y + host.h]);
    const itemPath = edges[connections.findIndex(c => c.id === "LX-X4")];
    assert.equal(itemPath[1][1], nodes["LX-C2"].y - 8);
    assert.equal(itemPath.at(-2)[1], nodes["LX-I"].y + nodes["LX-I"].h + 6);
  }
});

test("a reserved link routed below an application docks beside its badge", async () => {
  const configured = structuredClone(policy);
  Object.assign(configured.presentation.layout.reservedBands, { routeBelowApplication: true, hostApproachOffset: 8 });
  Object.assign(configured.presentation.layout.appBadge, { margin: 0, overlap: 8, height: 66 });
  const admitted = readBusinessPolicy(JSON.stringify(configured));
  const source = xml().replace("[LX-A] three", "[LX-A] APPLICATION LABEL WIDE ENOUGH TO FILL ITS BADGE");
  const [{ proc }] = parseProcesses(source, admitted);
  const { connections, edges, nodes, apps } = await layoutProcess(proc, {}, admitted);
  const host = nodes["LX-T"];
  const badge = apps["LX-T"];
  assert.ok(badge, "the activity carries an application badge");
  assert.equal(badge.x, host.x, "the application label fills its badge");
  const path = edges[connections.findIndex(c => c.id === "LX-R1")];
  const [x0, y0] = path.at(-2);
  const [x1, y1] = path.at(-1);
  assert.equal(y0, badge.y + badge.h + 8, "the route comes below the badge");
  assert.equal(x1, x0, "the docking segment is vertical");
  assert.ok(x1 <= badge.x || x1 >= badge.x + badge.w,
    `docking segment at ${x1} crosses the badge [${badge.x}, ${badge.x + badge.w}]`);
  assert.equal(y1, host.y + host.h, "the link docks on the activity bottom edge");
});

test("a reserved link stays on the activity bottom edge when its badge spans the host", async () => {
  for (const margin of [0, 2]) {
    const configured = structuredClone(policy);
    Object.assign(configured.presentation.layout.reservedBands, { routeBelowApplication: true, hostApproachOffset: 8 });
    Object.assign(configured.presentation.layout.appBadge, { margin, overlap: 8, height: 66 });
    const admitted = readBusinessPolicy(JSON.stringify(configured));
    const source = xml().replace("[LX-A] three", "[LX-A] APPLICATION LABEL WIDE ENOUGH TO FILL ITS BADGE");
    const [{ proc }] = parseProcesses(source, admitted);
    const { connections, edges, nodes, apps } = await layoutProcess(proc, {}, admitted);
    const host = nodes["LX-T"];
    const badge = apps["LX-T"];
    assert.ok(badge.x >= host.x && badge.x + badge.w <= host.x + host.w,
      `the badge stays inside its host for margin ${margin}`);
    const path = edges[connections.findIndex(c => c.id === "LX-R1")];
    const [x0] = path.at(-2);
    const [x1, y1] = path.at(-1);
    assert.equal(y1, host.y + host.h, `the link docks on the bottom edge for margin ${margin}`);
    assert.ok(host.x <= x1 && x1 <= host.x + host.w,
      `the endpoint at ${x1} lies within the activity [${host.x}, ${host.x + host.w}] for margin ${margin}`);
    assert.equal(x1, x0, `the docking segment is vertical for margin ${margin}`);
    assert.ok(x1 <= badge.x || x1 >= badge.x + badge.w,
      `the docking segment at ${x1} crosses the badge [${badge.x}, ${badge.x + badge.w}] for margin ${margin}`);
  }
});

test("configured data links follow the source diagram edge order", () => {
  const configured = structuredClone(policy);
  configured.presentation.layout.reservedBands.dataOrder = "diagram";
  const source = xml({ di: `<BPMNDiagram xmlns="http://www.omg.org/spec/BPMN/20100524/DI"><BPMNPlane bpmnElement="LX-Z">
    <BPMNEdge bpmnElement="LX-X4"/><BPMNEdge bpmnElement="LX-AI"/>
    <BPMNEdge bpmnElement="LX-AO"/><BPMNEdge bpmnElement="LX-X5"/>
  </BPMNPlane></BPMNDiagram>` });
  const ids = () => parseProcesses(source, configured)[0].proc.connections.filter(c => c.kind === "data").map(c => c.id);
  assert.deepEqual(ids(), ["LX-X4", "LX-AI", "LX-AO", "LX-X5"]);
  assert.deepEqual(ids(), ids());
});

test("configured data links follow the selected diagram edge order alone", async () => {
  const { parseProcessesForCollaboration } = await import("../dist/internal/processModel.js");
  const configured = structuredClone(policy);
  configured.presentation.layout.reservedBands.dataOrder = "diagram";
  const plane = (diagram, edges) => `<BPMNDiagram id="${diagram}" xmlns="http://www.omg.org/spec/BPMN/20100524/DI">
    <BPMNPlane bpmnElement="LX-Z">${edges.map(edge => `<BPMNEdge bpmnElement="${edge}"/>`).join("")}</BPMNPlane></BPMNDiagram>`;
  const first = ["LX-X4", "LX-AI", "LX-AO", "LX-X5"];
  const second = ["LX-X5", "LX-AO", "LX-AI", "LX-X4"];
  const source = xml({ di: plane("LX-DiagramA", first) + plane("LX-DiagramB", second) });
  const dataIds = selected => parseProcessesForCollaboration(source, configured, "LX-Z", undefined, selected)[0]
    .proc.connections.filter(c => c.kind === "data").map(c => c.id);
  assert.deepEqual(dataIds("LX-DiagramA"), first);
  assert.deepEqual(dataIds("LX-DiagramB"), second);
  assert.deepEqual(dataIds("LX-DiagramB"), dataIds("LX-DiagramB"));
});

test("M3 data links follow the selected diagram edge order when classification.metadata is undefined", async () => {
  const { parseProcessesForCollaboration } = await import("../dist/internal/processModel.js");
  const configured = structuredClone(policy);
  delete configured.classification.metadata;
  configured.presentation.layout.reservedBands.dataOrder = "diagram";
  const plane = (diagram, edges) => `<BPMNDiagram id="${diagram}" xmlns="http://www.omg.org/spec/BPMN/20100524/DI">
    <BPMNPlane bpmnElement="LX-Z">${edges.map(edge => `<BPMNEdge bpmnElement="${edge}"/>`).join("")}</BPMNPlane></BPMNDiagram>`;
  const first = ["LX-AO", "LX-AI"];
  const second = ["LX-AI", "LX-AO"];
  const source = xml({ di: plane("LX-DiagramA", first) + plane("LX-DiagramB", second) });
  const dataIds = selected => parseProcessesForCollaboration(source, configured, "LX-Z", undefined, selected)[0]
    .proc.connections.filter(c => c.kind === "data").map(c => c.id);
  assert.deepEqual(dataIds("LX-DiagramA"), first);
  assert.deepEqual(dataIds("LX-DiagramB"), second);
  assert.deepEqual(dataIds("LX-DiagramB"), dataIds("LX-DiagramB"));
});

test("configured normalization creates presentation owners once and preserves existing IDs", async () => {
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const configured = structuredClone(policy);
  configured.classification.metadata.normalization = {
    externalLaneName: "LX-External", referenceLaneName: "LX-Reference", referenceParticipantName: "LX-Caption",
    externalCalls: "all",
  };
  const admitted = readBusinessPolicy(JSON.stringify(configured));
  const raw = xml().replace(/<lane id="LX-a".*?<\/lane>/, "")
    .replace("<flowNodeRef>LX-S</flowNodeRef>", "<flowNodeRef>LX-S</flowNodeRef><flowNodeRef>LX-C1</flowNodeRef>")
    .replace(/<participant id="LX-OtherPool"[^>]*\/>/, "")
    .replace(/<process id="LX-Other".*?<\/process>/, "")
    .replace('id="LX-Lanes"', 'id="LX_External"');
  const input = new DOMParser().parseFromString(raw, "application/xml");
  const ids = () => [...input.querySelectorAll("[id]")].map(el => el.id);
  const original = ids();
  normalizeProcessDocument(input, admitted);
  const once = input.documentElement.outerHTML;
  assert.ok(original.every(id => ids().includes(id)));
  assert.equal(new Set(ids()).size, ids().length);
  normalizeProcessDocument(input, admitted);
  assert.equal(input.documentElement.outerHTML, once);
  const [{ proc }] = parseProcesses(raw, admitted);
  assert.equal(proc.lanes[0].name, "LX-External");
  assert.equal(proc.lanes[0].id, "LX_External_2");
  assert.deepEqual(proc.lanes[0].nodes.map(n => n.label), ["LX-I", "LX-O", "LX-C1", "LX-C2", "LX-C3"]);
  assert.equal(proc.lanes[0].nodes.find(n => n.label === "LX-C1").actor, "LX-z");
  assert.equal(proc.companion.name, "LX-Caption");
  assert.deepEqual(proc.companion.nodes.map(n => n.label), ["LX-D1", "LX-D2"]);
  assert.equal(input.querySelector("[id=LX-D1]").parentElement.id, "LX-Main");

  const unpaired = xml().replace(/<participant id="LX-OtherPool"[^>]*\/>/, "");
  const paired = parseProcesses(unpaired, admitted);
  assert.equal(paired.length, 1);
  assert.equal(paired[0].proc.companion.processId, "LX-Other");
  assert.equal(paired[0].proc.companion.laneId, "LX-Reference");
});

const normalizationPolicy = () => {
  const configured = structuredClone(policy);
  configured.classification.metadata.normalization = {
    externalLaneName: "LX-External", referenceLaneName: "LX-Reference", referenceParticipantName: "LX-Caption",
    externalCalls: "all",
  };
  return configured;
};

test("M1 selected collaboration leaves inactive artifacts and shared process intact", async () => {
  const source = xml({ companion: false }).replace("</collaboration>",
    `</collaboration><collaboration id="LX-Hidden"><participant id="LX-HiddenPool" processRef="LX-Main"/>
    <textAnnotation id="LX-HiddenDoc"><text>[LX-D] Hidden</text></textAnnotation>
    <association id="LX-HiddenLink" sourceRef="LX-T" targetRef="LX-HiddenDoc" associationDirection="One"/>
    </collaboration>`);
  const { parseProcessesForCollaboration } = await import("../dist/internal/processModel.js");
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const configured = normalizationPolicy();
  const [{ proc }] = parseProcessesForCollaboration(source, configured, "LX-Z");
  assert.ok(!JSON.stringify(proc).includes("LX-Hidden"));
  const doc = new DOMParser().parseFromString(source, "application/xml");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z"), false);
});

test("M2 normalization reverses directed document endpoints and DI while retaining IDs", async () => {
  const { diagram } = await import("./fixtures/configured-layout/fixture.mjs");
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const source = diagram().replace('id="LX-R1" sourceRef="LX-D1" targetRef="LX-T"', 'id="LX-R1" sourceRef="LX-T" targetRef="LX-D1"')
    .replace('id="LX-R3" sourceRef="LX-D1" targetRef="LX-T"', 'id="LX-R3" sourceRef="LX-T" targetRef="LX-D1"');
  const doc = new DOMParser().parseFromString(source, "application/xml");
  normalizeProcessDocument(doc, normalizationPolicy(), "LX-Z");
  for (const [id, from, to, x] of [["LX-R1", "LX-D1", "LX-T", "180"], ["LX-R3", "LX-T", "LX-D1", "140"]]) {
    const edge = doc.getElementById(id);
    assert.equal(edge.getAttribute("sourceRef"), from);
    assert.equal(edge.getAttribute("targetRef"), to);
    assert.equal(doc.getElementById(id + "-DI").firstElementChild.getAttribute("x"), x);
  }
  assert.equal(normalizeProcessDocument(doc, normalizationPolicy(), "LX-Z"), false);
});

test("M3 repairs the existing empty companion pair and supplies DI", async () => {
  const { diagram } = await import("./fixtures/configured-layout/fixture.mjs");
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const source = diagram().replace(/<laneSet id="LX-ReferenceLanes".*?<\/laneSet>/s, "")
    .replace(/<di:BPMNShape id="LX-(?:OtherPool|Reference)-DI".*?<\/di:BPMNShape>/g, "");
  const configured = normalizationPolicy();
  const doc = new DOMParser().parseFromString(source, "application/xml");
  normalizeProcessDocument(doc, configured, "LX-Z");
  const parsed = parseProcesses(source, configured);
  assert.equal(parsed.length, 1);
  const { companion } = parsed[0].proc;
  assert.equal(companion.participantId, "LX-OtherPool");
  assert.equal(companion.processId, "LX-Other");
  for (const id of [companion.participantId, companion.laneId]) assert.ok(doc.querySelector(`[bpmnElement="${id}"]`));
});

test("normalization creates the missing owners' DI only in the selected diagram", async () => {
  const { diagram } = await import("./fixtures/configured-layout/fixture.mjs");
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const configured = normalizationPolicy();
  const secondDiagram = `<di:BPMNDiagram id="LX-SecondDiagram" xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI"
    xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"
    ><di:BPMNPlane id="LX-SecondPlane" bpmnElement="LX-Z"
    ><di:BPMNShape id="LX-MainPool-Second-DI" bpmnElement="LX-MainPool" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="800" height="400"/></di:BPMNShape></di:BPMNPlane></di:BPMNDiagram>`;
  const source = diagram()
    .replace(/<lane id="LX-a".*?<\/lane>/s, "")
    .replace(/<participant id="LX-OtherPool"[^>]*\/>/, "")
    .replace(/<process id="LX-Other".*?<\/process>/s, "")
    .replace(/<di:BPMNShape id="(?:LX-a|LX-OtherPool|LX-Reference)-DI".*?<\/di:BPMNShape>/g, "")
    .replace("</definitions>", secondDiagram + "</definitions>");
  const doc = new DOMParser().parseFromString(source, "application/xml");
  const posed = plane => [...doc.getElementsByTagNameNS("http://www.omg.org/spec/BPMN/20100524/DI", "BPMNShape")]
    .filter(shape => shape.parentElement?.id === plane).map(shape => shape.getAttribute("bpmnElement"));
  const before = { "LX-Plane": posed("LX-Plane"), "LX-SecondPlane": posed("LX-SecondPlane") };
  assert.deepEqual(before["LX-SecondPlane"], ["LX-MainPool"], "both diagrams show the pool only");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-Diagram"), true);
  const added = plane => posed(plane).filter(ref => !before[plane].includes(ref));
  assert.ok(added("LX-Plane").length >= 3, `expected the restored owners, got ${JSON.stringify(posed("LX-Plane"))}`);
  assert.deepEqual(added("LX-SecondPlane"), [], "the inactive diagram keeps no placeholder shapes");
});

test("M5 populated subprocess lanes prevent normalization writes", async () => {
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const source = xml().replace(/<lane id="LX-a".*?<\/lane>/, "").replace("</subProcess>",
    '<laneSet id="LX-InnerSet"><lane id="LX-Inner"/></laneSet></subProcess>');
  const doc = new DOMParser().parseFromString(source, "application/xml");
  assert.equal(normalizeProcessDocument(doc, normalizationPolicy(), "LX-Z"), false);
});

test("M6 runtime policy fields use the closed schema", async () => {
  const configured = normalizationPolicy();
  const [{ proc }] = parseProcesses(xml(), configured);
  Object.defineProperty(configured.presentation.layout.reservedBands, "referenceMargin", { value: -100, writable: true });
  await assert.rejects(async () => layoutProcess(proc, {}, configured), /profile-schema/);
  configured.presentation.layout.reservedBands.referenceMargin = 24;
  Object.defineProperty(configured.presentation.layout.reservedBands, "toString", { value: true, enumerable: true, configurable: true });
  assert.throws(() => readBusinessPolicy(JSON.stringify(configured)), /profile-schema/);
  assert.throws(() => parseProcesses(xml(), configured), /profile-schema/);
  delete configured.presentation.layout.reservedBands.toString;
  // A symbol-keyed field is not part of the closed schema either: the runtime check has to
  // enumerate string and symbol keys alike, and refuse the ones the profile cannot name.
  const unknown = Symbol("LX-Unknown");
  configured.presentation.layout.reservedBands[unknown] = true;
  assert.throws(() => parseProcesses(xml(), configured), /profile-schema/,
    "a symbol-keyed resort band field is refused");
  await assert.rejects(async () => layoutProcess(proc, {}, configured), /profile-schema/,
    "the layout refuses a symbol-keyed resort band field");
  delete configured.presentation.layout.reservedBands[unknown];
  delete configured.classification.metadata.normalization.externalCalls;
  assert.throws(() => parseProcesses(xml(), configured), /profile-schema/);
});

test("m1 duplicate external markers and companion ordering are reconciled with IDs retained", async () => {
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const source = xml().replace(/(<participant id="LX-MainPool"[^>]*\/>)(\s*)(<participant id="LX-OtherPool"[^>]*\/>)/, "$3$2$1")
    .replace("</laneSet>", '<lane id="LX-Duplicate"><documentation>{"lx":{"band":"LX-X","actor":"LX-Keep"}}</documentation></lane></laneSet>');
  const doc = new DOMParser().parseFromString(source, "application/xml");
  const configured = normalizationPolicy();
  normalizeProcessDocument(doc, configured, "LX-Z");
  assert.deepEqual([...doc.getElementsByTagName("participant")].map(el => el.id), ["LX-MainPool", "LX-OtherPool"]);
  const [{ proc }] = parseProcesses(doc.documentElement.outerHTML, configured);
  assert.equal(proc.lanes.filter(lane => lane.kind === "external").length, 1);
  assert.ok(proc.lanes.some(lane => lane.id === "LX-Duplicate"));
  assert.match(doc.getElementById("LX-Duplicate").textContent, /LX-Keep/);
});

test("M2 normalization resolves document owners on both sides of a directed link", async () => {
  const { diagram } = await import("./fixtures/configured-layout/fixture.mjs");
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const configured = normalizationPolicy();
  const doc = new DOMParser().parseFromString(diagram(), "application/xml");
  // The document annotation stays in the process while its directed link is stored in the
  // collaboration, pointing the other way: both owners have to be resolved before the link is
  // migrated and reversed.
  const link = doc.getElementById("LX-R1");
  link.setAttribute("sourceRef", "LX-T");
  link.setAttribute("targetRef", "LX-D1");
  doc.getElementById("LX-Z").appendChild(link);
  const edge = doc.getElementById("LX-R1-DI");
  edge.setAttribute("sourceElement", "LX-T-DI");
  edge.setAttribute("targetElement", "LX-D1-DI");
  assert.equal(link.parentElement.id, "LX-Z", "the link starts in the collaboration");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z"), true);
  assert.equal(link.parentElement.id, "LX-Main", "the link joins the process that owns the document");
  assert.deepEqual([link.getAttribute("sourceRef"), link.getAttribute("targetRef")], ["LX-D1", "LX-T"]);
  assert.deepEqual([edge.getAttribute("sourceElement"), edge.getAttribute("targetElement")],
    ["LX-D1-DI", "LX-T-DI"], "the edge follows the reversed endpoints");
  const [{ proc }] = parseProcesses(doc.documentElement.outerHTML, configured);
  const stored = proc.connections.find(c => c.id === "LX-R1");
  assert.equal(stored.kind, "document");
  assert.deepEqual([stored.source, stored.target], ["LX-D1", "LX-T"]);
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z"), false, "normalization is idempotent");
});

const edgeRoute = (doc, id) => {
  const edge = doc.getElementById(id);
  const waypoints = [...edge.getElementsByTagNameNS("http://www.omg.org/spec/DD/20100524/DI", "waypoint")]
    .map(point => [point.getAttribute("x"), point.getAttribute("y")]);
  return { source: edge.getAttribute("sourceElement"), target: edge.getAttribute("targetElement"), waypoints };
};

test("M3 normalization migrates a document whose only link the process owns", async () => {
  const { diagram } = await import("./fixtures/configured-layout/fixture.mjs");
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const configured = normalizationPolicy();
  const doc = new DOMParser().parseFromString(diagram({ external: false }), "application/xml");
  // No companion and no collaboration-owned link: the document sits in the collaboration while the
  // only link that depicts it belongs to the process, pointing the other way.
  for (const id of ["LX-OtherPool", "LX-Other", "LX-D2", "LX-R2", "LX-R3", "LX-R4",
    "LX-D2-DI", "LX-R2-DI", "LX-R3-DI", "LX-R4-DI"]) doc.getElementById(id).remove();
  const document = doc.getElementById("LX-D1");
  doc.getElementById("LX-Z").appendChild(document);
  const link = doc.getElementById("LX-R1");
  link.setAttribute("sourceRef", "LX-T");
  link.setAttribute("targetRef", "LX-D1");
  const edge = doc.getElementById("LX-R1-DI");
  edge.setAttribute("sourceElement", "LX-T-DI");
  edge.setAttribute("targetElement", "LX-D1-DI");
  assert.equal(document.parentElement.id, "LX-Z", "the document starts in the collaboration");
  assert.equal(link.parentElement.id, "LX-Main", "its only link belongs to the process");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z"), true);
  assert.equal(document.parentElement.id, "LX-Main", "the document joins the process that owns its link");
  assert.equal(doc.getElementById("LX-Z").getElementsByTagName("textAnnotation").length, 0);
  assert.deepEqual([link.getAttribute("sourceRef"), link.getAttribute("targetRef")], ["LX-D1", "LX-T"]);
  assert.deepEqual([edge.getAttribute("sourceElement"), edge.getAttribute("targetElement")],
    ["LX-D1-DI", "LX-T-DI"], "the edge follows the reversed endpoints");
  const companion = [...doc.getElementById("LX-Z").children].filter(el => el.localName === "participant").at(-1);
  assert.ok(companion && companion.id !== "LX-MainPool", "the reconciled document earns a companion");
  const [{ proc }] = parseProcesses(doc.documentElement.outerHTML, configured);
  assert.ok(proc.companion, "the parsed process has a companion");
  assert.deepEqual(proc.companion.nodes.map(node => node.label), ["LX-D1"]);
  const stored = proc.connections.find(c => c.id === "LX-R1");
  assert.equal(stored.kind, "document");
  assert.deepEqual([stored.source, stored.target], ["LX-D1", "LX-T"]);
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z"), false, "normalization is idempotent");
});

test("M2 normalization keeps the route of a diagram that is not displayed", async () => {
  const { diagram } = await import("./fixtures/configured-layout/fixture.mjs");
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const configured = normalizationPolicy();
  const second = `<di:BPMNDiagram id="LX-SecondDiagram" xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI"
    xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"
    ><di:BPMNPlane id="LX-SecondPlane" bpmnElement="LX-Z"
    ><di:BPMNShape id="LX-T-Second-DI" bpmnElement="LX-T" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNShape id="LX-D1-Second-DI" bpmnElement="LX-D1" isHorizontal="true"
    ><dc:Bounds x="200" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNEdge id="LX-R1-Second-DI" bpmnElement="LX-R1"
      sourceElement="LX-T-Second-DI" targetElement="LX-D1-Second-DI"
    ><d:waypoint x="20" y="40"/><d:waypoint x="90" y="80"/><d:waypoint x="160" y="40"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram>`;
  const source = diagram({ external: false })
    .replace('id="LX-R1" sourceRef="LX-D1" targetRef="LX-T"', 'id="LX-R1" sourceRef="LX-T" targetRef="LX-D1"')
    .replace("</definitions>", second + "</definitions>");
  const doc = new DOMParser().parseFromString(source, "application/xml");
  const shown = doc.getElementById("LX-R1-DI");
  shown.setAttribute("sourceElement", "LX-T-DI");
  shown.setAttribute("targetElement", "LX-D1-DI");
  // Both planes depict the same collaboration and the same directed link, with distinct routes.
  const hidden = edgeRoute(doc, "LX-R1-Second-DI");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-Diagram"), true);
  assert.deepEqual([shown.getAttribute("sourceElement"), shown.getAttribute("targetElement")],
    ["LX-D1-DI", "LX-T-DI"], "the displayed plane follows the reversed endpoints");
  assert.deepEqual(edgeRoute(doc, "LX-R1-Second-DI"), hidden,
    "the diagram that is not displayed keeps its own endpoints and route");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-Diagram"), false);
  // Opening the second depiction afterwards must reconcile its reversed DI endpoints independently
  // of the semantic link, which is already canonical, while leaving the first plane intact.
  const firstAfter = edgeRoute(doc, "LX-R1-DI");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-SecondDiagram"), true,
    "normalizing the second depiction reconciles its stale DI endpoints");
  assert.deepEqual(edgeRoute(doc, "LX-R1-Second-DI"), {
    source: "LX-D1-Second-DI", target: "LX-T-Second-DI",
    waypoints: [["160", "40"], ["90", "80"], ["20", "40"]],
  }, "the second depiction swaps its endpoints and reverses its route");
  assert.deepEqual(edgeRoute(doc, "LX-R1-DI"), firstAfter,
    "reconciling the second depiction leaves the first plane intact");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-SecondDiagram"), false,
    "the second depiction is stable once reconciled");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-Diagram"), false,
    "the first depiction stays stable after switching back");
});

test("M1 normalization reconciles active-plane waypoints without explicit DI endpoints across depictions", async () => {
  const { diagram } = await import("./fixtures/configured-layout/fixture.mjs");
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const configured = normalizationPolicy();
  const second = `<di:BPMNDiagram id="LX-SecondDiagram" xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI"
    xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"
    ><di:BPMNPlane id="LX-SecondPlane" bpmnElement="LX-Z"
    ><di:BPMNShape id="LX-T-Second-DI" bpmnElement="LX-T" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNShape id="LX-D1-Second-DI" bpmnElement="LX-D1" isHorizontal="true"
    ><dc:Bounds x="200" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNEdge id="LX-R1-Second-DI" bpmnElement="LX-R1"
    ><d:waypoint x="130" y="40"/><d:waypoint x="165" y="80"/><d:waypoint x="200" y="40"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram>`;
  const source = diagram({ external: false })
    .replace('id="LX-R1" sourceRef="LX-D1" targetRef="LX-T"', 'id="LX-R1" sourceRef="LX-T" targetRef="LX-D1"')
    .replace("</definitions>", second + "</definitions>");
  const doc = new DOMParser().parseFromString(source, "application/xml");
  const hidden = edgeRoute(doc, "LX-R1-Second-DI");
  assert.deepEqual([hidden.source, hidden.target], [null, null]);
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-Diagram"), true);
  assert.deepEqual(edgeRoute(doc, "LX-R1-Second-DI"), hidden,
    "the diagram that is not displayed keeps its own route");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-Diagram"), false);
  const firstAfter = edgeRoute(doc, "LX-R1-DI");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-SecondDiagram"), true,
    "normalizing the second depiction reconciles waypoint orientation without explicit DI endpoints");
  assert.deepEqual(edgeRoute(doc, "LX-R1-Second-DI"), {
    source: null, target: null,
    waypoints: [["200", "40"], ["165", "80"], ["130", "40"]],
  }, "the second depiction reverses its task-to-document route");
  assert.deepEqual(edgeRoute(doc, "LX-R1-DI"), firstAfter,
    "reconciling the second depiction leaves the first plane intact");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-SecondDiagram"), false,
    "the second depiction is stable once reconciled");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-Diagram"), false,
    "the first depiction stays stable after switching back");
});

test("M1 normalization reroutes endpoint-free DI whose shapes overlap across depictions", async () => {
  const { diagram } = await import("./fixtures/configured-layout/fixture.mjs");
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const configured = normalizationPolicy();
  // The second depiction stacks the document and the activity on the same bounds, so both endpoint
  // distances of the stored route are equal and neither orientation can be read from the geometry.
  const second = `<di:BPMNDiagram id="LX-SecondDiagram" xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI"
    xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"
    ><di:BPMNPlane id="LX-SecondPlane" bpmnElement="LX-Z"
    ><di:BPMNShape id="LX-T-Second-DI" bpmnElement="LX-T" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNShape id="LX-D1-Second-DI" bpmnElement="LX-D1" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNEdge id="LX-R1-Second-DI" bpmnElement="LX-R1"
    ><d:waypoint x="70" y="75"/><d:waypoint x="70" y="10"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram>`;
  const source = diagram({ external: false })
    .replace('id="LX-R1" sourceRef="LX-D1" targetRef="LX-T"', 'id="LX-R1" sourceRef="LX-T" targetRef="LX-D1"')
    .replace("</definitions>", second + "</definitions>");
  const doc = new DOMParser().parseFromString(source, "application/xml");
  const stored = edgeRoute(doc, "LX-R1-Second-DI");
  assert.deepEqual([stored.source, stored.target], [null, null]);
  assert.deepEqual(stored.waypoints, [["70", "75"], ["70", "10"]], "the second depiction stores the reversed route");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-Diagram"), true);
  const link = doc.getElementById("LX-R1");
  assert.deepEqual([link.getAttribute("sourceRef"), link.getAttribute("targetRef")], ["LX-D1", "LX-T"],
    "the first depiction normalizes the semantic direction");
  assert.deepEqual(edgeRoute(doc, "LX-R1-Second-DI"), stored,
    "the diagram that is not displayed keeps its reversed route");
  const firstAfter = edgeRoute(doc, "LX-R1-DI");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-SecondDiagram"), true,
    "normalizing the second depiction resolves the tied endpoint distances");
  assert.deepEqual(edgeRoute(doc, "LX-R1-Second-DI"), {
    source: null, target: null,
    waypoints: [["70", "10"], ["15", "75"]],
  }, "the tied route docks on the document's top edge and the activity's bottom edge");
  assert.deepEqual(edgeRoute(doc, "LX-R1-DI"), firstAfter,
    "reconciling the second depiction leaves the first plane intact");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-SecondDiagram"), false,
    "the rerouted depiction is stable");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-Diagram"), false,
    "switching back leaves the first depiction stable");
});

test("M1 normalization resolves ambiguous geometry and the semantic direction in one pass", async () => {
  const { diagram } = await import("./fixtures/configured-layout/fixture.mjs");
  const { normalizeProcessDocument } = await import("../dist/internal/process-normalization.js");
  const configured = normalizationPolicy();
  // The displayed depiction stacks the document and the activity on the same bounds while the link
  // still runs task -> document: the semantic direction and the ambiguous geometry are repaired by
  // different branches, and the first pass has to reach the route a second pass would leave alone.
  const second = `<di:BPMNDiagram id="LX-SecondDiagram" xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI"
    xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"
    ><di:BPMNPlane id="LX-SecondPlane" bpmnElement="LX-Z"
    ><di:BPMNShape id="LX-T-Second-DI" bpmnElement="LX-T" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNShape id="LX-D1-Second-DI" bpmnElement="LX-D1" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNEdge id="LX-R1-Second-DI" bpmnElement="LX-R1"
    ><d:waypoint x="70" y="75"/><d:waypoint x="70" y="10"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram>`;
  const source = diagram({ external: false })
    .replace('id="LX-R1" sourceRef="LX-D1" targetRef="LX-T"', 'id="LX-R1" sourceRef="LX-T" targetRef="LX-D1"')
    .replace("</definitions>", second + "</definitions>");
  const doc = new DOMParser().parseFromString(source, "application/xml");
  const hidden = edgeRoute(doc, "LX-R1-DI");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-SecondDiagram"), true,
    "the displayed depiction is reconciled without normalizing another depiction first");
  const link = doc.getElementById("LX-R1");
  assert.deepEqual([link.getAttribute("sourceRef"), link.getAttribute("targetRef")], ["LX-D1", "LX-T"],
    "the semantic direction is canonical");
  assert.deepEqual(edgeRoute(doc, "LX-R1-Second-DI"), {
    source: null, target: null,
    waypoints: [["70", "10"], ["15", "75"]],
  }, "one pass reaches the docked route instead of reversing the stored waypoints");
  assert.deepEqual(edgeRoute(doc, "LX-R1-DI"), hidden,
    "the diagram that is not displayed keeps its own route");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-SecondDiagram"), false,
    "a second normalization of the same depiction reports no change");
  assert.equal(normalizeProcessDocument(doc, configured, "LX-Z", undefined, "LX-Diagram"), false,
    "the other depiction stays stable afterwards");
});

test("configured process parsing uses the annotation role when presentation is omitted", () => {
  const minimal = structuredClone(policy);
  delete minimal.presentation;
  const [{ proc }] = parseProcesses(xml(), readBusinessPolicy(JSON.stringify(minimal)));
  const host = proc.lanes.flatMap(lane => lane.nodes).find(node => node.label === "LX-T");
  assert.equal(host.application, "ONE\n\nTWO\nTHREE");
});
