import type { BusinessPolicy } from "./business-policy.js";
/**
 * Internal contracts shared by the core, the profiles and the layout module.
 * None of this is public API.
 */

/**
 * Value injected as `config.bpmnCanvas` into every diagram-js injector the core creates.
 * Modules read it with `static $inject = ['config.bpmnCanvas']` (or `$inject = [...]`).
 */
export interface BpmnCanvasConfig {
  readonly ioSetSelections?: Readonly<Record<string, string>>;
  /** Unique per canvas instance. Prefix every DOM id, SVG marker and gradient id with it. */
  readonly instanceId: string;
  /** Opt-in decorations of the drawing: header, symbol key and note frame. Absent: nothing is drawn. */
  readonly decorations?: DiagramDecorations;
  readonly lookTokens?: AnnotatedTokens;
  readonly namedTokens?: readonly string[];
  readonly renderer?: string;
  readonly businessPolicy?: BusinessPolicy;
  /** Present only for the `annotated` profile. */
  /** Present only for the `recolor` profile. */
  /** `recolor` only: the token names the host gave. Only those recolour; the others keep the upstream colour. */
  readonly paletteColumns?: 1 | 2 | "auto";
  /** Font size of the lane and pool titles, when the caller enlarged the text. Absent: the renderer's own. */
  readonly titleFontSize?: number;
  /** Font size of the text a profile writes itself, when the caller enlarged the text. Absent: the renderer's own. */
  readonly textFontSize?: number;
}

/**
 * Host-overridable look inputs for the `annotated` and `recolor` profiles. A host passes a `Partial`; missing keys
 * fall back to the tokens of the injected look, with two
 * convenience fallbacks: `stroke` feeds every `*Line` and `flow` not given, and `fill`
 * feeds `taskFill` when not given. `taskFillEnd` is derived from `taskFill` when not given.
 */
export interface AnnotatedTokens {
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly strokeWidth: number;
  /** Generic line colour (fallback for the per-type lines, flows and links). */
  readonly stroke: string;
  /** Generic light colour: fallback of `taskFill` and text colour on dark fills. */
  readonly fill: string;
  readonly text: string;
  /**
   * Colour of the labels placed outside their shape (events, gateways, flows). `recolor` look: falls back to `text`.
   * `annotated` look: the upstream colour (`#22242a`) is kept unless the host names this token.
   */
  readonly labelText: string;
  /** Text colour of pool and lane header columns. */
  readonly headerText: string;
  /** Sequence flow stroke. */
  readonly flow: string;
  /** Association and data-link stroke. */
  readonly link: string;
  /** Stroke of an association that ends on a `[LX-MK-1]` annotation. Falls back to `link`. */
  readonly docLink: string;
  /** `stroke-dasharray` of that association, for instance `5 5`. */
  readonly docLinkDash: string;
  /**
   * Annotated look only: draw the arrow head on task input and output associations. Default false (the reference
   * look draws plain dashed lines); true follows the BPMN notation.
   */
  readonly dataLinkArrow: boolean;
  readonly docLinkArrow?: "none" | "open" | "triangle-open";
  readonly dataLinkDash?: string;
  readonly roleLabelCase?: "none" | "upper";
  readonly appLabelCase?: "none" | "upper";
  readonly appLabelWeight?: number;
  readonly gatewayLabelWeight?: number;
  readonly branchLabelText?: string;
  readonly branchLabelCase?: "none" | "upper";
  readonly branchLabelWeight?: number;
  readonly taskLine: string;
  /** Start tone of the horizontal task gradient. */
  readonly taskFill: string;
  /** End tone of the task gradient. */
  readonly taskFillEnd: string;
  readonly eventLine: string;
  readonly eventFill: string;
  readonly gatewayLine: string;
  readonly gatewayFill: string;
  readonly poolLine: string;
  readonly poolFill: string;
  readonly laneLine: string;
  readonly laneFill: string;
  /** Fill of the header column of a lane (annotated look). Falls back to `laneFill`. */
  readonly laneHeaderFill: string;
  /** External (call) process, external input and process output. */
  readonly externalLine: string;
  readonly externalFill: string;
  /** `[LX-MK-1]` annotation (document). */
  readonly docLine: string;
  readonly docFill: string;
  /** Task input and output (data object). */
  readonly dataLine: string;
  readonly dataFill: string;
  /** `[LX-MK-2]` annotation (application component box). */
  readonly appLine: string;
  readonly appFill: string;
}

export type * from "./published-token-type.js";

