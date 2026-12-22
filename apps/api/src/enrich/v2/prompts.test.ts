import { describe, expect, it } from "vitest";
import { step5System, step6System } from "./prompts.ts";

describe("the writer's instructions", () => {
  const writer = step5System("en", "en", false, false);

  it("asks for answers worked into the sentence, not added after it", () => {
    expect(writer).toContain("never tack them on");
    expect(writer).not.toContain("Put an added result at the end of the line");
  });

  it("does not call a result the person chose an unsupported cause", () => {
    expect(writer).not.toContain("(claims a cause)");
    expect(step6System("en")).toContain("a line that says its work brought that result is supported");
  });
});
