import type {
  BpmnCanvasHandle,
  BpmnCanvasOptions,
  CanvasState,
  ChangeCause,
  Diagnostic,
  DiagramInfo,
  FitMode,
  FitOptions,
  LayoutResult,
  AnnotatedTokens,
  ProfileId,
  SetXmlOptions,
  SetXmlResult,
  ProfileOptions,
  CanvasSnapshot,
} from "../types.js";
import type { BpmnCanvasLayoutService, DiagramDecorations } from "./contracts.js";
import { DiagramDecorationsModule } from "./decoration-view.js";
import { decorationMetrics, planDecorations, readDiagramDecorations } from "./decorations.js";
import { analyzeDefinitions, classifyWarnings, hasXmlComment, isLossy } from "./diagnostics.js";
import { diagramName, loadEngine, loadProfile, newInstanceId, profileConfig } from "./engine.js";
import type { DefinitionsLike, EventBusLike, ModdleLike, ViewerLike } from "./engine.js";
import { PaletteSupportModule } from "./palette.js";
import { ReadOnlyModule } from "./readonly.js";
import type { ReadOnlyService } from "./readonly.js";
import { LaneTitleModule } from "./lane-titles.js";
import { assetBaseUrl, fontUrl, imageUrl, installStyles } from "./styles.js";
import { lookTokensFromOptions, resolveTextStyles } from "./text-style.js";

/** Look tokens with no field are no tokens: the look then keeps its own defaults, as without a switch. */
function switchTokens(tokens: Partial<AnnotatedTokens> | undefined): Partial<AnnotatedTokens> | undefined {
  return tokens && Object.keys(tokens).length > 0 ? tokens : undefined;
}
import { contentBounds, initialView, shapesOf } from "./viewbox.js";
import { isRedo, isUndo } from "diagram-js/lib/features/keyboard/KeyboardUtil.js";

export function abortError(): Error {
  const e = new Error("Operation aborted: superseded or canvas destroyed");
  e.name = "AbortError";
  return e;
}

interface ElementLike {
  readonly id: string;
  readonly type: string;
  readonly parent?: unknown;
  readonly businessObject?: { name?: unknown; calledElement?: unknown };
}
interface DirectEditingLike {
  isActive(): boolean;
  complete(): void;
}
interface CommandStackLike {
  canUndo(): boolean;
  canRedo(): boolean;
  undo(): void;
  redo(): void;
  clear(): void;
}
interface CanvasLike {
  zoom(level?: string | number, center?: string | { x: number; y: number }): unknown;
  viewbox(box?: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: number; height: number };
  getSize(): { width: number; height: number };
  resized(): void;
}
interface RegistryLike {
  getAll(): Array<{ type: string; x?: number; y?: number; width?: number; height?: number; waypoints?: Array<{ x: number; y: number }> }>;
}
interface ZoomScrollLike {
  toggle(enabled: boolean): void;
  stepZoom(delta: number, position?: { x: number; y: number }): void;
}

/** Selectors of the sub-process expansion marker and drill-down icon, for both profiles. */
const ZOOM_STEP_IN = 1.15;
const ZOOM_STEP_OUT = 0.87;
const DEFAULT_ZOOM_MIN = 0.2;
const DEFAULT_ZOOM_MAX = 4;

export class CanvasController implements BpmnCanvasHandle {
  readonly ready: Promise<void>;
  private readonly instanceId = newInstanceId();
  private readonly root: HTMLDivElement;
  private readonly host: HTMLElement;
  private readonly options: BpmnCanvasOptions;
  private modeler: ViewerLike | undefined;
  private _state: CanvasState = "loading";
  private destroyed = false;
  private epoch = 0;
  private navSeq = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private loading = 0;
  private touched = false;
  private inputXml = "";
  private baseRevision: string | undefined;
  private revisionCounter = 0;
  private lastRevision: string | undefined;
  private activeId: string | undefined;
  private diagrams: DiagramInfo[] = [];
  private planeIds = new Map<string, string>();
  private diagnostics: Diagnostic[] = [];
  private hostReadOnly: boolean;
  private lossyGate = false;
  private inLayout = false;
  private wheelListener: ((e: WheelEvent) => void) | undefined;
  private wheelCapture = false;
  private drilldownListener: ((e: MouseEvent) => void) | undefined;
  private abortListener: (() => void) | undefined;
  private profileId: ProfileId;
  private activeProfile: LoadedProfile | undefined;
  private tokens: Partial<AnnotatedTokens> | undefined;
  /** Set by the first profile switch: from then on the look tokens are those of the switch only. */
  private switched = false;
  private profileOptions: ProfileOptions;
  /** Diagrams of a document loaded with layoutOnLoad that are laid out the first time they are shown. */
  private layoutPending = new Set<string>();
  /** Edited since the document was loaded (any command, undo and redo included); only a new document resets it. */
  private editedSinceLoad = false;
  private fitMode: FitMode;
  private fittedOnce = false;
  private resizeObserver: ResizeObserver | undefined;
  private lastSize = "";
  private lastHistory = "";
  private watermarkRefusal: Diagnostic | undefined;
  private assetProblems: Diagnostic[] = [];
  private assetBase: URL | undefined;
  private assetsChecked = false;
  /**
   * Undo and redo steps kept as whole documents across a profile switch: the new modeler starts with an empty
   * command stack, so the steps of the previous one are replayed into XML snapshots before it is destroyed.
   * `past[0]` is the state one step back, `future[0]` one step forward. A new document or a diagram switch clears them.
   */
  private history: { past: string[]; future: string[] } = { past: [], future: [] };
  private capturing = false;
  /** The opt-in decorations, checked once: absent means the decoration module is never registered. */
  private readonly decorations: DiagramDecorations | undefined;

