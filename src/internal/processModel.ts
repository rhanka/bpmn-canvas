import { validateLayoutPolicyFields } from "./policy-admission.js";
import { metadataText, normalizeProcessDocument } from "./process-normalization.js";
import { applicationPresentation, annotationRole, roleLabel, applicationHost, classifyAssociation, isExternalLaneEligible, type ApplicationTokens, type BusinessPolicy } from "./business-policy.js";
import { resolveApplicationTokens, type ApplicationPresentationOptions } from "./legacy-policy.js";
// BPMN XML -> layout input. Adapted from an internal TypeScript implementation that
// mirrors an internal Python model (parse a process, normalize connection kinds and
// artifact types, repair attachments on non-activity nodes). Keys are element ids
// (labels may repeat in the editor); `text` carries the displayed name used for sizing.
// Needs a DOM `DOMParser`: it runs in the browser, never at import time.

import { ARTIFACT_TYPES, FLOW_TYPES, type LayoutCompanion, type LayoutConnection, type LayoutLane, type LayoutNode, type LayoutProcessInput } from "./swimlaneLayout.js";

const FLOW_TAG: Record<string, [string, string | null]> = {
  startEvent: ["start", null],
  endEvent: ["end", null],
  task: ["task", null],
  subProcess: ["subprocess", null],
  callActivity: ["call", null],
  exclusiveGateway: ["gateway", "OR"],
  parallelGateway: ["gateway", "AND"],
  inclusiveGateway: ["gateway", "OR"],
  intermediateThrowEvent: ["event", null],
  intermediateCatchEvent: ["event", null],
};
const ACTIVITY_TAGS = new Set([
  "task", "subProcess", "callActivity", "exclusiveGateway", "parallelGateway", "inclusiveGateway",
  "startEvent", "endEvent", "intermediateThrowEvent", "intermediateCatchEvent",
]);
const ACTIVITY_TYPES = new Set(["task", "subprocess", "call"]);
const DI = "http://www.omg.org/spec/BPMN/20100524/DI";

type N = LayoutNode & { _pending?: boolean };
const local = (el: Element): string => el.localName;
const kids = (el: Element, name: string): Element[] => [...el.children].filter((c) => local(c) === name);
const tOf = (n: LayoutNode): string => (n.type || "task").trim().toLowerCase();
const idOf = (el: Element): string => el.getAttribute("id") ?? "";
const isPort = (node: LayoutNode): boolean => ["port-in", "port-out"].includes(tOf(node));

function processOwner(el: Element | undefined): Element | null {
  for (let parent = el?.parentElement; parent; parent = parent.parentElement) {
    if (local(parent) === "process") return parent;
  }
  return null;
}

export type ParsedProcess = { id: string; proc: LayoutProcessInput };

/** Every process of a BPMN XML, parsed like the agent's bpmn_xml_to_process_list. */
export function parseProcesses(xml: string, policy?: BusinessPolicy, options?: ApplicationPresentationOptions): ParsedProcess[] {
  return parseProcessesForCollaboration(xml, policy, undefined, undefined, undefined, resolveApplicationTokens(policy, options));
}

