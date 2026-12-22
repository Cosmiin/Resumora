import { describe, expect, it } from "vitest";
import { languageGaps, languageName, languagesIn, languageVerdict, LEVELS, levelsIn, onlyLanguages } from "./languages.ts";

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

const KNOWN = ["English", "Romanian", "French", "German", "Spanish", "Italian", "Portuguese", "Dutch", "Polish", "Russian", "Ukrainian",
  "Hungarian", "Czech", "Slovak", "Bulgarian", "Greek", "Turkish", "Arabic", "Hebrew", "Chinese", "Mandarin", "Cantonese", "Japanese", "Korean",
  "Hindi", "Swedish", "Norwegian", "Danish", "Finnish", "Serbian", "Croatian"];
const LOCALES = ["en", "ro", "fr", "de", "es", "it"] as const;

describe("LEVELS", () => {
  it("lists the six levels a person picks from, lowest first, each read back as its own rank", () => {
    expect(LEVELS).toEqual(["A1", "A2", "B1", "B2", "C1", "C2"]);
    LEVELS.forEach((level, rank) => expect(levelsIn(level)).toEqual([rank]));
  });
});

describe("languageName", () => {
  it("gives every language the table knows a name in each of the six languages, one the table reads back", () => {
    expect(KNOWN).toHaveLength(31);
    for (const name of KNOWN) {
      for (const locale of LOCALES) {
        const shown = languageName(name, locale);
        expect(shown, `${name} in ${locale}`).toBeTruthy();
        expect(languagesIn(shown!), `${name} in ${locale}: ${shown}`).toEqual([name]);
      }
    }
  });

  it("writes the name as a CV in that language does, with its own letters", () => {
    expect(languageName("English", "en")).toBe("English");
    expect(languageName("English", "ro")).toBe("Engleză");
    expect(languageName("French", "fr")).toBe("Français");
    expect(languageName("German", "de")).toBe("Deutsch");
    expect(languageName("Spanish", "es")).toBe("Español");
    expect(languageName("Serbian", "ro")).toBe("Sârbă");
    expect(languageName("Dutch", "ro")).toBe("Olandeză");
    expect(languageName("Turkish", "de")).toBe("Türkisch");
  });

  it("has no name for a language the table does not know", () => {
    expect(languageName("Klingon", "ro")).toBeNull();
    expect(languageName("engleză", "ro")).toBeNull();
  });
});

describe("onlyLanguages", () => {
  it("is true for a language's name, whatever its case and accents", () => {
    for (const text of ["ENGLEZA", "  Engleză ", "Deutsch", "español"]) expect(onlyLanguages(text), text).toBe(true);
  });

  it("is true with the level beside it, in any order and with brackets", () => {
    for (const text of ["German B2", "B2 German", "English (C1)", "English C1/C2", "fluent English", "native German speaker", "upper-intermediate French",
      "engleză avansată", "engleză mediu spre avansat", "limba engleză B2", "Germană - nivel mediu"]) expect(onlyLanguages(text), text).toBe(true);
  });

  it("is true with the words for how a language is known or used, and for more than one language", () => {
    for (const text of ["Limba engleză", "written English", "English skills", "spoken and written English", "Business English", "good command of English",
      "cunoștințe de limba germană", "engleză scris și vorbit", "English and French", "engleză sau germană", "idioma inglés", "Englisch Niveau C1"]) {
      expect(onlyLanguages(text), text).toBe(true);
    }
  });

  it("is false when the language's name says something about another thing, and without one", () => {
    for (const text of ["German tax law", "French cuisine", "Italian market", "English literature", "nail polish", "Excel", "B2", "fluent", "language skills", ""]) {
      expect(onlyLanguages(text), text).toBe(false);
    }
  });
});

describe("languageGaps", () => {
  it("names each language the CV does not show at the level asked, in the text's order", () => {
    expect(languageGaps("Fluent English (C1) and German", [lang("English", "B2")])).toEqual(["English", "German"]);
    expect(languageGaps("Fluent English (C1) and German", [lang("English", "C1")])).toEqual(["German"]);
    expect(languageGaps("Germană și engleză la nivel avansat", [])).toEqual(["German", "English"]);
  });

  it("counts a language whose level can't be read as a gap when a level is asked", () => {
    expect(languageGaps("English B2", [lang("Engleză — avansat", "")])).toEqual(["English"]);
    expect(languageGaps("English", [lang("Engleză — avansat", "")])).toEqual([]);
  });

  it("offers every language of an or while none of them is met, and none once one is", () => {
    expect(languageGaps("English or German", [])).toEqual(["English", "German"]);
    expect(languageGaps("English or German", [lang("Deutsch", "B1")])).toEqual([]);
    expect(languageGaps("Fluent English or German", [lang("German", "B1")])).toEqual(["English", "German"]);
  });

  it("is empty when the CV shows every language asked, and when the text names none", () => {
    expect(languageGaps("Fluent English, basic German", [lang("English", "C1"), lang("German", "A2")])).toEqual([]);
    expect(languageGaps("Team player", [])).toEqual([]);
    expect(languageGaps("Excellent communication skills", [lang("English", "C1")])).toEqual([]);
  });

  it("agrees with the language rule: no gap exactly when the rule calls the requirement met", () => {
    const cases: [string, ReturnType<typeof lang>[]][] = [
      ["Fluent English", [lang("Engleză", "C1")]], ["Fluent English", [lang("English", "")]], ["Native Romanian", [lang("Română", "C1")]],
      ["Limba engleză sau germană", [lang("Engleză", "B2")]], ["English and German at B1 level or above", [lang("English", "B2")]],
    ];
    for (const [text, languages] of cases) {
      expect(languageGaps(text, languages).length === 0, text).toBe(languageVerdict(text, languages)?.status === "met");
    }
  });
});