  constructor(host: HTMLElement, options: BpmnCanvasOptions) {
    // Refused before anything is created, so a bad configuration never leaves a half-built canvas behind.
    this.decorations = options.decorations === undefined ? undefined : readDiagramDecorations(options.decorations);
    this.host = host;
    this.options = options;
    this.hostReadOnly = options.readOnly === true;
    this.profileId = options.profile ?? "";
    this.tokens = options.tokens;
    this.profileOptions = options.profileOptions ?? {};
    this.fitMode = options.fitMode ?? "readable";
    this.baseRevision = options.revision;
    this.root = host.ownerDocument.createElement("div");
    this.root.className = "bpmn-canvas";
    this.root.dataset["bpmnCanvasInstance"] = this.instanceId;
    if (options.watermark?.hidden === true) {
      if (String(options.watermark.license ?? "").trim() !== "") this.root.dataset["bpmnCanvasWatermark"] = "hidden";
      else this.watermarkRefusal = { code: "watermark-refused", severity: "warning", message: "The bpmn.io logo stays visible: hiding it needs watermark.license, the reference of the license that allows it." };
    }
    host.appendChild(this.root);
    const setup: Diagnostic[] = [];
    if (options.assetBase !== undefined) {
      try {
        this.assetBase = assetBaseUrl(options.assetBase);
      } catch (error) {
        setup.push({ code: "asset-load-failed", severity: "error", message: `assetBase is not usable (${errorText(error)}); fonts and images are looked up next to the bundle instead.` });
      }
    }
    if ((options.styles ?? "auto") === "auto") {
      try {
        installStyles(host, options.styleNonce, this.assetBase);
      } catch (error) {
        setup.push({ code: "styles-missing", severity: "error", message: `The canvas styles could not be installed (${errorText(error)}). Set assetBase to the absolute URL of the package's dist/assets/ directory.` });
      }
    }

    if (options.signal) {
      if (options.signal.aborted) this.destroy();
      else {
        this.abortListener = () => this.destroy();
        options.signal.addEventListener("abort", this.abortListener, { once: true });
      }
    }

    const epoch = ++this.epoch;
    this.queue = this.init();
    if (this.watermarkRefusal) {
      const refusal = this.watermarkRefusal;
      void Promise.resolve().then(() => { if (!this.destroyed) this.emit(refusal); });
    }
    for (const d of setup) void Promise.resolve().then(() => this.reportAsset(d));
    const initial = options.xml !== undefined ? this.enqueue(epoch, () => this.applyXml(options.xml as string, options.revision, epoch, options.layoutOnLoad === true)) : this.queue;
    this.ready = initial.then(
      () => undefined,
      () => undefined,
    );
  }

  get state(): CanvasState {
    return this._state;
  }

  private setState(state: CanvasState): void {
    if (this._state === state) return;
    this._state = state;
    this.options.onStateChange?.(state);
  }

  private emit(diagnostic: Diagnostic): void {
    this.options.onDiagnostic?.(diagnostic);
  }

  /** A styles, font or image problem: kept in getDiagnostics(), emitted, and written in the canvas itself. */
  private reportAsset(diagnostic: Diagnostic): void {
    if (this.destroyed) return;
    this.assetProblems.push(diagnostic);
    this.emit(diagnostic);
    const doc = this.root.ownerDocument;
    let box = this.root.querySelector<HTMLElement>(":scope > .bpmn-canvas__asset-notice");
    if (!box) {
      box = doc.createElement("div");
      box.className = "bpmn-canvas__asset-notice";
      box.setAttribute("role", "alert");
      // CSSOM only: the stylesheet may be the missing piece, and a strict CSP refuses style attributes.
      // It never blocks the diagram: the user can keep working under it.
      Object.assign(box.style, { position: "absolute", left: "8px", right: "8px", top: "8px", zIndex: "10", pointerEvents: "none", padding: "8px 10px", background: "#fff4e5", color: "#5f3700", border: "1px solid #e0a050", borderRadius: "4px", font: "13px/1.4 system-ui, sans-serif" });
      this.root.style.position = "relative";
      this.root.append(box);
    }
    const line = doc.createElement("div");
    line.textContent = `BPMN canvas: ${diagnostic.message}`;
    box.append(line);
    if (this.root.getBoundingClientRect().height < 64) this.root.style.minHeight = "120px";
  }

  private scheduleAssetCheck(): void {
    if (this.assetsChecked) return;
    this.assetsChecked = true;
    void this.checkAssets().catch(() => undefined);
  }

  /** After the first import: are the styles applied, and do the icon font and the images load? Canvas-wide, not tied
   * to a document, so only destroy() stops it; a new document does not. */
  private async checkAssets(): Promise<void> {
    const doc = this.root.ownerDocument;
    const win = doc.defaultView;
    const fonts = (doc as Document & { fonts?: FontFaceSet }).fonts;
    if (!win || !fonts) return; // no layout engine (jsdom): nothing to measure
    const external = this.options.styles === "external";
    const styled = (): boolean => win.getComputedStyle(this.root).getPropertyValue("--bpmn-canvas-styles").trim() === "1";
    if (!styled()) await waitForLoad(win, 5000);
    if (this.destroyed || this.assetProblems.some((d) => d.code === "styles-missing")) return;
    if (!styled()) {
      this.reportAsset({
        code: "styles-missing",
        severity: "error",
        message: external
          ? "the stylesheet is not applied: load styles.css from the package, or use styles: \"auto\"."
          : "the styles are not applied: a Content-Security-Policy may block them (pass styleNonce).",
      });
      return;
    }
    let fontLoaded = false;
    try {
      const faces = await fonts.load("14px bpmn");
      fontLoaded = faces.length > 0 && faces.every((f) => f.status === "loaded");
    } catch {
      fontLoaded = false;
    }
    if (this.destroyed) return;
    const where = external ? "next to styles.css" : this.assetBase ? `under ${this.assetBase.href}` : "next to the bundle";
    if (!fontLoaded) {
      let url = "";
      try { url = external ? "" : fontUrl(this.assetBase); } catch { /* no base to resolve against */ }
      this.reportAsset({ code: "asset-load-failed", severity: "error", message: `the BPMN icon font did not load ${url ? `from ${url}` : where}, so palette and marker icons are missing. Set assetBase, or allow it in font-src.` });
    }
    if (external) return;
    let probe = "";
    try { probe = imageUrl("inline-01.svg", this.assetBase); } catch { /* no base to resolve against */ }
    const imageOk = probe !== "" && (await loadImage(win, probe, 8000));
    if (this.destroyed) return;
    if (!imageOk) {
      this.reportAsset({ code: "asset-load-failed", severity: "error", message: `the images did not load ${probe ? `from ${probe}` : where}, so palette icons are missing. Set assetBase, or allow it in img-src.` });
    }
  }

