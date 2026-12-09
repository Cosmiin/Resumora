import { describe, expect, it } from "vitest";
import type { MatchLabel, MatchScore } from "@resumora/shared";
import { keywordsOf } from "./KeywordsStep.tsx";

const label = (ref: string, status: MatchLabel["status"], kind: MatchLabel["kind"] = "keyword"): MatchLabel => ({ ref, kind, status, evidence: null, inferred: false });
const score = (labels: MatchLabel[]): MatchScore => ({ policy: "match/1", total: 60, band: "fair", capped: false, labels,
  parts: { requirements: null, keywords: null, seniority: null, langEdu: null } });

describe("the ad's keywords on a CV", () => {
  it("sorts the keywords into shown, something similar shown, and missing; requirements are not keywords", () => {
    expect(keywordsOf(score([label("k:SQL", "met"), label("k:dbt", "partial"), label("k:Excel", "missing"), label("r0", "met", "requirement")])))
      .toEqual({ has: ["SQL"], similar: ["dbt"], missing: ["Excel"] });
    expect(keywordsOf(null)).toEqual({ has: [], similar: [], missing: [] });
  });

  it("puts a similar keyword and a guessed one with the similar ones", () => {
    expect(keywordsOf(score([label("k:Looker", "similar"), { ...label("k:Python", "met"), inferred: true }])))
      .toEqual({ has: [], similar: ["Looker", "Python"], missing: [] });
  });
});
