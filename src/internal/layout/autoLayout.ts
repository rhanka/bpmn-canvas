import { applicationHost, type ApplicationTokens, type BusinessPolicy } from "../business-policy.js";
import { diagramCollaboration, normalizeProcessDocument } from "../process-normalization.js";
import { layoutPolicy } from "../legacy-policy.js";
// On-demand auto-layout. Adapted from an internal implementation (a command that
// reads the open diagram, lays it out with swimlaneLayout.ts and writes bounds,
// waypoints and their DI as one undoable command). The configured policy can
// also restore missing presentation owners as part of that command.

import { getDi } from "bpmn-js/lib/util/ModelUtil.js";
import { getExternalLabelMid } from "bpmn-js/lib/util/LabelUtil.js";
import { getMid } from "diagram-js/lib/layout/LayoutUtil.js";
import { add } from "diagram-js/lib/util/Collections.js";

import type { BpmnCanvasLayoutService } from "../contracts.js";
import { hasApplicationRole } from "../annotations.js";
import { parseProcessesForCollaboration } from "../processModel.js";
import { boundaryChanges } from "./boundary.js";
import { layoutProcess, type Box, type LayoutProcessInput, type Point, type ProcessLayout } from "../swimlaneLayout.js";

// bpmn-js / diagram-js elements are not typed at this boundary.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type El = any;

export type LayoutChange = { element: El; bounds?: Box; waypoints?: Point[]; reverseAssociation?: boolean };

const COMMAND = "bpmnCanvas.autoLayout";
const ADD_OWNER = "bpmnCanvas.addLayoutOwner";

const CONN_TYPES: Record<string, string[]> = {
  "sequence": ["bpmn:SequenceFlow"],
  "data": ["bpmn:DataInputAssociation", "bpmn:DataOutputAssociation"],
  "document": ["bpmn:Association"],
  "trigger": ["bpmn:Association"],
  "neutral": ["bpmn:Association"],
};

/**
 * Changes (bounds / waypoints) that apply a layout to the participant's elements.
 * Layout items that have no element in the registry are reported in `missing`.
 */
export function layoutChanges(registry: El, participant: El, lay: ProcessLayout, missing: string[] = [], policy?: BusinessPolicy): LayoutChange[] {
  const dx = participant.x - lay.pool.x;
  const dy = participant.y - lay.pool.y;
  const move = (b: Box): Box => ({ x: b.x + dx, y: b.y + dy, w: b.w, h: b.h });
  const changes: LayoutChange[] = [{ element: participant, bounds: move(lay.pool) }];
  const lanes = registry
    .getAll()
    .filter((e: El) => e.type === "bpmn:Lane" && e.parent === participant)
    .sort((a: El, b: El) => a.y - b.y);
  lay.lanes.forEach(([, bounds], i) => {
    const id = lay.laneIds?.[i];
    const lane = id ? registry.get(id) : lay.laneIds ? undefined : lanes[i];
    if (lane) changes.push({ element: lane, bounds: move(bounds) });
    else if (id) missing.push(id);
  });
  if (lay.companion && lay.pmt && lay.pmt_lane) {
    for (const [id, bounds] of [[lay.companion.participantId, lay.pmt], [lay.companion.laneId, lay.pmt_lane]] as const) {
      const element = registry.get(id);
      if (element) changes.push({ element, bounds: move(bounds) });
      else missing.push(id);
    }
  }
  for (const [id, b] of Object.entries(lay.nodes)) {
    const el = registry.get(id);
    if (!el) {
      missing.push(id);
      continue;
    }
    changes.push({ element: el, bounds: move(b) });
    const lb = lay.labels[id];
    if (lb && el.label) changes.push({ element: el.label, bounds: move(lb) });
  }
  // [LX-MK-2] annotations are stored where the annotated render draws the box.
  const groupedApps = !!policy?.classification.metadata;
  const placedApps = new Set<string>();
  for (const [hostId, a] of Object.entries(lay.apps)) {
    const host = registry.get(hostId);
    const t = lay.nodes[hostId];
    if (!host || !t || !applicationHost(host.businessObject ?? host, policy)) continue;
    const links = [...(host.incoming ?? []), ...(host.outgoing ?? [])].filter((c: El) => c.type === "bpmn:Association");
    let i = 0;
    for (const link of links) {
      const ann = link.source === host ? link.target : link.source;
      if (ann?.type !== "bpmn:TextAnnotation" || !hasApplicationRole(ann.businessObject?.text, policy)) continue;
      const ab = move({ ...a, x: groupedApps ? a.x : a.x + i * (a.w + layoutPolicy(policy).appBadge.gap) });
      i += 1;
      if (!groupedApps || !placedApps.has(ann.id)) changes.push({ element: ann, bounds: ab });
      placedApps.add(ann.id);
      const x = ab.x + Math.floor(ab.w / 2);
      const tb = move(t);
      const pts: Point[] = [[x, ab.y], [x, tb.y + tb.h - layoutPolicy(policy).appBadge.linkInset]];
      changes.push({ element: link, waypoints: link.source === ann ? pts : [...pts].reverse() });
    }
  }
  const connByEnds = new Map<string, El>();
  for (const el of registry.getAll()) {
    if (el.waypoints && el.source && el.target) connByEnds.set(`${el.source.id}\u0000${el.target.id}\u0000${el.type}`, el);
  }
  const routed = new Set<string>();
  lay.connections.forEach((c, i) => {
    const pts = lay.edges[i];
    if (!pts?.length) return;
    const types = CONN_TYPES[c.kind || "sequence"] ?? [];
    const keyed = policy?.classification.metadata && c.id;
    const el = keyed ? registry.get(keyed) : types
      .map((t) => connByEnds.get(`${c.source}\u0000${c.target}\u0000${t}`) ?? connByEnds.get(`${c.target}\u0000${c.source}\u0000${t}`))
      .find(Boolean);
    if (!el?.waypoints) {
      missing.push(`${c.source}->${c.target}`);
      return;
    }
    const forward = el.source?.id === c.source;
    if (keyed) {
      // A multi-source input association projects several links for one visible edge.
      const source = forward ? c.source : c.target;
      const target = forward ? c.target : c.source;
      if (el.source?.id !== source || el.target?.id !== target || routed.has(el.id)) return;
      routed.add(el.id);
    }
    const moved = pts.map(([x, y]) => [x + dx, y + dy] as Point);
    // Projection can normalize an association that was opened without the import hook.
    const reverseAssociation = !forward && !!policy?.classification.metadata?.normalization &&
      c.kind === "document" && el.type === "bpmn:Association" && el.businessObject.associationDirection === "One" &&
      el.businessObject.sourceRef?.id === c.target && el.businessObject.targetRef?.id === c.source;
    changes.push({ element: el, waypoints: forward || reverseAssociation ? moved : [...moved].reverse(), reverseAssociation });
    const lb = lay.edgeLabels[i];
    if (lb && el.label) changes.push({ element: el.label, bounds: move(lb) });
  });
  return changes;
}

