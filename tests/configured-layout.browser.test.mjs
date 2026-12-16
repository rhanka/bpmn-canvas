import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runInBrowser } from "./browser/harness.mjs";
import { parseProcesses } from "../dist/layout/index.js";
import { cases, diagram, policy } from "./fixtures/configured-layout/fixture.mjs";

globalThis.DOMParser = new JSDOM().window.DOMParser;

function semantics(xml) {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  for (const diagram of [...doc.getElementsByTagNameNS("*", "BPMNDiagram")]) diagram.remove();
  return new domSerializer().serializeToString(doc);
}

const domSerializer = new JSDOM().window.XMLSerializer;

/** The fixture policy with the normalization contract the switched-diagram cases need. */
function normalizedPolicy() {
  const configured = structuredClone(policy);
  configured.classification.metadata.normalization = {
    externalLaneName: "LX-External", referenceLaneName: "LX-Reference", referenceParticipantName: "LX-Caption",
    externalCalls: "all",
  };
  return configured;
}

/** The fixture's second collaboration, stored un-normalized so the layout has to project it. */
function pendingDiagram(options) {
  return diagram(options)
    .replaceAll("LX-", "LX-B-")
    // The bands and annotation prefixes belong to the profile: only the element ids take the prefix.
    .replaceAll('"LX-B-X"', '"LX-X"').replaceAll('"LX-B-R"', '"LX-R"').replaceAll('"LX-B-C"', '"LX-C"')
    .replaceAll("[LX-B-D]", "[LX-D]").replaceAll("[LX-B-A]", "[LX-A]");
}

/** The document the page imports first, with a pending collaboration appended. */
function withPending(pending) {
  const parser = new DOMParser();
  const active = parser.parseFromString(diagram(), "application/xml");
  const imported = parser.parseFromString(pending, "application/xml");
  active.documentElement.append(...[...imported.documentElement.children].map(child => active.importNode(child, true)));
  return active.documentElement.outerHTML;
}

/** A pending collaboration whose external lane sits in a second flat lane set, with or without DI. */
function laneInSecondSet({ di = true } = {}) {
  const pending = pendingDiagram();
  const lanes = /<laneSet id="LX-B-Lanes">([\s\S]*?)<\/laneSet>/.exec(pending)[1];
  const external = /<lane id="LX-B-a"[\s\S]*?<\/lane>/.exec(lanes)[0];
  const moved = pending.replace(`<laneSet id="LX-B-Lanes">${lanes}</laneSet>`,
    () => `<laneSet id="LX-B-Lanes">${lanes.replace(external, () => "")}</laneSet>` +
      `<laneSet id="LX-B-Lanes2">${external}</laneSet>`);
  return di ? moved : moved.replace(/<di:BPMNShape id="LX-B-a-DI"[\s\S]*?<\/di:BPMNShape>/, () => "");
}

test("a multi-source input association keeps the route for its displayed source", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const name = "LX-Multiple";
  const multi = diagram(cases.external)
    .replace('<dataOutput id="LX-O"', '<dataInput id="LX-I2" name="LX-I2"/><dataOutput id="LX-O"')
    .replace("</inputSet>", "<dataInputRefs>LX-I2</dataInputRefs></inputSet>")
    .replace("<sourceRef>LX-I</sourceRef>", "<sourceRef>LX-I</sourceRef><sourceRef>LX-I2</sourceRef>")
    .replace("</di:BPMNPlane>", '<di:BPMNShape id="LX-I2-DI" bpmnElement="LX-I2"><dc:Bounds x="230" y="180" width="120" height="65"/></di:BPMNShape></di:BPMNPlane>');
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: multi }, policy });
  const [{ proc }] = parseProcesses(run.saved, policy);
  assert.deepEqual(proc.connections.filter(c => c.id === "LX-AI").map(c => c.source), ["LX-I", "LX-I2"]);
  assert.equal(run.repeated.changed, 0);
  assert.deepEqual(run.first.skipped, []);
  assert.equal(run.afterReopen.changed, 0);
  const { x, y, w, h } = run.geometry.shapes["LX-I"];
  assert.deepEqual(run.geometry.edges["LX-AI"][0], [x + Math.floor(w / 2), y + h]);
});

test("a second collaboration sharing a process does not suppress the displayed pool", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const name = "LX-Shared";
  const shared = diagram(cases.references).replace("</collaboration>",
    '</collaboration><collaboration id="LX-Alternate"><participant id="LX-AlternatePool" processRef="LX-Main"/></collaboration>');
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: shared }, policy });
  assert.ok(run.first.changed > 0, JSON.stringify(run.first));
  assert.deepEqual(run.first.skipped, []);
  const golden = new URL("./fixtures/configured-layout/1/di.json", import.meta.url);
  assert.deepEqual(run.geometry, JSON.parse(readFileSync(golden, "utf8")).references);
  assert.deepEqual(run.afterReopen, { changed: 0, skipped: [] });
});

test("configured auto-layout preserves saved containment of nested lanes after reopen", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const name = "LX-Nested";
  const nested = diagram(cases.references)
    .replace(/(<lane id="LX-Reference"[^>]*>.*?)<\/lane>/s,
      '$1<childLaneSet id="LX-ChildLanes"><lane id="LX-Child"/></childLaneSet></lane>')
    .replace(/(bpmnElement="LX-OtherPool"[^>]*>)<dc:Bounds[^>]*\/>/,
      '$1<dc:Bounds x="50" y="500" width="800" height="682"/>')
    .replace(/(bpmnElement="LX-Reference"[^>]*>)<dc:Bounds[^>]*\/>/,
      '$1<dc:Bounds x="80" y="500" width="770" height="682"/>')
    .replace("</di:BPMNPlane>",
      '<di:BPMNShape id="LX-Child-DI" bpmnElement="LX-Child" isHorizontal="true"><dc:Bounds x="110" y="515" width="740" height="652"/></di:BPMNShape></di:BPMNPlane>');
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: nested }, policy });
  const bounds = xml => {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    return ["LX-OtherPool", "LX-Reference", "LX-Child"].map(id => {
      const shape = doc.querySelector(`[bpmnElement="${id}"]`);
      const value = shape.getElementsByTagNameNS("*", "Bounds")[0];
      return ["x", "y", "width", "height"].map(key => Number(value.getAttribute(key)));
    });
  };
  for (const xml of [run.before, run.saved, run.reopenedXml]) {
    const [, [px, py, pw, ph], [cx, cy, cw, ch]] = bounds(xml);
    assert.ok(px <= cx && py <= cy && px + pw >= cx + cw && py + ph >= cy + ch,
      `Child ${cw}×${ch} at (${cx}, ${cy}) must fit in parent ${pw}×${ph} at (${px}, ${py})`);
  }
  assert.deepEqual(bounds(run.saved), bounds(run.before));
  assert.equal(run.reopenedXml, run.saved);
  assert.ok(run.first.changed > 0);
  assert.deepEqual(run.first.skipped, ["LX-Child", "LX-OtherPool", "LX-Reference"]);
  assert.deepEqual(run.afterReopen, { changed: 0, skipped: run.first.skipped });
});

test("configured layout includes the participant with an empty child lane set", { timeout: 120000 }, async (t) => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const empty = diagram(cases.roles).replace(/(<lane id="LX-z"[^>]*>.*?)<\/lane>/s,
    '$1<childLaneSet id="LX-ChildLanes"/></lane>');
  const populated = empty
    .replace('<childLaneSet id="LX-ChildLanes"/>',
      '<childLaneSet id="LX-ChildLanes"><lane id="LX-Child"/></childLaneSet>')
    .replace("</di:BPMNPlane>",
      '<di:BPMNShape id="LX-Child-DI" bpmnElement="LX-Child" isHorizontal="true"><dc:Bounds x="100" y="170" width="80" height="50"/></di:BPMNShape></di:BPMNPlane>');
  const { result } = await runInBrowser(entry, "LX-Empty", page => page.evaluate(() => window.configuredLayout()),
    { cases: ["LX-Imported", "LX-Deleted"], diagrams: { "LX-Imported": empty, "LX-Deleted": populated },
      policy, removeLane: { "LX-Deleted": "LX-Child" } });
  const golden = new URL("./fixtures/configured-layout/1/di.json", import.meta.url);
  const expected = JSON.parse(readFileSync(golden, "utf8")).roles;
  for (const [name, run] of Object.entries(result)) {
    await t.test(name, () => {
      for (const xml of [run.before, run.reopenedXml]) {
        const doc = new DOMParser().parseFromString(xml, "text/xml");
        const childLaneSet = doc.querySelector('[id="LX-z"] > [id="LX-ChildLanes"]');
        assert.equal(childLaneSet?.children.length, 0);
      }
      assert.ok(run.first.changed > 0, JSON.stringify(run.first));
      assert.deepEqual(run.first.skipped, []);
      assert.deepEqual(run.geometry, expected);
      assert.deepEqual(run.reopened, expected);
      assert.deepEqual(run.afterReopen, { changed: 0, skipped: [] });
    });
  }
});

