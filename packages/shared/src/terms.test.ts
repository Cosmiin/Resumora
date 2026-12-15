import { describe, expect, it } from "vitest";
import { findTerm, foldTerm, hasTerm, termAt } from "./terms.ts";

describe("foldTerm", () => {
  it("drops accents and both Romanian s/t forms, lowers the case and keeps one space", () => {
    // ş (cedilla) and ș (comma below) are written as escapes so no editor mixes them up.
    expect(foldTerm("  Şef   de TURĂ ")).toBe("sef de tura");
    expect(foldTerm("Șef de tură")).toBe("sef de tura");
    expect(foldTerm("Raportare financiară")).toBe("raportare financiara");
  });
});

describe("hasTerm", () => {
  it.each([
    ["Built dashboards in PowerBI", "Power BI"],
    ["Power-BI reports", "Power BI"],
    ["power bi", "Power BI"],
    ["Built reports in Power BI", "PowerBI"],
    ["Java, Spring", "Java"],
    ["Raportare financiară lunară", "raportare financiara"],
    ["Şef de tură", "șef"],
    ["C# and .NET", "C#"],
    ["C and C++", "C++"],
    ["CI/CD pipelines", "CI CD"],
    ["Node.js services", "NodeJS"],
    ["ISO-9001 audits", "ISO 9001"],
  ])("finds the term in %j as %j", (text, term) => {
    expect(hasTerm(text, term)).toBe(true);
  });

  it.each([
    ["JavaScript and React", "Java"],
    ["C and C++", "C#"],
    ["C++", "C"],
    ["SAPUI5 apps", "SAP"],
    ["Excel, Word", "Excel Word"],
    ["Power (BI)", "Power BI"],
    ["", "Excel"],
    ["Excel", ""],
    ["Excel", "++"],
  ])("does not find it in %j as %j", (text, term) => {
    expect(hasTerm(text, term)).toBe(false);
  });

  it("reads letters written as a letter and a combining mark", () => {
    expect(hasTerm("șef de echipă", "șef de echipă")).toBe(true);
  });
});

describe("termAt", () => {
  it("gives the span as the text writes it", () => {
    const text = "Built PowerBI dashboards";
    const at = termAt(text, "Power BI");
    expect(at).toEqual({ start: 6, end: 13 });
    expect(text.slice(at!.start, at!.end)).toBe("PowerBI");
  });

  it("covers every word of a term written apart, and nothing past it", () => {
    const text = "Ran CI / CD, then tests";
    const at = termAt(text, "CI/CD")!;
    expect(text.slice(at.start, at.end)).toBe("CI / CD");
  });

  it("is null when the term is not there", () => {
    expect(termAt("JavaScript", "Java")).toBeNull();
  });
});

describe("findTerm", () => {
  it("gives the first text holding any form, with the words as written there", () => {
    expect(findTerm(["Summary text", "Led the Power-BI rollout", "Power BI"], ["Business Intelligence", "Power BI"]))
      .toEqual({ text: "Led the Power-BI rollout", quote: "Power-BI" });
  });

  it("is null when no form is anywhere", () => {
    expect(findTerm(["Excel", "Word"], ["Power BI", "Tableau"])).toBeNull();
  });
});
