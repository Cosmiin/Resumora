import type { Locale } from "@resumora/shared";

type Answer = { line: string; criterion: "what" | "size" | "tools" | "result"; question: string; text: string };
export type WriteCase = { id: string; title: string; company: string; locale: Locale; appLang?: Locale; current?: boolean; lines: string[]; answers: Answer[] };

/** Invented roles, none from the fields of the prompt's own examples (library, kitchen, school, events, lab, gym). */
export const CASES: WriteCase[] = [
  {
    // Three results picked for one line whose work spans several actions.
    id: "automation-three-results", title: "Automation Consultant", company: "Northlane", locale: "en",
    lines: [
      "Delivered 50–60 automation projects from solution design to deployment, using REST APIs, Make and Zapier.",
      "Managed concurrent implementations, added monitoring and recovery safeguards, and enabled clients to maintain or adjust documented workflows independently.",
    ],
    answers: [{ line: "b2", criterion: "result", question: "What changed thanks to your work?", text: "manual work down by 30%, failed runs down by 40%, client support requests down by 25%" }],
  },
  {
    id: "warehouse-ro", title: "Coordonator depozit", company: "Transvest", locale: "ro",
    lines: ["Am coordonat livrările către clienți și am planificat rutele șoferilor.", "Am gestionat stocurile depozitului în SAP."],
    answers: [
      { line: "b1", criterion: "size", question: "Câte livrări?", text: "până la 80 de livrări pe zi" },
      { line: "b1", criterion: "result", question: "Ce s-a schimbat datorită muncii tale?", text: "livrările la timp au crescut cu 15%, costul cu combustibilul a scăzut cu 10%" },
    ],
  },
  {
    // The result has no action in the line it plainly belongs to.
    id: "sales-loose-result", title: "Account Manager", company: "Bright Paper", locale: "en",
    lines: ["Looked after key accounts and prepared quarterly business reviews."],
    answers: [
      { line: "b1", criterion: "size", question: "How many accounts?", text: "25 accounts" },
      { line: "b1", criterion: "tools", question: "Which tool did you use?", text: "Salesforce" },
      { line: "b1", criterion: "result", question: "What changed thanks to your work?", text: "churn down by 12%" },
    ],
  },
  {
    // An English CV answered in Romanian, in the person's own loose words, in a role they still have.
    id: "support-free-text", title: "Customer Support Lead", company: "Orbit", locale: "en", appLang: "ro", current: true,
    lines: ["Handle escalated tickets and write help centre articles.", "Train new support agents."],
    answers: [
      { line: "b1", criterion: "result", question: "Ce s-a schimbat datorită muncii tale?", text: "pai cam 20% mai putine tichete repetate dupa ce am scris articolele si raspundem in 2 ore in loc de 6" },
      { line: "b2", criterion: "size", question: "Câți colegi?", text: "vreo 8 pe an" },
    ],
  },
  {
    // Work done with others stays work done with others.
    id: "team-work", title: "Backend Developer", company: "Finora", locale: "en",
    lines: ["Was part of the team that moved the payments service to Kubernetes.", "Kept the runbooks up to date."],
    answers: [{ line: "b1", criterion: "result", question: "What changed thanks to your work?", text: "downtime down by 60%" }],
  },
  {
    id: "developer-two-results", title: "Backend Developer", company: "Finora", locale: "en",
    lines: ["Kept the runbooks up to date.", "Fixed bugs in the billing API and wrote integration tests."],
    answers: [
      { line: "b2", criterion: "result", question: "What changed thanks to your work?", text: "billing errors down by 35%, releases every week instead of every month" },
    ],
  },
  {
    id: "nurse-ro-long", title: "Asistent medical", company: "Clinica Sana", locale: "ro", current: true,
    lines: ["Administrez tratamente, monitorizez pacienții internați, completez fișele electronice și instruiesc familiile pentru îngrijirea la domiciliu."],
    answers: [
      { line: "b1", criterion: "size", question: "Câți pacienți?", text: "12–15 pacienți pe tură" },
      { line: "b1", criterion: "result", question: "Ce s-a schimbat datorită muncii tale?", text: "reinternările au scăzut cu 18%, erorile din fișe au scăzut cu 30%" },
    ],
  },
];
