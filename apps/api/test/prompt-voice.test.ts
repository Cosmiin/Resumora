import { describe, expect, it } from "vitest";
import { CV_BORROWED_WORDS, CV_VOICE } from "../src/prompts/language.ts";
import { sectionSystemPrompt } from "../src/tailor/section-prompts.ts";
import { translateSystemPrompt } from "../src/tailor/translate-prompts.ts";

// One voice for every prompt that writes CV text: a translated line and a tailored one must read the same
// (no "I post…" in English, no third person in Romanian).
describe("the CV voice rule", () => {
  it("is part of the translation prompt and of every section writer's prompt", () => {
    expect(translateSystemPrompt).toContain(CV_VOICE);
    expect(translateSystemPrompt).toContain(CV_BORROWED_WORDS);
    for (const section of ["experience", "projects", "skills", "summary", "achievements", "courses", "publications", "interests", "languages"] as const) {
      expect(sectionSystemPrompt(section), section).toContain(CV_VOICE);
      expect(sectionSystemPrompt(section), section).toContain(CV_BORROWED_WORDS);
    }
  });

  it("names both languages' forms with an example of each", () => {
    expect(CV_VOICE).toMatch(/never use "I"/);
    expect(CV_VOICE).toContain("Am construit");
    expect(CV_VOICE).toContain("never the third person");
  });

  it("says which English words may stay in a CV written in another language", () => {
    expect(CV_BORROWED_WORDS).toContain("tools, technologies and methods");
    expect(CV_BORROWED_WORDS).toContain("inginerii de suport");
    expect(CV_BORROWED_WORDS).toContain("the job ad itself writes in English");
  });
});