/** Layout input of every participant's process, read from the diagram XML. */
export function processesByParticipant(xml: string, registry: El, policy?: BusinessPolicy, collaborationId?: string, movedArtifacts?: Element[], diagramId?: string, tokens?: ApplicationTokens): Array<{ participant: El; proc: LayoutProcessInput }> {
  const parsed = new Map(parseProcessesForCollaboration(xml, policy, collaborationId, movedArtifacts, diagramId, tokens).map((p) => [p.id, p.proc]));
  return registry
    .getAll()
    .filter((e: El) => e.type === "bpmn:Participant" && e.businessObject?.processRef)
    .map((participant: El) => ({ participant, proc: parsed.get(participant.businessObject.processRef.id) }))
    .filter(({ participant, proc }: { participant: El; proc?: LayoutProcessInput }) =>
      proc && (!proc.participantId || proc.participantId === participant.id)) as Array<{ participant: El; proc: LayoutProcessInput }>;
}

const sameBounds = (el: El, b: Box): boolean => el.x === b.x && el.y === b.y && el.width === b.w && el.height === b.h;
function hasNestedLanes(container: El, nested = false): boolean {
  return (container.laneSets ?? []).some((set: El) =>
    (set.lanes ?? []).some((lane: El) => nested || (lane.childLaneSet?.lanes?.length ?? 0) >= 1)) ||
    (container.flowElements ?? []).some((element: El) => hasNestedLanes(element, true));
}

function sameLayoutBounds(el: El, bounds: Box, configured: boolean): boolean {
  if (configured && el.type === "label") {
    // The importer fits the live label to its font metrics, while retaining its saved DI.
    const stored = getDi(el.labelTarget)?.label?.bounds;
    return !!stored && sameBounds(stored, bounds);
  }
  return sameBounds(el, bounds);
}
const sameWaypoints = (el: El, pts: Point[]): boolean => {
  const cur: Array<{ x: number; y: number }> = el.waypoints ?? [];
  return cur.length === pts.length && pts.every(([x, y], i) => cur[i]?.x === x && cur[i]?.y === y);
};
/** Owner id of an element, following an external label to its target. */
const ownerId = (el: El): string => (el.type === "label" ? el.labelTarget?.id : el.id);

type Saved = { element: El; bounds?: { x: number; y: number; width: number; height: number }; di?: unknown; waypoints?: unknown; diWaypoints?: unknown };
type ArtifactMove = { artifact: El; from: El; participant: El; element?: El; index?: number; childIndex?: number };
type DiSaved = {
  di: El;
  sourceElement: El | undefined;
  targetElement: El | undefined;
  connection?: El;
  waypoints?: Array<{ x: number; y: number }>;
  diWaypoints?: El[];
};
type DocumentationEdit = { entry: El; text: string | undefined };
/** One active-plane association edge whose waypoints the normalizer replaced, with its new route. */
type DiReroute = { di: El; points: Array<{ x: number; y: number }> };
/** One moddle collection the normalized document owns: participant order, lane order, lane membership or documentation. */
type SemanticChange = { owner: El; property: string; value: El[]; textEdits?: DocumentationEdit[] };
type SemanticSaved = {
  owner: El;
  property: string;
  value: El[];
  rehomed?: Array<{ item: El; parent: El }>;
  textEdits?: DocumentationEdit[];
};
type Context = {
  prepare?: () => void;
  changes: LayoutChange[];
  artifactMoves?: ArtifactMove[];
  reroute?: El[];
  saved?: Saved[];
  createdLabels?: El[];
  semantics?: SemanticChange[];
  reversals?: El[];
  diReversals?: El[];
  diReroutes?: DiReroute[];
  diSaved?: DiSaved[];
  semanticSaved?: SemanticSaved[];
};

/** Every identified business object of a moddle root, indexed by id. */
function businessObjectsById(root: El): Map<string, El> {
  const index = new Map<string, El>();
  const seen = new Set<El>();
  const visit = (element: El): void => {
    if (!element?.$type || seen.has(element)) return;
    seen.add(element);
    if (element.id && !index.has(element.id)) index.set(element.id, element);
    for (const property of element.$descriptor?.properties ?? []) {
      if (property.isAttr || property.isReference || property.isBody) continue;
      const value = element.get(property.name);
      for (const child of Array.isArray(value) ? value : [value]) if (child?.$type) visit(child);
    }
  };
  for (const element of root.rootElements ?? []) visit(element);
  return index;
}

/** Match a projected lane set to its live counterpart in the owning process (by id, or anonymous ordinal). */
function matchLaneSet(liveProcess: El | undefined, projectedSet: El | undefined): El | undefined {
  if (!liveProcess || !projectedSet) return undefined;
  const liveSets: El[] = liveProcess.get("laneSets") ?? [];
  if (projectedSet.id) return liveSets.find((candidate: El) => candidate.id === projectedSet.id);
  const projectedSets: El[] = projectedSet.$parent?.get("laneSets") ?? [];
  const ordinal = projectedSets.filter((candidate: El) => !candidate.id).indexOf(projectedSet);
  if (ordinal === -1) return undefined;
  return liveSets.filter((candidate: El) => !candidate.id)[ordinal];
}

/**
 * Normalization deltas of the displayed collaboration between the normalized projection and the
 * live model: participant order, lane containment, lane membership, documentation, the semantic
 * endpoint direction of directed links and the active plane's DI direction and routes. Only owners
 * that already exist live are reported; the ones the command creates are reconciled by `restoreOwners`.
 */
