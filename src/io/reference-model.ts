import { applicationPresentation, annotationRole, roleLabel, applicationHost, classifyAssociation, groupsApplicationBadges, isExternalLaneEligible, metadataEntry, metadataValue, relationPaints, type BusinessPolicy, type ProcessMetadataPolicy, type RelationPaints } from "../internal/business-policy.js";
import { fitExternalLabel, measureApplication, textWidth, wrapWords } from "../internal/textMetrics.js";
import { resolveApplicationTokens, type ApplicationPresentationOptions } from "../internal/legacy-policy.js";
import { factElement, factsOf } from "./facts.js";
// Ephemeral formatting projection of one immutable moddle Definitions snapshot.
// Semantic identity, membership, ordering and attachment never come from DI.
import { IoError } from "./errors.js";
import { UNHOSTED_ANNOTATION } from "./refusal-codes.js";
import type { BpmnDefinitions, ModdleElement } from "../types.js";
type E = ModdleElement;
export interface RefBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export type RefPoint = readonly [number, number];
export interface RefNode {
  readonly id: string; type: string; readonly subtype?: "AND" | "OR"; readonly label: string;
  readonly box: RefBox; readonly labelBox?: RefBox; laneIndex?: number; laneName?: string;
  application?: string; task?: string; dir?: "in" | "out" | "doc"; readonly calledProcess?: string;
  configuredItem?: boolean;
  readonly semanticOrder: number;
}
export interface RefConnection {
  readonly id: string; readonly source: string; readonly target: string;
  readonly kind: "sequence" | "data" | "document" | "trigger" | "neutral"; readonly label: string; readonly points: readonly RefPoint[];
  readonly semanticOrder: number;
  readonly configuredStyle?: boolean;
}
type RefLane = { readonly id: string; readonly name: string; readonly box: RefBox };
type ReferenceCompanion = { participant: E; lane: E; laneSet: E };
type PoolOwner = { collaboration: E; participant: E; companion?: ReferenceCompanion };
/** Resolved presentation both formatted exporters serialize: never re-derived per format. */
export interface RefPresentation {
  /** Present only when the look configures application casing or weight. */
  readonly appTypography?: { readonly bold: boolean };
  readonly paints: RelationPaints;
}
export interface RefPage {
  readonly processId: string; readonly index: number; readonly name: string; readonly pool: RefBox;
  readonly lanes: readonly RefLane[];
  readonly companion?: { readonly name: string; readonly pool: RefBox; readonly lane: RefLane };
  readonly nodes: ReadonlyMap<string, RefNode>; readonly order: readonly string[]; readonly flowOrder: readonly string[];
  readonly applicationsByHost: ReadonlyMap<string, { readonly box: RefBox; readonly text: string }>; readonly connections: readonly RefConnection[];
  readonly presentation: RefPresentation;
}
const FLOW_TAG: Readonly<Record<string, string>> = {
  StartEvent: "start", EndEvent: "end", Task: "task", SubProcess: "subprocess", CallActivity: "call",
  ExclusiveGateway: "gateway", ParallelGateway: "gateway", IntermediateThrowEvent: "event",
};
export const FLOW_TYPES: ReadonlySet<string> = new Set(Object.values(FLOW_TAG));
export const ITEM_TYPES: ReadonlySet<string> = new Set(["object-in", "object-out", "port-in", "port-out", "object-in", "object-in"]);
const ACTIVITIES = new Set(["task", "subprocess", "call"]);
const kind = (e: E): string => e.$type.split(":")[1] ?? "";
const artifact = (e: E): boolean => ["DataObjectReference", "DataInput", "DataOutput", "TextAnnotation"].includes(kind(e));
function fail(code: ConstructorParameters<typeof IoError>[0], e: E, message: string): never { throw new IoError(code, message, [e.id ?? ""]); }
const list = (e: Partial<E>, key: string): E[] => e[key] ?? [];
/**
 * Processes whose wire spelling reads as executable while the published reader stores `false`.
 * Only companion admission consults it: no output format ever sees a normalized boolean.
 */
const lexicalExecutable = new WeakSet<E>();
export function markLexicalExecutable(process: E): void {
  lexicalExecutable.add(process);
  let value = process.isExecutable;
  // The evidence belongs to the reader, not to the caller: the first explicit write spends it, so a
  // model value set later always wins over the wire spelling the reader could not keep.
  Object.defineProperty(process, "isExecutable", {
    configurable: true, enumerable: true,
    get: () => value,
    set: (next: unknown) => { lexicalExecutable.delete(process); value = next; },
  });
}
/** True while the reader's lossy `false` still stands for an executable wire spelling. */
export function lexicalExecutableEvidence(process: E): boolean {
  return lexicalExecutable.has(process);
}

function referencePair(collaboration: E, roots: readonly E[], metadata: ProcessMetadataPolicy): PoolOwner | undefined {
  const parts = list(collaboration, "participants");
  if (parts.length !== 2 || parts[0]!.processRef === parts[1]!.processRef ||
      parts.some(p => p.processRef?.$type !== "bpmn:Process" || !roots.includes(p.processRef))) return;
  const isReference = (e: E): boolean => {
    const doc = metadataEntry<E & { text?: string }>(e.documentation, metadata.kindPath);
    return !!doc && metadataValue([doc.text ?? ""], metadata.kindPath) === metadata.reference;
  };
  const matches = parts.filter(p => isReference(p.processRef));
  if (matches.length !== 1) return;
  const reference = matches[0]!, process = reference.processRef;
  const sets = list(process, "laneSets"), laneSet = sets[0];
  const lanes = list(laneSet ?? {}, "lanes"), lane = lanes[0];
  if (process.isExecutable || lexicalExecutableEvidence(process) || sets.length !== 1 || lanes.length !== 1 || !lane || !isReference(lane) ||
      list(lane, "flowNodeRef").length || list(lane.childLaneSet ?? {}, "lanes").length ||
      list(process, "flowElements").length || list(process, "artifacts").length ||
      roots.some(root => root !== collaboration && list(root, "participants").some(p => p.processRef === process))) return;
  return { collaboration, participant: parts.find(p => p !== reference)!, companion: { participant: reference, lane, laneSet: laneSet! } };
}