test("configured geometry applies by ID and survives undo and save/reopen", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const diagrams = Object.fromEntries(Object.entries(cases).map(([name, options]) => [name, diagram(options)]));
  const { result } = await runInBrowser(entry, "configured-layout", page => page.evaluate(() => window.configuredLayout()),
    { cases: Object.keys(cases), diagrams, policy });
  const golden = new URL("./fixtures/configured-layout/1/di.json", import.meta.url);
  const update = process.env.UPDATE_CONFIGURED_LAYOUT_GOLDENS === "1";
  const expected = update
    ? Object.fromEntries(Object.entries(result).map(([name, run]) => [name, run.geometry]))
    : JSON.parse(readFileSync(golden, "utf8"));
  assert.deepEqual(Object.keys(result), Object.keys(expected));
  for (const [name, run] of Object.entries(result)) {
    assert.ok(run.first.changed > 0, name);
    assert.deepEqual(run.first.skipped, [], name);
    assert.ok(expected[name].labels?.["LX-S"], name);
    assert.ok(expected[name].labels?.["LX-F1"], name);
    assert.deepEqual(run.geometry.labels, expected[name].labels, name);
    assert.deepEqual(run.reopened.labels, expected[name].labels, name);
    assert.deepEqual(run.geometry, expected[name], name);
    assert.equal(run.repeated.changed, 0, name);
    assert.equal(run.undone, run.before, name);
    assert.equal(run.redone, run.saved, name);
    assert.deepEqual(run.reopened, run.geometry, name);
    assert.deepEqual(run.afterReopen.skipped, [], name);
    assert.equal(run.afterReopen.changed, 0, name);
    assert.equal(run.reopenedXml, run.saved, name);
    assert.equal(semantics(run.saved), semantics(run.before), name);
    const [{ proc }] = parseProcesses(run.saved, policy);
    const stored = new DOMParser().parseFromString(run.saved, "text/xml");
    const owner = id => stored.querySelector(`[id="${id}"]`)?.parentElement?.getAttribute("id");
    if (proc.companion) {
      assert.equal(proc.companion.name, "Stored caption");
      assert.equal(proc.companion.nodes.find(n => n.label === "LX-D1")._task, "LX-T");
      for (const id of ["LX-D1", "LX-D2", "LX-R1", "LX-R2", "LX-R3", "LX-R4"]) {
        assert.equal(owner(id), "LX-Main", id);
      }
    }
    if (proc.lanes.some(lane => lane.kind === "external")) {
      assert.deepEqual(proc.connections.filter(c => c.kind === "trigger").map(c => c.id), ["LX-X1", "LX-X2"]);
      assert.notDeepEqual(run.geometry.edges["LX-X1"], run.geometry.edges["LX-X3"]);
      assert.equal(owner("LX-C1"), "LX-Main");
      assert.equal(owner("LX-X1"), "LX-Main");
      assert.equal(owner("LX-X2"), "LX-Main");
    }
  }
  if (update) writeFileSync(golden, JSON.stringify(expected, null, 1) + "\n");
});

test("normalized presentation owners receive DI and survive layout and reopen", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const configured = structuredClone(policy);
  configured.classification.metadata.normalization = {
    externalLaneName: "LX-External", referenceLaneName: "LX-Reference", referenceParticipantName: "LX-Caption",
    externalCalls: "all",
  };
  Object.assign(configured.presentation.layout.reservedBands, { referenceMargin: 24, referenceDepartureOffset: 8 });
  const raw = diagram().replace(/<lane id="LX-a".*?<\/lane>/, "")
    .replace(/<participant id="LX-OtherPool"[^>]*\/>/, "")
    .replace(/<process id="LX-Other".*?<\/process>/, "")
    .replace(/<di:BPMNShape id="(?:LX-a|LX-OtherPool|LX-Reference)-DI".*?<\/di:BPMNShape>/g, "");
  const { result } = await runInBrowser(entry, "LX-Normalize", page => page.evaluate(() => window.configuredLayout()),
    { cases: ["LX-Raw"], diagrams: { "LX-Raw": raw }, policy: configured });
  const run = result["LX-Raw"];
  const [{ proc }] = parseProcesses(run.saved, configured);
  const { geometry } = run;
  const bounds = id => geometry.shapes[id];
  assert.ok(bounds(proc.lanes[0].id));
  const reference = bounds(proc.companion.participantId);
  const document = bounds("LX-D1");
  assert.equal(document.y, reference.y + 24);
  assert.equal(reference.h, document.h + 48);
  assert.equal(run.repeated.changed, 0);
  assert.deepEqual(run.first.skipped, []);
  assert.deepEqual(run.reopened, geometry);
  assert.equal(run.undone, run.before);
});

test("M4 auto-layout restores a deleted owner and its DI in one undo step", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const configured = structuredClone(policy);
  configured.classification.metadata.normalization = {
    externalLaneName: "LX-External", referenceLaneName: "LX-Reference", referenceParticipantName: "LX-Caption",
    externalCalls: "all",
  };
  const removeLane = { "LX-External": "LX-a", "LX-Reference": "LX-Reference", "LX-Companion": "LX-OtherPool" };
  const cases = Object.keys(removeLane);
  const diagrams = Object.fromEntries(cases.map(name => [name, diagram()]));
  const { result } = await runInBrowser(entry, "LX-Repair", page => page.evaluate(() => window.configuredLayout()),
    { cases, diagrams, policy: configured, removeLane });
  for (const [name, run] of Object.entries(result)) {
    const [{ proc }] = parseProcesses(run.saved, configured);
    for (const id of [proc.lanes[0].id, proc.companion.participantId, proc.companion.laneId]) {
      assert.ok(run.geometry.shapes[id], `${name} ${id}`);
    }
    assert.deepEqual(run.first.skipped, [], name);
    assert.equal(run.undone, run.before, name);
    assert.equal(run.redone, run.saved, name);
    assert.equal(semantics(run.reopenedXml), semantics(run.saved), name);
    assert.deepEqual(run.reopened, run.geometry, name);
    assert.deepEqual(run.repeated, { changed: 0, skipped: [] }, name);
    assert.deepEqual(run.afterReopen, { changed: 0, skipped: [] }, name);
  }
});

test("M1 explicit diagram selection scopes normalization, projection and skipped IDs", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const configured = structuredClone(policy);
  configured.classification.metadata.normalization = {
    externalLaneName: "LX-External", referenceLaneName: "LX-Reference", referenceParticipantName: "LX-Caption",
    externalCalls: "all",
  };
  const inactive = diagram(cases.references).replace(/LX-/g, "LX-Hidden-");
  const hidden = new DOMParser().parseFromString(inactive, "application/xml");
  const active = new DOMParser().parseFromString(diagram(), "application/xml");
  active.documentElement.prepend(...[...hidden.documentElement.children].map(child => active.importNode(child, true)));
  const source = active.documentElement.outerHTML.replace(
    'id="LX-Hidden-R1" sourceRef="LX-Hidden-D1" targetRef="LX-Hidden-T"',
    'id="LX-Hidden-R1" sourceRef="LX-Hidden-T" targetRef="LX-Hidden-D1"');
  const name = "LX-Selected";
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: source }, diagramIds: { [name]: "LX-Diagram" }, policy: configured });
  assert.ok(run.first.changed > 0);
  assert.deepEqual(run.first.skipped, []);
  const reopened = new DOMParser().parseFromString(run.reopenedXml, "application/xml");
  assert.equal(reopened.getElementById("LX-Hidden-R1").getAttribute("sourceRef"), "LX-Hidden-T");
  assert.equal(reopened.getElementById("LX-Lanes").firstElementChild.id, "LX-a");
  assert.deepEqual(run.afterReopen, { changed: 0, skipped: [] });
});

