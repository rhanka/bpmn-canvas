import { fixturePolicy } from "../../helpers/injected-policy.mjs";

export const policy = structuredClone(fixturePolicy);
policy.presentation.callMarker = { value: "process-icon", className: "annotated-process-icon" };
policy.classification.annotationRoles[0].prefix = "[LX-D]";
policy.classification.annotationRoles[1].prefix = "[LX-A]";
policy.classification.annotationRoles[1].labelCase = "upper";
Object.assign(policy.presentation.layout.appBadge, { minWidth: 80, height: 30, chrome: 31, margin: 10 });
policy.classification.metadata = {
  kindPath: ["lx", "band"], actorPath: ["lx", "actor"], labelPath: ["lx", "caption"],
  external: "LX-X", role: "LX-R", reference: "LX-C",
};
policy.presentation.layout.reservedBands = { poolGap: 20, referenceInset: 30, itemGap: 10, attachmentInset: 5 };

const doc = value => `<documentation>${JSON.stringify({ lx: value })}</documentation>`;
const lane = (id, band, members = []) => `<lane id="${id}" name="${id}">${doc({ band })}${members.map(ref => `<flowNodeRef>${ref}</flowNodeRef>`).join("")}</lane>`;
const rel = (id, source, target, direction = "One", metadata = "") =>
  `<association id="${id}" sourceRef="${source}" targetRef="${target}" associationDirection="${direction}">${metadata}</association>`;
const seq = (id, source, target) => `<sequenceFlow id="${id}" sourceRef="${source}" targetRef="${target}"/>`;
export function xml({ companion = true, external = true, applications = true, invalid = false, renamed = false, di = "" } = {}) {
  const lanes = [lane("LX-z", "LX-R", ["LX-S", "LX-T"]), lane("LX-a", "LX-X", ["LX-C1", "LX-C2", "LX-C3", "LX-U"]), lane("LX-m", "LX-R", ["LX-V", "LX-E"])];
  return `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="LX-Defs" targetNamespace="urn:lx:test">
    <collaboration id="LX-Z"><participant id="LX-MainPool" processRef="LX-Main" name="Main band"/>
    ${companion ? '<participant id="LX-OtherPool" processRef="LX-Other" name="Stored caption"/>' : ""}</collaboration>
    <process id="LX-Main" name="Stored process">
      <laneSet id="LX-Lanes">${external ? lanes.join("") : lanes.filter((_, i) => i !== 1).join("")}</laneSet>
      ${external ? '<ioSpecification><dataInput id="LX-I" name="Input"/><dataOutput id="LX-O" name="Output"/><inputSet id="LX-IS"><dataInputRefs>LX-I</dataInputRefs></inputSet><outputSet id="LX-OS"><dataOutputRefs>LX-O</dataOutputRefs></outputSet></ioSpecification>' : ""}
      <startEvent id="LX-S" name="Start"/><task id="LX-T" name="Step #1">${external ? '<property id="LX-Prop"/><dataInputAssociation id="LX-AI"><sourceRef>LX-I</sourceRef><targetRef>LX-Prop</targetRef></dataInputAssociation>' : ""}</task>
      ${external ? `<callActivity id="LX-C1" name="External call"/><callActivity id="LX-C2" name="Return call"/><callActivity id="LX-C3" name="Notify"/><subProcess id="LX-U">${doc({ actor: "Unmapped role" })}</subProcess>` : ""}
      <task id="LX-V" name="Step #2">${external ? '<dataOutputAssociation id="LX-AO"><targetRef>LX-O</targetRef></dataOutputAssociation>' : ""}</task><endEvent id="LX-E" name="End"/>
      ${seq("LX-F1", "LX-S", "LX-T")}${external ? seq("LX-F2", "LX-T", "LX-C1") + seq("LX-F3", "LX-C1", "LX-V") : seq("LX-F4", "LX-T", "LX-V")}${seq("LX-F5", "LX-V", "LX-E")}
      ${invalid ? seq("LX-BadStart", "LX-V", "LX-S") + seq("LX-BadEnd", "LX-E", "LX-V") + seq("LX-BadOwner", "LX-T", "LX-Alien") : ""}
      ${companion ? `<textAnnotation id="LX-D1">${doc({ actor: "LX-z" })}<text>[LX-D] Shared record</text></textAnnotation><textAnnotation id="LX-D2"><text>[LX-D] Second record</text></textAnnotation>
      ${rel("LX-R1", "LX-D1", "LX-T")}${rel("LX-R2", "LX-D1", "LX-V")}${rel("LX-R3", "LX-D1", "LX-T", "None", doc({ caption: "Stored neutral" }))}${rel("LX-R4", "LX-D2", "LX-T")}` : ""}
      ${applications ? `<textAnnotation id="LX-App1"><text>[LX-A] one\n\ntwo</text></textAnnotation><textAnnotation id="LX-App2"><text>[LX-A] three</text></textAnnotation>${rel("LX-AppLink1", "LX-App1", "LX-T")}${rel("LX-AppLink2", "LX-App2", "LX-T")}` : ""}
      ${external ? rel("LX-X1", "LX-C2", "LX-S") + rel("LX-X2", "LX-E", "LX-C3") + rel("LX-X3", "LX-C2", "LX-S", "None") + rel("LX-X4", "LX-C2", "LX-I") + rel("LX-X5", "LX-O", "LX-C1") + rel("LX-X6", "LX-C1", "LX-T", "None") : ""}
    </process>
    ${companion ? `<process id="LX-Other" isExecutable="false">${doc({ band: "LX-C" })}<laneSet id="LX-ReferenceLanes">${lane("LX-Reference", "LX-C")}</laneSet></process>` : ""}
    ${invalid ? '<process id="LX-Stranger"><task id="LX-Alien"/></process>' : ""}
    ${di}
  </definitions>`.replaceAll("LX-z", renamed ? "LX-y" : "LX-z");
}

