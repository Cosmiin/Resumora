import { describe, expect, it } from "vitest";
import { sameSkill, skillNameRule } from "../src/skill-name.ts";
import { skillsSystemPrompt } from "../src/enrich/skills-prompts.ts";
import { sectionSystemPrompt } from "../src/tailor/section-prompts.ts";
import { acrossSystemPrompt, rowsSystemPrompt } from "../src/tailor/question-prompts.ts";

describe("sameSkill", () => {
  it("ignores case, accents, spaces and hyphens", () => {
    expect(sameSkill("Power-BI")).toBe(sameSkill("power bi"));
    expect(sameSkill("Comunicare")).toBe(sameSkill("comunicáre"));
    expect(sameSkill(" Stakeholder  Management ")).toBe(sameSkill("stakeholder-management"));
    expect(sameSkill("SQL")).not.toBe(sameSkill("NoSQL"));
  });
});

describe("the skill-name rule", () => {
  it("says the language it is given and the owner's rules", () => {
    const rule = skillNameRule("in the job ad's language");
    expect(rule).toContain("in the job ad's language");
    expect(rule).toContain("1 to 3 words");
    expect(rule).toContain('"Define AI success metrics" is "AI success metrics"');
    expect(rule).toContain('"Recruiting" is "Recruitment"');
  });

  it("tailoring names skills in the job ad's language, Enrich in the CV's", () => {
    for (const prompt of [sectionSystemPrompt("skills"), rowsSystemPrompt, acrossSystemPrompt]) {
      expect(prompt).toContain(skillNameRule("in the job ad's language"));
    }
    expect(skillsSystemPrompt("en")).toContain(skillNameRule("in the CV's language"));
  });
});