function normalizationChanges(projected: El, live: El, collaborationId: string, diagramId?: string): { changes: SemanticChange[]; reversals: El[]; diReversals: El[]; diReroutes: DiReroute[] } {
  const projectedById = businessObjectsById(projected);
  const liveById = businessObjectsById(live);
  const source = projectedById.get(collaborationId);
  const target = liveById.get(collaborationId);
  const changes: SemanticChange[] = [];
  const reversals: El[] = [];
  const diReversals: El[] = [];
  const diReroutes: DiReroute[] = [];
  if (!source || !target) return { changes, reversals, diReversals, diReroutes };
  const reorder = (owner: El | undefined, property: string, values: El[]): void => {
    if (!owner) return;
    const desired = values.map(value => liveById.get(value.id)).filter(Boolean);
    const current: El[] = owner.get(property) ?? [];
    if (!desired.length || desired.length !== current.length || desired.every((value, i) => value === current[i])) return;
    changes.push({ owner, property, value: desired });
  };
  /**
   * Lane containment: the normalizer moves a lane into another flat lane set, so the two owning
   * collections change with different sizes and the transferred lane changes `$parent` as well. A
   * lane the live model holds but the projection does not is kept, so nothing is dropped here.
   * Anonymous lane sets (no id) are matched by owning process and anonymous ordinal.
   */
  const containment = (liveProcess: El | undefined, sets: El[]): void => {
    if (!liveProcess) return;
    const pairs = sets.map(set => ({ projected: set, live: matchLaneSet(liveProcess, set) }));
    const wanted = new Map<El, El[]>();
    const known = new Set<string>();
    for (const { projected: set, live: owner } of pairs) {
      const lanes: El[] = (set.get("lanes") ?? []).map((lane: El) => liveById.get(lane.id)).filter(Boolean);
      for (const lane of lanes) known.add(lane.id);
      if (owner) wanted.set(owner, lanes);
    }
    for (const { live: owner } of pairs) {
      if (!owner) continue;
      const current: El[] = owner.get("lanes") ?? [];
      const desired = [...(wanted.get(owner) ?? []), ...current.filter((lane: El) => !known.has(lane.id))];
      if (desired.length === current.length && desired.every((lane, i) => lane === current[i])) continue;
      changes.push({ owner, property: "lanes", value: desired });
    }
  };
  /** Lane membership: the normalizer moves calls between lanes instead of permuting them. */
  const members = (owner: El | undefined, values: El[]): void => {
    if (!owner) return;
    const desired = values.map(value => liveById.get(value.id)).filter(Boolean);
    const current: El[] = owner.get("flowNodeRef") ?? [];
    if (!desired.length && !current.length) return;
    if (desired.length === current.length && desired.every((value, i) => value === current[i])) return;
    changes.push({ owner, property: "flowNodeRef", value: desired });
  };
  const documents = (owner: El | undefined, from: El | undefined): void => {
    if (!owner || !from) return;
    const current: El[] = owner.get("documentation") ?? [];
    const desired: El[] = from.get("documentation") ?? [];
    if (desired.length === current.length && desired.every((entry, i) => (entry.text ?? "") === (current[i]?.text ?? ""))) return;
    // Keep existing documentation objects (and their ID registrations); apply text edits undoably
    // and insert only newly generated entries from the projection.
    const matched = new Map<number, El>();
    const used = new Set<El>();
    const currentById = new Map<string, El>(current.filter((entry: El) => entry.id).map((entry: El) => [entry.id, entry]));
    desired.forEach((entry, i) => {
      const existing = entry.id ? currentById.get(entry.id) : undefined;
      if (existing && !used.has(existing)) {
        matched.set(i, existing);
        used.add(existing);
      }
    });
    const remaining = current.filter((entry: El) => !used.has(entry));
    for (let i = desired.length - 1; i >= 0 && remaining.length; i--) {
      if (matched.has(i)) continue;
      matched.set(i, remaining.pop()!);
    }
    const textEdits: DocumentationEdit[] = [];
    const value = desired.map((entry, i) => {
      const existing = matched.get(i);
      if (!existing) return entry;
      if ((existing.text ?? "") !== (entry.text ?? "")) textEdits.push({ entry: existing, text: entry.text });
      return existing;
    });
    const listChanged = value.length !== current.length || value.some((entry, i) => entry !== current[i]);
    if (listChanged || textEdits.length) {
      changes.push({ owner, property: "documentation", value, ...(textEdits.length ? { textEdits } : {}) });
    }
  };
  /**
   * Endpoint direction: the projection reverses a directed link whose stored direction disagrees
   * with it. A link the diagram does not draw has no connection to follow, so the model is read
   * here and the change is committed by the command whatever the diagram renders.
   */
  const direction = (association: El): void => {
    const current = liveById.get(association.id);
    if (current?.$type !== "bpmn:Association") return;
    const [sourceRef, targetRef] = [association.get("sourceRef")?.id, association.get("targetRef")?.id];
    if (!sourceRef || !targetRef || sourceRef === targetRef) return;
    if (current.get("sourceRef")?.id !== targetRef || current.get("targetRef")?.id !== sourceRef) return;
    reversals.push(current);
  };
  const directions = (owner: El): void => {
    for (const artifact of owner?.get("artifacts") ?? []) if (artifact.$type === "bpmn:Association") direction(artifact);
  };
  reorder(target, "participants", source.get("participants") ?? []);
  directions(source);
  for (const participant of source.get("participants") ?? []) {
    const process = projectedById.get(participant.processRef?.id ?? "");
    if (!process) continue;
    const owner = liveById.get(process.id);
    documents(owner, process);
    for (const set of process.get("laneSets") ?? []) {
      for (const lane of set.get("lanes") ?? []) {
        const liveLane = liveById.get(lane.id);
        members(liveLane, lane.get("flowNodeRef") ?? []);
        documents(liveLane, lane);
      }
    }
    containment(owner, process.get("laneSets") ?? []);
    // The normalizer marks external calls with the role that used to own them.
    for (const element of process.get("flowElements") ?? [])
      if (element.$type === "bpmn:CallActivity") documents(liveById.get(element.id), element);
    directions(process);
  }
  // Active-plane DI reconciliation runs independently of semantic reversal so a second depiction
  // of an already-normalized association still reconciles its reversed DI endpoints.
  const diagramOf = (root: El): El | undefined =>
    diagramId === undefined ? root.diagrams?.[0] : root.diagrams?.find((diagram: El) => diagram.id === diagramId);
  const associationEdges = (plane: El | undefined): El[] =>
    (plane?.planeElement ?? []).filter((el: El) => el.$type === "bpmndi:BPMNEdge" && el.bpmnElement?.$type === "bpmn:Association");
  const projectedEdges = associationEdges(diagramOf(projected)?.plane);
  const liveEdges = associationEdges(diagramOf(live)?.plane);
  const liveEdgeById = new Map<string, El>();
  const liveEdgesByAssoc = new Map<string, El[]>();
  for (const edge of liveEdges) {
    if (edge.id) liveEdgeById.set(edge.id, edge);
    const assocId = edge.bpmnElement?.id;
    if (assocId) {
      const list = liveEdgesByAssoc.get(assocId) ?? [];
      list.push(edge);
      liveEdgesByAssoc.set(assocId, list);
    }
  }
  const samePoint = (a: El, b: El): boolean => a?.x === b?.x && a?.y === b?.y;
  const seenByAssoc = new Map<string, number>();
  for (const projectedEdge of projectedEdges) {
    const assocId = projectedEdge.bpmnElement?.id;
    if (!assocId) continue;
    const index = seenByAssoc.get(assocId) ?? 0;
    seenByAssoc.set(assocId, index + 1);
    const liveEdge = (projectedEdge.id ? liveEdgeById.get(projectedEdge.id) : undefined)
      ?? liveEdgesByAssoc.get(assocId)?.[index];
    if (!liveEdge) continue;
    const [pSrc, pTgt] = [projectedEdge.sourceElement?.id, projectedEdge.targetElement?.id];
    const [lSrc, lTgt] = [liveEdge.sourceElement?.id, liveEdge.targetElement?.id];
    const endsSwapped = (pSrc !== lSrc || pTgt !== lTgt) && pSrc === lTgt && pTgt === lSrc;
    const pPts: El[] = projectedEdge.waypoint ?? [];
    const lPts: El[] = liveEdge.waypoint ?? [];
    const endpointFree = !lSrc && !lTgt;
    const waypointsFlipped = endpointFree && pPts.length >= 2 && pPts.length === lPts.length &&
      pPts.every((pt, i) => samePoint(pt, lPts[lPts.length - 1 - i])) &&
      pPts.some((pt, i) => !samePoint(pt, lPts[i]));
    if (endsSwapped || waypointsFlipped) diReversals.push(liveEdge);
    // A route the normalizer replaced rather than reversed (tied endpoint distances resolved from
    // the docking edges) carries geometry the layout does not route for an endpoint-free edge.
    else if (endpointFree && pPts.length >= 2 && lPts.length >= 2 &&
      (pPts.length !== lPts.length || pPts.some((pt, i) => !samePoint(pt, lPts[i])))) {
      diReroutes.push({ di: liveEdge, points: pPts.map(pt => ({ x: pt.x, y: pt.y })) });
    }
  }
  return { changes, reversals, diReversals, diReroutes };
}

