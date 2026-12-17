# policy/

The built-in look data of the package.

`reference-look.json` is a complete business policy: the look the `legend` profile draws with when the
caller injects no `businessPolicy`. It is data, not code: `src/internal/builtin-look.ts` loads it, the
renderer draws it through the same injected-policy mechanism every consumer uses, and an explicit
`businessPolicy` still wins.

The file lives outside `src/` on purpose. `tests/profile-src-literal-free.test.mjs` scans `src/` for the
sealed lexicon and pairs every occurrence with a ledger row of the base commit, so a new source file cannot
carry the vocabulary of an injected policy. The data ships next to the compiled package as
`policy/reference-look.json` (see `files` in `package.json`) and is bundled into the browser builds.

Shipping the look puts its fill and line colours back in the package. The sealed migration probe keeps no
colour entry: the owner ruled that colours and the generic notation tags are not names, so `LX-PR-3`
(six-digit colour) left the zero list. `node scripts/update-profile-scope.mjs --check`, the zero-list case
of `tests/profile-externalization.probe.mjs` and the x24 seal pass with this data in the tree.

What the restored data keeps from the 0.3 look: the palette, the black outlines, the text metrics, the
swimlane layout dimensions, the palette entries with their titles and the `[App]`/`[Doc]` annotation tags,
the draw.io export styles and the `legend-*` DOM classes consumers style.

What it does not keep, and why:

- nothing of the look itself: only company, brand and product names were ever meant to leave, and this data
  carries none. The neutralisation had also replaced the two annotation tags (`[App]`, `[Doc]`) and two
  palette titles by product-sounding labels; those are generic vocabulary, so they are back as 0.3 shipped
  them;
- the font name in the metrics licence note: the Adobe AFM attribution lives in `THIRD_PARTY_NOTICES.md`
  and `licenses/`, so the note points there instead of naming the face;
- the decode rule for the third-party stencil shape: an import rule for a foreign draw.io stencil, not
  part of the drawing; a consumer that needs it injects it with its own policy.
