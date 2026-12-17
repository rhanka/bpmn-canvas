import type { AnnotatedTokens } from "./contracts.js";
import { ProfileContractError } from "../profile/canonical.js";
import upperMappings from "./unicode-upper.json" with { type: "json" };

// Unicode 15.0.0 default full mappings, kept independent of host Unicode data.
const upper = new Map<number, number[]>(upperMappings as [number, number[]][]);
const fullUppercase = (text: string): string => [...text].map(ch => {
  const points = upper.get(ch.codePointAt(0)!);
  return points ? String.fromCodePoint(...points) : ch;
}).join("");

export interface AnnotationRole {
  readonly role: "document" | "application";
  readonly prefix: string;
  readonly trim: "none" | "ecma262-2024-start";
  readonly labelCase: "none" | "upper";
}
export interface PolicyMetrics {
  readonly id: string;
  readonly unit: "per-mille-em";
  readonly firstCodePoint: number;
  readonly regular: readonly number[];
  readonly bold: readonly number[];
  readonly fallback: number;
  readonly lineHeight: number;
  readonly aliases: readonly { readonly from: string; readonly to: string }[];
  readonly license: string;
  readonly attribution: string;
}
export interface ProcessMetadataPolicy {
  readonly kindPath: readonly string[];
  readonly actorPath: readonly string[];
  readonly labelPath: readonly string[];
  readonly external: string;
  readonly role: string;
  readonly reference: string;
  readonly normalization?: {
    readonly externalLaneName: string;
    readonly referenceLaneName: string;
    readonly referenceParticipantName: string;
    readonly externalCalls: "all" | "marked";
  };
}
export interface ReservedBandGeometry {
  readonly poolGap: number;
  readonly referenceInset: number;
  readonly itemGap: number;
  readonly attachmentInset: number;
  readonly referenceMargin?: number;
  readonly referenceDepartureOffset?: number;
  readonly itemDepartureOffset?: number;
  readonly hostApproachOffset?: number;
  readonly routeBelowApplication?: boolean;
  readonly dataOrder?: "diagram";
}
export interface BusinessPolicy {
  readonly policyVersion: string;
  readonly id: string;
  readonly classification: {
    readonly annotationRoles: readonly AnnotationRole[];
    readonly insertSeparator: string;
    readonly metadata?: ProcessMetadataPolicy;
  };
  readonly attachment: { readonly applicationHost: { readonly type: string; readonly mode: "exact" | "assignable" }; readonly nonActivityHost: "preserve-report" };
  readonly metrics: PolicyMetrics;
  readonly navigation: { readonly mode: "called-element" | "legacy-default" | "legacy-rules"; readonly rules?: readonly string[] };
  readonly presentation: Readonly<Record<string, any>> & {
    readonly callMarker?: { readonly value: string; readonly className: string };
    readonly layout?: Readonly<Record<string, any>> & { readonly reservedBands?: ReservedBandGeometry };
  };
  readonly exportFacts: { readonly descriptorId: string; readonly extensionType: string; readonly namespaceFamily: string; readonly properties: Readonly<Record<string, string>> };
}

/** Recognition reads caller data; an omitted policy recognises no role. */
export function annotationRole(text: string | undefined, policy?: BusinessPolicy): AnnotationRole | undefined {
  const matches = policy?.classification.annotationRoles.filter(rule => {
    const value = rule.trim === "ecma262-2024-start" ? (text ?? "").trimStart() : (text ?? "");
    return value.startsWith(rule.prefix);
  }) ?? [];
  if (matches.length > 1) throw new ProfileContractError("profile-ambiguous-notion");
  return matches[0];
}

export const PRESENTATION_TOKEN_FIELDS = [
  "docLinkArrow", "dataLinkDash", "roleLabelCase", "appLabelCase", "appLabelWeight",
  "gatewayLabelWeight", "branchLabelText", "branchLabelCase", "branchLabelWeight",
] as const;

export type ApplicationTokens = Partial<Pick<AnnotatedTokens,
  "dataLinkArrow" | "docLinkDash" | (typeof PRESENTATION_TOKEN_FIELDS)[number]>>;

/** True when the policy or resolved look enables a presentation feature introduced by this contract. */
export function hasConfiguredPresentation(policy?: BusinessPolicy, tokens?: ApplicationTokens): boolean {
  return Boolean(
    policy?.presentation?.callMarker
    || (tokens && PRESENTATION_TOKEN_FIELDS.some(field => tokens[field] !== undefined)),
  );
}

