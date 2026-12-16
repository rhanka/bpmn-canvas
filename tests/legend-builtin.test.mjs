// The look 0.3 shipped, back as a built-in of 0.4 without any injected policy.
//
// (a) the data the package ships is a valid injected policy, and it declares the DOM class prefix its
//     consumers style;
// (b) `profile: "legend"` resolves to that data with no `businessPolicy`, and to nothing else: every other
//     profile id still gets `profile-symbol` without a policy, and an explicit policy always wins;
// (c) byte parity: the drawings of the two demo files equal what the published 0.3.0 package draws, in the
//     same browser run and on the same diagrams, apart from the ids bpmn-js generates per run (normalised
//     below) and the one attribute 0.4 sets explicitly on the sub-process marker (`pointer-events="all"`,
//     whose inline style already carries the rule, so the drawing is the same);
// (d) the [App]/[Doc] annotation tags draw exactly what the published 0.3.0 package draws, same run: the tag
//     prefixes the annotation data, the linked one badges its activity, neither tag appears in the drawing;
// (e) the LIVE canvas (createBpmnCanvas) carries the 0.3 `legend-*` class names and defs ids as well, an
//     export from it (`modeler.saveSVG()`) carries them too with every reference resolved, and a real click
//     on a marker hit area still reaches it and is reported as a marker click;
// (f) the text-size option works on top of it: every drawn size grows by the same 3 px the fixture look
//     grows by, the strings stay the same once line wrapping is ignored, and the restored classes stay;
// (g) the saved-SVG rewrite gives `href` and `xlink:href` fragments the look ids as well, so no reference to
//     a renamed def can dangle;
// (h) the built-in data is frozen through, so a consumer cannot change the shared default between two
//     resolutions of `profile: "legend"`;
// (i) the palette CSS styles a marker hit area inside the canvas only: a host element carrying the same
//     attribute keeps the host's own styling.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInBrowser } from "./browser/harness.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

const { validateBusinessPolicy } = await import(root + "dist/index.js");
const { BUILTIN_LOOK, BUILTIN_CLASS_PREFIX, claimsProfile } = await import(root + "dist/internal/builtin-look.js");
const { selectLook } = await import(root + "dist/internal/legacy-policy.js");
const { tokensFromOptions } = await import(root + "dist/internal/engine.js");
const { withLookClasses } = await import(root + "dist/internal/look-classes.js");

/** The saved SVG without what changes from one run to the next, and without the one attribute 0.4 adds. */
const stable = (svg) =>
  svg
    .replace(/ pointer-events="all"/g, "")
    .replace(/bc[a-z0-9]{5,12}(?=-legend-)/g, "@instance@")
    .replace(/marker-[a-z0-9]{10,}/g, "marker-@random@");

/** The five diagrams both packages draw: ids and names come from the files, so the set never moves. */
const DIAGRAMS = ["B.1.0", "Facilities", "IT", "Onboarding employee", "Payroll"];

/** name -> saved SVG, for one side of the comparison. */
const drawings = (diagrams) => new Map(diagrams.map((d) => [d.name, d.svg]));

/** The reference the drawings are measured against: the package 0.3.0 published, pinned by the devDependency alias. */
const published = JSON.parse(readFileSync(root + "node_modules/bpmn-canvas-v030/package.json", "utf8"));

const tally = (svg) => [...svg.matchAll(/font-size: ([\d.]+)px/g)].map((m) => Number(m[1])).reduce((out, size) => ({ ...out, [size]: (out[size] ?? 0) + 1 }), {});
/** Every drawn string in order, line wrapping ignored: the option moves the text, it never rewrites it. */
const text = (svg) => [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1].replace(/\s+/g, "")).join("");

test("the shipped look is a valid injected policy", () => {
  const result = validateBusinessPolicy(JSON.stringify(BUILTIN_LOOK));
  assert.equal(result.status, "ok");
  assert.deepEqual(result.sections, ["attachment", "classification", "metrics", "navigation", "presentation"]);
  const looks = BUILTIN_LOOK.presentation.looks;
  assert.equal(looks.length, 1);
  assert.equal(looks[0].alias, "legend");
  assert.equal(looks[0].renderer, "annotated");
  assert.equal(BUILTIN_LOOK.presentation.palette.entries.length, 16);
  assert.equal(BUILTIN_CLASS_PREFIX, "legend-");
});

