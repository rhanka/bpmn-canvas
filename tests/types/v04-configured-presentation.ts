import type { AnnotatedTokens, BpmnCanvasOptions, RenderOptions } from "../../src/index.js";

const tokens: Partial<AnnotatedTokens> = {
  docLinkArrow: "triangle-open", dataLinkDash: "5 5", roleLabelCase: "upper",
  appLabelCase: "none", appLabelWeight: 700, gatewayLabelWeight: 700,
  branchLabelText: "#123456", branchLabelCase: "upper", branchLabelWeight: 700,
};
const canvas: BpmnCanvasOptions = { tokens };
const render: RenderOptions = { tokens };
void [canvas, render];
