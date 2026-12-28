/**
 * Mixed foreign extension content (lossless-edit gate). Pure: no DOM, no parse, no mutation.
 * The reader merges every text chunk of a generic node into one `$body` and the writer emits
 * that body before the `$children`, so a generic extension element carrying both direct text
 * and child elements loses its interleaving (and may gain whitespace) on save. Report once
 * per affected wrapper owner so the document stays honestly lossy.
 */
import type { Diagnostic } from "../types.js";

export const MIXED_EXTENSION_MESSAGE =
  "Saving BPMN can move extension text before its child elements and change whitespace. Keep the original XML to preserve the order.";

const MAX_RECORDS = 100;
const BPMN_WRAPPER = "bpmn:ExtensionElements";
const DI_WRAPPER = "di:Extension";
const DIAGRAM_TYPE = "bpmndi:BPMNDiagram";

interface DescriptorProperty {
  readonly name?: unknown;
  readonly isAttr?: unknown;
  readonly isVirtual?: unknown;
  readonly isReference?: unknown;
}

interface NodeLike {
  readonly $type?: unknown;
  readonly id?: unknown;
  readonly $body?: unknown;
  readonly $children?: unknown;
  readonly $descriptor?: { readonly isGeneric?: unknown; readonly properties?: unknown } | null;
  readonly [key: string]: unknown;
}

interface Frame {
  readonly node: NodeLike;
  readonly parent: NodeLike | undefined;
  readonly diagramId: string | undefined;
  readonly owner: NodeLike | undefined;
  readonly ownerIsDi: boolean;
  readonly inValues: boolean;
}

const isNode = (value: unknown): value is NodeLike => !!value && typeof value === "object" && !Array.isArray(value);
const nonBlank = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined);
const isGeneric = (node: NodeLike): boolean => node.$descriptor?.isGeneric === true;

/** Diagnostics for generic extension nodes mixing direct text with child elements, in traversal order. */
export function detectMixedExtensionContent(root: unknown): Diagnostic[] {
  if (!isNode(root)) return [];
  const records: Diagnostic[] = [];
  const emitted = new Set<NodeLike>();
  const visited = new Set<NodeLike>();
  const stack: Frame[] = [{ node: root, parent: undefined, diagramId: undefined, owner: undefined, ownerIsDi: false, inValues: false }];
  while (stack.length > 0) {
    const frame = stack.pop() as Frame;
    const node = frame.node;
    if (visited.has(node)) continue;
    visited.add(node);
    if (
      frame.inValues &&
      isGeneric(node) &&
      typeof node.$body === "string" &&
      node.$body.trim() !== "" &&
      Array.isArray(node.$children) &&
      node.$children.length > 0
    ) {
      const owner = frame.owner ?? node;
      if (!emitted.has(owner)) {
        emitted.add(owner);
        const ownerId = nonBlank(owner.id);
        const diagramId = frame.ownerIsDi ? nonBlank(frame.diagramId) : undefined;
        records.push({
          code: "mixed-extension-content",
          severity: "warning",
          destructive: true,
          message: MIXED_EXTENSION_MESSAGE,
          ...(ownerId ? { ids: [ownerId] } : {}),
          ...(diagramId ? { diagramId } : {}),
        });
        if (records.length === MAX_RECORDS) return records;
      }
    }
    const diagramId = node.$type === DIAGRAM_TYPE ? (nonBlank(node.id) ?? frame.diagramId) : frame.diagramId;
    const children: Frame[] = [];
    const push = (value: unknown, owner: NodeLike | undefined, ownerIsDi: boolean, inValues: boolean): void => {
      if (isNode(value)) children.push({ node: value, parent: node, diagramId, owner, ownerIsDi, inValues });
    };
    if (isGeneric(node)) {
      // Opaque extension elements have no property descriptors for their children.
      for (const child of Array.isArray(node.$children) ? node.$children : []) push(child, frame.owner, frame.ownerIsDi, frame.inValues);
    } else if (Array.isArray(node.$descriptor?.properties)) {
      const isWrapper = node.$type === BPMN_WRAPPER || node.$type === DI_WRAPPER;
      for (const property of node.$descriptor.properties as DescriptorProperty[]) {
        if (!property || typeof property.name !== "string" || property.isAttr || property.isVirtual || property.isReference) continue;
        const entersValues = isWrapper && property.name === "values";
        const owner = entersValues ? (frame.parent ?? node) : frame.inValues ? frame.owner : undefined;
        const ownerIsDi = entersValues ? node.$type === DI_WRAPPER : frame.ownerIsDi;
        const inValues = entersValues ? true : frame.inValues;
        const value = node[property.name];
        if (Array.isArray(value)) for (const item of value) push(item, owner, ownerIsDi, inValues);
        else push(value, owner, ownerIsDi, inValues);
      }
    }
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i] as Frame);
  }
  return records;
}
