// Diagram decorations: an opt-in header (title, title block, banner), a symbol key and a dashed note
// frame.
//
// (a) without the option nothing changes: the SVGs and the sizes of the fixture set are the ones the
//     code before the option drew (compared with the published package that predates the option, drawn in the same browser run, generated ids stripped first),
//     and an empty configuration draws nothing either;
// (b) a caller title is drawn in the header, a long one wraps inside it, and the stored diagram name is
//     drawn only when the caller asks for it;
// (c) a title block draws its fields as label/value rows at the dimensions the caller states, a banner
//     carries the caller's own line above them, and a header without a banner is shorter by that band;
// (d) the symbol key draws one symbol and one caption per entry, and draws nothing while disabled;
// (e) a plain text annotation is drawn as a closed dashed frame when the frame is configured, and keeps
//     the bracket of the engine otherwise;
// (f) every decoration is inside the exported SVG viewBox and inside the viewport of the live canvas
//     after a fit;
// (g) an invalid configuration is refused with an error that names the field.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
/** The built-in look id, read from the shipped data rather than written here. */ const LOOK = JSON.parse(readFileSync(new URL("../policy/reference-look.json", import.meta.url), "utf8")).policy.presentation.looks.find((entry) => typeof entry.alias === "string").alias;
import { fileURLToPath } from "node:url";
import { runInBrowser } from "./browser/harness.mjs";
import { fixturePolicy } from "./helpers/injected-policy.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(root + path, "utf8");
const sha = (text) => createHash("sha256").update(text).digest("hex");

const FLOW = read("tests/fixtures/diagram-decorations/flow.bpmn");
const POOL = read("tests/fixtures/io/pool-lanes.bpmn");
/** Caller text that appears nowhere in the fixture, so its presence in a drawing is the option alone. */
const TITLE = "Review of the sample flow";
const BANNER = "Draft for review";
/** The name the file stores, which a caller may opt into as the visible title. */
const STORED_NAME = "Stored diagram name";
/** The tinted look of the injected policy, read there rather than written here. */
const TINTED_LOOK = fixturePolicy.presentation.looks.find((entry) => entry.renderer === "recolor").alias;
/** The flat drawing selector of the injected policy, read there rather than written here. */
const FLAT_DRAWING = fixturePolicy.presentation.legacyOptions.flatDrawing;

const { readDiagramDecorations, planDecorations, decorationMetrics, estimateWidth } = await import(root + "dist/internal/decorations.js");

/** The saved SVG without what changes from one run to the next: the ids the engine generates. */
const stable = (svg) => svg.replace(/ id="[^"]*"/g, "").replace(/marker-[a-z0-9]+/g, "marker-X").replace(/url\(["']?#[^)"']+["']?\)/g, "url(#X)");

/** What the code before the option drew, for the same documents, on main. */

/** The one diagram of a render result. */
const one = (diagrams) => {
  assert.equal(diagrams.length, 1, "one diagram in the fixture");
  return diagrams[0];
};

/** The first markup tag that carries that `data-decoration`, and one of its attributes. */
const part = (svg, name) => new RegExp(`<[^>]*data-decoration="${name}"[^>]*>`).exec(svg)?.[0] ?? null;
const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag ?? "")?.[1];
const rectOf = (svg, name) => {
  const box = { x: Number(attr(part(svg, name), "x")), y: Number(attr(part(svg, name), "y")), width: Number(attr(part(svg, name), "width")), height: Number(attr(part(svg, name), "height")) };
  assert.ok(Number.isFinite(box.x) && Number.isFinite(box.y) && Number.isFinite(box.width) && Number.isFinite(box.height), `${name}: an explicit box`);
  return box;
};
/** Every text run of an SVG, in drawing order (the tspans of a wrapped label included). */
const runs = (svg) => [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]);
const plain = (lines) => lines.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
/** The number of parts of a name the drawing holds. */
const count = (svg, name) => (svg.match(new RegExp(`data-decoration="${name}"`, "g")) ?? []).length;
/** The markup of one diagram element's graphics, up to the next element of the drawing. */
const fragment = (svg, id) => {
  const start = svg.indexOf(`data-element-id="${id}"`);
  assert.ok(start > 0, `${id} is drawn`);
  const next = svg.indexOf("data-element-id=", start + 1);
  return svg.slice(start, next < 0 ? undefined : next);
};
/** The four numbers of the viewBox of a saved SVG. */
const viewBoxOf = (svg) => (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? "").split(/\s+/).map(Number);
const inside = (box, outer) => box.x >= outer.x - 0.5 && box.y >= outer.y - 0.5 &&
  box.x + box.width <= outer.x + outer.width + 0.5 && box.y + box.height <= outer.y + outer.height + 0.5;

