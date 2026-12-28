import type { BusinessPolicy } from "./internal/business-policy.js";
/** Public types. Nothing here references bpmn-js, diagram-js or any DOM-only global at runtime. */

import type { AnnotatedTokens } from "./internal/contracts.js";
import type { LegendTokens } from "./internal/contracts.js";
import type {
  DecorationStyle,
  DiagramDecorations,
  DiagramSymbolKind,
  HeaderBanner,
  HeaderDecorations,
  HeaderTitleBlock,
  NoteDecorations,
  NoteStyle,
  SymbolKeyDecorations,
  SymbolKeyEntry,
  SymbolKeyStyle,
  TitleBlockField,
} from "./internal/contracts.js";

export type { AnnotatedTokens };
export type { LegendTokens };
export type {
  DecorationStyle,
  DiagramDecorations,
  DiagramSymbolKind,
  HeaderBanner,
  HeaderDecorations,
  HeaderTitleBlock,
  NoteDecorations,
  NoteStyle,
  SymbolKeyDecorations,
  SymbolKeyEntry,
  SymbolKeyStyle,
  TitleBlockField,
};
/** Opaque look id: the alias of an injected look. Without one, upstream bpmn-js draws the diagram. */
export type ProfileId = string;

export type PaletteColumns = 1 | 2 | "auto";

export type DiagnosticCode =
  | "invalid-xml"
  | "import-failed"
  | "import-warning"
  | "unresolved-reference"
  | "unparsable-content"
  | "duplicate-id"
  | "comments-present"
  | "mixed-extension-content"
  | "missing-di"
  | "partial-di"
  | "edge-label-collision"
  | "incomplete-io-specification"
  | "filtered-small"
  | "render-failed"
  | "layout-unsupported"
  | "layout-failed"
  | "load-layout-failed"
  | "read-only-lossy"
  | "save-failed"
  | "watermark-refused"
  | "styles-missing"
  | "asset-load-failed";

export type DiagnosticSeverity = "info" | "warning" | "error";

export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  /** BPMN element ids involved, when known. */
  readonly ids?: readonly string[];
  readonly diagramId?: string;
  /** True when serialising after an edit would drop or alter this content. */
  readonly destructive?: boolean;
}

export interface DiagramInfo {
  readonly id: string;
  readonly name: string;
}

export type ChangeCause = "edit" | "undo" | "redo" | "layout" | "diagram-switch" | "profile-switch";

export interface BpmnChange {
  /**
   * Local content revision of this canvas. Opaque token. It does not change on
   * `diagram-switch` or `profile-switch`, which carry the current content revision.
   */
  readonly revision: string;
  /** Host revision supplied with the last applied `setXml` (or the initial option), if any. */
  readonly baseRevision: string | undefined;
  readonly cause: ChangeCause;
  readonly diagramId: string;
}

export type CanvasState = "loading" | "ready" | "error" | "destroyed";

/**
 * `zoom`: diagram-js default. `page-scroll`: the page scrolls, Ctrl/Meta+wheel zooms.
 * `zoom-cursor`: a plain wheel zooms around the cursor (x1.15 / x0.87, within the zoom limits);
 * Ctrl/Meta+wheel and pinch stay native.
 */
export type WheelMode = "zoom" | "page-scroll" | "zoom-cursor";

/** `whole` fits the whole diagram. `readable` fits it when it stays readable, else zooms on the process start. */
export type FitMode = "readable" | "whole";

export interface FitOptions {
  readonly mode?: FitMode;
  /** Left px kept clear for the palette. Default: the measured palette width, with a per-profile floor. */
  readonly inset?: number;
}

export interface ElementClick {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  readonly calledElement?: string;
  /** True when the click hit a sub-process expansion marker or drill-down icon, not the element body. */
  readonly marker: boolean;
}

export interface HistoryState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export interface SetXmlOptions {
  /** Host revision of this document. Re-sending a revision already applied or emitted is an echo and is ignored. */
  readonly revision?: string;
  /**
   * Lay the document out as part of its load, with the auto-layout: no undo step, no `onChange`, `getXml()` keeps
   * returning the input bytes until the first edit. Other diagrams are laid out the first time they are shown. A
   * failure keeps the document as given and emits `load-layout-failed`. Default false.
   */
  readonly layoutOnLoad?: boolean;
}

/** Look options of a profile. */
export interface ProfileOptions {
  /** `annotated`: the annotated palette (16 entries) whatever the profile; `upstream`: the profile's own palette. */
  readonly palette?: string;
  /** `recolor` only. `flat`: shapes drawn flat in the profile's colours; `upstream`: the upstream shapes, tinted. */
  readonly drawing?: string;
}

/** One consistent capture of the canvas for an export (see `BpmnCanvasHandle.snapshot`). */
export interface CanvasSnapshot {
  /** The complete document, as `getXml()` returns it. */
  readonly xml: string;
  readonly revision: string | undefined;
  readonly diagramId: string | undefined;
  readonly profile: ProfileId;
  /** Edited since the document was loaded (any command, undo and redo included); a new document resets it. */
  readonly touched: boolean;
}