  private assertLive(epoch: number): void {
    if (this.destroyed || epoch !== this.epoch) throw abortError();
  }

  private enqueue<T>(epoch: number, task: () => Promise<T>): Promise<T> {
    const p = this.queue.then(() => {
      this.assertLive(epoch);
      return task();
    });
    this.queue = p.then(
      () => undefined,
      () => undefined,
    );
    p.catch(() => undefined);
    return p;
  }

  /** The options in force with the tokens the shown look receives: a profile switch replaces those tokens. */
  private currentOptions(): BpmnCanvasOptions {
    if (!this.switched) return this.options;
    // The canonical key takes precedence over every token alias, so an empty object masks the construction tokens.
    return { ...this.options, tokens: this.tokens ?? {} };
  }

  private tokensFor(_profile: ProfileId): Partial<AnnotatedTokens> | undefined {
    return switchTokens(lookTokensFromOptions(this.currentOptions()));
  }

  private async init(): Promise<void> {
    try {
      const [engine, profile, layout] = await Promise.all([loadEngine(), loadProfile(this.profileId, this.tokensFor(this.profileId), this.profileOptions, this.options.businessPolicy), this.layoutModules()]);
      this.activeProfile = profile;
      if (this.destroyed) return;
      this.createModeler(engine, profile, layout);
      this.setupResizeObserver();
    } catch (error) {
      if (this.destroyed) return;
      const d: Diagnostic = { code: "import-failed", severity: "error", message: `Engine failed to load: ${String((error as Error)?.message ?? error)}` };
      this.diagnostics = [d];
      this.setState("error");
      this.emit(d);
    }
  }

  /** Creates the modeler for a profile and wires this controller's listeners. Used at start and by setProfile.
   * Synchronous: everything it needs is loaded before, so nothing can be superseded or destroyed meanwhile. */
  private createModeler(engine: Engine, profile: LoadedProfile, layout: unknown[]): ViewerLike {
    const limits = this.options.zoomLimits;
    // The text styles are resolved from the options in force, with the tokens of the current look, and given to the
    // engine before the import, so the external label bounds it computes at import and the drawing share them.
    const text = resolveTextStyles(this.currentOptions());
    const modeler = new engine.Modeler({
      container: this.root,
      additionalModules: [ReadOnlyModule, PaletteSupportModule, ...profile.modelerModules, ...layout, ...(text.titleFontSize === undefined ? [] : [LaneTitleModule]), ...(this.decorations ? [DiagramDecorationsModule] : [])],
      bpmnCanvas: profileConfig(this.instanceId, profile, this.options.paletteColumns, this.options.ioSetSelections, text, this.decorations),
      ...(text.textRenderer ? { textRenderer: text.textRenderer } : {}),
      ...(limits ? { zoomScroll: { ...(limits.min !== undefined ? { minZoom: limits.min } : {}), ...(limits.max !== undefined ? { maxZoom: limits.max } : {}) } } : {}),
    });
    this.modeler = modeler;
    const bus = modeler.get<EventBusLike>("eventBus");
    bus.on("commandStack.changed", (e: { trigger?: string }) => this.onStackChanged(e.trigger));
    bus.on("element.click", (e: { element?: ElementLike; originalEvent?: MouseEvent }) => this.onElementClick(e));
    bus.on("root.set", (e: { element?: ElementLike }) => this.onRootSet(e.element));
    bus.on("keyboard.keydown", 2000, (e: { keyEvent?: KeyboardEvent }) => {
      const ev = e.keyEvent;
      if (!ev) return undefined;
      const stack = modeler.get<CommandStackLike>("commandStack");
      if (isUndo(ev) && !stack.canUndo() && this.history.past.length > 0) {
        this.undo();
        return true;
      }
      if (isRedo(ev) && !stack.canRedo() && this.history.future.length > 0) {
        this.redo();
        return true;
      }
      return undefined;
    });
    this.setupDrilldown(modeler);
    this.setupWheel(modeler);
    this.applyReadOnly();
    return modeler;
  }

  private async layoutModules(): Promise<unknown[]> {
    try {
      const mod = (await import("./layout/index.js")) as unknown as { BpmnCanvasLayoutModule: unknown };
      return [mod.BpmnCanvasLayoutModule];
    } catch {
      return [];
    }
  }

  private removeWheel(): void {
    if (this.wheelListener) this.root.removeEventListener("wheel", this.wheelListener, { capture: this.wheelCapture });
    this.wheelListener = undefined;
  }

