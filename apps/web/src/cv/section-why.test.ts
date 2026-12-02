import { describe, expect, it } from "vitest";
import { CATEGORIES } from "@resumora/shared";
import { translate } from "../i18n/t.ts";
import { sectionWhy } from "./section-why.ts";

describe("why a flagged section is worth adding", () => {
  it("has a reason in English and in Romanian for every section that can be flagged, and none for the others", () => {
    for (const category of CATEGORIES) {
      const en = sectionWhy(category.key, (key) => translate("en", key));
      const ro = sectionWhy(category.key, (key) => translate("ro", key));
      if (category.flag === null) {
        expect([category.key, en, ro]).toEqual([category.key, "", ""]);
      } else {
        expect(en, category.key).not.toBe("");
        expect(ro, category.key).not.toBe("");
        expect(ro, category.key).not.toBe(en);
      }
    }
  });

  it("says it in the interface language", () => {
    expect(sectionWhy("education", (key) => translate("en", key))).toBe("Add your highest degree or school.");
    expect(sectionWhy("education", (key) => translate("ro", key))).toBe("Adaugă cea mai înaltă diplomă sau școală absolvită.");
  });
});