test("M2 auto-layout reverses a directed document association after switching diagrams", { timeout: 120000 }, () =>
  checkDocumentLayoutAfterSwitch(false));

test("M8 auto-layout moves document artifacts to the main process after switching diagrams", { timeout: 120000 }, () =>
  checkDocumentLayoutAfterSwitch(true));

async function checkDocumentLayoutAfterSwitch(collaborationOwned) {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const configured = structuredClone(policy);
  configured.classification.metadata.normalization = {
    externalLaneName: "LX-External", referenceLaneName: "LX-Reference", referenceParticipantName: "LX-Caption",
    externalCalls: "all",
  };
  const parser = new DOMParser();
  const inactive = parser.parseFromString(diagram().replaceAll("LX-", "LX-First-"), "application/xml");
  const active = parser.parseFromString(diagram(cases.references), "application/xml");
  const link = active.getElementById("LX-R1");
  link.setAttribute("sourceRef", "LX-T");
  link.setAttribute("targetRef", "LX-D1");
  const edge = active.getElementById("LX-R1-DI");
  edge.setAttribute("sourceElement", "LX-T-DI");
  edge.setAttribute("targetElement", "LX-D1-DI");
  const artifacts = ["LX-D1", "LX-R1", "LX-R2", "LX-R3"];
  if (collaborationOwned) {
    active.getElementById("LX-Z").append(...artifacts.map(id => active.getElementById(id)));
  }
  inactive.documentElement.append(...[...active.documentElement.children].map(child => inactive.importNode(child, true)));
  const name = "LX-Switch";
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: inactive.documentElement.outerHTML },
      selectDiagramIds: { [name]: "LX-Diagram" }, policy: configured });
  const refs = (xml, id, attrs) => {
    const element = parser.parseFromString(xml, "application/xml").getElementById(id);
    assert.ok(element, id);
    return attrs.map(attr => element.getAttribute(attr));
  };
  const endpoints = ["sourceRef", "targetRef"];
  const diEndpoints = ["sourceElement", "targetElement"];
  assert.deepEqual(refs(run.before, "LX-R1", endpoints), ["LX-T", "LX-D1"]);
  assert.deepEqual(refs(run.saved, "LX-R1", endpoints), ["LX-D1", "LX-T"]);
  assert.deepEqual(refs(run.before, "LX-R1-DI", diEndpoints), ["LX-T-DI", "LX-D1-DI"]);
  assert.deepEqual(refs(run.saved, "LX-R1-DI", diEndpoints), ["LX-D1-DI", "LX-T-DI"]);
  assert.deepEqual(refs(run.saved, "LX-R3", endpoints), refs(run.before, "LX-R3", endpoints));
  const before = parser.parseFromString(run.before, "application/xml");
  const saved = parser.parseFromString(run.saved, "application/xml");
  for (const id of artifacts) {
    assert.equal(before.getElementById(id).parentElement.id, collaborationOwned ? "LX-Z" : "LX-Main", id);
    assert.equal(saved.getElementById(id).parentElement.id, "LX-Main", id);
  }
  const document = run.geometry.shapes["LX-D1"];
  const activity = run.geometry.shapes["LX-T"];
  const route = run.geometry.edges["LX-R1"];
  assert.equal(route[0][1], document.y);
  assert.equal(route.at(-1)[1], activity.y + activity.h);
  assert.deepEqual(run.first.skipped, []);
  assert.equal(run.undone, run.before);
  assert.equal(run.redone, run.saved);
  assert.equal(run.reopenedXml, run.saved);
  assert.deepEqual(run.repeated, { changed: 0, skipped: [] });
  assert.deepEqual(run.afterReopen, { changed: 0, skipped: [] });
}

test("auto-layout applies the switched diagram's normalization deltas in one undo step", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const configured = structuredClone(policy);
  configured.classification.metadata.normalization = {
    externalLaneName: "LX-External", referenceLaneName: "LX-Reference", referenceParticipantName: "LX-Caption",
    externalCalls: "all",
  };
  const parser = new DOMParser();
  // The collaboration opened at import is already normalized; the second one keeps a call in an
  // ordinary lane, its external lane below it and its pools in the stored order.
  const pending = diagram()
    .replaceAll("LX-", "LX-B-")
    // The bands and annotation prefixes belong to the profile: only the element ids take the prefix.
    .replaceAll('"LX-B-X"', '"LX-X"').replaceAll('"LX-B-R"', '"LX-R"').replaceAll('"LX-B-C"', '"LX-C"')
    .replaceAll("[LX-B-D]", "[LX-D]").replaceAll("[LX-B-A]", "[LX-A]")
    .replace("<flowNodeRef>LX-B-T</flowNodeRef></lane>", "<flowNodeRef>LX-B-T</flowNodeRef><flowNodeRef>LX-B-C1</flowNodeRef></lane>")
    .replace("<flowNodeRef>LX-B-C1</flowNodeRef><flowNodeRef>LX-B-C2</flowNodeRef>", "<flowNodeRef>LX-B-C2</flowNodeRef>")
    .replace(/<participant id="LX-B-MainPool"([^>]*)\/>(\s*)<participant id="LX-B-OtherPool"([^>]*)\/>/,
      '<participant id="LX-B-OtherPool"$3/>$2<participant id="LX-B-MainPool"$1/>');
  const active = parser.parseFromString(diagram(), "application/xml");
  const imported = parser.parseFromString(pending, "application/xml");
  active.documentElement.append(...[...imported.documentElement.children].map(child => active.importNode(child, true)));
  const name = "LX-SwitchDeltas";
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: active.documentElement.outerHTML },
      selectDiagramIds: { [name]: "LX-B-Diagram" }, policy: configured });
  const lanes = doc => [...doc.getElementById("LX-B-Lanes").children].filter(el => el.localName === "lane").map(el => el.id);
  const pools = doc => [...doc.getElementById("LX-B-Z").children].filter(el => el.localName === "participant").map(el => el.id);
  const members = (doc, lane) => [...doc.getElementById(lane).getElementsByTagName("flowNodeRef")].map(ref => ref.textContent);
  const before = parser.parseFromString(run.before, "application/xml");
  const saved = parser.parseFromString(run.saved, "application/xml");
  assert.deepEqual(pools(before), ["LX-B-OtherPool", "LX-B-MainPool"]);
  assert.deepEqual(lanes(before), ["LX-B-z", "LX-B-a", "LX-B-m"]);
  assert.deepEqual(members(before, "LX-B-z"), ["LX-B-S", "LX-B-T", "LX-B-C1"]);
  assert.deepEqual(pools(saved), ["LX-B-MainPool", "LX-B-OtherPool"]);
  assert.deepEqual(lanes(saved), ["LX-B-a", "LX-B-z", "LX-B-m"]);
  assert.deepEqual(members(saved, "LX-B-z"), ["LX-B-S", "LX-B-T"]);
  assert.deepEqual(members(saved, "LX-B-a"), ["LX-B-C2", "LX-B-C3", "LX-B-U", "LX-B-C1"]);
  assert.match(saved.getElementById("LX-B-C1").textContent, /"actor":"LX-B-z"/);
  const band = run.geometry.shapes["LX-B-a"];
  for (const id of ["LX-B-C1", "LX-B-I", "LX-B-O"]) {
    const node = run.geometry.shapes[id];
    assert.ok(band.x <= node.x && node.x + node.w <= band.x + band.w, `${id} is laid out in the external band`);
  }
  assert.deepEqual(run.first.skipped, []);
  assert.equal(run.undone, run.before);
  assert.equal(run.redone, run.saved);
  const reopened = parser.parseFromString(run.reopenedXml, "application/xml");
  assert.deepEqual(pools(reopened), pools(saved));
  assert.deepEqual(lanes(reopened), lanes(saved));
  assert.deepEqual(members(reopened, "LX-B-a"), members(saved, "LX-B-a"));
  assert.deepEqual(run.repeated, { changed: 0, skipped: [] });
  assert.deepEqual(run.afterReopen, { changed: 0, skipped: [] });
});