  private setupWheel(modeler: ViewerLike): void {
    this.removeWheel();
    const mode = this.options.wheel ?? "zoom";
    if (mode === "zoom") return;
    const zoomScroll = modeler.get<ZoomScrollLike | undefined>("zoomScroll");
    if (mode === "page-scroll") {
      if (!zoomScroll) return;
      zoomScroll.toggle(false);
      this.wheelListener = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const r = this.root.getBoundingClientRect();
        zoomScroll.stepZoom(e.deltaY < 0 ? 1 : -1, { x: e.clientX - r.left, y: e.clientY - r.top });
      };
      this.wheelCapture = false;
      this.root.addEventListener("wheel", this.wheelListener, { passive: false });
      return;
    }
    // zoom-cursor: a plain wheel zooms around the cursor; Ctrl/Meta+wheel and pinch stay native.
    this.wheelListener = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.deltaY === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const r = this.root.getBoundingClientRect();
      this.zoomBy(e.deltaY < 0 ? ZOOM_STEP_IN : ZOOM_STEP_OUT, { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    this.wheelCapture = true;
    this.root.addEventListener("wheel", this.wheelListener, { passive: false, capture: true });
  }

  private setupResizeObserver(): void {
    if (typeof ResizeObserver === "undefined") return;
    this.resizeObserver = new ResizeObserver(([entry]) => {
      const box = entry?.contentRect;
      if (this.destroyed || !box || box.width === 0 || box.height === 0) return;
      const key = `${Math.round(box.width)}x${Math.round(box.height)}`;
      if (key === this.lastSize) return;
      this.lastSize = key;
      if (!this.modeler || this.diagrams.length === 0) return;
      this.modeler.get<CanvasLike>("canvas").resized();
      if (!this.fittedOnce || this.fitMode === "whole") this.applyFit(this.fitMode);
    });
    this.resizeObserver.observe(this.root);
  }

  private removeDrilldown(): void {
    if (this.drilldownListener) this.root.removeEventListener("click", this.drilldownListener, { capture: true });
    this.drilldownListener = undefined;
  }

  /** `event` mode: the drill-down button reports a marker click instead of navigating. */
  private setupDrilldown(modeler: ViewerLike): void {
    this.removeDrilldown();
    if ((this.options.drilldown ?? "native") !== "event") return;
    this.drilldownListener = (e: MouseEvent) => {
      const button = (e.target as Element | null)?.closest?.(".bjs-drilldown");
      if (!button) return;
      e.preventDefault();
      e.stopPropagation();
      const id = button.closest("[data-container-id]")?.getAttribute("data-container-id");
      const element = id ? modeler.get<{ get(id: string): ElementLike | undefined }>("elementRegistry").get(id) : undefined;
      if (element) this.onElementClick({ element, originalEvent: e });
    };
    this.root.addEventListener("click", this.drilldownListener, { capture: true });
  }

  /** The displayed diagram can change without selectDiagram (native drill-down): keep the state true. */
  private onRootSet(root: ElementLike | undefined): void {
    if (this.destroyed || this.loading > 0 || !this.modeler) return;
    const id = (root?.businessObject as { id?: string } | undefined)?.id;
    const diagramId = [...this.planeIds].find(([, element]) => element === id)?.[0];
    if (!diagramId || diagramId === this.activeId) return;
    this.activeId = diagramId;
    if (this.layoutPending.delete(diagramId)) {
      const epoch = this.epoch;
      const modeler = this.modeler;
      void this.enqueue(epoch, () => (this.activeId === diagramId ? this.layoutDeferred(modeler, epoch, diagramId) : Promise.resolve())).catch(() => undefined);
    }
    // Like selectDiagram: snapshots belong to the diagram they were taken on.
    this.resetHistory();
    this.options.onChange?.({ revision: this.lastRevision ?? `${this.instanceId}:${this.revisionCounter}`, baseRevision: this.baseRevision, cause: "diagram-switch", diagramId });
  }

  private onElementClick(e: { element?: ElementLike; originalEvent?: MouseEvent }): void {
    const el = e.element;
    const bo = el?.businessObject;
    if (!el || !bo || !el.parent || !this.options.onElementClick) return;
    const target = e.originalEvent?.target as Element | null | undefined;
    const calledElement = typeof bo.calledElement === "string" && bo.calledElement ? bo.calledElement : undefined;
    this.options.onElementClick({
      id: el.id,
      type: el.type,
      name: typeof bo.name === "string" ? bo.name : "",
      ...(calledElement !== undefined ? { calledElement } : {}),
      marker: !!this.activeProfile?.markerSelectors?.length && !!target?.closest?.(this.activeProfile.markerSelectors.join(", ")),
    });
  }

  private emitHistory(): void {
    if (this.destroyed || this.capturing || !this.options.onHistoryChange) return;
    const state = { canUndo: this.canUndo(), canRedo: this.canRedo() };
    const key = `${state.canUndo}${state.canRedo}`;
    if (key === this.lastHistory) return;
    this.lastHistory = key;
    this.options.onHistoryChange(state);
  }

  private onStackChanged(trigger: string | undefined): void {
    if (this.destroyed || this.capturing) return;
    if (this.loading === 0 && trigger === "execute") this.history.future = [];
    this.emitHistory();
    if (this.loading > 0 || trigger === "clear" || !this.activeId) return;
    this.touched = true;
    this.editedSinceLoad = true;
    const cause: ChangeCause = this.inLayout ? "layout" : trigger === "undo" ? "undo" : trigger === "redo" ? "redo" : "edit";
    this.lastRevision = `${this.instanceId}:${++this.revisionCounter}`;
    this.options.onChange?.({ revision: this.lastRevision, baseRevision: this.baseRevision, cause, diagramId: this.activeId });
  }

  private isEffectivelyReadOnly(): boolean {
    return this.hostReadOnly || this.lossyGate;
  }

  private applyReadOnly(): void {
    const ro = this.isEffectivelyReadOnly();
    this.root.classList.toggle("bpmn-canvas--readonly", ro);
    this.modeler?.get<ReadOnlyService | undefined>("bpmnCanvasReadOnly")?.setReadOnly(ro);
  }

  private async applyXml(xml: string, revision: string | undefined, epoch: number, layoutOnLoad = false): Promise<SetXmlResult> {
    const modeler = this.modeler;
    if (!modeler) return { applied: false, reason: "invalid" };
    this.loading++;
    try {
      const diagnostics: Diagnostic[] = [];
      if (hasXmlComment(xml)) {
        diagnostics.push({ code: "comments-present", severity: "warning", destructive: true, message: "XML comments are dropped on save." });
      }
      let defs: DefinitionsLike;
      try {
        const parsed = await modeler.get<ModdleLike>("moddle").fromXML(xml);
        defs = parsed.rootElement;
        diagnostics.push(...classifyWarnings(parsed.warnings), ...analyzeDefinitions(defs));
      } catch (error) {
        return this.reject(epoch, xml, [{ code: "invalid-xml", severity: "error", message: String((error as Error)?.message ?? error).split("\n")[0] ?? "invalid XML" }]);
      }
      this.assertLive(epoch);
      if ((defs.diagrams ?? []).length === 0) return this.reject(epoch, xml, diagnostics);

      // A new version of the same document (an agent update) keeps the diagram the user is looking at.
      const previous = this.activeId;
      const keep = previous !== undefined && (defs.diagrams ?? []).some((d) => d.id === previous) ? previous : undefined;
      try {
        await modeler.importXML(xml, keep);
      } catch (error) {
        this.assertLive(epoch);
        this.setState("error");
        return this.reject(epoch, xml, [...diagnostics, { code: "import-failed", severity: "error", message: String((error as Error)?.message ?? error).split("\n")[0] ?? "import failed" }]);
      }
      this.assertLive(epoch);
      if (layoutOnLoad) {
        try {
          await this.layoutShown(modeler, epoch);
        } catch (error) {
          if ((error as Error)?.name === "AbortError") throw error;
          this.assertLive(epoch);
          // Nothing half-applied may stay: the document is shown as given.
          await modeler.importXML(xml, keep);
          this.assertLive(epoch);
          diagnostics.push({ code: "load-layout-failed", severity: "warning", message: String((error as Error)?.message ?? error) });
        }
      }

      this.inputXml = xml;
      this.touched = false;
      this.editedSinceLoad = false;
      this.baseRevision = revision;
      this.lastRevision = undefined;
      this.diagnostics = diagnostics;
      // From the document as parsed: bpmn-js adds implicit, id-less diagrams for collapsed sub-processes
      // that have no plane of their own, and those are not diagrams of the document.
      const declared = (defs.diagrams ?? []).filter((d) => typeof d.id === "string" && d.id !== "");
      this.diagrams = declared.map((d) => ({ id: d.id, name: diagramName(d) }));
      this.planeIds = new Map(declared.map((d) => [d.id, d.plane.bpmnElement?.id ?? ""]));
      this.activeId = keep ?? this.diagrams[0]?.id;
      this.history = { past: [], future: [] };
      this.layoutPending = layoutOnLoad ? new Set(this.diagrams.map((d) => d.id).filter((id) => id !== this.activeId)) : new Set();
      this.lossyGate = isLossy(diagnostics) && this.options.allowLossyEdit !== true;
      this.applyReadOnly();
      this.fittedOnce = false;
      this.initialFit();
      this.setState("ready");
      this.emitHistory();
      for (const d of diagnostics) this.emit(d);
      this.scheduleAssetCheck();
      if (this.lossyGate) {
        this.emit({ code: "read-only-lossy", severity: "warning", message: "The document would lose content on save, so it is open read-only. Set allowLossyEdit to edit anyway." });
      }
      return { applied: true };
    } finally {
      this.loading--;
    }
  }

  /** Document not applied. The last good document, if any, stays displayed. */
  private reject(epoch: number, xml: string, diagnostics: Diagnostic[]): SetXmlResult {
    this.assertLive(epoch);
    if (this.diagrams.length === 0) {
      this.inputXml = xml;
      this.diagnostics = diagnostics;
      this.setState("error");
    }
    for (const d of diagnostics) this.emit(d);
    return { applied: false, reason: "invalid" };
  }

  setXml(xml: string, options: SetXmlOptions = {}): Promise<SetXmlResult> {
    if (this.destroyed) return Promise.reject(abortError());
    const rev = options.revision;
    if (rev !== undefined && (rev === this.baseRevision || rev === this.lastRevision)) {
      return Promise.resolve({ applied: false, reason: "echo" });
    }
    const epoch = ++this.epoch;
    return this.enqueue(epoch, () => this.applyXml(xml, rev, epoch, options.layoutOnLoad === true));
  }

  async getXml(): Promise<string> {
    const epoch = this.epoch;
    await this.queue;
    this.assertLive(epoch);
    return this.readXml(epoch);
  }

  /**
   * One consistent capture for an export: the document (pending direct edit committed), the revision, the diagram and
   * the profile shown, and whether the document was edited since it was loaded. Queued like every operation; refused
   * while a pointer interaction (a drag) is in progress.
   */
  snapshot(): Promise<CanvasSnapshot> {
    if (this.destroyed) return Promise.reject(abortError());
    const epoch = this.epoch;
    return this.enqueue(epoch, async () => {
      const dragging = this.modeler?.get<{ context(): unknown } | undefined>("dragging");
      if (dragging?.context()) {
        const e = new Error("A drag is in progress");
        e.name = "InteractionInProgressError";
        throw e;
      }
      const xml = await this.readXml(epoch);
      this.assertLive(epoch);
      return {
        xml,
        revision: this.lastRevision ?? this.baseRevision,
        diagramId: this.activeId,
        profile: this.profileId,
        touched: this.editedSinceLoad,
      };
    });
  }

  private async readXml(epoch: number): Promise<string> {
    const modeler = this.modeler;
    if (!modeler || this.diagrams.length === 0) return this.inputXml;
    const de = modeler.get<DirectEditingLike | undefined>("directEditing");
    if (de?.isActive()) de.complete();
    if (!this.touched) return this.inputXml;
    let xml: string;
    try {
      xml = await this.saveLive(modeler, epoch);
    } catch (error) {
      this.assertLive(epoch);
      const d: Diagnostic = { code: "save-failed", severity: "error", message: String((error as Error)?.message ?? error) };
      this.emit(d);
      throw error;
    }
    this.assertLive(epoch);
    return xml;
  }

  getDiagrams(): readonly DiagramInfo[] {
    return this.diagrams;
  }

  getActiveDiagramId(): string | undefined {
    return this.activeId;
  }

  selectDiagram(id: string): Promise<void> {
    if (this.destroyed) return Promise.reject(abortError());
    const epoch = this.epoch;
    const nav = ++this.navSeq;
    return this.enqueue(epoch, async () => {
      if (nav !== this.navSeq) throw abortError();
      const modeler = this.modeler;
      if (!modeler || !this.diagrams.some((d) => d.id === id)) {
        const e = new Error(`Unknown diagram id "${id}"`);
        e.name = "UnknownDiagramError";
        throw e;
      }
      if (id === this.activeId) return;
      const de = modeler.get<DirectEditingLike | undefined>("directEditing");
      if (de?.isActive()) de.complete();
      this.loading++;
      try {
        await modeler.open(id);
      } finally {
        this.loading--;
      }
      this.assertLive(epoch);
      if (nav !== this.navSeq) throw abortError();
      if (this.layoutPending.delete(id)) await this.layoutDeferred(modeler, epoch, id);
      this.activeId = id;
      // bpmn-js clears the command stack on a diagram switch; the snapshots go with it.
      this.history = { past: [], future: [] };
      this.applyFit(this.fitMode);
      this.emitHistory();
      this.options.onChange?.({ revision: this.lastRevision ?? `${this.instanceId}:${this.revisionCounter}`, baseRevision: this.baseRevision, cause: "diagram-switch", diagramId: id });
    });
  }

  getDiagnostics(): readonly Diagnostic[] {
    return [...(this.watermarkRefusal ? [this.watermarkRefusal] : []), ...this.assetProblems, ...this.diagnostics];
  }

  setReadOnly(value: boolean): void {
    if (this.destroyed) return;
    this.hostReadOnly = value;
    this.applyReadOnly();
  }

  isReadOnly(): boolean {
    return this.isEffectivelyReadOnly();
  }

  getReadOnlyReason(): "host" | "lossy" | undefined {
    return this.hostReadOnly ? "host" : this.lossyGate ? "lossy" : undefined;
  }

  /** First fit after an import: only once the canvas has a size, otherwise the resize observer does it. */
  private initialFit(): void {
    const box = this.root.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) this.applyFit(this.fitMode);
  }