/**
 * How many owners the run touched. Both branches report it through this single reading, so a run
 * that restores owners cannot count differently from one that only lays them out.
 */
function changedOwners(changes: LayoutChange[], artifactMoves: ArtifactMove[], semantics: SemanticChange[] = [],
  reversals: El[] = [], owners: OwnerShape[] = [], diReversals: El[] = [], diReroutes: DiReroute[] = []): number {
  return new Set<unknown>([...changes.map(change => ownerId(change.element)),
    ...artifactMoves.map(move => move.artifact.id), ...semantics.map(change => change.owner.id ?? change.owner),
    ...reversals.map(el => el.id), ...diReversals.map(di => di.bpmnElement?.id ?? di.id),
    ...diReroutes.map(({ di }) => di.bpmnElement?.id ?? di.id),
    ...owners.map(owner => owner.semantic.id)]).size;
}

/**
 * The `bpmnCanvas.autoLayout` command: the whole re-layout is one undo step.
 * Owner creation runs in preExecute when needed. Connections between pools (message flows) are re-routed here, with
 * the modeler's own layouter, so undo restores the DI exactly.
 */
export class AutoLayoutHandler {
  static $inject = ["moddle", "layouter", "connectionDocking", "graphicsFactory", "elementRegistry", "bpmnjs"];

  private moddle: El;
  private layouter: El;
  private docking: El;
  private graphics: El;
  private registry: El;

  constructor(moddle: El, layouter: El, connectionDocking: El, graphicsFactory: El, elementRegistry: El, private bpmnjs: El) {
    this.moddle = moddle;
    this.layouter = layouter;
    this.docking = connectionDocking;
    this.graphics = graphicsFactory;
    this.registry = elementRegistry;
  }

  /** Bounds DI of an element; for an external label it is created on demand (`created` records it for undo). */
  private boundsDi(el: El, create: boolean, created?: El[]): El {
    if (el.type !== "label") return getDi(el).bounds;
    // External label element: its DI lives on the owner's shape / edge DI.
    const di = getDi(el.labelTarget);
    if (!di.label && create) {
      di.set("label", this.moddle.create("bpmndi:BPMNLabel", { bounds: this.moddle.create("dc:Bounds") }));
      created?.push(di);
    } else if (di.label && !di.label.bounds && create) di.label.set("bounds", this.moddle.create("dc:Bounds"));
    return di.label?.bounds;
  }

  private setBounds(el: El, b: Box, saved: Saved[], created: El[]): void {
    const diBounds = this.boundsDi(el, true, created);
    saved.push({
      element: el,
      bounds: { x: el.x, y: el.y, width: el.width, height: el.height },
      di: diBounds ? { x: diBounds.x, y: diBounds.y, width: diBounds.width, height: diBounds.height } : undefined,
    });
    Object.assign(el, { x: b.x, y: b.y, width: b.w, height: b.h });
    if (diBounds) Object.assign(diBounds, { x: b.x, y: b.y, width: b.w, height: b.h });
  }

