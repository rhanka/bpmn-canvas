/**
 * Direct moddle exports run in Node and browsers; legacy graph import/projection codecs use a DOM.
 * A conversion either keeps what it declares in `fidelity` or refuses with a typed `IoError`.
 */
import { decodeDrawio } from "./drawio-decode.js";
import { encodeDrawio } from "./drawio-encode.js";
import { IoError } from "./errors.js";
import type { FidelityNotice, IoOptions } from "./errors.js";
import { BpmnModdle } from "bpmn-moddle";
import type { BpmnDefinitions, Diagnostic, ModdleElement } from "../types.js";
import { detectMixedExtensionContent } from "../internal/mixed-content.js";
import { containedElements, markLexicalExecutable, readReferencePages, validateSemantics } from "./reference-model.js";
import { referenceDrawio } from "./reference-drawio.js";
import { referenceSparx } from "./reference-sparx.js";
import { graphBpmn } from "./build.js";
import { bpmnGraph } from "./project.js";
import { BPMNDI_NS, nativeBpmnDocument, parseDiagramXml, validateNativeBpmn } from "./xml.js";

export type ExportFormat = "bpmn" | "drawio" | "sparx";

export interface DiagramFile {
  readonly xml: string;
  readonly filename: string;
  readonly mimeType: string;
  readonly fidelity: readonly FidelityNotice[];
}

function freeze<T>(value: T): T {
  if (value && typeof value === "object") { for (const v of Object.values(value)) freeze(v); Object.freeze(value); }
  return value;
}
/** Public moddle operations, independent of the upstream package's untyped declarations. */
export interface ModdleModel {
  create<T extends ModdleElement = ModdleElement>(type: string, attributes?: Record<string, unknown>): T;
  fromXML(xml: string, options?: { lax?: boolean }): Promise<ParsedDefinitions>;
  toXML(element: ModdleElement, options?: { format?: boolean; preamble?: boolean }): Promise<{ xml: string }>;
}
export function createModdle(options?: IoOptions): ModdleModel {
  const packages = packagesOf(options);
  const model = new BpmnModdle(packages);
  // Companion admission reads the executable wire spelling, so every reader keeps it: the parsing
  // options select no policy here, they only decide the descriptor packages.
  model.fromXML = (xml: string, readerOptions?: { lax?: boolean }) =>
    readExecutableXml(new BpmnModdle(packages), xml, readerOptions);
  return model;
}