export const cases = {
  "roles": { external: false, companion: false, applications: false },
  "references": { external: false },
  "external": { companion: false },
  "combined": { renamed: true },
};

export function diagram(options) {
  const shapes = ["LX-MainPool", "LX-m", "LX-a", "LX-z", "LX-y", "LX-S", "LX-T", "LX-C1", "LX-C2", "LX-C3", "LX-U",
    "LX-V", "LX-E", "LX-I", "LX-O", "LX-OtherPool", "LX-Reference", "LX-D1", "LX-D2", "LX-App1", "LX-App2"];
  const edges = ["LX-F1", "LX-F2", "LX-F3", "LX-F4", "LX-F5", "LX-AI", "LX-AO", "LX-R1", "LX-R2", "LX-R3", "LX-R4",
    "LX-X1", "LX-X2", "LX-X3", "LX-X4", "LX-X5", "LX-X6", "LX-AppLink1", "LX-AppLink2"];
  const source = xml(options).replace('id="LX-F1" sourceRef=', 'id="LX-F1" name="LX-Flow" sourceRef=');
  const present = id => source.includes(`id="${id}"`);
  const di = shapes.filter(present).map((id, i) =>
    `<di:BPMNShape id="${id}-DI" bpmnElement="${id}" isHorizontal="true"><dc:Bounds x="${50 + i * 35}" y="${70 + i * 31}" width="120" height="65"/></di:BPMNShape>`)
    .concat(edges.filter(present).map(id =>
      `<di:BPMNEdge id="${id}-DI" bpmnElement="${id}"><d:waypoint x="140" y="170"/><d:waypoint x="180" y="210"/></di:BPMNEdge>`)).join("");
  return source.replace("</definitions>", `<di:BPMNDiagram id="LX-Diagram" name="Stored diagram"
    xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
    xmlns:d="http://www.omg.org/spec/DD/20100524/DI"><di:BPMNPlane id="LX-Plane" bpmnElement="LX-Z">${di}</di:BPMNPlane></di:BPMNDiagram></definitions>`);
}