  private setWaypoints(el: El, pts: Array<{ x: number; y: number }>, saved: Saved[]): void {
    const di = getDi(el);
    saved.push({ element: el, waypoints: el.waypoints, diWaypoints: di.waypoint });
    el.waypoints = pts.map(({ x, y }) => ({ x, y }));
    di.set("waypoint", pts.map(({ x, y }) => this.moddle.create("dc:Point", { x, y })));
  }

  /**
   * Reverses a directed association in the model and, when the open diagram draws it, on the live
   * connection endpoints. Active-plane DI reconciliation runs independently via `diReversals`.
   */
  private reverseAssociation(association: El): void {
    const [sourceRef, targetRef] = [association.get("sourceRef"), association.get("targetRef")];
    association.set("sourceRef", targetRef);
    association.set("targetRef", sourceRef);
    const connection = this.registry.get(association.id);
    if (connection?.waypoints) [connection.source, connection.target] = [connection.target, connection.source];
  }

  preExecute(context: Context): void {
    context.prepare?.();
  }

  execute(context: Context): El[] {
    const saved: Saved[] = [];
    const created: El[] = [];
    // Endpoint directions are model changes: they are applied for the links the diagram draws and
    // for the links it does not, before active-plane DI reconciliation and geometry updates.
    for (const association of context.reversals ?? []) this.reverseAssociation(association);
    const diSaved: DiSaved[] = [];
    for (const di of context.diReversals ?? []) {
      const sourceElement = di.get("sourceElement");
      const targetElement = di.get("targetElement");
      const connection = di.bpmnElement?.id ? this.registry.get(di.bpmnElement.id) : undefined;
      const waypoints = connection?.waypoints;
      const diWaypoints = di.get("waypoint");
      diSaved.push({ di, sourceElement, targetElement, connection, waypoints, diWaypoints });
      if (sourceElement !== undefined || targetElement !== undefined) {
        di.set("sourceElement", targetElement);
        di.set("targetElement", sourceElement);
      }
      if (diWaypoints?.length) di.set("waypoint", [...diWaypoints].reverse());
      if (waypoints?.length) connection.waypoints = [...waypoints].reverse();
    }
    // Routes the normalizer replaced are written like the endpoint reversals: one undo step.
    for (const { di, points } of context.diReroutes ?? []) {
      const connection = di.bpmnElement?.id ? this.registry.get(di.bpmnElement.id) : undefined;
      diSaved.push({
        di,
        sourceElement: di.get("sourceElement"),
        targetElement: di.get("targetElement"),
        connection,
        waypoints: connection?.waypoints,
        diWaypoints: di.get("waypoint"),
      });
      di.set("waypoint", points.map(({ x, y }) => this.moddle.create("dc:Point", { x, y })));
      if (connection?.waypoints) connection.waypoints = points.map(({ x, y }) => ({ x, y }));
    }
    context.diSaved = diSaved;
    // Normalization deltas of the displayed collaboration, applied before the geometry so the
    // saved semantics already agree with the bands the pools were laid out in.
    const semanticSaved: SemanticSaved[] = [];
    for (const change of context.semantics ?? []) {
      const { owner, property, value, textEdits } = change;
      // A lane that changes lane set belongs to the collection it enters, not only to its list.
      const rehomed = property === "lanes"
        ? value.filter((item: El) => item.$parent !== owner).map((item: El) => ({ item, parent: item.$parent }))
        : [];
      const savedTexts = textEdits?.map(({ entry }) => ({ entry, text: entry.text }));
      semanticSaved.push({
        owner, property, value: [...(owner.get(property) ?? [])],
        ...(rehomed.length ? { rehomed } : {}),
        ...(savedTexts?.length ? { textEdits: savedTexts } : {}),
      });
      for (const { item } of rehomed) item.$parent = owner;
      if (property === "documentation") {
        for (const entry of value) entry.$parent = owner;
        for (const { entry, text } of textEdits ?? []) entry.text = text;
      }
      owner.set(property, value);
    }
    context.semanticSaved = semanticSaved;
    for (const move of context.artifactMoves ?? []) {
      const { artifact, from, participant, element } = move;
      const to = participant.businessObject.processRef;
      const artifacts = from.get("artifacts");
      move.index = artifacts.indexOf(artifact);
      artifacts.splice(move.index, 1);
      to.get("artifacts").push(artifact);
      artifact.$parent = to;
      if (element) {
        move.childIndex = element.parent.children.indexOf(element);
        // Match import order: process annotations are imported before deferred connections.
        const index = element.waypoints ? -1 : participant.children.findIndex((child: El) => child.waypoints);
        element.parent = participant;
        add(participant.children, element, index);
      }
    }
    for (const ch of context.changes) {
      if (ch.bounds) this.setBounds(ch.element, ch.bounds, saved, created);
      if (ch.waypoints) this.setWaypoints(ch.element, ch.waypoints.map(([x, y]) => ({ x, y })), saved);
    }
    // Connections between pools follow their moved ends (docking cropped like the modeler does).
    for (const conn of context.reroute ?? []) {
      // The layouter keeps an existing first and last waypoint as docking points. A connection that
      // starts or ends on a boundary event just moved with its host, so it is routed afresh.
      const onBoundary = conn.source?.type === "bpmn:BoundaryEvent" || conn.target?.type === "bpmn:BoundaryEvent";
      const hints = onBoundary ? { connectionStart: getMid(conn.source), connectionEnd: getMid(conn.target), waypoints: [] } : {};
      const raw = this.layouter.layoutConnection(conn, hints);
      const probe = { ...conn, waypoints: raw };
      this.setWaypoints(conn, this.docking.getCroppedWaypoints(probe, conn.source, conn.target), saved);
      const label = conn.label;
      if (label) {
        const mid = getExternalLabelMid(conn);
        this.setBounds(label, { x: Math.round(mid.x - label.width / 2), y: Math.round(mid.y - label.height / 2), w: label.width, h: label.height }, saved, created);
      }
    }
    context.saved = saved;
    context.createdLabels = created;
    const touched = [...context.changes.map((c) => c.element), ...(context.artifactMoves ?? []).map(move => move.element),
      ...(context.reroute ?? []), ...(context.reroute ?? []).map((c) => c.label), ...this.semanticElements(context)];
    return [...new Set(touched.filter(Boolean))];
  }

