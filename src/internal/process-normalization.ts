import { annotationRole, type BusinessPolicy } from "./business-policy.js";

const BPMN = "http://www.omg.org/spec/BPMN/20100524/MODEL";
const DI = "http://www.omg.org/spec/BPMN/20100524/DI";
const DD = "http://www.omg.org/spec/DD/20100524/DI";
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

function hasNestedLanes(container: Element, nested = false): boolean {
  return children(container, "laneSet").some(set => children(set, "lane").some(lane =>
    nested || children(lane, "childLaneSet").some(child => children(child, "lane").length))) ||
    ["subProcess", "transaction", "adHocSubProcess"].some(tag =>
      children(container, tag).some(sub => hasNestedLanes(sub, true)));
}

function isEmptyReference(process: Element): boolean {
  const sets = children(process, "laneSet");
  return !["true", "1"].includes(process.getAttribute("isExecutable")?.trim() ?? "") &&
    [...process.children].every(el => ["documentation", "extensionElements", "laneSet"].includes(el.localName)) &&
    sets.length <= 1 && sets.every(set => {
      const lanes = children(set, "lane");
      return lanes.length <= 1 && lanes.every(lane => !children(lane, "flowNodeRef").length && !hasNestedLanes(process));
    });
}

export function diagramCollaboration(doc: Document, diagramId?: string): string | undefined {
  const diagrams = [...doc.getElementsByTagNameNS(DI, "BPMNDiagram")];
  const diagram = diagramId === undefined ? diagrams[0] : diagrams.find(el => id(el) === diagramId);
  const owner = diagram?.getElementsByTagNameNS(DI, "BPMNPlane")[0]?.getAttribute("bpmnElement");
  return children(doc.documentElement, "collaboration").find(el => id(el) === owner)?.getAttribute("id") ?? undefined;
}

