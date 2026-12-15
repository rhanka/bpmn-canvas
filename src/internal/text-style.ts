import type { AnnotatedTokens, BpmnCanvasOptions, RenderOptions, TextRendererOptions, TextStyle } from "../types.js";
import { tokensFromOptions } from "./token-options.js";

/**
 * The text styles the caller asked for: the two styles the drawing engine takes, and the title size of the pools
 * and lanes that goes with them. Nothing stated, nothing passed on: the drawing engine keeps all of its defaults.
 */
export interface ResolvedTextStyles {
  /** The `textRenderer` config of the Viewer or Modeler. Absent when the caller stated no style. */
  readonly textRenderer?: TextRendererOptions;
  /** Font size of the default text, for a profile that writes its own text: the size of `defaultStyle`. */
  readonly textFontSize?: number;
  /** Font size of the lane and pool titles: the default text size two points up. */
  readonly titleFontSize?: number;
}

/**
 * Resolve the text styles of these options. The `fontSize` of the look tokens derives both styles: the default text
 * at that size and the external labels one point under it, as the drawing engine derives them. A style stated by the
 * caller wins field by field: `defaultStyle.fontSize` sets the default text alone and `externalStyle.fontSize` the
 * external labels alone, so the external size stays the one the look-token size derives unless the caller names it.
 * Only without a look-token size does an explicit default size carry the external size, one point under it. The
 * titles of the pools and lanes follow the default size two points up, as the profiles that draw their own headers
 * already do.
 */
export function resolveTextStyles(options: BpmnCanvasOptions | RenderOptions): ResolvedTextStyles {
  const defaultStated = options.textRenderer?.defaultStyle;
  const externalStated = options.textRenderer?.externalStyle;
  const lookSize = tokensFromOptions(options)?.fontSize;
  const defaultSize = defaultStated?.fontSize ?? lookSize;
  const derivedExternal = lookSize !== undefined ? lookSize : defaultSize;
  const externalSize = externalStated?.fontSize ?? (derivedExternal === undefined ? undefined : derivedExternal - 1);
  const defaultStyle: Partial<TextStyle> = { ...defaultStated, ...(defaultSize === undefined ? {} : { fontSize: defaultSize }) };
  const externalStyle: Partial<TextStyle> = { ...externalStated, ...(externalSize === undefined ? {} : { fontSize: externalSize }) };
  const textRenderer: TextRendererOptions = {
    ...(Object.keys(defaultStyle).length ? { defaultStyle } : {}),
    ...(Object.keys(externalStyle).length ? { externalStyle } : {}),
  };
  return {
    ...(Object.keys(textRenderer).length ? { textRenderer } : {}),
    ...(defaultSize === undefined ? {} : { textFontSize: defaultSize }),
    ...(defaultSize === undefined ? {} : { titleFontSize: defaultSize + 2 }),
  };
}

/**
 * The look tokens of these options, with the text size the caller asked for: `textRenderer.defaultStyle.fontSize`
 * wins over the token, so a look that draws its own text follows an enlarged text like the upstream drawing does.
 */
export function lookTokensFromOptions(options: BpmnCanvasOptions | RenderOptions): Partial<AnnotatedTokens> | undefined {
  const tokens = tokensFromOptions(options);
  const fontSize = options.textRenderer?.defaultStyle?.fontSize;
  return fontSize === undefined ? tokens : { ...tokens, fontSize };
}