function validateIoSpecification(owner: E): void {
  const io = owner.ioSpecification;
  if (!io) return;
  if (io.$type !== "bpmn:InputOutputSpecification") fail("invalid-semantics", owner, "Invalid IO specification");
  const inputs = list(io, "dataInputs"), outputs = list(io, "dataOutputs");
  const inputSets = list(io, "inputSets"), outputSets = list(io, "outputSets");
  if (!inputSets.length || !outputSets.length) fail("invalid-semantics", owner, "IO specification requires input and output sets");
  for (const [elements, type] of [[inputs, "DataInput"], [outputs, "DataOutput"], [inputSets, "InputSet"], [outputSets, "OutputSet"]] as const) {
    if (elements.some((e) => e.$type !== `bpmn:${type}`)) fail("invalid-semantics", owner, "Invalid IO member type");
  }
  for (const [sets, fields] of [
    [inputSets, [["dataInputRefs", inputs], ["optionalInputRefs", inputs], ["whileExecutingInputRefs", inputs], ["outputSetRefs", outputSets]]],
    [outputSets, [["dataOutputRefs", outputs], ["optionalOutputRefs", outputs], ["whileExecutingOutputRefs", outputs], ["inputSetRefs", inputSets]]],
  ] as const) for (const set of sets) for (const [field, targets] of fields) {
    if (list(set, field).some((ref) => !targets.includes(ref))) fail("invalid-semantics", owner, "IO set reference must belong to this specification");
  }
  for (const [sets, elements, membership, optional, executing] of [
    [inputSets, inputs, "dataInputRefs", "optionalInputRefs", "whileExecutingInputRefs"],
    [outputSets, outputs, "dataOutputRefs", "optionalOutputRefs", "whileExecutingOutputRefs"],
  ] as const) {
    for (const set of sets) for (const field of [optional, executing]) {
      if (list(set, field).some((ref) => !list(set, membership).includes(ref))) fail("invalid-semantics", owner, "Optional and executing IO references must belong to their own set");
    }
    if (elements.some((e) => !sets.some((set) => list(set, membership).includes(e)))) fail("invalid-semantics", owner, "Every IO item must belong to a set");
  }
}

/** Walk containment only: references cannot resurrect deleted elements or create pages. */
export function containedElements(definitions: E): E[] {
  const result: E[] = [], seen = new Set<E>();
  const visit = (e: E): void => {
    if (!e || !e.$type || seen.has(e)) return;
    seen.add(e); result.push(e);
    for (const p of e.$descriptor?.properties ?? []) {
      if (p.isReference || p.isVirtual || p.isAttr) continue;
      const value = e[p.name];
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object") visit(value);
    }
    // Opaque extension elements have no property descriptors for their children.
    for (const child of e.$children ?? []) visit(child);
  };
  visit(definitions); return result;
}

/** The projection records use, then audits the entire graph. New descriptor properties
 * and extension types are closed by default, including children of consumed scaffolding.
 * References are checked as properties, but never followed to resurrect removed content. */