async function readExecutableXml(reader: InstanceType<typeof BpmnModdle>, xml: string, options?: { lax?: boolean }): Promise<ParsedDefinitions> {
  // Keep every Boolean wire spelling until XML booleans have been normalized: the published
  // reader stores only the exact `true` spelling as true, so the XSD-valid `1` would otherwise
  // read as false and be written back as false. Companion admission still gets the executable
  // evidence from the wider lexical spellings, exactly as before.
  const booleanProperties = new Set<{ type: string }>();
  for (const pkg of reader.getPackages() as Array<{ prefix: string; types?: Array<{ name: string }> }>) {
    for (const typeDefinition of pkg.types ?? []) {
      try {
        for (const property of Object.values(reader.getType(`${pkg.prefix}:${typeDefinition.name}`).$descriptor.propertiesByName ?? {}) as Array<{ type: string }>) {
          if (property.type === "Boolean") booleanProperties.add(property);
        }
      } catch { /* A type extending an unavailable base contributes no reader-local clone here. */ }
    }
  }
  const booleanTypes = [...booleanProperties].map((property) => [property, property.type] as const);
  for (const property of booleanProperties) property.type = "String";
  try {
    const parsed: ParsedDefinitions = await reader.fromXML(xml, options);
    for (const element of containedElements(parsed.rootElement)) {
      for (const property of Object.values(element.$descriptor?.propertiesByName ?? {}) as Array<{ name: string; type: string }>) {
        if (!booleanProperties.has(property)) continue;
        const wire = element[property.name];
        if (Array.isArray(wire)) {
          element[property.name] = wire.map((item) => typeof item === "string" ? item === "true" || item === "1" : item);
          continue;
        }
        if (typeof wire !== "string") continue;
        element[property.name] = wire === "true" || wire === "1";
        if (element.$type === "bpmn:Process" && property.name === "isExecutable") {
          const trimmed = wire.trim();
          if (trimmed === "1" || trimmed === "true") markLexicalExecutable(element);
        }
      }
    }
    return parsed;
  } finally {
    for (const [property, type] of booleanTypes) property.type = type;
  }
}
const packagesOf = (options?: IoOptions): Record<string, unknown> => options?.descriptor ? { [options.descriptor.prefix]: structuredClone(options.descriptor) } : {};
export interface ParsedDefinitions {
  readonly rootElement: BpmnDefinitions;
  readonly elementsById: Readonly<Record<string, ModdleElement>>;
  readonly warnings: readonly unknown[];
}
/** Successful validated parse: raw reader warnings were refused, so only typed diagnostics remain. */
export interface ValidatedDefinitions extends Omit<ParsedDefinitions, "warnings"> {
  readonly warnings: readonly Diagnostic[];
}
/** Descriptor-aware parse: required semantic facts may not disappear as reader warnings. */
export async function parseDefinitions(xml: string, options?: IoOptions): Promise<ValidatedDefinitions> {
  if (options?.descriptorId !== undefined && options.businessPolicy?.exportFacts?.descriptorId !== options.descriptorId) throw new IoError("profile-symbol", "Descriptor selection does not match policy", options.businessPolicy?.exportFacts?.descriptorId ? [options.businessPolicy.exportFacts.descriptorId] : []);
  if (/<!DOCTYPE/i.test(xml)) throw new IoError("dtd", "DTD is not supported");
  // Use the registered reader's exact tag/attribute resolution, but retain order as a String.
  // This covers Info/info and qualified aliases without Integer coercion erasing wire values.
  const lexicalDescriptor = options?.descriptor ? structuredClone(options.descriptor) : undefined;
  const orderField = options?.businessPolicy?.exportFacts?.properties.order;
  if (lexicalDescriptor && orderField) for (const type of lexicalDescriptor.types) for (const property of type.properties ?? []) if (property.name.split(":").at(-1) === orderField.split(":").at(-1)) property.type = "String";
  let wire;
  try {
    const reader = new BpmnModdle(lexicalDescriptor ? { [lexicalDescriptor.prefix]: lexicalDescriptor } : {});
    wire = await reader.fromXML(xml);
  }
  catch (error) { throw new IoError("invalid-xml", String(error)); }
  for (const e of containedElements(wire.rootElement)) for (const v of e.extensionElements?.values ?? []) {
    if (v.$type !== options?.businessPolicy?.exportFacts?.extensionType || !orderField || v[orderField] === undefined) continue;
    const lexical = String(v[orderField!]).trim();
    if (!/^[+-]?\d+$/.test(lexical) || !Number.isSafeInteger(Number(lexical)) || Number(lexical) < 0) throw new IoError("invalid-semantics", "Order must be a nonnegative integer", [e.id]);
  }
  // Some upstream generic readers lose a URI when an unknown namespace shadows
  // a registered prefix. Give unknown declarations canonical prefixes in the final
  // reader; their resolved descriptors then retain the URI independently of scope.
  // Declarations come from parsed model attributes, so comments cannot create them.
  const nsMap: Record<string, string> = {};
  const knownUris = new Set(new BpmnModdle(packagesOf(options)).getPackages().map((p: { uri: string }) => p.uri));
  for (const e of containedElements(wire.rootElement)) for (const [key, uri] of Object.entries(e.$descriptor?.isGeneric ? e : e.$attrs ?? {})) {
    if ((key === "xmlns" || key.startsWith("xmlns:")) && typeof uri === "string" && !knownUris.has(uri) && !nsMap[uri]) nsMap[uri] = `extension${Object.keys(nsMap).length}`;
  }
  let parsed;
  try {
    const reader = new BpmnModdle(packagesOf(options), { nsMap });
    // Every library parse keeps the executable wire spelling: policy selection never decides it.
    parsed = await readExecutableXml(reader, xml);
  }
  catch (error) { throw new IoError("invalid-xml", String(error)); }
  const root = parsed.rootElement as BpmnDefinitions;
  // Required namespace versions are checked on resolved model extensions, not text.
  validateSemantics(root, options?.businessPolicy, options?.descriptor?.uri);
  if (parsed.warnings.length) {
    const w = parsed.warnings[0] as { message: string; element?: ModdleElement; context?: { element?: ModdleElement } };
    throw new IoError("invalid-semantics", w.message, [w.element?.id ?? w.context?.element?.id ?? root.id ?? ""]);
  }
  return { ...parsed, warnings: detectMixedExtensionContent(root) };
}
export interface CodecConfiguration {
  readonly host?: string;
  readonly drawio?: { readonly agent?: string };
  readonly sparx?: { readonly exporter?: string; readonly exporterVersion?: string };
}
let fixedConfig: Readonly<CodecConfiguration> | undefined;
const resolveConfig = (c: CodecConfiguration): CodecConfiguration => ({ host: c.host ?? "bpmn-canvas", drawio: { ...(c.drawio?.agent !== undefined ? { agent: c.drawio.agent } : {}) }, sparx: { exporter: c.sparx?.exporter ?? "bpmn-canvas", exporterVersion: c.sparx?.exporterVersion ?? "0.4.0" } });
/** Initialize once, identically in browser and Node. Caller mutation cannot change the envelope. */
export function initializeCodecs(configuration: CodecConfiguration = {}): void {
  const resolved = resolveConfig(configuration);
  if (fixedConfig && JSON.stringify(resolved) !== JSON.stringify(fixedConfig)) throw new IoError("invalid-configuration", "Codec configuration is already initialized differently");
  fixedConfig ??= freeze(resolved);
}
/** Existing-consumer adapter. Workbench proofs use the separately exported native functions.
 * Never parse XML, normalize, lay out or read side facts here.
 */