test("auto-layout moves a lane between flat lane sets in the same undo step", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const configured = structuredClone(policy);
  configured.classification.metadata.normalization = {
    externalLaneName: "LX-External", referenceLaneName: "LX-Reference", referenceParticipantName: "LX-Caption",
    externalCalls: "all",
  };
  const parser = new DOMParser();
  // The collaboration opened at import is already normalized; the second one keeps its external lane
  // in a lane set of its own, below the ordinary lanes, so normalization has to transfer it.
  const pending = diagram()
    .replaceAll("LX-", "LX-B-")
    // The bands and annotation prefixes belong to the profile: only the element ids take the prefix.
    .replaceAll('"LX-B-X"', '"LX-X"').replaceAll('"LX-B-R"', '"LX-R"').replaceAll('"LX-B-C"', '"LX-C"')
    .replaceAll("[LX-B-D]", "[LX-D]").replaceAll("[LX-B-A]", "[LX-A]");
  const lanes = /<laneSet id="LX-B-Lanes">([\s\S]*?)<\/laneSet>/.exec(pending)[1];
  const externalLane = /<lane id="LX-B-a"[\s\S]*?<\/lane>/.exec(lanes)[0];
  const source = pending.replace(`<laneSet id="LX-B-Lanes">${lanes}</laneSet>`,
    `<laneSet id="LX-B-Lanes">${lanes.replace(externalLane, "")}</laneSet>` +
    `<laneSet id="LX-B-Lanes2">${externalLane}</laneSet>`);
  const active = parser.parseFromString(diagram(), "application/xml");
  const imported = parser.parseFromString(source, "application/xml");
  active.documentElement.append(...[...imported.documentElement.children].map(child => active.importNode(child, true)));
  const name = "LX-SwitchLaneSets";
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: active.documentElement.outerHTML },
      selectDiagramIds: { [name]: "LX-B-Diagram" }, policy: configured });
  const sets = (doc, id) => [...doc.getElementById(id).children].filter(el => el.localName === "lane").map(el => el.id);
  const before = parser.parseFromString(run.before, "application/xml");
  const saved = parser.parseFromString(run.saved, "application/xml");
  assert.deepEqual(sets(before, "LX-B-Lanes"), ["LX-B-z", "LX-B-m"]);
  assert.deepEqual(sets(before, "LX-B-Lanes2"), ["LX-B-a"]);
  assert.equal(run.containment.before["LX-B-a"], "LX-B-Lanes2");
  assert.deepEqual(sets(saved, "LX-B-Lanes"), ["LX-B-a", "LX-B-z", "LX-B-m"]);
  assert.deepEqual(sets(saved, "LX-B-Lanes2"), []);
  assert.equal(run.containment.saved["LX-B-a"], "LX-B-Lanes", "the transferred lane changes parent");
  const band = run.geometry.shapes["LX-B-a"];
  for (const id of ["LX-B-C1", "LX-B-I", "LX-B-O"]) {
    const node = run.geometry.shapes[id];
    assert.ok(band.x <= node.x && node.x + node.w <= band.x + band.w, `${id} is laid out in the external band`);
  }
  assert.deepEqual(run.first.skipped, []);
  assert.equal(run.undone, run.before, "one undo restores the lane sets byte for byte");
  assert.equal(run.redone, run.saved);
  const reopened = parser.parseFromString(run.reopenedXml, "application/xml");
  assert.deepEqual(sets(reopened, "LX-B-Lanes"), sets(saved, "LX-B-Lanes"));
  assert.deepEqual(sets(reopened, "LX-B-Lanes2"), sets(saved, "LX-B-Lanes2"));
  assert.deepEqual(run.reopened, run.geometry, "reopening keeps the geometry of the transferred lane");
  assert.deepEqual(run.repeated, { changed: 0, skipped: [] });
  assert.deepEqual(run.afterReopen, { changed: 0, skipped: [] });
});

test("normalization shapes the owners in the diagram that is shown only", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const configured = structuredClone(policy);
  configured.classification.metadata.normalization = {
    externalLaneName: "LX-External", referenceLaneName: "LX-Reference", referenceParticipantName: "LX-Caption",
    externalCalls: "all",
  };
  // The external lane is missing from this file, so normalization recreates it and owes it a shape.
  const raw = diagram().replace(/<lane id="LX-a".*?<\/lane>/s, "")
    .replace(/<participant id="LX-OtherPool"[^>]*\/>/, "")
    .replace(/<process id="LX-Other".*?<\/process>/s, "")
    .replace(/<di:BPMNShape id="(?:LX-a|LX-OtherPool|LX-Reference)-DI".*?<\/di:BPMNShape>/g, "");
  const second = `<di:BPMNDiagram id="LX-SecondDiagram" xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI"
    xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"
    ><di:BPMNPlane id="LX-SecondPlane" bpmnElement="LX-Z"
    ><di:BPMNShape id="LX-MainPool-Second-DI" bpmnElement="LX-MainPool" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="800" height="400"/></di:BPMNShape></di:BPMNPlane></di:BPMNDiagram>`;
  const source = raw.replace("</definitions>", second + "</definitions>");
  const name = "LX-InactivePlane";
  // Dropping the restored lane makes the layout restore it as well, not only the import.
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: source }, policy: configured, removeLane: { [name]: "LX_External" } });
  const planeRefs = xml => {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const refs = { "LX-Plane": [], "LX-SecondPlane": [] };
    for (const shape of doc.getElementsByTagNameNS("http://www.omg.org/spec/BPMN/20100524/DI", "BPMNShape")) {
      refs[shape.parentElement.id]?.push(shape.getAttribute("bpmnElement"));
    }
    return refs;
  };
  const unique = refs => new Set(refs).size === refs.length;
  const before = planeRefs(run.before);
  const saved = planeRefs(run.saved);
  assert.deepEqual(before["LX-SecondPlane"], ["LX-MainPool"], "import keeps the restored owners out of the diagram that is not shown");
  assert.ok(!before["LX-Plane"].includes("LX_External"), "the lane the import restored is gone before the layout runs");
  assert.deepEqual(saved["LX-SecondPlane"], ["LX-MainPool"], "the layout keeps the restored owners out of the diagram that is not shown");
  assert.equal(saved["LX-Plane"].filter(ref => ref === "LX_External").length, 1, "the layout restores the lane once in the diagram it shows");
  assert.ok(unique(saved["LX-Plane"]), `every owner has one shape, got ${JSON.stringify(saved["LX-Plane"])}`);
  assert.deepEqual(run.first.skipped, []);
  assert.deepEqual(run.afterReopen, { changed: 0, skipped: [] });
});

test("M1 owner restoration adopts a lane that lives in another lane set", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const name = "LX-SwitchOwner";
  // The external lane is stored in a second flat lane set and the shown diagram draws no shape for
  // it, so the command has to restore that owner from the projection.
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: withPending(laneInSecondSet({ di: false })) },
      selectDiagramIds: { [name]: "LX-B-Diagram" }, policy: normalizedPolicy(), watch: { [name]: ["LX-B-a"] } });
  assert.deepEqual(run.identity["LX-B-a"], { count: 1, retained: true, claimed: true },
    "the restored owner is the imported lane, once, still owning its id");
  assert.deepEqual(run.identityUndone["LX-B-a"], { count: 1, retained: true, claimed: true },
    "undo keeps the imported lane and its id claim");
  assert.deepEqual(run.identityRedone["LX-B-a"], { count: 1, retained: true, claimed: true },
    "redo keeps the imported lane and its id claim");
  assert.equal(run.containment.before["LX-B-a"], "LX-B-Lanes2");
  assert.equal(run.containment.undone["LX-B-a"], "LX-B-Lanes2",
    "one undo puts the lane back in the lane set it came from");
  assert.equal(run.containment.redone["LX-B-a"], "LX-B-Lanes", "redo reapplies the transfer");
  const saved = new DOMParser().parseFromString(run.saved, "application/xml");
  const lanes = id => [...saved.getElementById(id).children].filter(el => el.localName === "lane").map(el => el.id);
  assert.deepEqual(lanes("LX-B-Lanes"), ["LX-B-a", "LX-B-z", "LX-B-m"]);
  assert.deepEqual(lanes("LX-B-Lanes2"), [], "the lane set the lane left is emptied");
  assert.ok(run.first.changed > 0);
  assert.deepEqual(run.first.skipped, []);
  assert.equal(run.undone, run.before);
  assert.equal(run.redone, run.saved);
  assert.deepEqual(run.reopened, run.geometry);
  assert.deepEqual(run.repeated, { changed: 0, skipped: [] });
  assert.deepEqual(run.afterReopen, { changed: 0, skipped: [] });
});