  private applyFit(mode: FitMode, inset?: number): void {
    const modeler = this.modeler;
    if (this.destroyed || !modeler || this.diagrams.length === 0) return;
    const canvas = modeler.get<CanvasLike>("canvas");
    try {
      const shapes = shapesOf(modeler.get<RegistryLike>("elementRegistry").getAll());
      const palette = this.root.querySelector(".djs-palette")?.getBoundingClientRect();
      const left = this.root.getBoundingClientRect().left;
      const measured = palette && palette.width > 0 ? palette.right - left + 8 : 0;
      // The decorations are drawn outside the drawing: the fit has to contain their box too, or a header would be
      // cropped away as soon as the canvas is fitted.
      const activeName = this.diagrams.find((entry) => entry.id === this.activeId)?.name;
      const decorations = this.decorations === undefined ? null : planDecorations(contentBounds(shapes), this.decorations, decorationMetrics(this.activeProfile?.tokens), activeName).bounds;
      const view = initialView(shapes, canvas.getSize(), inset ?? Math.max(measured, (this.activeProfile?.paletteFloor ?? 0)), mode === "whole", decorations);
      if (!view) canvas.zoom("fit-viewport", "auto");
      else canvas.viewbox(view.viewbox);
      this.fittedOnce = true;
    } catch {
      // Geometry unavailable (for instance jsdom): keep the default view.
    }
  }

