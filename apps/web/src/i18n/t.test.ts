import { afterEach, describe, expect, it } from "vitest";
import { en, type MessageKey } from "./en.ts";
import { ro } from "./ro.ts";
import { uiEn } from "./en-ui.ts";
import { getLanguage, setLanguage } from "./language.ts";
import { uiRo } from "./ro-ui.ts";
import { t, translate } from "./t.ts";

afterEach(() => setLanguage("en"));

describe("interface language", () => {
  it("starts in English", () => {
    expect(getLanguage()).toBe("en");
    expect(t("ui.diff.keep")).toBe("Keep my line");
  });

  it("switches to Romanian and remembers the choice", () => {
    setLanguage("ro");
    expect(t("ui.diff.keep")).toBe("Păstrez rândul meu");
    expect(localStorage.getItem("resumora.language")).toBe("ro");
    expect(document.documentElement.lang).toBe("ro");
  });

  it("has every text in Romanian too, none empty", () => {
    expect(Object.keys(ro).sort()).toEqual(Object.keys(en).sort());
    expect(Object.entries(ro).filter(([, text]) => text.trim() === "").map(([key]) => key)).toEqual([]);
    expect(translate("ro", "app.loading")).toBe("Se încarcă…");
  });

  it("keeps the same {placeholders} in both languages", () => {
    const holes = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((hole) => hole[1]).sort();
    const different = (Object.keys(en) as MessageKey[]).filter((key) => holes(en[key]).join() !== holes(ro[key]).join());
    expect(different).toEqual([]);
  });

  it("writes Romanian with comma-below letters, never the cedilla ones", () => {
    expect(Object.entries(ro).filter(([, text]) => /[şţŞŢ]/.test(text)).map(([key]) => key)).toEqual([]);
  });

  it("fills placeholders in either language", () => {
    expect(translate("en", "signup.sent.text", { email: "a@example.com" })).toBe("We sent a confirmation link to a@example.com. Open it, then log in.");
    expect(translate("ro", "signup.sent.text", { email: "a@example.com" })).toBe("Am trimis un link de confirmare la a@example.com. Deschide-l, apoi intră în cont.");
  });

  it("has the same keys in both kit dictionaries, none empty", () => {
    expect(Object.keys(uiRo).sort()).toEqual(Object.keys(uiEn).sort());
    expect(Object.values(uiRo).every((text) => text.trim().length > 0)).toBe(true);
  });
});