  /** Diagram elements that display the moddle owners of the applied normalization deltas. */
  private semanticElements(context: Context): El[] {
    return [
      ...(context.semantics ?? []).map(change => change.owner),
      ...(context.reversals ?? []),
      ...(context.diReversals ?? []).map(di => di.bpmnElement).filter(Boolean),
      ...(context.diReroutes ?? []).map(({ di }) => di.bpmnElement).filter(Boolean),
    ]
      .map(owner => (owner.id ? this.registry.get(owner.id) : undefined))
      .filter((element: El) => element && element.parent);
  }

  revert(context: Context): El[] {
    for (const s of [...(context.saved ?? [])].reverse()) {
      const el = s.element;
      if (s.bounds) {
        Object.assign(el, s.bounds);
        const diBounds = this.boundsDi(el, false);
        if (diBounds && s.di) Object.assign(diBounds, s.di);
      }
      if (s.waypoints) {
        el.waypoints = s.waypoints;
        getDi(el).set("waypoint", s.diWaypoints);
      }
    }
    for (const entry of [...(context.diSaved ?? [])].reverse()) {
      if (entry.sourceElement !== undefined || entry.targetElement !== undefined) {
        entry.di.set("sourceElement", entry.sourceElement);
        entry.di.set("targetElement", entry.targetElement);
      }
      if (entry.diWaypoints !== undefined) entry.di.set("waypoint", entry.diWaypoints);
      if (entry.connection && entry.waypoints !== undefined) entry.connection.waypoints = entry.waypoints;
    }
    for (const association of context.reversals ?? []) this.reverseAssociation(association);

    for (const { artifact, from, participant, element, index, childIndex } of [...(context.artifactMoves ?? [])].reverse()) {
      const artifacts = participant.businessObject.processRef.get("artifacts");
      artifacts.splice(artifacts.indexOf(artifact), 1);
      from.get("artifacts").splice(index, 0, artifact);
      artifact.$parent = from;
      if (element) {
        const root = participant.parent;
        element.parent = root;
        add(root.children, element, childIndex);
      }
    }
    // Label DI created by this command is removed again.
    for (const di of context.createdLabels ?? []) delete di.label;
    // The normalization deltas go back to the collections they replaced, documentation texts and
    // the lane sets of the transferred lanes included.
    for (const entry of [...(context.semanticSaved ?? [])].reverse()) {
      entry.owner.set(entry.property, entry.value);
      for (const { item, parent } of [...(entry.rehomed ?? [])].reverse()) item.$parent = parent;
      for (const { entry: doc, text } of [...(entry.textEdits ?? [])].reverse()) doc.text = text;
    }
    // A label reported as changed would make bpmn-js write its label DI back (shape.changed ->
    // updateBounds), so labels are repainted directly and kept out of the dirty set.
    const touched = [...context.changes.map((c) => c.element), ...(context.artifactMoves ?? []).map(move => move.element),
      ...(context.reroute ?? []), ...(context.reroute ?? []).map((c) => c.label), ...this.semanticElements(context)];
    const dirty: El[] = [];
    for (const el of new Set(touched.filter(Boolean))) {
      if (el.type === "label") {
        const gfx = this.registry.getGraphics(el);
        if (gfx) this.graphics.update("shape", el, gfx);
      } else dirty.push(el);
    }
    return dirty;
  }
}

type OwnerShape = { semantic: El; di: El; parentId: string };

class AddOwnerHandler {
  static $inject = ["canvas"];

  constructor(private canvas: El) {}

  execute({ shape, parent }: { shape: El; parent: El }): El[] {
    const index = shape.type === "bpmn:Lane"
      ? parent.children.map((child: El) => child.type).lastIndexOf("bpmn:Lane") + 1 : undefined;
    this.canvas.addShape(shape, parent, index);
    return [shape];
  }

  revert({ shape }: { shape: El }): El[] {
    this.canvas.removeShape(shape);
    return [];
  }
}

function restoreOwners(modeler: El, root: El, owners: OwnerShape[]): void {
  const registry = modeler.get("elementRegistry");
  const factory = modeler.get("elementFactory");
  const modeling = modeler.get("modeling");
  const commandStack = modeler.get("commandStack");
  const moddle = modeler.get("moddle");
  const definitions = modeler.getDefinitions();
  const plane = getDi(root);
  const claim = (element: El): void => {
    if (element.id && !moddle.ids.assigned(element.id)) modeling.claimId(element.id, element);
  };

  for (const { semantic, di: projectedDi, parentId } of owners) {
    const parent = registry.get(parentId);
    let businessObject = semantic;
    if (semantic.$type === "bpmn:Participant") {
      const collaboration = root.businessObject;
      const participants = collaboration.get("participants");
      const existing = participants.find((pool: El) => pool.id === semantic.id);
      if (existing) businessObject = existing;
      else {
        const roots = definitions.get("rootElements");
        const process = roots.find((candidate: El) => candidate.id === semantic.processRef.id);
        if (process) semantic.processRef = process;
        else {
          semantic.processRef.$parent = definitions;
          semantic.processRef.set("laneSets", []);
          claim(semantic.processRef);
          modeling.updateModdleProperties(root, definitions, { rootElements: [...roots, semantic.processRef] });
        }
        semantic.$parent = collaboration;
        modeling.updateModdleProperties(root, collaboration, { participants: [...participants, semantic] });
      }
    } else {
      const process = parent.businessObject.processRef;
      const projectedSet = semantic.$parent;
      let set = matchLaneSet(process, projectedSet);
      if (!set) {
        set = projectedSet;
        set.$parent = process;
        set.set("lanes", []);
        claim(set);
        modeling.updateModdleProperties(parent, process, { laneSets: [...process.laneSets, set] });
      }
      const lanes = set.get("lanes");
      // The process can already own the lane in another flat lane set: adopt that object and leave
      // the move to the containment delta, which records the lane set it came from, so one undo
      // puts the parent back. A lane the model does not hold yet is inserted here.
      const stored = process.get("laneSets").flatMap((candidate: El) => candidate.get("lanes") ?? [])
        .find((lane: El) => lane.id === semantic.id);
      businessObject = stored ?? semantic;
      if (!stored) {
        businessObject.$parent = set;
        modeling.updateModdleProperties(parent, set, { lanes: [businessObject, ...lanes] });
      }
      const members: El[] = [];
      for (const ref of semantic.get("flowNodeRef")) {
        const node = process.get("flowElements").find((candidate: El) => candidate.id === ref.id);
        if (!node) continue;
        members.push(node);
        const docs = ref.get("documentation");
        if (docs.length > node.get("documentation").length) {
          const added = docs.slice(0, docs.length - node.documentation.length);
          for (const doc of added) doc.$parent = node;
          modeling.updateModdleProperties(parent, node, { documentation: [...added, ...node.documentation] });
        }
      }
      for (const lane of process.laneSets.flatMap((laneSet: El) => laneSet.get("lanes"))) {
        const before = lane.get("flowNodeRef");
        const after = lane === businessObject ? members : before.filter((ref: El) => !members.includes(ref));
        if (before.length !== after.length || before.some((ref: El, i: number) => ref !== after[i])) {
          modeling.updateModdleProperties(parent, lane, { flowNodeRef: after });
        }
      }
    }
    claim(businessObject);
    const shapes = plane.get("planeElement");
    const di = shapes.find((shape: El) => shape.bpmnElement === businessObject) ?? projectedDi;
    if (!shapes.includes(di)) {
      di.bpmnElement = businessObject;
      di.$parent = plane;
      claim(di);
      modeling.updateModdleProperties(root, plane, { planeElement: [...shapes, di] });
    }
    const { x, y, width, height } = di.bounds;
    const shape = factory.createShape({ type: businessObject.$type, businessObject, di, x, y, width, height });
    commandStack.execute(ADD_OWNER, { shape, parent });
  }
}