test("M2 auto-layout reverses a directed document association without a rendered edge", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const parser = new DOMParser();
  const inactive = parser.parseFromString(diagram().replaceAll("LX-", "LX-First-"), "application/xml");
  const active = parser.parseFromString(diagram(cases.references), "application/xml");
  const link = active.getElementById("LX-R1");
  link.setAttribute("sourceRef", "LX-T");
  link.setAttribute("targetRef", "LX-D1");
  // The selected diagram shows no route for the link, so no rendered connection exists to reverse.
  active.getElementById("LX-R1-DI").remove();
  inactive.documentElement.append(...[...active.documentElement.children].map(child => inactive.importNode(child, true)));
  const name = "LX-Reverse";
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: inactive.documentElement.outerHTML },
      selectDiagramIds: { [name]: "LX-Diagram" }, policy: normalizedPolicy() });
  const refs = (xml, id, attrs) => {
    const element = parser.parseFromString(xml, "application/xml").getElementById(id);
    assert.ok(element, id);
    return attrs.map(attr => element.getAttribute(attr));
  };
  const endpoints = ["sourceRef", "targetRef"];
  assert.deepEqual(refs(run.before, "LX-R1", endpoints), ["LX-T", "LX-D1"]);
  assert.deepEqual(refs(run.saved, "LX-R1", endpoints), ["LX-D1", "LX-T"],
    "the endpoints follow the projection even without a connection");
  assert.equal(parser.parseFromString(run.saved, "application/xml").getElementById("LX-R1-DI"), null,
    "no edge is invented for a link the diagram does not draw");
  assert.deepEqual(run.first.skipped, ["LX-D1->LX-T"], "the link has no DI, so it is reported as unplaced");
  assert.equal(run.undone, run.before, "one undo restores the stored direction byte for byte");
  assert.equal(run.redone, run.saved);
  assert.equal(run.reopenedXml, run.saved);
  assert.deepEqual(run.repeated, { changed: 0, skipped: ["LX-D1->LX-T"] });
  assert.deepEqual(run.afterReopen, { changed: 0, skipped: ["LX-D1->LX-T"] });
});

test("the reported change count covers owners that changed semantically", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const kept = "LX-SwitchValues", restored = "LX-SwitchValuesOwner";
  const source = withPending(laneInSecondSet());
  const { result } = await runInBrowser(entry, kept, page => page.evaluate(() => window.configuredLayout()),
    { cases: [kept, restored], diagrams: { [kept]: source, [restored]: source },
      selectDiagramIds: { [kept]: "LX-B-Diagram", [restored]: "LX-B-Diagram" }, policy: normalizedPolicy(),
      removeLane: { [restored]: "LX-B-Reference" } });
  // Restoring a deleted owner must not change how many owners the command reports: the lane sets
  // whose collections changed are owners too, whether or not an owner had to be recreated.
  assert.ok(result[kept].first.changed > 0, JSON.stringify(result[kept].first));
  assert.deepEqual(result[restored].first.skipped, []);
  assert.equal(result[restored].first.changed, result[kept].first.changed);
});

test("the command reverses a directed link in the diagram it displays only", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  // The pending collaboration stores a directed link the other way round and is depicted twice, with
  // distinct routes: switching to the second collaboration reverses the link in the plane that is
  // shown and leaves the route of the other depiction alone.
  const secondPlane = `<di:BPMNDiagram id="LX-B-Diagram2" xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI"
    xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"
    ><di:BPMNPlane id="LX-B-Plane2" bpmnElement="LX-B-Z"
    ><di:BPMNShape id="LX-B-T-Second-DI" bpmnElement="LX-B-T" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNShape id="LX-B-D1-Second-DI" bpmnElement="LX-B-D1" isHorizontal="true"
    ><dc:Bounds x="200" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNEdge id="LX-B-R1-Second-DI" bpmnElement="LX-B-R1"
      sourceElement="LX-B-T-Second-DI" targetElement="LX-B-D1-Second-DI"
    ><d:waypoint x="20" y="40"/><d:waypoint x="90" y="80"/><d:waypoint x="160" y="40"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram>`;
  const pending = pendingDiagram({ external: false })
    .replace('id="LX-B-R1" sourceRef="LX-B-D1" targetRef="LX-B-T"', 'id="LX-B-R1" sourceRef="LX-B-T" targetRef="LX-B-D1"')
    .replace('id="LX-B-R1-DI" bpmnElement="LX-B-R1"',
      'id="LX-B-R1-DI" bpmnElement="LX-B-R1" sourceElement="LX-B-T-DI" targetElement="LX-B-D1-DI"')
    .replace("</definitions>", secondPlane + "</definitions>");
  const name = "LX-B-SecondPlane";
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: withPending(pending) },
      selectDiagramIds: { [name]: "LX-B-Diagram" }, secondDiagramIds: { [name]: "LX-B-Diagram2" },
      policy: normalizedPolicy() });
  const refs = (xml, id, attrs) => {
    const element = new DOMParser().parseFromString(xml, "application/xml").getElementById(id);
    assert.ok(element, id);
    return attrs.map(attr => element.getAttribute(attr));
  };
  const route = (xml, id) => {
    const element = new DOMParser().parseFromString(xml, "application/xml").getElementById(id);
    return [...element.getElementsByTagNameNS("http://www.omg.org/spec/DD/20100524/DI", "waypoint")]
      .map(point => [point.getAttribute("x"), point.getAttribute("y")]);
  };
  const endpoints = ["sourceRef", "targetRef"];
  const diEndpoints = ["sourceElement", "targetElement"];
  assert.deepEqual(refs(run.before, "LX-B-R1", endpoints), ["LX-B-T", "LX-B-D1"]);
  assert.deepEqual(refs(run.saved, "LX-B-R1", endpoints), ["LX-B-D1", "LX-B-T"]);
  assert.deepEqual(refs(run.saved, "LX-B-R1-DI", diEndpoints), ["LX-B-D1-DI", "LX-B-T-DI"],
    "the displayed plane follows the reversed endpoints");
  assert.deepEqual(refs(run.saved, "LX-B-R1-Second-DI", diEndpoints), ["LX-B-T-Second-DI", "LX-B-D1-Second-DI"],
    "the diagram that is not displayed keeps its own endpoints");
  assert.deepEqual(route(run.saved, "LX-B-R1-Second-DI"), [["20", "40"], ["90", "80"], ["160", "40"]],
    "the diagram that is not displayed keeps its own route");
  assert.deepEqual(run.first.skipped, []);
  assert.equal(run.undone, run.before, "one undo restores the stored direction byte for byte");
  assert.equal(run.redone, run.saved);
  assert.equal(run.reopenedXml, run.saved);
  // Switching A -> B reconciles the second plane's stale DI endpoints in an undoable command,
  // counts the DI-only change, leaves A intact, and stabilizes both diagrams individually.
  const { second } = run;
  assert.equal(second.first.changed, 1, "DI-only reconciliation counts in the reported change count");
  assert.deepEqual(refs(second.saved, "LX-B-R1", endpoints), ["LX-B-D1", "LX-B-T"]);
  assert.deepEqual(refs(second.saved, "LX-B-R1-Second-DI", diEndpoints), ["LX-B-D1-Second-DI", "LX-B-T-Second-DI"],
    "the second depiction reconciles its DI endpoints against the canonical model");
  assert.deepEqual(route(second.saved, "LX-B-R1-Second-DI"), [["160", "40"], ["90", "80"], ["20", "40"]],
    "the second depiction reverses its route to match");
  assert.deepEqual(refs(second.saved, "LX-B-R1-DI", diEndpoints), ["LX-B-D1-DI", "LX-B-T-DI"],
    "the first plane keeps its endpoints when the second is laid out");
  assert.deepEqual(route(second.saved, "LX-B-R1-DI"), route(run.saved, "LX-B-R1-DI"),
    "the first plane keeps its route when the second is laid out");
  assert.equal(second.repeated.changed, 0, "a second layout on B reports no changes");
  assert.equal(second.undone, second.before, "one undo restores B's stale DI byte for byte");
  assert.equal(second.redone, second.saved, "redo reapplies B's DI reconciliation byte for byte");
  assert.deepEqual(second.backToFirst, { changed: 0, skipped: [] }, "switching B -> A leaves A stable");
  assert.equal(second.reopenedSecondXml, second.saved);
  assert.equal(second.afterReopenSecond.changed, 0, "B is stable after reopening");
  assert.equal(second.reopenedFirstXml, second.saved);
  assert.deepEqual(second.afterReopenFirst, { changed: 0, skipped: [] }, "A is stable after reopening");
  assert.deepEqual(refs(second.importedSecondXml, "LX-B-R1-Second-DI", diEndpoints), ["LX-B-D1-Second-DI", "LX-B-T-Second-DI"],
    "reopening A's saved XML onto B reconciles B's DI at import");
  assert.deepEqual(route(second.importedSecondXml, "LX-B-R1-Second-DI"), [["160", "40"], ["90", "80"], ["20", "40"]]);
  assert.deepEqual(route(second.importedSecondXml, "LX-B-R1-DI"), route(run.saved, "LX-B-R1-DI"));
  assert.equal(second.afterImportSecond.changed, 0, "laying out B after import-reconciliation reports no changes");
});