/** Prepare flat collaborations before the diagram importer or layout projection reads them. */
export function normalizeProcessDocument(doc: Document, policy?: BusinessPolicy, collaborationId?: string, movedArtifacts?: Element[], diagramId?: string): boolean {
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

  const diagramPlanes = [...doc.getElementsByTagNameNS(DI, "BPMNPlane")];
  // Placeholder DI belongs to the diagram that is displayed; the other planes keep their own
  // layout and would otherwise be left with shapes stacked on the pool bounds.
  const diagrams = [...doc.getElementsByTagNameNS(DI, "BPMNDiagram")];
  const shown = diagramId === undefined ? diagrams[0] : diagrams.find(diagram => id(diagram) === diagramId);
  const shownPlanes = shown ? [...shown.getElementsByTagNameNS(DI, "BPMNPlane")]
    : diagrams.length ? [] : diagramPlanes;
  const owners = new Map<string, number>();
  for (const collaboration of collaborations) for (const participant of children(collaboration, "participant")) {
    const ref = participant.getAttribute("processRef") ?? "";
    owners.set(ref, (owners.get(ref) ?? 0) + 1);
  }

  for (const plane of diagramPlanes) {
    const ref = plane.getAttribute("bpmnElement") ?? "";
    if (processes.has(ref)) owners.set(ref, (owners.get(ref) ?? 0) + 1);
  }

  for (const collaboration of collaborations) {
    if (collaborationId !== undefined && id(collaboration) !== collaborationId) continue;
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
    if (hasNestedLanes(process) || owners.get(id(process)) !== 1) continue;
    const planes = shownPlanes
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

    let [external, ...duplicates] = lanes.filter(lane => metadataText(lane, metadata.kindPath) === metadata.external);
    for (const lane of duplicates) {
      for (const documentation of children(lane, "documentation")) {
        let value;
        try {
          value = JSON.parse(documentation.textContent ?? "");
        } catch {
          continue;
        }
        let parent = value;
        for (const key of metadata.kindPath.slice(0, -1)) {
          parent = parent && typeof parent === "object" && Object.hasOwn(parent, key) ? parent[key] : undefined;
        }
        const key = metadata.kindPath.at(-1)!;
        if (parent && typeof parent === "object" && Object.hasOwn(parent, key) && parent[key] === metadata.external) {
          delete parent[key];
          documentation.textContent = JSON.stringify(value);
          changed = true;
        }
      }
    }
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
    const referencesOf = (owner: Element): Element[] => children(owner, "textAnnotation").filter(hasReferenceRole);
    // A document and its link do not have to share an owner: a process-owned link can end on a
    // collaboration-owned document and the other way round. Resolve the incident links of both
    // owners before moving anything, so a document whose only link sits in the process still joins
    // it, and move every artifact once.
    const joined = (link: Element): boolean =>
      processIds.has(link.getAttribute("sourceRef") ?? "") || processIds.has(link.getAttribute("targetRef") ?? "");
    const incident = (annotation: Element): Element[] => [...children(collaboration, "association"), ...children(process, "association")]
      .filter(link => link.getAttribute("sourceRef") === id(annotation) || link.getAttribute("targetRef") === id(annotation));
    const moved = new Set<Element>();
    for (const annotation of referencesOf(collaboration)) {
      const links = incident(annotation);
      if (!links.length || !links.every(joined)) continue;
      const stray = links.filter(link => link.parentElement === collaboration);
      process.append(annotation, ...stray);
      for (const artifact of [annotation, ...stray]) moved.add(artifact);
      changed = true;
    }
    const documentIds = new Set([...referencesOf(process), ...referencesOf(collaboration)].map(id));
    for (const link of children(collaboration, "association")) {
      const ends = [link.getAttribute("sourceRef") ?? "", link.getAttribute("targetRef") ?? ""];
      if (!ends.some(end => documentIds.has(end)) || !ends.some(end => processIds.has(end))) continue;
      process.append(link);
      moved.add(link);
      changed = true;
    }
    // Companion eligibility follows the documents the process holds once both owners are reconciled.
    const documents = referencesOf(process);
    for (const artifact of moved) movedArtifacts?.push(artifact);
    const activities = new Set([...process.getElementsByTagNameNS(BPMN, "*")]
      .filter(element => ["task", "callActivity", "subProcess", "transaction", "adHocSubProcess"].includes(element.localName) ||
        element.localName.endsWith("Task")).map(id));
    // Index the displayed plane's DI elements and shape bounds once so edge endpoints and
    // endpoint-free waypoints can be reconciled against the canonical semantic direction even when
    // the semantic link was normalized in another depiction.
    const shownDiRefs = new Map(shownPlanes.map(plane => [plane, new Map(
      [...plane.getElementsByTagNameNS(DI, "*")].flatMap(el => {
        const elId = id(el);
        const ref = el.getAttribute("bpmnElement");
        return elId && ref ? [[elId, ref] as const] : [];
      }),
    )]));
    type Rect = { x: number; y: number; w: number; h: number };
    const pointDistanceToBox = (px: number, py: number, box: Rect): number => {
      const dx = Math.max(box.x - px, 0, px - (box.x + box.w));
      const dy = Math.max(box.y - py, 0, py - (box.y + box.h));
      return Math.hypot(dx, dy);
    };
    type Point = { x: number; y: number };
    type Side = "top" | "bottom" | "left" | "right";
    type Docking = { src: Side; tgt: Side };
    /**
     * The docking a profile lays a reserved document out with: the band sits under the activity, so
     * the document docks on its top edge and the activity on its bottom edge.
     */
    const verticalDocking: Docking = { src: "top", tgt: "bottom" };
    /**
     * Docking edges of a document link: the side of the document and the side of the activity that
     * face each other, read from the relative placement of the two shapes as the layout writes it.
     * Shapes stacked on the same bounds leave no side to dock on.
     */
    const dockingSides = (src: Rect, tgt: Rect): Docking | undefined => {
      if (src.x === tgt.x && src.y === tgt.y && src.w === tgt.w && src.h === tgt.h) return undefined;
      const overlapX = Math.min(src.x + src.w, tgt.x + tgt.w) - Math.max(src.x, tgt.x);
      const overlapY = Math.min(src.y + src.h, tgt.y + tgt.h) - Math.max(src.y, tgt.y);
      if (overlapX <= 0 && overlapY <= 0) return undefined;
      if (overlapX >= overlapY) return src.y <= tgt.y ? { src: "bottom", tgt: "top" } : { src: "top", tgt: "bottom" };
      return src.x <= tgt.x ? { src: "right", tgt: "left" } : { src: "left", tgt: "right" };
    };
    const sideAlong = (box: Rect, side: Side, along: number): Point => ({
      x: side === "left" ? box.x : side === "right" ? box.x + box.w : box.x + along,
      y: side === "top" ? box.y : side === "bottom" ? box.y + box.h : box.y + along,
    });
    const sideLength = (box: Rect, side: Side): number =>
      side === "top" || side === "bottom" ? box.w : box.h;
    const docksOn = (point: Point, box: Rect, side: Side): boolean => {
      const tolerance = 1;
      const corner = sideAlong(box, side, 0);
      const flush = side === "top" || side === "bottom"
        ? Math.abs(point.y - corner.y) : Math.abs(point.x - corner.x);
      const along = side === "top" || side === "bottom" ? point.x - corner.x : point.y - corner.y;
      return flush <= tolerance && along >= -tolerance && along <= sideLength(box, side) + tolerance;
    };
    /** Direction that the configured docking edges give a route whose endpoint distances tie. */
    const dockingDirection = (first: Point, last: Point, src: Rect, tgt: Rect): "reversed" | "canonical" | undefined => {
      const sides = dockingSides(src, tgt);
      if (!sides) return undefined;
      const canonical = docksOn(first, src, sides.src) && docksOn(last, tgt, sides.tgt);
      const reversed = docksOn(first, tgt, sides.tgt) && docksOn(last, src, sides.src);
      return canonical === reversed ? undefined : reversed ? "reversed" : "canonical";
    };
    /**
     * Route of a document link anchored on the configured docking edges: the middle of the document's
     * docking edge to the activity's docking edge at the configured attachment inset. Shapes that
     * share their bounds fall back to the vertical docking the profile lays documents out with.
     */
    const dockedRoute = (src: Rect, tgt: Rect): Point[] => {
      const sides = dockingSides(src, tgt) ?? verticalDocking;
      const inset = policy?.presentation?.layout?.reservedBands?.attachmentInset ?? 8;
      return [
        sideAlong(src, sides.src, Math.trunc(sideLength(src, sides.src) / 2)),
        sideAlong(tgt, sides.tgt, Math.min(sideLength(tgt, sides.tgt), inset)),
      ];
    };
    const shownShapeBounds = new Map(shownPlanes.map(plane => {
      const boundsByRef = new Map<string, Rect>();
      for (const shape of [...plane.getElementsByTagNameNS(DI, "BPMNShape")]) {
        const ref = shape.getAttribute("bpmnElement");
        if (!ref || boundsByRef.has(ref)) continue;
        const bounds = shape.getElementsByTagNameNS(DC, "Bounds")[0];
        if (!bounds) continue;
        const x = Number(bounds.getAttribute("x"));
        const y = Number(bounds.getAttribute("y"));
        const w = Number(bounds.getAttribute("width"));
        const h = Number(bounds.getAttribute("height"));
        if ([x, y, w, h].every(Number.isFinite)) boundsByRef.set(ref, { x, y, w, h });
      }
      return [plane, boundsByRef] as const;
    }));
    for (const link of children(process, "association")) {
      if (link.getAttribute("associationDirection") !== "One") continue;
      const source = link.getAttribute("sourceRef") ?? "";
      const target = link.getAttribute("targetRef") ?? "";
      const semanticReversed = documentIds.has(target) && activities.has(source);
      if (!semanticReversed && !(documentIds.has(source) && activities.has(target))) continue;
      const [canonicalSource, canonicalTarget] = semanticReversed ? [target, source] : [source, target];
      if (semanticReversed) {
        link.setAttribute("sourceRef", canonicalSource);
        link.setAttribute("targetRef", canonicalTarget);
        changed = true;
      }
      // Only the plane of the diagram being displayed is written: another depiction keeps its own
      // route and is reconciled independently when that diagram is opened.
      for (const plane of shownPlanes) {
        const diRefs = shownDiRefs.get(plane)!;
        const boundsByRef = shownShapeBounds.get(plane)!;
        for (const edge of [...plane.getElementsByTagNameNS(DI, "BPMNEdge")]) {
          if (edge.getAttribute("bpmnElement") !== id(link)) continue;
          const sourceDi = edge.getAttribute("sourceElement");
          const targetDi = edge.getAttribute("targetElement");
          const hasEnds = sourceDi !== null || targetDi !== null;
          const waypoints = [...edge.getElementsByTagNameNS(DD, "waypoint")];
          const diReversed = hasEnds &&
            (sourceDi === null || diRefs.get(sourceDi) === canonicalTarget) &&
            (targetDi === null || diRefs.get(targetDi) === canonicalSource);
          let waypointsReversed = false;
          let waypointsCanonical = false;
          let tied = false;
          let first: Point | undefined;
          let last: Point | undefined;
          let srcBox: Rect | undefined;
          let tgtBox: Rect | undefined;
          if (!hasEnds && waypoints.length >= 2) {
            srcBox = boundsByRef.get(canonicalSource);
            tgtBox = boundsByRef.get(canonicalTarget);
            if (srcBox && tgtBox) {
              const p0 = waypoints[0]!;
              const p1 = waypoints.at(-1)!;
              const start = { x: Number(p0.getAttribute("x")), y: Number(p0.getAttribute("y")) };
              const end = { x: Number(p1.getAttribute("x")), y: Number(p1.getAttribute("y")) };
              if ([start.x, start.y, end.x, end.y].every(Number.isFinite)) {
                first = start;
                last = end;
                const d0Src = pointDistanceToBox(start.x, start.y, srcBox);
                const d0Tgt = pointDistanceToBox(start.x, start.y, tgtBox);
                const d1Src = pointDistanceToBox(end.x, end.y, srcBox);
                const d1Tgt = pointDistanceToBox(end.x, end.y, tgtBox);
                waypointsReversed = d0Tgt <= d0Src && d1Src <= d1Tgt && (d0Tgt < d0Src || d1Src < d1Tgt);
                waypointsCanonical = d0Src <= d0Tgt && d1Tgt <= d1Src && (d0Src < d0Tgt || d1Tgt < d1Src);
                tied = d0Src === d0Tgt && d1Src === d1Tgt;
              }
            }
          }
          // Overlapping shapes make both endpoint distances agree. The configured docking edges of
          // the two shapes decide the direction; a route that leaves no edge to dock on is rerouted
          // from those edges, which depends on the bounds only and therefore stays idempotent. The
          // reroute is planned before the semantic fallback so that a link that also needs its
          // direction repaired reaches the final route in one pass instead of reversing first.
          const docking = tied && first && last && srcBox && tgtBox ? dockingDirection(first, last, srcBox, tgtBox) : undefined;
          const ambiguousRoute = tied && !!srcBox && !!tgtBox ? dockedRoute(srcBox, tgtBox) : undefined;
          const preference = !hasEnds && waypoints.length >= 2
            ? waypointsReversed ? "reversed" : waypointsCanonical ? "canonical"
              : docking ?? (semanticReversed && ambiguousRoute === undefined ? "reversed" : undefined)
            : undefined;
          const reroute = preference === undefined && ambiguousRoute !== undefined;
          if (!diReversed && preference !== "reversed" && !reroute) continue;
          if (reroute) {
            const points = ambiguousRoute!;
            const same = waypoints.length === points.length && points.every((point, i) =>
              Number(waypoints[i]!.getAttribute("x")) === point.x && Number(waypoints[i]!.getAttribute("y")) === point.y);
            if (!same) {
              const template = waypoints[0]!;
              const after = waypoints.at(-1)!.nextSibling ?? null;
              for (const waypoint of waypoints) waypoint.remove();
              for (const point of points) {
                const waypoint = template.cloneNode(false) as Element;
                waypoint.setAttribute("x", String(point.x));
                waypoint.setAttribute("y", String(point.y));
                edge.insertBefore(waypoint, after);
              }
              changed = true;
            }
            continue;
          }
          if (hasEnds) {
            if (targetDi === null) edge.removeAttribute("sourceElement");
            else edge.setAttribute("sourceElement", targetDi);
            if (sourceDi === null) edge.removeAttribute("targetElement");
            else edge.setAttribute("targetElement", sourceDi);
          }
          const after = waypoints.at(-1)?.nextSibling ?? null;
          for (const waypoint of waypoints.reverse()) edge.insertBefore(waypoint, after);
          changed = true;
        }
      }
    }

    if (participants.length > 2) continue;
    let companion = participants.find(participant => participant !== pool);
    let reference = companion && processes.get(companion.getAttribute("processRef") ?? "");
    if (companion) {
      if (!reference || metadataText(reference, metadata.kindPath) !== metadata.reference ||
          !isEmptyReference(reference) || owners.get(id(reference)) !== 1) continue;
    } else {
      if (!documents.length) continue;
      const available = collaborations.length === 1 ? [...processes.values()].filter(candidate =>
        !owners.has(id(candidate)) && metadataText(candidate, metadata.kindPath) === metadata.reference &&
        isEmptyReference(candidate)) : [];
      reference = available.length === 1 ? available[0]! : create(process, "process", id(process) + "_reference_process");
      if (!reference.parentElement) {
        reference.setAttribute("isExecutable", "false");
        mark(reference, metadata.kindPath, metadata.reference);
        root.insertBefore(reference, process.nextSibling);
      }
      companion = create(pool, "participant", id(process) + "_reference_pool");
      companion.setAttribute("name", config.referenceParticipantName);
      companion.setAttribute("processRef", id(reference));
    }
    if (pool.nextElementSibling !== companion) {
      collaboration.insertBefore(companion, pool.nextSibling);
      changed = true;
    }
    if (!reference) continue;
    let [set] = children(reference, "laneSet");
    if (!set) {
      set = create(reference, "laneSet", id(process) + "_reference_lanes");
      reference.append(set);
      changed = true;
    }
    let [lane] = children(set, "lane");
    if (!lane) {
      lane = create(set, "lane", id(process) + "_reference_lane");
      lane.setAttribute("name", config.referenceLaneName);
      set.append(lane);
      changed = true;
    }
    if (metadataText(lane, metadata.kindPath) !== metadata.reference) mark(lane, metadata.kindPath, metadata.reference);
    ensureShape(companion, pool);
    ensureShape(lane, companion);
  }
  return changed;
}