const abortError = (): Error => new DOMException("Layout superseded or canvas destroyed", "AbortError");

/**
 * Service `bpmnCanvasLayout`. Re-lays out every pool of the open diagram as ONE undoable command.
 * After every await it checks that the canvas is alive, still shows the same diagram and was not
 * edited meanwhile; otherwise it rejects with an AbortError and touches nothing.
 */
export class BpmnCanvasLayout implements BpmnCanvasLayoutService {
  static $inject = ["commandStack", "elementRegistry", "bpmnjs", "eventBus", "config.bpmnCanvas"];

  private commandStack: El;
  private registry: El;
  private bpmnjs: El;
  private generation = 0;
  private readonly applicationTokens: ApplicationTokens | undefined;
  private readonly businessPolicy: BusinessPolicy | undefined;
  private destroyed = false;

  constructor(commandStack: El, elementRegistry: El, bpmnjs: El, eventBus: El, config?: { businessPolicy?: BusinessPolicy; lookTokens?: ApplicationTokens }) {
    this.businessPolicy = config?.businessPolicy;
    this.applicationTokens = config?.lookTokens;
    commandStack.registerHandler(COMMAND, AutoLayoutHandler);
    commandStack.registerHandler(ADD_OWNER, AddOwnerHandler);
    this.commandStack = commandStack;
    this.registry = elementRegistry;
    this.bpmnjs = bpmnjs;
    eventBus.on(["diagram.clear", "import.parse.start", "root.set", "commandStack.changed"], () => {
      this.generation += 1;
    });
    if (this.businessPolicy?.classification.metadata?.normalization) {
      const importXML = bpmnjs.importXML.bind(bpmnjs);
      bpmnjs.importXML = (xml: string, diagram?: string | { id: string }) => {
        const diagramId = typeof diagram === "string" ? diagram : diagram?.id;
        const doc = new DOMParser().parseFromString(xml, "application/xml");
        const collaborationId = diagramCollaboration(doc, diagramId);
        const normalized = collaborationId !== undefined &&
          normalizeProcessDocument(doc, this.businessPolicy, collaborationId, undefined, diagramId);
        return importXML(normalized ? new XMLSerializer().serializeToString(doc) : xml, diagram);
      };
    }
    eventBus.on("diagram.destroy", () => {
      this.destroyed = true;
      this.generation += 1;
    });
  }