export type SetXmlResult =
  | { readonly applied: true }
  /** `echo`: revision already applied or emitted. `invalid`: not imported; the reason is in the diagnostics and the last good document stays. */
  | { readonly applied: false; readonly reason: "echo" | "invalid" };

export interface LayoutResult {
  readonly changed: number;
  readonly skipped: readonly string[];
}

/**
 * The bpmn.io logo that bpmn-js draws is part of its license: it stays visible by default. Hiding it is an explicit
 * choice of the host, which must hold a license that allows it and names it here. The package does not check the
 * license; it refuses the request (diagnostic `watermark-refused`, logo kept) when `license` is missing or blank.
 */
export interface WatermarkOptions {
  readonly hidden?: boolean;
  /** Reference of the license that allows hiding the logo, supplied by the host. Required when `hidden` is true. */
  readonly license?: string;
}

/** One text style of the drawing engine: bpmn-js `TextRenderer` style fields. */
export interface TextStyle {
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly fontWeight: string;
  readonly lineHeight: number;
}

/**
 * The text styles of the drawing engine, passed to bpmn-js as its `textRenderer` config before the document is
 * imported, so the external label bounds computed at import and the drawing use the same styles. A field left out
 * keeps the engine default. See `BpmnCanvasOptions.textRenderer`.
 */
export interface TextRendererOptions {
  /** Style of the text inside its shape: task, sub-process, text annotation, collapsed pool. */
  readonly defaultStyle?: Partial<TextStyle>;
  /** Style of the labels placed outside their shape: event, gateway, sequence flow, data object. */
  readonly externalStyle?: Partial<TextStyle>;
}

export interface BpmnCanvasOptions {
  readonly ioSetSelections?: Readonly<Record<string, string>>;
  readonly tokens?: Partial<AnnotatedTokens>;
  readonly businessPolicy?: BusinessPolicy;
  readonly xml?: string;
  readonly revision?: string;
  readonly profile?: ProfileId;
  /** Look options of `profile` (palette, drawing). */
  readonly profileOptions?: ProfileOptions;
  /** `layoutOnLoad` for the first document (see `SetXmlOptions`). */
  readonly layoutOnLoad?: boolean;
  /** Look inputs for the `annotated` profile. Missing keys fall back to the tokens of the injected look. */
  readonly annotatedTokens?: Partial<AnnotatedTokens>;
  /** Colours of the `recolor` profile, same fields as the annotated tokens. Only the keys given recolour; see the README. */
  readonly recolorTokens?: Partial<AnnotatedTokens>;
  /** Look inputs for the `legend` profile. Missing keys fall back to its defaults, the reference Custom look. */
  readonly legendTokens?: Partial<LegendTokens>;
  /**
   * Text styles of the drawing engine, for a larger text everywhere. The look-token `fontSize`, when given, derives
   * them: `defaultStyle.fontSize` is that size and `externalStyle.fontSize` one point less. A style given here wins
   * field by field. Lane and pool titles are drawn two points above the default text. Without this option and
   * without that size the drawing is untouched.
   */
  readonly textRenderer?: TextRendererOptions;
  /** Colours of the `colored` profile, same fields as the legend tokens. Only the keys given recolour; see the README. */
  readonly coloredTokens?: Partial<LegendTokens>;
  /** Palette layout: one column, two, or diagram-js default (`auto`, which switches on the available height). */
  readonly paletteColumns?: PaletteColumns;
  readonly readOnly?: boolean;
  /** Allow editing even when the import is lossy. Default false: lossy documents open read-only. */
  readonly allowLossyEdit?: boolean;
  readonly signal?: AbortSignal;
  /** The bpmn.io logo stays visible unless the host asks to hide it and names its license. See `WatermarkOptions`. */
  readonly watermark?: WatermarkOptions;
  /** `zoom` captures the wheel like diagram-js. `page-scroll` lets the page scroll and zooms on Ctrl/Meta+wheel only. */
  readonly wheel?: WheelMode;
  /** Fit used after import and diagram switch, and re-applied on every resize when `whole`. Default `readable`. */
  readonly fitMode?: FitMode;
  /**
   * What the bpmn-js drill-down button of a collapsed sub-process does. `native` (default): bpmn-js
   * navigates to the sub-process plane; the active diagram follows and an `onChange` with cause
   * `diagram-switch` is emitted. `event`: the click is reported through `onElementClick` with
   * `marker: true` and nothing navigates, so the host decides (for instance with `selectDiagram`).
   */
  readonly drilldown?: "native" | "event";
  readonly zoomLimits?: { readonly min?: number; readonly max?: number };
  /** Fires for clicks on elements, with marker detection done for both profiles. Also fires when read-only. */
  readonly onElementClick?: (click: ElementClick) => void;
  /** Fires whenever the undo/redo availability may have changed. */
  readonly onHistoryChange?: (history: HistoryState) => void;
  /** `auto` installs styles at mount. `external` leaves the host to load `styles.css`. */
  readonly styles?: "auto" | "external";
  readonly styleNonce?: string;
  /**
   * Absolute URL of the package's `dist/assets/` directory (fonts and images), for example
   * `https://cdn.jsdelivr.net/npm/@sentropic/bpmn-canvas@<version>/dist/assets/`. By default they are
   * resolved next to the module (or, for the IIFE build, next to its script tag). Set it when the code
   * runs from a place that cannot locate itself: a bundle inlined in an `iframe srcdoc`, a copied file.
   * Used with `styles: "auto"` only; the first canvas of a document sets the fonts for that document.
   */
  readonly assetBase?: string;
  /**
   * Opt-in decorations of the drawing: a header above the diagram (a caller title, a title block of label/value
   * rows, a banner), a symbol key below or beside it, and a closed dashed frame for a plain text annotation.
   * Without this option nothing is drawn at all, and the drawing is the one of a canvas without decorations. The
   * configuration is a closed shape: an unknown field or a missing dimension is refused when the canvas is created.
   */
  readonly decorations?: DiagramDecorations;
  readonly onChange?: (change: BpmnChange) => void;
  readonly onDiagnostic?: (diagnostic: Diagnostic) => void;
  readonly onStateChange?: (state: CanvasState) => void;
}