test("M2 documentation reconciliation preserves imported ID-bearing objects across execute, undo and redo", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const parser = new DOMParser();
  // Call activity carries an imported ID-bearing documentation entry and receives actor metadata
  // after switching diagrams; a duplicate external lane carries an imported ID-bearing JSON
  // documentation entry whose band marker is stripped in place.
  const pending = pendingDiagram()
    .replace("<flowNodeRef>LX-B-T</flowNodeRef></lane>", "<flowNodeRef>LX-B-T</flowNodeRef><flowNodeRef>LX-B-C1</flowNodeRef></lane>")
    .replace("<flowNodeRef>LX-B-C1</flowNodeRef><flowNodeRef>LX-B-C2</flowNodeRef>", "<flowNodeRef>LX-B-C2</flowNodeRef>")
    .replace('<callActivity id="LX-B-C1" name="External call"/>',
      '<callActivity id="LX-B-C1" name="External call"><documentation id="LX-B-Doc">Existing documentation</documentation></callActivity>')
    .replace("</laneSet>",
      '<lane id="LX-B-Dup" name="LX-B-Dup"><documentation id="LX-B-DupDoc">{"lx":{"band":"LX-X","actor":"LX-Keep"}}</documentation></lane></laneSet>')
    .replace("</di:BPMNPlane>",
      '<di:BPMNShape id="LX-B-Dup-DI" bpmnElement="LX-B-Dup" isHorizontal="true"><dc:Bounds x="80" y="300" width="600" height="80"/></di:BPMNShape></di:BPMNPlane>');
  const name = "LX-B-DocIdentity";
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: withPending(pending) },
      selectDiagramIds: { [name]: "LX-B-Diagram" }, policy: normalizedPolicy(),
      watch: { [name]: ["LX-B-Doc", "LX-B-DupDoc"] } });
  for (const id of ["LX-B-Doc", "LX-B-DupDoc"]) {
    assert.deepEqual(run.identity[id], { count: 1, retained: true, claimed: true },
      `${id} retains its imported object and id claim after execute`);
    assert.deepEqual(run.identityUndone[id], { count: 1, retained: true, claimed: true },
      `${id} retains its imported object and id claim after undo`);
    assert.deepEqual(run.identityRedone[id], { count: 1, retained: true, claimed: true },
      `${id} retains its imported object and id claim after redo`);
  }
  const docs = (xml, id) => [...parser.parseFromString(xml, "application/xml").getElementById(id).children]
    .filter(el => el.localName === "documentation").map(el => ({ id: el.getAttribute("id"), text: el.textContent }));
  assert.deepEqual(docs(run.before, "LX-B-C1"), [{ id: "LX-B-Doc", text: "Existing documentation" }]);
  assert.deepEqual(docs(run.saved, "LX-B-C1"), [
    { id: null, text: '{"lx":{"actor":"LX-B-z"}}' },
    { id: "LX-B-Doc", text: "Existing documentation" },
  ]);
  assert.deepEqual(docs(run.before, "LX-B-Dup"), [{ id: "LX-B-DupDoc", text: '{"lx":{"band":"LX-X","actor":"LX-Keep"}}' }]);
  assert.deepEqual(docs(run.saved, "LX-B-Dup"), [{ id: "LX-B-DupDoc", text: '{"lx":{"actor":"LX-Keep"}}' }]);
  assert.equal(run.undone, run.before, "one undo restores documentation collections and texts byte for byte");
  assert.equal(run.redone, run.saved, "redo reapplies documentation changes byte for byte");
  assert.deepEqual(run.first.skipped, []);
  assert.deepEqual(run.repeated, { changed: 0, skipped: [] });
  assert.deepEqual(run.afterReopen, { changed: 0, skipped: [] });
});

test("M1 switching diagrams reconciles endpoint-free DI of overlapping shapes across execute, undo, redo and reopen", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  // The second depiction stacks the document and the activity on the same bounds: the stored route
  // runs from the activity's bottom edge to the document's top edge, so both endpoint distances of
  // the reconciliation tie and the direction of the route cannot be read from the geometry.
  const secondPlane = `<di:BPMNDiagram id="LX-B-Diagram2" xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI"
    xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"
    ><di:BPMNPlane id="LX-B-Plane2" bpmnElement="LX-B-Z"
    ><di:BPMNShape id="LX-B-T-Second-DI" bpmnElement="LX-B-T" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNShape id="LX-B-D1-Second-DI" bpmnElement="LX-B-D1" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNEdge id="LX-B-R1-Second-DI" bpmnElement="LX-B-R1"
    ><d:waypoint x="70" y="75"/><d:waypoint x="70" y="10"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram>`;
  const pending = pendingDiagram({ external: false })
    .replace('id="LX-B-R1" sourceRef="LX-B-D1" targetRef="LX-B-T"', 'id="LX-B-R1" sourceRef="LX-B-T" targetRef="LX-B-D1"')
    .replace("</definitions>", secondPlane + "</definitions>");
  const name = "LX-B-SecondPlaneNoEnds";
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: withPending(pending) },
      selectDiagramIds: { [name]: "LX-B-Diagram" }, secondDiagramIds: { [name]: "LX-B-Diagram2" },
      policy: normalizedPolicy() });
  const refs = (xml, id, attrs) => {
    const element = new DOMParser().parseFromString(xml, "application/xml").getElementById(id);
    assert.ok(element, id);
    return attrs.map(attr => element.getAttribute(attr));
  };
  const route = (xml, id) => {
    const element = new DOMParser().parseFromString(xml, "application/xml").getElementById(id);
    return [...element.getElementsByTagNameNS("http://www.omg.org/spec/DD/20100524/DI", "waypoint")]
      .map(point => [point.getAttribute("x"), point.getAttribute("y")]);
  };
  const endpoints = ["sourceRef", "targetRef"];
  const diEndpoints = ["sourceElement", "targetElement"];
  assert.deepEqual(refs(run.before, "LX-B-R1", endpoints), ["LX-B-T", "LX-B-D1"]);
  assert.deepEqual(refs(run.saved, "LX-B-R1", endpoints), ["LX-B-D1", "LX-B-T"]);
  assert.deepEqual(refs(run.saved, "LX-B-R1-Second-DI", diEndpoints), [null, null]);
  assert.deepEqual(route(run.saved, "LX-B-R1-Second-DI"), [["70", "75"], ["70", "10"]],
    "the diagram that is not displayed keeps its own reversed task-to-document route");
  assert.deepEqual(run.first.skipped, []);
  assert.equal(run.undone, run.before);
  assert.equal(run.redone, run.saved);
  assert.equal(run.reopenedXml, run.saved);
  const { second } = run;
  assert.deepEqual(route(second.before, "LX-B-R1-Second-DI"), [["70", "75"], ["70", "10"]],
    "the second depiction starts from the stored reversed route");
  assert.equal(second.first.changed, 1, "DI-only waypoint reconciliation counts in the reported change count");
  assert.deepEqual(refs(second.saved, "LX-B-R1", endpoints), ["LX-B-D1", "LX-B-T"]);
  assert.deepEqual(refs(second.saved, "LX-B-R1-Second-DI", diEndpoints), [null, null]);
  assert.deepEqual(route(second.saved, "LX-B-R1-Second-DI"), [["70", "10"], ["15", "75"]],
    "the tied route docks on the document's top edge and the activity's bottom edge");
  assert.deepEqual(route(second.saved, "LX-B-R1-DI"), route(run.saved, "LX-B-R1-DI"),
    "the first plane keeps its route when the second is laid out");
  assert.equal(second.repeated.changed, 0, "a second layout on B reports no changes");
  assert.equal(second.undone, second.before, "one undo restores B's original waypoints byte for byte");
  assert.equal(second.redone, second.saved, "redo reapplies B's waypoint reconciliation byte for byte");
  assert.deepEqual(second.backToFirst, { changed: 0, skipped: [] }, "switching B -> A leaves A stable");
  assert.equal(second.reopenedSecondXml, second.saved);
  assert.equal(second.afterReopenSecond.changed, 0, "B is stable after reopening");
  assert.equal(second.reopenedFirstXml, second.saved);
  assert.deepEqual(second.afterReopenFirst, { changed: 0, skipped: [] }, "A is stable after reopening");
  assert.deepEqual(route(second.importedSecondXml, "LX-B-R1-Second-DI"), [["70", "10"], ["15", "75"]],
    "reopening A's saved XML onto B reroutes B's active edge at import");
  assert.deepEqual(route(second.importedSecondXml, "LX-B-R1-DI"), route(run.saved, "LX-B-R1-DI"));
  assert.equal(second.afterImportSecond.changed, 0, "laying out B after import-reconciliation reports no changes");
});