  async run(isCurrent: () => boolean = () => true): Promise<{ changed: number; skipped: string[] }> {
    if (this.destroyed) throw abortError();
    const gen = ++this.generation;
    const alive = (): boolean => !this.destroyed && gen === this.generation && isCurrent();

    const { xml } = await this.bpmnjs.saveXML();
    if (!alive()) throw abortError();

    const configured = !!this.businessPolicy?.classification.metadata;
    const diagramOrder = this.businessPolicy?.presentation?.layout?.reservedBands?.dataOrder === "diagram";
    const canvas = this.bpmnjs.get("canvas");
    const activeRoot = configured || diagramOrder ? canvas.getRootElement() : undefined;
    const registry = activeRoot ? {
      get: (id: string) => this.registry.get(id),
      getAll: () => this.registry.getAll().filter((element: El) => canvas.findRoot(element) === activeRoot),
    } : this.registry;
    const collaborationId = activeRoot?.type === "bpmn:Collaboration" ? activeRoot.businessObject.id : undefined;
    // The open diagram scopes both the reserved-band ordering and the DI normalization writes.
    const diagramId = activeRoot === undefined ? undefined : getDi(activeRoot)?.$parent?.id;
    const layouts: Array<{ participant: El; lay: ProcessLayout }> = [];
    const neededOwners = new Map<string, string>();
    const movedArtifacts: Element[] = [];
    const laidOutProcesses = new Map<string, El>();
    for (const { participant, proc } of processesByParticipant(xml, registry, this.businessPolicy, collaborationId, movedArtifacts, diagramId, this.applicationTokens)) {
      // The flat layout cannot resize a parent lane while preserving its nested lanes.
      if (configured && hasNestedLanes(participant.businessObject.processRef)) continue;
      const lay = await layoutProcess(proc, {}, this.businessPolicy, this.applicationTokens);
      if (!alive()) throw abortError();
      layouts.push({ participant, lay });
      laidOutProcesses.set(participant.businessObject.processRef.id, participant);
      if (collaborationId === undefined || !this.businessPolicy?.classification.metadata?.normalization) continue;
      if (lay.companion) {
        const { participantId, laneId } = lay.companion;
        if (!registry.get(participantId)) neededOwners.set(participantId, collaborationId);
        if (!registry.get(laneId)) neededOwners.set(laneId, participantId);
      }
      for (const lane of proc.lanes) {
        if (lane.kind === "external" && lane.id && !registry.get(lane.id)) neededOwners.set(lane.id, participant.id);
      }
    }

    const artifactMoves: ArtifactMove[] = [];
    if (collaborationId !== undefined && movedArtifacts.length) {
      const from = activeRoot.businessObject;
      const byId = new Map<string, El>(from.get("artifacts").map((artifact: El) => [artifact.id, artifact]));
      for (const projected of movedArtifacts) {
        const artifact = byId.get(projected.id);
        const participant = laidOutProcesses.get(projected.parentElement!.id);
        const element = registry.get(projected.id);
        if (artifact && participant) artifactMoves.push({
          artifact, from, participant, element: element?.parent === activeRoot ? element : undefined,
        });
      }
    }
    const owners: OwnerShape[] = [];
    let projected: { root: El; collaboration: string } | undefined;
    if (collaborationId !== undefined && this.businessPolicy?.classification.metadata?.normalization) {
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      normalizeProcessDocument(doc, this.businessPolicy, collaborationId, undefined, diagramId);
      const moddle = this.bpmnjs.get("moddle");
      const { rootElement, elementsById } = await moddle.fromXML(new XMLSerializer().serializeToString(doc));
      if (!alive()) throw abortError();
      const plane = (diagramId === undefined
        ? rootElement.diagrams[0]
        : rootElement.diagrams.find((diagram: El) => diagram.id === diagramId))?.plane;
      for (const [id, parentId] of neededOwners) {
        const di = plane?.planeElement.find((shape: El) => shape.bpmnElement?.id === id);
        if (di && elementsById[id]) owners.push({ semantic: elementsById[id], di, parentId });
      }
      projected = { root: rootElement, collaboration: collaborationId };
    }
    // The deltas are committed even when every owner already exists, so an imported document that
    // was normalized in another diagram agrees with the bands it is laid out in. They are read when
    // the command runs, after the owners it restores are live, so those collections are compared too.
    const deltas = (): { changes: SemanticChange[]; reversals: El[]; diReversals: El[]; diReroutes: DiReroute[] } => projected === undefined
      ? { changes: [], reversals: [], diReversals: [], diReroutes: [] }
      : normalizationChanges(projected.root, this.bpmnjs.getDefinitions(), projected.collaboration, diagramId);
    const finish = () => {
      const missing: string[] = [];
      const changes = layouts.flatMap(({ participant, lay }) =>
        layoutChanges(registry, participant, lay, missing, this.businessPolicy));
      const { changes: semantics, reversals, diReversals, diReroutes } = deltas();
      return {
        ...this.layoutResult(registry, changes, missing, configured, artifactMoves, semantics, reversals, diReversals, diReroutes),
        semantics, reversals, diReversals, diReroutes,
      };
    };
    if (owners.length) {
      let skipped: string[] = [];
      const context: Context = {
        changes: [],
        artifactMoves,
        prepare: () => {
          restoreOwners(this.bpmnjs, activeRoot, owners);
          const result = finish();
          skipped = result.skipped;
          const { effective, reroute, semantics, reversals, diReversals, diReroutes } = result;
          context.changes = effective;
          context.reroute = reroute;
          context.semantics = semantics;
          context.reversals = reversals;
          context.diReversals = diReversals;
          context.diReroutes = diReroutes;
        },
      };
      this.commandStack.execute(COMMAND, context);
      return {
        changed: changedOwners(context.changes, artifactMoves, context.semantics, context.reversals, owners,
          context.diReversals, context.diReroutes),
        skipped,
      };
    }
    const { effective, reroute, changed, skipped, semantics, reversals, diReversals, diReroutes } = finish();
    if (effective.length || artifactMoves.length || semantics.length || reversals.length || diReversals.length || diReroutes.length)
      this.commandStack.execute(COMMAND, { changes: effective, reroute, artifactMoves, semantics, reversals, diReversals, diReroutes });
    return { changed, skipped };
  }

  private layoutResult(registry: El, changes: LayoutChange[], missing: string[], configured: boolean, artifactMoves: ArtifactMove[], semantics: SemanticChange[] = [], reversals: El[] = [], diReversals: El[] = [], diReroutes: DiReroute[] = []) {
    const boundary = boundaryChanges(registry, changes);
    changes.push(...boundary.changes);
    const reroute: El[] = changes.length
      ? [...new Set<El>([...registry.getAll().filter((e: El) => e.type === "bpmn:MessageFlow" && e.source && e.target), ...boundary.reroute])]
      : [];
    const placed = new Set<string>([...changes.map((c) => ownerId(c.element)), ...reroute.map((e: El) => e.id)]);
    const diReversedIds = new Set(diReversals.map((di: El) => di.bpmnElement?.id).filter(Boolean));
    const effective = changes.filter((c) => c.reverseAssociation || (!!c.waypoints && diReversedIds.has(c.element.id)) || (c.bounds
      ? !sameLayoutBounds(c.element, c.bounds, configured)
      : c.waypoints ? !sameWaypoints(c.element, c.waypoints) : false));
    const changed = new Set<unknown>([...effective.map((c) => ownerId(c.element)), ...artifactMoves.map(move => move.artifact.id),
      ...semantics.map(change => change.owner.id ?? change.owner), ...reversals.map((el: El) => el.id),
      ...diReversals.map((di: El) => di.bpmnElement?.id ?? di.id),
      ...diReroutes.map(({ di }) => di.bpmnElement?.id ?? di.id)]).size;

    // Nothing is dropped silently: every shape or connection that was not laid out is listed.
    const skipped = new Set<string>(missing);
    for (const e of registry.getAll() as El[]) {
      if (!e.parent || e.type === "label") continue;
      if (!placed.has(e.id)) skipped.add(e.id);
    }

    return { effective, reroute, changed, skipped: [...skipped].sort() };
  }
}

export const BpmnCanvasLayoutModule = {
  __init__: ["bpmnCanvasLayout"],
  bpmnCanvasLayout: ["type", BpmnCanvasLayout],
};
