// The shipped built-in look is profile data, not source: `tests/profile-src-literal-free.test.mjs` keeps the
// policy vocabulary out of `src/`, so the data lives in `policy/` and ships with the package (see `policy/NOTES.md`).
// The file is an envelope: the policy the renderer reads, and the DOM class prefix consumers style.
import data from "../../policy/reference-look.json" with { type: "json" };
import type { BusinessPolicy } from "./business-policy.js";

/**
 * Freezes `value` and everything below it. The shipped policy is one object every default resolution of
 * `profile` hands out, two canvases of one page included: a shallow freeze would let a caller rewrite a token
 * table and change every later drawing in the realm.
 */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

/** The look the restored 0.3 profile draws with when the caller injects no `businessPolicy`. */
// The policy schema allows a policy without codec facts (this one carries none); the TypeScript view of an
// injected policy still lists them, so the data crosses the type through `unknown`.
export const BUILTIN_LOOK: BusinessPolicy = deepFreeze(data.policy as unknown as BusinessPolicy);

/** The class prefix the restored look gives its shapes; the 0.3 names are a published surface. */
export const BUILTIN_CLASS_PREFIX: string = data.classPrefix;

/** True when the built-in look declares `id`: only the profile ids it names get it, every other id keeps the 0.4 rule. */
export function claimsProfile(id: string): boolean {
  const looks: ReadonlyArray<{ alias?: string }> = BUILTIN_LOOK.presentation.looks ?? [];
  return looks.some((entry) => entry.alias === id);
}