// ------------------------------------------------------------------ the module, without a browser

test("a valid configuration is kept, field by field", () => {
  assert.deepEqual(readDiagramDecorations({}), {});
  const full = {
    header: {
      title: TITLE,
      banner: { text: BANNER, height: 22 },
      titleBlock: { width: 240, height: 84, fields: [{ label: "Reference", value: "A-1024" }] },
      gap: 12,
    },
    symbolKey: { entries: [{ symbol: "task", caption: "Task" }], placement: "right", style: { fontSize: 11 } },
    note: { enabled: true, style: { dash: "4 2", padding: 6 } },
  };
  assert.deepEqual(readDiagramDecorations(full), full, "a valid configuration is kept as given");
  assert.deepEqual(readDiagramDecorations({ header: { title: { fromDiagramName: true } } }), { header: { title: { fromDiagramName: true } } });
});

test("an invalid configuration is refused with the field it names", () => {
  const refused = (value, path) => assert.throws(() => readDiagramDecorations(value), (error) => {
    assert.match(String(error?.message ?? error), new RegExp(path.replace(/[.[\]]/g, "\\$&")), `${path}: the error names the field`);
    return true;
  });
  refused({ header: { titleBlock: { width: -1, height: 10, fields: [] } } }, "decorations.header.titleBlock.width");
  refused({ header: { titleBlock: { width: 10, height: 0, fields: [] } } }, "decorations.header.titleBlock.height");
  refused({ header: { titleBlock: { width: 10, height: 10, fields: [{ label: "A" }] } } }, "decorations.header.titleBlock.fields[0].value");
  refused({ header: { title: 42 } }, "decorations.header.title");
  refused({ header: { title: { fromDiagramName: false } } }, "decorations.header.title");
  refused({ header: { banner: { text: "" } } }, "decorations.header.banner.text");
  refused({ header: { gap: "wide" } }, "decorations.header.gap");
  refused({ header: { unknown: true } }, "decorations.header.unknown");
  refused({ symbolKey: { entries: [{ symbol: "circle", caption: "Circle" }] } }, "decorations.symbolKey.entries[0].symbol");
  refused({ symbolKey: { entries: [{ symbol: "task", caption: "" }] } }, "decorations.symbolKey.entries[0].caption");
  refused({ symbolKey: { entries: [], placement: "above" } }, "decorations.symbolKey.placement");
  refused({ note: { style: { strokeWidth: -1 } } }, "decorations.note.style.strokeWidth");
  refused({ note: { style: { dash: 5 } } }, "decorations.note.style.dash");
  refused("header", "decorations");
  refused({ header: null }, "decorations.header");
});

test("a title block whose rows overflow its columns is refused with the field it names", () => {
  const refused = (value, path) => assert.throws(() => readDiagramDecorations(value), (error) => {
    assert.match(String(error?.message ?? error), new RegExp(path.replace(/[.[\]]/g, "\\$&")), `${path}: the error names the field`);
    return true;
  });
  refused({ header: { titleBlock: { width: 240, height: 84, labelWidth: 300, fields: [{ label: "Reference", value: "A-1024" }] } } }, "decorations.header.titleBlock.labelWidth");
  refused({ header: { titleBlock: { width: 240, height: 84, fields: [{ label: "Reference", value: "Operations department for international logistics" }] } } }, "decorations.header.titleBlock.fields[0].value");
  refused({ header: { titleBlock: { width: 240, height: 84, labelWidth: 120, fields: [{ label: "Operations department", value: "A-1024" }] } } }, "decorations.header.titleBlock.fields[0].label");
});