export interface BpmnCanvasHandle {
  /** Resolves once the first load attempt has finished, whatever its outcome. Never rejects. */
  readonly ready: Promise<void>;
  readonly state: CanvasState;
  /** Resolves `{applied:false}` for an echo or an invalid document; rejects with an `AbortError` when superseded or destroyed. */
  setXml(xml: string, options?: SetXmlOptions): Promise<SetXmlResult>;
  /**
   * Complete current document. Returns the exact input bytes while no command has run
   * since the last `setXml` (and no undo returned the stack to a different state).
   * Flushes a pending direct edit first.
   */
  getXml(): Promise<string>;
  getDiagrams(): readonly DiagramInfo[];
  getActiveDiagramId(): string | undefined;
  /** Native `open()`: switches the displayed diagram. Clears the undo stack. Rejects with `AbortError` when superseded. */
  selectDiagram(id: string): Promise<void>;
  getDiagnostics(): readonly Diagnostic[];
  setReadOnly(value: boolean): void;
  isReadOnly(): boolean;
  /** Why the canvas is read-only: `host` (option or setReadOnly) or `lossy` (diagnostic gate). */
  getReadOnlyReason(): "host" | "lossy" | undefined;
  /** Default mode `whole`. */
  fit(options?: FitOptions): void;
  setFitMode(mode: FitMode): void;
  zoomTo(scale: number): void;
  zoomBy(factor: number): void;
  getZoom(): number;
  /**
   * Switches the look without changing the document: the modeler is recreated with the same XML,
   * active diagram and viewbox. Undo and redo keep working across the switch (the previous steps are kept as
   * document snapshots, 100 in all for undo and redo together, released by a new document, a diagram switch or
   * `destroy()`). Emits `onChange` with cause `profile-switch`
   * and no new content revision.
   */
  setProfile(profile: ProfileId, tokens?: Partial<AnnotatedTokens>, options?: ProfileOptions): Promise<void>;
  /** One consistent capture for an export: document, revision, diagram, profile and `touched`. Refused during a drag. */
  snapshot(): Promise<CanvasSnapshot>;
  canUndo(): boolean;
  canRedo(): boolean;
  undo(): void;
  redo(): void;
  /** Moves existing DI only. One undo step. Never generates DI. */
  autoLayout(): Promise<LayoutResult>;
  /** Idempotent, valid in every state. */
  destroy(): void;
}

export interface RenderOptions {
  readonly tokens?: Partial<AnnotatedTokens>;
  readonly profileOptions?: ProfileOptions;
  readonly businessPolicy?: BusinessPolicy;
  readonly profile?: ProfileId;
  readonly annotatedTokens?: Partial<AnnotatedTokens>;
  readonly recolorTokens?: Partial<AnnotatedTokens>;
  readonly legendTokens?: Partial<LegendTokens>;
  readonly coloredTokens?: Partial<LegendTokens>;
  /** Text styles of the render, with the same derivation as `BpmnCanvasOptions.textRenderer`. */
  readonly textRenderer?: TextRendererOptions;
  /** Diagrams whose SVG is smaller than this edge length in px are reported as `filtered-small` (default 20). */
  readonly minSize?: number;
  /** The same opt-in decorations as `BpmnCanvasOptions.decorations`, drawn into every rendered SVG. */
  readonly decorations?: DiagramDecorations;
  readonly signal?: AbortSignal;
}

export interface RenderedDiagram extends DiagramInfo {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
}

export interface RenderResult {
  readonly diagrams: readonly RenderedDiagram[];
  /** Every diagram that was not rendered is explained here, with its `diagramId`. */
  readonly diagnostics: readonly Diagnostic[];
}

/** A moddle element, including descriptor-defined extension values and object references. */
export interface ModdleElement {
  readonly $type: string;
  // The upstream moddle package has no TypeScript declarations; property types come from its descriptor.
  [property: string]: any;
}
export interface BpmnDefinitions extends ModdleElement {
  readonly $type: "bpmn:Definitions";
  readonly rootElements: ModdleElement[];
  readonly diagrams?: ModdleElement[];
}
