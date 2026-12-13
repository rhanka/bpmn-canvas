import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { layoutProcess, parseProcesses } from "../dist/layout/index.js";
import { readBusinessPolicy } from "../dist/internal/policy-admission.js";
import { cases, policy, xml } from "./fixtures/configured-layout/fixture.mjs";

globalThis.DOMParser = new JSDOM().window.DOMParser;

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

for (const [name, options] of Object.entries(cases)) {
  test(`configured layout matches the versioned ${name} geometry`, async () => {
    const [{ proc }] = parseProcesses(xml(options), policy);
    const layout = await layoutProcess(proc, {}, policy);
    const expected = JSON.parse(readFileSync(new URL("./fixtures/configured-layout/1/layout.json", import.meta.url), "utf8"));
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
