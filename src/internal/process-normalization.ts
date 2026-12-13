import { annotationRole, type BusinessPolicy } from "./business-policy.js";

const BPMN = "http://www.omg.org/spec/BPMN/20100524/MODEL";
const DI = "http://www.omg.org/spec/BPMN/20100524/DI";
const DC = "http://www.omg.org/spec/DD/20100524/DC";
const id = (el: Element): string => el.getAttribute("id") ?? "";
const children = (el: Element, tag: string): Element[] =>
  [...el.children].filter(child => child.namespaceURI === BPMN && child.localName === tag);

export function metadataText(el: Element, path: readonly string[]): string | undefined {
  for (const documentation of [...el.children].filter(child => child.localName === "documentation")) {
    let value: unknown;
    try {
      value = JSON.parse(documentation.textContent ?? "");
    } catch {
      continue;
    }
    for (const key of path) {
      value = value && typeof value === "object" && Object.hasOwn(value, key)
        ? (value as Record<string, unknown>)[key] : undefined;
    }
    if (typeof value === "string") return value;
  }
}

/** Prepare flat collaborations before the diagram importer or layout projection reads them. */
export function normalizeProcessDocument(doc: Document, policy?: BusinessPolicy): boolean {
  const metadata = policy?.classification.metadata;
  const config = metadata?.normalization;
  const root = doc.documentElement;
  if (!metadata || !config || root.namespaceURI !== BPMN) return false;
  const processes = new Map(children(root, "process").map(process => [id(process), process]));
  const collaborations = children(root, "collaboration");
  const ids = new Set([...doc.querySelectorAll("[id]")].map(id));
  let changed = false;

  const create = (context: Element, tag: string, base?: string): Element => {
    const element = doc.createElementNS(context.namespaceURI, context.prefix ? context.prefix + ":" + tag : tag);
    if (base !== undefined) {
      const normalized = base.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
      const stem = /^[a-zA-Z]/.test(normalized) ? normalized : tag + "_" + normalized;
      let value = stem;
      for (let suffix = 2; ids.has(value); suffix++) value = stem + "_" + suffix;
      ids.add(value);
      element.setAttribute("id", value);
    }
    return element;
  };
  const mark = (element: Element, path: readonly string[], value: string): void => {
    const documentation = create(element, "documentation");
    documentation.textContent = JSON.stringify(path.reduceRight<unknown>((nested, key) => ({ [key]: nested }), value));
    element.prepend(documentation);
    changed = true;
  };

  for (const collaboration of collaborations) {
    const participants = children(collaboration, "participant");
    const main = participants.filter(pool => {
      const process = processes.get(pool.getAttribute("processRef") ?? "");
      return process && metadataText(process, metadata.kindPath) !== metadata.reference;
    });
    if (main.length !== 1) continue;
    const [pool] = main as [Element];
    const process = processes.get(pool.getAttribute("processRef") ?? "")!;
    const sets = children(process, "laneSet");
    const lanes = sets.flatMap(set => children(set, "lane"));
    if (lanes.some(lane => children(lane, "childLaneSet").some(set => children(set, "lane").length))) continue;
    const planes = [...doc.getElementsByTagNameNS(DI, "BPMNPlane")]
      .filter(plane => plane.getAttribute("bpmnElement") === id(collaboration));
    const processIds = new Set([...process.getElementsByTagNameNS(BPMN, "*")].map(id).filter(Boolean));

    const ensureShape = (element: Element, owner: Element): void => {
      for (const plane of planes) {
        const shapes = [...plane.getElementsByTagNameNS(DI, "BPMNShape")];
        if (shapes.some(shape => shape.getAttribute("bpmnElement") === id(element))) continue;
        const ownerShape = shapes.find(shape => shape.getAttribute("bpmnElement") === id(owner));
        const bounds = ownerShape?.getElementsByTagNameNS(DC, "Bounds")[0];
        if (!bounds) continue;
        // The layout replaces these initial bounds in its normal DI command.
        const shape = create(plane, "BPMNShape", id(element) + "_di");
        shape.setAttribute("bpmnElement", id(element));
        shape.setAttribute("isHorizontal", "true");
        shape.append(bounds.cloneNode(true));
        plane.append(shape);
        changed = true;
      }
    };

    let external = lanes.find(lane => metadataText(lane, metadata.kindPath) === metadata.external);
    const calls = children(process, "callActivity").filter(call => config.externalCalls === "all" ||
      metadataText(call, metadata.kindPath) === metadata.external);
    const hasPorts = children(process, "ioSpecification").some(io =>
      children(io, "dataInput").length || children(io, "dataOutput").length);
    if (!external && (calls.length || hasPorts)) {
      let set = sets[0];
      if (!set) {
        set = create(process, "laneSet", id(process) + "_lanes");
        const firstFlow = [...process.children].find(el => ![
          "documentation", "extensionElements", "auditing", "monitoring", "property", "ioSpecification",
        ].includes(el.localName));
        process.insertBefore(set, firstFlow ?? null);
      }
      external = create(set, "lane", config.externalLaneName);
      external.setAttribute("name", config.externalLaneName);
      mark(external, metadata.kindPath, metadata.external);
      set.insertBefore(external, children(set, "lane")[0] ?? null);
    }
    if (external) {
      const firstSet = sets[0] ?? external.parentElement!;
      const first = children(firstSet, "lane")[0];
      if (first !== external) {
        firstSet.insertBefore(external, first ?? null);
        changed = true;
      }
      for (const call of calls) {
        const refs = lanes.filter(lane => lane !== external).flatMap(lane => children(lane, "flowNodeRef"))
          .filter(ref => ref.textContent?.trim() === id(call));
        if (refs.length && metadataText(call, metadata.actorPath) === undefined) {
          const actor = refs[0]?.parentElement;
          if (actor) mark(call, metadata.actorPath, actor.getAttribute("name") || id(actor));
        }
        const existing = children(external, "flowNodeRef").find(ref => ref.textContent?.trim() === id(call));
        if (!existing) {
          const ref = refs.shift() ?? create(external, "flowNodeRef");
          ref.textContent = id(call);
          external.insertBefore(ref, children(external, "childLaneSet")[0] ?? null);
          changed = true;
        }
        // ID-bearing references can be encountered in externally authored XML.
        for (const ref of refs) {
          if (id(ref)) external.insertBefore(ref, children(external, "childLaneSet")[0] ?? null);
          else ref.remove();
          changed = true;
        }
      }
      for (const ref of children(external, "flowNodeRef")) {
        const node = [...process.children].find(el => id(el) === ref.textContent?.trim());
        if (!node || node.localName === "callActivity") continue;
        const actor = metadataText(node, metadata.actorPath);
        const owner = lanes.find(lane => lane !== external && (id(lane) === actor || lane.getAttribute("name") === actor));
        if (owner) {
          owner.insertBefore(ref, children(owner, "childLaneSet")[0] ?? null);
          changed = true;
        }
      }
      ensureShape(external, pool);
    }

    const hasReferenceRole = (annotation: Element): boolean =>
      annotationRole(children(annotation, "text")[0]?.textContent ?? "", policy)?.role === "document";
    for (const annotation of children(collaboration, "textAnnotation").filter(hasReferenceRole)) {
      const links = children(collaboration, "association").filter(link =>
        link.getAttribute("sourceRef") === id(annotation) || link.getAttribute("targetRef") === id(annotation));
      if (!links.length || !links.every(link =>
        processIds.has(link.getAttribute("sourceRef") ?? "") || processIds.has(link.getAttribute("targetRef") ?? ""))) continue;
      process.append(annotation, ...links);
      changed = true;
    }
    const hasDocuments = children(process, "textAnnotation").some(hasReferenceRole);
    if (participants.length === 1 && hasDocuments) {
      const claimed = new Set(collaborations.flatMap(collab => children(collab, "participant").map(p => p.getAttribute("processRef"))));
      const available = collaborations.length === 1 ? [...processes.values()].filter(candidate =>
        !claimed.has(id(candidate)) && metadataText(candidate, metadata.kindPath) === metadata.reference &&
        !["true", "1"].includes(candidate.getAttribute("isExecutable")?.trim() ?? "") &&
        [...candidate.children].every(el => ["documentation", "extensionElements", "laneSet"].includes(el.localName)) &&
        children(candidate, "laneSet").length <= 1 &&
        children(candidate, "laneSet").every(set => children(set, "lane").length <= 1 &&
          children(set, "lane").every(lane => !children(lane, "flowNodeRef").length &&
            !children(lane, "childLaneSet").some(nested => children(nested, "lane").length)))) : [];
      const reference = available.length === 1 ? available[0]! : create(process, "process", id(process) + "_reference_process");
      if (!reference.parentElement) {
        reference.setAttribute("isExecutable", "false");
        mark(reference, metadata.kindPath, metadata.reference);
        root.insertBefore(reference, process.nextSibling);
      }
      let [set] = children(reference, "laneSet");
      if (!set) {
        set = create(reference, "laneSet", id(process) + "_reference_lanes");
        reference.append(set);
      }
      let [lane] = children(set, "lane");
      if (!lane) {
        lane = create(set, "lane", id(process) + "_reference_lane");
        lane.setAttribute("name", config.referenceLaneName);
        set.append(lane);
      }
      if (metadataText(lane, metadata.kindPath) !== metadata.reference) mark(lane, metadata.kindPath, metadata.reference);
      const companion = create(pool, "participant", id(process) + "_reference_pool");
      companion.setAttribute("name", config.referenceParticipantName);
      companion.setAttribute("processRef", id(reference));
      collaboration.insertBefore(companion, pool.nextSibling);
      changed = true;
    }
    for (const companion of children(collaboration, "participant")) {
      const ref = children(root, "process").find(candidate => id(candidate) === companion.getAttribute("processRef"));
      if (!ref || metadataText(ref, metadata.kindPath) !== metadata.reference) continue;
      const [lane] = children(ref, "laneSet").flatMap(set => children(set, "lane"));
      if (!lane || metadataText(lane, metadata.kindPath) !== metadata.reference) continue;
      ensureShape(companion, pool);
      ensureShape(lane, companion);
    }
  }
  return changed;
}