export function parseProcessesForCollaboration(xml: string, policy?: BusinessPolicy, collaborationId?: string, movedArtifacts?: Element[], diagramId?: string, tokens = resolveApplicationTokens(policy)): ParsedProcess[] {
  validateLayoutPolicyFields(policy);
  if (typeof DOMParser === "undefined") throw new Error("parseProcesses needs a DOM (DOMParser)");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (policy?.classification.metadata?.normalization) normalizeProcessDocument(doc, policy, collaborationId, movedArtifacts, diagramId);
  const roots = [...doc.documentElement.children];
  // bpmn-js keeps annotations / associations moved or created on a
  // collaboration diagram in the collaboration (bpmn_edit does the same).
  const collaborations = roots.filter((c) => local(c) === "collaboration");
  const collab = collaborations
    .flatMap((c) => [...c.children].filter((a) => local(a) === "textAnnotation" || local(a) === "association"));
  const processes = roots.filter((c) => local(c) === "process");
  const metadata = policy?.classification.metadata;
  if (!metadata) {
    const diagramOrder = policy?.presentation?.layout?.reservedBands?.dataOrder === "diagram";
    const ownersOf = (p: Element): Element[] | undefined => !diagramOrder ? undefined : [
      ...(collaborationId === undefined ? [p] : []),
      ...collaborations.filter(c => (collaborationId === undefined || idOf(c) === collaborationId) &&
        kids(c, "participant").some(pool => pool.getAttribute("processRef") === idOf(p))),
    ];
    return processes.map(p => ({ id: idOf(p), proc: parseProcess(p, collab, policy, undefined, undefined, diagramId, ownersOf(p), tokens) }));
  }

  const byId = new Map(processes.map(p => [idOf(p), p]));
  const participants = new Map<Element, Element>();
  const companions = new Map<Element, LayoutCompanion>();
  const paired = new Set<Element>();
  for (const collaboration of collaborations) {
    if (collaborationId !== undefined && idOf(collaboration) !== collaborationId) continue;
    const pools = kids(collaboration, "participant").flatMap(participant => {
      const process = byId.get(participant.getAttribute("processRef") ?? "");
      if (!process) return [];
      participants.set(process, participant);
      return [{ participant, process }];
    });
    if (pools.length !== 2) continue;
    const reference = pools.find(({ process }) => metadataText(process, metadata.kindPath) === metadata.reference);
    const main = pools.find(({ process }) => metadataText(process, metadata.kindPath) !== metadata.reference);
    if (!reference || !main) continue;
    const { process, participant } = reference;
    const laneSets = kids(process, "laneSet");
    const lanes = laneSets.flatMap(set => kids(set, "lane"));
    const executable = process.getAttribute("isExecutable")?.trim();
    if (laneSets.length !== 1 || lanes.length !== 1 || executable === "true" || executable === "1" ||
        [...process.children].some(el => !["documentation", "extensionElements", "laneSet"].includes(local(el)))) continue;
    const [lane] = lanes;
    if (!lane || metadataText(lane, metadata.kindPath) !== metadata.reference ||
        kids(lane, "flowNodeRef").length ||
        kids(lane, "childLaneSet").some(set => kids(set, "lane").length >= 1)) continue;
    companions.set(main.process, {
      kind: "reference", participantId: idOf(participant), processId: idOf(process), laneId: idOf(lane),
      name: participant.getAttribute("name") ?? "", nodes: [],
    });
    paired.add(process);
  }
  return processes.filter(p => !paired.has(p) && (collaborationId === undefined || participants.has(p))).map(p => {
    const participant = participants.get(p);
    const artifacts = participant?.parentElement ? [...participant.parentElement.children].filter(
      el => local(el) === "textAnnotation" || local(el) === "association",
    ) : [];
    return { id: idOf(p), proc: parseProcess(p, artifacts, policy, participant, companions.get(p), diagramId, undefined, tokens) };
  });
}

function processArtifacts(procEl: Element, collab: Element[]): Element[] {
  const ids = new Set([procEl, ...procEl.getElementsByTagName("*")].map((e) => e.getAttribute("id")).filter(Boolean));
  const annotations = new Set(collab.filter((a) => local(a) === "textAnnotation").map((a) => a.getAttribute("id")));
  const keep = new Set<string | null>();
  for (const a of collab) {
    if (local(a) !== "association") continue;
    const s = a.getAttribute("sourceRef");
    const t = a.getAttribute("targetRef");
    const known = (x: string | null): boolean => ids.has(x) || annotations.has(x);
    if (known(s) && known(t) && (ids.has(s) || ids.has(t))) {
      keep.add(a.getAttribute("id"));
      if (annotations.has(s)) keep.add(s);
      if (annotations.has(t)) keep.add(t);
    }
  }
  return collab.filter((a) => keep.has(a.getAttribute("id")));
}