async function exportModel(definitions: BpmnDefinitions, format: ExportFormat, options?: IoOptions): Promise<Uint8Array> {
  if (options?.descriptorId !== undefined && options.businessPolicy?.exportFacts?.descriptorId !== options.descriptorId) throw new IoError("profile-symbol", "Descriptor selection does not match policy", options.businessPolicy?.exportFacts?.descriptorId ? [options.businessPolicy.exportFacts.descriptorId] : []);
  if (definitions?.$type !== "bpmn:Definitions") throw new IoError("not-bpmn", "Expected moddle bpmn:Definitions");
  if (format === "bpmn") {
    const serialized = await createModdle(options).toXML(definitions, { format: true });
    return new TextEncoder().encode(serialized.xml);
  }
  if (format !== "drawio" && format !== "sparx") throw new IoError("unsupported-model", "Unknown export format");
  const pages = readReferencePages(definitions, options?.businessPolicy, options?.descriptor?.uri, format === "drawio", options);
  const config = fixedConfig ??= freeze(resolveConfig({}));
  return new TextEncoder().encode(format === "drawio" ? referenceDrawio(pages, { ...config, ...options }) : referenceSparx(pages, { ...config, ...options }));
}
export { exportModel as export };

export interface DiagramSummary {
  readonly id: string;
  readonly name: string;
}

/** The diagrams of a document, in order, named by the diagram, else its process, else `Diagram N`. */
export function listDiagrams(xml: string, options?: IoOptions): DiagramSummary[] {
  const doc = parseDiagramXml(xml, options);
  const byId = new Map<string, Element>();
  for (const e of Array.from(doc.querySelectorAll("[id]"))) byId.set(e.getAttribute("id") ?? "", e);
  return Array.from(doc.getElementsByTagNameNS(BPMNDI_NS, "BPMNDiagram")).map((d, i) => {
    const plane = d.getElementsByTagNameNS(BPMNDI_NS, "BPMNPlane")[0];
    const target = byId.get(plane?.getAttribute("bpmnElement") ?? "");
    const participant = target?.localName === "collaboration" ? Array.from(target.children).find((c) => c.localName === "participant") : undefined;
    const process = participant ? byId.get(participant.getAttribute("processRef") ?? "") : target;
    return { id: d.getAttribute("id") ?? "", name: d.getAttribute("name") || process?.getAttribute("name") || `Diagram ${i + 1}` };
  });
}

export interface ImportResult {
  readonly xml: string;
  /** True when the input was Draw.io and the BPMN was regenerated from its graph. */
  readonly projected: boolean;
  readonly fidelity: readonly FidelityNotice[];
}

const REGENERATED: readonly FidelityNotice[] = [
  { code: "ids-regenerated", message: "BPMN element ids are regenerated from the Draw.io cells." },
  { code: "di-regenerated", message: "Diagram interchange is regenerated from the Draw.io geometry." },
  { code: "data-links-as-associations", message: "Data links become plain associations." },
  { code: "labels-reduced-to-text", message: "HTML labels are reduced to their text." },
];

/** Native BPMN is validated and returned unchanged. Draw.io is decoded and regenerated. */
export async function importDiagram(xml: string, options?: IoOptions): Promise<ImportResult> {
  const doc = parseDiagramXml(xml, options);
  const projected = doc.documentElement.localName === "mxfile";
  const candidate = projected ? graphBpmn(await decodeDrawio(xml, options), options) : xml;
  return { xml: await validateNativeBpmn(candidate, options), projected, fidelity: projected ? REGENERATED : [] };
}

export { IoError, decodeDrawio, encodeDrawio, bpmnGraph, graphBpmn, nativeBpmnDocument, parseDiagramXml, validateNativeBpmn };
export type { FidelityNotice, IoOptions };
export type { IoErrorCode } from "./errors.js";
export type { GraphEdge, GraphNode, GraphPage, NodeKind } from "./graph.js";

export type { BpmnDefinitions, ModdleElement } from "../types.js";
export { hydrate, project, projectWithDiagnostics, parseF1Xml, ModdleJsonError } from "./moddle-json.js";
export type { JsonCodecConfiguration, ModdleDescriptor, ModdleJsonElement, ModdleJsonValue, F1ParseResult } from "./moddle-json.js";
export {
  F1_LIMITS,
  F1_ENCODING_REGISTRY,
  F1_RESERVED_NAMES,
  F1BoundaryError,
  assertF1Encodable,
  assertF1InputSize,
  assertF1TagIntegrity,
  assertF1XmlSafety,
  canonicalJsonBytes,
  capF1Warnings,
  classifyF1AttributeName,
  classifyF1Warning,
  decodeF1Bytes,
  f1Pointer,
  isF1EncodingFallbackWarning,
  isF1QName,
  isF1ReservedName,
  nativeElementPaths,
  scanF1ReservedAttributes,
  scanF1XmlLosses,
  splitF1QName,
} from "./f1-extensions.js";
export type { F1Diagnostic, F1EncodingEntry } from "./f1-extensions.js";
export { serializeBpmn, serializeBpmnWithDiagnostics } from "./serialize-bpmn.js";
export { f1DiagnosticEntry } from "./f1-report.js";
export type { BpmnXmlOptions } from "./serialize-bpmn.js";