test("look tokens feed the decoration text sizes and families", () => {
  assert.deepEqual(
    decorationMetrics({ fontSize: 16, fontFamily: "Example Sans", text: "#111", stroke: "#222", fill: "#fff" }),
    { fontSize: 16, fontFamily: "Example Sans", text: "#111", line: "#222", fill: "#fff" },
    "the token mapping keeps the size and the family",
  );
  const content = { x: 20, y: 20, width: 700, height: 320 };
  const fromTokens = planDecorations(content, { header: { title: "Title" } }, decorationMetrics({ fontSize: 16, fontFamily: "Example Sans" }));
  assert.equal(fromTokens.header?.title?.fontSize, 26, "the title follows the token size");
  assert.equal(fromTokens.header?.title?.fontFamily, "Example Sans", "the title follows the token family");
  const fromStyle = planDecorations(content, { header: { title: "Title", style: { fontSize: 30 } } }, {});
  assert.equal(fromStyle.header?.title?.fontSize, 48, "the title follows the stated header size");
});

test("a banner height below one line grows to hold its text", () => {
  const content = { x: 20, y: 20, width: 700, height: 320 };
  const small = planDecorations(content, { header: { banner: { text: "Draft", height: 10 } } }, {});
  const banner = small.header?.banner;
  assert.ok(banner, "the banner is laid out");
  const needed = banner.text.lines.length * banner.text.fontSize * 1.25 + 12;
  assert.ok(banner.box.height >= needed, "the band holds the line it draws");
  assert.ok(banner.text.box.height >= banner.text.lines.length * banner.text.fontSize * 1.25, "the text box holds its lines");
  assert.ok(banner.text.box.y >= banner.box.y && banner.text.box.y + banner.text.box.height <= banner.box.y + banner.box.height, "the text box sits inside the band");
  const kept = planDecorations(content, { header: { banner: { text: "Draft", height: 30 } } }, {});
  assert.equal(kept.header?.banner?.box.height, 30, "a stated height that fits is kept");
});

test("the header sits above the content and the key below or beside it", () => {
  const content = { x: 20, y: 20, width: 700, height: 320 };
  const header = planDecorations(content, { header: { title: TITLE, titleBlock: { width: 200, height: 60, fields: [{ label: "Reference", value: "A-1024" }] } } }, {});
  assert.ok(header.header, "the header is laid out");
  assert.ok(header.header.box.y + header.header.box.height <= content.y, "the header is entirely above the diagram");
  assert.ok(header.header.box.x >= content.x - 0.5 && header.header.box.width >= content.width, "the header spans the diagram");
  assert.ok(header.bounds && header.bounds.y <= content.y, "the decoration box starts above the diagram");
  const key = planDecorations(content, { symbolKey: { entries: [{ symbol: "task", caption: "Task" }, { symbol: "event", caption: "Event" }] } }, {});
  assert.ok(key.symbolKey, "the key is laid out");
  assert.ok(key.symbolKey.box.y >= content.y + content.height, "a key below the diagram starts under it");
  assert.equal(key.symbolKey.entries.length, 2, "one entry per caption");
  assert.ok(key.bounds.y + key.bounds.height >= content.y + content.height, "the decoration box reaches the key");
  const right = planDecorations(content, { symbolKey: { entries: [{ symbol: "task", caption: "Task" }], placement: "right" } }, {});
  assert.ok(right.symbolKey.box.x >= content.x + content.width, "a key on the right starts beside the diagram");
  assert.equal(planDecorations(content, {}, {}).bounds, null, "no decoration, no box");
  assert.equal(planDecorations(content, { symbolKey: { enabled: false, entries: [{ symbol: "task", caption: "Task" }] } }, {}).bounds, null, "a disabled key has no box");
  assert.equal(planDecorations(content, { header: {} }, {}).bounds, null, "an empty header has no box");
});