  fit(options: FitOptions = {}): void {
    this.applyFit(options.mode ?? "whole", options.inset);
  }

  setFitMode(mode: FitMode): void {
    if (this.destroyed) return;
    this.fitMode = mode;
    if (!this.modeler || this.diagrams.length === 0) return;
    const win = this.root.ownerDocument.defaultView;
    const refit = (): void => {
      if (this.destroyed || !this.modeler) return;
      this.modeler.get<CanvasLike>("canvas").resized();
      this.applyFit(mode);
    };
    if (win?.requestAnimationFrame) win.requestAnimationFrame(refit);
    else refit();
  }

  private zoomLimits(): { min: number; max: number } {
    return { min: this.options.zoomLimits?.min ?? DEFAULT_ZOOM_MIN, max: this.options.zoomLimits?.max ?? DEFAULT_ZOOM_MAX };
  }

  getZoom(): number {
    const z = this.modeler && this.diagrams.length > 0 ? this.modeler.get<CanvasLike>("canvas").zoom() : 1;
    return typeof z === "number" ? z : 1;
  }

  zoomTo(scale: number, center: "auto" | { x: number; y: number } = "auto"): void {
    if (this.destroyed || !this.modeler || this.diagrams.length === 0) return;
    const { min, max } = this.zoomLimits();
    this.modeler.get<CanvasLike>("canvas").zoom(Math.min(max, Math.max(min, scale)), center);
  }

  zoomBy(factor: number, center: "auto" | { x: number; y: number } = "auto"): void {
    this.zoomTo(this.getZoom() * factor, center);
  }

  setProfile(profile: ProfileId, tokens?: Partial<AnnotatedTokens>, options?: ProfileOptions): Promise<void> {
    if (this.destroyed) return Promise.reject(abortError());
    const epoch = this.epoch;
    return this.enqueue(epoch, async () => {
      let prepared: PreparedSwitch;
      try {
        prepared = await this.prepareSwitch(epoch, profile, tokens, options ?? {});
      } catch (error) {
        // Nothing has changed yet: once the canvas is destroyed or the switch superseded, any failure here (a module
        // that does not load, a failed save or capture) is an AbortError.
        this.assertLive(epoch);
        throw error;
      }
      // Nothing is written back once the canvas is destroyed or the work superseded.
      this.assertLive(epoch);
      const { engine, next, layout, old, hadDocument, xml, view, captured } = prepared;
      if (hadDocument) {
        this.history = {
          past: [...captured.past, ...this.history.past],
          future: captured.future.length > 0 ? captured.future : this.history.future,
        };
        this.capHistory();
      }
      // Commit point: past it the old modeler is gone, so the switch completes unless the canvas is destroyed. A
      // setXml queued meanwhile runs right after, on the new modeler.
      this.loading++;
      try {
        this.removeWheel();
        this.removeDrilldown();
        old?.destroy();
        this.modeler = undefined;
        this.profileId = profile;
        this.tokens = tokens;
        this.switched = true;
        this.profileOptions = options ?? {};
        const modeler = this.createModeler(engine, next, layout);
        if (hadDocument) {
          await modeler.importXML(xml, this.activeId);
          if (this.destroyed) throw abortError();
          if (view) modeler.get<CanvasLike>("canvas").viewbox({ x: view.x, y: view.y, width: view.width, height: view.height });
        }
      } catch (error) {
        if (this.destroyed || (error as Error)?.name === "AbortError") throw abortError();
        this.setState("error");
        this.emit({ code: "import-failed", severity: "error", message: `Profile switch failed: ${String((error as Error)?.message ?? error)}` });
        throw error;
      } finally {
        this.loading--;
      }
      if (this.destroyed) throw abortError();
      if (hadDocument && this.activeId) {
        this.emitHistory();
        this.options.onChange?.({ revision: this.lastRevision ?? `${this.instanceId}:${this.revisionCounter}`, baseRevision: this.baseRevision, cause: "profile-switch", diagramId: this.activeId });
      }
    });
  }

