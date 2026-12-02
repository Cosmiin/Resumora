import { describe, expect, it } from "vitest";
import { languageLevel } from "./evidence.ts";

const cv = (name: string, level: string) => [{ id: "l1", name, level }];

describe("languageLevel: a level word that is an ordinary word in the ad's sentence", () => {
  it("does not read \"mediu\" (environment) as a level: the level asked for stays the advanced one", () => {
    expect(languageLevel("Limba engleză nivel avansat, pentru un mediu internațional", cv("Engleză", "Intermediar")))
      .toEqual({ status: "partial", evidence: "Engleză | Intermediar" });
    expect(languageLevel("Limba engleză nivel avansat, pentru un mediu internațional", cv("Engleză", "C1")))
      .toEqual({ status: "met", evidence: "Engleză | C1" });
  });

  it("has nothing to decide when the only such word is not a level", () => {
    expect(languageLevel("Engleză pentru lucrul într-un mediu internațional", cv("Engleză", "B1"))).toBeNull();
    expect(languageLevel("Good English for a medium-sized team", cv("English", "B1"))).toBeNull();
  });

  it("reads it as a level next to the word for level", () => {
    expect(languageLevel("Engleză nivel mediu", cv("Engleză", "B1"))).toEqual({ status: "met", evidence: "Engleză | B1" });
    expect(languageLevel("Engleză nivel mediu", cv("Engleză", "A2"))).toEqual({ status: "partial", evidence: "Engleză | A2" });
    expect(languageLevel("English, medium level", cv("English", "B1"))).toEqual({ status: "met", evidence: "English | B1" });
    expect(languageLevel("Limba germană: nivelul mediu", cv("Germană", "B2"))).toEqual({ status: "met", evidence: "Germană | B2" });
    expect(languageLevel("Medium-level English", cv("English", "B1"))).toEqual({ status: "met", evidence: "English | B1" });
    // The ordinary word comes first, the level after it: every place the word stands is looked at.
    expect(languageLevel("Lucru într-un mediu internațional; engleză nivel mediu", cv("Engleză", "B1"))).toEqual({ status: "met", evidence: "Engleză | B1" });
    expect(languageLevel("Lucru într-un mediu internațional; engleză nivel mediu", cv("Engleză", "A2"))).toEqual({ status: "partial", evidence: "Engleză | A2" });
  });

  it("still reads it as the level a CV gives", () => {
    expect(languageLevel("English at B2 level or above", cv("Engleză", "Mediu"))).toEqual({ status: "partial", evidence: "Engleză | Mediu" });
    expect(languageLevel("English at B1 level or above", cv("Engleză", "Mediu"))).toEqual({ status: "met", evidence: "Engleză | Mediu" });
  });
});