test("M1 the ambiguous depiction reaches its docked route in one layout without a prior depiction", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  // The displayed depiction stacks the document and the activity on the same bounds while the link
  // still runs task -> document: semantic reversal and the ambiguous geometry are both repaired by
  // the first layout, so the next layout of the same depiction has nothing left to change.
  const secondPlane = `<di:BPMNDiagram id="LX-B-Diagram2" xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI"
    xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:d="http://www.omg.org/spec/DD/20100524/DI"
    ><di:BPMNPlane id="LX-B-Plane2" bpmnElement="LX-B-Z"
    ><di:BPMNShape id="LX-B-T-Second-DI" bpmnElement="LX-B-T" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNShape id="LX-B-D1-Second-DI" bpmnElement="LX-B-D1" isHorizontal="true"
    ><dc:Bounds x="10" y="10" width="120" height="65"/></di:BPMNShape>
    <di:BPMNEdge id="LX-B-R1-Second-DI" bpmnElement="LX-B-R1"
    ><d:waypoint x="70" y="75"/><d:waypoint x="70" y="10"/></di:BPMNEdge>
    </di:BPMNPlane></di:BPMNDiagram>`;
  const pending = pendingDiagram({ external: false })
    .replace('id="LX-B-R1" sourceRef="LX-B-D1" targetRef="LX-B-T"', 'id="LX-B-R1" sourceRef="LX-B-T" targetRef="LX-B-D1"')
    .replace("</definitions>", secondPlane + "</definitions>");
  const name = "LX-B-SecondPlaneSelected";
  const { result: { [name]: run } } = await runInBrowser(entry, name, page => page.evaluate(() => window.configuredLayout()),
    { cases: [name], diagrams: { [name]: withPending(pending) },
      selectDiagramIds: { [name]: "LX-B-Diagram2" }, policy: normalizedPolicy() });
  const refs = (xml, id, attrs) => {
    const element = new DOMParser().parseFromString(xml, "application/xml").getElementById(id);
    assert.ok(element, id);
    return attrs.map(attr => element.getAttribute(attr));
  };
  const route = (xml, id) => {
    const element = new DOMParser().parseFromString(xml, "application/xml").getElementById(id);
    return [...element.getElementsByTagNameNS("http://www.omg.org/spec/DD/20100524/DI", "waypoint")]
      .map(point => [point.getAttribute("x"), point.getAttribute("y")]);
  };
  const endpoints = ["sourceRef", "targetRef"];
  const diEndpoints = ["sourceElement", "targetElement"];
  assert.deepEqual(refs(run.before, "LX-B-R1", endpoints), ["LX-B-T", "LX-B-D1"],
    "the ambiguous depiction starts from the stored task-to-document direction");
  assert.deepEqual(route(run.before, "LX-B-R1-Second-DI"), [["70", "75"], ["70", "10"]],
    "the ambiguous depiction starts from the stored reversed route");
  assert.deepEqual(refs(run.saved, "LX-B-R1", endpoints), ["LX-B-D1", "LX-B-T"],
    "one layout normalizes the semantic direction");
  assert.deepEqual(refs(run.saved, "LX-B-R1-Second-DI", diEndpoints), [null, null]);
  assert.deepEqual(route(run.saved, "LX-B-R1-Second-DI"), [["70", "10"], ["15", "75"]],
    "the same layout reaches the docked route instead of only reversing the waypoints");
  assert.deepEqual(route(run.saved, "LX-B-R1-DI"), route(run.before, "LX-B-R1-DI"),
    "the diagram that is not displayed keeps its own route");
  assert.equal(run.first.changed, 1, "both repairs count once for the reconciled link");
  assert.equal(run.repeated.changed, 0,
    "a second layout of the same depiction reports no change without normalizing another depiction first");
  assert.equal(run.undone, run.before, "one undo restores the ambiguous depiction byte for byte");
  assert.equal(run.redone, run.saved, "redo reapplies the semantic and waypoint reconciliation");
  assert.equal(run.reopenedXml, run.saved);
  assert.equal(run.afterReopen.changed, 0, "the reconciled depiction is stable after reopening");
});

