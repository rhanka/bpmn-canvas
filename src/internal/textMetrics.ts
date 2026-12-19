import type { BusinessPolicy } from "./business-policy.js";
import { ProfileContractError } from "../profile/canonical.js";

/** Measure code points with the caller's table and explicit aliases. */
export function textWidth(text: string, size: number, bold = false, policy?: BusinessPolicy): number {
  const metrics = policy?.metrics;
  if (!metrics) throw new ProfileContractError("profile-resource-missing");
  const table = bold ? metrics.bold : metrics.regular;
  let sum = 0;
  for (const point of text ?? "") {
    const alias = metrics.aliases.find(a => a.from === point);
    const code = (alias?.to ?? point).codePointAt(0)!;
    const index = code - metrics.firstCodePoint;
    const width = index >= 0 && index < table.length ? table[index]! : metrics.fallback;
    sum += width * size / 1000;
  }
  return sum;
}

/**
 * Greedy word wrap of `text` with any width function. Lines break only at white space and at explicit newlines,
 * never inside a word: a word wider than `maxWidth` stays whole on its own line and overflows that width.
 */
export function wrapWords(text: string, maxWidth: number, width: (line: string) => number): string[] {
  const lines: string[] = [];
  for (const para of (text ?? "").split("\n")) {
    let cur = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const cand = cur ? `${cur} ${word}` : word;
      if (!cur || width(cand) <= maxWidth) {
        cur = cand;
        continue;
      }
      lines.push(cur);
      cur = word;
    }
    lines.push(cur);
  }
  return lines.length ? lines : [""];
}

/** Greedy word wrap with the caller's metrics; a word wider than maxWidth stays whole (see `wrapWords`). */
export function wrapText(text: string, size: number, maxWidth: number, bold = false, policy?: BusinessPolicy): string[] {
  return wrapWords(text, maxWidth, line => textWidth(line, size, bold, policy));
}

/** Width of the box the drawing engine wraps an external label in, and its default label size (bpmn-js values). */
export const EXTERNAL_LABEL_WIDTH = 90;
export const EXTERNAL_LABEL_HEIGHT = 20;

/** A label box in diagram coordinates. */
export interface LabelBounds { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/**
 * The default external label bounds of a shape without a BPMNLabel, as the drawing engine places them: a
 * 90 x 20 box centred under the shape.
 */
export function defaultExternalLabelBounds(shape: LabelBounds): LabelBounds {
  const cx = shape.x + shape.width / 2;
  const top = shape.y + shape.height;
  return { x: cx - EXTERNAL_LABEL_WIDTH / 2, y: top, width: EXTERNAL_LABEL_WIDTH, height: EXTERNAL_LABEL_HEIGHT };
}

/**
 * Fit an external label once, for geometry and painting alike. `bounds` is the BPMNLabel box when `stated`,
 * otherwise the default box (`defaultExternalLabelBounds`).
 *
 * - The text wraps at white space only (`wrapWords`), at the width the drawing engine wraps it at: the label
 *   width, at least 90.
 * - A stated label keeps the number of lines its height holds (at least one, or the explicit lines of the text).
 *   When the text needs more lines at that width, the width grows to the narrowest one that keeps the text within
 *   those lines, instead of wrapping below the stated height. The height grows only when a break is still needed
 *   (explicit newlines beyond the stated lines).
 * - The default box wraps at 90 and is at least as wide as the longest word.
 *
 * The box is centred on the centre x of `bounds` and keeps its top, as the drawing engine places external labels:
 * a label whose lines fit the stated height stays inside the stated box, clear of the flow the author kept it off.
 */
export function fitExternalLabel(text: string, bounds: LabelBounds, stated: boolean, measure: (line: string) => number, lineHeight: number): {
  lines: string[]; bounds: LabelBounds;
} {
  // One measure per distinct line: the width function may be backed by the drawing engine.
  const known = new Map<string, number>();
  const width = (line: string): number => {
    let w = known.get(line);
    if (w === undefined) known.set(line, (w = measure(line)));
    return w;
  };
  const start = Math.max(bounds.width, EXTERNAL_LABEL_WIDTH);
  let lines = wrapWords(text, start, width);
  if (stated) {
    const paragraphs = (text ?? "").split("\n").length;
    const room = Math.max(1, Math.floor(bounds.height / lineHeight + 1e-9), paragraphs);
    if (lines.length > room) {
      // The narrowest fitting width is the width of one of its lines, a run of consecutive words of one paragraph.
      const candidates = new Set<number>();
      for (const para of (text ?? "").split("\n")) {
        const words = para.split(/\s+/).filter(Boolean);
        for (let i = 0; i < words.length; i += 1) {
          for (let j = i + 1; j <= words.length; j += 1) {
            const w = width(words.slice(i, j).join(" "));
            if (w > start) candidates.add(w);
          }
        }
      }
      // The greedy wrap never needs more lines at a larger width, so the first fitting candidate is found by
      // bisection. The widest candidate (a whole paragraph on one line) always fits.
      const sorted = [...candidates].sort((a, b) => a - b);
      let low = 0;
      let high = sorted.length - 1;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (wrapWords(text, sorted[mid]!, width).length <= room) high = mid;
        else low = mid + 1;
      }
      if (sorted.length) lines = wrapWords(text, sorted[low]!, width);
    }
  }
  const textW = Math.max(0, ...lines.map(width));
  const cx = bounds.x + bounds.width / 2;
  return {
    lines,
    bounds: { x: Math.round(cx - textW / 2), y: bounds.y, width: Math.ceil(textW), height: Math.ceil(lines.length * lineHeight) },
  };
}

/** Fit the display text once, using the same metrics for geometry and painting. */
export function measureApplication(text: string, hostWidth: number, policy: BusinessPolicy, bold = true, fitLines = false): {
  width: number; height: number; lines: string[];
} {
  const badge = policy.presentation.layout?.appBadge;
  if (!badge) throw new ProfileContractError("profile-resource-missing");
  const sourceLines = text.split("\n");
  const multiline = fitLines || !!(policy.classification.metadata || policy.presentation.layout?.reservedBands);
  const wanted = (multiline
    ? Math.max(...sourceLines.map(line => textWidth(line, badge.font, bold, policy)))
    : textWidth(text, badge.font, bold, policy)) + badge.chrome;
  const width = Math.min(Math.max(badge.minWidth, hostWidth - 2 * badge.margin), Math.max(badge.minWidth, Math.ceil(wanted)));
  const lines = wanted <= width ? sourceLines : wrapText(text, badge.font, width - badge.chrome, bold, policy);
  const height = !multiline && wanted <= width ? badge.height
    : Math.max(badge.height, Math.ceil(lines.length * badge.font * policy.metrics.lineHeight + 8));
  return { width, height, lines };
}
