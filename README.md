# @sentropic/bpmn-canvas

## Injected compatibility policy

Business recognition, attachment, measurements, look values, navigation and codec facts are caller data.
The package supplies no compatibility defaults. Read an explicit business-policy/1 record with
`readBusinessPolicy(text)`, then pass it as `businessPolicy` to canvas, static render, workshop and codec
options. A look selector is an alias from that record. Preview cards and toolkit entries accept the same
data through `renderOptions`; their cache distinguishes those inputs.

`createLegacyAdapter(policy)` binds the compatibility readers to a snapshot of that record. This record
is independent of a compiled profile; native profile consumers evaluate their compiled profile directly.
Codec callers also supply their descriptor package and its declared `descriptorId`. No descriptor is
registered by default. Ambiguous Process IO creation requires an explicit set selection. Moving a 0.3
caller to this model is a checklist, not a rename: see `docs/migration-0.3-to-0.4.md`.

Older compatibility examples below describe caller-owned data. Bracketed LX references identify a
category from the migration inventory rather than a value supplied by this package.


A BPMN 2.0 editing canvas built on [bpmn-js](https://github.com/bpmn-io/bpmn-js):
framework-independent core, optional React and assistant-ui adapters.

Status: 0.6.0. The API below is implemented and tested but not frozen (0.x). Changes: see
[Upgrading from 0.3](#upgrading-from-03), [Upgrading from 0.2](#upgrading-from-02) and
[Upgrading from 0.1](#upgrading-from-01).

## Demo

**[Try it in the browser](https://rhanka.github.io/bpmn-canvas/)**: the complete canvas in an app. The workshop
(multi-tab document, Annotated and BPMN looks, editing, undo, auto-layout, import and export) sits next to an
assistant-ui chat whose assistant is simulated (no model, no network): it drafts processes as tool calls with a
preview card (`/assistant-ui` adapter), opens them in the canvas, arranges the open diagram and switches looks.

The same diagram drawn by the static renderer (`renderDiagrams`, no editing engine, plain SVG), in the `standard`,
`legend` (its default look, no token) and `colored` looks:

<p align="center"><img src="https://raw.githubusercontent.com/rhanka/bpmn-canvas/main/docs/demo/standard.svg" alt="standard look: upstream bpmn-js notation" width="100%"></p>
<p align="center"><img src="https://raw.githubusercontent.com/rhanka/bpmn-canvas/main/docs/demo/legend.svg" alt="legend look: the default Custom look" width="100%"></p>
<p align="center"><img src="https://raw.githubusercontent.com/rhanka/bpmn-canvas/main/docs/demo/colored.svg" alt="colored look: upstream notation recoloured by tokens" width="100%"></p>

Diagrams: reference models B.1.0, C.4.0 and C.5.0 of the OMG BPMN Model Interchange Working Group
([bpmn-miwg-test-suite](https://github.com/bpmn-miwg/bpmn-miwg-test-suite)), CC BY 3.0 (changes listed in
`THIRD_PARTY_NOTICES.md`). The images show B.1.0: two sub-processes (expanded and collapsed), three call activities,
two lanes and a second pool. The live demo runs on the sealed synthetic policy; the three images above are renders
of the 0.3 looks. The generator produced them with 0.3 and refuses at 0.4 without those looks (`profile-symbol`);
the live app is built by `node scripts/build-demo.mjs`.

```ts
import { createBpmnCanvas } from "@sentropic/bpmn-canvas";

const canvas = createBpmnCanvas(document.getElementById("host")!, {
  xml,
  onChange: ({ revision, cause }) => { /* signal only: pull with getXml() */ },
  onDiagnostic: (d) => console.warn(d.code, d.ids),
});
await canvas.ready;               // never rejects
const saved = await canvas.getXml();
canvas.destroy();                 // valid in every state, idempotent
```

The BPMN XML is authoritative. The canvas never generates DI, never lays out on import, and
never calls the network.

## Entry points

| Import | Content |
|---|---|
| `@sentropic/bpmn-canvas` | `createBpmnCanvas`, `renderDiagrams`, `analyzeXml`. Importable without a DOM; the engine loads when a canvas or render is created. |
| `@sentropic/bpmn-canvas/react` | `<BpmnCanvas>` (the canvas alone) and `<BpmnWorkshop>` (the complete editor). Optional peer: `react` 19 (qualified with 19.3.0). |
| `@sentropic/bpmn-canvas/assistant-ui` | `createBpmnToolkit`, `BpmnToolCard`. Structural coupling only: no import of `@assistant-ui/react`. Checked against 0.15.22. |
| `@sentropic/bpmn-canvas/layout` | Pure swimlane layout: `layoutProcess`, `parseProcesses`, `textWidth`, `wrapText`. |
| `@sentropic/bpmn-canvas/io` | Draw.io and Sparx codecs: `exportDiagram`, `importDiagram`, `encodeDrawio`, `decodeDrawio`, `bpmnGraph`, `graphBpmn`, `validateNativeBpmn`, `IoError`. Needs a browser DOM (or jsdom). |
| `@sentropic/bpmn-canvas/styles.css` | The same CSS the canvas installs itself, for `styles: "external"` hosts. |
| `@sentropic/bpmn-canvas/browser` | The self-contained browser build (ESM), see [Browser / CDN](#browser--cdn). `/browser/iife` is the same as a script-tag global. |

## Contract

- **Handle.** `createBpmnCanvas` returns synchronously. `ready` resolves after the first load
  attempt whatever its outcome. `state` is `loading | ready | error | destroyed`.
- **Superseded work.** A `setXml`, `selectDiagram`, `autoLayout` or `getXml` that is superseded or pending at
  `destroy()` rejects with an `AbortError`. A later `setXml` supersedes every earlier operation; a later
  `selectDiagram` supersedes earlier ones. Operations otherwise run in order.
- **Exact bytes.** While no command has run since the last `setXml`, `getXml()` returns the input
  bytes. After any command, even an undo back to the base, it returns the serialiser output.
- **Revisions.** `onChange` carries `revision` (local content token) and `baseRevision` (the host
  revision of the last `setXml`). Re-sending an emitted or applied revision to `setXml` is an echo and is
  ignored, so undo and camera survive a host round trip. `diagram-switch` changes no content revision.
- **Diagram switch.** `selectDiagram` is the native bpmn-js `open()` on one imported document. It
  clears the undo stack: there is no undo across a diagram switch.
- **Read-only.** Enforced by veto at this instance's command stack, with direct editing cancelled and
  palette and context pad hidden. Zoom, scroll and diagram switch keep working.
- **Isolation.** No prototype patch, no storage, no global, no fixed DOM or SVG id. Each instance
  prefixes what it creates. Styles install once per root node; the font is declared at document level.
- **Wheel.** `wheel: "page-scroll"` lets the page scroll and zooms on Ctrl/Meta + wheel only.

## Supported inputs

| Input | Behavior |
|---|---|
| Valid BPMN with full DI | Editable. |
| Several diagrams, repeated names, several pools, message flows, shared root elements, collapsed sub-process with its own plane | Editable. Whole document, native `open()`; nothing is sliced or merged. |
| Extension attributes and `extensionElements` / `di:extension` content | Preserved, except `mixed-extension-content` content (see the `mixed-extension-content` row below). |
| Element outside `extensionElements` that bpmn-moddle cannot read (`unparsable-content`), reference to a missing id (`unresolved-reference`), duplicate id (`duplicate-id`), XML comment (`comments-present`) | **Read-only by default**, with a diagnostic naming the ids. Saving would drop that content. `allowLossyEdit: true` overrides. |
| Mixed foreign extension content (`mixed-extension-content`): a generic extension element with both direct non-whitespace text and child elements | **Read-only by default**, with a diagnostic naming the wrapper owner when available (and the diagram when available for `di:extension`). Saving can move text before its children and may change whitespace, whether the text originally came before or after a child; the original interleaving cannot be recovered. Keep the original XML to preserve the order. `allowLossyEdit: true` overrides. |
| No `BPMNDiagram` | State `error`, diagnostic `missing-di` with the undrawn ids. DI is not generated. `getXml()` returns the input. |
| Some elements without shape or edge | Editable, diagnostic `partial-di` with the ids. |
| `ioSpecification` without `inputSet`/`outputSet` | Editable, diagnostic `incomplete-io-specification`. It is invalid against the OMG schema and is reported, never fixed silently. |
| Malformed XML | `invalid-xml`. An initial one leaves the handle in `error`; a later `setXml` returns `{applied:false, reason:"invalid"}` and keeps the last good document. |

Diagnostic codes: `invalid-xml`, `import-failed`, `import-warning`, `unresolved-reference`,
`unparsable-content`, `duplicate-id`, `comments-present`, `mixed-extension-content`, `missing-di`, `partial-di`, `edge-label-collision`,
`incomplete-io-specification`, `filtered-small`, `render-failed`, `layout-unsupported`,
`layout-failed`, `read-only-lossy`, `save-failed`, `watermark-refused`, `styles-missing`, `asset-load-failed`.

On import, `edge-label-collision` warns when a stored edge path intersects the interior of another element's
explicit external label bounds in the same diagram. The warning by itself leaves the document editable.
IDs are ordered edge first, label owner second. The document limit is 100 distinct pairs counted per plane,
so 100 collision warnings means at least 100 pairs. Handle the new code in exhaustive `DiagnosticCode` switches.

## Profiles

A look is selected by the injected alias, not by a built-in name: `profile: "look-annotated"` draws the
annotated look, `profile: "look-recolor"` the recolor look, `profile: "look-plain"` the upstream notation.
Defaults are the injected look's `tokens`; the [migration guide](docs/migration-0.3-to-0.4.md) lists every
removed default and its injected replacement.

One look ships: `profile: "legend"` draws the 0.3 legend look with no `businessPolicy` (its own palette,
metrics, layout and the 0.3 `legend-*` class names in the live canvas and in the exported SVG;
`tokens.fontSize` still applies on top), and an injected `businessPolicy` still wins.

## The workshop (`/react`)

`<BpmnWorkshop>` is a complete, generic editor around the canvas: toolbar, diagram tabs, busy veil, format switch,
export and import. No UI library is needed on the host: the menu, the tabs and the icons are part of the package.

```tsx
import { BpmnWorkshop } from "@sentropic/bpmn-canvas/react";

<BpmnWorkshop
  xml={xml}
  revision={revision}
  onXmlChange={(next, change) => { setXml(next); setRevision(change.revision); }}
  readOnly={busy}
  formats={[{ id: "annotated", label: "Annotated", profile: "look-annotated", tokens }, { id: "bpmn", label: "BPMN", profile: "look-recolor" }]}
  labels={{ undo: "Annuler", export: "Exporter" /* …every text is a prop */ }}
/>
```

- **Toolbar** (`role="toolbar"`): undo and redo (disabled until there is something to undo, following the canvas
  history), zoom out and in, a fit menu (fit, 50 %, 100 %), auto-layout, the format menu (only when more than one
  `formats` entry is given), export (BPMN, Draw.io, Sparx) and import, plus a `toolbarTrailing` slot.
- **Tabs**: one per diagram (`tablist`, `tab`, `tabpanel`, roving tabindex, arrows, Home and End, with wrapping).
  A click on a sub-process marker or drill-down button opens the diagram `resolveTarget(click, diagrams, activeId)`
  returns. The default looks at the called element, then at the exact name; a host can bring its own, fuzzier rule.
- **Busy** (`readOnly`): editing is locked, the canvas is `inert`, a veil with a status message covers it and the toolbar
  is disabled. Navigation by tabs is the host's choice, not the veil's.
- **Format**: switching recreates the modeler with the same document, diagram and view; Undo and Redo keep working.
  `format` and `onFormatChange` make it controlled; the host persists the choice if it wants to.
- **Export** serializes the current model as BPMN, Draw.io or Sparx; a refusal is shown as an alert and nothing is
  downloaded. `onDownload(file)` replaces the default Blob link.
- **Import** (a file field): native BPMN or Draw.io. With `onImport(result)` the host receives the validated result and
  stores it; without it the workshop applies it to its own canvas. Fidelity notices and refusals are shown as messages.
- **Documents**: `onXmlChange(xml, change)` is called after every edit with the complete document (pulled once per
  change, in order). Pass the xml and the `revision` back so the echo is ignored and the undo stack survives. The `ref`
  gives `{ getXml(), canvas }`; `getXml()` waits for pending saves.
- **Links** inside the editor are inert, except the bpmn.io badge, which stays visible and active.
- **Texts**: `labels` is a typed set of every string (English by default, `DEFAULT_LABELS`). **Theme**: CSS custom
  properties `--bpmn-workshop-bg`, `-fg`, `-muted`, `-border`, `-accent`, `-focus`, `-hover`, `-radius`, with light and dark
  defaults, visible focus rings and a forced-colors mode. It works inside a shadow root and under React StrictMode.

## Draw.io and Sparx (`/io`)

```ts
import * as io from "@sentropic/bpmn-canvas/io";

// Initialize once with the same envelope configuration in Node and the browser.
io.initializeCodecs({ host: "my-editor", sparx: { exporter: "my-editor", exporterVersion: "1" } });

const { rootElement: definitions } = await io.parseDefinitions(await canvas.getXml());
// The caller supplies a complete, laid-out, immutable snapshot of every page.
const bytes: Uint8Array = await io.export(definitions, "drawio");
const xml = new TextDecoder().decode(bytes);
const result = await io.importDiagram(text); // { xml, projected, fidelity }
const titles = io.listDiagrams(xmlInput).map((d) => d.name); // diagram, else process, else "Diagram N"
```

- `parseDefinitions(xml)` registers the shared semantic descriptor, returns `{ rootElement, elementsById, warnings }`,
  and rejects invalid required semantics and unknown namespace versions. On a successful parse, `warnings` is a
  validated `readonly Diagnostic[]` — including `mixed-extension-content` when a generic extension element mixes
  direct non-whitespace text with child elements — while `createModdle().fromXML` keeps returning raw reader warnings.
  `createModdle()` exposes descriptor-aware
  `create`, `fromXML` and `toXML` operations for model authoring; use `parseDefinitions` for validated wire input.
  `[LX-DS-2]` and `[LX-DS-2]` are exported, and the verbatim descriptor is available at
  `@sentropic/bpmn-canvas/[LX-DS-2]`. Register it under `[LX-DS-4]` when using another moddle instance.
- `export(definitions, format)` returns `Promise<Uint8Array>` containing UTF-8 bytes. The caller supplies the filename
  and MIME type. `bpmn` serializes the current moddle graph, including extensions and DI; whitespace and namespace
  spelling may change. `drawio` and `sparx` project semantic IDs, references, roles, lane membership and orders from
  that graph and use its DI for geometry. The exporter never normalizes, lays out or repairs a model.
- Formatted exports preserve the reference codecs' cell/element order, IDs, styles, geometry, anchors, page links,
  rounding and escaping. They support one pool per page, tasks, collapsed sub-processes, call activities,
  start/end/throw events, exclusive/parallel gateways, data objects/inputs/outputs, `[LX-MK-1]` and `[LX-MK-2]` annotations,
  sequence flows and data/document links. All pages need complete valid DI. Unsupported content or missing required
  facts refuses the whole conversion with an `IoError` carrying a stable `code` and offending `ids`.
- Semantic metadata lives in `[LX-DS-1/LX-DS-4]` within `extensionElements`: `order`, `laneRef`, `direction`, `label`,
  `primaryAssociationRef` and `processRef`. References identify elements by ID; DI positions and names do not supply
  these facts. Keep this metadata consistent with edits before exporting.
- Envelope configuration is fixed once with `initializeCodecs`: `host`, `drawio.agent` (omitted unless supplied),
  `sparx.exporter` and `sparx.exporterVersion` (defaults `bpmn-canvas` / `0.4.0`). A later different initialization
  throws `invalid-configuration`; caller mutation cannot change the fixed configuration.
- **Migration from 0.3:** `exportDiagram`, `readFacts`, `ExportFacts` and `ServedFile` are removed. Export accepts a
  moddle Definitions, with no `facts`, `processJson`, `served`, `touched`, `inputXml` or per-call envelope options.
  The generic Draw.io export option (`drawio.codec`) and exact-input BPMN passthrough are removed. Parse with the
  descriptor, prepare all pages and call `export(definitions, format)`; decode the returned bytes only if text is needed.
- Importing Draw.io decodes pages (raw or compressed) and regenerates BPMN: ids and DI are regenerated, data links
  become associations, HTML labels become text. The regenerated BPMN is valid against the OMG schema (flow elements
  before artifacts, every root element before the diagrams). Native BPMN is validated by importing every diagram
  in an off-screen viewer and is returned unchanged.
- Raw and decompressed input is bounded (8 MiB by default, `maxBytes`), and DTDs and entities are refused.
- Import/projection options carry file-format names so a host can keep reading files written by earlier tools: `kindAttribute`
  (default `bpmnKind`), `legacyKindAttributes`, `host`, `targetNamespace`.

## View, zoom and navigation (0.2)

- `fitMode: "readable" | "whole"` and `fit({ mode, inset })`: `whole` fits the whole diagram; `readable` fits it when
  it stays readable, otherwise zooms on the start of the process. The canvas observes its own size: the first
  fit happens once it has one, later resizes keep the user's view in `readable`, and `whole` re-fits on every
  resize. `setFitMode(mode)` re-fits after a layout change (maximise, minimise).
- `zoomTo(scale)`, `zoomBy(factor)`, `getZoom()`, and `zoomLimits: { min, max }` (defaults 0.2 and 4).
- `wheel: "zoom-cursor"`: a plain wheel zooms around the cursor (x1.15 in, x0.87 out, within the limits);
  Ctrl/Meta+wheel and pinch stay native. `"page-scroll"` and `"zoom"` are unchanged.
- `onElementClick({ id, type, name, calledElement?, marker })`: fires for clicks on elements, also when read-only,
  never for the empty canvas. `marker` is true for a click on a sub-process expansion marker (annotated look)
  or on the bpmn-js drill-down button (every look). The host decides what a marker click means, for
  instance a lookup by `name`/`calledElement` followed by `selectDiagram(id)`.
- `drilldown: "native" | "event"`: `native` (default) lets bpmn-js navigate to the sub-process plane; the active
  diagram follows and `onChange` fires with cause `diagram-switch`. `event` reports the drill-down click as a marker
  click and navigates nowhere.
- `onHistoryChange({ canUndo, canRedo })`: fires when undo/redo availability may have changed, including after a
  diagram or profile switch, so toolbar buttons need no polling.
- `setProfile(profile, tokens?)`: changes the look without changing the document. The modeler is recreated
  with the same XML, active diagram and viewbox; read-only is kept. Undo and redo keep working across the switch:
  the previous steps are replayed into document snapshots and one step back re-imports the previous snapshot on the
  same diagram and view (`onChange` cause `undo`/`redo`). Edits made after the switch stay native steps; crossing
  from them to the snapshots keeps every redo step. At most 100 snapshots are kept in all (undo and redo together, the
  farthest dropped first); each is a full copy of the document, so memory grows with document size. A new edit drops
  the redo steps; a new document, a diagram switch (tabs or the drill-down into a sub-process) or `destroy()` drops
  them all. A step queued before `setReadOnly(true)` does not run on the locked document. If the capture fails, the
  switch rejects and the canvas, its undo stack and its revision stay as they were. `onChange` fires
  with cause `profile-switch` and no new content revision. If nothing was edited, `getXml()` still returns the
  input bytes. A switch pending at `destroy()` rejects with an `AbortError`.
- Per-call look tokens on `createBpmnCanvas` and `renderDiagrams`: see "Annotated look" below; the
  category aliases `annotatedTokens`, `recolorTokens` and `AnnotatedTokens` are equivalent.

## Layout

`autoLayout()` re-positions existing DI in one undo step and returns `{ changed, skipped }`. Boundary events stay
on the border of their host, on the same side and at the same fraction along it, and the connections that start or
end on them are routed afresh, all in the same command. Data stores, groups and pools without `processRef` are listed
in `skipped`, not moved. Never runs implicitly, never creates DI.

`@sentropic/bpmn-canvas/layout` exposes the pure layout (`layoutProcess`, `parseProcesses`, `textWidth`, `wrapText`)
with no modeler. `layoutProcess` also runs in Node. It is checked against two golden cases produced by the original
Python implementation of the algorithm: nodes, labels, applications, lanes, pool, connections, edges and edge
labels are identical.

## Static render

`renderDiagrams(xml, { profile?, minSize?, signal?, textRenderer?, decorations? })` returns one SVG per diagram and
a diagnostic for every diagram it did not return, including `filtered-small`. It needs a browser DOM.

## Text size

`textRenderer: { defaultStyle?, externalStyle? }` enlarges the text of the interactive canvas and of the static
render. The fields are the bpmn-js `TextRenderer` style (`fontFamily`, `fontSize`, `fontWeight`, `lineHeight`),
given field by field; a field left out keeps the engine default. `defaultStyle` is the text inside its shape
(task, sub-process, annotation, collapsed pool), `externalStyle` the labels placed outside it (event, gateway,
sequence flow, data object). The styles reach bpmn-js before the document is imported, so the bounds computed at
import for an external label are the bounds of what is drawn: a single-line label is `1.2 x fontSize` high,
rounded up (17 px at 14 px).

```ts
createBpmnCanvas(host, { xml, textRenderer: { defaultStyle: { fontSize: 15 }, externalStyle: { fontSize: 14 } } });
renderDiagrams(xml, { profile: "look-annotated", textRenderer: { defaultStyle: { fontSize: 15 } } });
```

- The look-token `fontSize` (`tokens.fontSize`, or any token alias) derives both styles: `defaultStyle.fontSize` at that size, `externalStyle.fontSize`
  one point less. A style given in `textRenderer` wins field by field, for the field it sets:
  `{ tokens: { fontSize: 16 }, textRenderer: { externalStyle: { fontSize: 13 } } }` draws the default
  text at 16 px and the external labels at 13 px, and `{ tokens: { fontSize: 16 }, textRenderer:
  { defaultStyle: { fontSize: 15 } } }` draws the default text at 15 px while the external labels stay at
  the token-derived 15 px. Only without a look-token size does an explicit default size carry the external
  labels, one point under it.
- Lane and pool titles are drawn two points above the default text (17 px at 15 px), on every profile. The
  annotated look, which draws its own header columns at `t.fontSize + 2`, takes the same default size, and the flat
  drawing of the recolour look writes its task text and annotations at the default size too.
- With neither option the drawing is untouched: no module is added, the engine keeps its defaults, and the package
  has no text size of its own, so the saved SVG is byte-identical to the one a canvas without the option draws.
  `setProfile` keeps the styles of the instance, and the tokens it is given derive the sizes of a canvas created
  without any.

## Diagram decorations

`decorations` adds three things to a drawing, all opt-in: a header above the diagram (a title, a title block of
label/value rows, a banner), a symbol key below or beside the diagram, and a closed dashed frame for a plain text
annotation in place of the bracket of the engine. It is accepted by `createBpmnCanvas` and by `renderDiagrams`.

```ts
const decorations = {
  header: {
    title: "Review of the sample flow",
    banner: { text: "Draft for review" },
    titleBlock: { width: 240, height: 84, fields: [{ label: "Reference", value: "A-1024" }] },
    gap: 16,
  },
  symbolKey: { entries: [{ symbol: "task", caption: "Task" }, { symbol: "event", caption: "Event" }] },
  note: { enabled: true, style: { dash: "6 4" } },
};
createBpmnCanvas(host, { xml, decorations });
renderDiagrams(xml, { decorations: { ...decorations, symbolKey: { ...decorations.symbolKey, placement: "right" } } });
```

- `header.title` is the caller's text, or `{ fromDiagramName: true }` to draw the name the document stores for the
  diagram. Without a title, a title block or a banner the header is not drawn. `header.banner.height` fixes the band,
  `header.titleBlock.width`/`height` are the size of the cartouche, `header.gap` the space between header and diagram.
- `symbolKey.entries` names one symbol (`task`, `subprocess`, `event`, `gateway`, `external`, `data`, `document`,
  `application`, `lane`, `pool`, `note`) and its caption. `placement` is `below` (default) or `right`, `enabled: false`
  draws none. The key is laid out in rows and wraps at the width of the diagram.
- `note.enabled` draws a plain text annotation as a closed dashed frame with its text inside. An annotation that a
  role of the injected policy claims keeps the drawing of that role.
- Every part takes a `style`: `fill`, `stroke`, `strokeWidth`, `color`, `fontFamily`, `fontSize`, `fontWeight`; the
  symbol key adds `symbolSize`, `columnGap`, `rowGap`, the note frame adds `dash` and `padding`. A field left out
  follows the look tokens of the drawing, else a neutral default.
- The decorations are drawn in the layer of the diagram, so the exported viewBox contains them and the fit of the
  live canvas keeps them in view; nothing is drawn over a diagram element.
- The configuration is a closed shape: an unknown field, a missing dimension or a text that is not a string is
  refused with an error that names the field (`decorations.header.titleBlock.width must be …`), synchronously from
  `createBpmnCanvas` and as a rejected promise from `renderDiagrams`.
- Without the option nothing is drawn and no module is registered, so the drawing is byte-identical to the one of a
  canvas created without decorations; `decorations: {}` draws nothing either.

## Testing a host with vitest

bpmn-js ships ES modules whose relative imports have no file extension, which Node cannot resolve natively. Vitest
therefore must process the package instead of loading it as an external dependency:
`test: { server: { deps: { inline: ["@sentropic/bpmn-canvas"] } } }`. The canvas needs SVG APIs that jsdom lacks (`getBBox`,
`getTotalLength`, `transform`, `createSVGMatrix`, ...): polyfill them in the test setup; jsdom has no layout, so geometry cannot be
asserted there, only DOM and state.

## Styles and CSP

`styles: "auto"` installs the CSS once per root node (document or shadow root) at mount and honors
`styleNonce`. For a strict CSP use `styles: "external"` and load `styles.css`. Fonts and images
are separate files under `dist/assets/` (no `data:` URI), so `img-src` and `font-src` need no `data:`.
They are resolved next to the module; `assetBase` (absolute URL of the package's `dist/assets/`) overrides that.
After the first import the canvas checks that its styles apply and that the font and images load; a failure
is a diagnostic (`styles-missing`, `asset-load-failed`) and a notice inside the canvas (it does not block
editing), never a blank or iconless canvas without explanation.

## Browser / CDN

`dist/browser/` holds a self-contained build for pages without a bundler, loadable from any CDN that serves
the npm package files as they are (jsDelivr, unpkg):

- `bpmn-canvas.min.js` (ESM) and `bpmn-canvas.iife.min.js` (script tag, global `BpmnCanvas`), minified,
  with source maps. All runtime dependencies are inside (bpmn-js, diagram-js, bpmn-moddle,
  bpmn-auto-layout, tiny-svg and theirs).
- Content: the framework-free API, that is `createBpmnCanvas`, `renderDiagrams`, `analyzeXml`, the
  look-token helpers, `/layout` and `/io`. The React and assistant-ui adapters are not in it.
- Fonts and images stay files under `dist/assets/`, resolved next to the bundle: any versioned CDN path
  works, with no `data:` URI and no network call of its own. Fonts and mask images are fetched with CORS,
  which jsDelivr and unpkg send.
- `dist/browser/sri.json` gives, for that version, each file's size (raw and brotli) and its
  `integrity` hash (sha384). At 0.2: about 768 kB raw, 188 kB brotli. The source maps name
  the sources without embedding them.
- Licenses of every bundled package: `dist/browser/bpmn-canvas.licenses.txt`.

```html
<script type="module">
  import { createBpmnCanvas } from "https://cdn.jsdelivr.net/npm/@sentropic/bpmn-canvas@<version>/dist/browser/bpmn-canvas.min.js";
  const canvas = createBpmnCanvas(document.getElementById("host"), { xml, profile: "look-annotated" });
</script>

<!-- or, as a global -->
<script src="https://cdn.jsdelivr.net/npm/@sentropic/bpmn-canvas@<version>/dist/browser/bpmn-canvas.iife.min.js"
        integrity="<sha384 from sri.json>" crossorigin="anonymous"></script>
<script>BpmnCanvas.createBpmnCanvas(document.getElementById("host"), { xml });</script>
```

- Pin an exact version and take the `integrity` value from that version's `sri.json`.
- The IIFE finds its assets from its own `<script src>`. Inlined (no `src`: concatenated into another file,
  or written into an `iframe srcdoc`, as an agent-supplied HTML panel does) it cannot locate itself: pass
  `assetBase`, the absolute URL of the package's `dist/assets/` on the CDN:
  `createBpmnCanvas(host, { xml, assetBase: "https://cdn.jsdelivr.net/npm/@sentropic/bpmn-canvas@<version>/dist/assets/" })`.
  Without it the canvas shows an `asset-load-failed` notice naming the URL it tried.
- Strict CSP, no `'unsafe-inline'` and no `data:`: `script-src <cdn>; style-src 'nonce-…' <cdn>;
  font-src <cdn>; img-src <cdn>` with the `styleNonce` option, or `styles: "external"` with
  `<link rel="stylesheet" href="<cdn path>/dist/styles.css">` (no nonce needed). No `connect-src` is needed.
- Stability: 0.x. The browser build follows the package version; its file names, global name and content
  may change before 1.0.

The test `tests/browser-dist.browser.test.mjs` serves the packed package from a second origin under a
nested versioned path and loads only the minified file: ESM, IIFE, strict CSP with nonce, strict CSP with
the external stylesheet, the IIFE inlined in an `iframe srcdoc` under `connect-src 'none'` with `assetBase`,
each with the annotated look, an edit read back through `getXml()` and the watermark option. It also checks the
visible diagnostics: inlined without `assetBase`, `assetBase` to a missing directory, stylesheet not loaded.

## Errors and edge cases

| Situation | Result |
|---|---|
| `setXml` superseded by a later `setXml`, or pending at `destroy()` | Rejects with an `AbortError`. |
| Any `setXml`, `selectDiagram`, `autoLayout` or `getXml` after `destroy()` | Rejects with an `AbortError`. |
| `selectDiagram(id)` with an id that is not in the document | Rejects with an error named `UnknownDiagramError`. |
| `setXml` with invalid XML or a document without DI | Resolves `{ applied: false, reason: "invalid" }`, emits the diagnostics, keeps the last good document. |
| `setXml` with a revision already applied or emitted | Resolves `{ applied: false, reason: "echo" }`; nothing is re-imported. |
| Initial `xml` invalid | `createBpmnCanvas` still returns a handle, in state `error`; `ready` resolves. |
| `autoLayout` on a read-only canvas, or with nothing placeable | Resolves `{ changed: 0, skipped }` and emits `layout-unsupported`. |
| `autoLayout` while the canvas is destroyed or the document replaced | Rejects with an `AbortError`; nothing is moved. |
| `getXml()` while nothing is displayed | Returns the last XML the host supplied. |
| Styles not applied after the first import (`styles.css` not loaded, or blocked by a CSP) | `styles-missing` (error), reported once and written in the canvas itself. |
| Icon font or images not loadable (wrong `assetBase`, inlined bundle without `assetBase`, `font-src`/`img-src`) | `asset-load-failed` (error) naming the URL, reported once and written in the canvas. The diagram stays editable. |

## Upgrading from 0.3

0.4 injects the compatibility data 0.3 used to ship. Every 0.3 default has a replacement in the business
policy; nothing is kept. What changed, row by row, is listed in
[`docs/migration-0.3-to-0.4.md`](docs/migration-0.3-to-0.4.md): the removed defaults and their injected
replacement, the legacy adapter, the published names that stay, and the artifacts that never shipped.
A host that stays on `^0.3.0` or `~0.3.0` keeps resolving 0.3.0, which stays published and unchanged.

## Upgrading from 0.2

0.3 changes the default look of the `legend` profile and the outcome of superseded work; entries, types and methods
are unchanged.

- `[LX-TH-6]` is now the reference look (see the profile section below): a canvas of that profile
  without tokens draws black lines, a beige task gradient, red events, green gateways, yellow external processes and
  documents, red dashed links and white lane headers. To keep the 0.2 neutral look, pass the neutral values, which
  remain the defaults of the other built-in look; give them as its look tokens: `[LX-TH-6]` (exported by
  `@sentropic/bpmn-canvas/browser`).
- `dataLinkArrow` defaults to `false` in the legend profile (plain dashed task input and output links); pass `true`
  for the BPMN arrow head.
- `docLink` follows `link`, and `laneHeaderFill` follows `laneFill`, only when the host names `link` or `laneFill`
  without them; otherwise both keep their defaults.
- The colored profile is unchanged: neutral defaults, only the named tokens recolour.
- Undo and redo now survive `setProfile` (format switch in the workshop); they were lost in 0.2.
- A new version of the same document (`setXml`, an agent update) keeps the active diagram when it still exists;
  0.2 went back to the first diagram.
- `getXml()` (and `WorkshopHandle.getXml()`) now rejects with an `AbortError` when a later `setXml` supersedes it,
  while it waits for pending work or while it saves; 0.2 returned the XML of the replaced document, or emitted
  `save-failed` for it. Treat that `AbortError` as nothing to save, not as a failure: the newer document came from
  the host. `BpmnWorkshop` does so for `onXmlChange`, and `onSaveError` no longer receives it.
- Work interrupted by `destroy()` or superseded by a later `setXml` (a profile switch before it replaces its
  modeler, an undo or redo across a switch, `autoLayout`) writes nothing back and emits nothing: no snapshot, no
  `onChange`, no diagnostic, no layout step; `setProfile` and `autoLayout` reject with an `AbortError`. A profile
  switch already replacing its modeler completes, and the `setXml` runs right after it.

## Upgrading from 0.1

0.2 keeps every 0.1 entry and call, and changes some behaviour and types:

- Wider unions: `ProfileId` (`colored`), `WheelMode` (`zoom-cursor`), `ChangeCause` (`profile-switch`),
  `DiagnosticCode` (new codes, including `watermark-refused`, `styles-missing`, `asset-load-failed`). Exhaustive
  `switch` statements may need a case.
- `BpmnCanvasHandle` has new methods (`zoomTo`, `zoomBy`, `getZoom`, `setFitMode`, `setProfile`): host mocks
  implementing it need them.
- The first view is `fitMode: "readable"` (was the upstream fit-viewport); `fit()` fits the whole diagram beside
  the palette.
- `getDiagrams()` lists the diagrams of the document only: bpmn-js's implicit, id-less planes are left out.
- New entries `/io`, `/layout`, `/browser`, `/browser/iife`; images of the CSS are files, no longer `data:` URIs.

## Known limitations

- No DI generation, no Draw.io or Sparx export, no PNG/PDF export, no server-side rendering, no BPMN
  execution, no complete BPMN conformance claim.
- No undo across a diagram switch (`open()` clears the stack).
- Layout does not reposition data stores, groups or pools without a `processRef`; it lists them in `skipped`.
- The assistant-ui adapter is structural and renders static previews; the host mounts the editable canvas.
- The Sentropic mount adapter and a diagram-core projection are not part of this version.
- Only React 19.3.0 and assistant-ui 0.15.22 are qualified.
- The palette (creating elements) is mouse-driven: bpmn-js has no keyboard creation, so full keyboard editing is
  not claimed. The workshop's toolbar, menus, tabs, import and export are keyboard-operable.
- Accessibility was checked with axe-core and real keyboard input in Chromium; no screen reader and no other
  browser engine was tried.
- The workshop has no persistence of its own: the chosen format, the document and the downloads belong to the host.
  There is no BPMN-in-Color popover, no `onModeler` escape hatch and no snapshot callback (use the `ref`).
- The format menu appears only when more than one `formats` entry is given.
- The recolor look changes colours only: no `strokeWidth`, no gradient (`taskFillEnd`), no fonts, and groups and
  plain markers keep the upstream colours. Only nine palette entries of the upstream palette are recoloured.
- The annotated palette icons are monochrome masks: only line colours feed them, not fills.
- Layout parity with the original Python implementation is proven on two golden cases only; boundary events have no
  golden because the original does not handle them.
- Draw.io import regenerates ids and DI and turns data links into associations (declared in `fidelity`).

## The bpmn.io logo

bpmn-js draws a bpmn.io logo in the corner of every canvas, and its license requires it to stay visible. This package keeps
it visible and active by default, for every consumer.

A host that holds a license allowing it to hide the logo can ask for that, explicitly:

```ts
createBpmnCanvas(host, { xml, watermark: { hidden: true, license: "<your license reference>" } });
// React: <BpmnCanvas watermark={{ hidden: true, license: "..." }} />, <BpmnWorkshop watermark={...} />
```

- `license` is a reference the host supplies (a contract or a license identifier). The package does not check it and does not
  judge it: **whether hiding the logo is allowed is the host's responsibility**, and so is the license it needs.
- Without a non-blank `license` the request is refused: the logo stays, and a `watermark-refused` diagnostic (warning) is
  reported through `onDiagnostic` and `getDiagnostics()`.
- It is a creation-time option (for the React components, changing it recreates the canvas). It hides the logo of that
  instance only. The static renderer `renderDiagrams` draws no logo.

## License

MIT for this package's own source. The bpmn.io watermark required by bpmn-js stays visible and
linked on every instance by default (see below to hide it under a license that allows it). Third-party terms, including the OFL-1.1 BPMN font and Adobe AFM metrics,
are in `THIRD_PARTY_NOTICES.md` and `licenses/`.

## Annotated look

Opt-in look: `createBpmnCanvas(host, { profile: "look-annotated", annotatedTokens })` and
`renderDiagrams(xml, { profile: "look-annotated", annotatedTokens })`. Looks are selected by the injected
alias, and defaults are the injected look's `tokens`. Without tokens the canvas draws the injected look as
the policy defines it; any token overrides it. The removed defaults and their injected replacements are
listed in the [migration guide](docs/migration-0.3-to-0.4.md).

### Tokens

The look-token option is a `Partial` of the token type. Missing keys use the injected defaults. Two conveniences: `stroke` feeds
every `*Line` and `flow` you did not name, `fill` feeds `taskFill`; `taskFillEnd` is derived from `taskFill`
when you do not name it. An explicit per-type value always wins. The category names `annotatedTokens`,
`recolorTokens` and `AnnotatedTokens` are aliases of the published look-token options and type documented above.

| Group | Keys |
|---|---|
| Text | `fontFamily`, `fontSize`, `text`, `headerText` (pool and lane header columns), `labelText` (labels outside their shape) |
| Strokes | `strokeWidth`, `stroke`, `flow` (sequence flows), `link` (associations, data links), `docLink` + `docLinkDash` (associations to a `[LX-MK-1]`; default: same as `link`, `5 5`; arrow head via `docLinkArrow`) |
| Task | `taskLine`, `taskFill`, `taskFillEnd` (horizontal gradient from `taskFill` to `taskFillEnd`) |
| Event, gateway | `eventLine`, `eventFill`, `gatewayLine`, `gatewayFill` |
| Pool, lane | `poolLine`, `poolFill`, `laneLine`, `laneFill`, `laneHeaderFill` (header column, default: `laneFill`) |
| External call, external input, process output | `externalLine`, `externalFill` |
| `[LX-MK-1]` annotation | `docLine`, `docFill` |
| Task input and output (data object) | `dataLine`, `dataFill` |
| `[LX-MK-2]` annotation (component box) | `appLine`, `appFill` |

Optional tokens (all omitted from the required `tokens` list in `business-policy.schema.json`; accepted in `presentation.looks[].tokens` and as runtime `tokens` overrides):

| Token | Allowed values | Default when absent | Effect |
|---|---|---|---|
| `docLinkArrow` | `"none" \| "open" \| "triangle-open"` | Renderer: `"triangle-open"` with `classification.metadata`, `"none"` without. `relationPaints`: `"triangle-open"`. | Arrow head on `[LX-MK-1]` associations in the annotated renderer (without metadata, applies when `associationDirection="One"`). For configured (`classification.metadata`) `document` associations, `drawio` emits `startArrow=none;endArrow=none;endFill=0;` (`"none"`), `startArrow=none;endArrow=open;endFill=0;` (`"open"`), or `startArrow=none;endArrow=block;endFill=0;` (`"triangle-open"`), and `sparx` sets `associationDirection="None"` for `"none"` or `"One"` otherwise. Without metadata, neither export applies `docLinkArrow`. |
| `dataLinkDash` | String matching `^\d+(?:\.\d+)?(?: +\d+(?:\.\d+)?)*$` | `"5 5"` | `stroke-dasharray` on data links in the annotated renderer and `dashPattern` in `drawio` for configured data relations. When set on an unconfigured data association with `dataLinkArrow: true`, the renderer uses an `"open"` arrow instead of `"filled"`. |
| `roleLabelCase` | `"none" \| "upper"` | `"none"` (unchanged) | Case of role lane headers in the annotated renderer (`bpmn:Lane` with no `kindPath` value or equal to `metadata.role`). |
| `appLabelCase` | `"none" \| "upper"` | Role rule's `labelCase` (unchanged for `"none"`) | Case of `[LX-MK-2]` application box labels in the annotated renderer, layout input and formatted exports. Setting it turns on fitted multiline box sizing. |
| `appLabelWeight` | Integer `1..1000` | `700` (bold: `weight >= 600`) | `font-weight` of fitted multiline application boxes in the annotated renderer, bold metric selection for layout/export sizing, and `fontStyle=1`/`0` in `drawio`. Setting it turns on fitted multiline box sizing. |
| `gatewayLabelWeight` | Integer `1..1000` | Unset (upstream renderer) | `fontWeight` of external labels on `bpmn:Gateway` shapes in the annotated renderer. |
| `branchLabelText` | Non-empty color string | `labelText` | Fill color of external labels on `bpmn:SequenceFlow` connections starting from a `bpmn:Gateway` in the annotated renderer. |
| `branchLabelCase` | `"none" \| "upper"` | `"none"` (unchanged) | Case of external labels on `bpmn:SequenceFlow` connections starting from a `bpmn:Gateway` in the annotated renderer. |
| `branchLabelWeight` | Integer `1..1000` | Unset (upstream renderer) | `fontWeight` of external labels on `bpmn:SequenceFlow` connections starting from a `bpmn:Gateway` in the annotated renderer. |

A BPMN-in-Color fill or stroke set on an element in the XML wins over the token (and a DI `color:color` wins over `branchLabelText`).

### Relation and label presentation

Relation classification and presentation are opt-in through `business-policy/1` entries and the optional tokens above:

- `classification.metadata` switches on configured relation classification, companion admission, and JSON-metadata reading from `documentation` elements. Required keys: `kindPath`, `actorPath`, `labelPath` (non-empty string arrays), and three distinct non-empty strings `external`, `role`, `reference`. Optional `normalization`: `externalLaneName`, `referenceLaneName`, `referenceParticipantName`, `externalCalls` (`"all" | "marked"`).
- `presentation.callMarker` (`{ value, className }`) sets `data-marker` and the marker class on call activities in the annotated renderer, and enables grouped application presentation when paired with `classification.metadata`.
- `presentation.layout.reservedBands` configures reserved bands and link routing (`poolGap`, `referenceInset`, `itemGap`, `attachmentInset`; optional `referenceMargin`, `referenceDepartureOffset`, `itemDepartureOffset`, `hostApproachOffset`, `routeBelowApplication`, `dataOrder: "diagram"`). When omitted while `classification.metadata` is set, layout derives default band geometry from `channel`, `poolHeader`, `groupGap` and `attachmentInset: 8`.

One classifier (`classifyAssociation` in `src/internal/business-policy.ts`) is shared by layout input (`processModel.ts`), the annotated renderer (`presentation/annotated/style.ts`) and formatted export (`io/reference-model.ts`). It classifies `bpmn:Association` elements from stored `associationDirection`, endpoint kinds and external-lane eligibility; `bpmn:SequenceFlow` and `bpmn:Data*Association` map to `sequence` and `data`:

| Kind | Match | Annotated renderer | `drawio` export | `sparx` export |
|---|---|---|---|---|
| `sequence` (flow) | `bpmn:SequenceFlow` (conditional/default stay upstream in the annotated renderer) | Solid `flow` stroke, filled arrow | `flowTail` | `bpmn:sequenceFlow` |
| `trigger` | `bpmn:Association`, `associationDirection="One"`, `call` → `start` or `end` → `call` | Solid `flow` stroke, filled arrow; joins flow column layout when bands are active | `flowTail`, `endArrow=block;endFill=1;dashed=0;` | `bpmn:association`, `associationDirection="One"` |
| `data` | `bpmn:DataInputAssociation` / `bpmn:DataOutputAssociation`, or (with metadata) `bpmn:Association`, `associationDirection="One"`, external-lane `call` → `port-in` or `port-out` → external-lane `call` | `link` stroke, `dataLinkDash` (default `5 5`), arrow `none` if `dataLinkArrow: false` else `open` (unclassified `Data*Association` uses `filled` when `dataLinkArrow: true` and `dataLinkDash` is absent) | `linkTail`, `dashed=1;dashPattern=…`, `endArrow=none` or `open` (`endFill=0`) for configured links | `bpmn:association`; configured links set `associationDirection` (`None` / `One`) |
| `document` | `bpmn:Association`, `associationDirection="One"`, with either endpoint on a `[LX-MK-1]` annotation | `docLink` stroke, `docLinkDash` (default `5 5`), arrow `docLinkArrow` (`triangle-open` with metadata, `none` without) | `linkTail`, `dashed=1;dashPattern=…`, `endArrow` from `docLinkArrow` (`none` / `open` / `block;endFill=0`) | `bpmn:association`; configured links set `associationDirection` (`None` / `One`) |
| `neutral` | `bpmn:Association` with `associationDirection` absent or `"None"` | `link` stroke (with metadata), `1 2` dash, no arrow; with metadata, draws `metadata.labelPath` text at the polyline midpoint | `linkTail`, `startArrow=none;endArrow=none;endFill=0;dashed=1;dashPattern=1 2;` | `bpmn:association`, `associationDirection="None"` (configured links) |

Other `associationDirection` values are not classified by `classifyAssociation`. In the annotated renderer and layout input, an unclassified association with an endpoint on a `[LX-MK-1]` falls back to document/link styling; in formatted export, unsupported directed associations are refused with `unsupported-element`.

**Application boxes.** With `classification.metadata` and at least one configured presentation feature (`presentation.callMarker` or any of the nine optional tokens), multiple `[LX-MK-2]` annotations on one activity are joined with newlines into one fitted multiline box in the annotated renderer and formatted export, using the same `measureApplication` sizing as layout (and `appLabelCase` / `appLabelWeight` when set). In `processModel.ts`, `metadata` alone already joins them for layout. Without grouping enabled, formatted export refuses multiple application annotations on one activity (`unsupported-element`), and setting only `appLabelCase` or `appLabelWeight` keeps separate fitted multiline boxes in the annotated renderer.

**Formatted `drawio` export.**

- **Companion page.** Admitted only for `drawio` when `classification.metadata` is set and a `bpmn:Collaboration` has two participants referencing distinct root processes: one process and its sole empty lane are both marked `metadata.reference` at `metadata.kindPath`, the process is non-executable (raw `isExecutable` neither `"true"` nor `"1"` after trimming), has no `flowElements`, `artifacts` or nested lanes, and is not referenced by another collaboration. It renders as a second pool/lane in the same page holding the `[LX-MK-1]` document annotations.
- **Lane identity.** In `drawio`, the companion lane is keyed by numeric index (`page.lanes.length`), so it never collides with a main-process lane sharing its name; regular lanes remain keyed by `lane.name`. Layout returns `laneIds` when bands are active and any lane has an `id`.
- **Edge styles.** Configured associations (and `data` links touching an unlaned/undirected configured item) emit explicit `startArrow`, `endArrow`, `endFill`, `dashed` and `dashPattern` values from the shared relation paints, and formatted export rejects disagreeing edge endpoints or multiple DI edges on those relations.

Without these policy entries and optional tokens, existing output is unchanged.

Minimal `business-policy/1` fragment (place `metadata` under `classification`, and `callMarker` / `layout.reservedBands` under `presentation`):

```json
{
  "classification": {
    "metadata": {
      "kindPath": ["kind"],
      "actorPath": ["actor"],
      "labelPath": ["label"],
      "external": "external",
      "role": "role",
      "reference": "reference"
    }
  },
  "presentation": {
    "callMarker": { "value": "external-call", "className": "external-call-marker" },
    "layout": {
      "reservedBands": {
        "poolGap": 24,
        "referenceInset": 30,
        "itemGap": 10,
        "attachmentInset": 8
      }
    }
  }
}
```

Minimal runtime tokens example:

```json
{
  "docLinkArrow": "triangle-open",
  "dataLinkDash": "7 4",
  "roleLabelCase": "upper",
  "appLabelCase": "none",
  "appLabelWeight": 700,
  "gatewayLabelWeight": 700,
  "branchLabelText": "#123456",
  "branchLabelCase": "upper",
  "branchLabelWeight": 700
}
```

### Palette action ids

The annotated palette replaces the default palette. Each entry carries a stable `data-action` equal to its
id, from `presentation.palette.entries`; there is no package default and no exported id list. The icon CSS
ships with the package (monochrome masks, SVG files under `dist/assets/inline/`) and only matches
`data-action^="annotated."`; recolor with `--bpmn-canvas-annotated-icon` and
`--bpmn-canvas-annotated-accent`. The package styles one entry per action, under the id
`annotated.<action>`, for `start`, `end`, `intermediate-event`, `task`, `subprocess`, `external-process`,
`gateway-or`, `gateway-and`, `data-input`, `data-output`, `external-input`, `process-output`, `document`,
`application`, `lane` and `sequence-flow`; a caller palette uses the same ids to get the package icons.

### Navigation markers

The collapsed sub-process `[+]` and the external-process icon carry `data-marker` and the marker class:
`legend-marker` in the built-in legend look, `annotated-marker` in the injected looks, both styled by the
package palette CSS. The lib's CSS lets a click land on the marker itself and keeps the body of the element
selectable and draggable, so a host can tell a body click from a marker click. A host that resolves diagrams
from marker clicks supplies its own rule through the workshop resolver prop or `businessPolicy.navigation`.

## Palette layout and icon colours

- `paletteColumns: 1 | 2 | "auto"`: one column, two columns, or the diagram-js default (`auto`, which switches to two
  columns when the canvas is short). The choice survives resizes, read-only toggles and `setProfile`. The measured
  palette width (48 px in one column, 94 px in two) is what `fit` keeps clear.
- For the annotated and recolor looks the palette icons take their colour from tokens, through variables
  set on the canvas root (`--bpmn-canvas-annotated-icon-start`, `-end`, `-intermediate` and the
  matching `-task`, `-subprocess`, `-external`, `-gateway`, `-data`, `-document`, `-application`, `-lane`,
  `-pool`, `-flow`, `-accent` and `-glyph` from the look's tokens). They are set with the CSSOM, so a strict
  `style-src` CSP is not violated, and they are scoped to one instance. In the recolor look the upstream
  palette entries carry the class `bpmn-canvas--recolor`.

## Recolor look

`profile: "look-recolor"` keeps the **upstream bpmn-js notation** and recolours it per element kind from tokens. The
upstream renderer draws every element, its inner decorations and its markers; this look only chooses the
`fill` and `stroke` it is given, then sets the text colour. No geometry changes, so inclusive, event-based and
complex gateways, boundary events, groups, data stores and transactions keep their upstream notation.

```ts
createBpmnCanvas(host, { xml, profile: "look-recolor", recolorTokens: { taskLine: "#1f3a5f", taskFill: "#eaf1fb", flow: "#37475a" } });
renderDiagrams(xml, { profile: "look-recolor", recolorTokens });
await canvas.setProfile("look-recolor", recolorTokens);
```

- **Tokens** are the 33 look-token fields; any subset is accepted and missing keys fall back to the injected
  defaults (`stroke` feeds every `*Line` and `flow` not given; `fill` feeds `taskFill`). With **no token at
  all** the look adds no module and draws exactly like the upstream renderer.
- **Kinds**: task (every activity except call activity), event, gateway, pool, lane, external (call activity, data
  input and output), data (data object and data store), doc and app (text annotations starting `[LX-MK-1]` / `[LX-MK-2]`),
  flow (sequence and message flows), link (associations and data associations). Plain annotations use `stroke`; groups
  keep the upstream colours. Text uses `text`, pool and lane titles use `headerText`, external labels use `labelText` (default: `text`).
- Only the tokens the host names recolour: a kind whose token is missing keeps the upstream colour.
- Colours set on an element itself (BPMN-in-Color) keep priority over the tokens.
- Markers (arrowheads, message-flow ends, conditional markers) are created by the upstream renderer with the flow
  colour and with ids unique to the instance, so two instances with different tokens never share one.
- Not applied: `strokeWidth` (it would also change the inner decorations), `taskFillEnd` (no gradient is drawn) and the
  font tokens. The `[LX-MK-1]`/`[LX-MK-2]` background is the only thing added to the upstream drawing: a fill on the existing
  annotation box.