  /** What a profile switch needs, read before its commit point. Changes nothing but the old stack's position, which
   * captureHistory puts back. */
  private async prepareSwitch(epoch: number, profile: ProfileId, tokens: Partial<AnnotatedTokens> | undefined, options: ProfileOptions): Promise<PreparedSwitch> {
    // The look receives the tokens of the switch, with the text size the options of this canvas state.
    const lookTokens = switchTokens(lookTokensFromOptions({ ...this.options, tokens: tokens ?? {} }));
    const [engine, next, layout] = await Promise.all([loadEngine(), loadProfile(profile, lookTokens, options, this.options.businessPolicy), this.layoutModules()]);
    this.activeProfile = next;
    this.assertLive(epoch);
    const old = this.modeler;
    const hadDocument = !!old && this.diagrams.length > 0;
    let xml = this.inputXml;
    let view: PreparedSwitch["view"];
    let captured: PreparedSwitch["captured"] = { past: [], future: [] };
    if (old && hadDocument) {
      const de = old.get<DirectEditingLike | undefined>("directEditing");
      if (de?.isActive()) de.complete();
      // The displayed DI may have been laid out without touching the input document.
      // Rebuild the profile from the live model, keeping input bytes and edit state intact.
      xml = await this.saveLive(old, epoch);
      this.assertLive(epoch);
      view = old.get<CanvasLike>("canvas").viewbox();
      captured = await this.captureHistory(old, epoch);
      this.assertLive(epoch);
    }
    return { engine, next, layout, old, hadDocument, xml, view, captured };
  }

  /** The load layout of the shown diagram: not an edit (no undo step, no onChange), read-only lifted meanwhile. */
  private async layoutShown(modeler: ViewerLike, epoch: number): Promise<void> {
    const service = modeler.get<BpmnCanvasLayoutService | undefined>("bpmnCanvasLayout");
    if (!service) return;
    const readOnly = modeler.get<ReadOnlyService | undefined>("bpmnCanvasReadOnly");
    const was = readOnly?.isReadOnly() ?? false;
    readOnly?.setReadOnly(false);
    this.loading++;
    try {
      await service.run(() => !this.destroyed && epoch === this.epoch);
      modeler.get<CommandStackLike>("commandStack").clear();
    } finally {
      this.loading--;
      if (!this.destroyed) readOnly?.setReadOnly(was);
    }
  }

  /** First display of a diagram of a document loaded with layoutOnLoad. A failure leaves it as given and says so. */
  private async layoutDeferred(modeler: ViewerLike | undefined, epoch: number, diagramId: string): Promise<void> {
    if (!modeler || modeler !== this.modeler) return;
    try {
      await this.layoutShown(modeler, epoch);
    } catch (error) {
      if ((error as Error)?.name === "AbortError") throw error;
      this.emit({ code: "load-layout-failed", severity: "warning", diagramId, message: String((error as Error)?.message ?? error) });
    }
    this.assertLive(epoch);
  }

  private stack(): CommandStackLike | undefined {
    return this.modeler?.get<CommandStackLike>("commandStack");
  }

  canUndo(): boolean {
    return (this.stack()?.canUndo() ?? false) || this.history.past.length > 0;
  }

  canRedo(): boolean {
    return (this.stack()?.canRedo() ?? false) || this.history.future.length > 0;
  }

  undo(): void {
    if (this.destroyed) return;
    const stack = this.stack();
    if (stack?.canUndo()) stack.undo();
    else if (this.history.past.length > 0 && !this.isEffectivelyReadOnly()) void this.moveHistory("undo").catch(() => undefined);
  }

  redo(): void {
    if (this.destroyed) return;
    const stack = this.stack();
    if (stack?.canRedo()) stack.redo();
    else if (this.history.future.length > 0 && !this.isEffectivelyReadOnly()) void this.moveHistory("redo").catch(() => undefined);
  }

  private resetHistory(): void {
    if (this.history.past.length === 0 && this.history.future.length === 0) return;
    this.history = { past: [], future: [] };
    this.emitHistory();
  }

  /** At most HISTORY_MAX snapshots in all; the steps farthest from the current state go first. */
  private capHistory(): void {
    const { past, future } = this.history;
    while (past.length + future.length > HISTORY_MAX) {
      if (past.length >= future.length) past.pop();
      else future.pop();
    }
  }

  /** The document as XML; once the canvas is destroyed or the work superseded, an AbortError whatever the save did. */
  private async saveLive(modeler: ViewerLike, epoch: number): Promise<string> {
    let xml: string;
    try {
      xml = (await modeler.saveXML({ format: true })).xml;
    } catch (error) {
      this.assertLive(epoch);
      throw error;
    }
    this.assertLive(epoch);
    return xml;
  }

  /** Every undo and redo step of a modeler as XML snapshots; the stack is left where it was and nothing is emitted. */
  private async captureHistory(modeler: ViewerLike, epoch: number): Promise<{ past: string[]; future: string[] }> {
    const stack = modeler.get<CommandStackLike>("commandStack");
    if (!stack.canUndo() && !stack.canRedo()) return { past: [], future: [] };
    const readOnly = modeler.get<ReadOnlyService | undefined>("bpmnCanvasReadOnly");
    const wasReadOnly = readOnly?.isReadOnly() ?? false;
    const save = (): Promise<string> => this.saveLive(modeler, epoch);
    this.capturing = true;
    this.loading++;
    readOnly?.setReadOnly(false);
    // Steps moved away from the starting point: negative = undone, positive = redone. Whatever happens
    // (a failed save included), the stack goes back to where it was before the host gets control again.
    let offset = 0;
    try {
      const past: string[] = [];
      while (stack.canUndo() && past.length < HISTORY_MAX) {
        stack.undo();
        offset--;
        past.push(await save());
        this.assertLive(epoch);
      }
      while (offset < 0) {
        stack.redo();
        offset++;
      }
      const future: string[] = [];
      while (stack.canRedo() && future.length < HISTORY_MAX) {
        stack.redo();
        offset++;
        future.push(await save());
        this.assertLive(epoch);
      }
      while (offset > 0) {
        stack.undo();
        offset--;
      }
      return { past, future };
    } finally {
      try {
        // A destroyed canvas has destroyed its modeler: there is no stack left to put back.
        while (!this.destroyed && offset < 0) {
          stack.redo();
          offset++;
        }
        while (!this.destroyed && offset > 0) {
          stack.undo();
          offset--;
        }
      } finally {
        readOnly?.setReadOnly(wasReadOnly);
        this.loading--;
        this.capturing = false;
      }
    }
  }