test("M2 lane containment reconciles anonymous lane sets across execute, undo, redo and reopen", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const parser = new DOMParser();
  const anonymizeSets = source => source
    .replace('<laneSet id="LX-B-Lanes">', "<laneSet>")
    .replace('<laneSet id="LX-B-Lanes2">', "<laneSet>");
  const diagrams = {
    "LX-AnonSets": withPending(anonymizeSets(laneInSecondSet({ di: true }))),
    "LX-AnonSetsOwner": withPending(anonymizeSets(laneInSecondSet({ di: false }))),
  };
  const { result } = await runInBrowser(entry, "LX-AnonSets", page => page.evaluate(() => window.configuredLayout()), {
    cases: Object.keys(diagrams), diagrams,
    selectDiagramIds: { "LX-AnonSets": "LX-B-Diagram", "LX-AnonSetsOwner": "LX-B-Diagram" },
    policy: normalizedPolicy(),
    watch: { "LX-AnonSets": ["LX-B-a"], "LX-AnonSetsOwner": ["LX-B-a"] },
  });
  const anonSets = xml => {
    const process = parser.parseFromString(xml, "application/xml").getElementById("LX-B-Main");
    return [...process.children].filter(el => el.localName === "laneSet").map(set => ({
      id: set.getAttribute("id"),
      lanes: [...set.children].filter(el => el.localName === "lane").map(el => el.id),
    }));
  };
  for (const [name, run] of Object.entries(result)) {
    assert.deepEqual(anonSets(run.before), [
      { id: null, lanes: ["LX-B-z", "LX-B-m"] },
      { id: null, lanes: ["LX-B-a"] },
    ], `${name}: starts with two anonymous lane sets`);
    assert.equal(run.containment.before["LX-B-a"], "LX-B-Main#1", `${name}: initial parent is ordinal 1`);
    assert.deepEqual(anonSets(run.saved), [
      { id: null, lanes: ["LX-B-a", "LX-B-z", "LX-B-m"] },
      { id: null, lanes: [] },
    ], `${name}: transfers LX-B-a to anonymous set 0`);
    assert.equal(run.containment.saved["LX-B-a"], "LX-B-Main#0", `${name}: live parent moves to ordinal 0`);
    assert.deepEqual(run.identity["LX-B-a"], { count: 1, retained: true, claimed: true }, `${name}: retains lane identity`);
    assert.deepEqual(run.identityUndone["LX-B-a"], { count: 1, retained: true, claimed: true }, `${name}: retains lane identity on undo`);
    assert.deepEqual(run.identityRedone["LX-B-a"], { count: 1, retained: true, claimed: true }, `${name}: retains lane identity on redo`);
    assert.equal(run.containment.undone["LX-B-a"], "LX-B-Main#1", `${name}: undo restores parent to ordinal 1`);
    assert.equal(run.containment.redone["LX-B-a"], "LX-B-Main#0", `${name}: redo reapplies parent to ordinal 0`);
    assert.equal(run.undone, run.before, `${name}: undo restores XML byte for byte`);
    assert.equal(run.redone, run.saved, `${name}: redo restores XML byte for byte`);
    assert.deepEqual(anonSets(run.reopenedXml), anonSets(run.saved), `${name}: reopened XML keeps anonymous set containment`);
    assert.equal(semantics(run.reopenedXml), semantics(run.saved), `${name}: reopened semantic XML matches saved byte for byte`);
    assert.deepEqual(run.reopened, run.geometry, `${name}: reopening preserves geometry`);
    assert.ok(run.first.changed > 0, name);
    assert.deepEqual(run.first.skipped, [], name);
    assert.deepEqual(run.repeated, { changed: 0, skipped: [] }, name);
    assert.deepEqual(run.afterReopen, { changed: 0, skipped: [] }, name);
  }
});

test("M3 diagram data ordering resolves the active diagram when classification.metadata is undefined", { timeout: 120000 }, async () => {
  const entry = fileURLToPath(new URL("./browser/page-configured-layout.mjs", import.meta.url));
  const parser = new DOMParser();
  const configured = structuredClone(policy);
  delete configured.classification.metadata;
  configured.presentation.layout.reservedBands.dataOrder = "diagram";
  const makeShapes = (suffix, includePool) => [
    ...(includePool ? [["LX-MainPool", 40, 40, 760, 260], ["LX-z", 70, 40, 730, 260]] : []),
    ["LX-S", 110, 120, 36, 36],
    ["LX-T", 210, 100, 120, 65],
    ["LX-V", 430, 100, 120, 65],
    ["LX-E", 640, 120, 36, 36],
    ["LX-Obj", 320, 210, 36, 50],
  ].map(([id, x, y, w, h]) =>
    `<di:BPMNShape id="${id}-${suffix}-DI" bpmnElement="${id}" isHorizontal="true"><dc:Bounds x="${x}" y="${y}" width="${w}" height="${h}"/></di:BPMNShape>`).join("");
  const makeEdge = (suffix, id) =>
    `<di:BPMNEdge id="${id}-${suffix}-DI" bpmnElement="${id}"><d:waypoint x="200" y="150"/><d:waypoint x="300" y="200"/></di:BPMNEdge>`;
  const makeDiagram = (id, suffix, planeElement, dataEdges) => `<di:BPMNDiagram id="${id}"
    xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
    xmlns:d="http://www.omg.org/spec/DD/20100524/DI"
    ><di:BPMNPlane id="${id}-Plane" bpmnElement="${planeElement}">${makeShapes(suffix, planeElement === "LX-Z")
    }${["LX-F1", "LX-F4", "LX-F5", ...dataEdges].map(e => makeEdge(suffix, e)).join("")
    }</di:BPMNPlane></di:BPMNDiagram>`;
  const buildSource = firstPlaneOwner => `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="LX-Defs" targetNamespace="urn:lx:test">
    <collaboration id="LX-Z"><participant id="LX-MainPool" processRef="LX-Main" name="Main band"/></collaboration>
    <process id="LX-Main" name="Stored process">
      <laneSet id="LX-Lanes"><lane id="LX-z" name="LX-z"><flowNodeRef>LX-S</flowNodeRef><flowNodeRef>LX-T</flowNodeRef><flowNodeRef>LX-V</flowNodeRef><flowNodeRef>LX-E</flowNodeRef></lane></laneSet>
      <startEvent id="LX-S"/>
      <task id="LX-T" name="Step #1"><dataOutputAssociation id="LX-DA1"><targetRef>LX-Obj</targetRef></dataOutputAssociation></task>
      <task id="LX-V" name="Step #2"><property id="LX-V-Prop"/><dataInputAssociation id="LX-DA2"><sourceRef>LX-Obj</sourceRef><targetRef>LX-V-Prop</targetRef></dataInputAssociation></task>
      <endEvent id="LX-E"/>
      <dataObjectReference id="LX-Obj"/>
      <sequenceFlow id="LX-F1" sourceRef="LX-S" targetRef="LX-T"/>
      <sequenceFlow id="LX-F4" sourceRef="LX-T" targetRef="LX-V"/>
      <sequenceFlow id="LX-F5" sourceRef="LX-V" targetRef="LX-E"/>
    </process>
    ${makeDiagram("LX-DiagramA", "A", firstPlaneOwner, ["LX-DA2", "LX-DA1"])}
    ${makeDiagram("LX-DiagramB", "B", "LX-Z", ["LX-DA1", "LX-DA2"])}
  </definitions>`;
  const diagrams = { "LX-OrderTwoCollabs": buildSource("LX-Z") };
  const { result } = await runInBrowser(entry, "LX-DataOrderNoMeta", page => page.evaluate(() => window.configuredLayout()), {
    cases: ["LX-OrderTwoCollabs"],
    diagrams,
    diagramIds: { "LX-OrderTwoCollabs": "LX-DiagramB" },
    policy: configured,
  });
  const midX = box => box.x + box.w / 2;
  const edgeOrder = (xml, diagramId) => {
    const diagramEl = parser.parseFromString(xml, "application/xml").getElementById(diagramId);
    return [...diagramEl.getElementsByTagNameNS("http://www.omg.org/spec/BPMN/20100524/DI", "BPMNEdge")]
      .map(e => e.getAttribute("bpmnElement"))
      .filter(id => id === "LX-DA1" || id === "LX-DA2");
  };
  for (const [name, run] of Object.entries(result)) {
    assert.deepEqual(edgeOrder(run.before, "LX-DiagramA"), ["LX-DA2", "LX-DA1"], `${name}: Diagram A has opposite order`);
    assert.deepEqual(edgeOrder(run.before, "LX-DiagramB"), ["LX-DA1", "LX-DA2"], `${name}: Diagram B has active order`);
    const [{ proc: parsedDefault }] = parseProcesses(run.before, configured);
    assert.deepEqual(parsedDefault.connections.filter(c => c.kind === "data").map(c => c.id), ["LX-DA2", "LX-DA1"],
      `${name}: omitting diagram selection would read Diagram A instead of Diagram B`);
    const distToT = Math.abs(midX(run.geometry.shapes["LX-Obj"]) - midX(run.geometry.shapes["LX-T"]));
    const distToV = Math.abs(midX(run.geometry.shapes["LX-Obj"]) - midX(run.geometry.shapes["LX-V"]));
    assert.ok(distToT < distToV,
      `${name}: Diagram B orders LX-DA1 first, placing LX-Obj near LX-T (distT=${distToT}, distV=${distToV})`);
    assert.ok(run.first.changed > 0, name);
    assert.deepEqual(run.first.skipped, [], name);
    assert.equal(run.undone, run.before, name);
    assert.equal(run.redone, run.saved, name);
    assert.deepEqual(run.reopened, run.geometry, name);
    assert.deepEqual(run.repeated, { changed: 0, skipped: [] }, name);
    assert.deepEqual(run.afterReopen, { changed: 0, skipped: [] }, name);
  }
});
