# Changelog

## 0.6.0

- **Breaking**: Node 26 or later is required (`engines.node` >=26); CI, Pages and release run on Node 26; dev
  tooling moves to vitest 5 (`@types/node` ^26.6.12, `vitest` ^5.1.2; `tinypool` removed). `vite` stays on 7
  because `vitest` 5 declares `vite` `^6.4.0 || ^7.0.0 || ^8.0.0` as a peer dependency. `npm test` sets
  `NODE_OPTIONS=--test-reporter=tap` so child `node --test` runs emit TAP on Node 26.
- Dependencies: the lockfile moves `vite` from 7.3.6 to 7.3.8.
- Docs: the README documents the relation and label presentation tokens, and states that an unclassified
  association with an endpoint on a documentation annotation falls back to document/link styling.

## 0.5.1

- Fixed: text no longer breaks inside a word. `wrapText` and every text fit built on it (layout label boxes,
  application boxes, document heights) break lines at spaces and explicit newlines only; a word wider than the
  width stays whole on its own line. In the annotated look, an external label drawn in the gateway or branch
  weight or case of the look tokens is measured in that weight and case: its box is widened around the
  BPMNLabel centre, with the same top, instead of wrapping into lines below the stated height, and the height
  grows only when a break at spaces is still needed. A label without BPMNLabel is at least as wide as its
  longest word. The static render, the live canvas and the layout share these lines and boxes. The formatted
  (`drawio`) export keeps the BPMNLabel of a gateway label drawn in another weight when the text already fits it
  (wrapped at spaces at the stated width, within the stated height), and widens its label width otherwise, with
  the measure of the drawing (bold from weight 600). The stored BPMNLabel bounds are not rewritten. Labels the
  look does not restyle in weight or case (a colour token alone, or the engine weight in the stored case) keep
  the 0.5.0 output exactly: the engine box and lines, including the engine breaks at hyphens and inside a word
  wider than the box, in the look colour that applies to them (`branchLabelText` on a branch label, else
  `labelText`) or in the colour the document gives the label.

## 0.5.0

- Added: the `decorations` option of `createBpmnCanvas` and `renderDiagrams`, an opt-in set of diagram
  decorations drawn in the layer of the diagram: a `header` above it (a `title`, either the caller text or
  `{ fromDiagramName: true }` for the name the document stores; a `titleBlock` cartouche of caller-defined
  label/value rows at caller-defined dimensions; a `banner` of caller content above them), a `symbolKey` of
  caller-defined entries and captions placed `below` or `right` of the diagram, and a `note` frame that draws
  a plain text annotation as a closed dashed rectangle instead of the bracket of the engine. Every part takes
  a `style` and falls back to the look tokens of the drawing. The decorations sit inside the exported viewBox
  and inside the viewport the fit of the live canvas sets. The configuration is a closed shape, refused with
  an error that names the field. Nothing is drawn without the option: no module is registered and every
  existing output stays byte-identical.
- Added: configured relation and label presentation in the annotated look, opt-in through the business policy
  and the look tokens. Flow, trigger, data, document and neutral relations are classified once (layout,
  rendering and formatted export share the classification) and drawn with their own markers and dashes. New
  optional tokens: `docLinkArrow`, `dataLinkDash`, `roleLabelCase`, `appLabelCase`, `appLabelWeight`,
  `gatewayLabelWeight`, `branchLabelText`, `branchLabelCase` and `branchLabelWeight`. One multiline application
  box is fitted per activity. The formatted (`drawio`) export admits the configured companion page, keeps lane
  identity and writes per-kind edge styles. Without these policy entries and tokens, the output is unchanged.

## 0.4.1

- Added: the built-in `legend` profile. `renderDiagrams(xml, { profile: "legend" })` and
  `createBpmnCanvas(host, { profile: "legend", xml })` draw the 0.3 legend look with no `businessPolicy`:
  its palette, text metrics, swimlane layout, palette entries, export styles and class names. The live
  canvas carries the 0.3 `legend-*` class names and defs ids as it draws, and every SVG exported from it
  carries them too, each `url(#…)` and `href="#…"` reference resolved. The package palette CSS styles both
  class families; its marker hit-area rules stay inside the canvas. `tokens`/`textRenderer` apply on top,
  `legendTokens` stays a deprecated alias of `tokens`, and an injected `businessPolicy` still wins. The data
  ships as `policy/reference-look.json`.
- Changed: the look data ships the generic notation vocabulary as 0.3.0 did, the `[App]` and `[Doc]`
  annotation tags and the palette titles included. Only company, brand and product names were neutralised;
  colours and generic tags are not names.

## 0.4.0

Compatibility data is injected instead of shipped; see `docs/migration-0.3-to-0.4.md`.

- Added: `readBusinessPolicy`, `validateBusinessPolicy`, `createLegacyAdapter`, the io model API
  (`parseDefinitions`, `createModdle`, `listDiagrams`, `importDiagram`, `export`), and the profile
  entries (`presentation.looks`, `presentation.palette`, `presentation.layout`, `metrics`,
  `classification`, `navigation`, `exportFacts`).
- Added: the `textRenderer` option (`defaultStyle`, `externalStyle`) on `renderDiagrams` and
  `createBpmnCanvas`, derived from the look-token `fontSize` when given; lane and pool titles are drawn
  two points above the default text. Without either option the output is unchanged.
- Changed: the injected mechanism and the category names; the palette action-id prefix
  (`annotated.<action>`) and the CSS variables under category names
  (`--bpmn-canvas-annotated-icon`, `--bpmn-canvas-annotated-accent`,
  `--bpmn-canvas-annotated-glyph`).
- Removed: the 0.3 look ids, the default token tables, the annotation role markers, the text metrics
  tables and the width-table export, the layout dimensions behind `./layout`, the layout input item
  vocabulary, the palette entries and the `./browser` token and palette exports, the reference export
  styles, the draw.io decode rules, the 0.3 default resolver, the DOM classes and renderer service
  names, and the 0.3 attachment retarget. Also removed: the package palette entries and the
  action-id export.
- Not shipped: the descriptor subpath, the descriptor and checksum exports, the packed layout corpus
  and the workshop `navigation` prop.

## 0.3.0

See [Upgrading from 0.2](README.md#upgrading-from-02).

## 0.2.0

See [Upgrading from 0.1](README.md#upgrading-from-01).

## 0.1.0

Initial release.