class ProjectionConsumption {
  constructor(private readonly policy?: BusinessPolicy) {}
  private readonly used = new Map<E, Set<string>>();
  consume(e: E, ...properties: string[]): void {
    const fields = this.used.get(e) ?? new Set<string>();
    properties.forEach((p) => fields.add(p));
    this.used.set(e, fields);
  }
  categoryFacts(e: E): Record<string, any> | undefined {
    const facts = factsOf(e, this.policy);
    if (facts) {
      this.consume(e, "extensionElements");
      this.consume(e.extensionElements, "values");
      const native = factElement(e, this.policy);
      if (native) this.consume(native, ...Object.values(this.policy!.exportFacts.properties));
    }
    return facts;
  }
  metadata(e: E, path: readonly string[]): string | undefined {
    const doc = metadataEntry<E & { text?: string }>(e.documentation, path);
    if (!doc) return;
    this.consume(e, "documentation");
    this.consume(doc);
    return metadataValue([doc.text ?? ""], path);
  }
  io(owner: E): void {
    const io = owner.ioSpecification;
    if (!io || ![...list(io, "dataInputs"), ...list(io, "dataOutputs")].length) return;
    this.consume(owner, "ioSpecification");
    this.consume(io, "dataInputs", "dataOutputs", "inputSets", "outputSets");
    for (const [sets, items, membership] of [
      [list(io, "inputSets"), list(io, "dataInputs"), "dataInputRefs"],
      [list(io, "outputSets"), list(io, "dataOutputs"), "dataOutputRefs"],
    ] as const) for (const set of sets) {
      // One empty set is required for an absent direction; redundant empty sets
      // have no projected endpoint and must not disappear as successful exports.
      if (list(set, membership).length || (!items.length && sets.length === 1)) this.consume(set,
        "dataInputRefs", "optionalInputRefs", "whileExecutingInputRefs", "outputSetRefs",
        "dataOutputRefs", "optionalOutputRefs", "whileExecutingOutputRefs", "inputSetRefs");
    }
  }
  assertComplete(definitions: E): void {
    const di = new Set<E>();
    for (const diagram of list(definitions, "diagrams")) for (const e of containedElements(diagram)) {
      if (["bpmndi", "di", "dc"].includes(e.$type.split(":")[0]!)) di.add(e);
    }
    for (const e of containedElements(definitions)) {
      if (di.has(e)) continue;
      const fields = this.used.get(e);
      if (!fields) fail("unsupported-element", e, `${e.$type} is not consumed by the projection`);
      for (const p of e.$descriptor?.properties ?? []) {
        if (p.isVirtual || fields.has(p.name)) continue;
        const value = e[p.name], children = Array.isArray(value) ? value : [value];
        const child = children.find((facts) => facts?.$type && !di.has(facts));
        if (!child) continue;
        if (p.isReference) throw new IoError("unsupported-element", `${e.$type}.${p.name} is not consumed`, [e.$type === "bpmn:Process" ? "" : e.id ?? ""]);
        // Preserve the historical owner diagnostic for anonymous activity loops.
        if (p.name === "loopCharacteristics" && !child.id) fail("unsupported-element", e, "Activity loops are not exported");
        fail("unsupported-element", child, `${e.$type}.${p.name} is not consumed`);
      }
    }
  }
}
/** Integrity checks shared by parsing and formatted export. No mutations or repairs. */
export function validateSemantics(definitions: E, policy?: BusinessPolicy, descriptorUri?: string): Map<string, E> {
  if (definitions?.$type !== "bpmn:Definitions") throw new IoError("not-bpmn", "Expected moddle bpmn:Definitions");
  const all = containedElements(definitions), byId = new Map<string, E>(), contained = new Set(all);
  for (const e of all) if (e.id) {
    if (byId.has(e.id)) fail("duplicate-id", e, "Duplicate semantic ID");
    byId.set(e.id, e);
  }
  const processes = list(definitions, "rootElements").filter((e) => e.$type === "bpmn:Process");
  const processOf = new Map<E, E>();
  for (const p of processes) for (const e of containedElements(p)) processOf.set(e, p);
  // Collaboration artifacts share the semantic page of its sole participant.
  // Resolve ownership before checking lane references and process-wide orders.
  for (const c of list(definitions, "rootElements").filter((e) => e.$type === "bpmn:Collaboration")) {
    const artifacts = list(c, "artifacts");
    if (!artifacts.length) continue;
    const parts = list(c, "participants");
    const metadata = policy?.classification?.metadata;
    const pair = metadata && referencePair(c, list(definitions, "rootElements"), metadata);
    if (parts.length > 1 && !pair) throw new IoError("multiple-participants", "Ambiguous Collaboration artifact ownership", parts.map((p) => p.id));
    const process = (pair?.participant ?? parts[0])?.processRef;
    if (!processes.includes(process)) fail("unsupported-structure", c, "Artifact pool has no root process");
    if (pair?.companion) {
      const hasDocumentRole = (e: E | undefined): boolean =>
        e?.$type === "bpmn:TextAnnotation" && annotationRole(e.text, policy)?.role === "document";
      for (const artifact of artifacts) {
        if (hasDocumentRole(artifact) || (kind(artifact) === "Association" && (hasDocumentRole(artifact.sourceRef) || hasDocumentRole(artifact.targetRef)))) {
          fail("invalid-semantics", artifact, "Companion documents and links must belong to the main process");
        }
      }
    }
    for (const artifact of artifacts) for (const e of containedElements(artifact)) processOf.set(e, process);
  }
  const orders = new Map<E, Set<number>>();
  for (const e of all) {
    validateIoSpecification(e);
    const values = list(e.extensionElements ?? {}, "values");
    const infos = values.filter((facts) => facts.$type === policy?.exportFacts?.extensionType);
    const unknown = values.find((facts) => {
      // Typed descriptors carry the URI on their registered package, not on ns.
      const uri = facts.$descriptor?.$pkg?.uri ?? facts.$descriptor?.ns?.uri ?? facts.$attrs?.xmlns ?? "";
      return facts.$type === policy?.exportFacts?.extensionType ? uri !== descriptorUri : !!policy?.exportFacts?.namespaceFamily && uri.startsWith(policy.exportFacts.namespaceFamily);
    });
    if (unknown) fail("unknown-semantics-version", e, "Unknown semantic namespace version");
    if (infos.length > 1) fail("invalid-semantics", e, "Duplicate facts element");
    const facts = factsOf(e, policy); if (!facts) continue;
    const k = kind(e), item = artifact(e);
    if (facts.order !== undefined) {
      if (!Number.isSafeInteger(facts.order) || facts.order < 0) fail("invalid-semantics", e, "Order must be a nonnegative integer");
      const p = processOf.get(e);
      if (p) { const used = orders.get(p) ?? new Set<number>(); if (used.has(facts.order)) fail("invalid-semantics", e, "Duplicate semantic order"); used.add(facts.order); orders.set(p, used); }
    }
    if (facts.direction !== undefined && (k !== "DataObjectReference" || !["in", "out"].includes(facts.direction))) fail("invalid-semantics", e, "Invalid direction or owner");
    if (facts.label !== undefined && !["Association", "DataInputAssociation", "DataOutputAssociation"].includes(k)) fail("invalid-semantics", e, "Relation label on wrong owner");
    if (facts.lane !== undefined && (!item || facts.lane.$type !== "bpmn:Lane" || !contained.has(facts.lane) || processOf.get(facts.lane) !== processOf.get(e))) fail("invalid-semantics", e, "Lane reference must belong to this process");
    if (facts.primary !== undefined && (!item || !contained.has(facts.primary) || !["Association", "DataInputAssociation", "DataOutputAssociation"].includes(kind(facts.primary)))) fail("invalid-semantics", e, "Invalid primary association");
    if (facts.process !== undefined && (!["Task", "SubProcess"].includes(k) || !processes.includes(facts.process))) fail("invalid-semantics", e, "Navigation target must be a root Process");
  }
  return byId;
}
const boxOf = (shape: E | undefined, e: E): RefBox => {
  const b = shape?.bounds;
  if (!b) return fail("element-without-di", e, "Element without bounds");
  if (![b.x, b.y, b.width, b.height].every((n) => typeof n === "number" && Number.isFinite(n)) || b.width < 0 || b.height < 0) return fail("invalid-geometry", e, "Invalid bounds");
  return { x: b.x, y: b.y, w: b.width, h: b.height };
};
export function readReferencePages(definitions: BpmnDefinitions, policy?: BusinessPolicy, descriptorUri?: string, drawio = false, options?: ApplicationPresentationOptions): RefPage[] {
  const byId = validateSemantics(definitions, policy, descriptorUri);
  const roots = definitions.rootElements ?? [];
  for (const c of roots) if (c.$type === "bpmn:Collaboration" && c.messageFlows?.length) fail("unsupported-element", c.messageFlows[0], "Message flows are not exported");
  const unsupportedRoot = roots.find((e) => !["bpmn:Process", "bpmn:Collaboration"].includes(e.$type));
  if (unsupportedRoot) {
    // Preserve existing unsupported-reference diagnostics when a supported page
    // refers to an unsupported root's content. Neither reference nor root may
    // reach projection filtering; an independent unsupported page names itself.
    const targets = new Set(containedElements(unsupportedRoot));
    for (const root of roots) if (["bpmn:Process", "bpmn:Collaboration"].includes(root.$type)) for (const e of containedElements(root)) {
      for (const p of e.$descriptor?.properties ?? []) {
        if (!p.isReference || p.isVirtual) continue;
        const value = e[p.name], refs = Array.isArray(value) ? value : [value];
        if (refs.some((ref) => targets.has(ref))) throw new IoError("unsupported-element", "Reference to unsupported root content", [e.$type === "bpmn:Process" ? "" : e.id ?? ""]);
      }
    }
    fail("unsupported-element", unsupportedRoot, "Unsupported root element or page");
  }
  const consumed = new ProjectionConsumption(policy);
  consumed.consume(definitions, "rootElements");
  const processes = roots.filter((e) => e.$type === "bpmn:Process");
  // Classification is a reading of the model, not of the output format: only companion admission is draw.io's.
  const metadata = policy?.classification?.metadata;
  const participants = new Map<E, PoolOwner>();
  const companions = new Set<E>();
  for (const c of roots.filter((e) => e.$type === "bpmn:Collaboration")) {
    const parts = list(c, "participants");
    let part = parts[0];
    let companion: PoolOwner["companion"];
    if (parts.length > 1) {
      const pair = drawio && metadata ? referencePair(c, roots, metadata) : undefined;
      if (!pair?.companion || !metadata) throw new IoError("multiple-participants", "One pool per page", parts.map((p) => p.id));
      part = pair.participant;
      companion = pair.companion;
      const { participant: reference, lane, laneSet } = companion;
      const process = reference.processRef;
      companions.add(process);
      consumed.consume(reference, "processRef");
      consumed.consume(process, "laneSets");
      consumed.consume(laneSet, "lanes");
      consumed.consume(lane);
      if (lane.childLaneSet) {
        consumed.consume(lane, "childLaneSet");
        consumed.consume(lane.childLaneSet);
      }
      consumed.metadata(process, metadata.kindPath);
      consumed.metadata(lane, metadata.kindPath);
    }
    if (!part || !processes.includes(part.processRef)) fail("unsupported-structure", c, "Pool has no root process");
    if (participants.has(part.processRef)) fail("multiple-participants", part, "Process has several pools");
    participants.set(part.processRef, { collaboration: c, participant: part, ...(companion ? { companion } : {}) });
    consumed.consume(c, "participants", "artifacts");
    consumed.consume(part, "processRef");
  }
  if (!processes.length) throw new IoError("no-pages", "No root process");
  const tokens = resolveApplicationTokens(policy, options);
  const typography = {
    ...applicationPresentation(tokens),
    fit: tokens?.appLabelCase !== undefined || tokens?.appLabelWeight !== undefined,
    allowGrouping: groupsApplicationBadges(policy, tokens),
    gatewayLabelWeight: tokens?.gatewayLabelWeight,
  };
  const presentation: RefPresentation = {
    ...(typography.fit ? { appTypography: { bold: typography.bold } } : {}),
    paints: relationPaints(tokens),
  };
  const pages = processes.filter(process => !companions.has(process)).map((process, index) =>
    readPage(definitions, process, index, participants.get(process), byId, consumed, policy, presentation, typography));
  consumed.assertComplete(definitions);
  return pages;
}
function readPage(definitions: E, process: E, index: number, poolOwner: PoolOwner | undefined, byId: Map<string, E>, consumed: ProjectionConsumption, policy: BusinessPolicy | undefined, presentation: RefPresentation, { casing, bold, fit, allowGrouping, gatewayLabelWeight }: ReturnType<typeof applicationPresentation> & { fit: boolean; allowGrouping: boolean; gatewayLabelWeight?: number | undefined }): RefPage {
  const metadata = policy?.classification?.metadata;
  if (metadata) consumed.metadata(process, metadata.kindPath);
  consumed.consume(process, "flowElements", "artifacts", "laneSets");
  consumed.io(process);
  const semantic = [...list(process, "flowElements"), ...list(process, "artifacts"), ...list(process.ioSpecification ?? {}, "dataInputs"), ...list(process.ioSpecification ?? {}, "dataOutputs"), ...list(poolOwner?.collaboration ?? {}, "artifacts")];
  const laneEls = list(process, "laneSets").flatMap((s) => list(s, "lanes"));
  for (const set of list(process, "laneSets")) if (list(set, "lanes").length) consumed.consume(set, "lanes");
  for (const lane of laneEls) if (lane.childLaneSet) fail("unsupported-element", lane, "Nested lanes are not exported");
  for (const e of semantic) {
    const k = kind(e);
    if (!(k in FLOW_TAG) && !["DataObject", "DataObjectReference", "DataInput", "DataOutput", "SequenceFlow", "Association", "TextAnnotation"].includes(k)) fail("unsupported-element", e, `${k} is not exported`);
    if (e.flowElements?.length || e.artifacts?.length || e.laneSets?.length) fail(k === "SubProcess" ? "nested-subprocess" : "unsupported-element", e, "Nested content is not exported");
  }
  const diagram = list(definitions, "diagrams").find((d) => d.plane?.bpmnElement === (poolOwner?.collaboration ?? process) ||
    (!poolOwner?.companion && d.plane?.bpmnElement === process));
  if (!diagram) fail("missing-di", process, "Process without DI");
  const plane = diagram.plane;
  const shapes = new Map<E, E>(), edges = new Map<E, E[]>();
  for (const d of list(plane, "planeElement")) {
    if (!d.bpmnElement || byId.get(d.bpmnElement.id) !== d.bpmnElement) continue; // cached DI of a removed relation supplies no semantic fact
    if (d.$type === "bpmndi:BPMNShape") {
      const e = d.bpmnElement, k = kind(e);
      if (!(k in FLOW_TAG) && !artifact(e) && !["Lane", "Participant"].includes(k)) fail("unsupported-element", e, `${k} is not exported`);
      shapes.set(e, d);
    } else if (d.$type === "bpmndi:BPMNEdge") {
      const e = d.bpmnElement, k = kind(e);
      if (!["SequenceFlow", "Association", "DataInputAssociation", "DataOutputAssociation"].includes(k)) fail("unsupported-element", e, `${k} is not exported`);
      const stored = edges.get(e) ?? [];
      stored.push(d);
      edges.set(e, stored);
    }
  }
  const lanes = laneEls.map((l) => ({ id: l.id, name: l.name ?? "", box: boxOf(shapes.get(l), l) }));
  const reference = poolOwner?.companion;
  const companion = reference && {
    name: reference.participant.name ?? "", pool: boxOf(shapes.get(reference.participant), reference.participant),
    lane: { id: reference.lane.id, name: reference.lane.name ?? "", box: boxOf(shapes.get(reference.lane), reference.lane) },
  };
  const externalLane = metadata ? laneEls.map(lane => consumed.metadata(lane, metadata.kindPath)).indexOf(metadata.external) : -1;
  const laneOf = new Map<E, number>();
  laneEls.forEach((l, i) => list(l, "flowNodeRef").forEach((n) => {
    if (!(kind(n) in FLOW_TAG) || !semantic.includes(n) || laneOf.has(n)) fail("invalid-semantics", l, "Invalid flow-node lane membership");
    laneOf.set(n, i);
  }));
  for (const lane of laneEls) consumed.consume(lane, "flowNodeRef");
  const rank = new Map<E, number>();
  semantic.forEach((e, i) => {
    if (kind(e) !== "DataObject") rank.set(e, consumed.categoryFacts(e)?.order ?? i);
  });
  const nodes = new Map<string, RefNode>(), annotationBoxes = new Map<string, { box: RefBox; text: string }>();
  const drawable = semantic.filter((e) => kind(e) in FLOW_TAG || artifact(e));
  for (const e of drawable) {
    const k = kind(e), facts = consumed.categoryFacts(e), shape = shapes.get(e), box = boxOf(shape, e);
    consumed.consume(e);
    if (metadata) {
      consumed.metadata(e, metadata.actorPath);
      consumed.metadata(e, metadata.kindPath);
    }
    if (k in FLOW_TAG) {
      consumed.consume(e, "incoming", "outgoing");
      for (const [field, endpoint] of [["incoming", "targetRef"], ["outgoing", "sourceRef"]] as const) for (const ref of list(e, field)) {
        if (ref.$type !== "bpmn:SequenceFlow" || !semantic.includes(ref) || ref[endpoint] !== e) fail("invalid-semantics", e, "Flow-node references must agree with contained flows");
      }
      if (ACTIVITIES.has(FLOW_TAG[k]!)) consumed.io(e);
    }
    if (k === "DataObjectReference" && e.dataObjectRef) {
      if (e.dataObjectRef.$type !== "bpmn:DataObject" || !semantic.includes(e.dataObjectRef)) fail("invalid-semantics", e, "Data object declaration must belong to the process");
      consumed.consume(e, "dataObjectRef");
      consumed.consume(e.dataObjectRef);
    }
    if (k === "SubProcess" && shape?.isExpanded) fail("unsupported-element", e, "Expanded subprocess is not exported");
    let label = e.name ?? "", type = FLOW_TAG[k] ?? (k === "DataInput" ? "port-in" : k === "DataOutput" ? "port-out" : "object-in");
    if (k === "TextAnnotation") {
      const t = e.text ?? "";
      const role = annotationRole(t, policy)?.role;
      if (role === "application") { annotationBoxes.set(e.id, { box, text: roleLabel(t, policy, true, casing) }); continue; }
      if (role !== "document") fail("free-annotation", e, "Unrecognised annotation role");
      type = "document"; label = roleLabel(t, policy, true);
    }
    let li = artifact(e) ? laneEls.indexOf(facts?.lane) : laneOf.get(e);
    if (metadata && type === "document" && companion) li = lanes.length;
    else if (metadata && (type === "port-in" || type === "port-out") && li === -1 && externalLane >= 0) li = externalLane;
    if (!metadata && artifact(e) && (li === undefined || li < 0)) fail("missing-semantics", e, "Artifact lane is required");
    let target = facts?.process;
    if (k === "CallActivity" && e.calledElement !== undefined) {
      target = list(definitions, "rootElements").find((p) => p.$type === "bpmn:Process" && p.id === e.calledElement);
      if (!target) fail("invalid-semantics", e, "calledElement must identify a root Process");
    }
    let labelBox = shape?.label?.bounds ? boxOf(shape.label, e) : undefined;
    // A gateway label the look draws in a weight other than the regular one (400) is measured as the drawing measures
    // it (bold from 600, see the renderer's `labelMetrics`). Its BPMNLabel is exported as stored, like an unstyled
    // label, when the text already fits it: wrapped at spaces at the stated width, within the lines of the stated
    // height (at least one line per explicit line, as `fitExternalLabel` counts them), no line wider than the stated
    // width. Otherwise it exports the widened box the drawing fits (see `fitExternalLabel`). A label without a
    // BPMNLabel keeps no label width: draw.io does not wrap it.
    if (gatewayLabelWeight !== undefined && gatewayLabelWeight !== 400 && k.endsWith("Gateway") && label && labelBox && policy?.metrics) {
      const size = Number(policy.presentation?.layout?.labelFontSize ?? 11);
      const lineHeight = size * policy.metrics.lineHeight;
      const measure = (line: string): number => textWidth(line, size, gatewayLabelWeight >= 600, policy);
      const lines = wrapWords(label, labelBox.w, measure);
      const room = Math.max(1, Math.floor(labelBox.h / lineHeight + 1e-9), label.split("\n").length);
      const fits = lines.length <= room && lines.every(line => measure(line) <= labelBox!.w);
      if (!fits) {
        const fitted = fitExternalLabel(label, { x: labelBox.x, y: labelBox.y, width: labelBox.w, height: labelBox.h }, true, measure, lineHeight).bounds;
        if (fitted.width > labelBox.w) labelBox = { x: fitted.x, y: fitted.y, w: fitted.width, h: Math.max(labelBox.h, fitted.height) };
      }
    }
    const n: RefNode = { id: e.id, type, label, box, semanticOrder: rank.get(e)!, ...(k.endsWith("Gateway") ? { subtype: k === "ParallelGateway" ? "AND" : "OR" } : {}), ...(target ? { calledProcess: target.id } : {}), ...(labelBox ? { labelBox } : {}) };
    if (metadata && ITEM_TYPES.has(type) && !laneEls.includes(facts?.lane)) n.configuredItem = true;
    if (li !== undefined && li >= 0) { n.laneIndex = li; n.laneName = (lanes[li] ?? companion?.lane)?.name ?? ""; }
    nodes.set(e.id, n);
  }
  const applicationsByHost = new Map<string, { box: RefBox; text: string }>(), usedAnnotations = new Set<string>();
  const appSources = new Map<string, Set<string>>();
  const relations = semantic.filter((e) => ["SequenceFlow", "Association"].includes(kind(e)));
  const ownerOf = new Map<E, E>();
  for (const e of semantic) if (ACTIVITIES.has(FLOW_TAG[kind(e)]!)) {
    consumed.consume(e, "dataInputAssociations", "dataOutputAssociations");
    for (const a of [...list(e, "dataInputAssociations"), ...list(e, "dataOutputAssociations")]) { relations.push(a); ownerOf.set(a, e); }
  }
  relations.forEach((e, i) => rank.set(e, consumed.categoryFacts(e)?.order ?? i));
  relations.sort((a, b) => rank.get(a)! - rank.get(b)!);
  /** The hidden application link a relation may be: one application annotation attached to an activity. */
  const applicationLink = (a: E): { ann: E; host: E } | undefined => {
    if (kind(a) !== "Association") return undefined;
    const ann: E | undefined = annotationBoxes.has(a.sourceRef?.id) ? a.sourceRef : annotationBoxes.has(a.targetRef?.id) ? a.targetRef : undefined;
    const host: E | undefined = ann === a.sourceRef ? a.targetRef : a.sourceRef;
    return ann && host && nodes.has(host.id) && applicationHost(host, policy) ? { ann, host } : undefined;
  };
  // Grouping several applications on one activity is this profile's admission, so only those links
  // carry strengthened DI checks: a single historical link keeps main's leniency.
  const groupedHosts = new Set<string>(), attached = new Map<string, number>();
  for (const a of relations) {
    const link = applicationLink(a);
    if (!link) continue;
    const count = (attached.get(link.host.id) ?? 0) + 1;
    attached.set(link.host.id, count);
    if (count > 1) groupedHosts.add(link.host.id);
  }
  const connections: RefConnection[] = [];
  for (const a of relations) {
    const k = kind(a), owner = ownerOf.get(a);
    if (k === "Association") for (const endpoint of [a.sourceRef, a.targetRef]) {
      if (endpoint && byId.get(endpoint.id) !== endpoint) fail("invalid-semantics", a, "Association endpoint must be the canonical contained object");
    }
    consumed.consume(a, "sourceRef", "targetRef");
    let s = a.sourceRef, t = a.targetRef;
    let ck: RefConnection["kind"] = k === "SequenceFlow" ? "sequence" : k === "Association" ? "document" : "data";
    if (owner) {
      if (k === "DataInputAssociation") {
        if (!Array.isArray(s) || s.length !== 1 || !semantic.includes(s[0]) || !ITEM_TYPES.has(nodes.get(s[0].id)?.type ?? "")) fail("invalid-semantics", a, "Input association needs one item source");
        if (!t || !["Property", "DataInput"].includes(kind(t)) || !containedElements(owner).includes(t)) fail("invalid-semantics", a, "Input target must be an activity-owned item");
        consumed.consume(t);
        if (kind(t) === "Property") consumed.consume(owner, "properties");
        s = s[0]; t = owner;
      } else {
        if (!t || !semantic.includes(t) || !ITEM_TYPES.has(nodes.get(t.id)?.type ?? "")) fail("invalid-semantics", a, "Output association needs an item target");
        if (s?.length && (s.length !== 1 || !["Property", "DataOutput"].includes(kind(s[0])) || !containedElements(owner).includes(s[0]))) fail("invalid-semantics", a, "Output source must be activity-owned");
        if (s?.length) {
          consumed.consume(s[0]);
          if (kind(s[0]) === "Property") consumed.consume(owner, "properties");
        }
        s = owner;
      }
    }
    if (k === "SequenceFlow") {
      if (!semantic.includes(s) || !semantic.includes(t) || !list(s, "outgoing").includes(a) || !list(t, "incoming").includes(a)) fail("invalid-semantics", a, "Flow endpoints and incoming/outgoing must agree");
    }
    const stored = edges.get(a) ?? [];
    // Strengthened DI checks cover the classes this profile admits; historical diagrams keep main's leniency.
    const configuredStyle = !!metadata && k === "Association";
    const link = applicationLink(a);
    if (configuredStyle && (!link || (allowGrouping && groupedHosts.has(link.host.id))) && stored.some(edge =>
      (edge.sourceElement && edge.sourceElement.bpmnElement !== s) ||
      (edge.targetElement && edge.targetElement.bpmnElement !== t))) {
      fail("invalid-semantics", a, "Stored edge endpoints disagree with the relation");
    }
    if (k === "Association" && (annotationBoxes.has(s?.id) || annotationBoxes.has(t?.id))) {
      const ann = annotationBoxes.has(s?.id) ? s : t, host = ann === s ? t : s;
      if (!host || (metadata && !nodes.has(host.id)) || !applicationHost(host, policy)) fail(UNHOSTED_ANNOTATION, ann, "Application needs an activity");
      if (usedAnnotations.has(ann.id) || (!allowGrouping && appSources.has(host.id))) fail("unsupported-element", a, "Multiple application attachments are not exported");
      if (configuredStyle && allowGrouping && groupedHosts.has(host.id)) {
        if (stored.length > 1) fail("invalid-semantics", a, "Relation has multiple DI edges");
        for (const edge of stored) {
          if (!edge.waypoint || edge.waypoint.length < 2) fail("element-without-di", a, "Relation requires DI with two waypoints");
          for (const p of edge.waypoint) {
            if (![p.x, p.y].every((n) => typeof n === "number" && Number.isFinite(n))) fail("invalid-geometry", a, "Invalid waypoints");
          }
        }
      }
      const group = appSources.get(host.id) ?? new Set<string>();
      group.add(ann.id);
      appSources.set(host.id, group);
      usedAnnotations.add(ann.id);
      continue;
    }
    if (!nodes.has(s?.id) || !nodes.has(t?.id)) fail("missing-endpoint", a, "Relation endpoint is not exported");
    const label = metadata && k === "Association" ? consumed.metadata(a, metadata.labelPath) : undefined;
    if (metadata && k === "Association") {
      const projected = classifyAssociation(a.associationDirection, nodes.get(s.id)!.type, nodes.get(t.id)!.type, {
        source: isExternalLaneEligible(externalLane, laneOf.get(s)),
        target: isExternalLaneEligible(externalLane, laneOf.get(t)),
      });
      if (!projected) fail("unsupported-element", a, "Unsupported directed association endpoints");
      ck = projected;
    }
    if (ck === "document" && nodes.get(s.id)!.type !== "document" && nodes.get(t.id)!.type !== "document") fail("unsupported-element", a, "Association must attach a document");
    if (configuredStyle && stored.length > 1) fail("invalid-semantics", a, "Relation has multiple DI edges");
    const edge = stored.at(-1);
    if (!edge || edge.waypoint?.length < 2 || !edge.waypoint) fail("element-without-di", a, "Relation requires DI with two waypoints");
    const points: RefPoint[] = edge.waypoint.map((p: E) => {
      if (![p.x, p.y].every((n) => typeof n === "number" && Number.isFinite(n))) fail("invalid-geometry", a, "Invalid waypoints");
      return [p.x, p.y] as const;
    });
    connections.push({ id: a.id, source: s.id, target: t.id, kind: ck, label: ck === "sequence" ? a.name ?? "" : label ?? factsOf(a, policy)?.label ?? "", points, semanticOrder: rank.get(a)!,
      ...(configuredStyle ? { configuredStyle } : {}) });
  }
  for (const id of annotationBoxes.keys()) if (!usedAnnotations.has(id)) fail(UNHOSTED_ANNOTATION, byId.get(id)!, "Application is not attached");
  for (const [host, group] of appSources) {
    const n = nodes.get(host)!;
    if (group.size === 1 && !fit) {
      const app = annotationBoxes.get(group.values().next().value!)!;
      n.application = app.text;
      applicationsByHost.set(host, app);
      continue;
    }
    const text = [...annotationBoxes].filter(([id]) => group.has(id)).map(([, app]) => app.text).join("\n");
    const { width: w, height: h, lines } = measureApplication(text, n.box.w, policy!, bold, fit || group.size > 1);
    n.application = lines.join("\n");
    applicationsByHost.set(host, { text: n.application, box: { x: n.box.x + (n.box.w - w) / 2,
      y: n.box.y + n.box.h - policy!.presentation.layout!.appBadge.overlap, w, h } });
  }
  const isFlow = (kind: RefConnection["kind"]) => kind === "sequence" || kind === "trigger";
  connections.sort((a, b) => Number(!isFlow(a.kind)) - Number(!isFlow(b.kind)) || a.semanticOrder - b.semanticOrder);
  for (const e of drawable.filter(artifact)) {
    const n = nodes.get(e.id); if (!n) continue;
    const facts = factsOf(e, policy), incident = connections.filter((c) => c.kind !== "sequence" && (c.source === n.id || c.target === n.id));
    const role = (c: RefConnection): "in" | "out" => c.source === n.id ? "in" : "out";
    const roles = new Set(incident.filter((c) => c.kind === "data").map(role));
    if (kind(e) === "DataObjectReference") {
      const direction = facts?.direction ?? (roles.size === 1 ? [...roles][0] : undefined);
      if (!direction) {
        if (!metadata) fail("missing-semantics", e, "Ambiguous or unlinked item requires direction");
        n.configuredItem = true;
      }
      n.type = direction === "in" ? "object-in" : "object-out";
    }
    const primary = facts?.primary;
    const historicalArtifact = laneEls.includes(facts?.lane) && !n.configuredItem;
    const c = primary ? incident.find((a) => a.id === primary.id) : metadata && !historicalArtifact
      ? incident.find(c => c.kind === (n.type === "document" ? "document" : "data"))
      : incident[0];
    if (primary && !c) fail("invalid-semantics", e, "Primary association must be incident");
    if (c) {
      const host = c.source === n.id ? c.target : c.source;
      if (!ACTIVITIES.has(nodes.get(host)?.type ?? "")) fail("invalid-semantics", e, "Attachment requires an activity");
      if (metadata && n.laneIndex === undefined) {
        const hostLane = nodes.get(host)?.laneIndex;
        if (hostLane !== undefined) n.laneIndex = hostLane;
        const hostLaneName = nodes.get(host)?.laneName;
        if (hostLaneName !== undefined) n.laneName = hostLaneName;
      }
      n.task = host; n.dir = n.type === "document" ? "doc" : role(c);
    } else n.dir = n.type === "document" ? "doc" : ["object-in", "port-in"].includes(n.type) ? "in" : "out";
  }
  const seq = [...nodes.values()].sort((a, b) => a.semanticOrder - b.semanticOrder);
  const flowOrder = seq.filter((n) => FLOW_TYPES.has(n.type)).map((n) => n.id), order: string[] = [];
  for (const host of flowOrder) {
    const docs = seq.filter((n) => n.task === host && n.dir === "doc").map((n) => n.id), half = Math.ceil(docs.length / 2);
    order.push(host, ...docs.slice(0, half).reverse(), ...docs.slice(half), ...seq.filter((n) => n.task === host && n.dir === "in").map((n) => n.id).reverse(), ...seq.filter((n) => n.task === host && n.dir === "out").map((n) => n.id));
  }
  const loose = new Map<number, string[]>();
  for (const n of seq.filter((n) => !FLOW_TYPES.has(n.type) && !n.task)) { const li = n.laneIndex ?? -1; const a = loose.get(li) ?? []; a.push(n.id); loose.set(li, a); }
  for (const a of loose.values()) order.push(...a);
  const boxes = [...lanes.map((l) => l.box), ...seq.map((n) => n.box)];
  const x = boxes.length ? Math.min(...boxes.map((b) => b.x)) : 0, y = boxes.length ? Math.min(...boxes.map((b) => b.y)) : 0;
  const pool = poolOwner ? boxOf(shapes.get(poolOwner.participant), poolOwner.participant) : { x, y, w: boxes.length ? Math.max(...boxes.map((b) => b.x + b.w)) - x : 0, h: boxes.length ? Math.max(...boxes.map((b) => b.y + b.h)) - y : 0 };
  const page: Omit<RefPage, "presentation"> = { processId: process.id, index, name: poolOwner?.participant.name || process.name || `Process ${index + 1}`, pool, lanes, nodes, order, flowOrder, applicationsByHost, connections, ...(companion ? { companion } : {}) };
  // Exporter input only: kept off the enumerable page shape that callers already observe.
  return Object.defineProperty(page, "presentation", { value: presentation, enumerable: false }) as RefPage;
}