test("the stated header family reaches the banner and the title block", () => {
  const content = { x: 20, y: 20, width: 700, height: 320 };
  const plan = planDecorations(content, { header: { title: "Title", banner: { text: "Draft" }, titleBlock: { width: 240, height: 84, fields: [{ label: "Ref", value: "1" }] }, style: { fontFamily: "Georgia, serif" } } }, {});
  assert.equal(plan.header?.title?.fontFamily, "Georgia, serif", "the title takes the stated family");
  assert.equal(plan.header?.banner?.text.fontFamily, "Georgia, serif", "the banner takes the stated family");
  assert.equal(plan.header?.titleBlock?.fontFamily, "Georgia, serif", "the title block takes the stated family");
  const own = planDecorations(content, { header: { title: "Title", banner: { text: "Draft", style: { fontFamily: "Example Sans" } }, titleBlock: { width: 240, height: 84, fields: [{ label: "Ref", value: "1" }], style: { fontFamily: "Example Serif" } }, style: { fontFamily: "Georgia, serif" } } }, {});
  assert.equal(own.header?.banner?.text.fontFamily, "Example Sans", "the banner family wins over the header family");
  assert.equal(own.header?.titleBlock?.fontFamily, "Example Serif", "the title block family wins over the header family");
});

test("a key below the diagram keeps its top padding and a bold caption fits its box", () => {
  const content = { x: 20, y: 20, width: 700, height: 320 };
  const below = planDecorations(content, { symbolKey: { entries: [{ symbol: "task", caption: "Task" }] } }, {});
  const key = below.symbolKey;
  assert.ok(key, "the key is laid out");
  const first = key.entries[0];
  assert.equal(first.symbolBox.y - key.box.y, 10, "the first row keeps the top padding");
  assert.equal(first.captionBox.y - key.box.y, 10, "the caption keeps the top padding");
  assert.equal(key.box.y + key.box.height - (first.box.y + first.box.height), 10, "the bottom padding matches the top");
  const caption = "MMMMMMMMMMMMMMMMMMMM";
  const bold = planDecorations(content, { symbolKey: { entries: [{ symbol: "task", caption }], placement: "right", style: { fontWeight: 700, fontSize: 16 } } }, {});
  const boldKey = bold.symbolKey;
  assert.ok(boldKey, "the bold key is laid out");
  const entry = boldKey.entries[0];
  assert.ok(entry.captionBox.width >= estimateWidth(entry.captionLines.join(" "), 16, true), "the caption box holds the bold width");
});

test("root refusals name the field once and a strict size names its bound", () => {
  const messageOf = (value) => {
    try {
      readDiagramDecorations(value);
    } catch (error) {
      return String(error?.message ?? error);
    }
    assert.fail("the value is refused");
  };
  assert.equal(messageOf("header"), 'decorations must be an object (received "header")');
  assert.equal(messageOf({ unknown: true }), "decorations.unknown must be a known field (received true)");
  const sized = messageOf({ header: { style: { fontSize: 1 } } });
  assert.match(sized, /decorations\.header\.style\.fontSize must be a finite number greater than 1 \(received 1\)/);
  assert.ok(!sized.includes("greater than 0"), "the bound is not understated");
});

// ------------------------------------------------------------------ the drawings, in a real browser