/** One symbol a symbol key can draw: one per kind of the drawing, plus the text annotation. */
export type DiagramSymbolKind =
  | "task"
  | "subprocess"
  | "event"
  | "gateway"
  | "external"
  | "data"
  | "document"
  | "application"
  | "lane"
  | "pool"
  | "note";

/** Paint and text of one decoration. A field left out follows the look tokens, or a neutral default. */
export interface DecorationStyle {
  readonly fill?: string;
  readonly stroke?: string;
  readonly strokeWidth?: number;
  /** Text colour. */
  readonly color?: string;
  readonly fontFamily?: string;
  readonly fontSize?: number;
  readonly fontWeight?: number;
}

export interface HeaderBanner {
  /** The caller's own line, drawn above the title block. */
  readonly text: string;
  /** Band height in px. Absent: derived from the text style. */
  readonly height?: number;
  readonly style?: DecorationStyle;
}

export interface TitleBlockField {
  readonly label: string;
  readonly value: string;
}

/** The cartouche of the header: caller-defined rows at caller-defined dimensions. */
export interface HeaderTitleBlock {
  readonly width: number;
  readonly height: number;
  readonly fields: readonly TitleBlockField[];
  readonly style?: DecorationStyle;
  /** Width of the label column, in px. Absent: a share of `width`. */
  readonly labelWidth?: number;
}

export interface HeaderDecorations {
  /** Visible title: the caller's text, or an explicit opt-in to the name the document stores. */
  readonly title?: string | { readonly fromDiagramName: true };
  readonly banner?: HeaderBanner;
  readonly titleBlock?: HeaderTitleBlock;
  readonly style?: DecorationStyle;
  /** Gap between the header and the diagram, in px (default 16). */
  readonly gap?: number;
}

export interface SymbolKeyEntry {
  readonly symbol: DiagramSymbolKind;
  readonly caption: string;
}

export interface SymbolKeyStyle extends DecorationStyle {
  /** Edge of one drawn symbol, in px. */
  readonly symbolSize?: number;
  /** Gap between two entries of a row, or between two stacked entries. */
  readonly columnGap?: number;
  /** Gap between two rows of a wrapped key. */
  readonly rowGap?: number;
}

/** A key of the symbols of the drawing: caller-defined entries and captions. */
export interface SymbolKeyDecorations {
  /** False draws no key at all. Default true. */
  readonly enabled?: boolean;
  readonly entries: readonly SymbolKeyEntry[];
  readonly style?: SymbolKeyStyle;
  /** `below` the diagram (default) or `right` of it. */
  readonly placement?: "below" | "right";
  /** Gap between the diagram and the key, in px (default 16). */
  readonly gap?: number;
}

export interface NoteStyle extends DecorationStyle {
  /** `stroke-dasharray` of the frame (default `6 4`). */
  readonly dash?: string;
  /** Inner padding of the text, in px (default 6). */
  readonly padding?: number;
}

/** The closed dashed frame of a plain text annotation, in place of the bracket of the engine. */
export interface NoteDecorations {
  /** False keeps the engine bracket. Default true. */
  readonly enabled?: boolean;
  readonly style?: NoteStyle;
}

/** Opt-in decorations of a drawing. Without this option every output stays as it was. */
export interface DiagramDecorations {
  readonly header?: HeaderDecorations;
  readonly symbolKey?: SymbolKeyDecorations;
  readonly note?: NoteDecorations;
}

export interface ProfileDefinition {
  readonly businessPolicy?: BusinessPolicy;
  readonly renderer?: string;
  readonly classPrefix?: string;
  readonly paletteFloor?: number;
  readonly markerSelectors?: readonly string[];
  readonly id: string;
  /** diagram-js modules added to the Modeler. Empty for `standard`. */
  readonly modelerModules: readonly unknown[];
  /** diagram-js modules added to the render-only Viewer. */
  readonly viewerModules: readonly unknown[];
  /** Extra Modeler/Viewer options merged under `bpmnCanvas`. */
  readonly tokens?: AnnotatedTokens;
  /** `recolor` only: names of the tokens the host gave, with the `stroke`/`fill` conveniences expanded. */
  readonly named?: readonly string[];
}

/** Service registered by the layout module under the name `bpmnCanvasLayout`. */
export interface BpmnCanvasLayoutService {
  /**
   * Re-positions existing DI. One undo step. Never creates DI.
   * `skipped` lists the ids it could not place, with no silent drop.
   * `isCurrent`, checked after every await with the service's own checks: false rejects with an AbortError and
   * moves nothing.
   */
  run(isCurrent?: () => boolean): Promise<{ changed: number; skipped: string[] }>;
}
