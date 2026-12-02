import { afterEach, describe, expect, it } from "vitest";
import { setLanguage } from "../i18n/language.ts";
import { dayLabel, whenLabel } from "./historyFormat.ts";

afterEach(() => setLanguage("en"));

describe("history dates", () => {
  const now = new Date("2026-12-02T12:00:00Z");

  it("names the month in English", () => {
    expect(dayLabel("2026-11-02T10:00:00Z", now)).toBe("2 November");
  });

  it("names the month in Romanian when the interface is in Romanian", () => {
    setLanguage("ro");
    expect(dayLabel("2026-11-02T10:00:00Z", now)).toBe("2 noiembrie");
    expect(whenLabel("2026-11-02T10:00:00Z", now)).toMatch(/^2 noiembrie, \d{2}:\d{2}$/);
    expect(dayLabel(now.toISOString(), now)).toBe("Azi");
  });
});