test("only the profile id the data names gets the built-in look", () => {
  assert.equal(claimsProfile("legend"), true);
  for (const id of ["annotated", "recolor", "upstream", ""]) assert.equal(claimsProfile(id), false, id);
});

test("the default resolution draws the restored 0.3 look", () => {
  const selection = selectLook({ look: "legend", classPrefix: BUILTIN_CLASS_PREFIX }, BUILTIN_LOOK);
  assert.equal(selection.status, "ok");
  assert.equal(selection.renderer, "annotated");
  assert.equal(selection.classPrefix, "legend-");
  assert.equal(selection.paletteFloor, 112);
  assert.deepEqual(selection.markerSelectors, ["[data-marker='process-icon']", "[data-marker='sub-process']"]);
  const tokens = selection.tokens;
  assert.equal(tokens.fontSize, 12);
  assert.equal(tokens.stroke, "#000000");
  assert.equal(tokens.taskFill, "#f6f1ea");
  assert.equal(tokens.gatewayFill, "#60BE89");
  assert.equal(tokens.appFill, "#99ffff");
  assert.equal(tokens.headerText, "#595959");
  const layout = BUILTIN_LOOK.presentation.layout;
  assert.deepEqual([layout.poolHeader, layout.laneHeader, layout.channel, layout.minLaneHeight, layout.laneHeaderWidth], [30, 30, 26, 200, 40]);
  assert.equal(BUILTIN_LOOK.metrics.fallback, 556);
  assert.equal(BUILTIN_LOOK.metrics.lineHeight, 1.2);
  assert.equal(BUILTIN_LOOK.navigation.mode, "legacy-default");
});

test("no other profile id is answered without a policy", () => {
  for (const look of ["annotated", "recolor", "no-such-profile"]) {
    assert.deepEqual(selectLook({ look }, BUILTIN_LOOK), { status: "refused", code: "profile-symbol" }, look);
  }
  assert.equal(selectLook({}, BUILTIN_LOOK).status, "ok", "the default drawing has no look alias");
});

test("an explicit policy still wins", () => {
  const tokens = { ...BUILTIN_LOOK.presentation.looks[0].tokens, taskFill: "#101820" };
  const own = {
    ...BUILTIN_LOOK,
    id: "caller-policy",
    presentation: { ...BUILTIN_LOOK.presentation, looks: [{ ...BUILTIN_LOOK.presentation.looks[0], tokens }] },
  };
  const selection = selectLook({ look: "legend" }, own);
  assert.equal(selection.renderer, "annotated");
  assert.equal(selection.tokens.taskFill, "#101820");
  assert.equal(selection.classPrefix, undefined, "the caller's data names no class prefix");
});

test("the published token alias still feeds the look", () => {
  assert.deepEqual(tokensFromOptions({ legendTokens: { fontSize: 15 } }), { fontSize: 15 });
  assert.deepEqual(tokensFromOptions({ tokens: { fontSize: 15 }, legendTokens: { fontSize: 9 } }), { fontSize: 15 });
});

test("the parity reference is the package 0.3.0 published", () => {
  assert.equal(`${published.name}@${published.version}`, "@sentropic/bpmn-canvas@0.3.0");
});

test("the saved-SVG rewrite gives every reference to a renamed def the look ids", () => {
  const svg = [
    "<defs>",
    '<marker id="bc1x-annotated-arrow"><path d="M0 0"/></marker>',
    '<linearGradient id="bc1x-annotated-task-gradient"><stop offset="0"/></linearGradient>',
    "</defs>",
    '<use href="#bc1x-annotated-arrow"/>',
    '<a xlink:href="#bc1x-annotated-task-gradient"/>',
    '<rect fill="url(#bc1x-annotated-task-gradient)"/>',
    "<rect fill=\"url('#bc1x-annotated-task-gradient')\"/>",
    '<g data-element-id="Task_1" id="Task_1"/>',
    '<use href="#Task_1"/>',
  ].join("");
  const named = withLookClasses(svg, "legend-", "bc1x");
  assert.match(named, /<marker id="bc1x-legend-arrow">/, "the def id takes the look prefix");
  assert.match(named, /<linearGradient id="bc1x-legend-task-gradient">/, "so does the gradient");
  assert.match(named, /<use href="#bc1x-legend-arrow"\/>/, "an href fragment follows its def");
  assert.match(named, /xlink:href="#bc1x-legend-task-gradient"/, "so does an xlink:href one");
  assert.match(named, /fill="url\(#bc1x-legend-task-gradient\)"/, "so does a url() reference");
  assert.match(named, /fill="url\('#bc1x-legend-task-gradient'\)"/, "quoted or not");
  assert.match(named, /<g data-element-id="Task_1" id="Task_1"\/>/, "an element id outside the instance prefix is untouched");
  assert.match(named, /<use href="#Task_1"\/>/, "so is a fragment on it");
  assert.ok(!named.includes("-annotated-"), "no module id is left behind");
  assert.equal(withLookClasses(svg, "annotated-", "bc1x"), svg, "the module family names no look");
  assert.equal(withLookClasses(svg, undefined, "bc1x"), svg, "a look without a prefix names nothing");
});

