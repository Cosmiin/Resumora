import { describe, expect, it } from "vitest";
import { languagesIn, languageVerdict, levelsIn } from "./languages.ts";

const lang = (name: string, level: string, id = name) => ({ id, name, level });

describe("levelsIn", () => {
  it("reads fluent and proficient as C1, native and mother tongue as C2, two-word names first", () => {
    expect(levelsIn("Fluent")).toEqual([4]);
    expect(levelsIn("Proficient")).toEqual([4]);
    expect(levelsIn("Native")).toEqual([5]);
    expect(levelsIn("Limbă maternă")).toEqual([5]);
    expect(levelsIn("upper-intermediate")).toEqual([3]);
    expect(levelsIn("Mediu-avansat")).toEqual([3]);
    expect(levelsIn("C1+")).toEqual([4]);
    expect(levelsIn("Intermediară")).toEqual([2]);
  });

  it("reads a loose word in an ad's sentence only next to the word for level", () => {
    expect(levelsIn("un mediu dinamic", true)).toEqual([]);
    expect(levelsIn("engleză nivel mediu", true)).toEqual([2]);
    expect(levelsIn("Mediu")).toEqual([2]);
  });
});

describe("languagesIn", () => {
  it("names each language a text mentions, under any of its names, in the text's order", () => {
    expect(languagesIn("Limba engleză și germana la nivel avansat")).toEqual(["English", "German"]);
    expect(languagesIn("Fluent in Mandarin; Polish is a plus")).toEqual(["Mandarin", "Polish"]);
    expect(languagesIn("Excellent communication skills")).toEqual([]);
  });
});

describe("languageVerdict", () => {
  it("meets a level asked when the CV's level reaches it, C1 included for fluent", () => {
    expect(languageVerdict("Fluent English", [lang("Engleză", "C1")])).toEqual({ status: "met", evidence: "Engleză | C1", noLevel: [] });
    expect(languageVerdict("English at B1 level or above", [lang("Engleză", "Intermediar")])?.status).toBe("met");
    expect(languageVerdict("Native Romanian", [lang("Română", "Limbă maternă")])?.status).toBe("met");
  });

  it("is partial when the CV's level is below the one asked, or can't be read", () => {
    expect(languageVerdict("Limba engleză nivel avansat", [lang("Engleză", "B2")])?.status).toBe("partial");
    expect(languageVerdict("Native Romanian", [lang("Română", "C1")])?.status).toBe("partial");
    expect(languageVerdict("Fluent English", [lang("English", "")])).toEqual({ status: "partial", evidence: "English", noLevel: ["English"] });
  });

  it("is missing when a language it names is not on the CV, even if another one is met", () => {
    expect(languageVerdict("Fluent English and German", [lang("English", "C2")])).toEqual({ status: "missing", evidence: null, noLevel: [] });
  });

  it("asks each language the level named next to it", () => {
    expect(languageVerdict("Fluent English, basic German", [lang("English", "B1"), lang("German", "A2")])?.status).toBe("partial");
    expect(languageVerdict("Fluent English, basic German", [lang("English", "C1"), lang("German", "A2")]))
      .toEqual({ status: "met", evidence: "English | C1 | German | A2", noLevel: [] });
    expect(languageVerdict("English and German at B1 level or above", [lang("English", "B2")])?.status).toBe("missing");
  });

  it("is met by one of the languages it offers with or", () => {
    expect(languageVerdict("Limba engleză sau germană", [lang("Engleză", "B2")])).toEqual({ status: "met", evidence: "Engleză | B2", noLevel: [] });
    expect(languageVerdict("Fluent English or German", [lang("German", "B1")])?.status).toBe("partial");
  });

  it("meets a requirement that asks no level when the language is on the CV", () => {
    expect(languageVerdict("English", [lang("English", "B1")])?.status).toBe("met");
    expect(languageVerdict("Lucru într-un mediu internațional, engleză", [lang("English", "B1")])?.status).toBe("met");
  });

  it("reads a language the table does not know by the CV's own name for it", () => {
    expect(languageVerdict("Swahili, conversational", [lang("Swahili", "B1")])?.status).toBe("met");
    expect(languageVerdict("Swahili, conversational", [lang("Swahili", "A2")])?.status).toBe("partial");
  });

  it("leaves a requirement that names no language to the model", () => {
    expect(languageVerdict("Excellent communication skills", [lang("English", "C1")])).toBeNull();
  });
});
