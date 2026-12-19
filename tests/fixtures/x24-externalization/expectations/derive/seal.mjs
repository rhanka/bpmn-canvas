// x24 derivation helper (CLI): writes seal.json, the byte length and SHA-256 of every sealed file and of
// every pinned executable. Hash helper only (node:fs, node:path, node:crypto); it reads files as bytes and
// runs nothing. The reseal receipts docs/design/receipts/block-b-x24-history-guard.json,
// docs/design/receipts/block-b-x24-unicode-literals-fix.json,
// docs/design/receipts/block-b-x24-p006-selector-allowance.json,
// docs/design/receipts/block-b-x24-i1-relocated-rows.json,
// docs/design/receipts/block-b-x24-final-spec-rebind.json,
// docs/design/receipts/block-b2-x24-micro-reseal.json,
// docs/design/receipts/block-b2-x24-step6-rebind.json,
// docs/design/receipts/block-b2-x24-step9-readme-fix.json,
// docs/design/receipts/block-b2-p2-x24-integration.json and
// docs/design/receipts/block-b2-x24-label-wrap-reseal.json name the seals and are not sealed by them. Run
// from the repository root, after every other sealed file is final:
//   node tests/fixtures/x24-externalization/expectations/derive/seal.mjs
import { lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const ROOT = "tests/fixtures/x24-externalization/expectations";
const EXTERNAL = ["tests/profile-externalization.probe.mjs", "docs/design/block-b-x24-expectations.md"];
const EXECUTABLES = [
  ["derive/comparators.mjs", "comparator semantics of every comparator id (COMPARATORS, compareCase)"],
  ["derive/canonical.mjs", "canonical JSON and its SHA-256, imported by the comparators"],
  ["derive/scan.mjs", "pinned lexicon scanner (path, raw, token and decoded forms; look selector branches)"],
  ["derive/literals.mjs", "literal containment rules R2 to R4 of the seal hygiene"],
  ["derive/sourcemap.mjs", "source map decoder of the distribution attribution"],
  ["../../../helpers/brand.mjs", "hash-only brand token helper imported by the scanner"],
];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

function walk(dir, rel = "") {
  const out = [];
  for (const name of readdirSync(join(dir, rel)).sort()) {
    const path = rel ? `${rel}/${name}` : name;
    const stat = lstatSync(join(dir, path));
    if (stat.isSymbolicLink()) throw new Error(`linked entry ${path}`);
    if (stat.isDirectory()) out.push(...walk(dir, path));
    else out.push(path);
  }
  return out;
}
const entry = (base, path) => {
  const bytes = readFileSync(join(base, path));
  return { path, bytes: bytes.length, sha256: sha(bytes) };
};

const manifest = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8"));
const ledger = JSON.parse(readFileSync(join(ROOT, "ledger.json"), "utf8"));
const byGroup = {};
for (const c of manifest.cases) byGroup[c.group] = (byGroup[c.group] ?? 0) + 1;

const seal = {
  format: "x24-expectations-seal/3",
  design: ledger.design,
  base: ledger.base,
  authorities: [
    "DESIGN.md R3.3 (sections 12, 12.1, 12.2, 13, 14.2, 14.3, 16)",
    "Block B seal harmonization, section 3.4 (X24) and section 7 (hygiene residual HY-1)",
    "Seal review of the X24 expectations (gpt-6-astra, max effort): REWORK, 2 BLOCKER, 4 MAJOR, 1 MINOR",
    "Block B integration (conductor): test history guard (tests/test-history-guard.test.mjs, unchanged) and history rule I1 (zero-literal scan of the tree)",
    "Lot-3 Unicode audit of the block B seals, section 5: the leading U+00A0 classification vector of DESIGN.md:152 (A-001, X-001) folded to U+0020 by the marker rename",
    "Spec author ruling on the P-006 selector-branch conflict (DESIGN.md:729, 837, 859, 865-874): the reviewed key of src/profile/lot4-export.ts:834 is technical, sealed as the reviewed allowance RA-01",
    "Lot-5 CR-10 seal round (ef9e781): three bound lot-5 files changed after the exact-path relink; the pending x24 rebind of their reviewed records",
    "Spec author ruling on the I1 residual of src/react/workshop.tsx (DESIGN.md:859, 863, 874): the three unmatched occurrences are the base rows I-1427, I-1462 and I-1464, whose lines the block B commit dc183c2 edited; sealed as the relocated rows RL-01 to RL-03",
    "Block B final spec pass after the fix round (review findings 17 and 20, DESIGN.md:874, 899, 927): reviewed records and RA-01 rebound to the bytes the fix round and the lot-3 and lot-4 reseals left (RA-01 now at src/profile/lot4-export.ts:867, same line bytes), three RV-08 lines reviewed again, eleven occurrences of two block B tests reviewed by exact path (RV-04 and the published API name RV-13), RL-01 to RL-03 retired after the restoration of their base lines",
    "Stage B2 ruling on the replay of C24 onto main fec4dae (spec author, classes A and B3): four inputs whose collaboration shared its ID with a call activity, refused by the public parser (invalid-semantics), get a unique collaboration ID; the rows I-0001 and I-0002 of a squash-preparation note absent from the tracked tree, counted by P-006 as presence conflicts, are reclassified context-generic (rule R-162)",
    "Stage B2 step 6 rebind ruling (spec author, step 6 of the same work order): 28 LX-AT-2 occurrences reviewed (15 renamed away, 4 accepted where they sit, 9 moved to block B modules with records R-11 to R-14; the appended-row pairing of the guard withdrawn); the sealed classifier exports restored through a block B re-export module (records R-15 to R-17 under the R2' ground); the S-1 hook rows reclassified legacy-api (rule R-134) with the S-1 record R-18",
    "Stage B2 step 9 README correction round (spec author, step 9 of the same work order): two README defects of the step 6 rebind corrected (the RV-21 token-table cell and the receipt list of the seal hygiene), no expected value changes",
    "Stage B2 phase 2 integration (spec author, stage B2 phase 2 of the same work order): main vendor-py rebind carried, navigation mapping records RV-22 and RV-23",
    "Owner ruling on the built-in look (0.4.1 look round): the 0.4 neutralisation covered company, brand and product names only, so the generic notation tags [App] and [Doc] and the look colours return exactly as in 0.3.0, and the zero-list entry LX-PR-3 (six-digit colour) is withdrawn",
    "Owner ruling 2026-12-19, \"never break a label inside a word\" (0.5.1), reseal authorised: derive/arith.mjs wrapText breaks lines at white space only and keeps a word wider than the line width whole on its own line, labelBox holds that word; the five cases that read those formulas (A-007, A-008, X-006, X-007, X-008) are regenerated by derive/author-cases.mjs",
  ],
  precedence: "DESIGN R3.3 > harmonization > review",
  author: "Opus (claude-opus-5-5), spec author, owner exception",
  reviewer: "gpt-6-astra, max effort",
  reviewStatus: "single seal fix round applied; integration micro-reseal (history guard and I1) applied; Unicode literal restoration (leading U+00A0 classification vector) applied; P-006 reviewed selector-branch allowance RA-01 and lot-5 CR-10 rebind applied; I1 relocation of three base rows of src/react/workshop.tsx (RL-01 to RL-03) applied; final spec rebind after the block B fix round applied (RL-01 to RL-03 retired); stage B2 micro-reseal applied (unique collaboration ID in four inputs, rows I-0001 and I-0002 reclassified context-generic); stage B2 step 6 rebind applied (records R-04 to R-18 under existing and new reviewed tokens RV-14 to RV-21, rule R-134 and rows I-1157 and I-1159 reclassified legacy-api, appended-row pairing of the guard withdrawn, S-1 witness without Git object reads); stage B2 step 9 README correction applied; stage B2 phase 2 integration applied; built-in look round applied (owner ruling: the palette colours and the generic [App] and [Doc] tags are not names, so LX-PR-3 leaves the zero list and tests/helpers/brand.mjs returns to the eight names); label word-wrap round applied (owner ruling 2026-12-19: derive/arith.mjs never breaks a label inside a word, cases A-007, A-008, X-006, X-007 and X-008 regenerated); pending targeted verification and conductor acceptance",
  previousSeals: [
    { sha256: "d432a1d5cb3a727debc7d51dffa2fd1446a30d64a5c97d645108dd1b58777ff5", round: "first seal", cases: 90, occurrenceRows: 2173, verdict: "REWORK" },
    { sha256: "0b17ff222da3332f06e622dc787cbe9c42d9c4050a53a58a27e1b7156dfb1d8c", round: "single seal fix round", cases: 111, occurrenceRows: 3381, verdict: "integrated; the history guard flagged its Git object reads and the I1 scan reported unmatched occurrences of other block B seals" },
    { sha256: "e47a3328828d3d6a77370a83d8704657a00301136b83261e7cb9ebf11dbf225f", round: "integration micro-reseal (history guard, I1, lot-5 relink)", cases: 111, occurrenceRows: 3381, verdict: "integrated; the lot-3 Unicode audit found the leading U+00A0 classification vector folded to U+0020" },
    { sha256: "c3e99dc5e8544a6de0e04423516fcd28fcd7d16ac004ef010e526ccb4af0898b", round: "Unicode literal restoration and exact-path relink", cases: 111, occurrenceRows: 3381, verdict: "integrated; the selector-branch rule of P-006 reported the reviewed key of src/profile/lot4-export.ts:834, which no sealed allowance covered, and the lot-5 CR-10 seal left three bound lot-5 files to rebind" },
    { sha256: "682ac140cef29f74c0092a8f6b1e64f77e8959b1b1f003dce893da7b56cfe746", round: "P-006 reviewed selector-branch allowance and lot-5 CR-10 rebind", cases: 111, occurrenceRows: 3381, verdict: "integrated; the I1 scan still reported three base occurrences of src/react/workshop.tsx whose lines the block B commit dc183c2 edited (the residual of the exact-path relink)" },
    { sha256: "7f15b3512dd4ccd7b9e355f0b834a65adbdba654f2c52996011b84e741cb27ac", round: "I1 relocation of three base rows of src/react/workshop.tsx", cases: 111, occurrenceRows: 3381, verdict: "integrated into the block B squash; the fix round and the lot-3 transaction reseal changed bound files and the module of RA-01, restored the base lines of the relocated rows and added two block B tests with unreviewed occurrences" },
    { sha256: "74745d66d8f49a27d4eb87ef7cf04bef0b0855959e8339bcc0119f01106f6974", round: "block B final spec pass after the fix round, with the later RA-01 rebinds recorded in place in its receipt", cases: 111, occurrenceRows: 3381, verdict: "integrated into main fec4dae; the stage B2 ruling on the C24 replay found four inputs whose collaboration shared its ID with a call activity and two history-record rows of a file absent from the tracked tree" },
    { sha256: "85a68b7a54125f8e57d19bfcb76c685acca8abd328fd10d94eb0172f7ced597c", round: "stage B2 micro-reseal (unique collaboration ID in four inputs, rows I-0001 and I-0002 reclassified context-generic)", cases: 111, occurrenceRows: 3381, verdict: "integrated into the workbench branch; the step 6 rebind reviewed the remaining guard hits, renamed legacy-code identifiers, moved the refusal code and two legacy exports to block B modules, restored the sealed classifier exports and rewrote the S-1 witness" },
    { sha256: "32c2370fdc929f6daa58ea8e4a5caf180cc7b56d64970b28e5f432222abf8518", round: "stage B2 step 6 rebind", cases: 111, occurrenceRows: 3381, verdict: "integrated into the workbench branch; the step 9 README correction fixes two defects of this round (the RV-21 token-table cell and the receipt list of the seal hygiene)" },
    { sha256: "f457b5b2ff471c0357a5178156ab45d351207087d9e649d53ee996cec9e1dfa1", round: "stage B2 step 9 README correction", cases: 111, occurrenceRows: 3381, verdict: "integrated into the workbench branch; the stage B2 phase 2 integration carries the main vendor-py rebind and adds the navigation mapping records RV-22 and RV-23" },
    { sha256: "0fabab755365beaee76460180a2cdbc812a25aa3ce1029125cc67da2de04a1fb", round: "built-in look (owner ruling: the colours and the generic tags are not names)", cases: 111, occurrenceRows: 3381, verdict: "integrated into the workbench branch; the built-in look round restored the [App] and [Doc] tags and the look colours of 0.3.0, which withdrew the colour entry of the zero list (LX-PR-3) and returned tests/helpers/brand.mjs to the eight names" },
    { sha256: "4ab976c52c476796b872a659925825a04dbcd6a962f0c814e3b89e1cf3889792", round: "stage B2 phase 2 integration and built-in look reseal", cases: 111, occurrenceRows: 3381, verdict: "integrated into main (release 0.5.0); the 0.5.1 label word-wrap fix keeps every word whole, so derive/arith.mjs no longer cuts a word wider than the line width and five cases change" },
    { sha256: "e9eb3c559822e8e128b37651a1380debef7b1f7c7a809e689b2010fe1ed16d78", round: "vendor-py re-vendor rebind (main)", cases: 111, occurrenceRows: 3381, merged: true },
  ],
  authoringMethod: "Expected values read from the cited base lines and DESIGN clauses or computed by derive/arith.mjs, an independent re-implementation of the legacy formulas; no product module, codec, layout, renderer, exporter or command was executed and nothing was updated from actual output.",
  interpreterExecutedBeforeSeal: false,
  counts: {
    cases: manifest.cases.length,
    byGroup,
    occurrences: ledger.summary.occurrences,
    distributionMembers: ledger.summary.distributionMembers,
    memberOccurrences: ledger.summary.memberOccurrences,
    modules: ledger.modules.length,
  },
  unsealed: [
    { id: "U-1", point: "Explicit legacy retarget of document and data links to an earlier activity of the flow", owner: "owner", open: "OPEN-MIGRATION", designDefault: "retarget removed, endpoints preserved, relation reported (R-001); retarget value refused at load (S-011)" },
    { id: "U-2", point: "Legacy business values of the private record", owner: "private integration", open: null, designDefault: "supplied explicitly as injected data; pinned by canonical SHA-256 only (legacy-values.json, L-005)" },
    { id: "U-3", point: "Width-alias table of the legacy record equivalent to the base ambient decomposition", owner: "private integration", open: null, designDefault: "explicit alias table, fallback width otherwise, no ambient decomposition (R-003)" },
    { id: "U-4", point: "Composite glyphs and templates of the legacy looks", owner: "conductor and render/export sessions", open: "OPEN-RENDER-PRIMITIVES", designDefault: "supported explicit glyphs only, unsupported composites disabled; geometry inputs, element kinds and module selection sealed, not rendered pixels" },
    { id: "U-5", point: "Native transaction adapter staging", owner: "canvas session and conductor", open: "OPEN-HOOK", designDefault: "not exercised; legacy follow and auto-layout changes sealed only" },
    { id: "U-6", point: "Optional properties panel", owner: "owner", open: "OPEN-PANEL", designDefault: "untouched; no case depends on it" },
    { id: "U-7", point: "Release pins keeping existing callers on their release", owner: "conductor", open: "OPEN-LEGACY (ratified, DESIGN section 16 item 5)", designDefault: "not a seal value; no business default in the new package" },
  ],
  root: ROOT,
  executables: EXECUTABLES.map(([file, role]) => ({ file, sha256: sha(readFileSync(join(ROOT, file))), role })),
  files: walk(ROOT).filter((path) => path !== "seal.json").map((path) => entry(ROOT, path)),
  external: EXTERNAL.map((path) => entry(".", path)),
};
const text = JSON.stringify(seal, null, 1) + "\n";
writeFileSync(join(ROOT, "seal.json"), text);
console.log(sha(text));