function parseProcess(procEl: Element, collab: Element[], policy?: BusinessPolicy, participant?: Element, companion?: LayoutCompanion, diagramId?: string, planeOwners?: Element[], tokens?: ApplicationTokens): LayoutProcessInput {
  const metadata = policy?.classification.metadata;
  const all = [procEl, ...procEl.getElementsByTagName("*")];
  for (const art of processArtifacts(procEl, collab)) all.push(art, ...art.getElementsByTagName("*"));
  const byId = new Map<string, Element>();
  for (const el of all) {
    const id = el.getAttribute("id");
    if (id && !["laneSet", "lane", "flowNodeRef"].includes(local(el))) byId.set(id, el);
  }
  const nodes = new Map<string, N>();
  const apps = new Map<string, string>();
  const { casing } = applicationPresentation(tokens);
  const docIds = new Set<string>();
  const name = (el: Element): string => el.getAttribute("name") ?? "";
  for (const [id, el] of byId) {
    const t = local(el);
    if (t === "textAnnotation") {
      const text = metadata ? kids(el, "text")[0]?.textContent ?? "" : el.textContent ?? "";
      const role = annotationRole(text, policy)?.role;
      if (role === "application") apps.set(id, roleLabel(text, policy, true, casing));
      else if (role === "document") {
        nodes.set(id, { type: "document", label: id, text: roleLabel(text, policy, true) || id });
        docIds.add(id);
      }
      continue;
    }
    if (t in FLOW_TAG) {
      const [type, subtype] = FLOW_TAG[t] as [string, string | null];
      nodes.set(id, { type, label: id, text: name(el) || id, ...(subtype ? { subtype } : {}) });
    } else if (t === "dataInput") nodes.set(id, { type: "port-in", label: id, text: name(el) || id });
    else if (t === "dataOutput") nodes.set(id, { type: "port-out", label: id, text: name(el) || id });
    else if (t === "dataObjectReference") nodes.set(id, { type: "object-out", label: id, text: name(el) || id, _pending: true });
  }
  const eligible = (id: string): boolean => {
    const tag = byId.get(id)?.localName ?? "";
    return applicationHost({ $type: "bpmn:" + tag.charAt(0).toUpperCase() + tag.slice(1) }, policy);
  };
  if (metadata) for (const [id, node] of nodes) {
    const actor = metadataText(byId.get(id)!, metadata.actorPath);
    if (actor !== undefined) node.actor = actor;
  }
  const lanes: LayoutLane[] = [];
  const laneMembers = new Map<string, number>();
  const laneElements = [...procEl.getElementsByTagName("*")].filter(el => local(el) === "laneSet").flatMap(set => kids(set, "lane"));
  const laneKind = (lane: Element): LayoutLane["kind"] => {
    if (!metadata) return;
    const kind = metadataText(lane, metadata.kindPath);
    if (kind === metadata.external) return "external";
    if (kind === metadata.role) return "role";
  };
  if (metadata) laneElements.sort((a, b) => Number(laneKind(b) === "external") - Number(laneKind(a) === "external"));
  for (const lane of laneElements) {
    const kind = laneKind(lane);
    for (const ref of kids(lane, "flowNodeRef")) {
      const r = (ref.textContent ?? "").trim();
      if (byId.has(r)) laneMembers.set(r, lanes.length);
    }
    lanes.push({ name: lane.getAttribute("name") || idOf(lane), nodes: [], ...(metadata && idOf(lane) ? { id: idOf(lane) } : {}), ...(kind ? { kind } : {}) });
  }
  if (!lanes.length) lanes.push({ name: "Lane 1", nodes: [] });
  const external = lanes.findIndex(lane => lane.kind === "external");
  const fallbackLane = Math.max(0, lanes.findIndex(lane => lane.kind !== "external"));
  const externalCall = (id: string): boolean => isExternalLaneEligible(external, laneMembers.get(id));
  const conns: LayoutConnection[] = [];
  const triggerCalls = new Set<string>();
  const diagnostics: NonNullable<LayoutProcessInput["diagnostics"]> = [];
  const projectedApps = new Map<string, Map<string, string>>();
  const attachApp = (host: string, annotation: string): void => {
    if (!metadata) {
      nodes.get(host)!.application = apps.get(annotation) ?? null;
      return;
    }
    const group = projectedApps.get(host) ?? new Map<string, string>();
    group.set(annotation, apps.get(annotation)!);
    projectedApps.set(host, group);
  };
  for (const [id, el] of byId) {
    const t = local(el);
    if (t === "sequenceFlow") {
      const s = el.getAttribute("sourceRef") ?? "";
      const g = el.getAttribute("targetRef") ?? "";
      if (metadata && (!nodes.has(s) || !nodes.has(g) || processOwner(byId.get(s)) !== procEl ||
          processOwner(byId.get(g)) !== procEl || !FLOW_TYPES.has(tOf(nodes.get(s)!)) || !FLOW_TYPES.has(tOf(nodes.get(g)!)) ||
          nodes.get(s)?.type === "end" || nodes.get(g)?.type === "start")) {
        diagnostics.push({ code: "invalid-sequence", severity: "warn", id, source: s, target: g });
        continue;
      }
      if (nodes.has(s) && nodes.has(g)) conns.push({ id, source: s, target: g, kind: "sequence", ...(el.getAttribute("name") ? { label: el.getAttribute("name") } : {}) });
    } else if (t === "association") {
      const s = el.getAttribute("sourceRef") ?? "";
      const g = el.getAttribute("targetRef") ?? "";
      if (apps.has(s) && nodes.has(g) && eligible(g)) attachApp(g, s);
      else if (apps.has(g) && nodes.has(s) && eligible(s)) attachApp(s, g);
      else if (nodes.has(s) && nodes.has(g)) {
        const direction = el.getAttribute("associationDirection") ?? "None";
        const label = metadata && metadataText(el, metadata.labelPath);
        const kind = metadata
          ? classifyAssociation(direction, tOf(nodes.get(s)!), tOf(nodes.get(g)!), {
              source: externalCall(s), target: externalCall(g),
            }) ?? (docIds.has(s) || docIds.has(g) ? "document" : undefined)
          : docIds.has(s) || docIds.has(g) ? "document" : undefined;
        if (kind) conns.push({ id, source: s, target: g, kind, ...(label === undefined ? {} : { label }) });
        if (kind === "trigger") triggerCalls.add(nodes.get(s)?.type === "call" ? s : g);
      }
    } else if (t === "dataInputAssociation" || t === "dataOutputAssociation") {
      const owner = el.parentElement && ACTIVITY_TAGS.has(local(el.parentElement)) ? el.parentElement.getAttribute("id") : null;
      if (!owner || !nodes.has(owner)) continue;
      const ref = kids(el, t === "dataInputAssociation" ? "sourceRef" : "targetRef");
      for (const r of ref) {
        const item = (r.textContent ?? "").trim();
        if (!nodes.has(item)) continue;
        const n = nodes.get(item)!;
        if (t === "dataInputAssociation") conns.push({ id, source: item, target: owner, kind: "data" });
        else conns.push({ id, source: owner, target: item, kind: "data" });
        if (n._pending) {
          n.type = t === "dataInputAssociation" ? "object-in" : "object-out";
          delete n._pending;
        }
      }
    }
  }
  for (const [host, group] of projectedApps) {
    nodes.get(host)!.application = [...apps.keys()].filter(id => group.has(id)).map(id => group.get(id)).join("\n");
  }
  for (const n of nodes.values()) delete n._pending;
  // lanes: members by flowNodeRef, items / documents in their activity's lane
  const taskLane = new Map<string, number>();
  for (const c of conns) {
    const s = nodes.get(c.source);
    const g = nodes.get(c.target);
    if (!s || !g) continue;
    if (c.kind === "data") {
      const [art, act] = tOf(s) === "object-in" || tOf(s) === "port-in" ? [c.source, c.target] : [c.target, c.source];
      taskLane.set(art, laneMembers.get(act) ?? 0);
    } else if (c.kind === "document") {
      const art = tOf(g) === "document" ? c.target : c.source;
      const other = art === c.target ? c.source : c.target;
      taskLane.set(art, laneMembers.get(other) ?? 0);
    }
  }
  if (policy?.presentation?.layout?.reservedBands?.dataOrder === "diagram") {
    const ownerIds = new Set((planeOwners ?? [participant?.parentElement ?? procEl]).map(idOf).filter(Boolean));
    // The open diagram alone orders the band: another plane can show the same edges in another
    // order and must not leak into the plane that is laid out.
    const diagrams = [...procEl.ownerDocument.getElementsByTagNameNS(DI, "BPMNDiagram")];
    const shown = diagramId === undefined ? diagrams[0] : diagrams.find(el => idOf(el) === diagramId);
    const planes = shown ? [...shown.getElementsByTagNameNS(DI, "BPMNPlane")]
      : diagrams.length ? [] : [...procEl.ownerDocument.getElementsByTagNameNS(DI, "BPMNPlane")];
    const owned = planes.filter(plane => ownerIds.has(plane.getAttribute("bpmnElement") ?? ""));
    const order = new Map<string, number>();
    for (const plane of owned) for (const edge of plane.children) {
      const ref = edge.getAttribute("bpmnElement");
      if (edge.localName === "BPMNEdge" && ref && !order.has(ref)) order.set(ref, order.size);
    }
    const data = conns.filter(c => c.kind === "data").sort((a, b) => {
      const ai = order.get(a.id!) ?? Infinity;
      const bi = order.get(b.id!) ?? Infinity;
      if (ai !== bi) return ai - bi;
      const source = byId.get(a.id!)!;
      const target = byId.get(b.id!)!;
      if (source === target) return 0;
      return source.compareDocumentPosition(target) & 4 ? -1 : 1;
    });
    let index = 0;
    for (let i = 0; i < conns.length; i++) if (conns[i]!.kind === "data") conns[i] = data[index++]!;
  }
  const proc: LayoutProcessInput = { name: procEl.getAttribute("name") || procEl.getAttribute("id") || "", lanes, connections: conns };
  if (participant) proc.participantId = idOf(participant);
  if (companion) proc.companion = companion;
  for (const [id, n] of nodes) {
    if (companion && docIds.has(id)) {
      companion.nodes.push(n);
      continue;
    }
    const member = laneMembers.get(id);
    const li = metadata && external !== -1 && isPort(n) ? external : member ?? taskLane.get(id) ?? fallbackLane;
    lanes[li]?.nodes.push(n);
    if (metadata && ((li === external && FLOW_TYPES.has(tOf(n)) && n.type !== "call") ||
        (li !== external && triggerCalls.has(id)))) {
      diagnostics.push({ code: "reserved-lane", severity: "warn", id, laneId: lanes[li]?.id, ...(n.actor === undefined ? {} : { actor: n.actor }) });
    }
  }
  if (metadata && external !== -1) lanes[external]!.nodes.sort((a, b) => Number(isPort(b)) - Number(isPort(a)));
  normalize(proc, !!metadata);
  reportAttachmentHosts(proc);
  proc.diagnostics!.push(...diagnostics);
  return proc;
}