test("the shared built-in look cannot be changed by a consumer", () => {
  const looks = BUILTIN_LOOK.presentation.looks;
  assert.equal(Object.isFrozen(looks[0].tokens), true, "the token table is frozen through");
  assert.equal(Object.isFrozen(BUILTIN_LOOK.presentation.palette.entries), true, "so is the palette table");
  let refused = false;
  try {
    looks[0].tokens.taskFill = "#000000";
  } catch {
    refused = true;
  }
  assert.equal(refused, true, "the assignment is refused");
  assert.equal(looks[0].tokens.taskFill, "#f6f1ea", "the shipped fill is untouched");
  assert.throws(() => BUILTIN_LOOK.presentation.palette.entries.push({ id: "extra" }), "the palette cannot grow");
  const later = selectLook({ look: "legend", classPrefix: BUILTIN_CLASS_PREFIX }, BUILTIN_LOOK);
  assert.equal(later.status, "ok");
  assert.equal(later.tokens.taskFill, "#f6f1ea", "a later default resolution keeps the shipped look");
});

test("the restored drawing in a real browser", { timeout: 300000 }, async (t) => {
  const { result } = await runInBrowser(root + "tests/browser/page-legend-builtin.mjs", "legend-builtin", async (page) => {
    const rendered = await page.evaluate(() => window.runBuiltInLook());
    await page.evaluate(() => window.mountLive());
    const live = await page.evaluate(() => window.liveShape());
    const exported = await page.evaluate(() => window.liveExport());
    const markerStyles = await page.evaluate(() => window.markerStyles());
    const { x, y, width, height } = live.markerElement.box;
    await page.mouse.click(Math.round(x + width / 2), Math.round(y + height / 2));
    return { ...rendered, live, exported, markerStyles, clicks: await page.evaluate(() => window.liveClicks()) };
  });
  const drawn = drawings([...result.base.b10, ...result.base.c40]);
  const reference = drawings([...result.published.b10, ...result.published.c40]);

  await t.test("byte parity with the published 0.3.0 package, drawn in the same browser run", () => {
    assert.deepEqual([...drawn.keys()].sort(), [...DIAGRAMS].sort());
    assert.deepEqual([...reference.keys()].sort(), [...DIAGRAMS].sort(), "the 0.3.0 package draws the same diagrams");
    for (const [name, svg] of drawn) assert.equal(stable(svg), stable(reference.get(name)), name);
    assert.ok(drawn.get("B.1.0").includes("legend-task"), "the 0.3 class names are still emitted");
    assert.match(drawn.get("B.1.0"), /-legend-task-gradient"/, "the defs ids carry the look prefix");
    assert.match(drawn.get("B.1.0"), /url\((['"]?)#bc[a-z0-9]+-legend-arrow\1\)/, "the arrow reference follows its def");
    assert.ok(!drawn.get("B.1.0").includes('class="annotated-'), "no module class name leaks into the saved SVG");
    assert.ok(drawn.get("B.1.0").includes("pointer-events: all"), "the sub-process marker keeps its style");
  });

  await t.test("the [App]/[Doc] tags draw what 0.3.0 drew", () => {
    const svg = result.parity.appDoc[0].svg;
    const publishedSvg = result.parity.published[0].svg;
    assert.equal(stable(svg), stable(publishedSvg), "the parity diagram matches the 0.3.0 package, drawn in the same run");
    assert.match(svg, /data-element-id="Act_1"[\s\S]*?<g class="legend-app"/, "the linked [App] annotation badges its activity");
    assert.match(svg, /data-element-id="App_1"[^>]*style="display: none;"/, "the linked [App] annotation itself is hidden");
    assert.deepEqual(
      [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]),
      ["Received", "Reconcile entries", "Ledger", "Closed", "Ledger", "Manual"],
      "the tags prefix the data and are never drawn",
    );
    assert.ok(svg.includes("legend-app"), "the [App] annotation is drawn with the look class names");
  });

  await t.test("the live canvas carries the 0.3 class names and a marker click still works", () => {
    assert.ok(result.live.task > 0, "legend-task on the live canvas");
    assert.ok(result.live.marker > 0, "legend-marker on the live canvas");
    assert.equal(result.live.annotated, 0, "no module class name leaks into the live DOM");
    assert.equal(result.live.markerElement.marker, "sub-process", "the marker hit area is the one the profile names");
    const click = result.clicks.at(-1);
    assert.equal(click.marker, true, "a click on the marker is reported as a marker click");
    assert.equal(click.type, "bpmn:SubProcess");
  });

  await t.test("an export from the live canvas carries the look ids, and every reference resolves", () => {
    const svg = result.exported;
    const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    const unique = new Set(ids);
    assert.deepEqual([...unique], ids, "every def is written once, whatever the number of shapes");
    assert.ok(!svg.includes("-annotated-"), "no module id or reference leaks into the export");
    assert.match(svg, /id="bc[a-z0-9]+-legend-task-gradient"/, "the gradient def takes the look id");
    assert.match(svg, /id="bc[a-z0-9]+-legend-arrow"/, "so does the arrow def");
    assert.match(svg, /fill: url\((['"]?)#bc[a-z0-9]+-legend-task-gradient\1\)/, "the task body references the renamed gradient");
    assert.match(svg, /marker-end: url\((['"]?)#bc[a-z0-9]+-legend-arrow\1\)/, "the flow references the renamed marker");
    const references = [...svg.matchAll(/url\((['"]?)#([^)'"]+)\1\)/g)].map((m) => m[2]).concat([...svg.matchAll(/(?:xlink:)?href="#([^"]+)"/g)].map((m) => m[1]));
    for (const target of references) assert.ok(unique.has(target), `reference #${target} has a target`);
  });

  await t.test("the palette CSS styles a marker hit area inside the canvas only", () => {
    assert.equal(result.markerStyles.inside.cursor, "pointer", "the in-canvas marker keeps its pointer cursor");
    assert.equal(result.markerStyles.inside.pointerEvents, "all", "the in-canvas marker keeps its hit area");
    assert.notEqual(result.markerStyles.outside.cursor, "pointer", "a host element with the attribute gets no pointer cursor");
    assert.notEqual(result.markerStyles.outside.pointerEvents, "all", "a host element with the attribute gets no hit area");
  });

  await t.test("the text-size option grows every drawn size by the same 3 px", () => {
    for (const side of ["b10", "c40"]) {
      assert.equal(result.base[side].length, result.font15[side].length);
      for (const [index, plain] of result.base[side].entries()) {
        const big = result.font15[side][index];
        assert.equal(big.name, plain.name);
        assert.deepEqual(tally(big.svg), Object.fromEntries(Object.entries(tally(plain.svg)).map(([size, count]) => [Number(size) + 3, count])), plain.name);
        assert.equal(text(big.svg), text(plain.svg), plain.name);
        assert.match(big.svg, /class="[^"]*legend-/, `${plain.name}: the restored look survives the option`);
      }
    }
    assert.deepEqual(tally(result.base.b10[0].svg), { 11: 17, 12: 14, 14: 4 });
    assert.deepEqual(tally(result.font15.b10[0].svg), { 14: 17, 15: 14, 17: 4 });
  });

  await t.test("an explicit policy draws its own look, not the shipped one", () => {
    const svg = result.explicit.b10[0].svg;
    assert.ok(svg.includes("rgb(16, 24, 32)"), "the caller's task fill is drawn");
    assert.ok(svg.includes("rgb(32, 48, 64)"), "the caller's gradient end is drawn");
    assert.ok(!svg.includes("rgb(236, 226, 212)"), "the shipped gradient end is gone");
    assert.ok(svg.includes('class="annotated-task"'), "the caller's data names no class prefix, so the module names stay");
  });
});
