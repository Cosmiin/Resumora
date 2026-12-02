import { describe, expect, it } from "vitest";
import { brainDumpSystemPrompt, improveBulletSystemPrompt } from "./focus-prompts.ts";
import { rewriteSummarySystemPrompt } from "./rewrite-prompts.ts";
import { NO_FIRST_PERSON, ROMANIAN_TENSE } from "./prompts.ts";
import { wholeRoleSystemPrompt } from "./whole-role.ts";
import { sectionSystemPrompt } from "../tailor/section-prompts.ts";

// The rules of enrichment flow B: facts add words, not lines; tools sit in the bullet where they were used; two lines at most.
describe("rewrite rules", () => {
  it("a bullet's rewrite adds a known fact as a few words, names a tool where it was used, and stays one sentence", () => {
    const system = improveBulletSystemPrompt("en");
    expect(system).toContain("adds a few words to it. It never becomes a second sentence or a new line.");
    expect(system).toContain("name it inside the bullet, where it was used");
    expect(system).toContain("Never append a list of tools.");
    expect(system).toContain("Leave out a fact that belongs to another bullet or to the role as a whole");
    expect(system).toContain("Keep the bullet to one sentence, at most 440 characters.");
  });

  it("new bullets from answers never repeat a fact that only adds to an existing bullet", () => {
    const system = brainDumpSystemPrompt("en");
    expect(system).toContain("A fact that only adds to an existing bullet (its tool, its team size, its scale) is not a new bullet: leave it out.");
    expect(system).toContain("Name a tool inside the bullet where it was used, never as a list of tools on its own.");
    expect(system).toContain("Keep each bullet to one sentence, at most 440 characters.");
  });

  it("tailoring keeps a line's past tense, for every verb, even on a current role", () => {
    for (const system of [sectionSystemPrompt("experience"), sectionSystemPrompt("projects")]) {
      expect(system).toContain("a line written in the past stays in the past, and never moves to the present");
      expect(system).toContain("Every verb in a line uses the same tense");
      expect(system).toContain("\"Am coordonat și verificat…\"");
      expect(system).not.toContain("Only a current role uses the present tense");
    }
  });

  it("every enrichment prompt that writes a role's lines gives the same Romanian tense rule, and allows \"Am …\"", () => {
    const prompts = [improveBulletSystemPrompt("ro"), brainDumpSystemPrompt("ro"), rewriteSummarySystemPrompt("ro"), wholeRoleSystemPrompt("ro")];
    for (const system of prompts) {
      expect(system).toContain(ROMANIAN_TENSE);
      expect(system).toContain(NO_FIRST_PERSON);
      expect(system).not.toContain("never with \"Am …\"");
      expect(system).not.toMatch(/^- No first person\.$/m);
    }
    expect(ROMANIAN_TENSE).toContain("\"Am coordonat");
    expect(ROMANIAN_TENSE).toContain("\"Coordonez");
  });

  // Trial of 2 Dec 2026: with the Romanian sentences in its prompt, the new-lines writer answered an English CV wholly
  // in Romanian in two runs of eight.
  it("the prompts that write whole new lines hold no Romanian rule for a CV in another language", () => {
    for (const system of [brainDumpSystemPrompt("en"), wholeRoleSystemPrompt("en", "ro")]) {
      expect(system).not.toContain(ROMANIAN_TENSE);
      expect(system).not.toContain("Am coordonat");
      expect(system).toContain("- No first person pronouns (I, me, my).");
    }
  });

  it("the streamed rewrites carry the same limits", () => {
    expect(rewriteSummarySystemPrompt("en")).toContain("A known fact adds a few words to the bullet it belongs to, never a new line.");
  });
});