  /** One undo or redo step from the snapshots: the document is re-imported on the same diagram and view. */
  private moveHistory(direction: "undo" | "redo"): Promise<void> {
    const epoch = this.epoch;
    return this.enqueue(epoch, async () => {
      const modeler = this.modeler;
      if (!modeler || this.diagrams.length === 0) return;
      // Queued before a lock: a locked document is never changed.
      if (this.isEffectivelyReadOnly()) return;
      const target = direction === "undo" ? this.history.past[0] : this.history.future[0];
      if (target === undefined) return;
      const current = await this.saveLive(modeler, epoch);
      this.assertLive(epoch);
      // The re-import below clears the native stack: its remaining steps (redo steps when going back, undo steps
      // when going forward) become snapshots first, so no step is lost when crossing from native to snapshots.
      const native = await this.captureHistory(modeler, epoch);
      this.assertLive(epoch);
      const view = modeler.get<CanvasLike>("canvas").viewbox();
      this.loading++;
      try {
        try {
          await modeler.importXML(target, this.activeId);
        } catch {
          this.assertLive(epoch);
          await modeler.importXML(target);
        }
      } finally {
        this.loading--;
      }
      this.assertLive(epoch);
      modeler.get<CanvasLike>("canvas").viewbox({ x: view.x, y: view.y, width: view.width, height: view.height });
      if (direction === "undo") {
        this.history.past.shift();
        this.history.future = [current, ...native.future, ...this.history.future];
      } else {
        this.history.future.shift();
        this.history.past = [current, ...native.past, ...this.history.past];
      }
      this.capHistory();
      this.inputXml = target;
      this.touched = false;
      this.editedSinceLoad = true;
      this.lastRevision = `${this.instanceId}:${++this.revisionCounter}`;
      this.emitHistory();
      if (this.activeId) this.options.onChange?.({ revision: this.lastRevision, baseRevision: this.baseRevision, cause: direction, diagramId: this.activeId });
    });
  }

  autoLayout(): Promise<LayoutResult> {
    if (this.destroyed) return Promise.reject(abortError());
    const epoch = this.epoch;
    return this.enqueue(epoch, async () => {
      const modeler = this.modeler;
      const service = modeler?.get<BpmnCanvasLayoutService | undefined>("bpmnCanvasLayout");
      if (!modeler || !service || this.diagrams.length === 0) {
        this.emit({ code: "layout-unsupported", severity: "warning", message: "No document is displayed, so there is nothing to lay out." });
        return { changed: 0, skipped: [] };
      }
      if (this.isEffectivelyReadOnly()) {
        this.emit({ code: "layout-unsupported", severity: "warning", message: "The canvas is read-only." });
        return { changed: 0, skipped: [] };
      }
      this.inLayout = true;
      try {
        const result = await service.run(() => !this.destroyed && epoch === this.epoch);
        this.assertLive(epoch);
        if (result.changed === 0 || result.skipped.length > 0) {
          this.emit({ code: "layout-unsupported", severity: "warning", ids: result.skipped, message: result.changed === 0 ? "Nothing could be laid out." : `${result.skipped.length} element(s) were not placed.` });
        }
        return result;
      } catch (error) {
        this.assertLive(epoch);
        if ((error as Error)?.name === "AbortError") throw error;
        this.emit({ code: "layout-failed", severity: "error", message: String((error as Error)?.message ?? error) });
        throw error;
      } finally {
        this.inLayout = false;
      }
    });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.history = { past: [], future: [] };
    this.epoch++;
    this.navSeq++;
    if (this.options.signal && this.abortListener) this.options.signal.removeEventListener("abort", this.abortListener);
    this.removeWheel();
    this.removeDrilldown();
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    try {
      this.modeler?.destroy();
    } finally {
      this.modeler = undefined;
      this.root.remove();
      this.setState("destroyed");
    }
  }
}

export function createBpmnCanvas(host: HTMLElement, options: BpmnCanvasOptions = {}): BpmnCanvasHandle {
  return new CanvasController(host, options);
}

/** Snapshots kept across profile switches, past and future together; each is a full copy of the document. */
const HISTORY_MAX = 100;

type Engine = Awaited<ReturnType<typeof loadEngine>>;
type LoadedProfile = Awaited<ReturnType<typeof loadProfile>>;

interface PreparedSwitch {
  engine: Engine;
  next: LoadedProfile;
  layout: unknown[];
  old: ViewerLike | undefined;
  hadDocument: boolean;
  xml: string;
  view: { x: number; y: number; width: number; height: number } | undefined;
  captured: { past: string[]; future: string[] };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function waitForLoad(win: Window, ms: number): Promise<void> {
  if (win.document.readyState === "complete") return new Promise((r) => win.setTimeout(r, 50));
  return new Promise((resolve) => {
    const done = (): void => { win.removeEventListener("load", done); resolve(); };
    win.addEventListener("load", done);
    win.setTimeout(done, ms);
  });
}

function loadImage(win: Window, url: string, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new (win as Window & typeof globalThis).Image();
    const timer = win.setTimeout(() => resolve(false), ms);
    img.onload = () => { win.clearTimeout(timer); resolve(true); };
    img.onerror = () => { win.clearTimeout(timer); resolve(false); };
    img.src = url;
  });
}