test("diagram decorations in a real browser", { timeout: 300000 }, async (t) => {
  const TITLE_BLOCK = {
    width: 240,
    height: 84,
    fields: [
      { label: "Reference", value: "A-1024" },
      { label: "Owner", value: "Operations" },
      { label: "Revision", value: "3" },
    ],
  };
  const KEY = {
    entries: [
      { symbol: "task", caption: "Task" },
      { symbol: "event", caption: "Event" },
      { symbol: "gateway", caption: "Gateway" },
      { symbol: "note", caption: "Note" },
    ],
  };
  const DECORATED = { header: { title: TITLE, banner: { text: BANNER }, titleBlock: TITLE_BLOCK }, symbolKey: KEY };
  const LONG_TITLE = "A long title that does not fit on one line of this header and therefore has to wrap";

  const { result: r, consoleLines } = await runInBrowser(root + "tests/browser/page-diagram-decorations.mjs", "diagram-decorations", async (page) => {
    const render = (xml, options) => page.evaluate(([x, o]) => window.dd.render(x, o), [xml, options]);
    const out = { base: {}, published: {}, empty: {}, title: {}, block: {}, banner: {}, key: {}, note: {}, all: [], live: {}, liveStored: {}, refusal: {} };
    for (const [name, xml] of [["flow", FLOW], ["pool", POOL]]) {
      for (const [profile, options] of [["plain", {}], ["builtin", { profile: LOOK }]]) {
        out.base[`${name}:${profile}`] = await render(xml, options);
        out.published[`${name}:${profile}`] = await page.evaluate(([x, o]) => window.dd.published(x, o), [xml, options]);
        out.empty[`${name}:${profile}`] = await render(xml, { ...options, decorations: {} });
      }
    }
    out.title.plain = await render(FLOW, { decorations: { header: { title: TITLE } } });
    out.title.builtin = await render(FLOW, { profile: LOOK, decorations: { header: { title: TITLE } } });
    out.title.long = await render(FLOW, { decorations: { header: { title: LONG_TITLE } } });
    out.title.none = await render(FLOW, { decorations: { header: {} } });
    out.title.stored = await render(FLOW, { decorations: { header: { title: { fromDiagramName: true } } } });
    out.title.tokens = await render(FLOW, { profile: LOOK, tokens: { fontSize: 16, fontFamily: "Example Sans" }, decorations: { header: { title: TITLE } } });
    out.block.fields = await render(FLOW, { decorations: { header: { titleBlock: TITLE_BLOCK } } });
    out.banner.with = await render(FLOW, { decorations: { header: { title: TITLE, banner: { text: BANNER } } } });
    out.banner.without = out.title.plain;
    out.banner.height = await render(FLOW, { decorations: { header: { title: TITLE, banner: { text: BANNER, height: 30 } } } });
    out.key.on = await render(FLOW, { decorations: { symbolKey: KEY } });
    out.key.off = await render(FLOW, { decorations: { symbolKey: { ...KEY, enabled: false } } });
    out.key.right = await render(FLOW, { decorations: { symbolKey: { ...KEY, placement: "right" } } });
    out.note.annotated = await render(FLOW, { profile: LOOK, decorations: { note: { enabled: true } } });
    out.note.bracket = await render(FLOW, { profile: LOOK });
    out.note.upstream = await render(FLOW, { decorations: { note: { enabled: true } } });
    out.note.styled = await render(FLOW, { decorations: { note: { enabled: true, style: { fontSize: 24, fontFamily: "Example Sans", fontWeight: 700 } } } });
    out.note.padded = await render(FLOW, { decorations: { note: { enabled: true, style: { padding: 80 } } } });
    out.note.tinted = await render(FLOW, { businessPolicy: fixturePolicy, profile: TINTED_LOOK, tokens: { stroke: "#333333" }, decorations: { note: { enabled: true } } });
    out.note.flat = await render(FLOW, { businessPolicy: fixturePolicy, profile: TINTED_LOOK, profileOptions: { drawing: FLAT_DRAWING }, tokens: { stroke: "#333333" }, decorations: { note: { enabled: true } } });
    out.all = await render(FLOW, { decorations: DECORATED });
    out.refusal.render = await page.evaluate(([x]) => window.dd.renderError(x, { decorations: { header: { titleBlock: { width: -4 } } } }), [FLOW]);
    out.refusal.canvas = await page.evaluate(([x]) => window.dd.canvasError(x, { decorations: { symbolKey: { entries: [{ symbol: "task" }] } } }), [FLOW]);
    out.refusal.leak = await page.evaluate(([x]) => window.dd.refusedRender(x, { decorations: { header: { title: 42 } } }), [FLOW]);
    // The live canvas: the fit has to include the decorations, and the export has to carry them.
    const mounted = await page.evaluate(([x, o]) => window.dd.mount(x, o), [FLOW, { decorations: DECORATED }]);
    await page.evaluate((id) => window.dd.fit(id), mounted.id);
    out.live = {
      state: mounted.state,
      boxes: await page.evaluate((id) => window.dd.boxes(id), mounted.id),
      export: await page.evaluate((id) => window.dd.export(id), mounted.id),
      viewbox: await page.evaluate((id) => window.dd.viewbox(id), mounted.id),
    };
    await page.evaluate((id) => window.dd.destroy(id), mounted.id);
    // The live canvas with only the stored-name title: the fit has to contain that header too.
    const storedMounted = await page.evaluate(([x, o, s]) => window.dd.mount(x, o, s), [FLOW, { decorations: { header: { title: { fromDiagramName: true } } } }, { width: 900, height: 340 }]);
    await page.evaluate((id) => window.dd.fit(id), storedMounted.id);
    out.liveStored = {
      state: storedMounted.state,
      boxes: await page.evaluate((id) => window.dd.boxes(id), storedMounted.id),
    };
    await page.evaluate((id) => window.dd.destroy(id), storedMounted.id);
    return out;
  });
  assert.deepEqual(consoleLines.filter((line) => line.startsWith("[pageerror]")), [], "no page error");

  await t.test("without the option the drawing is the one the code before it drew", () => {
    for (const [key, diagrams] of Object.entries(r.base)) {
      const diagram = one(diagrams);
      const before = one(r.published[key]);
      assert.equal(diagram.width, before.width, `${key}: width`);
      assert.equal(diagram.height, before.height, `${key}: height`);
      assert.equal(stable(diagram.svg), stable(before.svg), `${key}: the SVG bytes of the published package`);
      assert.ok(!diagram.svg.includes("data-decoration"), `${key}: no decoration is drawn`);
    }
    for (const [key, diagrams] of Object.entries(r.empty)) {
      assert.equal(stable(one(diagrams).svg), stable(one(r.base[key]).svg), `${key}: an empty configuration draws nothing`);
    }
  });

  await t.test("a caller title is drawn in the header, on every look", () => {
    for (const look of ["plain", "builtin"]) {
      const svg = one(r.title[look]).svg;
      assert.ok(part(svg, "header"), `${look}: the header is drawn`);
      assert.ok(part(svg, "title"), `${look}: the title is drawn`);
      assert.ok(plain(runs(svg)).includes(TITLE), `${look}: the caller text is drawn`);
      const frame = rectOf(svg, "headerFrame");
      assert.ok(frame.width > 0 && frame.height > 0, `${look}: the header has an explicit size`);
      assert.ok(inside(rectOf(svg, "titleFrame"), frame), `${look}: the title row is inside the header`);
    }
    const none = one(r.title.none).svg;
    assert.ok(!none.includes(TITLE) && !none.includes("data-decoration"), "an empty header draws nothing");
  });

  await t.test("a long title wraps inside the header", () => {
    const svg = one(r.title.long).svg;
    const lines = plain(runs(svg));
    assert.ok(!lines.includes(LONG_TITLE), "the long title is not drawn on one line");
    const drawn = lines.join(" ");
    for (const word of LONG_TITLE.split(" ")) assert.ok(drawn.split(/\s+/).includes(word), `${word}: every word is kept`);
    assert.ok(lines.filter((line) => LONG_TITLE.includes(line)).length >= 2, "the title is wrapped onto several lines");
  });

  await t.test("the stored diagram name is drawn only when the caller opts into it", () => {
    assert.ok(!one(r.base["flow:plain"]).svg.includes(STORED_NAME), "the stored name stays metadata");
    assert.equal(one(r.base["flow:plain"]).name, STORED_NAME, "the render result still carries the stored name");
    assert.ok(one(r.title.stored).svg.includes(STORED_NAME), "the opt-in draws the stored name");
  });

  await t.test("token size and family reach the header title", () => {
    const svg = one(r.title.tokens).svg;
    const at = svg.indexOf('data-decoration="title"');
    assert.ok(at > 0, "the title is drawn");
    const end = svg.indexOf("data-decoration=", at + 1);
    const drawn = svg.slice(at, end < 0 ? undefined : end);
    assert.match(drawn, /font-size: 26px/, "the title is drawn at the size the token derives");
    assert.ok(drawn.includes("Example Sans"), "the title is drawn in the token family");
  });

  await t.test("a title block draws its fields at the dimensions the caller states", () => {
    const svg = one(r.block.fields).svg;
    assert.ok(part(svg, "titleBlock"), "the title block is drawn");
    const box = rectOf(svg, "titleBlockBox");
    assert.deepEqual([box.width, box.height], [TITLE_BLOCK.width, TITLE_BLOCK.height], "the dimensions the caller stated");
    const drawn = plain(runs(svg)).join(" | ");
    for (const field of TITLE_BLOCK.fields) {
      assert.ok(drawn.includes(field.label), `${field.label}: the label is drawn`);
      assert.ok(drawn.includes(field.value), `${field.value}: the value is drawn`);
    }
    assert.equal(count(svg, "titleBlockRow"), TITLE_BLOCK.fields.length, "one row per field");
  });

  await t.test("a banner carries the caller's line above the title", () => {
    const withBanner = one(r.banner.with).svg;
    const without = one(r.banner.without).svg;
    assert.ok(part(withBanner, "banner"), "the banner is drawn");
    assert.ok(plain(runs(withBanner)).includes(BANNER), "the caller content is drawn");
    const heights = [withBanner, without].map((svg) => rectOf(svg, "headerFrame").height);
    assert.ok(heights[0] > heights[1], "the banner makes the header taller");
    const band = rectOf(withBanner, "bannerFrame");
    const titleRow = rectOf(withBanner, "titleFrame");
    assert.ok(band.y + band.height <= titleRow.y + 0.5, "the banner sits above the title");
    assert.equal(rectOf(one(r.banner.height).svg, "bannerFrame").height, 30, "the explicit banner height is used");
  });

  await t.test("the symbol key draws one symbol and one caption per entry", () => {
    const svg = one(r.key.on).svg;
    assert.ok(part(svg, "symbolKey"), "the key is drawn");
    assert.equal(count(svg, "symbolEntry"), KEY.entries.length, "one symbol per entry");
    assert.equal(count(svg, "symbolCaption"), KEY.entries.length, "one caption per entry");
    const drawn = plain(runs(svg)).join(" | ");
    for (const entry of KEY.entries) assert.ok(drawn.includes(entry.caption), `${entry.caption}: the caption is drawn`);
    for (const symbol of KEY.entries.map((entry) => entry.symbol)) {
      assert.ok(svg.includes(`data-symbol="${symbol}"`), `${symbol}: the symbol kind is named in the drawing`);
    }
    const off = one(r.key.off).svg;
    assert.equal(count(off, "symbolKey"), 0, "a disabled key draws nothing");
    assert.equal(stable(off), stable(one(r.base["flow:plain"]).svg), "a disabled key leaves the drawing untouched");
    const right = rectOf(one(r.key.right).svg, "symbolKeyBox");
    assert.ok(right.x >= 720, "a key on the right starts beside the diagram");
  });

  await t.test("a plain annotation is a closed dashed frame, or keeps the bracket of the engine", () => {
    const framed = one(r.note.annotated).svg;
    assert.ok(part(framed, "noteFrame"), "the frame is drawn");
    const note = fragment(framed, "Note");
    const frame = /<rect[^>]*stroke-dasharray[^>]*>/.exec(note)?.[0] ?? null;
    assert.ok(frame, "a closed rectangle with a dash pattern");
    assert.deepEqual([Number(attr(frame, "width")), Number(attr(frame, "height"))], [220, 60], "the frame is the size of the annotation");
    assert.ok(runs(note).join(" ").includes("Keep"), "the annotation text is drawn inside the frame");
    const bracket = fragment(one(r.note.bracket).svg, "Note");
    assert.ok(/<path/.test(bracket), "without the option the engine bracket is drawn");
    assert.ok(!bracket.includes("stroke-dasharray"), "the bracket is not a dashed frame");
    assert.ok(!one(r.note.bracket).svg.includes("data-decoration"), "the bracket draws no decoration");
    assert.ok(one(r.note.upstream).svg.includes('data-decoration="noteFrame"'), "the frame is a decoration of the drawing, not of one look");
  });

  await t.test("the note text follows the stated note style", () => {
    const note = fragment(one(r.note.styled).svg, "Note");
    assert.match(note, /font-size: 24px/, "the note text is drawn at the stated size");
    assert.ok(note.includes("Example Sans"), "the note text is drawn in the stated family");
    assert.match(note, /font-weight: 700/, "the note text is drawn at the stated weight");
  });

  await t.test("note padding larger than the annotation keeps its text inside the frame", () => {
    const note = fragment(one(r.note.padded).svg, "Note");
    const moved = /<text[^>]*transform="translate\(([\d.]+) ([\d.]+)\)"[^>]*>(.*?)<\/text>/.exec(note);
    assert.ok(moved, "the note text is placed by a translation");
    const padX = Number(moved[1]);
    const padY = Number(moved[2]);
    assert.ok(padX <= (220 - 1) / 2 && padY <= (60 - 1) / 2, "the placement stays within the frame");
    const baseline = Number(/<tspan[^>]*\sy="([\d.-]+)"/.exec(moved[3])?.[1]);
    assert.ok(Number.isFinite(baseline) && padY + baseline >= 0 && padY + baseline <= 60, "the text baseline stays inside the frame height");
  });

  await t.test("a plain annotation keeps its frame on a tinted look", () => {
    for (const [name, diagrams] of [["tinted", r.note.tinted], ["flat", r.note.flat]]) {
      const svg = one(diagrams).svg;
      assert.ok(part(svg, "noteFrame"), `${name}: the frame is drawn`);
      const note = fragment(svg, "Note");
      assert.ok(/<rect[^>]*stroke-dasharray/.test(note), `${name}: a closed dashed frame`);
      assert.ok(runs(note).join(" ").includes("Keep"), `${name}: the annotation text is drawn inside the frame`);
    }
  });

  await t.test("every decoration is inside the exported viewBox", () => {
    const svg = one(r.all).svg;
    const [vx, vy, vw, vh] = viewBoxOf(svg);
    const view = { x: vx, y: vy, width: vw, height: vh };
    for (const name of ["headerFrame", "bannerFrame", "titleFrame", "titleBlockBox", "symbolKeyBox"]) {
      assert.ok(inside(rectOf(svg, name), view), `the viewBox contains the ${name}`);
    }
  });

  await t.test("the live canvas fits its decorations into the viewport", () => {
    assert.equal(r.live.state, "ready");
    const { canvas, parts } = r.live.boxes;
    assert.ok(parts.length >= 8, "the decoration parts are in the canvas");
    for (const p of parts) assert.ok(inside(p, { x: 0, y: 0, width: canvas.width, height: canvas.height }), `${p.part}: inside the canvas after the fit`);
    const header = parts.find((p) => p.part === "headerFrame");
    const block = parts.find((p) => p.part === "titleBlockBox");
    const caption = parts.find((p) => p.part === "symbolCaption");
    assert.ok(header && block && caption, "the header, its title block and a caption are drawn");
    assert.ok(inside(block, header), "the title block is inside the header");
    const banner = parts.find((p) => p.part === "banner");
    const title = parts.find((p) => p.part === "title");
    assert.ok(banner && title, "the banner and the title are drawn");
    assert.ok(inside(banner, header) && inside(title, header), "the drawn text stays inside the header");
    assert.ok(banner.y + banner.height <= title.y + 0.5, "the banner is above the title");
    assert.ok(caption.y > header.y + header.height, "the key is drawn outside the header");
    // The export of the live canvas carries the decorations too, and the fit viewbox covers them.
    for (const name of ["headerFrame", "title", "titleBlock", "symbolKey", "symbolEntry"]) {
      assert.ok(r.live.export.includes(`data-decoration="${name}"`), `${name}: exported from the live canvas`);
    }
    assert.ok(r.live.viewbox.width > 0 && r.live.viewbox.height > 0, "the canvas has a viewbox");
  });

  await t.test("the live fit contains a header that holds only the stored-name title", () => {
    assert.equal(r.liveStored.state, "ready");
    const { canvas, parts } = r.liveStored.boxes;
    const frame = parts.find((p) => p.part === "headerFrame");
    const title = parts.find((p) => p.part === "title");
    assert.ok(frame && title, "the header and its title are drawn");
    const outer = { x: 0, y: 0, width: canvas.width, height: canvas.height };
    assert.ok(inside(frame, outer), "the header frame is inside the canvas after the fit");
    assert.ok(inside(title, outer), "the title is inside the canvas after the fit");
  });

  await t.test("an invalid configuration is refused by both entries, with the field it names", () => {
    assert.match(r.refusal.render, /decorations\.header\.titleBlock\.width/, "the static render names the width");
    assert.match(r.refusal.canvas, /decorations\.symbolKey\.entries\[0\]\.caption/, "the canvas names the caption");
    assert.match(r.refusal.leak.message, /decorations\.header\.title/, "the refused static render names the title");
    assert.equal(r.refusal.leak.after, r.refusal.leak.before, "a refused static render leaves nothing in the body");
  });
});