/** Multi-application badge grouping requires both classification metadata and an explicit presentation feature. */
export function groupsApplicationBadges(policy?: BusinessPolicy, tokens?: ApplicationTokens): boolean {
  return Boolean(policy?.classification?.metadata && hasConfiguredPresentation(policy, tokens));
}

export interface RelationPaint {
  readonly arrow: "none" | "open" | "triangle-open" | "filled";
  readonly dash: string;
}

export interface RelationPaints {
  readonly data: RelationPaint;
  readonly document: RelationPaint;
  readonly neutral: RelationPaint;
}

/**
 * Presentation of the relation classes a profile configures, resolved once: the canvas renderers and both
 * formatted exporters read the same values, so no format invents its own arrow or dash.
 */
export function relationPaints(tokens?: ApplicationTokens): RelationPaints {
  return {
    data: { arrow: tokens?.dataLinkArrow === false ? "none" : "open", dash: tokens?.dataLinkDash ?? "5 5" },
    document: { arrow: tokens?.docLinkArrow ?? "triangle-open", dash: tokens?.docLinkDash ?? "5 5" },
    neutral: { arrow: "none", dash: "1 2" },
  };
}

export function applicationPresentation(tokens?: ApplicationTokens) {
  const weight = tokens?.appLabelWeight ?? 700;
  return { casing: tokens?.appLabelCase, bold: weight >= 600 };
}

export function displayCase(text: string, casing?: "none" | "upper"): string {
  return casing === "upper" ? fullUppercase(text) : text;
}

export function roleLabel(text: string | undefined, policy?: BusinessPolicy, layout = false, casing?: "none" | "upper"): string {
  const rule = annotationRole(text, policy);
  if (!rule) return text ?? "";
  let value = text ?? "";
  const preserveLines = layout && rule.role === "application" && !!policy?.classification.metadata;
  if (rule.trim === "ecma262-2024-start") value = layout && !preserveLines ? value.trim() : value.trimStart();
  value = value.slice(rule.prefix.length);
  value = preserveLines ? value.replace(/^[^\S\r\n]+/, "") : layout ? value.trim() : value.trimStart();
  return displayCase(value, casing ?? rule.labelCase);
}

export function applicationHost(element: { readonly $type?: string | undefined; readonly type?: string | undefined; $instanceOf?: (type: string) => boolean }, policy?: BusinessPolicy): boolean {
  const host = policy?.attachment.applicationHost;
  if (!host) return false;
  const type = element.$type ?? element.type;
  if (type === host.type) return true;
  if (host.mode === "exact") return false;
  if (element.$instanceOf) return element.$instanceOf(host.type);
  return host.type === "bpmn:Activity" && !!type && /^(?:bpmn:)?(?:\w*Task|SubProcess|Transaction|AdHocSubProcess|CallActivity)$/.test(type);
}

export function insertRole(text: string, role: AnnotationRole["role"], policy?: BusinessPolicy): string {
  const rule = policy?.classification.annotationRoles.find(rule => rule.role === role);
  if (!rule) throw new ProfileContractError("profile-symbol");
  return rule.prefix + policy!.classification.insertSeparator + text;
}

/**
 * Whether a call activity is eligible for a directed call-to-port data relation.
 * Requires the owning process to declare an external lane (`externalLane >= 0`) and
 * the call activity to belong to it; an unlaned process declares no external lane
 * (`externalLane === -1`), so no call activity in it is external-lane eligible.
 */
export function isExternalLaneEligible(externalLane: number, memberLane: number | undefined): boolean {
  return externalLane >= 0 && memberLane === externalLane;
}

/** The configured kinds depend on stored direction, semantic endpoint types and external-lane eligibility. */
export function classifyAssociation(
  direction: string | undefined,
  source: string,
  target: string,
  external: { readonly source?: boolean; readonly target?: boolean } = {},
): "neutral" | "document" | "trigger" | "data" | undefined {
  if (direction === undefined || direction === "None") return "neutral";
  if (direction !== "One") return;
  if (source === "document" || target === "document") return "document";
  if ((source === "call" && target === "start") || (source === "end" && target === "call")) return "trigger";
  if ((source === "call" && external.source && target === "port-in") ||
      (source === "port-out" && target === "call" && external.target)) return "data";
}

export function metadataValue(bodies: Iterable<string>, path: readonly string[]): string | undefined {
  for (const body of bodies) {
    let value: unknown;
    try {
      value = JSON.parse(body);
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

export function metadataEntry<T extends { text?: string }>(documentation: readonly T[] | undefined, path: readonly string[]): T | undefined {
  return documentation?.find(entry => metadataValue([entry.text ?? ""], path) !== undefined);
}
