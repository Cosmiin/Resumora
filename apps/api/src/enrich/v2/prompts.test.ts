import { describe, expect, it } from "vitest";
import { step5System, step6System } from "./prompts.ts";

describe("the writer's instructions", () => {
  const writer = step5System("en", "en", false, false);

  it("asks for answers worked into the sentence, not added after it", () => {
    expect(writer).toContain("never tack them on");
    expect(writer).not.toContain("Put an added result at the end of the line");
  });

  it("gives a result in a current role the same treatment", () => {
    for (const cvLang of ["en", "ro"] as const) {
      const current = step5System(cvLang, "en", true, false);
      expect(current).toContain("a result is tied to the work that brought it");
      expect(current).not.toMatch(/a result stays in the past/);
    }
  });

  it("adds the Romanian wording rule only for a Romanian CV", () => {
    expect(step5System("ro", "en", false, false)).toContain("reducând erorile cu 30%");
    for (const cvLang of ["en", "fr", "de", "es", "it"] as const) expect(step5System(cvLang, "ro", false, false)).not.toContain("reducând erorile cu 30%");
  });

  it("does not call a result the person chose an unsupported cause", () => {
    expect(writer).not.toContain("(claims a cause)");
    expect(step6System("en")).toContain("a line that says its work brought that result is supported");
  });
});
