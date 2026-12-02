import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { computeMatchScore, emptyCv, type CvContent, type JobExtraction, type MatchLabel } from "@resumora/shared";
import { setLanguage } from "../i18n/language.ts";
import { Insights } from "./Insights.tsx";

const job: JobExtraction = {
  title: "QA Engineer", company: "Nord", location: null, workMode: "unknown", employmentType: "unknown", seniority: "junior", salary: null,
  summary: "", responsibilities: [], benefits: [], applyBy: null, isJobPosting: true,
  requirements: [
    { text: "Experience in automation testing.", kind: "must", category: "experience" },
    { text: "Postman", kind: "must", category: "skill" },
    { text: "English at B2 level.", kind: "must", category: "language" },
    { text: "ISTQB certificate", kind: "must", category: "education" },
    { text: "SQL", kind: "nice", category: "skill" },
  ],
  keywords: ["Selenium", "Postman", "Cypress", "CI/CD"],
};
const label = (ref: string, status: MatchLabel["status"], evidence: string | null = null, inferred = false): MatchLabel =>
  ({ ref, kind: ref.startsWith("k:") ? "keyword" : "requirement", status, evidence, inferred });
const score = (labels: MatchLabel[]) => computeMatchScore({ job, labels, cvSeniority: "junior", keptInferred: new Set() });
const role = (id: string, title: string, company: string, lines: string[]) => ({ id, company, title, location: "", startDate: "2024-03", endDate: "", current: true,
  description: "", notes: [], bullets: lines.map((text, i) => ({ id: `${id}-b${i}`, text })) });
const cv: CvContent = { ...emptyCv("en"), experience: [role("r1", "Tester", "Brândușa", ["Automated 25 login scenarios with Selenium", "Checked REST responses in Postman"])],
  technicalSkills: [{ id: "s1", name: "Cypress" }] };

const base = score([label("r0", "partial", "Checked REST responses in Postman"), label("r1", "met", "Postman"), label("r2", "missing"), label("r3", "missing"), label("r4", "missing"),
  label("k:Selenium", "missing"), label("k:Postman", "met", "Postman"), label("k:Cypress", "missing"), label("k:CI/CD", "missing")]);
const final = score([label("r0", "met", "Automated 25 login scenarios with Selenium"), label("r1", "met", "Postman"), label("r2", "missing"), label("r3", "partial", "Tester"), label("r4", "missing"),
  label("k:Selenium", "met", "Automated 25 login scenarios with Selenium"), label("k:Postman", "met", "Checked REST responses in Postman"),
  label("k:Cypress", "met", "Cypress", true), label("k:CI/CD", "missing")]);

describe("what the person learns after a tailoring", () => {
  it("says what the job asks for in a few lines: the must-haves, the nice-to-haves and the level", () => {
    setLanguage("en");
    render(<Insights base={base} final={final} job={job} cv={cv} />);
    const asks = within(screen.getByRole("region", { name: "What this job really asks for" }));
    expect(asks.getByText("Must-haves: Experience in automation testing; Postman; English at B2 level, and 1 more.")).toBeInTheDocument();
    expect(asks.getByText("Nice to have: SQL.")).toBeInTheDocument();
    expect(asks.getByText("Level: Junior.")).toBeInTheDocument();
  });

  it("shows where the CV has each keyword of the ad, and which ones tailoring added", () => {
    setLanguage("en");
    render(<Insights base={base} final={final} job={job} cv={cv} />);
    const rows = within(screen.getByRole("list", { name: "Where your CV shows each keyword" })).getAllByRole("listitem").map((item) => item.textContent);
    expect(rows).toEqual([
      "Selenium in Tester · Brândușa added by tailoring",
      "Postman in Tester · Brândușa",
      "Cypress partly: in your skills",
      "CI/CD not on your CV",
    ]);
  });

  it("lists what still holds the match down, the biggest gain first, each with its points and what to do", () => {
    setLanguage("en");
    render(<Insights base={base} final={final} job={job} cv={cv} />);
    const steps = within(screen.getByRole("list", { name: "Raise your match" })).getAllByRole("listitem");
    // The must-have that is not shown at all caps the match, so it leads.
    expect(steps[0]).toHaveTextContent("English at B2 level.");
    expect(steps[0]).toHaveTextContent("Must-have");
    // What to do names the place on the CV: a language goes under Languages, a certificate under Education or Certifications.
    expect(steps[0]).toHaveTextContent("If it is true for you, add the language and your level under Languages.");
    expect(steps[0]!.textContent).toMatch(/^\+\d+/);
    const texts = steps.map((step) => step.textContent ?? "");
    expect(texts.some((text) => text.includes("ISTQB certificate") && text.includes("write it under Education or Certifications"))).toBe(true);
    expect(texts.some((text) => text.includes("SQL") && text.includes("Not on your CV. If it is true for you, say so in your answers"))).toBe(true);
    expect(texts.some((text) => text.includes("Cypress") && text.includes("Keyword") && text.includes("Your CV hints at it"))).toBe(true);
    // Five at most; the rest are counted.
    expect(steps).toHaveLength(5);
    expect(screen.queryByText(/smaller ones/)).toBeNull();
  });

  it("says so when nothing holds the match down", () => {
    setLanguage("en");
    const all = score(final.labels.map((item) => ({ ...item, status: "met" as const, inferred: false, evidence: "x" })));
    render(<Insights base={base} final={all} job={job} cv={cv} />);
    expect(screen.getByText("Nothing holds your match down: your CV shows everything the ad asks for.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Raise your match" })).toBeNull();
  });

  it("is written in Romanian when the interface is", () => {
    setLanguage("ro");
    render(<Insights base={base} final={final} job={job} cv={cv} />);
    expect(screen.getByRole("region", { name: "Ce cere de fapt acest job" })).toBeInTheDocument();
    expect(screen.getByText("Nivel: Junior.")).toBeInTheDocument();
    const rows = within(screen.getByRole("list", { name: "Unde apare fiecare cuvânt-cheie în CV-ul tău" })).getAllByRole("listitem").map((item) => item.textContent);
    expect(rows[0]).toBe("Selenium în Tester · Brândușa adăugat la adaptare");
    expect(rows[3]).toBe("CI/CD nu apare în CV");
    expect(within(screen.getByRole("list", { name: "Crește potrivirea" })).getAllByRole("listitem")[0]).toHaveTextContent("Obligatoriu");
    setLanguage("en");
  });
});
