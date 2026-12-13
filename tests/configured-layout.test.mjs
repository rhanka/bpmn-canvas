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
