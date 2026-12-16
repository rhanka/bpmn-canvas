import { test } from "node:test";
import assert from "node:assert/strict";
import { brandHashesSha256, brandTokens, hashOf } from "./helpers/brand.mjs";

test("should pin the shared union of brand hashes", () => {
  assert.equal(brandHashesSha256, "e51a156a96947fb7f3099300e74818de3d082936bcf4a9b4d2a83dea2fd593f7");
});

test("should detect synthetic single words through extra hashes", () => {
  const token = "alpha";
  assert.deepEqual(brandTokens("Alpha alphaBeta beta_alpha", [hashOf(token)]), ["Alpha", "alpha"]);
});

test("should detect overlapping synthetic adjacent word pairs through extra hashes", () => {
  const token = ["alpha", "beta"].join(" ");
  const extraHashes = [hashOf(token)];
  assert.deepEqual(brandTokens("delta Alpha Beta gamma", extraHashes), ["Alpha Beta"]);
  for (const separator of ["  ", "\n", "-", "_"]) {
    assert.deepEqual(brandTokens(["alpha", "beta"].join(separator), extraHashes), []);
  }
});

test("should detect synthetic bracketed forms including common array indices through extra hashes", () => {
  for (const inner of ["gamma", "gamma_0", "0", "i"]) {
    const token = `[${inner}]`;
    const extraHashes = [hashOf(token)];
    assert.deepEqual(brandTokens(`value${token.toUpperCase()}`, extraHashes), [token.toUpperCase()]);
    assert.deepEqual(brandTokens(inner, extraHashes), []);
  }
});