/** annotated_model.normalize: connection kinds, item types by direction, _task / _dir. */
export function normalize(proc: LayoutProcessInput, configured = false): LayoutProcessInput {
  const nodes = new Map<string, LayoutNode>();
  for (const lane of proc.lanes) for (const n of lane.nodes) if (!nodes.has(n.label)) nodes.set(n.label, n);
  for (const n of proc.companion?.nodes ?? []) nodes.set(n.label, n);
  const external = new Set(proc.lanes.filter(lane => lane.kind === "external").flatMap(lane => lane.nodes.map(node => node.label)));
  for (const c of proc.connections) {
    const s = nodes.get(c.source);
    const t = nodes.get(c.target);
    if (!s || !t) continue;
    const ts = tOf(s);
    const tt = tOf(t);
    if (c.kind === "trigger" || c.kind === "neutral") continue;
    const kind = tt === "document" || ts === "document" ? "document" : ARTIFACT_TYPES.has(tt) || ARTIFACT_TYPES.has(ts) ? "data" : "sequence";
    c.kind = kind;
    if (kind === "sequence") continue;
    const [art, act, dir] = ARTIFACT_TYPES.has(tt) ? [t, s, "out"] : [s, t, "in"];
    if (!FLOW_TYPES.has(tOf(act))) continue;
    const a = tOf(art);
    if (!configured && a === "object-in") art.type = dir === "out" ? "object-out" : "object-in";
    else if (!configured && a === "port-in") art.type = dir === "out" ? "port-out" : "port-in";
    if (art._task === undefined || (configured && external.has(art._task) && !external.has(act.label))) art._task = act.label;
    if (art._dir === undefined) art._dir = kind === "document" ? "doc" : configured && isPort(art) ? (a === "port-in" ? "in" : "out") : dir;
  }
  for (const n of nodes.values()) {
    const a = tOf(n);
    if (ARTIFACT_TYPES.has(a) && n._dir === undefined) {
      n._dir = ({ "object-in": "in", "port-in": "in", "document": "doc" } as Record<string, string>)[a] ?? "out";
      if (a === "object-in") n.type = "object-in";
      else if (a === "object-in") n.type = "port-in";
    }
  }
  return proc;
}

export function reportAttachmentHosts(proc: LayoutProcessInput): void {
  const nodes = new Map([...proc.lanes.flatMap(lane => lane.nodes), ...proc.companion?.nodes ?? []].map(node => [node.label, node]));
  const diagnostics: any[] = [];
  for (const connection of proc.connections) {
    if (connection.kind !== "data" && connection.kind !== "document") continue;
    const source = nodes.get(connection.source), target = nodes.get(connection.target);
    if (!source || !target) continue;
    const sourceArtifact = ARTIFACT_TYPES.has(tOf(source));
    const artifact = sourceArtifact ? source : target, host = sourceArtifact ? target : source;
    if (!ARTIFACT_TYPES.has(tOf(artifact)) || ACTIVITY_TYPES.has(tOf(host))) continue;
    diagnostics.push({ code: "attachment-host-not-activity", severity: "warn", artifact: artifact.label, host: host.label, connection: { source: connection.source, target: connection.target, kind: connection.kind } });
  }
  proc.diagnostics = diagnostics;
}
