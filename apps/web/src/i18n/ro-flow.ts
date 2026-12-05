import type { flowEn } from "./en-flow.ts";

/** Romanian copy for the six-step enrichment. The type makes a missing or extra key a compile error. */
export const flowRo: Record<keyof typeof flowEn, string> = {
  "flow.step.import": "Import",
  "flow.step.roles": "Roluri",
  "flow.step.improve": "Îmbunătățire",
  "flow.step.final": "Final",
  "flow.steps": "Pași",
  "flow.sub.questions": "Rolul {i} din {n} · întrebări",
  "flow.sub.approval": "Rolul {i} din {n} · aprobare",

  "flow.roles.title": "Verifică-ți rolurile",
  "flow.roles.lead": "Unde e cazul, îți propunem să unim rânduri despre aceeași muncă. Nu se schimbă nimic dacă nu alegi tu.",
  "flow.roles.loading": "Îți citim rolurile…",
  "flow.roles.nothing": "Am găsit {n} roluri; nimic de corectat",
  "flow.roles.nothingOne": "Am găsit 1 rol; nimic de corectat",
  "flow.roles.now": "Acum",
  "flow.roles.proposed": "Propunere",
  "flow.roles.merge": "Unește",
  "flow.roles.closest": "Unește",
  "flow.roles.split": "Desparte",
  "flow.roles.shorten": "Scurtează",
  "flow.roles.leave": "Lasă așa",
  "flow.roles.leftMerge": "Le lași separate: scorul nu scade din asta; doar rândurile care se repetă aproape cuvânt cu cuvânt pierd puncte la formă.",
  "flow.roles.stillHere": "Lucrezi încă aici?",
  "flow.roles.yes": "Da",
  "flow.roles.no": "Nu",
  "flow.roles.endedIn": "Până când?",
  "flow.continue": "Continuă",
};
