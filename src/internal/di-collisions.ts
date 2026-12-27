import type { Diagnostic } from "../types.js";

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Bounds extends Point {
  readonly width: number;
  readonly height: number;
}

interface Rectangle {
  readonly min: Point;
  readonly max: Point;
}

interface Segment extends Rectangle {
  readonly from: Point;
  readonly delta: Point;
}

interface PlaneElement {
  readonly $type: string;
  readonly bpmnElement?: {
    readonly id?: string;
    readonly name?: string;
    $instanceOf(type: string): boolean;
  };
  readonly label?: { readonly bounds?: Bounds };
  readonly waypoint?: readonly Point[];
}

interface Diagram {
  readonly id?: string;
  readonly plane?: { readonly planeElement?: readonly PlaneElement[] };
}

const MAX_COLLISIONS = 100;
const AXES = ["x", "y"] as const;
const SHAPE_LABEL_TYPES = [
  "bpmn:Event",
  "bpmn:Gateway",
  "bpmn:DataObjectReference",
  "bpmn:DataInput",
  "bpmn:DataOutput",
  "bpmn:DataStoreReference",
];
const EDGE_LABEL_TYPES = ["bpmn:SequenceFlow", "bpmn:MessageFlow"];

function labelRectangle(element: PlaneElement): Rectangle | undefined {
  const owner = element.bpmnElement;
  const bounds = element.label?.bounds;
  if (!bounds || typeof owner?.name !== "string" || !owner.name.trim()) return;

  const types = element.$type === "bpmndi:BPMNShape" ? SHAPE_LABEL_TYPES : EDGE_LABEL_TYPES;
  if (!types.some(type => owner.$instanceOf(type))) return;

  const { x, y, width, height } = bounds;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return;
  const max = { x: x + width, y: y + height };
  if (!Number.isFinite(max.x) || !Number.isFinite(max.y) || max.x <= x || max.y <= y) return;
  return { min: { x, y }, max };
}

function collectSegments(segments: Segment[], waypoints: readonly Point[] = []): void {
  if (waypoints.length < 2 || !waypoints.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) return;
  let from = waypoints[0]!;
  for (let index = 1; index < waypoints.length; index++) {
    const to = waypoints[index]!;
    const delta = { x: to.x - from.x, y: to.y - from.y };
    if (Number.isFinite(delta.x) && Number.isFinite(delta.y) && (delta.x !== 0 || delta.y !== 0)) {
      segments.push({
        from, delta,
        min: { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y) },
        max: { x: Math.max(from.x, to.x), y: Math.max(from.y, to.y) },
      });
    }
    from = to;
  }
}

/** Clip the segment parameter to the open rectangle on each axis. */
function intersects(segment: Segment, { min, max }: Rectangle): boolean {
  // This also checks strict inclusion on constant axes.
  if (segment.max.x <= min.x || segment.min.x >= max.x || segment.max.y <= min.y || segment.min.y >= max.y) return false;

  const { from, delta } = segment;
  let enter = 0;
  let exit = 1;
  for (const axis of AXES) {
    if (delta[axis] === 0) continue;

    const first = (min[axis] - from[axis]) / delta[axis];
    const second = (max[axis] - from[axis]) / delta[axis];
    enter = Math.max(enter, Math.min(first, second));
    exit = Math.min(exit, Math.max(first, second));
  }
  return enter < exit;
}

function pairIntersects(segments: readonly Segment[], rectangles: readonly Rectangle[]): boolean {
  for (const segment of segments) {
    for (const rectangle of rectangles) {
      if (intersects(segment, rectangle)) return true;
    }
  }
  return false;
}

/** Detect collisions in stored DI. A result of 100 records means at least 100 pairs. */
export function detectEdgeLabelCollisions(definitions: { readonly [key: string]: unknown }): Diagnostic[] {
  const diagrams = definitions["diagrams"] as readonly Diagram[] | undefined;
  const collisions: Diagnostic[] = [];
  for (const diagram of diagrams ?? []) {
    const elements = diagram.plane?.planeElement ?? [];
    // Each map keeps semantic IDs in DI order, with all geometry from repeated DI entries.
    const labels = new Map<string, Rectangle[]>();
    for (const element of elements) {
      const id = element.bpmnElement?.id;
      if (typeof id !== "string" || !id.trim()) continue;
      if (element.$type !== "bpmndi:BPMNEdge" && element.$type !== "bpmndi:BPMNShape") continue;
      const rectangle = labelRectangle(element);
      if (!rectangle) continue;
      const rectangles = labels.get(id) ?? [];
      rectangles.push(rectangle);
      labels.set(id, rectangles);
    }
    if (!labels.size) continue;

    const edges = new Map<string, Segment[]>();
    for (const element of elements) {
      if (element.$type !== "bpmndi:BPMNEdge") continue;
      const id = element.bpmnElement?.id;
      if (typeof id !== "string" || !id.trim()) continue;
      const segments = edges.get(id) ?? [];
      collectSegments(segments, element.waypoint);
      if (segments.length) edges.set(id, segments);
    }

    for (const [edgeId, segments] of edges) {
      for (const [labelOwnerId, rectangles] of labels) {
        if (edgeId === labelOwnerId) continue;
        if (!pairIntersects(segments, rectangles)) continue;
        collisions.push({
          code: "edge-label-collision",
          severity: "warning",
          message: `Edge '${edgeId}' intersects the stored label bounds of '${labelOwnerId}'.`,
          ids: [edgeId, labelOwnerId],
          ...(typeof diagram.id === "string" && diagram.id.trim() ? { diagramId: diagram.id } : {}),
        });
        if (collisions.length === MAX_COLLISIONS) return collisions;
      }
    }
  }
  return collisions;
}
